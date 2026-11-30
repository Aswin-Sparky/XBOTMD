const fs = require("fs");
const path = require("path");
const NodeCache = require("node-cache");
const config = require("../../config");
const { normalizeBotId, getBotId } = require("../database/botId");
const {
  isDbConnected,
  ensureDbConnected,
  loadPersistedEntries,
  savePersistedSetting,
  deletePersistedSetting,
  getSettingsVersion,
  bumpSettingsVersion,
} = require("../database/dashboard");
const database = require("../database/personal");
const { detectPlatform } = require("../../plugins/pluginsCore/utils");

// Snapshot initial process/hosting environment at startup BEFORE any runtime mutations.
// Runtime bot commands must NEVER use process.env as a mutable database.
let BOOT_ENV = Object.freeze({ ...process.env });

const SECRET_KEYS = new Set([
  "SESSION_ID",
  "DATABASE_URL",
  "MONGODB_URL",
  "GEMINI_API_KEY",
  "KOYEB_API_KEY",
  "RENDER_API_KEY",
  "HEROKU_API_KEY",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "GROQ_API_KEY",
  "TGTOKEN",
  "YT_COOKIE",
]);

const CONFIG_DEFS = {
  CALL_VOICEMAIL: { type: "boolean", default: false },
  CALL_VOICEMAIL_DELAY: { type: "number", min: 0, max: 50, default: "15", asString: true },
  CALL_VOICEMAIL_SECONDS: { type: "number", min: 5, max: 300, default: "60", asString: true },
  CALL_VOICEMAIL_GREETING: { type: "string", default: "" },
  CALL_VOICEMAIL_AI: { type: "boolean", default: false },
  CALL_VOICEMAIL_NOTE: { type: "string", default: "" },
  GEMINI_API_KEY: { type: "string", default: "", secret: true },
  GEMINI_LIVE_MODEL: { type: "string", default: "models/gemini-3.8-live" },
  LANGUAGE: { type: "string", default: "english" },
  REJECT_CALL: { type: "boolean", default: false },
  REJECT_CALL_TXT: { type: "string", default: "false" },
  REJECT_CALL_MSG: { type: "string", default: "_Calls are not allowed. Please don’t call again!._" },
  CALL_BLOCK: { type: "boolean", default: false },
  CALL_BLOCK_MSG: { type: "string", default: "_Calls are not allowed. Please don’t call again!._" },
  ALLOWED_CALLS: { type: "string", default: "" },
  SUDO: { type: "string", default: "917012984396" },
  WORK_TYPE: { type: "string", default: "public" },
};

const LOCAL_FILE_PLATFORMS = new Set(["VPS", "TERMUX", "LINUX", "CODESPACES", "REPLIT", "CODESANDBOX", "AWS"]);
const VERSION_CHECK_COOLDOWN_MS = 500;

const cache = new NodeCache({
  stdTTL: 300,
  checkperiod: 60,
  useClones: false,
});

const inFlightLoads = new Map();

function isSecretKey(key) {
  const upper = String(key || "").trim().toUpperCase();
  return SECRET_KEYS.has(upper) || /KEY|TOKEN|SECRET|PASSWORD|SESSION|COOKIE/i.test(upper);
}

function redactForLog(key, val) {
  if (isSecretKey(key)) {
    return val !== undefined && val !== null && String(val) !== "" ? "[REDACTED]" : "(empty)";
  }
  const str = String(val ?? "");
  return str.length > 80 ? `${str.slice(0, 77)}...` : str;
}

function parseBool(raw, fallback = false) {
  if (typeof raw === "boolean") return raw;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["true", "on", "1", "yes"].includes(s)) return true;
  if (["false", "off", "0", "no"].includes(s)) return false;
  return fallback;
}

function coerceSettingValue(key, rawValue) {
  const upper = String(key || "").trim().toUpperCase();
  const def = CONFIG_DEFS[upper];
  if (!def) {
    const strVal = String(rawValue ?? "");
    return { ok: true, key: upper, value: strVal, stringValue: strVal };
  }

  if (def.type === "boolean") {
    if (typeof rawValue !== "boolean") {
      const s = String(rawValue ?? "").trim().toLowerCase();
      if (!["true", "false", "on", "off", "1", "0", "yes", "no"].includes(s)) {
        return { ok: false, error: `${upper} must be a boolean ('true' or 'false').` };
      }
    }
    const boolVal = parseBool(rawValue, Boolean(def.default));
    return { ok: true, key: upper, value: boolVal, stringValue: boolVal ? "true" : "false" };
  }

  if (def.type === "number") {
    const str = String(rawValue ?? "").trim();
    const num = Number.parseInt(str, 10);
    if (!/^-?\d+$/.test(str) || !Number.isFinite(num)) {
      return { ok: false, error: `${upper} must be an integer between ${def.min} and ${def.max}.` };
    }
    if ((def.min !== undefined && num < def.min) || (def.max !== undefined && num > def.max)) {
      return { ok: false, error: `${upper} must be an integer between ${def.min} and ${def.max}.` };
    }
    return {
      ok: true,
      key: upper,
      value: def.asString ? String(num) : num,
      stringValue: String(num),
    };
  }

  const strVal = String(rawValue ?? "");
  return { ok: true, key: upper, value: strVal, stringValue: strVal };
}

