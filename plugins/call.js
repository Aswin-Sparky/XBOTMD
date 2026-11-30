const { Sparky } = require("../lib");
const config = require("../config");
const { helpPrefix } = require("../plugins/pluginsCore/utils");
const { detectMediaKind } = require("../plugins/pluginsCore/media");
const { callsFor } = require("../lib/calls/manager");
const audio = require("../lib/calls/audio");
const video = require("../lib/calls/video");
const { DEFAULT_GREETING } = require("../lib/calls/voicemail");
const { saveMedia, deleteMedia, mediaRef } = require("../lib/database/callMedia");
const { setCallConfigVar, getCallConfig } = require("../lib/calls/settings");

const MAX_RECORD_BYTES = 10 * 60 * audio.SAMPLE_RATE * 2;
const MAX_VIDEO_BYTES = 32 * 1024 * 1024;
const MAX_GREETING_SECONDS = 30;

const isTrue = (v) => v === true || String(v || "").trim().toLowerCase() === "true";
const p = (text) => String(text || "").replaceAll("{p}", helpPrefix());
const display = (target) => String(target || "").split("@")[0].split(":")[0];
const statusText = (on) => (on ? "✅ Enabled" : "❌ Disabled");

function pickTarget(m, arg) {
  const trimmed = String(arg || "").trim();
  const digits = trimmed.replace(/[^0-9]/g, "");
  if (trimmed) {
    if (digits.length < 7 || digits.length > 15) return { target: null, invalidArg: true };
    return { target: digits, invalidArg: false };
  }
  if (!m.isGroup) return { target: m.jid || null, invalidArg: false };
  return { target: m.quoted?.sender || null, invalidArg: false };
}

function endSummary(call) {
  if (call.activeAt) return `${Math.round((Date.now() - call.activeAt) / 1000)}s`;
  if (call.endReason === "rejected") return "declined";
  return "no answer";
}

function getQuotedReply(m) {
  return m?.quoted && m.quoted.message ? m.quoted : null;
}

async function saveGreetingAudio(client, m, reply) {
  let pcm;
  try {
    const raw = await reply.download();
    if (!Buffer.isBuffer(raw) || !raw.length) throw new Error("empty audio");
    pcm = await audio.toCallPcm(raw);
  } catch {
    return await client.sendMessage(m.jid, { text: "_Couldn't read that audio._" }, { quoted: m });
  }
  pcm = pcm.subarray(0, MAX_GREETING_SECONDS * audio.SAMPLE_RATE * 2);
  const ogg = await audio.pcmToCompactOgg(pcm);
  const ref = await saveMedia("voicemail-greeting", ogg, "audio/ogg");
  await setCallConfigVar("CALL_VOICEMAIL_GREETING", ref, { client, source: "command" });
  return await client.sendMessage(m.jid, { text: "_Voicemail greeting updated._" }, { quoted: m });
}

