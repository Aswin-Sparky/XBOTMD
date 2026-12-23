const path = require("path");
const config = require("../config");

const DEFAULT_LITE_PLUGINS = Object.freeze([
  "_app.js",
  "_menu.js",
  "_plugins.js",
  "manage.js",
  "misc.js",
  "fancy.js",
  "group.js",
  "manager.js",
  "warn.js",
  "filters.js",
  "msgs.js",
  "whatsapp.js",
  "whois.js",
  "tools.js",
  "group_automation.js",
  "schedule.js",
  "sudo.js",
  "chatbot.js",
  "bgmbot.js",
  "converters.js",
  "downloader.js",
]);

const OPTIONAL_LITE_PLUGINS = Object.freeze([
  "search.js",
  "youtube.js",
  "autodl.js",
  "pdf.js",
]);

// Hard-blocked from accidental opt-in via LITE_OPTIONAL_PLUGINS.
// VoIP requires explicit LITE_ENABLE_VOIP=true; media_tools requires LITE_ALLOW_FFMPEG=true (or Full Mode).
const HEAVY_BLOCKED_IN_LITE = Object.freeze(new Set([
  "call.js",
  "media_tools.js",
]));

const DEFAULT_LITE_SET = new Set(DEFAULT_LITE_PLUGINS);
const OPTIONAL_LITE_SET = new Set(OPTIONAL_LITE_PLUGINS);

function normalizePluginFile(name) {
  const base = path.basename(String(name || "").trim()).toLowerCase();
  if (!base) return "";
  return base.endsWith(".js") ? base : `${base}.js`;
}

function parseBoolEnv(value, fallback = false) {
  if (typeof value === "boolean") return value;
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseProfile(raw) {
  const val = String(raw || process.env.BOT_PROFILE || config.BOT_PROFILE || "full")
    .trim()
    .toLowerCase();
  if (val === "lite" || val === "full") return val;
  return "full";
}

function getProfile() {
  return parseProfile(process.env.BOT_PROFILE ?? config.BOT_PROFILE);
}

function isLiteMode() {
  return getProfile() === "lite";
}

function getOptionalPluginsSet() {
  const raw = process.env.LITE_OPTIONAL_PLUGINS ?? config.LITE_OPTIONAL_PLUGINS ?? "";
  const set = new Set();
  for (const part of String(raw).split(",")) {
    const file = normalizePluginFile(part);
    if (!file) continue;
    // Never let optional list accidentally enable VoIP or heavy media tools
    if (HEAVY_BLOCKED_IN_LITE.has(file)) continue;
    set.add(file);
  }
  return set;
}

function getDisabledPluginsSet() {
  const raw = process.env.LITE_DISABLED_PLUGINS ?? config.LITE_DISABLED_PLUGINS ?? "";
  const set = new Set();
  for (const part of String(raw).split(",")) {
    const file = normalizePluginFile(part);
    if (file) set.add(file);
  }
  return set;
}

function isOptionalPluginEnabled(name) {
  const file = normalizePluginFile(name);
  if (!file) return false;
  if (!isLiteMode()) return true;
  return getOptionalPluginsSet().has(file);
}

function isFfmpegEnabled() {
  if (!isLiteMode()) return true;
  return parseBoolEnv(process.env.LITE_ALLOW_FFMPEG ?? config.LITE_ALLOW_FFMPEG, false);
}

function isVoipEnabled() {
  if (!isLiteMode()) return true;
  return parseBoolEnv(process.env.LITE_ENABLE_VOIP ?? config.LITE_ENABLE_VOIP, false);
}

function isDashboardEnabled() {
  // Explicit DISABLE_DASHBOARD=true always disables the dashboard in any profile.
  const disableRaw = process.env.DISABLE_DASHBOARD;
  if (disableRaw !== undefined && String(disableRaw).trim() !== "") {
    if (parseBoolEnv(disableRaw, false)) return false;
    // If user explicitly set DISABLE_DASHBOARD=false AND did NOT set LITE_ENABLE_DASHBOARD=false
    if (isLiteMode()) {
      const liteDashRaw = process.env.LITE_ENABLE_DASHBOARD;
      if (liteDashRaw !== undefined && String(liteDashRaw).trim() !== "") {
        return parseBoolEnv(liteDashRaw, false);
      }
      return true;
    }
    return true;
  }

  if (isLiteMode()) {
    return parseBoolEnv(process.env.LITE_ENABLE_DASHBOARD ?? config.LITE_ENABLE_DASHBOARD, false);
  }
  return !parseBoolEnv(config.DISABLE_DASHBOARD, false);
}

function isUpdateCheckerEnabled() {
  const raw = process.env.ENABLE_UPDATE_CHECKER;
  if (raw !== undefined && String(raw).trim() !== "") {
    return parseBoolEnv(raw, true);
  }
  return !isLiteMode();
}

function shouldLoadPlugin(filename) {
  const file = normalizePluginFile(filename);
  if (!file) return false;

  const disabled = getDisabledPluginsSet();
  if (disabled.has(file)) return false;

  if (!isLiteMode()) return true;

  if (file === "call.js") return isVoipEnabled();
  if (file === "media_tools.js") return isFfmpegEnabled();

  if (DEFAULT_LITE_SET.has(file)) return true;
  if (OPTIONAL_LITE_SET.has(file)) {
    return getOptionalPluginsSet().has(file);
  }

  // External/custom plugins are allowed unless explicitly disabled via LITE_DISABLED_PLUGINS
  return true;
}

function getMaxMediaMB() {
  const fallback = isLiteMode() ? 25 : 200;
  const raw = process.env.LITE_MAX_MEDIA_MB ?? config.LITE_MAX_MEDIA_MB;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.min(2000, Math.max(1, parsed));
  }
  return fallback;
}

