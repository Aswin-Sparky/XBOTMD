const mongoose = require("mongoose");
const { getBotId, getBotIds } = require("./botId");

const DashboardSettingSchema = new mongoose.Schema(
  {
    botId: { type: String, default: getBotId, index: true },
    key: { type: String, required: true, index: true },
    value: { type: mongoose.Schema.Types.Mixed, required: true },
    baseEnv: { type: mongoose.Schema.Types.Mixed, default: undefined },
    updatedBy: { type: String, default: "dashboard" },
  },
  { timestamps: true }
);

DashboardSettingSchema.index({ botId: 1, key: 1 }, { unique: true });

const DashboardAuthSchema = new mongoose.Schema(
  {
    botId: { type: String, default: getBotId, index: true, unique: true },
    passwordHash: { type: String, required: true },
    sessionSecret: { type: String, required: true },
  },
  { timestamps: true }
);

const LOG_RETENTION_SECONDS = 60 * 60; // 1-hour maximum log retention; auto-deleted after 1 hour
const LOG_RETENTION_MS = LOG_RETENTION_SECONDS * 1000;

const DashboardLogSchema = new mongoose.Schema(
  {
    botId: { type: String, default: getBotId, index: true },
    seq: { type: Number, required: true, index: true },
    timestamp: { type: Date, default: Date.now, index: true, expires: LOG_RETENTION_SECONDS },
    level: { type: String, enum: ["info", "warn", "error", "debug"], default: "info", index: true },
    source: { type: String, default: "console" },
    message: { type: String, required: true },
  },
  { timestamps: false }
);

DashboardLogSchema.index({ botId: 1, seq: -1 });

const DashboardSetting =
  mongoose.models.DashboardSetting || mongoose.model("DashboardSetting", DashboardSettingSchema);
const DashboardAuth =
  mongoose.models.DashboardAuth || mongoose.model("DashboardAuth", DashboardAuthSchema);
const DashboardLog =
  mongoose.models.DashboardLog || mongoose.model("DashboardLog", DashboardLogSchema);

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

async function ensureDbConnected(timeoutMs = 6000) {
  if (!mongoose.connection) return false;
  if (mongoose.connection.readyState === 1) return true;
  if (mongoose.connection.readyState !== 2) return false;
  return await new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      mongoose.connection.off("connected", onConnect);
      mongoose.connection.off("error", onFail);
      mongoose.connection.off("disconnected", onFail);
      resolve(ok);
    };
    const onConnect = () => finish(true);
    const onFail = () => finish(false);
    const timer = setTimeout(() => finish(mongoose.connection.readyState === 1), timeoutMs);
    timer.unref?.();
    mongoose.connection.once("connected", onConnect);
    mongoose.connection.once("error", onFail);
    mongoose.connection.once("disconnected", onFail);
  });
}

function buildBotIdScope(explicitBotId = null) {
  if (explicitBotId) {
    const stripped = String(explicitBotId).replace(/:.*@/, "@").trim();
    return [stripped];
  }
  return getBotIds();
}

async function loadPersistedSettings(explicitBotId = null) {
  if (!(await ensureDbConnected())) return {};
  const docs = await DashboardSetting.find({ botId: { $in: buildBotIdScope(explicitBotId) } }).lean();
  const map = {};
  for (const doc of docs) {
    if (doc?.key) map[doc.key] = doc.value;
  }
  return map;
}

async function loadPersistedEntries(explicitBotId = null) {
  if (!(await ensureDbConnected())) return null;
  const docs = await DashboardSetting.find({ botId: { $in: buildBotIdScope(explicitBotId) } }).lean();
  const map = {};
  for (const doc of docs) {
    if (!doc?.key) continue;
    map[doc.key] = {
      value: doc.value,
      baseEnv: doc.baseEnv,
      updatedBy: doc.updatedBy || "dashboard",
      updatedAt: doc.updatedAt || null,
    };
  }
  return map;
}

async function savePersistedSetting(key, value, options = {}) {
  if (!(await ensureDbConnected())) return false;
  const targetBotId = options.botId ? String(options.botId).replace(/:.*@/, "@").trim() : getBotId();
  const scope = buildBotIdScope(options.botId || null);
  const update = {
    botId: targetBotId,
    key,
    value: String(value),
    updatedBy: options.updatedBy || "dashboard",
  };
  if (Object.prototype.hasOwnProperty.call(options, "baseEnv")) {
    update.baseEnv = options.baseEnv;
  }
  await DashboardSetting.findOneAndUpdate(
    { botId: { $in: scope }, key },
    update,
    { upsert: true, returnDocument: "after" }
  );
  return true;
}

async function deletePersistedSetting(key, options = {}) {
  if (!(await ensureDbConnected())) return false;
  const scope = buildBotIdScope(options.botId || null);
  const res = await DashboardSetting.deleteMany({ botId: { $in: scope }, key });
  return (res?.deletedCount || 0) > 0;
}

