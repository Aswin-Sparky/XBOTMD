const { commands, eventHooks, findMatchingCommand, Sparky, isPrivate, isPublic, isCommandDisabled, getDisabledCommands, setCommandDisabled } = require('./plugins');
const profile = require('./profile');
const { serialize, downloadMedia } = require('./serialize');
const {
  extractViewOnce,
  hasViewOnceContent,
  reviveBuffers,
  isAndroidBrowser,
  getSocketBrowser
} = require('./viewonce');
const {
  storeIncomingMessage,
  getStoredMessage,
  recoverViewOnceFromStore
} = require('./messageStore');
const { whatsappAutomation, callAutomation, groupAutomation } = require('./whatsappController');
const { warnDB } = require('./database/warn');
const { externalPlugins, installExternalPlugins } = require("./database/external_plugins");
const {
  database,
  setData,
  getData,
  removeData,
  removeCmd,
  transformData,
  makeInDb,
  scheduleDB,
  setSchedule,
  getSchedule,
  delSchedule
} = require("./database");
const { getBotId, getBotIds, getBotLid, setBotId, migrateLegacyBotData } = require("./database/botId");
const { getStickCmd } = require("./database/stickcmd");
const { recordActivity, getChatActivity, flushActivityBuffer } = require("./database/activity");
const {
  getChatbotStatus,
  setChatbotStatus,
  initChatbotStates,
  getMemory,
  saveMemoryTurn,
  resetMemory
} = require("./database/chatbot");
const { generateChatReply } = require("./groq");
const api = require("@aswinsparky/api");
const { uploadMedia, handleMediaUpload, getSha256String } = require("./tools");
const { sendAlive, runtime, formatBytes } = require("./alive");
const { sendMention, getActiveMentionData, convertToOpus, convertToMp3 } = require("./mention");
const { getBuffer, getJson, extractUrlsFromText, isUrl, detectPlatform } = require("../plugins/pluginsCore/utils");
const config = require("../config.js");

global.owner = ["917012984396"];
global.DEV_NUMBERS = Object.freeze(["917012984396"]);
global.getDeveloperNumbers = function () {
  return ["917012984396"];
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const libExports = {
  commands,
  eventHooks,
  findMatchingCommand,
  profile,
  Sparky,
  System: Sparky,
  Function: Sparky,
  inrl: Sparky,
  isPrivate,
  isPublic,
  isCommandDisabled,
  getDisabledCommands,
  setCommandDisabled,
  serialize,
  downloadMedia,
  extractViewOnce,
  hasViewOnceContent,
  reviveBuffers,
  isAndroidBrowser,
  getSocketBrowser,
  storeIncomingMessage,
  getStoredMessage,
  recoverViewOnceFromStore,
  whatsappAutomation,
  callAutomation,
  groupAutomation,
  externalPlugins,
  installExternalPlugins,
  pluginList: async () => await externalPlugins.findAll(),
  warnDB,
  uploadMedia,
  handleMediaUpload,
  getSha256String,
  sendAlive,
  sendMention,
  getActiveMentionData,
  convertToOpus,
  convertToMp3,
  runtime,
  formatBytes,
  database,
  setData,
  getData,
  removeData,
  removeCmd,
  transformData,
  makeInDb,
  scheduleDB,
  setSchedule,
  getSchedule,
  delSchedule,
  getBotId,
  getBotIds,
  getBotLid,
  setBotId,
  migrateLegacyBotData,
  getStickCmd,
  recordActivity,
  getChatActivity,
  flushActivityBuffer,
  getBuffer,
  getJson,
  extractUrlsFromText,
  isUrl,
  detectPlatform,
  sleep,
  config,
  api,
  getChatbotStatus,
  setChatbotStatus,
  initChatbotStates,
  getMemory,
  saveMemoryTurn,
  resetMemory,
  generateChatReply,
  DEV_NUMBERS: global.DEV_NUMBERS,
  getDeveloperNumbers: global.getDeveloperNumbers,
  bot: {
    restart: async () => {
      console.log("Bot restart requested.");
      process.exit(0);
    }
  }
};

function defineLazyExport(target, key, loader) {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = loader();
      Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      return value;
    },
  });
}

// Lazy-load heavy YouTube helpers/engine so Lite Mode never imports youtube-sr / jsdom / youtubei.js / ffmpeg on startup
defineLazyExport(libExports, "ytHelpers", () => require("../plugins/pluginsCore/youtube.js"));
defineLazyExport(libExports, "ytEngine", () => require("../plugins/pluginsCore/youtubeEngine.js"));

module.exports = libExports;
