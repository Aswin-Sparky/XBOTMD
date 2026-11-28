const { Sparky, setData, getData, transformData, makeInDb, getBotId, isAndroidBrowser } = require('../lib');
const config = require('../config.js');

const actions = ['kick', 'warn', 'null'];

Sparky({
    name: "antiword",
    fromMe: false,
    category: "manage",
    desc: "Remove users who use restricted words in group"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    if (!match) return await m.reply("*antiword* on/off\n*antiword* get\n*antiword* action warn/kick/null\n*antiword* word1, word2");

    const antiword = await transformData(m.jid, "antiword");

    if (match.toLowerCase() === 'get') {
        const status = antiword && antiword.status === 'true';
        if (!status || !antiword.value) return await m.reply('No antiwords configured for this group.');
        return await m.reply(`*Activated antiwords*: ${antiword.value}\n*Action*: ${antiword.action || 'null'}`);
    } else if (match.toLowerCase() === 'on') {
        const action = antiword && antiword.action ? antiword.action : 'null';
        const word = antiword && antiword.value ? antiword.value : undefined;
        await makeInDb(m.jid, { status: "true", action: action, value: word }, "antiword");
        return await m.reply(`Antiword activated with action ${action}\nUse *antiword action warn/kick/null* to change action.`);
    } else if (match.toLowerCase() === 'off') {
        const action = antiword && antiword.action ? antiword.action : 'null';
        const word = antiword && antiword.value ? antiword.value : undefined;
        await makeInDb(m.jid, { status: "false", action: action, value: word }, "antiword");
        return await m.reply('Antiword deactivated.');
    } else if (match.toLowerCase().startsWith('action')) {
        const status = antiword && antiword.status ? antiword.status : 'false';
        const word = antiword && antiword.value ? antiword.value : undefined;
        const newAction = match.replace(/action/gi, '').trim().toLowerCase();
        if (!actions.includes(newAction)) return await m.reply('Action must be warn, kick or null!');
        await makeInDb(m.jid, { status: status, action: newAction, value: word }, "antiword");
        return await m.reply(`Antiword action updated to: ${newAction}`);
    } else {
        const status = antiword && antiword.status ? antiword.status : 'true';
        const action = antiword && antiword.action ? antiword.action : 'null';
        await makeInDb(m.jid, { status: status, action: action, value: match }, "antiword");
        return await m.reply(`Antiwords updated to: ${match}`);
    }
});

Sparky({
    name: "antilink",
    fromMe: false,
    category: "manage",
    desc: "Manage group anti-link protection"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    if (!match) return await m.reply("*antilink* on/off/get\n*antilink* action warn/kick/null\n*antilink* allowed.com, !disallowed.com");

    const antilink = await transformData(m.jid, "antilink");

    if (match.toLowerCase() === 'on') {
        const action = antilink && antilink.action ? antilink.action : 'null';
        const value = antilink && antilink.allowedUrls ? antilink.allowedUrls : 'null';
        await makeInDb(m.jid, { status: "true", action, value }, "antilink");
        return await m.reply(`Antilink activated with action ${action}\nUse *antilink action warn/kick/null* to change action.`);
    } else if (match.toLowerCase() === 'off') {
        const action = antilink && antilink.action ? antilink.action : 'null';
        const value = antilink && antilink.allowedUrls ? antilink.allowedUrls : 'null';
        await makeInDb(m.jid, { status: "false", action, value }, "antilink");
        return await m.reply('Antilink deactivated.');
    } else if (match.toLowerCase() === 'get') {
        const allowedUrls = antilink && antilink.allowedUrls ? antilink.allowedUrls : 'null';
        const notAllowed = allowedUrls.split(',').filter(item => item.trim().startsWith('!')).join(',');
        const allowed = allowedUrls.split(',').filter(item => !item.trim().startsWith('!')).join(',');
        const text = [
            `Status: ${antilink?.enabled ? 'Active' : 'Disabled'}`,
            `Action: ${antilink?.action || 'null'}`,
            notAllowed && `Blocked URLs: ${notAllowed}`,
            allowed && `Allowed URLs: ${allowed}`
        ].filter(Boolean).join('\n');
        return await m.reply(`*Antilink Configuration:*\n\n${text}`);
    } else if (match.toLowerCase().startsWith('action')) {
        const status = antilink && antilink.enabled ? 'true' : 'false';
        const newAction = match.replace(/action/gi, '').trim().toLowerCase();
        if (!actions.includes(newAction)) return await m.reply('Action must be warn, kick or null!');
        const value = antilink && antilink.allowedUrls ? antilink.allowedUrls : 'null';
        await makeInDb(m.jid, { status, action: newAction, value }, "antilink");
        return await m.reply(`Antilink action updated to: ${newAction}`);
    } else {
        const action = antilink && antilink.action ? antilink.action : 'null';
        const status = antilink && antilink.enabled ? 'true' : 'true';
        await makeInDb(m.jid, { status, action, value: match }, "antilink");
        return await m.reply(`Antilink rules updated to: ${match}`);
    }
});

