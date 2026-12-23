const { Sparky, isPublic, config, api } = require("../lib");
const { isLiteMode, isOptionalPluginEnabled, isFfmpegEnabled } = require("../lib/profile");
const { fetchMediaOnce } = require("../lib/mediaGuard");
const { helpPrefix, getBuffer, getJson, isUrl } = require("./pluginsCore/utils");
const { getString } = require("./pluginsCore/language");
const { gis } = require("./pluginsCore/gis");
const downloaderConfig = require("../config.js");
const { savePinSession, getPinSession } = require("./pluginsCore/sessions");
const lang = getString("download");

const ENABLE_LOCAL_YT = !isLiteMode() || isOptionalPluginEnabled("youtube");
const ENABLE_TS = isFfmpegEnabled() || isOptionalPluginEnabled("ts");

if (ENABLE_LOCAL_YT) {
  const { ytHelpers, ytEngine } = require("../lib");
  const {
    ytmp4Sessions,
    getYouTubeQualities,
    downloadAndSendVideo,
  } = require("./pluginsCore/ytdlp");
  const {
    sendYoutubeAudio,
    sendYoutubeVideo,
    youtubeUrlFrom,
    videoIdOf,
    getVideoInfo,
    assertWithinLimits,
    qualityMenuText,
    qualityOptions,
    failureText,
    runInChatQueue,
    getReplySession,
    sendTextMessage,
    editTextMessage,
  } = ytHelpers;
  const {
    watchUrl,
    stripItalics,
    listedVideo,
    runSearch,
    sendVideoDetails,
  } = require("./search.js");

Sparky(
  {
    name: "song",
    fromMe: isPublic,
    desc: "Search YouTube and download audio",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const query = (args || "").trim();

    if (!query) {
      return sendTextMessage(
        m,
        `Please provide a search query!\nExample: ${helpPrefix()}song faded alan walker`,
        client,
      );
    }

    const url = youtubeUrlFrom(query);

    if (url)
      return sendYoutubeAudio(m, url, {
        client,
      });

    await runSearch(
      m,
      client,
      query,
      "_Reply with a number (1-10) to download audio_",
      "song",
      "Song search error:",
    );
  },
);

Sparky(
  {
    name: "ytv",
    fromMe: isPublic,
    desc: "Download YouTube video with quality selection",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const url = youtubeUrlFrom((args || "").trim() || m.quoted?.text);

    if (!url) {
      return sendTextMessage(
        m,
        `Please provide a valid YouTube link!\nExample: ${helpPrefix()}ytv https://youtube.com/watch?v=xxxxx`,
        client,
      );
    }

    let infoMsg;

    try {
      infoMsg = await sendTextMessage(m, "Fetching video info...", client);

      const info = await getVideoInfo(url);
      assertWithinLimits(info);

      const videoId = videoIdOf(url) || info.videoId || "";
      const menu = qualityMenuText(info, videoId);
      const options = qualityOptions(info);

      const sent = await editTextMessage(
        m,
        infoMsg,
        menu || "_No video formats available for this video._",
        client,
      );

      const msgId = sent?.key?.id || infoMsg?.key?.id;

      if (msgId && menu && options) {
        ytHelpers.setReplySession(m.jid, msgId, {
          type: "ytv",
          videoId,
          url,
          title: info.title,
          options,
        });
      }
    } catch (error) {
      console.error("YTV info error:", error);

      const text = failureText(error);
      const finalMsg =
        text === "_Download failed!_"
          ? "_Failed to fetch video info. Please check the link._"
          : text;

      if (infoMsg?.key) {
        await editTextMessage(m, infoMsg, finalMsg, client);
      } else {
        await sendTextMessage(m, finalMsg, client);
      }
    }
  },
);

Sparky(
  {
    name: "video",
    fromMe: isPublic,
    desc: "Download YouTube video (360p unless a quality is given)",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const input = (args || "").trim();
    const quality =
      input.match(/(?:^|\s)(\d{3,4}p)\s*$/i)?.[1]?.toLowerCase() || "360p";

    const url = youtubeUrlFrom(input || m.quoted?.text);

    if (!url) {
      return sendTextMessage(
        m,
        `Please provide a valid YouTube link!\nExample: ${helpPrefix()}video https://youtube.com/watch?v=xxxxx 720p`,
        client,
      );
    }

    await sendYoutubeVideo(m, url, quality, {
      client,
    });
  },
);

Sparky(
  {
    name: "yta",
    alias: ["ytmp3"],
    fromMe: isPublic,
    desc: "Download YouTube audio as document",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const input = (args || m.quoted?.text || "").trim();

    if (!input) {
      return sendTextMessage(
        m,
        `Please provide a song name or link!\nExample: ${helpPrefix()}yta faded alan walker`,
        client,
      );
    }

    const url = youtubeUrlFrom(input);

    if (url) {
      return sendYoutubeAudio(m, url, {
        asDocument: true,
        best: true,
        client,
      });
    }

    let searchMsg;
    try {
      searchMsg = await sendTextMessage(m, "Searching...", client);
      const results = await ytHelpers.searchYoutube(input, 1);
      if (!results?.length) {
        return editTextMessage(m, searchMsg, "_No results found!_", client);
      }

      await sendYoutubeAudio(m, results[0].url, {
        asDocument: true,
        best: true,
        status: searchMsg,
        client,
      });
    } catch (error) {
      console.error("yta error:", error);

      if (searchMsg?.key) {
        await editTextMessage(m, searchMsg, "_Download failed!_", client);
      } else {
        await sendTextMessage(m, "Download failed. Please try again.", client);
      }
    }
  },
);

Sparky(
  {
    name: "play",
    fromMe: isPublic,
    desc: "Play audio from YouTube search or link",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const input = (args || m.quoted?.text || "").trim();

    if (!input) {
      return sendTextMessage(
        m,
        `Please provide a song name or link!\nExample: ${helpPrefix()}play faded alan walker`,
        client,
      );
    }

    const url = youtubeUrlFrom(input);

    if (url)
      return sendYoutubeAudio(m, url, {
        client,
      });

    let searchMsg;
    try {
      searchMsg = await sendTextMessage(m, "Searching...", client);
      const results = await ytHelpers.searchYoutube(input, 1);
      if (!results?.length) {
        return editTextMessage(m, searchMsg, "_No results found!_", client);
      }
      const video = results[0];
      await editTextMessage(
        m,
        searchMsg,
        `_Downloading *${video.title}*..._`,
        client,
      );
      await sendYoutubeAudio(m, video.url, {
        status: searchMsg,
        client,
      });
    } catch (error) {
      console.error("Play error:", error);
      if (searchMsg?.key) {
        await editTextMessage(m, searchMsg, "_Download failed!_", client);
      } else {
        await sendTextMessage(m, "Download failed. Please try again.", client);
      }
    }
  },
);

Sparky(
  {
    on: "text",
  },
  async ({ m, client }) => {
    const currentMode = (config.WORK_TYPE || "public").toLowerCase().trim();
    if (currentMode === "private" && !m.sudo) return;
    const rawText = typeof m.body === "string" ? m.body.trim() : "";
    const numberMatch = rawText.match(/^\d+$/);
    if (!numberMatch || !m.quoted) return;
    const selectedNumber = parseInt(numberMatch[0], 10);
    const quotedId = m.quoted.stanzaId || m.quoted.key?.id;
    const session = getReplySession(m.jid, quotedId);
    const repliedText = typeof m.quoted.text === "string" ? m.quoted.text : "";
    const isBotQuoted = Boolean(
      session || m.quoted.isSelf || (!m.isGroup && !m.quoted.sender),
    );
    if (!isBotQuoted) return;
    if (
      session?.type === "song" ||
      (repliedText.includes("YouTube Search Results") &&
        repliedText.includes("to download audio"))
    ) {
      if (selectedNumber < 1 || selectedNumber > 10) {
        return sendTextMessage(
          m,
          "Please select a number between 1-10",
          client,
        );
      }
      try {
        const video =
          session?.items?.[selectedNumber - 1] ||
          (await listedVideo(repliedText, selectedNumber));
        if (!video) {
          return sendTextMessage(m, "Invalid selection!", client);
        }
        const status = await sendTextMessage(
          m,
          `Downloading *${video.title}*...`,
          client,
        );
        await runInChatQueue(m.jid, () =>
          sendYoutubeAudio(m, video.url, {
            status,
            client,
          }),
        );
      } catch (error) {
        console.error("Song selection error:", error);
        await sendTextMessage(m, "Failed to process your selection.", client);
      }
      return;
    }
    if (
      session?.type === "yts" ||
      (repliedText.includes("YouTube Search Results") &&
        repliedText.includes("see video details"))
    ) {
      if (selectedNumber < 1 || selectedNumber > 10) {
        return sendTextMessage(
          m,
          "Please select a number between 1-10",
          client,
        );
      }
      try {
        const video =
          session?.items?.[selectedNumber - 1] ||
          (await listedVideo(repliedText, selectedNumber));
        if (!video) {
          return sendTextMessage(m, "Invalid selection!", client);
        }
        await sendVideoDetails(m, client, video);
      } catch (error) {
        console.error("YTS video info error:", error);
        await sendTextMessage(m, "Failed to fetch video info.", client);
      }
      return;
    }
    if (
      session?.type === "details" ||
      (repliedText.includes("Reply with:") &&
        /\*\s*1\.\*?\s*Audio|1\.\s*Audio/i.test(repliedText))
    ) {
      if (selectedNumber !== 1 && selectedNumber !== 2) {
        return sendTextMessage(
          m,
          "Please select 1 for Audio or 2 for Video",
          client,
        );
      }
      const url =
        session?.url ||
        youtubeUrlFrom(repliedText.match(/\*URL:\*\s*(https?:\/\/\S+)/m)?.[1]);
      if (!url) return;
      if (selectedNumber === 1) {
        await runInChatQueue(m.jid, () =>
          sendYoutubeAudio(m, url, {
            client,
          }),
        );
      } else {
        await runInChatQueue(m.jid, () =>
          sendYoutubeVideo(m, url, "360p", {
            client,
          }),
        );
      }
      return;
    }
    if (
      session?.type === "ytv" ||
      (repliedText.includes("Select Video Quality") &&
        repliedText.includes("Reply with a number"))
    ) {
      if (session?.options?.length) {
        const selected = session.options[selectedNumber - 1];
        if (!selected) {
          return sendTextMessage(m, "Invalid quality selection!", client);
        }
        const targetUrl = session.url || watchUrl(session.videoId);
        if (selected.audio) {
          await runInChatQueue(m.jid, () =>
            sendYoutubeAudio(m, targetUrl, {
              asDocument: true,
              best: true,
              client,
            }),
          );
        } else {
          await runInChatQueue(m.jid, () =>
            sendYoutubeVideo(m, targetUrl, selected.quality, {
              client,
            }),
          );
        }
        return;
      }
      const lines = repliedText.split("\n").map(stripItalics);
      const videoId = lines
        .map((line) => line.match(/^\(([\w-]{11})\)$/)?.[1])
        .find(Boolean);
      if (!videoId) {
        return sendTextMessage(m, "Failed to retrieve video ID.", client);
      }
      const url = watchUrl(videoId);
      const qualityLines = lines.filter((line) => line.match(/^\*\d+\./));
      const selectedLine = qualityLines[selectedNumber - 1];
      if (!selectedLine) {
        return sendTextMessage(m, "Invalid quality selection!", client);
      }
      if (selectedLine.includes("Audio Only")) {
        await runInChatQueue(m.jid, () =>
          sendYoutubeAudio(m, url, {
            asDocument: true,
            best: true,
            client,
          }),
        );
      } else {
        const quality = selectedLine.match(/(\d+p)/)?.[1];
        if (!quality) return;
        await runInChatQueue(m.jid, () =>
          sendYoutubeVideo(m, url, quality, {
            client,
          }),
        );
      }
    }
  },
);
} // end ENABLE_LOCAL_YT block (song, ytv, video, yta, play, YT reply hook)

