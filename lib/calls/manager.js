const crypto = require("crypto");
const { EventEmitter } = require("events");
const {
  jidNormalizedUser,
  encodeSignedDeviceIdentity,
  generateMessageIDV2,
  proto,
  unpadRandomMax16,
} = require("baileys");
const media = require("./media");
const S = require("./stanza");

const RING_TIMEOUT_MS = 60_000;

const live = new Map();
media.on("event", (key, event, detail) => live.get(key)?._media(event, detail));
media.on("pcm", (key, pcm) => live.get(key)?._audio(pcm));
media.on("video", (key, frame) => live.get(key)?._video(frame));
media.on("log", (level, msg) => {
  if (level === "error" || level === "warn") {
    console[level]("[Call Media]", msg);
  }
});
media.on("exit", () => {
  for (const call of live.values()) {
    if (call.mediaStarted) call._media("ended", "media engine exited");
  }
});

const codeError = (code, message) => Object.assign(new Error(message), { code });

class Call extends EventEmitter {
  constructor(manager, { id, peer, direction }) {
    super();
    this.manager = manager;
    this.id = id;
    this.key = `${manager.instanceId}|${id}`;
    this.peer = peer;
    this.direction = direction;
    this.state = direction === "out" ? "calling" : "ringing";
    this.startedAt = Date.now();
    this.activeAt = null;
    this.endReason = null;
    this.callKey = null;
    this.relay = null;
    this.selfLid = null;
    this.peerLid = null;
    this.creator = null;
    this.from = null;
    this.acceptPending = false;
    this.answered = false;
    this.isVideo = false;
    this.pendingActive = false;
    this.mediaStarted = false;
    this.timer = null;
  }

  get ended() {
    return this.state === "ended";
  }

  answer() {
    return this.manager._answer(this);
  }

  reject() {
    return this.manager._reject(this);
  }

  hangup() {
    return this.manager._hangup(this);
  }

  play(pcm) {
    if (!this.ended) media.play(this.key, pcm);
  }

  playVideo(h264) {
    if (!this.ended) media.playVideo(this.key, h264);
  }

  stopPlayback() {
    if (!this.ended) media.clear(this.key);
  }

  _emit(event, ...args) {
    try {
      this.emit(event, ...args);
    } catch (err) {
      console.warn(`[Call ${this.id}] ${event} listener failed:`, err?.message || err);
    }
  }

  _setState(state) {
    if (this.state === state || this.ended) return;
    this.state = state;
    if (state === "active") this.activeAt = Date.now();
    this._emit("state", state);
  }

  _media(event, detail) {
    switch (event) {
      case "relay":
        if (this.answered && this.state !== "active") this._setState("connecting");
        break;
      case "active":
        if (!this.answered) {
          this.pendingActive = true;
          break;
        }
        this._setState("active");
        this._emit("ready");
        break;
      case "played":
        this._emit("played");
        break;
      case "error":
        console.warn(`[Call ${this.id}] media error:`, detail);
        break;
      case "ended":
        this.mediaStarted = false;
        if (!this.ended) {
          console.warn(`[Call ${this.id}] media stopped (${detail || "unknown"}), hanging up`);
          this.manager._hangup(this, detail ? `media: ${detail}` : "media");
        }
        break;
    }
  }

  // Media can begin flowing before accept ack completes
  _answered() {
    this.answered = true;
    if (!this.pendingActive || this.ended) return;
    this.pendingActive = false;
    this._setState("active");
    this._emit("ready");
  }

  _audio(pcm) {
    if (!this.ended) this._emit("audio", pcm);
  }

  _video(frame) {
    if (!this.ended) this._emit("video", frame);
  }
}

const isLid = (jid) => typeof jid === "string" && jid.endsWith("@lid");
const userOf = (jid) => (jid || "").split("@")[0].split(":")[0];
const serverOf = (jid) => (jid || "").split("@")[1] || "";
const deviceOf = (jid) => (jid || "").split("@")[0].split(":")[1] || "";

function preferQualifiedPeer(current, signaled) {
  if (!signaled) return current;
  if (
    current &&
    userOf(current) === userOf(signaled) &&
    serverOf(current) === serverOf(signaled) &&
    deviceOf(current) &&
    !deviceOf(signaled)
  ) {
    return current;
  }
  return signaled;
}

