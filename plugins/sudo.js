const { Sparky } = require("../lib/");
const util = require("util");

Sparky(
    {
        on: "text",
        fromMe: true,
    },
    async ({ client, m, args }) => {
        try {
            args = args || "";
            if (typeof args !== "string") args = String(args);
            if (args.startsWith(">")) {
                try {
                    const code = args.slice(1).trim();
                    let evaled = await eval(`(async () => { ${code} })()`);
                    if (typeof evaled !== "string") evaled = util.inspect(evaled);
                    await m.reply(`\`\`\`${evaled}\`\`\``);
                } catch (err) {
                    await m.reply(`${util.format(err)}`);
                }
            }
        } catch (e) {
            console.error("Eval plugin error:", e);
        }
    }
);


Sparky(
    {
        name: "join",
        fromMe: true,
        desc: "Join WhatsApp group using invite link",
        category: "sudo",
    },
    async ({ client, m, args }) => {
        try {
            args = args || m.quoted?.text;
            if (!args) return m.reply("Need invitation code or link!");

            const code = args.trim().replace(/^https?:\/\/chat\.whatsapp\.com\//i, "").split(/[?\s]/)[0];
            const response = await client.groupAcceptInvite(code);

            await m.reply(`Joined successfully!`);
        } catch (e) {
            console.error(e);
            await m.reply(`Failed: ${e.message}`);
        }
    }
);


Sparky(
    {
        name: "mee",
        fromMe: true,
        category: "sudo",
        desc: "Tag yourself"
    },
    async ({ m }) => {
        await m.sendMsg(m.jid, `@${m.sender.split("@")[0]}`, { mentions: [m.sender] });
    }
);

Sparky(
    {
        name: "setname",
        fromMe: true,
        desc: "Update WhatsApp profile name",
        category: "sudo",
    },
    async ({ client, m, args }) => {
        try {
            args = args || m.quoted?.text;
            if (!args) return await m.reply('Need Name!\n*Example: setname S P A R K Y.*');
            await client.updateProfileName(args);
            await m.reply('Profile name updated');
        } catch (e) {
            console.error(e);
        }
    }
);

Sparky(
    {
        name: "setbio",
        fromMe: true,
        desc: "Update WhatsApp profile status",
        category: "sudo",
    },
    async ({ client, m, args }) => {
        try {
            args = args || m.quoted?.text;
            if (!args) return await m.reply('Need Status!\n*Example: setbio Hey there! I am using WhatsApp.*');
            await client.updateProfileStatus(args);
            await m.reply('Profile status updated');
        } catch (e) {
            console.error(e);
        }
    }
);

Sparky(
    {
        name: "unblock",
        fromMe: true,
        desc: "Unblock user",
        category: "sudo",
    },
    async ({ client, m }) => {
        try {
            let jid = m.quoted?.sender || m.jid;
            await client.updateBlockStatus(jid, "unblock");
            return await m.reply("unblocked");
        } catch (e) {
            console.error(e);
        }
    }
);

Sparky(
    {
        name: "block",
        fromMe: true,
        desc: "Block user",
        category: "sudo",
    },
    async ({ client, m }) => {
        try {
            let jid = m.quoted?.sender || m.jid;
            await client.updateBlockStatus(jid, "block");
            return await m.reply("blocked");
        } catch (e) {
            console.error(e);
        }
    }
);

Sparky(
    {
        name: "fullpp",
        fromMe: true,
        category: "sudo",
        desc: "Set full profile picture"
    },
    async ({ m, client }) => {
        try {
            if (!m.quoted || (!m.quoted.message?.imageMessage))
                return await m.reply("Reply to an Image");
            let media = await m.quoted.download();
            const { updatefullpp } = require("./pluginsCore/misc");
            await updatefullpp(m.user, media, client);
            return await m.reply("Profile Picture Updated");
        } catch (e) {
            console.error(e);
        }
    }
);
