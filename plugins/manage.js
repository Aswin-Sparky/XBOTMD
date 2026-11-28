const { Sparky, commands, isCommandDisabled, setCommandDisabled, getDisabledCommands, setData } = require('../lib');

Sparky(
    {
        name: "toggle",
        fromMe: true,
        category: "manage",
        desc: "To toggle commands on/off (enable/disable)",
    },
    async ({ m, args }) => {
        const match = (args || "").trim().toLowerCase();
        if (!match) {
            return await m.reply(`_Example: ${m.prefix}toggle img_\n\n_(This will disable .img command)_`);
        }

        const validCmd = commands.find(
            (c) =>
                (c.cmdName && c.cmdName.toLowerCase() === match) ||
                (Array.isArray(c.alias) && c.alias.map((a) => a.toLowerCase()).includes(match))
        );
        const targetName = validCmd ? (validCmd.cmdName || match).toLowerCase() : match;

        if (!validCmd && match !== "toggle") {
            return await m.reply(`_${m.prefix}${match} is not a valid command!_`);
        }

        if (targetName === "toggle") {
            return await m.reply("_You cannot disable the toggle command itself!_");
        }

        if (!isCommandDisabled(targetName)) {
            setCommandDisabled(targetName, true);
            const allDisabled = getDisabledCommands().join(",");
            await setData("bot", allDisabled, "true", "DISABLED_COMMANDS");
            return await m.reply(
                `_Successfully turned off \`${m.prefix}${targetName}\` command_\n_Use ${m.prefix}toggle ${targetName} to enable this command back_`
            );
        } else {
            setCommandDisabled(targetName, false);
            const allDisabled = getDisabledCommands().join(",");
            await setData("bot", allDisabled, "true", "DISABLED_COMMANDS");
            return await m.reply(`_Successfully turned on \`${m.prefix}${targetName}\` command_`);
        }
    }
);

