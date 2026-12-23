const fs = require("fs");
const dotenv = require("dotenv");

function toBool(value, fallback = false) {
	if (typeof value === "boolean") return value;
	if (value === undefined || value === null || String(value).trim() === "") return fallback;
	const normalized = String(value).trim().toLowerCase();
	if (["true", "1", "yes", "on"].includes(normalized)) return true;
	if (["false", "0", "no", "off"].includes(normalized)) return false;
	return fallback;
}

function toPositiveInt(value, fallback, min = 1, max = 10000) {
	const parsed = parseInt(value, 10);
	if (!Number.isFinite(parsed) || parsed < min) return fallback;
	return Math.min(max, parsed);
}

function toProfile(value) {
	const normalized = String(value || "full").trim().toLowerCase();
	if (normalized === "full" || normalized === "lite") return normalized;
	console.warn(`[Config] Invalid BOT_PROFILE="${value}". Falling back to "full". Valid values: full, lite.`);
	return "full";
}

if (fs.existsSync("config.env")) {
	dotenv.config({
		path: "./config.env"
	});
}

const resolvedProfile = toProfile(process.env.BOT_PROFILE || "full");
const isLiteProfile = resolvedProfile === "lite";

module.exports = {
	VERSION: require("./package.json").version,
	ALLOWED_CALLS: process.env.ALLOWED_CALLS || "",
	ALWAYS_ONLINE: toBool(process.env.ALWAYS_ONLINE || "false"),
	BGMBOT: toBool(process.env.BGMBOT || "false"),
	BGM_GIST_URL: process.env.BGM_GIST_URL || "",
	AUDIO_DATA: process.env.AUDIO_DATA || "X BOT MD;ASWIN SPARKY;https://files.catbox.moe/ttdne9.jpg",
	AUTO_STATUS_VIEW: toBool(process.env.AUTO_STATUS_VIEW || "false"),
	BOT_PROFILE: resolvedProfile,
	LITE_ALLOW_FFMPEG: toBool(process.env.LITE_ALLOW_FFMPEG, false),
	LITE_ENABLE_DASHBOARD: toBool(process.env.LITE_ENABLE_DASHBOARD, false),
	LITE_ENABLE_VOIP: toBool(process.env.LITE_ENABLE_VOIP, false),
	LITE_MAX_MEDIA_MB: toPositiveInt(process.env.LITE_MAX_MEDIA_MB, isLiteProfile ? 25 : 200, 1, 2000),
	LITE_OPTIONAL_PLUGINS: process.env.LITE_OPTIONAL_PLUGINS || "",
	LITE_DISABLED_PLUGINS: process.env.LITE_DISABLED_PLUGINS || "",
	MONGO_MAX_POOL_SIZE: toPositiveInt(process.env.MONGO_MAX_POOL_SIZE, isLiteProfile ? 5 : 15, 1, 50),
	FFMPEG_CONCURRENCY: toPositiveInt(process.env.FFMPEG_CONCURRENCY, isLiteProfile ? 1 : 2, 1, 8),
	ENABLE_UPDATE_CHECKER: toBool(process.env.ENABLE_UPDATE_CHECKER, !isLiteProfile),
	BOT_INFO: process.env.BOT_INFO || "X-BOT-MD;ASWIN SPARKY;https://url.aswinsparky.qzz.io/xbotmd.jpg",
	CALL_BLOCK: toBool(process.env.CALL_BLOCK || "false"),
	CALL_BLOCK_MSG: process.env.CALL_BLOCK_MSG || "_Calls are not allowed. Please don’t call again!._",
	CALL_VOICEMAIL: toBool(process.env.CALL_VOICEMAIL || "false"),
	CALL_VOICEMAIL_DELAY: process.env.CALL_VOICEMAIL_DELAY || "15",
	CALL_VOICEMAIL_SECONDS: process.env.CALL_VOICEMAIL_SECONDS || "60",
	CALL_VOICEMAIL_GREETING: process.env.CALL_VOICEMAIL_GREETING || "",
	CALL_VOICEMAIL_AI: toBool(process.env.CALL_VOICEMAIL_AI || "false"),
	CALL_VOICEMAIL_NOTE: process.env.CALL_VOICEMAIL_NOTE || "",
	GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
	GEMINI_LIVE_MODEL: process.env.GEMINI_LIVE_MODEL || "models/gemini-3.8-live",
	DISABLE_PM: toBool(process.env.DISABLE_PM || "false"),
	DISABLE_DASHBOARD: toBool(process.env.DISABLE_DASHBOARD || "false"),
	GROQ_API_KEY: process.env.GROQ_API_KEY || "",
	GROQ_MODEL: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
	CHATBOT_MAX_HISTORY: parseInt(process.env.CHATBOT_MAX_HISTORY || "10", 10),
	CHATBOT_MAX_TOKENS: parseInt(process.env.CHATBOT_MAX_TOKENS || "500", 10),
	CHATBOT_COOLDOWN: parseInt(process.env.CHATBOT_COOLDOWN || "2000", 10),
	CHATBOT_MAX_CONCURRENT_REQUESTS: parseInt(process.env.CHATBOT_MAX_CONCURRENT_REQUESTS || "3", 10),
	CHATBOT_PRIVATE_ENABLED: toBool(process.env.CHATBOT_PRIVATE_ENABLED || "false"),
	CHATBOT_GROUP_ENABLED: toBool(process.env.CHATBOT_GROUP_ENABLED || "false"),
	HANDLERS: (process.env.HANDLERS || process.env.HANDLER || process.env.PREFIX || ".").trim(),
	HEROKU_API_KEY: process.env.HEROKU_API_KEY || "",
	HEROKU_APP_NAME: process.env.HEROKU_APP_NAME || "",
	KOYEB_API_KEY: process.env.KOYEB_API_KEY || process.env.KOYEB_KEY || "",
	KOYEB_SERVICE_NAME: process.env.KOYEB_SERVICE_NAME || process.env.KOYEB_APP_NAME || process.env.KOYEB_NAME || "",
	RENDER_API_KEY: process.env.RENDER_API_KEY || process.env.RENDER_KEY || "",
	RENDER_APP_NAME: process.env.RENDER_APP_NAME || process.env.RENDER_NAME || "",
	LANGUAGE: process.env.LANGUAGE || "english",
	LOGS: toBool(process.env.LOGS || "false"),
	MENU_FONT: process.env.MENU_FONT || "tiny", // randomStyle, listall, strikeThrough, wingdings, vaporwave, typewriter, analucia, tildeStrikeThrough, underline, doubleUnderline, slashThrough, sparrow, heartsBetween, arrowBelow, crossAboveBelow, creepify, bubbles, mirror, squares, roundsquares, flip, tiny, createMap, serif_I, manga, ladybug, runes, serif_B, serif_BI, serif_I, fancy1, fancy2, fancy3, fancy4, fancy5, fancy6, fancy7, fancy8, fancy9, fancy10, fancy11, fancy12, fancy13, fancy14, fancy15, fancy16, fancy17, fancy18, fancy19, fancy20, fancy21, fancy22, fancy23, fancy24, fancy25, fancy26, fancy27, fancy28, fancy29, fancy30, fancy31, fancy32, fancy33 // randomStyle, listall, strikeThrough, wingdings, vaporwave, typewriter, analucia, tildeStrikeThrough, underline, doubleUnderline, slashThrough, sparrow, heartsBetween, arrowBelow, crossAboveBelow, creepify, bubbles, mirror, squares, roundsquares, flip, tiny, createMap, serif_I, manga, ladybug, runes, serif_B, serif_BI, serif_I, fancy1, fancy2, fancy3, fancy4, fancy5, fancy6, fancy7, fancy8, fancy9, fancy10, fancy11, fancy12, fancy13, fancy14, fancy15, fancy16, fancy17, fancy18, fancy19, fancy20, fancy21, fancy22, fancy23, fancy24, fancy25, fancy26, fancy27, fancy28, fancy29, fancy30, fancy31, fancy32, fancy33
	PORT: process.env.PORT || 8080,
	PING: process.env.PING || "Latency",
	READ_MESSAGES: toBool(process.env.READ_MESSAGES || "false"),
	REJECT_CALL: toBool(process.env.REJECT_CALL || "false"),
	REJECT_CALL_TXT: process.env.REJECT_CALL_TXT || "false",
	REJECT_CALL_MSG: process.env.REJECT_CALL_MSG || "_Calls are not allowed. Please don’t call again!._",
	SESSION_ID: process.env.SESSION_ID || "",
	START_MSG: toBool(process.env.START_MSG || "false"),
	STICKER_DATA: process.env.STICKER_DATA || `X BOT MD;ASWIN SPARKY`,
	SUDO: process.env.SUDO || "917012984396",
	WORK_TYPE: process.env.WORK_TYPE || "public",
	STATUS_REPLY: toBool(process.env.STATUS_REPLY || "false"),
	STATUS_REPLY_MSG: process.env.STATUS_REPLY_MSG || "Nice Status Brother 🦫✨",
	STATUS_REACTION: toBool(process.env.STATUS_REACTION || "false"),
	STATUS_REACTION_EMOJI: process.env.STATUS_REACTION_EMOJI || "🍉,🍓,🎀,💀,💗,📍,🔪,🛒,☠️,🐍,👍🏻",
	WARN_COUNT: process.env.WARN_COUNT || "3",
	WELCOME_MSG: process.env.WELCOME_MSG || "Welcome to @gname, &mention!",
	GOODBYE_MSG: process.env.GOODBYE_MSG || "Goodbye &mention from @gname!",
	ANTILINK_MSG: process.env.ANTILINK_MSG || "_Links are not allowed in this group!_",
	ANTIWORD_MSG: process.env.ANTIWORD_MSG || "_Restricted words are not allowed!_",
	ANTIBOT_MSG: process.env.ANTIBOT_MSG || "_Bots are not allowed in this group!_",
	ALIVE_DATA: process.env.ALIVE_DATA || "",
	TIMEZONE: process.env.TIMEZONE || "Asia/Kolkata",
	TGTOKEN: process.env.TGTOKEN || "",
	WA_BROWSER: process.env.WA_BROWSER || "",
	STICKER_PACKNAME: process.env.STICKER_PACKNAME || process.env.STICKER_DATA || "X BOT MD;ASWIN SPARKY",
	YT_COOKIE: process.env.YT_COOKIE || "",
	MAX_YT_DURATION: process.env.MAX_YT_DURATION || "4h",
	MAX_YT_SIZE: process.env.MAX_YT_SIZE || "250MB",
	YT_PROFILES_URL: process.env.YT_PROFILES_URL || "",
	AUTODL: toBool(process.env.AUTODL || "false"),
	AUTODL_ALL_GROUPS: toBool(process.env.AUTODL_ALL_GROUPS || "false"),
	AUTODL_ALL_DMS: toBool(process.env.AUTODL_ALL_DMS || "false")
};
