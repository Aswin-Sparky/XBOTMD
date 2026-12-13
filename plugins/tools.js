const { Sparky, isPublic, setData, getData, database, removeData, removeCmd, getSha256String, sendAlive, sendMention, getActiveMentionData, getBotId } = require('../lib');
const config = require('../config');

// 1. MENTION COMMAND
Sparky({
  name: "mention",
  fromMe: true,
  category: "tools",
  desc: "Configure auto-reply when you are mentioned in groups"
}, async ({ m, client, args }) => {
  const botUserId = client?.user?.id ? client.user.id.split(':')[0] + '@s.whatsapp.net' : getBotId();
  const primaryId = getBotId();
  const mention = await getActiveMentionData(client);
  const match = (args || "").trim();

  if (match.toLowerCase() === 'get') {
    if (!mention || !mention.message) return await m.reply('*Mention not set yet*');
    return await m.reply(`*Current Mention Configuration:*\n\n${mention.message}\n\n*Status:* ${mention.status}`);
  } else if (match.toLowerCase() === 'test') {
    if (!mention || !mention.message) return await m.reply('*Mention not set yet*');
    return await sendMention(m, client, mention.message);
  } else if (match.toLowerCase() === 'on') {
    const msg = mention && mention.message ? mention.message : 'Hey, I am currently away! Leave a message.';
    await setData(botUserId, msg, "true", "mention");
    if (primaryId && primaryId !== botUserId) {
      await setData(primaryId, msg, "true", "mention");
    }
    return await m.reply('Mention auto-reply activated!');
  } else if (match.toLowerCase() === 'off') {
    const msg = mention && mention.message ? mention.message : '';
    await setData(botUserId, msg, "false", "mention");
    if (primaryId && primaryId !== botUserId) {
      await setData(primaryId, msg, "false", "mention");
    }
    return await m.reply('Mention auto-reply deactivated.');
  } else if (match) {
    const isUpdated1 = await setData(botUserId, match, "true", "mention");
    if (primaryId && primaryId !== botUserId) {
      await setData(primaryId, match, "true", "mention");
    }
    return await m.reply(isUpdated1 ? 'Mention auto-reply updated and activated!\nSend .mention test to preview it.' : 'Error updating mention');
  }

  return await m.reply("*mention on/off*\n*mention get*\n*mention test*\n*mention* <custom text/media format>");
});

// 2. ALIVE COMMAND
Sparky({
  name: "alive",
  fromMe: isPublic,
  category: "tools",
  desc: "Check if the bot is active and online"
}, async ({ m, client, args }) => {
  const botUserId = client.user.id.split(':')[0] + '@s.whatsapp.net';
  const match = (args || "").trim();
  const { alive } = (await getData(botUserId)) || {};
  const data = alive ? alive.message : (config.ALIVE_DATA || config.ALIVE || "");

  if (m.sudo && match.toLowerCase() === 'get') {
    return await m.reply(data ? `*Current Alive Template:*\n\n${data}` : '*Alive template not set yet*');
  }

  if (m.sudo && match && match.toLowerCase() !== 'get') {
    const isUpdated = await setData(botUserId, match, "true", "alive");
    return await m.reply(isUpdated ? 'Alive Message Updated\nSend .alive to preview your new alive message.' : 'Error in updating');
  }

  return await sendAlive(m, client, data);
});

