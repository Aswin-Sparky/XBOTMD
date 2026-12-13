const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");

const DEFAULT_SESSION_DIR = "./lib/session";
const ID_MARKER = ".session_id";
const HASH_MARKER = ".session_hash";
const INVALID_HASH_MARKER = ".invalid_hash";

function sha256(input) {
  return crypto.createHash("sha256").update(String(input || "")).digest("hex");
}

function readMarker(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}

function writeMarker(filePath, value) {
  try {
    fs.writeFileSync(filePath, String(value || "").trim(), "utf8");
  } catch {}
}

function hasValidCreds(sessionDir = DEFAULT_SESSION_DIR) {
  const credsPath = path.join(sessionDir, "creds.json");
  if (!fs.existsSync(credsPath)) return false;
  try {
    const creds = JSON.parse(fs.readFileSync(credsPath, "utf8"));
    return Boolean(creds && typeof creds === "object" && creds.me && creds.me.id);
  } catch {
    return false;
  }
}

function clearSessionJsonFiles(sessionDir = DEFAULT_SESSION_DIR, { keepInvalidHash = false } = {}) {
  if (!fs.existsSync(sessionDir)) return;
  for (const entry of fs.readdirSync(sessionDir)) {
    if (keepInvalidHash && entry === INVALID_HASH_MARKER) continue;
    try {
      fs.rmSync(path.join(sessionDir, entry), { recursive: true, force: true });
    } catch {}
  }
}

function markSessionInvalid(sessionDir = DEFAULT_SESSION_DIR) {
  const currentHash = readMarker(path.join(sessionDir, HASH_MARKER));
  clearSessionJsonFiles(sessionDir, { keepInvalidHash: true });
  if (currentHash) {
    writeMarker(path.join(sessionDir, INVALID_HASH_MARKER), currentHash);
  }
}

function readEnvSessionId(envPath = "./config.env") {
  try {
    if (!fs.existsSync(envPath)) return "";
    const content = fs.readFileSync(envPath, "utf8");
    const match = content.match(/^\s*SESSION_ID\s*=\s*(.+)$/m);
    if (!match) return "";
    return match[1].trim().replace(/^['"]|['"]$/g, "");
  } catch {
    return "";
  }
}

async function fetchGistSessionData(sessionId, httpGet = axios.get) {
  const parts = String(sessionId || "").trim().split(":");
  const gistId = parts[1] || parts[0];
  const res = await httpGet(`https://gist.github.com/ESWIN-SPERKY/${gistId}/raw`, {
    timeout: 15000,
  });
  let data = res?.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {}
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  return data;
}

/**
 * Ensures ./lib/session contains an active WhatsApp auth state without
 * overwriting live rotated session keys during reconnects or restarts.
 */
async function ensureSessionFiles({
  sessionId,
  sessionDir = DEFAULT_SESSION_DIR,
  httpGet = axios.get,
} = {}) {
  fs.mkdirSync(sessionDir, { recursive: true });

  const cleanSessionId = String(sessionId || "").trim();
  const idMarkerPath = path.join(sessionDir, ID_MARKER);
  const hashMarkerPath = path.join(sessionDir, HASH_MARKER);
  const invalidHashPath = path.join(sessionDir, INVALID_HASH_MARKER);

  const credsValid = hasValidCreds(sessionDir);
  const storedSessionId = readMarker(idMarkerPath);

  // Never overwrite live rotated Signal/Noise keys on reconnect or restart
  // when a valid local session already exists for the same SESSION_ID.
  if (credsValid && (!cleanSessionId || !storedSessionId || storedSessionId === cleanSessionId)) {
    if (cleanSessionId && !storedSessionId) {
      writeMarker(idMarkerPath, cleanSessionId);
    }
    return { status: "existing", restoredCount: 0, blockedInvalid: false };
  }

  if (!cleanSessionId) {
    return {
      status: credsValid ? "existing" : "missing",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  let data;
  try {
    data = await fetchGistSessionData(cleanSessionId, httpGet);
  } catch (e) {
    console.error("Session restoration error:", e.message);
    return {
      status: credsValid ? "existing" : "fetch_error",
      restoredCount: 0,
      blockedInvalid: false,
      error: e.message,
    };
  }

  if (!data) {
    console.error("Session restoration returned invalid format. Check your SESSION_ID.");
    return {
      status: credsValid ? "existing" : "invalid_format",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  const gistHash = sha256(JSON.stringify(data));
  const invalidHash = readMarker(invalidHashPath);

  if (!credsValid && invalidHash && invalidHash === gistHash) {
    return {
      status: "revoked_gist",
      restoredCount: 0,
      blockedInvalid: true,
    };
  }

  // Wipe stale auth files before installing a fresh or changed SESSION_ID
  clearSessionJsonFiles(sessionDir);

  let count = 0;
  for (const key of Object.keys(data)) {
    const safeKey = path.basename(key);
    if (!safeKey || safeKey === "." || safeKey === "..") continue;
    const val = typeof data[key] === "string" ? data[key] : JSON.stringify(data[key]);
    fs.writeFileSync(path.join(sessionDir, safeKey), val, "utf8");
    count++;
  }

  writeMarker(idMarkerPath, cleanSessionId);
  writeMarker(hashMarkerPath, gistHash);
  console.log(`Session files restored (${count} files)`);

  return { status: "restored", restoredCount: count, blockedInvalid: false };
}

module.exports = {
  DEFAULT_SESSION_DIR,
  hasValidCreds,
  clearSessionJsonFiles,
  markSessionInvalid,
  readEnvSessionId,
  ensureSessionFiles,
};