class CallManager extends EventEmitter {
  constructor(client) {
    super();
    this.sock = client;
    this.instanceId = crypto.randomBytes(4).toString("hex");
    this.calls = new Map();
    this.incomingHandlers = new Set();
    this._failedOffers = new Set();
    this._attached = false;
    this._disposed = false;
    this._onWsCall = null;
  }

  attach(sock = this.sock) {
    if (!sock?.ws?.on || this._attached) return;
    this._attached = true;
    this.sock = sock;
    this._onWsCall = (node) => {
      if (this._disposed) return;
      this._onCallNode(node).catch((err) => {
        console.warn("[CallManager] signaling error:", err?.message || err);
      });
    };
    sock.ws.on("CB:call", this._onWsCall);
  }

  dispose() {
    this._disposed = true;
    if (this._onWsCall && this.sock?.ws?.off) {
      this.sock.ws.off("CB:call", this._onWsCall);
    } else if (this._onWsCall && this.sock?.ws?.removeListener) {
      this.sock.ws.removeListener("CB:call", this._onWsCall);
    }
    this._onWsCall = null;
    for (const call of [...this.calls.values()]) {
      this._finish(call, "disconnected");
    }
  }

  onIncoming(fn, enabled = () => true) {
    const handler = { fn, enabled };
    this.incomingHandlers.add(handler);
    return () => this.incomingHandlers.delete(handler);
  }

  active() {
    return [...this.calls.values()].filter((c) => !c.ended);
  }

  _selfLid() {
    const me = this.sock?.authState?.creds?.me;
    const lid = me?.lid;
    if (!lid) throw codeError("NO_LID", "this session has no lid yet");
    if (!deviceOf(lid) && deviceOf(me.id)) return `${userOf(lid)}:${deviceOf(me.id)}@lid`;
    return lid;
  }

  _id() {
    return this.sock.generateMessageTag();
  }

  _send(node, what) {
    if (this._disposed) return Promise.resolve(null);
    if (!node.attrs.id) node.attrs.id = this._id();
    return this.sock.query(node).catch((err) => {
      console.warn(`[CallManager] ${what} stanza rejected:`, err?.message || err);
      return null;
    });
  }

  async resolvePeer(target) {
    let jid = String(target || "").trim();
    if (!jid.includes("@")) {
      const digits = jid.replace(/[^0-9]/g, "");
      if (digits.length < 7 || digits.length > 15) throw codeError("BAD_TARGET", "invalid phone number");
      jid = `${digits}@s.whatsapp.net`;
    }
    jid = jidNormalizedUser(jid.replace("@c.us", "@s.whatsapp.net"));
    if (isLid(jid)) return jid;
    let lid = await this.sock.signalRepository?.lidMapping?.getLIDForPN(jid).catch(() => null);
    if (!lid) {
      const [info] = (await this.sock.onWhatsApp(jid).catch(() => [])) || [];
      if (!info?.exists) throw codeError("NOT_ON_WA", `${userOf(jid)} is not on WhatsApp`);
      lid = info.lid || (await this.sock.signalRepository?.lidMapping?.getLIDForPN(jid).catch(() => null));
    }
    if (!lid) throw codeError("NOT_ON_WA", `no lid for ${userOf(jid)}`);
    return jidNormalizedUser(lid);
  }

