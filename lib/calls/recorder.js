const fs = require("fs");
const path = require("path");
const audio = require("./audio");
const { ffmpeg, uniqueTempPath, getTempSubdir, removeFiles } = require("../../plugins/pluginsCore/ffmpeg");

const SAMPLE_RATE = audio.SAMPLE_RATE; // 16000 Hz mono s16le
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000; // 32 bytes/ms
const DEFAULT_MAX_SECONDS = 185;
const JITTER_TOLERANCE_BYTES = 160 * BYTES_PER_MS;
const STREAM_CHUNK_BYTES = 64 * 1024;
const SILENCE_BLOCK = Buffer.alloc(STREAM_CHUNK_BYTES);

const evenBytes = (n) => {
  const v = Math.floor(Number(n) || 0);
  return v > 0 ? v & ~1 : 0;
};

function makeWavHeader(pcmByteLen, sampleRate = SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmByteLen, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmByteLen, 40);
  return header;
}

async function writeZeroGap(fh, bytes) {
  let left = evenBytes(bytes);
  while (left > 0) {
    const n = Math.min(left, SILENCE_BLOCK.length);
    await fh.write(SILENCE_BLOCK, 0, n);
    left -= n;
  }
}

async function writeSparseWav(segments, filePath) {
  let totalBytes = 0;
  for (const seg of segments) {
    const start = Math.max(totalBytes, evenBytes(seg.startBytes));
    const pcmLen = evenBytes(seg.pcm.length);
    if (pcmLen > 0) totalBytes = start + pcmLen;
  }

  const fh = await fs.promises.open(filePath, "w");
  try {
    await fh.write(makeWavHeader(totalBytes, SAMPLE_RATE));
    let cursor = 0;
    for (const seg of segments) {
      const pcmLen = evenBytes(seg.pcm.length);
      if (pcmLen <= 0) continue;
      const start = Math.max(cursor, evenBytes(seg.startBytes));
      if (start > cursor) {
        await writeZeroGap(fh, start - cursor);
        cursor = start;
      }
      await fh.write(seg.pcm, 0, pcmLen);
      cursor += pcmLen;
    }
    return totalBytes;
  } finally {
    await fh.close().catch(() => {});
  }
}

function encodeMixedOgg(callerWav, aiWav, filterChain) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const cmd = ffmpeg(callerWav)
      .input(aiWav)
      .complexFilter(filterChain, "mixout")
      .outputOptions([
        "-c:a",
        "libopus",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-b:a",
        "48k",
        "-application",
        "voip",
        "-map_metadata",
        "-1",
      ])
      .format("ogg")
      .on("error", reject);

    const out = cmd.pipe();
    out.on("data", (c) => chunks.push(c));
    out.on("end", () => resolve(Buffer.concat(chunks)));
    out.on("error", reject);
  });
}

function encodeSingleWavToOgg(wavPath, audioFilters = []) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let cmd = ffmpeg(wavPath);
    if (audioFilters.length) cmd = cmd.audioFilters(audioFilters);
    const out = cmd
      .audioCodec("libopus")
      .audioChannels(1)
      .audioFrequency(48000)
      .audioBitrate("48k")
      .outputOptions(["-application", "voip", "-map_metadata", "-1"])
      .format("ogg")
      .on("error", reject)
      .pipe();

    out.on("data", (c) => chunks.push(c));
    out.on("end", () => resolve(Buffer.concat(chunks)));
    out.on("error", reject);
  });
}

