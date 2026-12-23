// Lazy barrel exports for pluginsCore.
// Preserves the exact public interface while avoiding eager imports of heavy
// modules (fluent-ffmpeg, jimp, youtube-sr, node-webpmux, cheerio, browser-id3-writer, simple-git).

const coreExports = {};

function defineLazyProperty(target, key, loader) {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = loader();
      Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      return value;
    },
  });
}

function bindLazyModule(modulePath, keys) {
  let cached;
  const load = () => {
    if (cached === undefined) cached = require(modulePath);
    return cached;
  };
  for (const key of keys) {
    defineLazyProperty(coreExports, key, () => load()[key]);
  }
}

bindLazyModule("./utils", [
  "getBuffer",
  "getJson",
  "extractUrlsFromText",
  "isUrl",
  "formatBytes",
  "formatProcessUptime",
  "helpPrefix",
  "escapeRegex",
  "removeEmojis",
  "formatItalicMessage",
  "formatItalics",
  "detectPlatform",
]);

bindLazyModule("./validation", [
  "isPrivateV4",
  "isPrivateAddress",
  "isPublicHttpUrl",
  "isBotCommand",
]);

bindLazyModule("./messageHelpers", [
  "trackBotMessage",
  "isBotSentMessage",
  "setReplySession",
  "getReplySession",
  "hasReplySession",
  "deleteReplySession",
  "runInChatQueue",
  "getClient",
  "sendTextMessage",
  "editTextMessage",
  "statusReporter",
]);

bindLazyModule("./ffmpeg", [
  "ffmpeg",
  "FFMPEG_CONCURRENCY",
  "FFMPEG_TIMEOUT_S",
  "BASE_TEMP_DIR",
  "getTempSubdir",
  "uniqueTempPath",
  "createTmpFile",
  "createFile",
  "removeFiles",
  "withTempFiles",
  "runFfmpeg",
  "execBin",
  "sweepTempDir",
  "startTempSweeper",
]);

bindLazyModule("./media", [
  "unwrapMediaMessage",
  "detectMediaKind",
  "downloadTargetMedia",
  "getToolTempDir",
  "mixAudioAndVideo",
  "mergeVideos",
  "interpolateSlowmoVideo",
  "interpolateVideoFps",
]);

bindLazyModule("./audio", [
  "convertToMp4",
  "convertToMp3",
  "appendMp3Data",
  "parseAudioData",
  "AudioData",
  "audioToBlackVideo",
  "applyAudioFilter",
  "audioSlow",
  "audioSpeed",
  "audioBass",
  "audioBlow",
  "audioDeep",
  "audioEarrape",
  "audioFast",
  "audioFat",
  "audioNightcore",
  "audioReverse",
  "audioSquirrel",
]);

bindLazyModule("./converters", [
  "addExifToWebP",
  "addStickerMetaData",
  "imageToWebP",
  "videoToWebP",
  "webpToMp4",
  "rotateMedia",
  "trimMedia",
]);

bindLazyModule("./language", [
  "language",
  "getString",
]);

bindLazyModule("./misc", [
  "updatefullpp",
  "generateProfilePicture",
]);

bindLazyModule("./group", [
  "getGroupTarget",
  "getWarnRecord",
  "addWarn",
  "resetWarn",
  "getWarnCount",
]);

bindLazyModule("./ytdlp", [
  "ytmp4Sessions",
  "getYouTubeQualities",
  "downloadAndSendVideo",
]);

bindLazyModule("./bgm", [
  "parseGistUrl",
  "parseBgmData",
  "fetchGistBgm",
  "syncBgmFromGist",
  "ensureInitialized",
  "getActiveBgm",
  "setCustomGist",
  "resetToDefault",
  "getBgmStatus",
]);

bindLazyModule("./pluginInstaller", [
  "fetchPluginCode",
  "extractPluginName",
  "isValidPluginCode",
  "restoreExternalPlugins",
]);

bindLazyModule("./gis", [
  "gis",
  "pinterestSearch",
]);

bindLazyModule("./aiTts", [
  "aiTTS",
  "AI_TTS_VOICES",
  "getVoice",
]);

defineLazyProperty(coreExports, "fancy", () => require("./fancy"));
defineLazyProperty(coreExports, "appClient", () => require("./app"));
defineLazyProperty(coreExports, "ytAuth", () => require("./youtubeAuth"));
defineLazyProperty(coreExports, "ytEngine", () => require("./youtubeEngine"));
defineLazyProperty(coreExports, "ytHelpers", () => require("./youtube"));
defineLazyProperty(coreExports, "bgmService", () => require("./bgm"));

module.exports = coreExports;