Sparky({
    name: "antiadd",
    fromMe: false,
    category: "manage",
    desc: "Prevent unauthorized members from being added to the group"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (!match) return await m.reply("*antiadd* on/off");

    const { antiadd } = (await getData(m.jid)) || {};
    if (match === 'on') {
        if (antiadd && antiadd.status === 'true') return await m.reply('Anti-add is already enabled.');
        await setData(m.jid, "active", "true", "antiadd");
        return await m.reply('Anti-add activated! Any newly added members will be removed.');
    } else if (match === 'off') {
        if (antiadd && antiadd.status === 'false') return await m.reply('Anti-add is already disabled.');
        await setData(m.jid, "inactive", "false", "antiadd");
        return await m.reply('Anti-add deactivated.');
    }
    return await m.reply("*antiadd* on/off");
});

Sparky({
    name: "antifake",
    fromMe: false,
    category: "manage",
    desc: "Auto-remove fake / restricted country code numbers"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    if (!match) return await m.reply("*antifake* on/off\n*antifake* get\n*antifake* 94, 92, 234");

    const { antifake } = (await getData(m.jid)) || {};
    if (match.toLowerCase() === 'get' || match.toLowerCase() === 'list') {
        if (!antifake || antifake.status === 'false' || !antifake.message) return await m.reply('No restricted country codes set.');
        return await m.reply(`*Activated restricted country codes*: ${antifake.message}\nStatus: ${antifake.status}`);
    } else if (match.toLowerCase() === 'on') {
        const data = antifake && antifake.message ? antifake.message : '';
        await setData(m.jid, data, "true", "antifake");
        return await m.reply('Antifake activated.');
    } else if (match.toLowerCase() === 'off') {
        const data = antifake && antifake.message ? antifake.message : '';
        await setData(m.jid, data, "false", "antifake");
        return await m.reply('Antifake deactivated.');
    }

    const cleanCodes = match.replace(/[^0-9,!]/g, '');
    if (!cleanCodes) return await m.reply('Values must be valid country code numbers (e.g. 94, 92, 234)');
    const status = antifake && antifake.status ? antifake.status : 'true';
    await setData(m.jid, cleanCodes, status, "antifake");
    return await m.reply(`Antifake country codes updated to: ${cleanCodes}`);
});

Sparky({
    name: "antibot",
    fromMe: false,
    category: "manage",
    desc: "Auto-remove bots from group"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    if (!match) return await m.reply("*antibot* on/off\n*antibot* action warn/kick/null");

    const { antibot } = (await getData(m.jid)) || {};
    if (match.toLowerCase() === 'on') {
        const action = antibot && antibot.message ? antibot.message : 'null';
        await setData(m.jid, action, "true", "antibot");
        return await m.reply(`Antibot activated with action ${action}\nUse *antibot action warn/kick/null* to change action.`);
    } else if (match.toLowerCase() === 'off') {
        const action = antibot && antibot.message ? antibot.message : 'null';
        await setData(m.jid, action, "false", "antibot");
        return await m.reply('Antibot deactivated.');
    } else if (match.toLowerCase().startsWith('action')) {
        const status = antibot && antibot.status ? antibot.status : 'true';
        const newAction = match.replace(/action/gi, '').trim().toLowerCase();
        if (!actions.includes(newAction)) return await m.reply('Action must be warn, kick or null!');
        await setData(m.jid, newAction, status, "antibot");
        return await m.reply(`Antibot action updated to: ${newAction}`);
    }
});