  async call(target, { video = false } = {}) {
    const sock = this.sock;
    const self = this._selfLid();
    const peer = await this.resolvePeer(target);
    if (userOf(peer) === userOf(self)) throw codeError("SELF", "can't call yourself");

    const duplicate = this.active().find((c) => c.peerLid && userOf(c.peerLid) === userOf(peer));
    if (duplicate) throw codeError("BUSY", "a call with this contact is already in progress");

    const devices = (await sock.getUSyncDevices([peer], false, false))
      .map((d) => d.jid)
      .filter((j) => j && !j.includes("@hosted") && deviceOf(j) !== "99");
    if (!devices.length) throw codeError("NO_DEVICES", `${userOf(peer)} has no devices`);
    await sock.assertSessions(devices, false);

    const callKey = crypto.randomBytes(32);
    const { nodes, shouldIncludeDeviceIdentity } = await sock.createParticipantNodes(
      devices,
      { call: { callKey } },
      { count: "0" }
    );
    const tc = (await sock.authState.keys.get("tctoken", [peer]).catch(() => ({})))?.[peer];

    const id = crypto.randomBytes(16).toString("hex").toUpperCase();
    const call = new Call(this, { id, peer, direction: "out" });
    Object.assign(call, {
      callKey,
      selfLid: self,
      peerLid: peer,
      creator: self,
      from: peer,
      candidates: devices,
    });
    call.isVideo = Boolean(video);
    this._track(call);

    const offer = S.buildOffer({
      callId: id,
      to: peer,
      creator: self,
      encs: nodes,
      video: call.isVideo,
      privacyToken: tc?.token?.length ? Buffer.from(tc.token) : null,
      deviceIdentity: shouldIncludeDeviceIdentity
        ? encodeSignedDeviceIdentity(sock.authState.creds.account, true)
        : null,
      id: generateMessageIDV2(sock.user?.id),
    });

    let ack;
    try {
      ack = await sock.query(offer);
    } catch (err) {
      this._finish(call, "server");
      throw codeError("OFFER_FAILED", err?.message || "offer failed");
    }
    if (ack?.attrs?.error) {
      this._finish(call, `server:${ack.attrs.error}`);
      throw codeError("OFFER_FAILED", `server refused the call (${ack.attrs.error})`);
    }
    const settings = S.findDeep(ack, "voip_settings");
    call.voipSettings = settings ? S.bytes(settings)?.toString() || null : null;
    this._onRelay(call, ack);
    call.timer = setTimeout(() => {
      if (!call.ended && call.state !== "active") this._hangup(call, "timeout");
    }, RING_TIMEOUT_MS);
    call.timer.unref?.();
    return call;
  }

  _track(call) {
    this.calls.set(call.id, call);
    live.set(call.key, call);
  }

  async _onCallNode(node) {
    if (node?.attrs?.offline) return;
    const [act] = S.children(node);
    if (!act) return;
    const callId = act.attrs?.["call-id"];
    if (act.tag === "offer") return this._onOffer(node, act);
    const call = callId && this.calls.get(callId);
    if (!call || call.ended) return;

    switch (act.tag) {
      case "preaccept":
        if (call.direction === "out" && call.state === "calling") call._setState("ringing");
        break;
      case "accept":
        this._onAccept(call, node, act);
        break;
      case "relaylatency":
        this._onRelay(call, act);
        this._answerRelayLatency(call, node, act);
        break;
      case "transport":
        this._onRelay(call, act);
        break;
      case "mute_v2":
        if (call.acceptPending) {
          call.acceptPending = false;
          this._send(
            S.buildAccept({ callId, to: node.attrs.from, creator: act.attrs["call-creator"] || call.creator }),
            "accept"
          );
        }
        break;
      case "video":
        if (call.isVideo) this._ackVideo(node);
        break;
      case "terminate":
        this._finish(call, act.attrs?.reason || "ended");
        break;
      case "reject":
        this._finish(call, "rejected");
        break;
    }
  }

  // Baileys' own ack omits type:"video", which peers treat as refusing video
  _ackVideo(node) {
    const { id, from, participant, recipient } = node.attrs;
    const attrs = { class: "call", type: "video", id, to: from };
    if (participant) attrs.participant = participant;
    if (recipient) attrs.recipient = recipient;
    this.sock.sendNode({ tag: "ack", attrs }).catch(() => {});
  }

