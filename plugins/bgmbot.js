const mongoose = require("mongoose");
const { Sparky, setData } = require("../lib");
const config = require("../config.js");
const {
  parseGistUrl,
  fetchGistBgm,
  syncBgmFromGist,
  getActiveBgm,
  setCustomGist,
  resetToDefault,
  getBgmStatus,
} = require("./pluginsCore/bgm");

Sparky(
  {
    name: "bgmbot",
    alias: ["bgm"],
    fromMe: true,
    category: "misc",
    desc: "Enable, disable, configure Gist, or check status of BGM bot",
  },
  async ({ m, args }) => {
    const fullText = (args || "").trim();
    const parts = fullText.split(/\s+/).filter(Boolean);
    const subcmd = parts[0]?.toLowerCase() || "";

    if (subcmd === "on") {
      config.BGMBOT = true;
      if (mongoose.connection.readyState === 1) {
        await setData("bot", "true", "true", "BGMBOT");
      }
      return await m.reply("BGM Bot activated.");
    }

    if (subcmd === "off") {
      config.BGMBOT = false;
      if (mongoose.connection.readyState === 1) {
        await setData("bot", "false", "false", "BGMBOT");
      }
      return await m.reply("BGM Bot deactivated.");
    }

    if (subcmd === "list") {
      const currentBgm = await getActiveBgm();
      const keys = Object.keys(currentBgm);
      if (keys.length === 0) return await m.reply("No BGM triggers found!");
      const { isUsingCustomGist } = getBgmStatus();
      const sourceLabel = isUsingCustomGist ? "GitHub Gist" : "Default Predefined";
      return await m.reply(`*BGM Triggers (${keys.length})* [${sourceLabel}]\n\n${keys.join(", ")}`);
    }

    if (subcmd === "bgms") {
      const gistInput = parts.slice(1).join(" ").trim();
      const status = getBgmStatus();

      if (!gistInput) {
        const currentBgm = await getActiveBgm();
        const count = Object.keys(currentBgm).length;
        if (status.isUsingCustomGist) {
          const syncDate = status.lastFetched ? new Date(status.lastFetched).toLocaleString() : "Never";
          return await m.reply(
            `*BGM GIST CONFIGURATION*\n\n` +
              `• *Current Source:* GitHub Gist\n` +
              `• *Gist URL:* ${status.activeGistUrl}\n` +
              `• *Total BGMs:* ${count}\n` +
              `• *Last Synced:* ${syncDate}\n\n` +
              `*Available Options:*\n` +
              `• \`${m.prefix}bgm bgms <URL>\` - Update Gist URL\n` +
              `• \`${m.prefix}bgm bgms sync\` - Force sync with Gist\n` +
              `• \`${m.prefix}bgm bgms reset\` - Reset to default predefined list`
          );
        }
        return await m.reply(
          `_*BGM GIST CONFIGURATION*_\n\n` +
            `• _*Current Source:* Default Predefined (${count} BGMs)_\n\n` +
            `_*Usage:*_\n` +
            `• _\`${m.prefix}bgm bgms <GitHub Gist URL>\` - Import BGMs from GitHub Gist_\n\n` +
            `_*Example:*_\n` +
            `• _\`${m.prefix}bgm bgms https://gist.github.com/username/gist_id\`_\n\n` +
            `_*Expected Format in Gist (JSON):*_\n` +
            `\`\`\`json\n` +
            `{\n` +
            `  "trigger1": "https://example.com/audio1.mp4",\n` +
            `  "trigger2": "https://example.com/audio2.mp3"\n` +
            `}\n` +
            `\`\`\``
        );
      }

      const action = gistInput.toLowerCase();
      if (action === "reset" || action === "default") {
        await resetToDefault();
        const { defaultBgmCount } = getBgmStatus();
        return await m.reply(`BGM collection reset to default predefined list (${defaultBgmCount} BGMs).`);
      }

      if (action === "sync" || action === "refresh") {
        if (!status.isUsingCustomGist || !status.rawGistUrl) {
          return await m.reply(`No GitHub Gist is currently configured. Use \`${m.prefix}bgm bgms <URL>\` to set one.`);
        }
        try {
          await m.reply("Syncing latest BGMs from GitHub Gist...");
          const synced = await syncBgmFromGist(true);
          return await m.reply(`Successfully synchronized ${Object.keys(synced).length} BGMs from GitHub Gist!`);
        } catch (err) {
          return await m.reply(`Failed to sync from GitHub Gist:\n\n${err.message}`);
        }
      }

      const parsed = parseGistUrl(gistInput);
      if (!parsed) {
        return await m.reply(
          `Invalid GitHub Gist URL!\n\n` +
            `Please provide a valid GitHub Gist URL, such as:\n` +
            `• https://gist.github.com/<username>/<gist_id>\n` +
            `• https://gist.githubusercontent.com/<username>/<gist_id>/raw`
        );
      }

      try {
        await m.reply("Fetching and validating BGMs from GitHub Gist...");
        const fetchedData = await fetchGistBgm(parsed.rawUrl);
        const cleanUrl = gistInput.replace(/^[<"']+|[>"']+$/g, "").trim();
        await setCustomGist(cleanUrl, parsed.rawUrl, fetchedData);
        const count = Object.keys(fetchedData).length;
        return await m.reply(
          `Successfully imported ${count} BGMs from GitHub Gist!\n\n` +
            `• *Source:* GitHub Gist (${parsed.user})\n` +
            `• *Total BGMs:* ${count}\n` +
            `• *URL:* ${cleanUrl}\n\n` +
            `Changes to your Gist will be automatically synchronized.`
        );
      } catch (error) {
        return await m.reply(`Failed to import BGMs from GitHub Gist!\n\n• *Error:* ${error.message}`);
      }
    }

    const enabledText = config.BGMBOT ? "Enabled" : "Disabled";
    const currentBgm = await getActiveBgm();
    const { isUsingCustomGist } = getBgmStatus();
    const source = isUsingCustomGist ? "GitHub Gist" : "Default Predefined";

    return await m.reply(
      `*BGM BOT STATUS*\n\n` +
        `• *Status:* ${enabledText}\n` +
        `• *Source:* ${source}\n` +
        `• *Total BGMs:* ${Object.keys(currentBgm).length}\n\n` +
        `*Usage:*\n` +
        `• \`${m.prefix}bgm on\` - Activate BGM Bot\n` +
        `• \`${m.prefix}bgm off\` - Deactivate BGM Bot\n` +
        `• \`${m.prefix}bgm list\` - List all BGM triggers\n` +
        `• \`${m.prefix}bgm bgms <URL>\` - Import BGMs from GitHub Gist\n` +
        `• \`${m.prefix}bgm bgms\` - View Gist configuration\n` +
        `• \`${m.prefix}bgm bgms reset\` - Reset to default predefined BGMs`
    );
  }
);

Sparky(
  {
    on: "text",
    fromMe: false,
  },
  async ({ m, client }) => {
    if (!config.BGMBOT) return;
    if (m.key?.fromMe || m.isSelf) return;
    if (!m.body || typeof m.body !== "string") return;

    const currentBgm = await getActiveBgm();
    if (!currentBgm || Object.keys(currentBgm).length === 0) return;

    const words = m.body.toLowerCase().trim().split(/\s+/);
    const audios = [];
    for (const key in currentBgm) {
      const k = key.toLowerCase();
      if (words.includes(k) || (k.includes(" ") && m.body.toLowerCase().includes(k))) {
        audios.push(currentBgm[key]);
      }
    }

    if (audios.length === 0) return;
    const mp3 = audios[Math.floor(Math.random() * audios.length)];
    if (!mp3) return;

    try {
      return await client.sendMessage(
        m.jid,
        {
          audio: { url: mp3.trim() },
          mimetype: mp3.toLowerCase().includes(".mp3") ? "audio/mpeg" : "audio/mp4",
          ptt: true,
        },
        { quoted: m }
      );
    } catch (err) {
      console.error("BGM Bot send error:", err);
    }
  }
);