async function getSettingsVersion(explicitBotId = null) {
  if (!isDbConnected()) return null;
  const doc = await DashboardSetting.findOne(
    { botId: { $in: buildBotIdScope(explicitBotId) }, key: "__CONFIG_VERSION__" },
    { value: 1 }
  ).lean();
  const parsed = Number.parseInt(doc?.value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function bumpSettingsVersion(explicitBotId = null) {
  if (!(await ensureDbConnected())) return null;
  const targetBotId = explicitBotId ? String(explicitBotId).replace(/:.*@/, "@").trim() : getBotId();
  const scope = buildBotIdScope(explicitBotId);
  const current = await getSettingsVersion(explicitBotId).catch(() => 0);
  const next = (Number.isFinite(current) ? current : 0) + 1;
  await DashboardSetting.findOneAndUpdate(
    { botId: { $in: scope }, key: "__CONFIG_VERSION__" },
    { botId: targetBotId, key: "__CONFIG_VERSION__", value: String(next), updatedBy: "system" },
    { upsert: true, returnDocument: "after" }
  );
  return next;
}

async function getAuthRecord() {
  if (!isDbConnected()) return null;
  return await DashboardAuth.findOne({ botId: { $in: getBotIds() } }).lean();
}

async function saveAuthRecord({ passwordHash, sessionSecret }) {
  if (!isDbConnected()) return false;
  await DashboardAuth.findOneAndUpdate(
    { botId: { $in: getBotIds() } },
    { botId: getBotId(), passwordHash, sessionSecret },
    { upsert: true, returnDocument: "after" }
  );
  return true;
}

async function insertLogBatch(entries = []) {
  if (!isDbConnected() || !entries.length) return false;
  const botId = getBotId();
  const docs = entries.map((e) => ({
    botId,
    seq: e.seq,
    timestamp: new Date(e.timestamp),
    level: e.level,
    source: e.source || "console",
    message: e.message,
  }));
  await DashboardLog.insertMany(docs, { ordered: false });
  return true;
}

async function getMaxLogSeq() {
  if (!isDbConnected()) return 0;
  const latest = await DashboardLog.findOne({ botId: { $in: getBotIds() } })
    .sort({ seq: -1 })
    .select({ seq: 1 })
    .lean();
  return latest?.seq || 0;
}

async function queryStoredLogs({ level = "all", search = "", beforeSeq = null, afterSeq = null, limit = 100 } = {}) {
  if (!isDbConnected()) return null;
  const cutoff = new Date(Date.now() - LOG_RETENTION_MS);
  const filter = { botId: { $in: getBotIds() }, timestamp: { $gte: cutoff } };
  if (level && level !== "all") filter.level = level;
  if (beforeSeq) filter.seq = { ...(filter.seq || {}), $lt: Number(beforeSeq) };
  if (afterSeq) filter.seq = { ...(filter.seq || {}), $gt: Number(afterSeq) };
  if (search) {
    const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.message = { $regex: escaped, $options: "i" };
  }

  const sortOrder = afterSeq && !beforeSeq ? 1 : -1;
  const docs = await DashboardLog.find(filter)
    .sort({ seq: sortOrder })
    .limit(limit)
    .lean();

  if (sortOrder === -1) docs.reverse();
  return docs.map((d) => ({
    id: d.seq,
    seq: d.seq,
    timestamp: d.timestamp instanceof Date ? d.timestamp.toISOString() : new Date(d.timestamp).toISOString(),
    level: d.level,
    source: d.source || "console",
    message: d.message,
  }));
}

async function pruneExpiredLogs() {
  if (!isDbConnected()) return 0;
  const cutoff = new Date(Date.now() - LOG_RETENTION_MS);
  const res = await DashboardLog.deleteMany({ timestamp: { $lt: cutoff } });
  return res?.deletedCount || 0;
}

async function syncLogRetentionIndex() {
  if (!isDbConnected()) return false;
  try {
    const collection = DashboardLog.collection;
    const indexes = await collection.indexes().catch(() => []);
    const ttlIndex = indexes.find(
      (idx) => idx?.key && Object.keys(idx.key).length === 1 && idx.key.timestamp === 1
    );

    if (ttlIndex && ttlIndex.expireAfterSeconds !== LOG_RETENTION_SECONDS) {
      try {
        await collection.db.command({
          collMod: collection.collectionName,
          index: { keyPattern: { timestamp: 1 }, expireAfterSeconds: LOG_RETENTION_SECONDS },
        });
      } catch {
        await collection.dropIndex(ttlIndex.name).catch(() => {});
        await collection.createIndex({ timestamp: 1 }, { expireAfterSeconds: LOG_RETENTION_SECONDS });
      }
    } else if (!ttlIndex) {
      await collection.createIndex({ timestamp: 1 }, { expireAfterSeconds: LOG_RETENTION_SECONDS });
    }
    return true;
  } catch {
    return false;
  }
}

async function clearStoredLogs() {
  if (!isDbConnected()) return false;
  await DashboardLog.deleteMany({ botId: { $in: getBotIds() } });
  return true;
}

module.exports = {
  DashboardSetting,
  DashboardAuth,
  DashboardLog,
  LOG_RETENTION_SECONDS,
  LOG_RETENTION_MS,
  isDbConnected,
  ensureDbConnected,
  loadPersistedSettings,
  loadPersistedEntries,
  savePersistedSetting,
  deletePersistedSetting,
  getSettingsVersion,
  bumpSettingsVersion,
  getAuthRecord,
  saveAuthRecord,
  insertLogBatch,
  getMaxLogSeq,
  queryStoredLogs,
  pruneExpiredLogs,
  syncLogRetentionIndex,
  clearStoredLogs,
};