function getMaxMediaBytes() {
  return Math.floor(getMaxMediaMB() * 1024 * 1024);
}

function getMediaConcurrency() {
  return isLiteMode() ? 2 : 5;
}

function getFfmpegConcurrency() {
  const raw = process.env.FFMPEG_CONCURRENCY ?? config.FFMPEG_CONCURRENCY;
  const parsed = parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed >= 1) {
    return Math.min(8, parsed);
  }
  return isLiteMode() ? 1 : 2;
}

function getMongoPoolOptions() {
  const rawMax = process.env.MONGO_MAX_POOL_SIZE ?? config.MONGO_MAX_POOL_SIZE;
  const parsedMax = parseInt(rawMax, 10);
  const defaultMax = isLiteMode() ? 5 : 15;
  const maxPoolSize = Number.isFinite(parsedMax) && parsedMax >= 1
    ? Math.min(50, parsedMax)
    : defaultMax;
  const minPoolSize = isLiteMode() ? 0 : Math.min(2, maxPoolSize);
  return { maxPoolSize, minPoolSize };
}

function getCacheLimits() {
  if (isLiteMode()) {
    return {
      groupMaxKeys: 150,
      groupStdTTL: 1800,
      dbCacheMax: 150,
      messageStoreMax: 500,
      processedVoMax: 150,
      audioCacheMax: 15,
    };
  }
  return {
    groupMaxKeys: 500,
    groupStdTTL: 3600,
    dbCacheMax: 500,
    messageStoreMax: 3000,
    processedVoMax: 500,
    audioCacheMax: 50,
  };
}

function getProfileSummary() {
  const pool = getMongoPoolOptions();
  return {
    profile: getProfile(),
    liteMode: isLiteMode(),
    dashboardEnabled: isDashboardEnabled(),
    voipEnabled: isVoipEnabled(),
    ffmpegEnabled: isFfmpegEnabled(),
    updateCheckerEnabled: isUpdateCheckerEnabled(),
    maxMediaMB: getMaxMediaMB(),
    ffmpegConcurrency: getFfmpegConcurrency(),
    mongoPool: pool,
    optionalPlugins: Array.from(getOptionalPluginsSet()),
    disabledPlugins: Array.from(getDisabledPluginsSet()),
  };
}

module.exports = {
  DEFAULT_LITE_PLUGINS,
  OPTIONAL_LITE_PLUGINS,
  HEAVY_BLOCKED_IN_LITE,
  getProfile,
  isLiteMode,
  isFfmpegEnabled,
  isVoipEnabled,
  isDashboardEnabled,
  isUpdateCheckerEnabled,
  isOptionalPluginEnabled,
  shouldLoadPlugin,
  getOptionalPluginsSet,
  getDisabledPluginsSet,
  getMaxMediaMB,
  getMaxMediaBytes,
  getMediaConcurrency,
  getFfmpegConcurrency,
  getMongoPoolOptions,
  getCacheLimits,
  getProfileSummary,
};
