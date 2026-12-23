const { Sparky, isPublic } = require("../lib");
const config = require("../config");
const { getJson } = require("./pluginsCore/utils");
const { removeEmojis, formatItalics } = require("./pluginsCore/utils");
const { isBotCommand } = require("./pluginsCore/validation");
const {
  getChatbotStatus,
  setChatbotStatus,
  resetMemory,
} = require("../lib/database/chatbot");
const {
  getGptSession,
  saveGptSession,
  clearGptSession,
} = require("../lib/database/gpt");
const { generateChatReply } = require("../lib/groq");

// Deduplication cache to prevent re-processing identical message IDs
const processedMsgIds = new Set();
const MAX_PROCESSED_IDS = 1000;

// Per-user cooldown tracker to throttle rapid spam
const userCooldowns = new Map();

Sparky(
  {
    name: "chatbot",
    fromMe: false,
    category: "ai",
    desc: "Manage AI Chatbot automatic replies and memory",
  },
  async ({ m, client, args }) => {
    const match = (args || "").trim().toLowerCase();
    const parts = match.split(/\s+/).filter(Boolean);
    const subcmd = parts[0] || "";

    // Authorization check: Only group admins or bot sudo can toggle chatbot settings
    const isAuthorized = Boolean(
      m.sudo || (m.isGroup && (await m.isAdmin(m.sender))),
    );

    if (subcmd === "on") {
      if (!isAuthorized) {
        return await m.reply(
          m.isGroup
            ? "Only group administrators or the bot owner can enable the chatbot!"
            : "Only the bot owner can configure chatbot settings!",
        );
      }
      await setChatbotStatus(m.jid, true);
      return await m.reply(
        `*AI Chatbot Activated!*\n\n` +
          `Automatic AI replies are now enabled in this chat.\n` +
          `• *Model:* ${config.GROQ_MODEL || "openai/gpt-oss-20b"}\n` +
          `• *Languages:* Malayalam, Manglish, English\n\n` +
          `Just send a normal message and the bot will reply naturally.`,
      );
    }

    if (subcmd === "off") {
      if (!isAuthorized) {
        return await m.reply(
          m.isGroup
            ? "Only group administrators or the bot owner can disable the chatbot!"
            : "Only the bot owner can configure chatbot settings!",
        );
      }
      await setChatbotStatus(m.jid, false);
      return await m.reply(`AI Chatbot has been *deactivated* for this chat.`);
    }

    if (subcmd === "reset") {
      const sessionId = m.isGroup ? `${m.jid}_${m.sender}` : m.jid;
      await resetMemory(sessionId);
      return await m.reply(
        `Conversation memory for this chat has been successfully cleared.`,
      );
    }

    if (subcmd === "model") {
      return await m.reply(
        `*Groq AI Model Configuration*\n\n` +
          `• *Provider:* Groq Official Cloud API\n` +
          `• *Model:* ${config.GROQ_MODEL || "openai/gpt-oss-20b"}\n` +
          `• *Max Output Tokens:* ${config.CHATBOT_MAX_TOKENS || 500}\n` +
          `• *Max History:* ${config.CHATBOT_MAX_HISTORY || 10} messages\n` +
          `• *Supported Languages:* Malayalam (മലയാളം), Manglish, English\n` +
          `• *Response Speed:* ~350ms (ultra-fast inference)`,
      );
    }

    // Default status view (subcmd === "status" or empty / unrecognized)
    const p =
      m.prefix ||
      (config.HANDLERS && config.HANDLERS !== "false"
        ? config.HANDLERS[0]
        : ".");
    const isEnabled = await getChatbotStatus(m.jid, m.isGroup);
    const statusText = isEnabled ? "Enabled (Auto-replies active)" : "Disabled";

    return await m.reply(
      `*AI CHATBOT CONTROLLER*\n\n` +
        `• *Chat Status:* ${statusText}\n` +
        `• *Chat Type:* ${m.isGroup ? "Group Chat" : "Private DM"}\n` +
        `• *AI Model:* ${config.GROQ_MODEL || "openai/gpt-oss-20b"}\n` +
        `• *Max History:* ${config.CHATBOT_MAX_HISTORY || 10} turns\n` +
        `• *Cooldown:* ${(config.CHATBOT_COOLDOWN || 2000) / 1000}s\n\n` +
        `*Commands:*\n` +
        `• \`${p}chatbot on\` - Enable auto-replies in this chat\n` +
        `• \`${p}chatbot off\` - Disable auto-replies in this chat\n` +
        `• \`${p}chatbot status\` - Check current chat status\n` +
        `• \`${p}chatbot reset\` - Clear conversation memory\n` +
        `• \`${p}chatbot model\` - View configured AI model`,
    );
  },
);

