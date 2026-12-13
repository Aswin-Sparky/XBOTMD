const { Sparky, isPublic } = require('../lib');
const {
  setAutoMute,
  delAutoMute,
  getAutoMute,
  setAutounMute,
  delAutounMute,
  getAutounMute,
} = require('../lib/database/group_automation');
const {
  stickCmd,
  unstickCmd,
  getSticks,
} = require('../lib/database/stickcmd');

function tConvert(time) {
  const parts = String(time || "").trim().split(/\s+/);
  if (parts.length >= 2) {
    let hour = parseInt(parts[0], 10);
    const minute = parts[1].padStart(2, '0');
    const ampm = hour < 12 ? 'AM' : 'PM';
    hour = hour % 12 || 12;
    return `${hour}:${minute} ${ampm}`;
  }
  return time;
}

function getStickerSha(msgObj) {
  if (!msgObj) return null;
  const sticker = msgObj.stickerMessage;
  if (!sticker || !sticker.fileSha256) return null;
  return Buffer.from(sticker.fileSha256).toString('base64');
}

// 1. AUTOMUTE
Sparky(
  {
    name: "automute",
    fromMe: isPublic,
    desc: "Sets auto-mute schedule for the group (24hr format: HH MM)",
    category: "group",
  },
  async ({ m, client, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) {
      return await m.reply("You must be an admin to use this command!");
    }

    const match = (args || "").trim().toLowerCase();
    if (!match) {
      return await m.reply(
        `*Wrong format!*\n\`${m.prefix}automute 22 00\` (For 10 PM)\n\`${m.prefix}automute 06 00\` (For 6 AM)\n\`${m.prefix}automute off\``
      );
    }

    if (match === "off") {
      await delAutoMute(m.jid);
      return await m.reply("*Automute has been disabled in this group.*");
    }

    if (match.includes("am") || match.includes("pm")) {
      return await m.reply("Time must be in 24-hour HH MM format! (e.g. 22 00)");
    }

    const mregex = /^([01]?[0-9]|2[0-3])\s+([0-5]?[0-9])$/;
    const timeMatch = match.match(mregex);
    if (!timeMatch) {
      return await m.reply(
        `*Wrong format!*\n\`${m.prefix}automute 22 00\` (For 10 PM)\n\`${m.prefix}automute 06 00\` (For 6 AM)`
      );
    }

    if (!m.botIsAdmin) return await m.reply("I'm not an admin in this group!");

    const formattedTime = `${timeMatch[1].padStart(2, '0')} ${timeMatch[2].padStart(2, '0')}`;
    await setAutoMute(m.jid, formattedTime);
    return await m.reply(`*Group will auto mute daily at ${tConvert(formattedTime)}*`);
  }
);

// 2. AUTOUNMUTE
Sparky(
  {
    name: "autounmute",
    fromMe: isPublic,
    desc: "Sets auto-unmute schedule for the group (24hr format: HH MM)",
    category: "group",
  },
  async ({ m, client, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) {
      return await m.reply("You must be an admin to use this command!");
    }

    const match = (args || "").trim().toLowerCase();
    if (!match) {
      return await m.reply(
        `*Wrong format!*\n\`${m.prefix}autounmute 06 00\` (For 6 AM)\n\`${m.prefix}autounmute 22 00\` (For 10 PM)\n\`${m.prefix}autounmute off\``
      );
    }

    if (match === "off") {
      await delAutounMute(m.jid);
      return await m.reply("*Auto unmute has been disabled in this group.*");
    }

    if (match.includes("am") || match.includes("pm")) {
      return await m.reply("Time must be in 24-hour HH MM format! (e.g. 06 00)");
    }

    const mregex = /^([01]?[0-9]|2[0-3])\s+([0-5]?[0-9])$/;
    const timeMatch = match.match(mregex);
    if (!timeMatch) {
      return await m.reply(
        `*Wrong format!*\n\`${m.prefix}autounmute 06 00\` (For 6 AM)\n\`${m.prefix}autounmute 22 00\` (For 10 PM)`
      );
    }

    if (!m.botIsAdmin) return await m.reply("I'm not an admin in this group!");

    const formattedTime = `${timeMatch[1].padStart(2, '0')} ${timeMatch[2].padStart(2, '0')}`;
    await setAutounMute(m.jid, formattedTime);
    return await m.reply(`*Group will auto open daily at ${tConvert(formattedTime)}*`);
  }
);

