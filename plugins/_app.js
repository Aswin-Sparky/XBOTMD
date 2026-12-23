const { Sparky, setData } = require('../lib');
const { getString } = require('./pluginsCore/language');
const appClient = require('./pluginsCore/app.js');
const app = new appClient();
const config = require("../config");
const { isDbConnected, savePersistedSetting, deletePersistedSetting } = require("../lib/database/dashboard");
const lang = getString('app');

function formatPrefix(prefix) {
    if (!prefix || prefix === "false") return "";
    return String(prefix).trim()[0] || "";
}

function formatCommits(commits = []) {
    if (!Array.isArray(commits) || commits.length === 0) return "";
    return commits
        .slice(0, 10)
        .map((e, i) => {
            const datePart = e.date ? `\n[${String(e.date).substring(0, 10)}]` : "";
            return "```" + `${i + 1}. ${e.message}${datePart}\n` + "```";
        })
        .join("");
}

Sparky({
    name: "update",
    fromMe: true,
    desc: "Check or apply bot updates",
    category: "app",
}, async ({ args, m }) => {
    const action = String(args || "").trim().toLowerCase();
    const prefix = formatPrefix(m.prefix || config.HANDLERS);

    if (action && action !== "now" && action !== "check") {
        return await m.reply(
            `*Update Command Usage*\n\n` +
            `• ${prefix}update — Check for available updates\n` +
            `• ${prefix}update now — Apply available updates`
        );
    }

    try {
        await m.reply("Checking GitHub for updates...");
        const check = await app.checkForUpdates();

        if (!check.ok) {
            return await m.reply(
                `*Update check failed (${app.platform})*\n\n${check.error || "Unknown error occurred while checking for updates."}`
            );
        }

        const currCommitLabel = check.currentCommit || "untracked";
        const latestCommitLabel = check.latestCommit || "unknown";

        if (check.upToDate) {
            const verInfo = check.currentCommit
                ? `v${check.currentVersion} (${check.currentCommit})`
                : `v${check.currentVersion}`;
            return await m.reply(
                "```Bot is already up-to-date!```" +
                `\n\n• _*Platform:* ${app.platform}_` +
                `\n• _*Branch:* ${check.branch || "main"}_` +
                `\n• _*Installed commit:* ${currCommitLabel}_` +
                `\n• _*Latest GitHub commit:* ${latestCommitLabel}_` +
                `\n• _*Current Version:* ${verInfo}_`
            );
        }

        const currInfo = `v${check.currentVersion} (${currCommitLabel})`;
        const latestInfo = `v${check.latestVersion} (${latestCommitLabel})`;

        let updateSummary =
            `*New updates available!*\n\n` +
            `• *Platform:* ${app.platform}\n` +
            `• *Branch:* ${check.branch || "main"}\n` +
            `• *Installed commit:* ${currInfo}\n` +
            `• *Latest GitHub commit:* ${latestInfo}\n\n` +
            formatCommits(check.commits);

        if (action !== "now") {
            return await m.reply(
                updateSummary + `\nUse '${prefix}update now' to update the bot.`
            );
        }

        await m.reply(`*New update detected! Updating on ${app.platform}... Please wait.*`);
        const result = await app.applyUpdate(check);
        await m.reply(result.message || "Update finished.");

        if (result.ok && result.restarting) {
            if (app.platform === "KOYEB" || app.platform === "RENDER") {
                let attempts = 0;
                const timer = setInterval(async () => {
                    attempts += 1;
                    try {
                        const status = await app.deploymentInfo();
                        if (status && ["STARTING", "BUILD_IN_PROGRESS", "DEPLOYING", "UPDATE_IN_PROGRESS"].includes(String(status).toUpperCase())) {
                            clearInterval(timer);
                            await m.reply(`*Cloud deployment status: ${status}*`).catch(() => { });
                            return;
                        }
                    } catch { }
                    if (attempts >= 4) {
                        clearInterval(timer);
                    }
                }, 5000);
                timer.unref?.();
            } else {
                await app.restartProcess();
            }
        }
    } catch (err) {
        console.error("[Update Command Error]:", err);
        return await m.reply(`*Update failed:* ${err?.message || "Unexpected error"}`);
    }
});

Sparky({
    name: "platform",
    fromMe: true,
    desc: "Show current deployment platform",
    category: "app",
}, async ({ m }) => {
    return await m.reply(`*Platform Information*\n\n• *Server:* ${app.platform}`);
});

Sparky({
    name: "restart",
    fromMe: true,
    desc: lang.RESTART_DESC,
    category: "app",
}, async ({ m }) => {
    await m.reply(lang.RESTARTING);
    await app.restartProcess();
});