Sparky(
  {
    name: "insta",
    fromMe: isPublic,
    desc: "Instagram media downloader - download images and videos from Instagram",
    category: "downloader",
  },
  async ({ m, args }) => {
    args = args || m.quoted?.text;
    if (!args) return await m.reply(lang.NEED_URL);
    try {
      await m.react("⬇️");
      const response = await api.instagram(args);
      const items = Array.isArray(response?.data) ? response.data : [];
      if (!items.length) {
        await m.react("❌");
        return await m.reply("No downloadable media found.");
      }
      for (const i of items) {
        await m.sendMsg(
          m.jid,
          i.url,
          {
            quoted: m,
          },
          i.type,
        );
      }
      await m.react("✅");
    } catch (e) {
      console.log(e);
      await m.react("❌");
    }
  },
);

Sparky(
  {
    name: "img",
    alias: ["gis"],
    fromMe: isPublic,
    desc: "Google Image search (max 10 results)",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    try {
      const rawInput = (args || m.quoted?.text || "").trim();
      if (!rawInput)
        return await m.reply("Need a search term!\nExample: .img cute cat, 5");

      const splitInput = rawInput.split(",");
      const searchTerm = splitInput[0].trim();
      if (!searchTerm) return await m.reply("Need a search term!");

      const parsedCount = parseInt(splitInput[1], 10);
      const count = Number.isFinite(parsedCount)
        ? Math.max(1, Math.min(10, parsedCount))
        : 5;

      await m.reply(`Searching for ${count} images...`);

      const candidateBatch = Math.max(count * 3, 12);
      let results = await gis(searchTerm, candidateBatch);

      if (!results || results.length < 1) {
        return await m.reply("No results found!");
      }

      let successCount = 0;
      let i = 0;
      let page = 1;
      const seenUrls = new Set(results);

      while (successCount < count && i < results.length) {
        try {
          const { buffer: buf } = await fetchMediaOnce(results[i], {
            timeout: 10000,
          });

          if (buf.length > 0) {
            await client.sendMessage(
              m.jid,
              {
                image: buf,
              },
              {
                quoted: m,
              },
            );
            successCount++;
          }
        } catch (err) {
          console.log(`Failed to send image ${i + 1}:`, err.message);
        }

        i++;

        if (i >= results.length && successCount < count && page <= 2) {
          const moreResults = await gis(searchTerm, candidateBatch, {
            page: page++,
          });

          for (const u of moreResults) {
            if (!seenUrls.has(u)) {
              seenUrls.add(u);
              results.push(u);
            }
          }
        }
      }

      if (successCount === 0) {
        return await m.reply("Failed to download any images.");
      }

      if (successCount < count) {
        await m.reply(
          `Only able to download ${successCount}/${count} images. Some URLs had access issues.`,
        );
      }
    } catch (e) {
      console.error("GIS image search error:", e);
      await m.reply("Failed to search images.");
    }
  },
);