// 3. GETMUTE
Sparky(
  {
    name: "getmute",
    fromMe: isPublic,
    desc: "Shows scheduled mutes and unmutes for the group",
    category: "group",
  },
  async ({ m, client }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) {
      return await m.reply("You must be an admin to use this command!");
    }

    const mutes = await getAutoMute(m.jid);
    const unmutes = await getAutounMute(m.jid);

    if ((!mutes || mutes.length === 0) && (!unmutes || unmutes.length === 0)) {
      return await m.reply("No scheduled mutes or unmutes found for this group!");
    }

    const groupMeta = await client.groupMetadata(m.jid).catch(() => ({ subject: "Current Group" }));
    let msg = `*Scheduled Mutes / Unmutes*\n\n*Group:* ${groupMeta.subject}\n`;
    if (mutes && mutes.length > 0) {
      msg += `*➥ Mute:* ${tConvert(mutes[0].time)}\n`;
    } else {
      msg += `*➥ Mute:* Not set\n`;
    }

    if (unmutes && unmutes.length > 0) {
      msg += `*➥ Unmute:* ${tConvert(unmutes[0].time)}\n`;
    } else {
      msg += `*➥ Unmute:* Not set\n`;
    }

    return await m.reply(msg.trim());
  }
);

// 4. STICKCMD
Sparky(
  {
    name: "stickcmd",
    fromMe: true,
    desc: "Binds a command to a sticker so sending the sticker runs the command",
    category: "utility",
  },
  async ({ m, args }) => {
    const cmdText = (args || "").trim();
    const quotedMsg = m.quoted?.message;
    const sha = getStickerSha(quotedMsg);

    if (!cmdText || !sha) {
      return await m.reply(`Reply to a sticker with command\nExample: *${m.prefix}stickcmd kick*`);
    }

    try {
      await stickCmd(sha, cmdText);
      return await m.reply(`Sticked command "${cmdText}" to this sticker!`);
    } catch (err) {
      console.error("stickCmd error:", err);
      return await m.reply("Failed to bind command to sticker.");
    }
  }
);

// 5. UNSTICK
Sparky(
  {
    name: "unstick",
    fromMe: true,
    desc: "Deletes sticked command from sticker",
    category: "utility",
  },
  async ({ m, args }) => {
    const quotedMsg = m.quoted?.message;
    const sha = getStickerSha(quotedMsg);
    const match = (args || "").trim();

    if (sha) {
      const deleted = await unstickCmd(sha);
      if (deleted) return await m.reply("Successfully removed sticker from commands!");
      if (match) {
        const deleted2 = await unstickCmd(match);
        if (deleted2) return await m.reply(`Removed "${match}" from sticked commands!`);
      }
      return await m.reply("No sticked command found for this sticker!");
    } else if (match) {
      const deleted = await unstickCmd(match);
      if (deleted) return await m.reply(`Successfully removed "${match}" from sticked commands!`);
      return await m.reply("No such sticked command found!");
    }

    return await m.reply(`Need command name or reply to a sticker!\nExample: *${m.prefix}unstick kick*`);
  }
);

// 6. GETSTICK
Sparky(
  {
    name: "getstick",
    fromMe: true,
    desc: "Shows all sticked commands on stickers",
    category: "utility",
  },
  async ({ m }) => {
    const sticks = await getSticks();
    if (!sticks || sticks.length === 0) {
      return await m.reply("No sticked commands found!");
    }

    const list = sticks.map((s, i) => `${i + 1}. *${s.command}*`).join("\n");
    return await m.reply(`*Stickified Commands:*\n\n${list}`);
  }
);

