const configService = require("../config/configService");

async function setCallConfigVar(key, value, options = {}) {
  const { client = null, botId = null, source = "command", syncLocalEnv = true } = options || {};
  await configService.setSetting(key, value, { client, botId, source, syncLocalEnv });
  return true;
}

async function getCallConfig(botOrClient = null, options = {}) {
  return await configService.getEffectiveSettings(botOrClient, options);
}

async function getCallConfigWithSources(botOrClient = null, options = {}) {
  return await configService.getEffectiveWithSources(botOrClient, options);
}

module.exports = {
  setCallConfigVar,
  getCallConfig,
  getCallConfigWithSources,
  resolveBotId: configService.resolveBotId,
  invalidateBotCache: configService.invalidateBotCache,
};
