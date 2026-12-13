const {
    Sparky
} = require("../lib");

// ==================== CHAT ACTIONS ====================

Sparky({
    name: "clear",
    fromMe: true,
    category: "whatsapp",
    desc: "Clears all messages in the current chat"
}, async ({ m, client }) => {
    try {
        await client.chatModify({
            delete: true,
            lastMessages: [{ key: m.key, messageTimestamp: m.messageTimestamp }]
        }, m.jid);
        return await m.reply("Chat Cleared..");
    } catch (e) {
        console.error("Clear error:", e);
        return await m.reply("Failed to clear chat: " + e.message);
    }
});

Sparky({
    name: "archive",
    fromMe: true,
    category: "whatsapp",
    desc: "Archive the current chat"
}, async ({ m, client }) => {
    try {
        const lastMsg = {
            message: m.message,
            key: m.key,
            messageTimestamp: m.messageTimestamp
        };
        await client.chatModify({
            archive: true,
            lastMessages: [lastMsg]
        }, m.jid);
        return await m.reply("Chat Archived..");
    } catch (e) {
        console.error("Archive error:", e);
        return await m.reply("Failed to archive chat: " + e.message);
    }
});

Sparky({
    name: "unarchive",
    fromMe: true,
    category: "whatsapp",
    desc: "Unarchive the current chat"
}, async ({ m, client }) => {
    try {
        const lastMsg = {
            message: m.message,
            key: m.key,
            messageTimestamp: m.messageTimestamp
        };
        await client.chatModify({
            archive: false,
            lastMessages: [lastMsg]
        }, m.jid);
        return await m.reply("Chat Unarchived..");
    } catch (e) {
        console.error("Unarchive error:", e);
        return await m.reply("Failed to unarchive chat: " + e.message);
    }
});

Sparky({
    name: "chatpin",
    fromMe: true,
    category: "whatsapp",
    alias: ["pinchat"],
    desc: "Pin current chat to top of chat list"
}, async ({ m, client }) => {
    try {
        await client.chatModify({
            pin: true
        }, m.jid);
        return await m.reply("Chat Pinned..");
    } catch (e) {
        console.error("Chatpin error:", e);
        return await m.reply("Failed to pin chat: " + e.message);
    }
});

Sparky({
    name: "unpin",
    fromMe: true,
    category: "whatsapp",
    alias: ["chatunpin", "unpinchat"],
    desc: "Unpin current chat from top of chat list"
}, async ({ m, client }) => {
    try {
        await client.chatModify({
            pin: false
        }, m.jid);
        return await m.reply("Chat Unpinned..");
    } catch (e) {
        console.error("Unpin error:", e);
        return await m.reply("Failed to unpin chat: " + e.message);
    }
});

Sparky({
    name: "msgpin",
    fromMe: true,
    category: "whatsapp",
    alias: ["pinmsg"],
    desc: "Pin or unpin a specific message in the chat (options: 24, 7, 30, or 0 to unpin)"
}, async ({ m, client, args }) => {
    try {
        if (!m.quoted) {
            return await m.reply(
                "Reply to a message to pin it!\n\n" +
                "*Duration options:*\n" +
                "• `.msgpin 24` (pin for 24 hours)\n" +
                "• `.msgpin 7` (pin for 7 days)\n" +
                "• `.msgpin 30` (pin for 30 days)\n" +
                "• `.msgpin 0` (unpin message)"
            );
        }

        const choice = (args || "24").trim();
        const durationMap = {
            "24": 86400,
            "1": 86400,
            "7": 604800,
            "30": 2592000
        };

        const isUnpin = choice === "0" || choice.toLowerCase() === "unpin";
        const time = durationMap[choice] || 86400;

        await client.sendMessage(m.jid, {
            pin: m.quoted.key,
            type: isUnpin ? 2 : 1,
            time: isUnpin ? 0 : time
        });

        if (isUnpin) {
            return await m.reply("Message unpinned successfully!");
        } else {
            const label = choice === "7" ? "7 days" : choice === "30" ? "30 days" : "24 hours";
            return await m.reply(`Message pinned for ${label}!`);
        }
    } catch (e) {
        console.error("Msgpin error:", e);
        return await m.reply("Failed to pin/unpin message: " + e.message);
    }
});

