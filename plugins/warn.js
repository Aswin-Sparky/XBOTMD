const { Sparky, isPublic } = require('../lib');
const { getGroupTarget, addWarn, resetWarn, getWarnCount } = require('./pluginsCore/group');
const config = require('../config.js');

Sparky(
	{
		name: "warn",
		fromMe: isPublic,
		category: "group",
		desc: "Warn a user in the group (kicks after max warnings)",
	},
	async ({ client, m, args }) => {
		if (!m.isGroup) return await m.reply("This command only works in groups!");
		if (!m.sudo && !(await m.isAdmin(m.sender))) {
			return await m.reply("Only group admins can use this command!");
		}

		const rawArgs = (args || "").trim();
		const firstWord = rawArgs.split(/\s+/)[0]?.toLowerCase();

		// Handle subcommands: .warn reset / .warn get
		if (firstWord === "reset") {
			const targetInfo = await getGroupTarget(m, rawArgs.replace(/^reset\s*/i, ''), client);
			if (!targetInfo) return await m.reply("Reply to a user or mention them to reset warnings!\nExample: .warn reset @user");
			await resetWarn(m.jid, targetInfo.targetJid);
			const maxWarn = parseInt(config.WARN_COUNT || "3");
			return await m.sendMsg(
				m.jid,
				`Warnings reset for @${targetInfo.displayNum} (0/${maxWarn}).`,
				{ mentions: [targetInfo.targetJid, targetInfo.displayJid], quoted: m }
			);
		}

		if (firstWord === "get" || firstWord === "list") {
			const targetInfo = await getGroupTarget(m, rawArgs.replace(/^(get|list)\s*/i, ''), client) || {
				targetJid: m.quoted?.sender || m.sender,
				displayJid: m.quoted?.sender || m.sender,
				displayNum: (m.quoted?.sender || m.sender).split('@')[0].replace(/[^0-9]/g, '')
			};
			const maxWarn = parseInt(config.WARN_COUNT || "3");
			const count = await getWarnCount(m.jid, targetInfo.targetJid);
			const remaining = Math.max(0, maxWarn - count);
			return await m.sendMsg(
				m.jid,
				`*WARNING STATUS*\n\n• *User:* @${targetInfo.displayNum}\n• *Count:* ${count} / ${maxWarn}\n• *Remaining:* ${remaining}`,
				{ mentions: [targetInfo.targetJid, targetInfo.displayJid], quoted: m }
			);
		}

		const targetInfo = await getGroupTarget(m, args, client);
		if (!targetInfo) {
			return await m.reply("Reply to a user or mention them to warn!\nExample: .warn @user [reason]");
		}

		const botJid = client.user?.id ? client.user.id.replace(/:.*@/, '@').trim() : '';
		const sudoList = (config.SUDO || "").split(',').map(s => s.trim().replace(/[^0-9]/g, ''));

		if (targetInfo.targetJid === botJid || targetInfo.displayNum === botJid.split('@')[0]) {
			return await m.reply("Cannot warn the bot!");
		}

		if (sudoList.includes(targetInfo.displayNum)) {
			return await m.reply("Cannot warn the bot owner!");
		}

		if (targetInfo.isAdmin) {
			return await m.reply("Cannot warn a group administrator!");
		}

		// Delete the offending message if replied and bot is admin
		try {
			if (m.quoted?.key && m.botIsAdmin) {
				await client.sendMessage(m.jid, { delete: m.quoted.key });
			}
		} catch (e) {
			console.error("Failed to delete quoted message during warn:", e);
		}

		// Determine reason
		let reason = rawArgs.replace(/@[0-9]+/g, '').trim();
		if (!reason) {
			if (m.quoted) {
				const qMsg = m.quoted.message;
				if (qMsg?.audioMessage) reason = "Audio";
				else if (qMsg?.videoMessage) reason = "Video";
				else if (qMsg?.imageMessage) reason = "Image";
				else if (qMsg?.stickerMessage) reason = "Sticker";
				else if (m.quoted.text) {
					reason = m.quoted.text.length > 50 ? "Replied message" : m.quoted.text;
				} else {
					reason = "Replied message";
				}
			} else {
				reason = "Rule violation";
			}
		}

		const maxWarn = parseInt(config.WARN_COUNT || "3");
		const newCount = await addWarn(m.jid, targetInfo.targetJid);
		const remaining = Math.max(0, maxWarn - newCount);

		if (newCount < maxWarn) {
			const warnMsg =
				`*WARNING*\n\n` +
				`• *User:* @${targetInfo.displayNum}\n` +
				`• *Reason:* ${reason}\n` +
				`• *Count:* ${newCount} / ${maxWarn}\n` +
				`• *Remaining:* ${remaining}`;

			return await m.sendMsg(m.jid, warnMsg, {
				mentions: [targetInfo.targetJid, targetInfo.displayJid],
				quoted: m
			});
		} else {
			const overMsg =
				`*MAXIMUM WARNINGS EXCEEDED*\n\n` +
				`• *User:* @${targetInfo.displayNum}\n` +
				`• *Warn Limit:* ${maxWarn}/${maxWarn}\n` +
				`• *Action:* Removing user from the group...`;

			await m.sendMsg(m.jid, overMsg, {
				mentions: [targetInfo.targetJid, targetInfo.displayJid]
			});

			await resetWarn(m.jid, targetInfo.targetJid);

			if (m.botIsAdmin) {
				try {
					return await client.groupParticipantsUpdate(m.jid, [targetInfo.targetJid], 'remove');
				} catch (kickErr) {
					console.error("Failed to remove warned user:", kickErr);
					return await m.reply("Failed to remove user: Bot lacks permission.");
				}
			} else {
				return await m.reply("Cannot remove user: Bot is not an administrator.");
			}
		}
	}
);