function createConversationRecorder({ maxSeconds = DEFAULT_MAX_SECONDS } = {}) {
  const maxBytesPerTrack = Math.max(1, maxSeconds) * SAMPLE_RATE * 2;
  const callerSegments = [];
  const aiSegments = [];

  let active = false;
  let timelineStartMs = 0;
  let stoppedAtMs = 0;
  let callerCursorBytes = 0;
  let callerStoredBytes = 0;
  let aiCursorBytes = 0;
  let aiStoredBytes = 0;

  const start = (nowMs = Date.now()) => {
    if (active) return;
    active = true;
    timelineStartMs = nowMs;
    stoppedAtMs = 0;
  };

  const reset = () => {
    active = false;
    timelineStartMs = 0;
    stoppedAtMs = 0;
    callerSegments.length = 0;
    aiSegments.length = 0;
    callerCursorBytes = 0;
    callerStoredBytes = 0;
    aiCursorBytes = 0;
    aiStoredBytes = 0;
  };

  const addCallerAudio = (pcm, nowMs = Date.now()) => {
    if (!active || !Buffer.isBuffer(pcm)) return;
    const len = evenBytes(pcm.length);
    if (len <= 0 || callerStoredBytes >= maxBytesPerTrack) return;

    const remaining = maxBytesPerTrack - callerStoredBytes;
    const sliceLen = Math.min(len, remaining);
    const chunk = sliceLen === pcm.length ? pcm : pcm.subarray(0, sliceLen);

    const wallEndBytes = evenBytes(Math.max(0, (nowMs - timelineStartMs) * BYTES_PER_MS));
    let startBytes;
    if (callerSegments.length === 0) {
      startBytes = Math.max(0, evenBytes(wallEndBytes - chunk.length));
    } else {
      const driftBytes = wallEndBytes - (callerCursorBytes + chunk.length);
      if (driftBytes > JITTER_TOLERANCE_BYTES) {
        // Preserve genuine silence/DTX pauses between caller speech bursts
        startBytes = evenBytes(Math.max(callerCursorBytes, wallEndBytes - chunk.length));
      } else {
        startBytes = callerCursorBytes;
      }
    }

    callerSegments.push({ startBytes, endBytes: startBytes + chunk.length, pcm: chunk });
    callerCursorBytes = startBytes + chunk.length;
    callerStoredBytes += chunk.length;
  };

  const addAiAudio = (pcm, startMs = Date.now()) => {
    if (!active || !Buffer.isBuffer(pcm)) return;
    const len = evenBytes(pcm.length);
    if (len <= 0 || aiStoredBytes >= maxBytesPerTrack) return;

    const remaining = maxBytesPerTrack - aiStoredBytes;
    const sliceLen = Math.min(len, remaining);
    const chunk = sliceLen === pcm.length ? pcm : pcm.subarray(0, sliceLen);

    let startBytes = evenBytes(Math.max(0, (startMs - timelineStartMs) * BYTES_PER_MS));
    if (startBytes < aiCursorBytes) {
      startBytes = aiCursorBytes;
    }

    aiSegments.push({ startBytes, endBytes: startBytes + chunk.length, pcm: chunk });
    aiCursorBytes = startBytes + chunk.length;
    aiStoredBytes += chunk.length;
  };

  const truncateAiAfter = (cutoffMs = Date.now()) => {
    if (!timelineStartMs || !aiSegments.length) return;
    const cutoffBytes = evenBytes(Math.max(0, (cutoffMs - timelineStartMs) * BYTES_PER_MS));
    while (aiSegments.length) {
      const last = aiSegments[aiSegments.length - 1];
      if (last.endBytes <= cutoffBytes) break;
      if (last.startBytes >= cutoffBytes) {
        aiSegments.pop();
        aiStoredBytes = Math.max(0, aiStoredBytes - last.pcm.length);
      } else {
        const keepLen = evenBytes(cutoffBytes - last.startBytes);
        const dropped = last.pcm.length - keepLen;
        if (keepLen <= 0) {
          aiSegments.pop();
          aiStoredBytes = Math.max(0, aiStoredBytes - last.pcm.length);
        } else {
          last.pcm = last.pcm.subarray(0, keepLen);
          last.endBytes = last.startBytes + keepLen;
          aiStoredBytes = Math.max(0, aiStoredBytes - dropped);
        }
        break;
      }
    }
    aiCursorBytes = aiSegments.length ? aiSegments[aiSegments.length - 1].endBytes : 0;
  };

  const stop = (nowMs = Date.now()) => {
    if (!active) return;
    active = false;
    stoppedAtMs = nowMs;
    truncateAiAfter(nowMs);
  };

  const totalBytes = () => {
    const callerEnd = callerSegments.length ? callerSegments[callerSegments.length - 1].endBytes : 0;
    const aiEnd = aiSegments.length ? aiSegments[aiSegments.length - 1].endBytes : 0;
    return Math.max(callerEnd, aiEnd);
  };

  const totalSeconds = () => totalBytes() / 2 / SAMPLE_RATE;

  const hasCallerAudio = () => callerStoredBytes >= SAMPLE_RATE * 2;
  const hasAiAudio = () => aiStoredBytes >= SAMPLE_RATE * 2;
  const hasAudio = () => totalBytes() >= SAMPLE_RATE * 2 && (callerStoredBytes > 0 || aiStoredBytes > 0);

  const exportCallerVoiceNote = async () => {
    if (!callerSegments.length) return null;
    const wavPath = uniqueTempPath("call-caller-only.wav");
    try {
      await writeSparseWav(callerSegments, wavPath);
      try {
        return await encodeSingleWavToOgg(wavPath, [
          "highpass=f=80",
          "afftdn=nf=-25",
          "loudnorm=I=-16:TP=-1.5:LRA=11",
        ]);
      } catch {
        return await encodeSingleWavToOgg(wavPath, []);
      }
    } finally {
      await removeFiles([wavPath]);
    }
  };

  const saveCallerDebugCopy = async (label = "caller") => {
    const voice = await exportCallerVoiceNote().catch(() => null);
    if (!voice) return null;
    const dir = getTempSubdir("voicemail-debug");
    const safe = String(label || "caller").replace(/[^a-zA-Z0-9_-]/g, "");
    const outPath = path.join(dir, `${safe}_${Date.now()}.ogg`);
    await fs.promises.writeFile(outPath, voice);
    return outPath;
  };

  const exportCombinedVoiceNote = async () => {
    if (!callerSegments.length && !aiSegments.length) return null;

    if (!aiSegments.length) {
      return await exportCallerVoiceNote();
    }

    if (!callerSegments.length) {
      const aiWav = uniqueTempPath("call-ai-only.wav");
      try {
        await writeSparseWav(aiSegments, aiWav);
        try {
          return await encodeSingleWavToOgg(aiWav, ["loudnorm=I=-16:TP=-1.5:LRA=11"]);
        } catch {
          return await encodeSingleWavToOgg(aiWav, []);
        }
      } finally {
        await removeFiles([aiWav]);
      }
    }

    const callerWav = uniqueTempPath("call-mix-caller.wav");
    const aiWav = uniqueTempPath("call-mix-ai.wav");
    try {
      await writeSparseWav(callerSegments, callerWav);
      await writeSparseWav(aiSegments, aiWav);

      try {
        return await encodeMixedOgg(
          callerWav,
          aiWav,
          "[0:a]highpass=f=80,afftdn=nf=-25[human];[human][1:a]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95,loudnorm=I=-16:TP=-1.5:LRA=11[mixout]"
        );
      } catch {
        try {
          return await encodeMixedOgg(
            callerWav,
            aiWav,
            "[0:a][1:a]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[mixout]"
          );
        } catch {
          return await encodeMixedOgg(
            callerWav,
            aiWav,
            "[0:a][1:a]amix=inputs=2:duration=longest:dropout_transition=0,volume=2[mixout]"
          );
        }
      }
    } finally {
      await removeFiles([callerWav, aiWav]);
    }
  };

  return {
    start,
    reset,
    stop,
    addCallerAudio,
    addAiAudio,
    truncateAiAfter,
    totalSeconds,
    hasCallerAudio,
    hasAiAudio,
    hasAudio,
    exportCallerVoiceNote,
    exportCombinedVoiceNote,
    saveCallerDebugCopy,
    get callerBytes() {
      return callerStoredBytes;
    },
    get aiBytes() {
      return aiStoredBytes;
    },
    get callerSegments() {
      return callerSegments;
    },
    get aiSegments() {
      return aiSegments;
    },
    get stoppedAtMs() {
      return stoppedAtMs;
    },
  };
}

module.exports = {
  createConversationRecorder,
  writeSparseWav,
};