function resolveBotId(botOrClient = null) {
  if (typeof botOrClient === "string" && botOrClient.trim()) {
    return normalizeBotId(botOrClient) || botOrClient.trim();
  }
  if (botOrClient && typeof botOrClient === "object") {
    const candidate =
      botOrClient.botId ||
      botOrClient.user?.id ||
      botOrClient.authState?.creds?.me?.id ||
      botOrClient.user?.jid;
    const norm = normalizeBotId(candidate);
    if (norm) return norm;
  }
  return getBotId();
}

function cacheKeyFor(botId) {
  return `cfg:${botId}`;
}

function buildBaselineFromEnv() {
  const values = {};
  const sources = {};
  for (const [key, def] of Object.entries(CONFIG_DEFS)) {
    const envRaw = BOOT_ENV[key];
    if (envRaw !== undefined && String(envRaw) !== "") {
      const check = coerceSettingValue(key, envRaw);
      if (check.ok) {
        values[key] = check.value;
        sources[key] = "env";
        continue;
      }
    }
    values[key] = def.default;
    sources[key] = "default";
  }
  return { values, sources };
}

function syncLegacyConfigMirror(botId, values) {
  const primaryId = getBotId();
  if (primaryId && botId && primaryId !== "master_bot@s.whatsapp.net" && botId !== primaryId) {
    return;
  }
  for (const [key, val] of Object.entries(values)) {
    if (key === "__CONFIG_VERSION__") continue;
    config[key] = val;
  }
}

function updateLocalEnvFile(key, value, remove = false) {
  const platform = detectPlatform(BOOT_ENV);
  if (!LOCAL_FILE_PLATFORMS.has(platform)) return;
  const envPath = path.resolve(__dirname, "../../config.env");
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    const lines = raw ? raw.split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith(`${key}=`)) : [];
    if (!remove) {
      const safe = String(value ?? "").replace(/\r?\n/g, "\\n").replace(/"/g, '\\"');
      lines.push(`${key}="${safe}"`);
    }
    fs.writeFileSync(envPath, lines.join("\n"));
  } catch {}
}