Sparky({
    name: "antidemote",
    fromMe: false,
    category: "manage",
    desc: "Demote actor and re-promote demoted admin"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (match !== 'on' && match !== 'off') return await m.reply('*antidemote* on/off');

    const { antidemote } = (await getData(m.jid)) || {};
    if (match === 'on') {
        if (antidemote && antidemote.status === 'true') return await m.reply('Antidemote is already activated.');
        await setData(m.jid, "active", "true", "antidemote");
        return await m.reply('Antidemote activated.');
    } else if (match === 'off') {
        if (antidemote && antidemote.status === 'false') return await m.reply('Antidemote is already deactivated.');
        await setData(m.jid, "inactive", "false", "antidemote");
        return await m.reply('Antidemote deactivated.');
    }
});

Sparky({
    name: "antipromote",
    fromMe: false,
    category: "manage",
    desc: "Prevent unauthorized promotion of members"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (match !== 'on' && match !== 'off') return await m.reply('*antipromote* on/off');

    const { antipromote } = (await getData(m.jid)) || {};
    if (match === 'on') {
        if (antipromote && antipromote.status === 'true') return await m.reply('Antipromote is already activated.');
        await setData(m.jid, "active", "true", "antipromote");
        return await m.reply('Antipromote activated.');
    } else if (match === 'off') {
        if (antipromote && antipromote.status === 'false') return await m.reply('Antipromote is already deactivated.');
        await setData(m.jid, "inactive", "false", "antipromote");
        return await m.reply('Antipromote deactivated.');
    }
});

Sparky({
    name: "antidelete",
    fromMe: true,
    category: "manage",
    desc: "Manage anti-delete settings"
}, async ({ m, client, args }) => {
    const match = (args || "").trim();
    if (!match) return await m.reply("*antidelete* on/off\n*antidelete* chat/pm/<jid>");

    const botUserId = client.user.id.split(':')[0] + '@s.whatsapp.net';
    const { antidelete } = (await getData(botUserId)) || {};

    if (match.toLowerCase() === "off") {
        const dest = antidelete && antidelete.message ? antidelete.message : "chat";
        await setData(botUserId, dest, "false", "antidelete");
        return await m.reply("Antidelete disabled.");
    } else if (match.toLowerCase() === "on") {
        const dest = antidelete && antidelete.message ? antidelete.message : "chat";
        await setData(botUserId, dest, "true", "antidelete");
        return await m.reply(`Antidelete enabled! Deleted messages will be forwarded to ${dest}.`);
    } else {
        const dest = match.toLowerCase();
        if (dest !== "chat" && dest !== "pm" && !dest.includes("@")) {
            return await m.reply("Target must be 'chat', 'pm', or a valid JID!\nExample: .antidelete pm");
        }
        const status = antidelete?.status || "true";
        await setData(botUserId, dest, status, "antidelete");
        return await m.reply(`Antidelete destination set to: ${dest}`);
    }
});