Sparky(
  {
    on: "text",
    fromMe: false,
  },
  async ({ m, client }) => {
    // 1. Ignore self messages and status broadcast
    if (m.key?.fromMe || m.isSelf) return;
    if (m.jid === "status@broadcast") return;

    // 2. Validate normal text message
    if (!m.body || typeof m.body !== "string") return;
    const text = m.body.trim();
    if (!text) return;

    // 3. Ignore media captions or unsupported types (strictly text messages)
    if (m.mtype && !["conversation", "extendedTextMessage"].includes(m.mtype)) {
      return;
    }

    // 4. Do NOT intercept or respond to bot commands
    if (isBotCommand(text)) return;

    // 5. Check if chatbot is enabled for this chat
    const isEnabled = await getChatbotStatus(m.jid, m.isGroup);
    if (!isEnabled) return;

    // 6. Deduplication check
    if (m.id) {
      if (processedMsgIds.has(m.id)) return;
      processedMsgIds.add(m.id);
      if (processedMsgIds.size > MAX_PROCESSED_IDS) {
        const oldest = processedMsgIds.values().next().value;
        processedMsgIds.delete(oldest);
      }
    }

    // 7. Per-user cooldown check to protect API quotas
    const sender = m.sender || m.jid;
    const now = Date.now();
    const lastActive = userCooldowns.get(sender) || 0;
    const cooldownMs = config.CHATBOT_COOLDOWN || 2000;
    if (now - lastActive < cooldownMs) {
      return;
    }
    userCooldowns.set(sender, now);

    // 8. Composite session identifier (in groups: groupJid_senderJid, in DM: jid)
    const sessionId = m.isGroup ? `${m.jid}_${m.sender}` : m.jid;

    try {
      // Send typing indicator while generating response
      await client.sendPresenceUpdate("composing", m.jid).catch(() => {});

      // Call Groq API via request queue with retry mechanism
      let aiReply = await generateChatReply({
        sessionId,
        userMessage: text,
      });

      if (!aiReply) return;

      // Remove any emojis if present and format inside underscores (_)
      aiReply = removeEmojis(aiReply);
      if (!aiReply) return;
      aiReply = formatItalics(aiReply);

      // Reply directly to the original WhatsApp message
      return await client.sendMessage(m.jid, { text: aiReply }, { quoted: m });
    } catch (err) {
      console.error("[Chatbot Error]:", err.message);
    }
  },
);

Sparky(
  {
    name: "gpt",
    fromMe: isPublic,
    alias: ["chatgpt"],
    category: "ai",
    desc: "Ask GPT AI with persistent chat session",
  },
  async ({ m, client, args }) => {
    const prompt = (args || m.quoted?.text || "").trim();
    const prefix = m.prefix || ".";

    if (!prompt) {
      return await m.reply(
        `Please provide a prompt.\nExample: ${prefix}gpt hi there.\nUse \`${prefix}gpt reset\` to start a new session.`,
      );
    }

    if (/^(reset|clear|new)$/i.test(prompt)) {
      await clearGptSession(m.jid);
      return await m.reply(
        "GPT session cleared. Next prompt will start a new conversation.",
      );
    }

    try {
      await m.react("⏳");
      await client.sendPresenceUpdate("composing", m.jid).catch(() => {});

      const existingSession = await getGptSession(m.jid);
      let apiUrl =
        "https://api.kawshik.qzz.io/v1/gpt?prompt=" +
        encodeURIComponent(prompt);
      if (existingSession) {
        apiUrl += "&session=" + encodeURIComponent(existingSession);
      }

      const response = await getJson(apiUrl);
      const data = Array.isArray(response?.result) ? response.result[0] : null;

      if (!response?.status || !data?.message) {
        await m.react("❌");
        return await m.reply(
          response?.result?.message ||
            response?.message ||
            "Failed to get a response from GPT.",
        );
      }

      if (data.session) {
        await saveGptSession(m.jid, data.session);
      }

      const replyText =
        data.message
          .replace(/<Entity\b[^>]*\bvalue="([^"]*)"[^>]*\/?>/gi, "$1")
          .replace(/<AsyncImageGroup\b[^>]*\/>/gi, "")
          .replace(/<AsyncImage\b[^>]*\/>/gi, "")
          .replace(/<\/?(?:box|row|divider)\b[^>]*\/?>/gi, "")
          .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
          .replace(/\*\*(.+?)\*\*/g, "*$1*")
          .replace(/^[ \t]+/gm, (spaces) => (spaces.length >= 4 ? "" : spaces))
          .replace(/\n{3,}/g, "\n\n")
          .trim() || data.message;

      await m.react("✅");
      return await client.sendMessage(
        m.jid,
        { text: replyText },
        { quoted: m },
      );
    } catch (err) {
      console.error("[GPT Error]:", err.message);
      await m.react("❌");
      return await m.reply("Failed to get a response from GPT.");
    }
  },
);