Sparky(
	{
		name: "resetwarn",
		alias: ["rwarn", "warnreset"],
		fromMe: isPublic,
		category: "group",
		desc: "Resets the warning count of a user in the group",
	},
	async ({ client, m, args }) => {
		if (!m.isGroup) return await m.reply("This command only works in groups!");
		if (!m.sudo && !(await m.isAdmin(m.sender))) {
			return await m.reply("Only group admins can use this command!");
		}

		const targetInfo = await getGroupTarget(m, args, client);
		if (!targetInfo) {
			return await m.reply("Reply to a user or mention them to reset warnings!\nExample: .resetwarn @user");
		}

		await resetWarn(m.jid, targetInfo.targetJid);
		const maxWarn = parseInt(config.WARN_COUNT || "3");

		return await m.sendMsg(
			m.jid,
			`Warnings reset for @${targetInfo.displayNum} (0/${maxWarn}).`,
			{ mentions: [targetInfo.targetJid, targetInfo.displayJid], quoted: m }
		);
	}
);

Sparky(
	{
		name: "getwarn",
		alias: ["warns", "checkwarn"],
		fromMe: isPublic,
		category: "group",
		desc: "Check warning count of a user in the group",
	},
	async ({ client, m, args }) => {
		if (!m.isGroup) return await m.reply("This command only works in groups!");

		const targetInfo = await getGroupTarget(m, args, client) || {
			targetJid: m.quoted?.sender || m.sender,
			displayJid: m.quoted?.sender || m.sender,
			displayNum: (m.quoted?.sender || m.sender).split('@')[0].replace(/[^0-9]/g, '')
		};

		const maxWarn = parseInt(config.WARN_COUNT || "3");
		const count = await getWarnCount(m.jid, targetInfo.targetJid);
		const remaining = Math.max(0, maxWarn - count);

		return await m.sendMsg(
			m.jid,
			`*WARNING STATUS*\n\n• *User:* @${targetInfo.displayNum}\n• *Count:* ${count} / ${maxWarn}\n• *Remaining:* ${remaining}`,
			{ mentions: [targetInfo.targetJid, targetInfo.displayJid], quoted: m }
		);
	}
);