Sparky({
    name: "antiviewonce",
    alias: ["antiviewones", "antivo", "autovv"],
    fromMe: true,
    category: "manage",
    desc: "Manage anti-viewonce settings"
}, async ({ m, client, args }) => {
    const match = (args || "").trim();
    const botUserId = client.user?.id ? client.user.id.split(':')[0] + '@s.whatsapp.net' : getBotId();
    const { antiviewonce } = (await getData(botUserId)) || {};
    const browserStatus = isAndroidBrowser() ? "Android (supported)" : "Chrome (view-once media blocked; unset WA_BROWSER)";

    if (!match || match.toLowerCase() === "status" || match.toLowerCase() === "get") {
        const currentStatus = antiviewonce?.status === "true" ? "enabled" : "disabled";
        const currentDest = antiviewonce?.message || "pm";
        return await m.reply(
            `*antiviewonce* on/off\n*antiviewonce* pm/chat/here/<jid/number>\n\n*Status:* ${currentStatus}\n*Destination:* ${currentDest}\n*Browser:* ${browserStatus}`
        );
    }

    const lower = match.toLowerCase();
    if (lower === "off") {
        const dest = antiviewonce?.message || "pm";
        await setData(botUserId, dest, "false", "antiviewonce");
        return await m.reply("Antiviewonce disabled.");
    } else if (lower === "on") {
        const dest = antiviewonce?.message || "pm";
        await setData(botUserId, dest, "true", "antiviewonce");
        return await m.reply(`Antiviewonce enabled! View-once media will be forwarded to ${dest} as media.\n*Browser:* ${browserStatus}`);
    } else {
        let dest = lower === "here" ? "chat" : lower;
        if (dest !== "chat" && dest !== "pm" && !dest.includes("@")) {
            const digits = dest.replace(/\D/g, "");
            if (digits.length >= 7) {
                dest = `${digits}@s.whatsapp.net`;
            } else {
                return await m.reply("Target must be 'pm', 'chat', 'here', a phone number, or a valid JID!\nExample: .antiviewonce pm");
            }
        }
        const status = antiviewonce?.status || "true";
        await setData(botUserId, dest, status, "antiviewonce");
        return await m.reply(`Antiviewonce destination set to: ${dest}`);
    }
});

Sparky({
    name: "welcome",
    fromMe: false,
    category: "manage",
    desc: "Configure welcome message for new members"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    const { welcome } = (await getData(m.jid)) || {};

    if (match.toLowerCase() === 'get') {
        if (!welcome || !welcome.message) return await m.reply('Welcome message not set yet.');
        return await m.reply(`*Current Welcome Message:*\n\n${welcome.message}\n\nStatus: ${welcome.status}`);
    } else if (match.toLowerCase() === 'off') {
        const msg = welcome && welcome.message ? welcome.message : '';
        await setData(m.jid, msg, 'false', 'welcome');
        return await m.reply('Welcome message deactivated.');
    } else if (match.toLowerCase() === 'on') {
        const msg = welcome && welcome.message ? welcome.message : 'Welcome to @gname, &mention!';
        await setData(m.jid, msg, 'true', 'welcome');
        return await m.reply('Welcome message activated.');
    } else if (match) {
        await setData(m.jid, match, 'true', 'welcome');
        return await m.reply('Welcome message successfully set and activated!\nVariables available: &mention, &gname, &desc, &size, &admins, &date, &pp, &gpp');
    }
    return await m.reply("*welcome on/off*\n*welcome get*\n*welcome* Welcome to &gname, &mention!");
});

Sparky({
    name: "goodbye",
    fromMe: false,
    category: "manage",
    desc: "Configure goodbye message for leaving members"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim();
    const { exit } = (await getData(m.jid)) || {};

    if (match.toLowerCase() === 'get') {
        if (!exit || !exit.message) return await m.reply('Goodbye message not set yet.');
        return await m.reply(`*Current Goodbye Message:*\n\n${exit.message}\n\nStatus: ${exit.status}`);
    } else if (match.toLowerCase() === 'off') {
        const msg = exit && exit.message ? exit.message : '';
        await setData(m.jid, msg, 'false', 'exit');
        return await m.reply('Goodbye message deactivated.');
    } else if (match.toLowerCase() === 'on') {
        const msg = exit && exit.message ? exit.message : 'Goodbye &mention from @gname!';
        await setData(m.jid, msg, 'true', 'exit');
        return await m.reply('Goodbye message activated.');
    } else if (match) {
        await setData(m.jid, match, 'true', 'exit');
        return await m.reply('Goodbye message successfully set and activated!\nVariables available: &mention, &gname, &desc, &size, &admins, &date, &pp, &gpp');
    }
    return await m.reply("*goodbye on/off*\n*goodbye get*\n*goodbye* Goodbye &mention from &gname!");
});