  async _onOffer(node, act) {
    const from = node.attrs.from;
    const callId = act.attrs["call-id"];
    if (!callId || this.calls.has(callId) || this._failedOffers.has(callId)) return;
    if (act.attrs.type === "group" || act.attrs["group-jid"]) return;
    if (Number.parseInt(node.attrs.e || act.attrs.e || "0", 10) > 90) return;

    const actFrom = act.attrs?.from || null;
    const creator = act.attrs["call-creator"] || actFrom || from;
    const callerPn = act.attrs.caller_pn || null;
    const handlers = [...this.incomingHandlers].filter((h) => h.enabled(from, callerPn));
    if (!handlers.length) return;
    if (act.attrs.is_call_ended === "1" || act.attrs.terminate_reason) return;

    const encNodes = this._collectEncNodes(act);
    if (!encNodes.length) return;

    const relay = S.parseRelay(act);
    let callKey;
    try {
      callKey = await this._decryptCallKey({
        nodeFrom: from,
        actFrom,
        creator,
        callerPn,
        relayPeerJid: relay?.peerJid || null,
        encNodes,
      });
    } catch (err) {
      this._failedOffers.add(callId);
      if (this._failedOffers.size > 200) {
        const oldest = this._failedOffers.values().next().value;
        this._failedOffers.delete(oldest);
      }
      const encType = encNodes[0]?.attrs?.type || "unknown";
      const reason = err?.message || String(err);
      console.warn(
        `[CallManager] cannot decrypt incoming call offer (${callId}, from=${from}, creator=${creator}, pn=${callerPn || "-"}, enc=${encType}): ${reason}`
      );
      this._refreshPeerSessions([creator, actFrom, from, callerPn, relay?.peerJid]).catch(() => {});
      this.emit("offer_decrypt_failed", {
        callId,
        from,
        creator,
        callerPn,
        encType,
        reason,
      });
      return;
    }

    const call = new Call(this, { id: callId, peer: creator, direction: "in" });
    Object.assign(call, {
      callKey,
      selfLid: this._selfLid(),
      peerLid: creator,
      creator,
      from,
      callerPn,
      isVideo: !!S.child(act, "video"),
      voipSettings: S.bytes(S.findDeep(act, "voip_settings"))?.toString() || null,
    });
    if (relay) {
      call.relay = relay;
      if (relay.peerJid) call.peerLid = relay.peerJid;
    }
    this._track(call);
    this._send(S.buildPreaccept({ callId, to: from, creator }), "preaccept");

    for (const { fn } of handlers) {
      try {
        await fn(call);
      } catch (err) {
        console.warn(`[CallManager] incoming handler failed (${callId}):`, err?.message || err);
      }
    }
  }

  _collectEncNodes(act) {
    const out = [];
    for (const c of S.children(act)) {
      if (c.tag === "enc" && c.content) out.push(c);
      if (c.tag === "destination") {
        for (const to of S.children(c)) {
          const enc = S.child(to, "enc");
          if (enc?.content) out.push(enc);
        }
      }
    }
    return out.sort((a, b) => (a.attrs?.type === "pkmsg" ? -1 : b.attrs?.type === "pkmsg" ? 1 : 0));
  }

  _withDevice(jid, device) {
    if (!jid || !device) return jid;
    const u = userOf(jid);
    const s = serverOf(jid);
    if (!u || !s) return jid;
    return `${u}:${device}@${s}`;
  }

  async _syncCallMappings(repo, seeds) {
    if (!repo?.lidMapping) return;
    const lids = seeds.filter((j) => isLid(j));
    const pns = seeds.filter((j) => j && !isLid(j) && j.includes("@"));
    if (!lids.length || !pns.length) return;

    const pairs = [];
    for (const lid of lids) {
      for (const pn of pns) {
        pairs.push({ lid: jidNormalizedUser(lid), pn: jidNormalizedUser(pn) });
      }
    }
    if (pairs.length) {
      await repo.lidMapping.storeLIDPNMappings?.(pairs).catch(() => {});
    }
    for (const pn of pns) {
      const targetLid = lids.find((l) => deviceOf(l) && deviceOf(l) === deviceOf(pn)) || lids[0];
      if (targetLid) {
        await repo.migrateSession?.(pn, targetLid).catch(() => {});
        const barePn = jidNormalizedUser(pn);
        if (barePn !== pn) {
          await repo.migrateSession?.(barePn, jidNormalizedUser(targetLid)).catch(() => {});
        }
      }
    }
  }

  _appendCandidate(candidates, seen, jid) {
    if (!jid || typeof jid !== "string" || !jid.includes("@")) return;
    const clean = jid.replace("@c.us", "@s.whatsapp.net");
    if (!seen.has(clean)) {
      seen.add(clean);
      candidates.push(clean);
    }
  }