async function loadFromDatabase(botId) {
  const { values, sources } = buildBaselineFromEnv();
  const dbReady = await ensureDbConnected(5000);
  if (!dbReady) {
    console.warn(`[Config] MongoDB unavailable while loading config (botId=${botId}); using ENV/defaults.`);
    const fallbackEntry = {
      botId,
      version: 0,
      values,
      sources,
      loadedAt: Date.now(),
      lastVersionCheckAt: Date.now(),
    };
    cache.set(cacheKeyFor(botId), fallbackEntry);
    syncLegacyConfigMirror(botId, values);
    return fallbackEntry;
  }

  let version = 0;
  const staleDbKeys = [];

  try {
    const entries = (await loadPersistedEntries(botId)) || {};
    if (entries.__CONFIG_VERSION__?.value !== undefined) {
      const parsed = Number.parseInt(entries.__CONFIG_VERSION__.value, 10);
      if (Number.isFinite(parsed)) version = parsed;
    }

    // Fallback: import any legacy Personal ("bot") entries not yet in DashboardSetting
    const legacyRows = await database.find({ botId, jid: "bot" }).lean().catch(() => []);
    for (const row of legacyRows) {
      const k = String(row?.name || "").trim().toUpperCase();
      if (!k || k === "__CONFIG_VERSION__" || entries[k]) continue;
      if (CONFIG_DEFS[k] && row.message !== undefined) {
        entries[k] = {
          value: row.message,
          baseEnv: undefined,
          updatedBy: "legacy-db",
        };
      }
    }

    for (const [rawKey, entry] of Object.entries(entries)) {
      const key = String(rawKey || "").trim().toUpperCase();
      if (!key || key === "__CONFIG_VERSION__") continue;

      const envRaw = BOOT_ENV[key];
      const currentBootEnv = envRaw !== undefined ? String(envRaw) : null;
      const storedBaseEnv =
        entry.baseEnv === undefined ? undefined : entry.baseEnv === null ? null : String(entry.baseEnv);

      // Reconcile deployment ENV changes vs stale DB overrides:
      // If hosting ENV changed after this DB value was saved, the new deployment ENV takes precedence.
      if (storedBaseEnv !== undefined && currentBootEnv !== storedBaseEnv) {
        staleDbKeys.push(key);
        console.info(
          `[Config] ENV changed for ${key} (botId=${botId}); overriding stale DB value (${redactForLog(key, entry.value)} -> ${redactForLog(key, currentBootEnv)})`
        );
        continue;
      }

      const check = coerceSettingValue(key, entry.value);
      if (check.ok) {
        values[key] = check.value;
        sources[key] = entry.updatedBy || "db";
      } else {
        console.warn(`[Config] Ignoring invalid DB value for ${key} (botId=${botId}): ${check.error}`);
      }
    }

    if (staleDbKeys.length) {
      await Promise.all([
        ...staleDbKeys.map((k) => deletePersistedSetting(k, { botId }).catch(() => false)),
        database.deleteMany({ botId, jid: "bot", name: { $in: staleDbKeys } }).catch(() => false),
      ]);
      const nextVer = await bumpSettingsVersion(botId).catch(() => null);
      if (Number.isFinite(nextVer)) version = nextVer;
    }
  } catch (err) {
    console.warn(`[Config] Failed loading DB settings (botId=${botId}): ${err?.message || err}`);
  }

  const cacheEntry = {
    botId,
    version,
    values,
    sources,
    loadedAt: Date.now(),
    lastVersionCheckAt: Date.now(),
  };

  cache.set(cacheKeyFor(botId), cacheEntry);
  syncLegacyConfigMirror(botId, values);
  console.info(
    `[Config] Loaded configuration (botId=${botId}, version=${version}, delay=${values.CALL_VOICEMAIL_DELAY}s [source=${sources.CALL_VOICEMAIL_DELAY}], voicemail=${values.CALL_VOICEMAIL})`
  );
  return cacheEntry;
}

async function getEffectiveEntry(botOrClient = null, { forceFresh = false } = {}) {
  const botId = resolveBotId(botOrClient);
  const cKey = cacheKeyFor(botId);
  const existing = cache.get(cKey);

  if (!forceFresh && existing) {
    const elapsed = Date.now() - (existing.lastVersionCheckAt || 0);
    if (elapsed < VERSION_CHECK_COOLDOWN_MS) {
      return existing;
    }

    if (isDbConnected()) {
      const dbVer = await getSettingsVersion(botId).catch(() => null);
      existing.lastVersionCheckAt = Date.now();
      if (dbVer !== null && dbVer === existing.version) {
        return existing;
      }
      if (dbVer !== null && dbVer !== existing.version) {
        console.info(
          `[Config] Cache version mismatch for botId=${botId} (cached=${existing.version}, db=${dbVer}); invalidating and reloading`
        );
        cache.del(cKey);
      }
    } else {
      return existing;
    }
  }

  if (inFlightLoads.has(botId)) {
    return await inFlightLoads.get(botId);
  }

  const loadPromise = loadFromDatabase(botId).finally(() => {
    inFlightLoads.delete(botId);
  });
  inFlightLoads.set(botId, loadPromise);
  return await loadPromise;
}

async function getEffectiveSettings(botOrClient = null, options = {}) {
  const entry = await getEffectiveEntry(botOrClient, options);
  return { ...entry.values };
}

async function getEffectiveWithSources(botOrClient = null, options = {}) {
  const entry = await getEffectiveEntry(botOrClient, options);
  return {
    botId: entry.botId,
    version: entry.version,
    values: { ...entry.values },
    sources: { ...entry.sources },
  };
}

function getCachedSettings(botOrClient = null) {
  const botId = resolveBotId(botOrClient);
  const cached = cache.get(cacheKeyFor(botId));
  if (cached) return { ...cached.values };
  return buildBaselineFromEnv().values;
}

function invalidateBotCache(botOrClient = null) {
  const botId = resolveBotId(botOrClient);
  cache.del(cacheKeyFor(botId));
  console.info(`[Config] Invalidated cache for botId=${botId}`);
}