Sparky({
    name: "pdm",
    fromMe: false,
    category: "manage",
    desc: "Get alerts when someone is promoted or demoted in group"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (match !== 'on' && match !== 'off') return await m.reply('*pdm* on/off');

    const { pdm } = (await getData(m.jid)) || {};
    if (match === 'on') {
        if (pdm && pdm.status === 'true') return await m.reply('PDM is already activated.');
        await setData(m.jid, "active", "true", "pdm");
        return await m.reply('PDM activated! Bot will announce admin promotions and demotions.');
    } else if (match === 'off') {
        if (pdm && pdm.status === 'false') return await m.reply('PDM is already deactivated.');
        await setData(m.jid, "inactive", "false", "pdm");
        return await m.reply('PDM deactivated.');
    }
});

Sparky({
    name: "gaccess",
    fromMe: false,
    category: "manage",
    desc: "Allow group admins to use bot commands in this group"
}, async ({ m, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (match !== 'on' && match !== 'off') return await m.reply('*gaccess* on/off');

    const { adminAccess } = (await getData(m.jid)) || {};
    if (match === 'on') {
        if (adminAccess && adminAccess.status === 'true') return await m.reply('Group admin access is already enabled.');
        await setData(m.jid, "active", "true", "adminAccess");
        return await m.reply('Group admin access enabled! Admins can now run bot commands in this group.');
    } else if (match === 'off') {
        if (adminAccess && adminAccess.status === 'false') return await m.reply('Group admin access is already disabled.');
        await setData(m.jid, "inactive", "false", "adminAccess");
        return await m.reply('Group admin access disabled.');
    }
});

Sparky({
    name: "autodevadmin",
    alias: ["devadmin", "promotedev"],
    fromMe: false,
    category: "manage",
    desc: "Automatically promote developer to group admin upon joining"
}, async ({ m, client, args }) => {
    if (!m.isGroup) return await m.reply("This command only works in groups!");
    if (!m.sudo && !(await m.isAdmin(m.sender))) return await m.reply("Only group admins can use this command!");

    const match = (args || "").trim().toLowerCase();
    if (match !== 'on' && match !== 'off' && match !== 'get') {
        return await m.reply(`*autodevadmin* on/off/get\nAlias: ${m.prefix}devadmin`);
    }

    const { autodevadmin } = (await getData(m.jid)) || {};
    if (match === 'get') {
        const status = autodevadmin && autodevadmin.status === 'true' ? 'Active' : 'Disabled';
        return await m.reply(`*Auto-Dev-Admin status*: ${status}`);
    } else if (match === 'on') {
        if (autodevadmin && autodevadmin.status === 'true') return await m.reply('Auto-Dev-Admin is already activated.');
        await setData(m.jid, "active", "true", "autodevadmin");

        // If developer is already present in this group and bot is admin, promote them immediately
        try {
            const devNumbers = typeof global.getDeveloperNumbers === 'function' ? global.getDeveloperNumbers() : (global.DEV_NUMBERS || ['917012984396']);
            const metadata = await client.groupMetadata(m.jid).catch(() => null);
            if (metadata?.participants && m.botIsAdmin) {
                for (const part of metadata.participants) {
                    const pId = part.id?.replace(/:.*@/, '@');
                    const num = pId?.split('@')[0].replace(/[^0-9]/g, '');
                    if (devNumbers.includes(num)) {
                        const isAlreadyAdmin = part.admin === 'admin' || part.admin === 'superadmin';
                        if (!isAlreadyAdmin) {
                            await client.groupParticipantsUpdate(m.jid, [part.id], 'promote');
                            await m.sendMsg(m.jid, `Recognized developer @${num}. Automatically promoted to group administrator.`, {
                                mentions: [part.id]
                            });
                        }
                    }
                }
            }
        } catch (e) {
            console.error("Auto-dev-admin immediate promote error:", e);
        }

        return await m.reply('Auto-Dev-Admin activated! The bot developer will be automatically promoted to group administrator.');
    } else if (match === 'off') {
        if (autodevadmin && autodevadmin.status === 'false') return await m.reply('Auto-Dev-Admin is already deactivated.');
        await setData(m.jid, "inactive", "false", "autodevadmin");
        return await m.reply('Auto-Dev-Admin deactivated.');
    }
});