// ==================== MESSAGE SHARING ====================

Sparky({
    name: "forward",
    fromMe: true,
    category: "whatsapp",
    desc: "Forward quoted message to current chat or specified JID/number"
}, async ({ m, client, args }) => {
    try {
        if (!m.quoted) return await m.reply("Reply to a message to forward it!");

        let targetJid = m.jid;
        if (args && args.trim()) {
            const query = args.trim();
            if (query.includes("@")) {
                targetJid = query;
            } else {
                const clean = query.replace(/[^0-9]/g, "");
                if (clean) targetJid = clean + "@s.whatsapp.net";
            }
        }

        await m.forwardMessage(targetJid, m.quoted.message);
        return await m.reply(`Message forwarded ${targetJid === m.jid ? 'successfully' : 'to ' + targetJid}!`);
    } catch (e) {
        console.error("Forward error:", e);
        return await m.reply("Failed to forward message: " + e.message);
    }
});

Sparky({
    name: "caption",
    fromMe: true,
    category: "whatsapp",
    desc: "Change caption of quoted media and re-send it"
}, async ({ m, client, args }) => {
    try {
        if (!m.quoted || (!m.quoted.message?.imageMessage && !m.quoted.message?.videoMessage && !m.quoted.message?.documentMessage)) {
            return await m.reply("Reply to an image, video, or document to change its caption!");
        }
        if (!args || !args.trim()) {
            return await m.reply("Need a new caption! Example: .caption My new title");
        }
        await m.forwardMessage(m.jid, m.quoted.message, { caption: args.trim() });
    } catch (e) {
        console.error("Caption error:", e);
        return await m.reply("Failed to send media with new caption: " + e.message);
    }
});

// ==================== PROFILE MANAGEMENT ====================

Sparky({
    name: "setpp",
    fromMe: true,
    category: "whatsapp",
    alias: ["pp"],
    desc: "Set or remove your WhatsApp profile picture"
}, async ({ m, client, args }) => {
    try {
        const myJid = (client.user?.id || m.sender).split(':')[0] + '@s.whatsapp.net';
        if (args && args.trim().toLowerCase() === "remove") {
            await client.removeProfilePicture(myJid);
            return await m.reply("Profile Picture Removed!");
        }
        if (!m.quoted || (!m.quoted.message?.imageMessage)) {
            return await m.reply("Reply to an image to set your profile picture!\nOr type `.setpp remove` to remove it.");
        }
        const media = await m.quoted.download();
        await client.updateProfilePicture(myJid, media);
        return await m.reply("Profile Picture Updated Successfully!");
    } catch (e) {
        console.error("setpp error:", e);
        return await m.reply("Failed to update profile picture: " + e.message);
    }
});

Sparky({
    name: "setstatus",
    fromMe: true,
    category: "whatsapp",
    alias: ["statusbio"],
    desc: "Update your WhatsApp profile about/bio status"
}, async ({ m, client, args }) => {
    try {
        args = args || m.quoted?.text;
        if (!args || !args.trim()) {
            return await m.reply("Need status text!*\n*Example: .setstatus Hey there! I am using WhatsApp.");
        }
        await client.updateProfileStatus(args.trim());
        return await m.reply("Profile bio status updated!");
    } catch (e) {
        console.error("setstatus error:", e);
        return await m.reply("Failed to update profile status: " + e.message);
    }
});

// ==================== PRIVACY SETTINGS ====================

