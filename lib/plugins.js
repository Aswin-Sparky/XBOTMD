const config = require("../config.js");
const {
  HANDLERS,
  WORK_TYPE
} = config;

let sparkymon;
if (HANDLERS == "false") {
  sparkymon = '^';
} else {
  sparkymon = HANDLERS;
}
let aswin;
if (HANDLERS.split('').length > 0x1 && HANDLERS.split('')[0x0] === HANDLERS.split('')[0x1]) {
  aswin = HANDLERS;
} else {
  if (/[-!$%^&*()_+|~=`{}\[\]:";'<>?,.\/]/.test(sparkymon) && sparkymon !== '^') {
    aswin = '^' + '[' + sparkymon + ']';
  } else {
    aswin = sparkymon;
  }
}
if (config.MULTI_HANDLERS && aswin.includes('^[')) {
  aswin = aswin + '?';
}

const commands = [];
const eventHooks = [];
const commandMap = new Map(); // exact lowercase cmdName -> entry[]
const regexCommands = [];     // non-simple regex patterns fallback
const KNOWN_PREFIX_CHARS = ['.', '#', '!', '/'];

function registerInIndex(entry) {
  if (entry.on) {
    eventHooks.push(entry);
    return;
  }
  const key = typeof entry.cmdName === 'string' ? entry.cmdName.trim().toLowerCase() : '';
  const isSimpleName = key && /^[a-z0-9_\u00a0-\uffff-]+$/i.test(key) && entry._simplePattern;
  if (isSimpleName) {
    if (!commandMap.has(key)) commandMap.set(key, []);
    commandMap.get(key).push(entry);
  } else if (entry.name) {
    regexCommands.push(entry);
  }
}

function extractCommandToken(bodyText, prefix) {
  if (!bodyText) return null;
  let rest = bodyText;
  if (prefix) {
    if (bodyText.startsWith(prefix)) {
      rest = bodyText.slice(prefix.length).trimStart();
    } else if (KNOWN_PREFIX_CHARS.some((p) => bodyText.startsWith(p))) {
      rest = bodyText.slice(1).trimStart();
    } else if (config.MULTI_HANDLERS && aswin.includes('^[')) {
      rest = bodyText;
    } else {
      return null;
    }
  } else if (KNOWN_PREFIX_CHARS.some((p) => bodyText.startsWith(p))) {
    rest = bodyText.slice(1).trimStart();
  }
  const match = rest.match(/^([a-zA-Z0-9_\u00A0-\uFFFF-]+)/);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Finds the matching command entry for a message in O(1) for standard commands,
 * falling back to regexCommands only when needed. Returns { entry, args } or null.
 */
function findMatchingCommand(bodyText, prefix) {
  if (!bodyText) return null;

  const token = extractCommandToken(bodyText, prefix);
  if (token) {
    const candidates = commandMap.get(token);
    if (candidates) {
      for (const entry of candidates) {
        if (entry.cmdName && isCommandDisabled(entry.cmdName)) continue;
        if (entry.name && entry.name.test(bodyText)) {
          const match = bodyText.match(entry.name);
          const args = match && match[1] ? match[1].trim() : "";
          return { entry, args };
        }
      }
    }
  }

  for (const entry of regexCommands) {
    if (entry.cmdName && isCommandDisabled(entry.cmdName)) continue;
    if (entry.name && entry.name.test(bodyText)) {
      const match = bodyText.match(entry.name);
      const args = match && match[1] ? match[1].trim() : "";
      return { entry, args };
    }
  }

  return null;
}

function Sparky(info, func) {
  const infos = { ...info };
  let isSimplePattern = false;

  const patternVal = info.pattern || info.name;
  if (patternVal) {
    if (patternVal instanceof RegExp) {
      infos.name = patternVal;
    } else if (typeof patternVal === 'string') {
      if (patternVal.includes('(?:') || patternVal.includes('(.*)')) {
        infos.name = new RegExp(`${aswin}\\s*${patternVal}`, "is");
      } else {
        infos.name = new RegExp(`${aswin}\\s*${patternVal}\\s*(?!\\S)([\\s\\S]*)$`, "is");
        isSimplePattern = /^[a-z0-9_\u00a0-\uffff-]+$/i.test(patternVal.trim());
      }
    }
  }
  infos._simplePattern = isSimplePattern;

  // Explicit command name for menu and command lookup
  const originalName = info.name || info.pattern;
  if (typeof originalName === 'string') {
    infos.cmdName = originalName.split(/[\s\(\?\:\,\/]/)[0].trim();
  } else if (originalName instanceof RegExp) {
    const cleaned = originalName.source.replace(/^\^\s*(\\s\*)?(\[[^\]]*\]|\S)?(\\s\*)?/, '');
    const match = cleaned.match(/([a-zA-Z0-9_\u00A0-\uFFFF-]+)/);
    infos.cmdName = match ? match[1] : '';
  }

  if (info['on'] === undefined && infos.name === undefined) {
    infos.on = 'message';
  }

  // Explicit owner-only commands (e.g. eval, settings, restart, setvar, sudo, mode)
  // General commands use `fromMe: isPublic` or `fromMe: false` and are governed dynamically by WORK_TYPE
  const isExplicitOwnerOnly = Boolean(info.fromMe === true && info.fromMe !== isPublic);
  infos.onlyOwner = isExplicitOwnerOnly;
  infos.fromMe = isExplicitOwnerOnly;
  if (!(infos.name === undefined && infos.name)) {
    infos.dontAddCommandList = false;
  }
  if (infos.on) {
    infos.dontAddCommandList = true;
  }

  if (!info.category) infos.category = info.type || "misc";

  // Compatibility function wrapper to support both ({ m, args, client }) and (message, match)
  infos.function = async (opt, secondArg) => {
    if (opt && typeof opt === 'object' && opt.m && opt.client && secondArg === undefined) {
      const { m, args, client } = opt;
      if (!m.send) {
        m.send = async (content, options = {}, type = "text") => {
          if (typeof content === "string") return await m.reply(content);
          return await m.sendMsg(m.jid, content, options, type);
        };
      }
      if (!m.reply_message) {
        m.reply_message = m.quoted || {};
      }
      m.client = client;

      if (typeof func === 'function') {
        if (func.length >= 2) {
          return await func(m, args);
        }
        try {
          return await func({ m, args, client });
        } catch (e) {
          return await func(m, args);
        }
      }
      return;
    }
    if (typeof func === 'function') {
      return await func(opt, secondArg);
    }
  };

  commands.push(infos);
  registerInIndex(infos);

  if (info.alias && Array.isArray(info.alias)) {
    info.alias.forEach(al => {
      const aliasInfo = { ...infos };
      delete aliasInfo.alias;
      aliasInfo.cmdName = al;
      aliasInfo.name = new RegExp(`${aswin}\\s*${al}\\s*(?!\\S)([\\s\\S]*)$`, "is");
      aliasInfo.dontAddCommandList = true;
      aliasInfo._simplePattern = /^[a-z0-9_\u00a0-\uffff-]+$/i.test(String(al).trim());
      commands.push(aliasInfo);
      registerInIndex(aliasInfo);
    });
  }

  return infos;
}

// Backward compatibility for plugins passing `fromMe: isPublic`
// A general command marked with isPublic is open to users in Public mode,
// while strictly restricted to authorized users in Private mode by the central dispatcher.
const isPublic = false;
const isPrivate = true;

const disabledCommands = new Set(
  (process.env.DISABLED_COMMANDS || "")
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
);

function isCommandDisabled(cmdName) {
  if (!cmdName) return false;
  return disabledCommands.has(cmdName.toLowerCase());
}

function getDisabledCommands() {
  return Array.from(disabledCommands);
}

function setCommandDisabled(cmdName, disable) {
  if (!cmdName) return;
  const name = cmdName.toLowerCase();
  if (disable) {
    disabledCommands.add(name);
  } else {
    disabledCommands.delete(name);
  }
  process.env.DISABLED_COMMANDS = Array.from(disabledCommands).join(",");
}

module.exports = {
  commands,
  eventHooks,
  commandMap,
  regexCommands,
  findMatchingCommand,
  Sparky,
  isPrivate,
  isPublic,
  isCommandDisabled,
  getDisabledCommands,
  setCommandDisabled
};
