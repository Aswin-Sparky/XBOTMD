const { Sparky, isPublic } = require("../lib");
const fs = require("fs");
const path = require("path");
const {
  detectMediaKind,
  downloadTargetMedia,
  getToolTempDir,
  mixAudioAndVideo,
  mergeVideos,
  interpolateSlowmoVideo,
  interpolateVideoFps,
} = require("./pluginsCore/media");
const { removeFiles } = require("./pluginsCore/ffmpeg");

const tempAvDir = getToolTempDir("xbot_avmix");
const tempVmDir = getToolTempDir("xbot_vmix");

Sparky(
  {
    name: "avmix",
    fromMe: isPublic,
    category: "tools",
    desc: "Mixes an audio track with a video",
  },
  async ({ m }) => {
    const chatKey = m.jid.replace(/[^a-zA-Z0-9_-]/g, "_");
    const audioPath = path.join(tempAvDir, `${chatKey}_audio.mp3`);
    const videoPath = path.join(tempAvDir, `${chatKey}_video.mp4`);
    const outputPath = path.join(tempAvDir, `${chatKey}_merged.mp4`);
    const { target, isAudio, isVideo } = detectMediaKind(m);

    if (isAudio) {
      const mediaBuffer = await downloadTargetMedia(m, target);
      fs.writeFileSync(audioPath, mediaBuffer);
      if (fs.existsSync(videoPath)) {
        await m.reply("Audio added! Both video and audio are ready, processing mix...");
      } else {
        return await m.reply(`Audio added! Now reply to a video with *${m.prefix}avmix* to merge.`);
      }
    } else if (isVideo) {
      const mediaBuffer = await downloadTargetMedia(m, target);
      fs.writeFileSync(videoPath, mediaBuffer);
      if (fs.existsSync(audioPath)) {
        await m.reply("Video added! Both video and audio are ready, processing mix...");
      } else {
        return await m.reply(`Video added! Now reply to an audio with *${m.prefix}avmix* to merge.`);
      }
    }

    if (!fs.existsSync(audioPath) || !fs.existsSync(videoPath)) {
      return await m.reply(
        `Need both a video and an audio file!\n\n` +
          `1. Reply to an audio with *${m.prefix}avmix*\n` +
          `2. Reply to a video with *${m.prefix}avmix*\n` +
          `3. Bot will mix them together!`
      );
    }

    try {
      await m.react("⏳");
      const result = await mixAudioAndVideo(videoPath, audioPath, outputPath);
      await m.sendMsg(m.jid, result, { quoted: m }, "video");
      await m.react("✅");
    } catch (err) {
      console.error("avmix error:", err);
      await m.react("❌");
      await m.reply("Failed to mix audio and video: " + err.message);
    } finally {
      await removeFiles([audioPath, videoPath, outputPath]);
    }
  }
);

Sparky(
  {
    name: "vmix",
    fromMe: isPublic,
    category: "tools",
    desc: "Merges/joins two videos together sequentially",
  },
  async ({ m }) => {
    const chatKey = m.jid.replace(/[^a-zA-Z0-9_-]/g, "_");
    const video1Path = path.join(tempVmDir, `${chatKey}_v1.mp4`);
    const video2Path = path.join(tempVmDir, `${chatKey}_v2.mp4`);
    const outputPath = path.join(tempVmDir, `${chatKey}_merged.mp4`);
    const { target, isVideo } = detectMediaKind(m);

    if (!isVideo && !fs.existsSync(video1Path)) {
      return await m.reply(`Reply to a video with *${m.prefix}vmix* to add video 1!`);
    }

    if (isVideo && !fs.existsSync(video1Path)) {
      const mediaBuffer = await downloadTargetMedia(m, target);
      fs.writeFileSync(video1Path, mediaBuffer);
      return await m.reply(`Added video 1! Now reply to a second video with *${m.prefix}vmix* to merge.`);
    }

    if (isVideo && fs.existsSync(video1Path) && !fs.existsSync(video2Path)) {
      const mediaBuffer = await downloadTargetMedia(m, target);
      fs.writeFileSync(video2Path, mediaBuffer);
    }

    if (!fs.existsSync(video1Path) || !fs.existsSync(video2Path)) {
      return await m.reply(`Added video 1! Reply to the second video with *${m.prefix}vmix* to merge.`);
    }

    try {
      await m.react("⏳");
      await m.reply("Merging videos, please wait...");
      const result = await mergeVideos(video1Path, video2Path, outputPath, tempVmDir);
      await m.sendMsg(m.jid, result, { quoted: m }, "video");
      await m.react("✅");
    } catch (err) {
      console.error("vmix error:", err);
      await m.react("❌");
      await m.reply("Failed to merge videos: " + err.message);
    } finally {
      await removeFiles([video1Path, video2Path, outputPath]);
    }
  }
);

Sparky(
  {
    name: "slowmo",
    fromMe: isPublic,
    category: "tools",
    desc: "Video to smooth slow motion with motion interpolation",
  },
  async ({ m }) => {
    const { target, isVideo, isAudio } = detectMediaKind(m);
    if (isAudio && !isVideo) return;
    if (!isVideo) return await m.reply("Reply to a video!");

    try {
      await m.react("⏳");
      await m.reply("Motion interpolating and rendering smooth slow motion...");
      const mediaBuffer = await downloadTargetMedia(m, target);
      const result = await interpolateSlowmoVideo(mediaBuffer);
      await m.sendMsg(m.jid, result, { quoted: m }, "video");
      await m.react("✅");
    } catch (err) {
      console.error("slowmo error:", err);
      await m.react("❌");
      await m.reply("Failed to process slowmo: " + err.message);
    }
  }
);

Sparky(
  {
    name: "interp",
    alias: ["interrupt"],
    fromMe: isPublic,
    category: "tools",
    desc: "Increases video's frame rate (FPS) via motion interpolation",
  },
  async ({ m, args }) => {
    const { target, isVideo } = detectMediaKind(m);
    if (!isVideo) return await m.reply("Reply to a video!");

    const fps = parseInt((args || "").trim(), 10) || 60;
    if (fps < 15 || fps > 120) return await m.reply("FPS must be between 15 and 120!");

    try {
      await m.react("⏳");
      await m.reply(`Interpolating video to ${fps} FPS... Please wait.`);
      const mediaBuffer = await downloadTargetMedia(m, target);
      const result = await interpolateVideoFps(mediaBuffer, fps);
      await m.sendMsg(m.jid, result, { quoted: m }, "video");
      await m.react("✅");
    } catch (err) {
      console.error("interp error:", err);
      await m.react("❌");
      await m.reply("Failed to interpolate video: " + err.message);
    }
  }
);