Sparky(
  {
    name: "pinterest",
    alias: ["pin", "pindl"],
    fromMe: isPublic,
    category: "downloader",
    desc: "Search or download images and content from Pinterest",
  },
  async ({ m, client, args }) => {
    try {
      const match = (args || m.quoted?.text || "").trim();
      if (!match) {
        return await m.reply(
          "Please provide a search query or Pinterest URL!\nExamples:\n" +
            `${m.prefix}pinterest aesthetic sky\n` +
            `${m.prefix}pinterest aesthetic sky, 10\n` +
            `${m.prefix}pinterest https://pin.it/4QZxRTIGW`,
        );
      }

      if (await isUrl(match)) {
        if (
          !/^https?:\/\/(?:(?:www\.)?pinterest\.(?:com|co\.uk|ca|fr|de|es|it|jp|co\.kr|com\.au|at|ch|cl|com\.mx|co|nz|ph|se|ru|ie|pt|com\.br|hu|be|in)\/pin\/[\w.-]+|pin\.it\/[\w.-]+)/i.test(
            match,
          )
        ) {
          return await m.reply(
            `The provided url isn't a valid Pinterest url.\nExample: ${m.prefix}pinterest https://pinterest.com/pin/xxxxx`,
          );
        }

        await m.react("⬇️");

        const response = await getJson(
          "https://api.kawshik.qzz.io/v1/pinterest/download?url=" +
            encodeURIComponent(match),
        );
        if (
          !response?.status ||
          !Array.isArray(response.result) ||
          !response.result.length
        ) {
          await m.react("❌");
          return await m.reply(
            response?.result?.message || "Failed to download from pinterest.",
          );
        }

        await m.react("📤");
        await m.sendFromUrl(response.result[0].url, {
          caption: response.result[0].title
            ? response.result[0].title
            : `${response.result[0].type === "video" ? "Pinterest Video" : "Pinterest Image"}`,
          quoted: m,
        });
        return await m.react("✅");
      }

      await m.react("🔍");

      const [rawQuery, rawLimit] = match.split(",");
      const query = (rawQuery || "").trim();
      if (!query) {
        await m.react("❌");
        return await m.reply(
          "Please provide a search query or Pinterest URL!\nExamples:\n" +
            `${m.prefix}pinterest aesthetic sky\n` +
            `${m.prefix}pinterest aesthetic sky, 10\n` +
            `${m.prefix}pinterest https://pin.it/4QZxRTIGW`,
        );
      }

      const parsedLimit = rawLimit ? parseInt(rawLimit.trim(), 10) : NaN;
      const limitParam =
        Number.isFinite(parsedLimit) && parsedLimit > 0
          ? `&limit=${parsedLimit}`
          : "";

      const response = await getJson(
        "https://api.kawshik.qzz.io/v1/pinterest/search?q=" +
          encodeURIComponent(query) +
          limitParam,
      );
      if (
        !response?.status ||
        !Array.isArray(response.result) ||
        !response.result.length
      ) {
        await m.react("❌");
        return await m.reply(
          response?.result?.message || "No Pinterest results found.",
        );
      }

      let text = "_Pinterest Search_\n\n";
      response.result.forEach((item, i) => {
        const mediaUrl = item.video || item.url || item.image || "";
        const isVideo =
          item.type === "video" ||
          Boolean(item.video) ||
          /\.(mp4|mov|webm)(\?|$)/i.test(mediaUrl);
        const typeLabel = isVideo ? "Video" : "Image";
        const label = item.title?.trim() || `${typeLabel} ${i + 1}`;
        text += `_${i + 1}. ${label}_\n`;
      });
      text += "\n_Reply with number to download it._";

      const sent = await client.sendMessage(
        m.jid,
        { text: text.trim() },
        { quoted: m },
      );

      if (sent?.key?.id) {
        savePinSession(sent.key.id, m.sender, response.result);
      }

      return await m.react("📝");
    } catch (error) {
      await m.react("❌");
      console.error(error);
    }
  },
);

