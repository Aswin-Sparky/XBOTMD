const mongoose = require('mongoose');
const { getBotId, getBotIds } = require('./botId');

const YoutubeAuthSchema = new mongoose.Schema({
  botId: { type: String, default: getBotId, index: true },
  key: { type: String, required: true },
  value: { type: String, required: true }
}, {
  timestamps: true
});

YoutubeAuthSchema.index({ botId: 1, key: 1 }, { unique: true });

const YoutubeAuthDB = mongoose.models.YoutubeAuth || mongoose.model('YoutubeAuth', YoutubeAuthSchema);

async function ensureDbConnected(timeoutMs = 8000) {
  if (mongoose.connection.readyState === 1) return true;
  if (mongoose.connection.readyState !== 2) return false;
  return await new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      mongoose.connection.off('connected', onConnect);
      mongoose.connection.off('error', onFail);
      mongoose.connection.off('disconnected', onFail);
      resolve(ok);
    };
    const onConnect = () => finish(true);
    const onFail = () => finish(false);
    const timer = setTimeout(() => finish(mongoose.connection.readyState === 1), timeoutMs);
    timer.unref?.();
    mongoose.connection.once('connected', onConnect);
    mongoose.connection.once('error', onFail);
    mongoose.connection.once('disconnected', onFail);
  });
}

async function getYoutubeAuth(key) {
  if (!key || !(await ensureDbConnected())) return null;
  let doc = await YoutubeAuthDB.findOne({
    botId: { $in: getBotIds() },
    key: String(key)
  }).lean();
  if (!doc) {
    doc = await YoutubeAuthDB.findOne({
      botId: 'master_bot@s.whatsapp.net',
      key: String(key)
    }).lean();
  }
  if (!doc || !doc.value) return null;
  try {
    return JSON.parse(doc.value);
  } catch {
    return null;
  }
}

async function setYoutubeAuth(key, value) {
  if (!key) return;
  if (!(await ensureDbConnected())) {
    throw new Error('MongoDB is not connected; cannot persist YouTube login.');
  }
  const botId = getBotId();
  await YoutubeAuthDB.findOneAndUpdate(
    { botId: { $in: getBotIds() }, key: String(key) },
    { botId, key: String(key), value: JSON.stringify(value) },
    { upsert: true, returnDocument: 'after' }
  );
}

async function clearYoutubeAuth(key) {
  if (!key || !(await ensureDbConnected())) return;
  await YoutubeAuthDB.deleteMany({
    botId: { $in: getBotIds() },
    key: String(key)
  });
}

module.exports = {
  YoutubeAuthDB,
  getYoutubeAuth,
  setYoutubeAuth,
  clearYoutubeAuth
};
