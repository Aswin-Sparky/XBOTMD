const { jidNormalizedUser } = require("baileys");
const config = require("../../config");
const { callsFor } = require("./manager");
const audio = require("./audio");
const { loadMedia, mediaRef } = require("../database/callMedia");
const { screeningOn, createScreen } = require("./call-screen");
const { createConversationRecorder } = require("./recorder");
const { aiTTS } = require("../../plugins/pluginsCore/aiTts");

const TTS_LANGS = {
  spanish: "es",
  turkish: "tr",
  indonesian: "id",
  brazilian: "pt",
  chinese: "zh-CN",
  hindi: "hi",
  hinglish: "hi",
  malayalam: "ml",
  manglish: "ml",
};

const MAX_RECORD_SECONDS = 300;
const SCREEN_RECORD_SECONDS = 185;
const DEFAULT_GREETING = "Hi, I can't take your call right now. Please leave a message after the beep.";

const isTrue = (v) => v === true || String(v).trim().toLowerCase() === "true";

const seconds = (raw, fallback, max) => {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
};

const cleanDigits = (val) => String(val || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");

function isAllowedCaller(client, from, callerPn) {
  const callerNums = new Set([cleanDigits(from), cleanDigits(callerPn)].filter(Boolean));
  const allowedSet = new Set(
    [
      cleanDigits(client?.user?.id),
      cleanDigits(client?.user?.lid),
      ...String(config.SUDO || "").split(",").map(cleanDigits),
      ...String(config.ALLOWED_CALLS || "").split(",").map(cleanDigits),
    ].filter(Boolean)
  );
  return [...callerNums].some((num) => allowedSet.has(num));
}

function willReject(client, from, callerPn) {
  const rejectOn = isTrue(config.REJECT_CALL) || isTrue(config.CALL_BLOCK);
  return rejectOn && !isAllowedCaller(client, from, callerPn);
}

async function speak(text) {
  const language = String(config.LANGUAGE || "").toLowerCase();
  const hasMalayalam = /[ഀ-ൿ]/.test(text);
  const nonEnglish = hasMalayalam || Boolean(TTS_LANGS[language]);

  if (!nonEnglish) {
    try {
      const tts = await aiTTS(text);
      if (tts?.url) {
        return await audio.toCallPcm(await audio.fetchBuffer(tts.url));
      }
    } catch (err) {
      console.warn("[Voicemail] AI TTS failed, falling back to Google TTS:", err?.message || err);
    }
  }

  return await audio.ttsPcm(text, hasMalayalam ? "ml" : TTS_LANGS[language] || "en");
}

const greetings = new Map();

async function greetingPcm() {
  const source = String(config.CALL_VOICEMAIL_GREETING || "").trim() || DEFAULT_GREETING;
  if (greetings.has(source)) return greetings.get(source);
  let pcm;
  const stored = mediaRef(source);
  if (stored) {
    const media = await loadMedia(stored);
    if (!media) throw new Error("stored greeting is missing");
    pcm = await audio.toCallPcm(media.data);
  } else if (/^https?:\/\//i.test(source)) {
    pcm = await audio.toCallPcm(await audio.fetchBuffer(source));
  } else {
    pcm = await speak(source);
  }
  if (greetings.size > 20) greetings.clear();
  greetings.set(source, pcm);
  return pcm;
}

async function callerNumber(client, call) {
  if (call.callerPn) return call.callerPn.split("@")[0].split(":")[0];
  const jid = call.peer || "";
  if (jid.endsWith("@lid")) {
    const pn = await client.signalRepository?.lidMapping?.getPNForLID(jid).catch(() => null);
    if (pn) return pn.split("@")[0].split(":")[0];
  }
  return jid.split("@")[0].split(":")[0];
}

function screenReport(number, duration, screen) {
  const { report, transcript } = screen;
  const parts = [`*📞 Screened call from +${number}* (${duration}s)`];
  if (report) {
    parts.push(`*Caller:* ${report.caller || "-"}\n*Reason:* ${report.reason || "-"}`);
    if (report.urgent === true) parts.push("⚠️ *Marked urgent*");
  } else {
    parts.push("_The call ended before they said why._");
  }
  if (transcript) parts.push(`*Transcript*\n${transcript}`);
  return parts.join("\n\n");
}

function handleVoicemail(client, call) {
  const delay = seconds(config.CALL_VOICEMAIL_DELAY, 15, 50);
  const limit = seconds(config.CALL_VOICEMAIL_SECONDS, 60, MAX_RECORD_SECONDS) || 60;
  const recording = [];
  let recordingOn = false;
  let recorded = 0;
  let limitTimer = null;

  const greeting = greetingPcm().catch((err) => {
    console.warn("[Voicemail] greeting unavailable, using beep only:", err?.message || err);
    return null;
  });

  const recorder = screeningOn()
    ? createConversationRecorder({ maxSeconds: SCREEN_RECORD_SECONDS })
    : null;
  const screen = recorder
    ? createScreen(client, call, {
        onAiAudio: (pcm, startMs) => recorder.addAiAudio(pcm, startMs),
        onAiInterrupted: (nowMs) => recorder.truncateAiAfter(nowMs),
      })
    : null;
  let screened = false;
  let useRecorder = Boolean(screen && recorder);

  let played = false;
  let fallbackTimer = null;
  const playGreeting = async () => {
    if (played || call.ended) return;
    played = true;
    if (screen) {
      recordingOn = true;
      recorder.start();
      if (await screen.start()) {
        screened = true;
        return;
      }
      recordingOn = false;
      useRecorder = false;
      recorder.reset();
      recording.length = 0;
      recorded = 0;
    }
    const pcm = await greeting;
    if (call.ended) return;
    if (pcm) call.play(pcm);
    call.play(audio.beep());
    call.once("played", () => {
      recordingOn = true;
      limitTimer = setTimeout(() => call.hangup(), limit * 1000);
      limitTimer.unref?.();
    });
  };

  call.once("ready", playGreeting);
  const answerTimer = setTimeout(() => {
    screen?.connect();
    call.answer();
    fallbackTimer = setTimeout(playGreeting, 3000);
    fallbackTimer.unref?.();
  }, delay * 1000);
  answerTimer.unref?.();

  call.on("audio", (pcm) => {
    if (!recordingOn) return;
    if (useRecorder && recorder) {
      recorder.addCallerAudio(pcm);
      return;
    }
    if (recorded > (limit + 5) * audio.SAMPLE_RATE * 2) return;
    recording.push(pcm);
    recorded += pcm.length;
  });

  call.once("end", async () => {
    clearTimeout(answerTimer);
    clearTimeout(fallbackTimer);
    clearTimeout(limitTimer);
    if (!call.answered) {
      recorder?.reset();
      return;
    }

    if (screened && recorder) {
      recorder.stop(Date.now());
    }

    const pcm = Buffer.concat(recording);
    const hasAudio = screened && recorder ? recorder.hasAudio() : audio.pcmSeconds(pcm) >= 1;
    const failure = screened ? "" : screen?.error;
    if (!screened && !hasAudio && !failure) {
      recorder?.reset();
      return;
    }
    try {
      const owner = jidNormalizedUser(client.user?.id || "");
      if (!owner) return;
      const number = await callerNumber(client, call);
      const elapsed = call.activeAt ? (Date.now() - call.activeAt) / 1000 : 0;
      const duration = Math.round(
        screened ? elapsed || recorder?.totalSeconds() || 0 : audio.pcmSeconds(pcm)
      );
      const parts = [];
      if (screened) parts.push(screenReport(number, duration, screen));
      else if (hasAudio) parts.push(`📞 *Voicemail from +${number}* (${duration}s)`);
      if (failure) {
        parts.push(
          `⚠️ AI couldn't answer the call from +${number}, so the normal greeting was used.\nReason: ${failure}`
        );
      }
      if (parts.length) {
        await client.sendMessage(owner, { text: parts.join("\n\n") });
      }
      if (!hasAudio) return;

      if (screened && recorder) {
        if (isTrue(config.CALL_VOICEMAIL_DEBUG || process.env.CALL_VOICEMAIL_DEBUG)) {
          const debugPath = await recorder.saveCallerDebugCopy(number).catch(() => null);
          if (debugPath) console.log("[Voicemail] Saved caller-only debug audio:", debugPath);
        }
        const combinedVoice = await recorder.exportCombinedVoiceNote();
        if (!combinedVoice) return;
        await client.sendMessage(owner, {
          audio: combinedVoice,
          mimetype: "audio/ogg; codecs=opus",
          ptt: true,
        });
      } else {
        const voice = await audio.pcmToVoiceNote(pcm);
        await client.sendMessage(owner, {
          audio: voice,
          mimetype: "audio/ogg; codecs=opus",
          ptt: true,
        });
      }
    } catch (err) {
      console.warn("[Voicemail] failed to deliver voicemail:", err?.message || err);
    } finally {
      recorder?.reset();
    }
  });
}

function wireVoicemail(client) {
  const manager = callsFor(client);
  if (manager._voicemailWired) return;
  manager._voicemailWired = true;
  const isEnabledForCaller = (from, callerPn) =>
    isTrue(config.CALL_VOICEMAIL) && !willReject(client, from, callerPn);

  manager.onIncoming(
    (call) => handleVoicemail(client, call),
    isEnabledForCaller
  );

  const decryptNoticeAt = new Map();
  manager.on("offer_decrypt_failed", async ({ from, creator, callerPn, encType, reason }) => {
    try {
      if (!isEnabledForCaller(from, callerPn)) return;
      if (!/no session|no matching sessions|no sessions available|bad mac|key used already/i.test(String(reason || ""))) return;
      const num =
        cleanDigits(callerPn) ||
        cleanDigits(await client.signalRepository?.lidMapping?.getPNForLID?.(creator || from).catch(() => null)) ||
        cleanDigits(creator || from);
      const throttleKey = num || creator || from || "unknown";
      const now = Date.now();
      if (now - (decryptNoticeAt.get(throttleKey) || 0) < 10 * 60 * 1000) return;
      if (decryptNoticeAt.size > 100) decryptNoticeAt.clear();
      decryptNoticeAt.set(throttleKey, now);

      const owner = jidNormalizedUser(client.user?.id || "");
      if (!owner) return;
      const label = num ? `+${num}` : String(creator || from || "unknown");
      await client.sendMessage(owner, {
        text: `⚠️ Voicemail couldn't answer the call from ${label} because WhatsApp sent an encrypted call (${encType}) with no Signal session yet. Send or receive one chat message with ${label} to sync encryption keys for future calls.`,
      });
    } catch {}
  });
}

module.exports = {
  DEFAULT_GREETING,
  wireVoicemail,
  handleVoicemail,
  willReject,
  isAllowedCaller,
  greetingPcm,
  screenReport,
};