Sparky(
  {
    on: "text",
    fromMe: false,
  },
  async ({ m }) => {
    try {
      if (!m.quoted || !m.body || typeof m.body !== "string") return;

      const text = m.body.trim();
      if (!/^\d+$/.test(text)) return;

      const quotedId = m.quoted.key?.id || m.quoted.stanzaId;
      if (!quotedId) return;

      const session = getPinSession(quotedId);
      if (!session || !Array.isArray(session.data)) return;

      const senderNum = (m.sender || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/[^0-9]/g, "");
      const sessionNum = (session.user || "")
        .split("@")[0]
        .split(":")[0]
        .replace(/[^0-9]/g, "");
      if (senderNum !== sessionNum && !m.sudo) return;

      const index = parseInt(text, 10);
      if (index < 1 || index > session.data.length) return;

      const selected = session.data[index - 1];
      const mediaUrl = selected?.video || selected?.image || selected?.url;
      if (!mediaUrl) return;

      const isVideo =
        selected?.type === "video" ||
        Boolean(selected?.video) ||
        /\.(mp4|mov|webm)(\?|$)/i.test(mediaUrl);

      await m.react("📤");
      await m.sendFromUrl(mediaUrl, {
        caption:
          selected.title?.trim() ||
          (isVideo ? "Pinterest Video" : "Pinterest Image"),
        quoted: m,
      });
      return await m.react("✅");
    } catch (error) {
      await m.react("❌");
      console.error(error);
    }
  },
);