Sparky({
    name: "getprivacy",
    fromMe: true,
    category: "whatsapp",
    desc: "Fetches and displays current privacy settings"
}, async ({ m, client }) => {
    try {
        const { readreceipts, profile, status, online, last, groupadd, calladd } = await client.fetchPrivacySettings(true);
        const myName = client.user?.name || "X-BOT-MD";
        const msg = `_*Privacy Information:*_\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `• _*Name:* ${myName}_\n` +
            `• _*Online Status:* ${online || "N/A"}_\n` +
            `• _*Profile Picture:* ${profile || "N/A"}_\n` +
            `• _*Last Seen:* ${last || "N/A"}_\n` +
            `• _*Read Receipts:* ${readreceipts || "N/A"}_\n` +
            `• _*Status Privacy:* ${status || "N/A"}_\n` +
            `• _*Group Addition:* ${groupadd || "N/A"}_\n` +
            `• _*Call Addition:* ${calladd || "N/A"}_\n` +
            `━━━━━━━━━━━━━━━━━━━━━`;

        let imgUrl = "https://i.ibb.co/sFjZh7S/6883ac4d6a92.jpg";
        try {
            const pfp = await client.profilePictureUrl(m.jid, 'image');
            if (pfp) imgUrl = pfp;
        } catch (e) {}

        await client.sendMessage(m.jid, {
            image: { url: imgUrl },
            caption: msg
        }, { quoted: m });
    } catch (err) {
        console.error("getprivacy error:", err);
        return await m.reply("Failed to fetch privacy settings: " + err.message);
    }
});

Sparky({
    name: "mypp",
    fromMe: true,
    category: "whatsapp",
    alias: ["profile", "profileprivacy"],
    desc: "Changes profile picture privacy settings (*all*, *contacts*, *contact_blacklist*, *none*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* mypp all\nto change *profile picture* privacy settings`);
    const available_privacy = ['all', 'contacts', 'contact_blacklist', 'none'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateProfilePicturePrivacy(val);
    await m.reply(`Profile Picture Privacy Updated to *${val}*`);
});

Sparky({
    name: "mystatus",
    fromMe: true,
    category: "whatsapp",
    alias: ["status", "statusprivacy"],
    desc: "Changes status privacy settings (*all*, *contacts*, *contact_blacklist*, *none*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* mystatus all\nto change *status* privacy settings`);
    const available_privacy = ['all', 'contacts', 'contact_blacklist', 'none'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateStatusPrivacy(val);
    await m.reply(`Status Privacy Updated to *${val}*`);
});

Sparky({
    name: "online",
    fromMe: true,
    category: "whatsapp",
    desc: "Changes online privacy settings (*all*, *match_last_seen*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* online all\nto change *online* privacy settings`);
    const available_privacy = ['all', 'match_last_seen'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateOnlinePrivacy(val);
    await m.reply(`Online Privacy Updated to *${val}*`);
});

Sparky({
    name: "lastseen",
    fromMe: true,
    category: "whatsapp",
    desc: "Changes last seen privacy settings (*all*, *contacts*, *contact_blacklist*, *none*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* lastseen all\nto change last seen privacy settings`);
    const available_privacy = ['all', 'contacts', 'contact_blacklist', 'none'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateLastSeenPrivacy(val);
    await m.reply(`Last Seen Privacy Updated to *${val}*`);
});

Sparky({
    name: "readreceipt",
    fromMe: true,
    category: "whatsapp",
    desc: "Changes read receipts privacy settings (*all*, *none*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* readreceipt all\nto change *read receipts* privacy settings`);
    const available_privacy = ['all', 'none'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateReadReceiptsPrivacy(val);
    await m.reply(`Read Receipts Privacy Updated to *${val}*`);
});

Sparky({
    name: "groupadd",
    fromMe: true,
    category: "whatsapp",
    desc: "Changes group add privacy settings (*all*, *contacts*, *contact_blacklist*, *none*)"
}, async ({ m, args, client }) => {
    if (!args) return await m.reply(`*Example:-* groupadd all\nto change *group add* privacy settings`);
    const available_privacy = ['all', 'contacts', 'contact_blacklist', 'none'];
    const val = args.trim().toLowerCase();
    if (!available_privacy.includes(val)) return await m.reply(`Action must be one of: *${available_privacy.join('/')}*`);
    await client.updateGroupsAddPrivacy(val);
    await m.reply(`Group Add Privacy Updated to *${val}*`);
});
