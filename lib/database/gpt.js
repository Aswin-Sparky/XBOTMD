const mongoose = require("mongoose");
const { getBotId, getBotIds } = require("./botId");

const GptSessionSchema = new mongoose.Schema(
  {
    botId: { type: String, default: getBotId, index: true },
    jid: { type: String, required: true, index: true },
    session: { type: String, required: true },
  },
  { timestamps: true },
);

GptSessionSchema.index({ botId: 1, jid: 1 }, { unique: true });

const GptSessionModel =
  mongoose.models.GptSession || mongoose.model("GptSession", GptSessionSchema);

const memorySessions = new Map();

async function getGptSession(jid) {
  if (!jid) return null;
  if (mongoose.connection.readyState !== 1) {
    return memorySessions.get(jid) || null;
  }
  const doc = await GptSessionModel.findOne({
    botId: { $in: getBotIds() },
    jid: String(jid).trim(),
  });
  return doc ? doc.session : memorySessions.get(jid) || null;
}

async function saveGptSession(jid, session) {
  if (!jid || !session) return null;
  const cleanJid = String(jid).trim();
  const cleanSession = String(session).trim();
  memorySessions.set(cleanJid, cleanSession);

  if (mongoose.connection.readyState !== 1) {
    return { jid: cleanJid, session: cleanSession };
  }

  return await GptSessionModel.findOneAndUpdate(
    { botId: { $in: getBotIds() }, jid: cleanJid },
    {
      $set: {
        botId: getBotId(),
        jid: cleanJid,
        session: cleanSession,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
}

async function clearGptSession(jid) {
  if (!jid) return false;
  const cleanJid = String(jid).trim();
  memorySessions.delete(cleanJid);

  if (mongoose.connection.readyState !== 1) {
    return true;
  }

  const res = await GptSessionModel.deleteMany({
    botId: { $in: getBotIds() },
    jid: cleanJid,
  });
  return res.deletedCount > 0;
}

module.exports = {
  GptSessionModel,
  getGptSession,
  saveGptSession,
  clearGptSession,
};