Sparky(
  {
    name: "fb",
    fromMe: isPublic,
    category: "downloader",
    desc: "Download files from Facebook by providing a valid URL",
  },
  async ({ m, client, args }) => {
    try {
      let match = args || m.quoted?.text;
      if (!match) return await m.reply(lang.NEED_URL);

      await m.react("⬇️");

      const data = await api.facebook(match);
      const videoUrl = data?.data?.high || data?.data?.low;
      if (!videoUrl) {
        await m.react("❌");
        return await m.reply("No downloadable Facebook video found.");
      }

      await m.sendFromUrl(videoUrl, {
        caption: data?.data?.title || "",
      });

      await m.react("✅");
    } catch (error) {
      await m.react("❌");
      return m.reply(error);
    }
  },
);

Sparky(
  {
    name: "terabox",
    fromMe: isPublic,
    category: "downloader",
    desc: "Download files from TeraBox by providing a valid URL",
  },
  async ({ m, client, args }) => {
    try {
      let match = args || m.quoted?.text;
      if (!match) return await m.reply(lang.NEED_URL);

      await m.react("⬇️");

      let result;
      try {
        result = await api.terabox(match);
      } catch {
        result = await api.request("/api/downloader/terabox", { url: match });
      }
      if (!result?.data?.url) {
        await m.react("❌");
        return await m.reply("No downloadable TeraBox file found.");
      }

      await m.sendFromUrl(result.data.url, {
        caption: result.data.title || "",
      });

      await m.react("✅");
    } catch (error) {
      await m.react("❌");
      if (error?.code === "MEDIA_TOO_LARGE") {
        return await m.reply(`${error.message}\nDirect link: ${error.url || "N/A"}`.replace(/\nDirect link: N\/A$/, ""));
      }
      console.error(error);
      return await m.reply("Failed to download TeraBox file.");
    }
  },
);

