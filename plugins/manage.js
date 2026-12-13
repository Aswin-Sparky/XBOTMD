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
            return await m.reply(`Example: ${m.prefix}toggle img\n\n(This will disable .img command)`);
        }

        const validCmd = commands.find(
            (c) =>
                (c.cmdName && c.cmdName.toLowerCase() === match) ||
                (Array.isArray(c.alias) && c.alias.map((a) => a.toLowerCase()).includes(match))
        );
        const targetName = validCmd ? (validCmd.cmdName || match).toLowerCase() : match;

        if (!validCmd && match !== "toggle") {
            return await m.reply(`${m.prefix}${match} is not a valid command!`);
        }

        if (targetName === "toggle") {
            return await m.reply("You cannot disable the toggle command itself!");
        }

        if (!isCommandDisabled(targetName)) {
            setCommandDisabled(targetName, true);
            const allDisabled = getDisabledCommands().join(",");
            await setData("bot", allDisabled, "true", "DISABLED_COMMANDS");
            return await m.reply(
                `Successfully turned off \`${m.prefix}${targetName}\` command\nUse ${m.prefix}toggle ${targetName} to enable this command back`
            );
        } else {
            setCommandDisabled(targetName, false);
            const allDisabled = getDisabledCommands().join(",");
            await setData("bot", allDisabled, "true", "DISABLED_COMMANDS");
            return await m.reply(`Successfully turned on \`${m.prefix}${targetName}\` command`);
        }
    }
);