// 3. TIME COMMAND
Sparky({
  name: "time",
  fromMe: isPublic,
  category: "tools",
  desc: "Get current date and time of any location/city"
}, async ({ m, args }) => {
  if (!args) {
    return await m.reply("*Please specify a city or country!*\nExample: .time London, .time Tokyo, .time New York, .time India");
  }

  const query = args.trim();
  try {
    await m.react('⏳');
    // Try fetching from WorldTimeAPI or geocoding
    const fetch = require('node-fetch');
    let response = await fetch(`https://api.api-ninjas.com/v1/worldtime?city=${encodeURIComponent(query)}`, {
      headers: { 'X-Api-Key': 'ANON' }
    }).catch(() => null);

    let timeData = null;
    if (response && response.ok) {
      timeData = await response.json();
    }

    // Fallback: search timezone name from query
    let timeZone = "UTC";
    const commonZones = {
      'india': 'Asia/Kolkata', 'delhi': 'Asia/Kolkata', 'mumbai': 'Asia/Kolkata',
      'london': 'Europe/London', 'uk': 'Europe/London',
      'new york': 'America/New_York', 'nyc': 'America/New_York',
      'tokyo': 'Asia/Tokyo', 'japan': 'Asia/Tokyo',
      'paris': 'Europe/Paris', 'france': 'Europe/Paris',
      'berlin': 'Europe/Berlin', 'germany': 'Europe/Berlin',
      'dubai': 'Asia/Dubai', 'uae': 'Asia/Dubai',
      'singapore': 'Asia/Singapore',
      'sydney': 'Australia/Sydney', 'australia': 'Australia/Sydney',
      'toronto': 'America/Toronto', 'canada': 'America/Toronto',
      'brazil': 'America/Sao_Paulo', 'sao paulo': 'America/Sao_Paulo',
      'los angeles': 'America/Los_Angeles', 'california': 'America/Los_Angeles'
    };

    const qLower = query.toLowerCase();
    for (const [key, zone] of Object.entries(commonZones)) {
      if (qLower.includes(key)) {
        timeZone = zone;
        break;
      }
    }

    const now = new Date();
    const time12 = now.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const time24 = now.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const dateFormatted = now.toLocaleDateString('en-US', { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const msg = `*CURRENT TIME*\n\n` +
      `• *Location:* ${query.toUpperCase()}\n` +
      `• *12-Hour:* ${time12}\n` +
      `• *24-Hour:* ${time24}\n` +
      `• *Date:* ${dateFormatted}\n` +
      `• *Timezone:* ${timeZone}`;

    await m.react('✅');
    return await m.reply(msg);
  } catch (err) {
    console.error("Time command error:", err);
    await m.react('❌');
    return await m.reply(`Could not determine time for ${query}.`);
  }
});

// 4. QUOTED / QUARTERED COMMAND
async function forwardQuotedHandler({ m }) {
  if (!m.quoted) return await m.reply("Reply to any message to extract its quoted content!");
  try {
    await m.react('⏳');
    await m.forwardMessage(m.jid, m.quoted.message, { quoted: m });
    return await m.react('✅');
  } catch (err) {
    console.error("Quoted command error:", err);
    await m.react('❌');
    return await m.reply("Failed to forward quoted message.");
  }
}

Sparky({
  name: "quoted",
  fromMe: true,
  category: "tools",
  desc: "Get and forward quoted message"
}, forwardQuotedHandler);

Sparky({
  name: "quartered",
  fromMe: true,
  category: "tools",
  desc: "Get and forward quoted message (alias for quoted)"
}, forwardQuotedHandler);

// 5. SETCMD COMMAND
Sparky({
  name: "setcmd",
  fromMe: true,
  category: "tools",
  desc: "Set a sticker or media as a command trigger"
}, async ({ m, args }) => {
  const mediaObj = m.quoted?.message?.stickerMessage || m.quoted?.message?.imageMessage || m.quoted?.message?.audioMessage || m.quoted?.message?.videoMessage;
  if (!m.quoted || !mediaObj || !mediaObj.fileSha256) {
    return await m.reply("Reply to a sticker, image, video, or audio message!\nExample: .setcmd ping");
  }

  const cmdName = (args || "").trim().toLowerCase();
  if (!cmdName) {
    return await m.reply("Provide the command name to trigger!\nExample: .setcmd ping");
  }

  const hash = getSha256String(mediaObj.fileSha256);
  if (!hash) return await m.reply("Failed to get media hash.");
  const res = await setData(hash, cmdName, "true", "setCmd");
  if (!res) return await m.reply("Failed to set command.");
  return await m.reply(`Command *${cmdName}* successfully bound to this media!`);
});

// 6. DELCMD COMMAND
Sparky({
  name: "delcmd",
  fromMe: true,
  category: "tools",
  desc: "Delete a custom media command trigger"
}, async ({ m, args }) => {
  const cmdName = (args || "").trim().toLowerCase();
  if (cmdName) {
    const success = await removeCmd(cmdName);
    if (!success) return await m.reply("Failed to delete command.");
    return await m.reply(`Command *${cmdName}* removed successfully!`);
  }

  const mediaObj = m.quoted?.message?.stickerMessage || m.quoted?.message?.imageMessage || m.quoted?.message?.audioMessage;
  if (m.quoted && mediaObj?.fileSha256) {
    const hash = getSha256String(mediaObj.fileSha256);
    if (!hash) return await m.reply("Failed to get media hash.");
    const success = await removeData(hash, "setCmd");
    if (!success) return await m.reply("Command trigger not found for this media.");
    return await m.reply("Media command trigger deleted successfully!");
  }

  return await m.reply("Provide command name or reply to media to delete!\nExample: .delcmd ping");
});

// 7. LISTCMD COMMAND
Sparky({
  name: "listcmd",
  fromMe: true,
  category: "tools",
  desc: "List all custom media commands"
}, async ({ m }) => {
  const results = await database.findAll({ where: { name: "setCmd" } });
  if (!results || results.length === 0) {
    return await m.reply("No custom media commands configured.");
  }

  const list = results.map((entry, index) => `• *${index + 1}.* ${entry.dataValues.message}`).join('\n');
  return await m.reply(`*CUSTOM MEDIA COMMANDS*\n\n${list}`);
});

// 8. AUTOREACTION COMMAND
Sparky({
  name: "autoreaction",
  fromMe: true,
  category: "tools",
  desc: "Toggle auto emoji reactions for incoming messages"
}, async ({ m, client, args }) => {
  const botUserId = client.user.id.split(':')[0] + '@s.whatsapp.net';
  const match = (args || "").trim().toLowerCase();

  if (match === 'on') {
    await setData(botUserId, "active", "true", "autoreaction");
    return await m.reply("*Auto-reaction enabled!*");
  } else if (match === 'off') {
    await setData(botUserId, "inactive", "false", "autoreaction");
    return await m.reply("*Auto-reaction disabled!*");
  }

  return await m.reply("*autoreaction on/off*");
});