async function setSetting(key, rawValue, { client = null, botId = null, source = "command", syncLocalEnv = true } = {}) {
  const check = coerceSettingValue(key, rawValue);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const upperKey = check.key;
  const targetBotId = resolveBotId(botId || client);
  const envRaw = BOOT_ENV[upperKey];
  const baseEnv = envRaw !== undefined ? String(envRaw) : null;
  const isEmpty = check.stringValue === "";
  const def = CONFIG_DEFS[upperKey];
  const shouldDeleteOverride = isEmpty && def && def.type === "string" && source !== "command";

  const dbReady = await ensureDbConnected(5000);
  if (!dbReady) {
    console.warn(`[Config] DB disconnected while setting ${upperKey} (botId=${targetBotId}); applying in cache only.`);
  } else {
    try {
      if (shouldDeleteOverride) {
        await deletePersistedSetting(upperKey, { botId: targetBotId });
      } else {
        await savePersistedSetting(upperKey, check.stringValue, {
          botId: targetBotId,
          baseEnv,
          updatedBy: source,
        });
      }

      if (targetBotId === getBotId()) {
        await database
          .findOneAndUpdate(
            { botId: targetBotId, jid: "bot", name: upperKey },
            {
              botId: targetBotId,
              jid: "bot",
              name: upperKey,
              message: check.stringValue,
              status: def?.type === "boolean" ? check.stringValue : "true",
            },
            { upsert: true, returnDocument: "after" }
          )
          .catch(() => {});
      }

      await bumpSettingsVersion(targetBotId);
      console.info(
        `[Config] Saved ${upperKey}=${redactForLog(upperKey, check.stringValue)} to MongoDB (botId=${targetBotId}, source=${source})`
      );
    } catch (err) {
      console.error(
        `[Config] Failed saving ${upperKey} to MongoDB (botId=${targetBotId}, source=${source}): ${err?.message || err}`
      );
      throw err;
    }
  }

  if (syncLocalEnv) {
    updateLocalEnvFile(upperKey, check.stringValue, shouldDeleteOverride);
  }

  // Immediately update/invalidate cache for this botId without touching other sessions or mutating BOOT_ENV
  const cKey = cacheKeyFor(targetBotId);
  const existing = cache.get(cKey);
  if (existing) {
    existing.values[upperKey] = check.value;
    existing.sources[upperKey] = source;
    existing.version = (existing.version || 0) + 1;
    existing.loadedAt = Date.now();
    existing.lastVersionCheckAt = Date.now();
    cache.set(cKey, existing);
    syncLegacyConfigMirror(targetBotId, existing.values);
    console.info(`[Config] Updated cache for botId=${targetBotId} (${upperKey}, version=${existing.version})`);
  } else {
    cache.del(cKey);
    const reloaded = await getEffectiveEntry(targetBotId, { forceFresh: true });
    if (!dbReady) {
      reloaded.values[upperKey] = check.value;
      reloaded.sources[upperKey] = source;
      syncLegacyConfigMirror(targetBotId, reloaded.values);
    }
  }

  return check;
}

async function deleteSetting(key, { client = null, botId = null, source = "delvar", syncLocalEnv = true } = {}) {
  const upperKey = String(key || "").trim().toUpperCase();
  if (!upperKey) return false;
  const targetBotId = resolveBotId(botId || client);

  if (await ensureDbConnected(5000)) {
    await deletePersistedSetting(upperKey, { botId: targetBotId }).catch((err) => {
      console.warn(`[Config] Failed deleting ${upperKey} from MongoDB (botId=${targetBotId}): ${err?.message || err}`);
    });
    if (targetBotId === getBotId()) {
      await database.deleteMany({ botId: targetBotId, jid: "bot", name: upperKey }).catch(() => {});
    }
    await bumpSettingsVersion(targetBotId).catch(() => {});
  }

  if (syncLocalEnv) {
    updateLocalEnvFile(upperKey, "", true);
  }

  invalidateBotCache(targetBotId);
  await getEffectiveEntry(targetBotId, { forceFresh: true }).catch(() => null);
  return true;
}

// Re-snapshot process.env cleanly (used during controlled restart/test simulations)
function resetForTest(nextEnv = null) {
  cache.flushAll();
  inFlightLoads.clear();
  if (nextEnv && typeof nextEnv === "object") {
    BOOT_ENV = Object.freeze({ ...nextEnv });
  } else {
    BOOT_ENV = Object.freeze({ ...process.env });
  }
}

module.exports = {
  CONFIG_DEFS,
  resolveBotId,
  parseBool,
  coerceSettingValue,
  getEffectiveSettings,
  getEffectiveWithSources,
  getCachedSettings,
  setSetting,
  deleteSetting,
  invalidateBotCache,
  redactForLog,
  isSecretKey,
  resetForTest,
  getBootEnv: () => BOOT_ENV,
};