Sparky({
    name: "setvar",
    fromMe: true,
    desc: lang.SETVAR_DESC,
    category: "app",
}, async ({ m, args }) => {
    if (!args || !args.includes("=")) return await m.reply(lang.SETVAR_ALERT.replace("{}", m.prefix));
    const idx = args.indexOf("=");
    const key = args.slice(0, idx).trim().toUpperCase();
    const value = args.slice(idx + 1).trim();
    if (!key) return await m.reply(lang.SETVAR_ALERT.replace("{}", m.prefix));
    process.env[key] = value;
    config[key] = ["true", "false"].includes(value.toLowerCase()) && typeof config[key] === "boolean"
        ? value.toLowerCase() === "true"
        : value;
    if (isDbConnected()) {
        try { await setData("bot", value, "true", key); } catch { }
        try { await savePersistedSetting(key, value); } catch { }
    }
    const setVariable = await app.setVar(key, value);
    return await m.reply((setVariable || isDbConnected()) ? lang.SETVAR_SUCCESS.replace("{}", key).replace("{}", value) : lang.SETVAR_FAILED);
});


Sparky({
    name: "delvar",
    fromMe: true,
    desc: lang.DELVAR_DESC,
    category: "app",
},
    async ({
        m,
        args
    }) => {
        if (!args) return await m.reply(lang.DELVAR_ALERT.replace("{}", m.prefix));
        const key = args.trim().toUpperCase();
        if (isDbConnected()) {
            try { await deletePersistedSetting(key); } catch { }
        }
        const delVariable = await app.deleteVar(key);
        return await m.reply(delVariable ? lang.DELVAR_SUCCESS.replace("{}", key) : lang.DELVAR_NOTFOUND.replace("{}", key));
    });


Sparky({
    name: "getvar",
    fromMe: true,
    desc: lang.GETVAR_DESC,
    category: "app",
},
    async ({
        m,
        args
    }) => {
        if (!args) return await m.reply(lang.GETVAR_ALERT.replace("{}", m.prefix));
        const getVariables = await app.getVars();
        const vars = getVariables.find(i => i.key === args.toUpperCase());
        return await m.reply(`${vars.key}: ${vars.value}`);
    });


Sparky({
    name: "getallvars",
    fromMe: true,
    desc: lang.GETALLVARS_DESC,
    category: "app",
},
    async ({
        m
    }) => {
        const getVariables = await app.getVars();
        const vars = getVariables.map((e, i) => `\`\`\`${i + 1}. ${e.key}: ${e.value}\`\`\``).join('\n');
        return await m.reply(vars);
    });


Sparky({
    name: "mode",
    fromMe: true,
    desc: "Change bot mode to public or private",
    category: "app",
},
    async ({ m, args }) => {
        const newMode = (args || "").toLowerCase().trim();
        if (newMode === "public" || newMode === "private") {
            config.WORK_TYPE = newMode;
            process.env.WORK_TYPE = newMode;
            if (isDbConnected()) {
                try {
                    await setData("bot", newMode, "true", "WORK_TYPE");
                } catch (e) {
                    console.error("Failed to save WORK_TYPE to database:", e.message);
                }
                try {
                    await savePersistedSetting("WORK_TYPE", newMode);
                } catch (e) {
                    console.error("Failed to save WORK_TYPE to dashboard settings:", e.message);
                }
            }
            try {
                await app.setVar("WORK_TYPE", newMode, m);
            } catch (e) {
                console.error("Failed to setVar WORK_TYPE:", e.message);
            }
            return await m.reply(`Mode successfully changed to: ${newMode}`);
        } else {
            return await m.reply(`*Mode manager*\nCurrent mode: ${config.WORK_TYPE || "public"}\nUse .mode public/private`);
        }
    });


const settingsMenu = [
    { title: "Auto read all messages", env_var: "READ_MESSAGES" },
    { title: "Auto status react", env_var: "STATUS_REACTION" },
    { title: "Auto read status updates", env_var: "AUTO_STATUS_VIEW" },
    { title: "Auto reject calls", env_var: "REJECT_CALL" },
    { title: "Always online", env_var: "ALWAYS_ONLINE" },
    { title: "Disable bot in PM", env_var: "DISABLE_PM" },
    { title: "Bot Work type", env_var: "WORK_TYPE" }
];

let settingsContext = null;

Sparky({
    name: "settings",
    fromMe: true,
    desc: "Settings Configuration",
    category: "downloader",
}, async ({ m }) => {
    const menu = settingsMenu.map((e, i) => `${i + 1}. ${e.title}`).join("\n");
    const sent = await m.reply(`*Settings Configuration Menu*\n\n${menu}\n\nReply with a number to continue.`);
    settingsContext = { step: "menu", sender: m.sender, quotedId: sent.key.id };
});

