const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { setData } = require("../database");
const { isDbConnected, savePersistedSetting, deletePersistedSetting } = require("../database/dashboard");

const BOOLEAN_KEYS = new Set(["CALL_VOICEMAIL", "CALL_VOICEMAIL_AI"]);

function updateLocalEnvFile(key, value, remove = false) {
  const envPath = path.resolve(__dirname, "../../config.env");
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    const lines = raw ? raw.split(/\r?\n/).filter((l) => l.length > 0) : [];
    const filtered = lines.filter((line) => !line.startsWith(`${key}=`));
    if (!remove) {
      const safe = String(value ?? "").replace(/\r?\n/g, "\\n").replace(/"/g, '\\"');
      filtered.push(`${key}="${safe}"`);
    }
    fs.writeFileSync(envPath, filtered.join("\n"));
  } catch {}
}

async function setCallConfigVar(key, value) {
  const upperKey = String(key || "").trim().toUpperCase();
  if (!upperKey) return false;
  const strVal = String(value ?? "");
  const isEmpty = strVal === "";

  if (BOOLEAN_KEYS.has(upperKey)) {
    const boolVal = strVal.toLowerCase() === "true";
    config[upperKey] = boolVal;
    process.env[upperKey] = boolVal ? "true" : "false";
  } else {
    config[upperKey] = strVal;
    if (isEmpty) {
      delete process.env[upperKey];
    } else {
      process.env[upperKey] = strVal;
    }
  }

  updateLocalEnvFile(upperKey, process.env[upperKey] || "", isEmpty && !BOOLEAN_KEYS.has(upperKey));

  if (isDbConnected()) {
    const persistedVal = BOOLEAN_KEYS.has(upperKey) ? process.env[upperKey] : strVal;
    const tasks = [
      setData("bot", persistedVal, BOOLEAN_KEYS.has(upperKey) ? persistedVal : "true", upperKey).catch(() => false),
      (isEmpty && !BOOLEAN_KEYS.has(upperKey)
        ? deletePersistedSetting(upperKey)
        : savePersistedSetting(upperKey, persistedVal)
      ).catch(() => false),
    ];
    await Promise.all(tasks);
  }
  return true;
}

module.exports = {
  setCallConfigVar,
};
