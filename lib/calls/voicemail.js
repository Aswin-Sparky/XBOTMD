const { jidNormalizedUser } = require("baileys");
const config = require("../../config");
const { callsFor } = require("./manager");
const audio = require("./audio");
const { loadMedia, mediaRef } = require("../database/callMedia");
const { screeningOn, createScreen } = require("./call-screen");
const { createConversationRecorder } = require("./recorder");
const { aiTTS } = require("../../plugins/pluginsCore/aiTts");
const configService = require("../config/configService");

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

function isAllowedCaller(client, from, callerPn, settings = config) {
  const cfg = settings || config;
  const callerNums = new Set([cleanDigits(from), cleanDigits(callerPn)].filter(Boolean));
  const allowedSet = new Set(
    [
      cleanDigits(client?.user?.id),
      cleanDigits(client?.user?.lid),
      ...String(cfg.SUDO || "").split(",").map(cleanDigits),
      ...String(cfg.ALLOWED_CALLS || "").split(",").map(cleanDigits),
    ].filter(Boolean)
  );
  return [...callerNums].some((num) => allowedSet.has(num));
}

function willReject(client, from, callerPn, settings = config) {
  const cfg = settings || config;
  const rejectOn = isTrue(cfg.REJECT_CALL) || isTrue(cfg.CALL_BLOCK);
  return rejectOn && !isAllowedCaller(client, from, callerPn, cfg);
}

async function speak(text, settings = config) {
  const language = String(settings?.LANGUAGE || "").toLowerCase();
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

async function greetingPcm(settings = config, botId = "global") {
  const source = String(settings?.CALL_VOICEMAIL_GREETING || "").trim() || DEFAULT_GREETING;
  const language = String(settings?.LANGUAGE || "english").toLowerCase();
  const cacheKey = `${botId}:${language}:${source}`;
  if (greetings.has(cacheKey)) return greetings.get(cacheKey);
  let pcm;
  const stored = mediaRef(source);
  if (stored) {
    const media = await loadMedia(stored);
    if (!media) throw new Error("stored greeting is missing");
    pcm = await audio.toCallPcm(media.data);
  } else if (/^https?:\/\//i.test(source)) {
    pcm = await audio.toCallPcm(await audio.fetchBuffer(source));
  } else {
    pcm = await speak(source, settings);
  }
  if (greetings.size > 20) greetings.clear();
  greetings.set(cacheKey, pcm);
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

function handleVoicemail(client, call, options = {}) {
  const offerReceivedAt = Date.now();
  const botId = configService.resolveBotId(client);
  let cleanedUp = false;
  let answerTimer = null;
  let fallbackTimer = null;
  let limitTimer = null;

  const recording = [];
  let recordingOn = false;
  let recorded = 0;

  let settings = options.settings || null;
  let screen = null;
  let recorder = null;
  let screened = false;
  let useRecorder = false;
  let limit = 60;
  let greetingPromise = null;
  let played = false;
  let readyBeforeInit = false;

  const playGreeting = async () => {
    if (played || call.ended || cleanedUp) return;
    played = true;
    if (screen && recorder) {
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
    const pcm = await (greetingPromise || Promise.resolve(null));
    if (call.ended || cleanedUp) return;
    if (pcm) call.play(pcm);
    call.play(audio.beep());
    call.once("played", () => {
      if (call.ended || cleanedUp) return;
      recordingOn = true;
      limitTimer = setTimeout(() => call.hangup(), limit * 1000);
      limitTimer.unref?.();
    });
  };

  call.once("ready", () => {
    if (settings) playGreeting();
    else readyBeforeInit = true;
  });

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
    cleanedUp = true;
    clearTimeout(answerTimer);
    clearTimeout(fallbackTimer);
    clearTimeout(limitTimer);
    answerTimer = null;
    fallbackTimer = null;
    limitTimer = null;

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
        if (isTrue(settings?.CALL_VOICEMAIL_DEBUG || process.env.CALL_VOICEMAIL_DEBUG)) {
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

  (async () => {
    let delaySource = "override";
    if (!settings) {
      const snapshot = await configService.getEffectiveWithSources(client);
      settings = snapshot.values;
      delaySource = snapshot.sources.CALL_VOICEMAIL_DELAY || "default";
    }

    if (cleanedUp || call.ended) return;

    const delay = seconds(settings.CALL_VOICEMAIL_DELAY, 15, 50);
    limit = seconds(settings.CALL_VOICEMAIL_SECONDS, 60, MAX_RECORD_SECONDS) || 60;

    console.info(
      `[Voicemail] Incoming call config resolved (botId=${botId}, callId=${call.id}, delay=${delay}s [source=${delaySource}], maxRecord=${limit}s, ai=${screeningOn(settings)})`
    );

    greetingPromise = greetingPcm(settings, botId).catch((err) => {
      console.warn("[Voicemail] greeting unavailable, using beep only:", err?.message || err);
      return null;
    });

    if (screeningOn(settings)) {
      recorder = createConversationRecorder({ maxSeconds: SCREEN_RECORD_SECONDS });
      screen = createScreen(client, call, {
        settings,
        onAiAudio: (pcm, startMs) => recorder.addAiAudio(pcm, startMs),
        onAiInterrupted: (nowMs) => recorder.truncateAiAfter(nowMs),
      });
      useRecorder = true;
    }

    if (readyBeforeInit) {
      playGreeting();
    }

    const elapsedMs = Date.now() - offerReceivedAt;
    const waitMs = Math.max(0, delay * 1000 - elapsedMs);
    console.info(
      `[Voicemail] Scheduling answer timer (botId=${botId}, callId=${call.id}, delayMs=${waitMs})`
    );
    answerTimer = setTimeout(() => {
      if (cleanedUp || call.ended || call.answered) return;
      console.info(`[Voicemail] Answering call now (botId=${botId}, callId=${call.id}, ai=${Boolean(screen)})`);
      screen?.connect();
      call.answer();
      fallbackTimer = setTimeout(playGreeting, 3000);
      fallbackTimer.unref?.();
    }, waitMs);
    answerTimer.unref?.();
  })().catch((err) => {
    console.warn(`[Voicemail] initialization failed (botId=${botId}, callId=${call.id}):`, err?.message || err);
  });
}

function wireVoicemail(client) {
  const manager = callsFor(client);
  if (manager._voicemailWired) return;
  manager._voicemailWired = true;
  manager.onIncoming(
    (call) => handleVoicemail(client, call),
    async (from, callerPn) => {
      const settings = await configService.getEffectiveSettings(client);
      return isTrue(settings.CALL_VOICEMAIL) && !willReject(client, from, callerPn, settings);
    }
  );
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