Sparky(
  {
    name: "call",
    fromMe: true,
    desc: "Call a number from the bot, play audio or video to them and record their side",
    usage:
      ".call <number>\n.call (reply to someone or in PM)\n.call <number> (reply to audio to play it)\n.call <number> (reply to video to video call)\n.call end",
    category: "owner",
  },
  async ({ m, args, client }) => {
    if (!client) return;
    const manager = callsFor(client);
    const arg = String(args || "").trim();
    const replyText = (text) => client.sendMessage(m.jid, { text: p(text) }, { quoted: m });

    if (/^(end|stop|hangup)$/i.test(arg)) {
      const calls = manager.active();
      if (!calls.length) return await replyText("_No call in progress._");
      await Promise.all(calls.map((c) => c.hangup()));
      return await replyText(`_Hung up ${calls.length} call(s)._`);
    }

    const { target, invalidArg } = pickTarget(m, arg);
    if (invalidArg) {
      return await replyText(
        "_Invalid phone number. Use country code without + (example: {p}call 919876543210)._"
      );
    }
    if (!target) {
      return await replyText(
        "_Give a number, reply to someone, or use it in their chat. Example: {p}call 919876543210_"
      );
    }

    let playback = null;
    let clip = null;
    const reply = getQuotedReply(m);
    if (reply) {
      const mediaKind = detectMediaKind({ quoted: reply });
      if (mediaKind.isVideo) {
        let buffer;
        try {
          buffer = await reply.download();
          if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("empty video");
          clip = await video.toCallVideo(buffer);
        } catch (err) {
          console.warn("[Call] video could not be encoded:", err?.message || err);
          return await replyText("_Couldn't read that video._");
        }
        const sound = await audio.toCallPcm(buffer).catch(() => Buffer.alloc(0));
        // Pad silence to video duration so "played" fires when both streams finish
        playback = Buffer.alloc(Math.ceil(clip.seconds * audio.SAMPLE_RATE) * 2);
        sound.copy(playback);
      } else if (mediaKind.isAudio) {
        try {
          const buffer = await reply.download();
          if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("empty audio");
          playback = await audio.toCallPcm(buffer);
        } catch (err) {
          console.warn("[Call] audio could not be decoded:", err?.message || err);
          return await replyText("_Couldn't read that audio._");
        }
      }
    }

    let call;
    try {
      call = await manager.call(target, { video: Boolean(clip) });
    } catch (err) {
      const num = display(target);
      const reasons = {
        NOT_ON_WA: `_+${num} is not on WhatsApp._`,
        BAD_TARGET: p("_Give a number, reply to someone, or use it in their chat. Example: {p}call 919876543210_"),
        NO_LID: "_This session can't place calls yet. Reconnect the bot and try again._",
        SELF: "_You can't call your own number._",
        BUSY: "_A call with this contact is already in progress._",
        NO_DEVICES: `_+${num} is not on WhatsApp._`,
      };
      return await replyText(reasons[err.code] || `_Couldn't place the call: ${err.message}_`);
    }

    await replyText(
      clip
        ? `📹 _Video calling +${display(target)}…_`
        : `📞 _Calling +${display(target)}…_`
    );

    const recording = [];
    let recorded = 0;
    let recordingAt = 0;
    call.on("audio", (pcm) => {
      if (recorded >= MAX_RECORD_BYTES) return;
      recordingAt ||= Date.now();
      recording.push(pcm);
      recorded += pcm.length;
    });

    const frames = [];
    let frameBytes = 0;
    call.on("video", (frame) => {
      if (frameBytes >= MAX_VIDEO_BYTES) return;
      frames.push({ ...frame, at: Date.now() });
      frameBytes += frame.data.length;
    });

    let started = false;
    let acceptTimer = null;
    let hangupTimer = null;
    const startPlayback = () => {
      if (!playback || started || call.ended) return;
      started = true;
      if (clip) call.playVideo(clip.h264);
      call.play(playback);
      call.once("played", () => {
        hangupTimer = setTimeout(() => call.hangup(), 1500);
        hangupTimer.unref?.();
      });
    };

    call.once("accepted", () => {
      acceptTimer = setTimeout(startPlayback, 1000);
      acceptTimer.unref?.();
    });

    call.once("end", async () => {
      clearTimeout(acceptTimer);
      clearTimeout(hangupTimer);
      await client
        .sendMessage(
          m.jid,
          { text: `📞 _Call with +${display(target)} ended · ${endSummary(call)}_` },
          { quoted: m }
        )
        .catch(() => {});

      const pcm = Buffer.concat(recording);
      if (frames.length >= video.FPS) {
        try {
          const mp4 = await video.recordingToMp4(frames, { pcm, at: recordingAt });
          return await client.sendMessage(
            m.jid,
            { video: mp4, mimetype: "video/mp4" },
            { quoted: m }
          );
        } catch (err) {
          console.warn("[Call] video recording could not be saved:", err?.message || err);
        }
      }
      if (audio.pcmSeconds(pcm) < 1) return;
      try {
        const voice = await audio.pcmToVoiceNote(pcm);
        await client.sendMessage(
          m.jid,
          { audio: voice, mimetype: "audio/ogg; codecs=opus", ptt: true },
          { quoted: m }
        );
      } catch (err) {
        console.warn("[Call] voice recording could not be saved:", err?.message || err);
      }
    });
  }
);