Sparky(
  {
    name: "gitclone",
    fromMe: isPublic,
    category: "downloader",
    desc: "Download GitHub repositories as ZIP files",
  },
  async ({ m, client, args }) => {
    try {
      let match = args || m.quoted?.text;
      if (!isUrl(match)) return await m.reply(lang.NEED_URL);

      await m.react("⬇️");

      let user = match.split("/")[3];
      let repo = match.split("/")[4];

      const msg = await m.reply(lang.DOWNLOADING);

      await client.sendMessage(
        m.jid,
        {
          document: {
            url: `https://api.github.com/repos/${user}/${repo}/zipball`,
          },
          fileName: repo,
          mimetype: "application/zip",
        },
        {
          quoted: m,
        },
      );

      await m.react("✅");
    } catch (error) {
      await m.react("❌");
      console.error(error);
    }
  },
);

if (ENABLE_LOCAL_YT) {
  const { ytHelpers, ytEngine } = require("../lib");
  const {
    ytmp4Sessions,
    getYouTubeQualities,
    downloadAndSendVideo,
  } = require("./pluginsCore/ytdlp");
Sparky(
  {
    name: "ytmp4",
    fromMe: isPublic,
    desc: "Download YouTube video with quality selection",
    category: "downloader",
  },
  async ({ m, client, args }) => {
    const fullText = (args || m.quoted?.text || "").trim();

    if (!fullText) {
      return await m.reply(
        "Enter a YouTube video link!\n\n*Example:*\n`.ytmp4 https://youtu.be/LW5oQl0CxdQ`",
      );
    }

    const parts = fullText.split(/\s+/);
    const videoUrl = parts[0];
    const manualQuality = parts[1];

    const isYt =
      /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i.test(
        videoUrl,
      );

    if (!isYt) {
      return await m.reply(
        "Invalid YouTube URL!\n\n*Example:*\n`.ytmp4 https://youtu.be/LW5oQl0CxdQ`",
      );
    }

    if (manualQuality && /^\d+p?$/i.test(manualQuality)) {
      const h = parseInt(manualQuality.replace(/p$/i, ""), 10);

      return await downloadAndSendVideo({
        m,
        client,
        videoUrl,
        quality: {
          label: `${h}p`,
          height: h,
        },
        title: "YouTube Video",
      });
    }

    await m.reply("Detecting available video qualities... Please wait.");

    const getInnertubeQualities = async () => {
      const ytInfo = await ytHelpers.getVideoInfo(videoUrl);

      const ytQualities = (ytInfo?.formats || [])
        .filter((f) => f.type === "video" && f.quality)
        .map((f) => ({
          label: f.quality,
          height: parseInt(String(f.quality).match(/(\d+)/)?.[1] || "0", 10),
        }))
        .filter((q) => q.height > 0);

      if (!ytQualities.length) {
        throw new Error("No video formats found");
      }

      return {
        title: ytInfo.title || "YouTube Video",
        duration: ytInfo.lengthSeconds || 0,
        thumbnail: ytInfo.thumbnail || null,
        qualities: ytQualities,
      };
    };

    const preferInnertube =
      (await ytEngine.isLoggedIn()) && !ytEngine.getCookieHeader();

    let videoInfo;
    let lastErr;

    if (preferInnertube) {
      try {
        videoInfo = await getInnertubeQualities();
      } catch (ytInfoErr) {
        lastErr = ytInfoErr;

        console.error(
          "Innertube quality detection failed, trying yt-dlp:",
          ytInfoErr.message,
        );

        try {
          videoInfo = await getYouTubeQualities(videoUrl);
        } catch (err) {
          lastErr = ytInfoErr;
          console.error("yt-dlp quality detection failed:", err.message);
        }
      }
    } else {
      try {
        videoInfo = await getYouTubeQualities(videoUrl);
      } catch (err) {
        lastErr = err;

        console.error(
          "Failed to detect qualities via yt-dlp, trying Innertube:",
          err.message,
        );

        try {
          videoInfo = await getInnertubeQualities();
        } catch (ytInfoErr) {
          lastErr = ytInfoErr;

          console.error(
            "Innertube quality detection failed:",
            ytInfoErr.message,
          );
        }
      }
    }

    if (!videoInfo) {
      return await m.reply(ytHelpers.failureText(lastErr));
    }

    const { title, duration, thumbnail, qualities } = videoInfo;

    let durationStr = "";

    if (duration) {
      const mins = Math.floor(duration / 60);
      const secs = duration % 60;
      durationStr = `${mins}:${secs < 10 ? "0" : ""}${secs}`;
    }

    let menuText = `_*YouTube Video Quality Selection*_\n\n`;
    menuText += `• _*Title:* ${title}_\n`;

    if (durationStr) {
      menuText += `• _*Duration:* ${durationStr}_\n`;
    }

    menuText += `\n_*Available Qualities:*_\n`;

    qualities.forEach((q, idx) => {
      menuText += `• _${idx + 1}. ${q.label}_\n`;
    });

    menuText += `\n_Reply with a number (1-${qualities.length}) to download._`;

    let sentMsg;

    try {
      if (thumbnail) {
        sentMsg = await client.sendMessage(
          m.jid,
          {
            image: {
              url: thumbnail,
            },
            caption: menuText,
          },
          {
            quoted: m,
          },
        );
      } else {
        sentMsg = await m.reply(menuText);
      }
    } catch (sendErr) {
      sentMsg = await m.reply(menuText);
    }

    const sessionData = {
      videoUrl,
      title,
      qualities,
      sender: m.sender,
      jid: m.jid,
      quotedId: sentMsg?.key?.id,
      createdAt: Date.now(),
    };

    if (sentMsg?.key?.id) {
      ytmp4Sessions.set(sentMsg.key.id, sessionData);
    }

    ytmp4Sessions.set(`${m.jid}_${m.sender}`, sessionData);

    setTimeout(
      () => {
        if (sentMsg?.key?.id) {
          ytmp4Sessions.delete(sentMsg.key.id);
        }

        const current = ytmp4Sessions.get(`${m.jid}_${m.sender}`);

        if (current && current.quotedId === sentMsg?.key?.id) {
          ytmp4Sessions.delete(`${m.jid}_${m.sender}`);
        }
      },
      5 * 60 * 1000,
    );
  },
);

Sparky(
  {
    on: "text",
    fromMe: false,
  },
  async ({ m, client }) => {
    if (!m.body || typeof m.body !== "string") return;
    const text = m.body.trim();
    if (!/^\d+$/.test(text)) return;
    const quotedId = m.quoted?.key?.id || m.quoted?.stanzaId || m.quoted?.id;
    if (quotedId && ytHelpers?.hasReplySession?.(m.jid, quotedId)) return;
    let session = null;
    if (quotedId && ytmp4Sessions.has(quotedId)) {
      session = ytmp4Sessions.get(quotedId);
    } else if (ytmp4Sessions.has(`${m.jid}_${m.sender}`)) {
      session = ytmp4Sessions.get(`${m.jid}_${m.sender}`);

      if (quotedId && session.quotedId && quotedId !== session.quotedId) {
        return;
      }
    }
    if (!session) return;
    const senderNum = (m.sender || "")
      .split("@")[0]
      .split(":")[0]
      .replace(/[^0-9]/g, "");
    const sessionNum = (session.sender || "")
      .split("@")[0]
      .split(":")[0]
      .replace(/[^0-9]/g, "");
    if (senderNum !== sessionNum && !m.sudo) return;
    const choice = parseInt(text, 10);
    if (choice < 1 || choice > session.qualities.length) {
      return await m.reply(
        `Invalid selection! Please choose a number between 1 and ${session.qualities.length}.`,
      );
    }
    const selectedQuality = session.qualities[choice - 1];
    if (session.quotedId) {
      ytmp4Sessions.delete(session.quotedId);
    }
    ytmp4Sessions.delete(`${session.jid}_${session.sender}`);
    await downloadAndSendVideo({
      m,
      client,
      videoUrl: session.videoUrl,
      quality: selectedQuality,
      title: session.title,
    });
  },
);
} // end ENABLE_LOCAL_YT block (ytmp4)

