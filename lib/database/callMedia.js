const mongoose = require("mongoose");
const { getBotId, getBotIds } = require("./botId");

const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const REF = "media:";

const CallMediaSchema = new mongoose.Schema(
  {
    botId: { type: String, default: getBotId, index: true },
    name: { type: String, required: true, index: true },
    mimetype: { type: String, default: null },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

CallMediaSchema.index({ botId: 1, name: 1 }, { unique: true });

const CallMedia = mongoose.models.CallMedia || mongoose.model("CallMedia", CallMediaSchema);

const cache = new Map();
const MAX_CACHED_BYTES = 16 * 1024 * 1024;
let cachedBytes = 0;

function uncache(key) {
  cachedBytes -= cache.get(key)?.data?.length || 0;
  cache.delete(key);
}

function remember(key, media) {
  uncache(key);
  if (!media) return;
  while (cache.size && cachedBytes + media.data.length > MAX_CACHED_BYTES) {
    uncache(cache.keys().next().value);
  }
  cache.set(key, media);
  cachedBytes += media.data.length;
}

class MediaTooLarge extends Error {}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

async function saveMedia(name, data, mimetype = null) {
  if (!Buffer.isBuffer(data)) data = Buffer.from(data);
  if (data.length > MAX_MEDIA_BYTES) throw new MediaTooLarge(`media is over ${MAX_MEDIA_BYTES} bytes`);

  const botId = getBotId();
  const cacheKey = `${botId}:${name}`;

  if (isDbConnected()) {
    await CallMedia.findOneAndUpdate(
      { botId: { $in: getBotIds() }, name },
      { botId, name, mimetype, data },
      { upsert: true, returnDocument: "after" }
    );
  }
  remember(cacheKey, { data, mimetype });
  return `${REF}${name}?${Date.now()}`;
}

async function loadMedia(name) {
  const botId = getBotId();
  const cacheKey = `${botId}:${name}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  if (!isDbConnected()) return null;

  const row = await CallMedia.findOne({ botId: { $in: getBotIds() }, name }).lean();
  if (!row || !row.data) return null;

  const rawBuf = Buffer.isBuffer(row.data)
    ? row.data
    : row.data.buffer
      ? Buffer.from(row.data.buffer, row.data.byteOffset || 0, row.data.length || row.data.buffer.byteLength)
      : Buffer.from(row.data);

  const media = { data: rawBuf, mimetype: row.mimetype || null };
  remember(cacheKey, media);
  return media;
}

async function deleteMedia(name) {
  const botId = getBotId();
  uncache(`${botId}:${name}`);
  if (!isDbConnected()) return;
  await CallMedia.deleteMany({ botId: { $in: getBotIds() }, name });
}

function mediaRef(value) {
  return typeof value === "string" && value.startsWith(REF)
    ? value.slice(REF.length).split("?")[0]
    : null;
}

module.exports = {
  CallMedia,
  MAX_MEDIA_BYTES,
  MediaTooLarge,
  saveMedia,
  loadMedia,
  deleteMedia,
  mediaRef,
};