Sparky({
    on: "text",
    fromMe: true,
}, async ({ client, m }) => {
    if (!settingsContext || settingsContext.sender !== m.sender) return;

    if (settingsContext.step === "menu" && m.quoted?.key?.id === settingsContext.quotedId) {
        const selected = settingsMenu[parseInt(m.text) - 1];
        if (!selected) return;

        if (selected.env_var === "WORK_TYPE") {
            const currentMode = (config.WORK_TYPE || "public").toLowerCase().trim();
            const modeOptions = ["public", "private"].map((s, i) => `${i + 1}. ${s}`).join("\n");
            const sent = await m.reply(
                `*${selected.title}*\n\nCurrent mode: ${currentMode}\n\nReply with a number to update the mode.\n\n${modeOptions}`
            );
            settingsContext = { step: "mode", sender: m.sender, quotedId: sent.key.id, title: selected.title, env_var: selected.env_var };
            return;
        }

        const currentStatus = config[selected.env_var] ? "on" : "off";
        const statusOptions = ["on", "off"].map((s, i) => `${i + 1}. ${s}`).join("\n");

        const sent = await m.reply(
            `*${selected.title}*\n\nCurrent status: ${currentStatus}\n\nReply with a number to update the status.\n\n${statusOptions}`
        );

        settingsContext = { step: "status", sender: m.sender, quotedId: sent.key.id, title: selected.title, env_var: selected.env_var };
    }

    else if (settingsContext.step === "mode" && m.quoted?.key?.id === settingsContext.quotedId) {
        const mode = ["public", "private"][parseInt(m.text) - 1];
        if (!mode) return;

        config.WORK_TYPE = mode;
        process.env.WORK_TYPE = mode;
        if (isDbConnected()) {
            try { await setData("bot", mode, "true", "WORK_TYPE"); } catch (e) { }
            try { await savePersistedSetting("WORK_TYPE", mode); } catch (e) { }
        }
        try { await app.setVar("WORK_TYPE", mode, m); } catch (e) { }

        await m.reply(`${settingsContext.title} set to: ${mode}.`);
        settingsContext = null;
    }

    else if (settingsContext.step === "status" && m.quoted?.key?.id === settingsContext.quotedId) {
        const status = ["on", "off"][parseInt(m.text) - 1];
        if (!status) return;

        const boolStr = status === "on" ? "true" : "false";
        config[settingsContext.env_var] = status === "on";
        process.env[settingsContext.env_var] = boolStr;
        if (isDbConnected()) {
            try { await setData("bot", boolStr, boolStr, settingsContext.env_var); } catch { }
            try { await savePersistedSetting(settingsContext.env_var, boolStr); } catch { }
        }
        await app.setVar(settingsContext.env_var, boolStr);

        await m.reply(`${settingsContext.title} ${status === "on" ? "enabled." : "disabled."}`);

        settingsContext = null;
    }
});

Sparky({
    name: "setsudo",
    fromMe: true,
    desc: lang.SETSUDO,
    category: "app",
},
    async ({ m, args, client }) => {
        let newSudo =
            (m.quoted?.sender?.split("@")[0]) ||
            (m.mentions.length > 0 ? m.mentions[0].split("@")[0] : "") ||
            (args[0] ? args[0] : "");

        if (!newSudo) return await m.reply("Need reply/mention/number");

        newSudo = newSudo.replace(/[^0-9]/g, "");

        let oldSudo = config.SUDO?.split(",") || [];
        if (oldSudo.includes(newSudo)) {
            return await m.reply("User is already a sudo");
        }

        oldSudo.push(newSudo);
        let setSudo = oldSudo
            .map(x => (typeof x === "number" ? x.toString() : x.replace(/[^0-9]/g, "")))
            .join(",");

        await client.sendMessage(m.jid, {
            text: `_Added @${newSudo} as sudo_`,
            mentions: [`${newSudo}@s.whatsapp.net`],
        });

        await app.setVar("SUDO", setSudo, m);
    });

Sparky({
    name: "delsudo",
    fromMe: true,
    desc: "Remove a sudo user",
    category: "app",
},
    async ({ m, args, client }) => {
        let delSudo =
            (m.quoted?.sender?.split("@")[0]) ||
            ((m.mentions?.length ?? 0) > 0 ? m.mentions[0].split("@")[0] : "") ||
            (args[0] ? args[0] : "");

        if (!delSudo) return await m.reply("Need reply/mention/number");

        delSudo = delSudo.replace(/[^0-9]/g, "");

        let oldSudo = config.SUDO?.split(",") || [];
        if (!oldSudo.includes(delSudo)) {
            return await m.reply("User is not a sudo");
        }

        oldSudo = oldSudo.filter(num => num !== delSudo);
        let setSudo = oldSudo.join(",");

        await client.sendMessage(m.jid, {
            text: `_Removed @${delSudo} from sudo_`,
            mentions: [`${delSudo}@s.whatsapp.net`],
        });

        await app.setVar("SUDO", setSudo, m);
    });

Sparky({
    name: "getsudo",
    fromMe: true,
    desc: "Show all current sudo users",
    category: "app",
},
    async ({ m }) => {
        let sudoList = config.SUDO?.split(",").filter(x => x.trim() !== "") || [];

        if (sudoList.length === 0) {
            return await m.reply("No sudo users found");
        }

        let mentionList = sudoList.map(num => `${num}@s.whatsapp.net`);
        let textList = sudoList.map((num, i) => `• *${i + 1}.* ${num}`).join("\n");

        await m.reply(`*Current SUDO Users:*\n\n${textList}`, {
            mentions: mentionList
        });
    });