if (ENABLE_TS) {
Sparky(
  {
    name: "ts",
    fromMe: isPublic,
    category: "downloader",
    alias: ["tg"],
    desc: "Download Sticker From Telegram",
  },
  async ({ m, args }) => {
    const match = (args || m.quoted?.text || "").trim();

    if (!match) {
      return await m.reply(
        `Please provide a Telegram sticker pack URL.\nExample: ${m.prefix}ts https://t.me/addstickers/Animals`,
      );
    }

    let stickerUrl = match;
    if (/^(?:t\.me|telegram\.me)\/addstickers\/[\w.-]+/i.test(match)) {
      stickerUrl = `https://${match}`;
    } else if (/^[\w.-]+$/.test(match)) {
      stickerUrl = `https://t.me/addstickers/${match}`;
    } else if (
      !/^https?:\/\/(?:t\.me|telegram\.me)\/addstickers\/[\w.-]+/i.test(match)
    ) {
      return await m.reply(
        `Please provide a valid Telegram sticker URL.\nExample: ${m.prefix}ts https://t.me/addstickers/Animals`,
      );
    }

    try {
      await m.react("⏳");

      const response = await getJson(
        "https://api.kawshik.qzz.io/v1/telegram/sticker?url=" +
          encodeURIComponent(stickerUrl),
      );

      if (
        !response?.status ||
        !Array.isArray(response.result) ||
        response.result.length === 0
      ) {
        await m.react("❌");
        return await m.reply(
          response?.result?.message ||
            response?.message ||
            "Failed to fetch Telegram sticker pack.",
        );
      }

      const pack = response.result[0];
      const stickers = Array.isArray(pack?.stickers) ? pack.stickers : [];

      if (stickers.length === 0) {
        await m.react("❌");
        return await m.reply("No stickers found in this pack.");
      }

      const skippedNote = pack.skipped > 0 ? `\nSkipped: ${pack.skipped}` : "";
      const packTitle = pack.title || pack.name || "Telegram Stickers";
      await m.reply(
        `*${packTitle}*\n` +
          `Stickers: ${stickers.length}${skippedNote}\n` +
          `Packing stickers...`,
      );

      const stickerParts = (
        downloaderConfig.STICKER_PACKNAME ||
        downloaderConfig.STICKER_DATA ||
        "X BOT MD;ASWIN SPARKY"
      ).split(";");

      const packname = (stickerParts[0] || "X BOT MD").trim();
      const author = (stickerParts[1] || "ASWIN SPARKY").trim();

      const validStickers = stickers.filter((s) => Boolean(s?.url));
      const chunkSize = 30;
      const totalChunks = Math.ceil(validStickers.length / chunkSize);
      let sentPacks = 0;

      for (let c = 0; c < totalChunks; c++) {
        const chunk = validStickers.slice(c * chunkSize, (c + 1) * chunkSize);
        const chunkTitle =
          totalChunks > 1
            ? `${packTitle} (${c + 1}/${totalChunks})`
            : packTitle || packname;

        await m.sendStickerPack({
          name: chunkTitle,
          publisher: author,
          description: pack.link || "",
          stickers: chunk,
          quoted: m,
        });
        sentPacks++;
      }

      await m.react("✅");
      return await m.reply(
        `Sent ${sentPacks} sticker pack${sentPacks > 1 ? "s" : ""} (${validStickers.length} stickers).`,
      );
    } catch (err) {
      console.error("TS command error:", err);
      await m.react("❌");
      return await m.reply("Failed to download Telegram sticker pack.");
    }
  },
);
} // end ENABLE_TS block (ts)