  async _buildDecryptCandidates({ nodeFrom, actFrom, creator, callerPn, relayPeerJid }) {
    const repo = this.sock?.signalRepository || {};
    const seeds = [creator, actFrom, relayPeerJid, nodeFrom, callerPn]
      .filter((j) => typeof j === "string" && j.includes("@"))
      .map((j) => j.replace("@c.us", "@s.whatsapp.net"));

    await this._syncCallMappings(repo, seeds);

    const devices = [...new Set(seeds.map(deviceOf).filter((d) => d && d !== "0"))];
    const userIds = [...new Set(seeds.map(userOf).filter(Boolean))];
    const knownDevices = [];
    if (userIds.length && typeof this.sock?.authState?.keys?.get === "function") {
      try {
        const stored = await this.sock.authState.keys.get("device-list", userIds);
        for (const uid of userIds) {
          const list = stored?.[uid];
          if (Array.isArray(list)) {
            for (const d of list) {
              const dev = String(d || "").trim();
              if (dev && dev !== "0" && dev !== "99" && !knownDevices.includes(dev)) {
                knownDevices.push(dev);
              }
            }
          }
        }
      } catch {}
    }

    const candidates = [];
    const seen = new Set();

    for (const j of seeds) this._appendCandidate(candidates, seen, j);
    for (const j of seeds) {
      if (!isLid(j)) {
        const lid = repo.lidMapping?.getLIDForPN
          ? await repo.lidMapping.getLIDForPN(j).catch(() => null)
          : null;
        if (lid) this._appendCandidate(candidates, seen, lid);
        for (const d of devices) {
          const withDev = this._withDevice(j, d);
          this._appendCandidate(candidates, seen, withDev);
          const lidDev = repo.lidMapping?.getLIDForPN
            ? await repo.lidMapping.getLIDForPN(withDev).catch(() => null)
            : null;
          if (lidDev) this._appendCandidate(candidates, seen, lidDev);
        }
      } else {
        const pn = repo.lidMapping?.getPNForLID
          ? await repo.lidMapping.getPNForLID(j).catch(() => null)
          : null;
        if (pn) this._appendCandidate(candidates, seen, pn);
        for (const d of devices) {
          this._appendCandidate(candidates, seen, this._withDevice(j, d));
        }
      }
    }
    for (const j of [...candidates]) {
      this._appendCandidate(candidates, seen, jidNormalizedUser(j));
    }
    // Fallback to known companion devices from device-list (e.g. :5, :6) when bare :0 fails
    if (knownDevices.length) {
      for (const j of seeds) {
        for (const d of knownDevices) {
          const withDev = this._withDevice(j, d);
          this._appendCandidate(candidates, seen, withDev);
          if (!isLid(j) && repo.lidMapping?.getLIDForPN) {
            const lidDev = await repo.lidMapping.getLIDForPN(withDev).catch(() => null);
            if (lidDev) this._appendCandidate(candidates, seen, lidDev);
          }
        }
      }
    }
    return candidates;
  }

  async _decryptCallKey({ nodeFrom, actFrom, creator, callerPn, relayPeerJid, encNodes }) {
    const repo = this.sock.signalRepository;
    const candidates = await this._buildDecryptCandidates({
      nodeFrom,
      actFrom,
      creator,
      callerPn,
      relayPeerJid,
    });

    let lastErr = null;
    for (const enc of encNodes) {
      const encType = enc.attrs?.type;
      if (!encType) continue;
      for (const jid of candidates) {
        try {
          const plain = await repo.decryptMessage({ jid, type: encType, ciphertext: enc.content });
          const key = proto.Message.decode(unpadRandomMax16(plain)).call?.callKey;
          if (!key?.length) throw new Error("offer carried no call key");
          return Buffer.from(key);
        } catch (err) {
          lastErr = err;
          const msg = String(err?.message || err);
          const isSessionMissing =
            /no session record|no matching sessions|no sessions available|bad mac|key used already|invalid session/i.test(
              msg
            );
          if (!isSessionMissing) throw err;
        }
      }
    }
    throw lastErr || new Error("No session record");
  }

  async _refreshPeerSessions(rawJids) {
    if (typeof this.sock?.assertSessions !== "function") return;
    const baseJids = [...new Set(rawJids.filter((j) => typeof j === "string" && j.includes("@")))];
    if (!baseJids.length) return;
    let allTargets = [...baseJids];
    if (typeof this.sock?.getUSyncDevices === "function") {
      try {
        const devices = (await this.sock.getUSyncDevices(baseJids, false, false))
          .map((d) => d?.jid)
          .filter((j) => j && !j.includes("@hosted") && deviceOf(j) !== "99");
        if (devices.length) allTargets = [...new Set([...allTargets, ...devices])];
      } catch {}
    }
    await this.sock.assertSessions(allTargets, true);
  }