Sparky(
  {
    name: "voicemail",
    fromMe: true,
    desc: "Let the bot answer calls you miss and send you the recording",
    usage:
      ".voicemail on/off\n.voicemail delay <seconds>\n.voicemail time <seconds>\n.voicemail greeting <text>\n.voicemail greeting (reply to audio)\n.voicemail greeting off\n.voicemail ai on/off\n.voicemail note <instructions>",
    category: "owner",
  },
  async ({ m, args, client }) => {
    if (!client) return;
    const rawArgs = String(args || "").trim();
    const [action = "", ...rest] = rawArgs ? rawArgs.split(/\s+/) : [];
    const value = rest.join(" ").trim();
    const say = (text) => client.sendMessage(m.jid, { text: p(text) }, { quoted: m });
    const current = await getCallConfig(client);

    const rejectActive = isTrue(current.REJECT_CALL) || isTrue(current.CALL_BLOCK);
    const usageText =
      `Usage:\n` +
      `• {p}voicemail on/off\n` +
      `• {p}voicemail delay <seconds>\n` +
      `• {p}voicemail time <seconds>\n` +
      `• {p}voicemail greeting <text>\n` +
      `• {p}voicemail greeting (reply to an audio)\n` +
      `• {p}voicemail greeting off\n` +
      `• {p}voicemail ai on/off\n` +
      `• {p}voicemail note <instructions>`;

    switch (action.toLowerCase()) {
      case "": {
        const greetingDisplay = /^(https?:|media:)/i.test(current.CALL_VOICEMAIL_GREETING || "")
          ? "your audio"
          : current.CALL_VOICEMAIL_GREETING || DEFAULT_GREETING;
        return await say(
          `*📞 Voicemail*\n\n` +
            `When a call isn't picked up, the bot answers, plays a greeting and a beep, records the caller and sends the recording to your own chat.\n\n` +
            `• \`{p}voicemail on\` / \`off\`\n` +
            `• \`{p}voicemail delay <seconds>\` - ring time before answering\n` +
            `• \`{p}voicemail time <seconds>\` - longest recording\n` +
            `• \`{p}voicemail greeting <text>\` (or reply to an audio)\n` +
            `• \`{p}voicemail greeting off\` - default greeting\n` +
            `• \`{p}voicemail ai on\` / \`off\` - a Gemini assistant talks to the caller\n` +
            `• \`{p}voicemail note <instructions>\` - how the assistant should answer\n\n` +
            `*Status:* ${statusText(isTrue(current.CALL_VOICEMAIL))}\n` +
            `*Delay:* ${String(current.CALL_VOICEMAIL_DELAY ?? "").trim() || "15"}s\n` +
            `*Max recording:* ${String(current.CALL_VOICEMAIL_SECONDS ?? "").trim() || "60"}s\n` +
            `*Greeting:* ${greetingDisplay}\n` +
            `*AI screening:* ${statusText(isTrue(current.CALL_VOICEMAIL_AI))}`
        );
      }

      case "ai": {
        const state = value.toLowerCase();
        if (state === "off") {
          await setCallConfigVar("CALL_VOICEMAIL_AI", "false", { client, source: "command" });
          return await say("_AI call screening is off. Voicemail uses the normal greeting._");
        }
        if (state !== "on") return await say(usageText);
        if (!String(current.GEMINI_API_KEY || "").trim()) {
          return await say("_Set your Gemini key first: {p}setvar GEMINI_API_KEY=your_api_key_");
        }
        await setCallConfigVar("CALL_VOICEMAIL_AI", "true", { client, source: "command" });
        await setCallConfigVar("CALL_VOICEMAIL", "true", { client, source: "command" });
        if (rejectActive) {
          return await say(
            "*✅ Voicemail enabled*\n\nCall rejection is also on, so only numbers in ALLOWED_CALLS reach voicemail."
          );
        }
        return await say(
          "_AI call screening is on. Calls you don't pick up are answered by Gemini, which takes a message and sends you a summary. Call audio is sent to Google._"
        );
      }

      case "note": {
        const note = rawArgs.replace(/^\S+\s*/, "").trim() || String(m.quoted?.text || "").trim();
        if (!note) {
          const currentNote = String(current.CALL_VOICEMAIL_NOTE || "").trim();
          return await say(
            currentNote
              ? `*Assistant instructions*\n\n${currentNote}\n\n_Remove them with {p}voicemail note off_`
              : "_No instructions set. Add them with {p}voicemail note <instructions>_"
          );
        }
        const clear = /^(off|reset|clear)$/i.test(note);
        await setCallConfigVar("CALL_VOICEMAIL_NOTE", clear ? "" : note, { client, source: "command" });
        return await say(clear ? "_The assistant's note is removed._" : "_The assistant's note is updated._");
      }

      case "on":
        await setCallConfigVar("CALL_VOICEMAIL", "true", { client, source: "command" });
        if (rejectActive) {
          return await say(
            "*✅ Voicemail enabled*\n\nCall rejection is also on, so only numbers in ALLOWED_CALLS reach voicemail."
          );
        }
        return await say("*✅ Voicemail enabled*\n\nCalls you don't pick up will be answered by the bot.");

      case "off":
        await setCallConfigVar("CALL_VOICEMAIL", "false", { client, source: "command" });
        return await say("*❌ Voicemail disabled*");

      case "delay":
      case "time": {
        const isDelay = action.toLowerCase() === "delay";
        const min = isDelay ? 0 : 5;
        const max = isDelay ? 50 : 300;
        if (!/^\d+$/.test(value)) {
          return await say(`_Give a number of seconds between ${min} and ${max}._`);
        }
        const n = Number.parseInt(value, 10);
        if (!Number.isFinite(n) || n < min || n > max) {
          return await say(`_Give a number of seconds between ${min} and ${max}._`);
        }
        if (isDelay) {
          await setCallConfigVar("CALL_VOICEMAIL_DELAY", String(n), { client, source: "command" });
          return await say(`_Voicemail now answers after ${n}s of ringing._`);
        }
        await setCallConfigVar("CALL_VOICEMAIL_SECONDS", String(n), { client, source: "command" });
        return await say(`_Voicemail recordings now stop after ${n}s._`);
      }

      case "greeting": {
        const reply = getQuotedReply(m);
        const mediaKind = reply ? detectMediaKind({ quoted: reply }) : { isAudio: false, isVideo: false };
        if (!value && (mediaKind.isAudio || mediaKind.isVideo)) {
          return await saveGreetingAudio(client, m, reply);
        }
        if (!value) return await say(usageText);
        if (/^(off|reset|default)$/i.test(value)) {
          if (mediaRef(current.CALL_VOICEMAIL_GREETING)) await deleteMedia("voicemail-greeting");
          await setCallConfigVar("CALL_VOICEMAIL_GREETING", "", { client, source: "command" });
          return await say("_Voicemail greeting reset to the default._");
        }
        await setCallConfigVar("CALL_VOICEMAIL_GREETING", value, { client, source: "command" });
        return await say("_Voicemail greeting updated._");
      }

      default:
        return await say(usageText);
    }
  }
);