  _onAccept(call, node, act) {
    if (call.direction !== "out") return;
    const from = node.attrs.from;
    if (from) {
      call.from = from;
      const answering = preferQualifiedPeer(call.peerLid, from);
      if (answering && answering !== call.peerLid) {
        call.peerLid = answering;
        if (call.mediaStarted) media.rekey(call.key, answering);
      }
    }
    if (call.state === "calling" || call.state === "ringing") call._setState("connecting");
    call._emit("accepted");
    call._answered();
    this._maybeStartMedia(call);
  }

  _onRelay(call, node) {
    const relay = S.parseRelay(node);
    if (!relay) return;
    call.relay = relay;
    if (relay.peerJid && relay.peerJid !== call.peerLid) {
      call.peerLid = relay.peerJid;
      if (call.mediaStarted) media.rekey(call.key, relay.peerJid);
    }
    this._maybeStartMedia(call);
  }

  _answerRelayLatency(call, node, act) {
    if (call.direction !== "in") return;
    const offered = new Set((call.relay?.endpoints || []).map((e) => e.name).filter(Boolean));
    for (const te of S.children(act)) {
      if (te.tag !== "te") continue;
      if (offered.size && !offered.has(te.attrs?.relay_name)) continue;
      this._send(
        S.buildRelayLatency({
          callId: call.id,
          to: node.attrs.from,
          creator: act.attrs["call-creator"] || call.creator,
          latencyMs: S.decodeLatency(te.attrs?.latency),
          relayName: te.attrs?.relay_name || "",
          address: S.bytes(te) || Buffer.alloc(0),
        }),
        "relaylatency"
      );
    }
  }

  _maybeStartMedia(call) {
    if (call.ended || call.mediaStarted || !call.relay || !call.callKey) return;
    if (!call.relay.endpoints.length) return;
    call.mediaStarted = true;
    media
      .start({
        key: call.key,
        callId: call.id,
        callKey: call.callKey.toString("base64"),
        selfLid: call.selfLid,
        peerLid: call.peerLid,
        inbound: call.direction === "in",
        peerCandidates: [
          ...new Set(
            [...(call.candidates || []), call.creator, call.from, call.relay.peerJid].filter((j) => isLid(j))
          ),
        ],
        relay: S.relayForMedia(call.relay),
      })
      .catch((err) => {
        call.mediaStarted = false;
        console.warn(`[CallManager] media failed to start (${call.id}):`, err?.message || err);
        this._hangup(call, "media");
      });
  }

  async _answer(call) {
    if (call.ended || call.direction !== "in" || call.answered) return;
    call.acceptPending = true;
    call._setState("connecting");
    call._answered();
    this._maybeStartMedia(call);
  }

  async _reject(call) {
    if (call.ended) return;
    const node = S.buildReject({ callId: call.id, to: call.from, creator: call.creator });
    this._finish(call, "rejected");
    await this._send(node, "reject");
  }

  async _hangup(call, reason = "hangup") {
    if (call.ended) return;
    const node = S.buildTerminate({ callId: call.id, to: call.from, creator: call.creator });
    this._finish(call, reason);
    await this._send(node, "terminate");
  }

  _finish(call, reason) {
    if (call.ended) return;
    clearTimeout(call.timer);
    if (call.mediaStarted) media.stop(call.key);
    call.mediaStarted = false;
    call.endReason = reason;
    call.state = "ended";
    call.callKey = null;
    this.calls.delete(call.id);
    setTimeout(() => live.get(call.key) === call && live.delete(call.key), 2000).unref?.();
    call._emit("state", "ended");
    call._emit("end", reason);
  }
}

const managers = new WeakMap();
const activeManagers = new Set();

function callsFor(client) {
  if (!client || typeof client !== "object") {
    throw new Error("Active WhatsApp client is required");
  }
  let mgr = managers.get(client);
  if (!mgr) {
    mgr = new CallManager(client);
    managers.set(client, mgr);
    activeManagers.add(mgr);
  }
  return mgr;
}

function disposeCallsFor(client) {
  const mgr = managers.get(client);
  if (!mgr) return;
  mgr.dispose();
  activeManagers.delete(mgr);
}

async function cleanupAllCalls() {
  for (const mgr of [...activeManagers]) {
    mgr.dispose();
    activeManagers.delete(mgr);
  }
  await media.terminate();
}

module.exports = {
  callsFor,
  disposeCallsFor,
  cleanupAllCalls,
  CallManager,
  Call,
};
