const axios = require("axios");
const { Sparky, isPublic, ytHelpers } = require("../lib");
const { shouldLoadPlugin } = require("../lib/profile");
const { helpPrefix } = require("./pluginsCore/utils");

const {
  searchYoutube,
  getVideoInfo,
  youtubeUrlFrom,
  videoIdOf,
  setReplySession,
  sendTextMessage,
  editTextMessage,
  trackBotMessage,
} = ytHelpers;

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

function formatViews(views) {
  if (views >= 1000000) return (views / 1000000).toFixed(1) + "M";
  if (views >= 1000) return (views / 1000).toFixed(1) + "K";
  return views?.toString() || "N/A";
}

function stripItalics(line) {
  let s = String(line || "").trim();
  while (s.startsWith("_") && s.endsWith("_") && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function searchResultText(query, results, footer) {
  let text = "*YouTube Search Results*\n\n";
  text += `_Found ${results.length} results for:_ *${query}*\n\n`;

  results.forEach((video, index) => {
    const id = video.id || videoIdOf(video.url);
    text += `*${index + 1}.* ${video.title}${id ? ` (${id})` : ""}\n`;
    text += `   _Duration:_ ${video.duration || "N/A"} | _Views:_ ${formatViews(video.views)}\n`;
    text += `   _Channel:_ ${video.channel?.name || "N/A"}\n\n`;
  });

  return text + footer;
}

async function listedVideo(repliedText, n) {
  const lines = String(repliedText || "").split("\n").map(stripItalics);
  const at = lines.findIndex((line) => line.startsWith(`*${n}.*`));
  const id = at >= 0 ? lines[at]?.match(/\(([\w-]{11})\)\s*$/)?.[1] : null;

  if (id) {
    const title = lines[at].replace(/^\*\d+\.\*\s*/, "").replace(/\s*\([\w-]{11}\)\s*$/, "");
    const detail = lines[at + 1]?.match(/_Duration:_\s*`?([^`|]+)`?\s*\|\s*_Views:_\s*`?([^`]+)`?/);

    return {
      id,
      url: watchUrl(id),
      title,
      duration: detail?.[1]?.trim(),
      views: detail?.[2]?.trim(),
      channel: lines[at + 2]?.match(/_Channel:_\s*(.*)/)?.[1]?.trim(),
    };
  }

  const query = String(repliedText || "").match(/Found \d+ results for:.*?\*(.+?)\*/)?.[1];
  if (!query) return null;

  const video = (await searchYoutube(query, 10))[n - 1];
  if (!video) return null;

  return {
    id: video.id || videoIdOf(video.url),
    url: video.url,
    title: video.title,
    duration: video.duration,
    views: formatViews(video.views),
    channel: video.channel?.name,
    uploadedAt: video.uploadedAt,
    thumbnail: video.thumbnail,
  };
}

async function runSearch(m, client, query, footer, sessionType, errorLabel) {
  let searchMsg;

  try {
    searchMsg = await sendTextMessage(m, "Searching YouTube...", client);
    const results = await searchYoutube(query, 10);

    if (!results || !results.length) {
      return editTextMessage(m, searchMsg, "_No results found!_", client);
    }

    const sent = await editTextMessage(
      m,
      searchMsg,
      searchResultText(query, results, footer),
      client
    );

    const msgId = sent?.key?.id || searchMsg?.key?.id;

    if (msgId) {
      setReplySession(m.jid, msgId, {
        type: sessionType,
        items: results.map((video) => ({
          id: video.id || videoIdOf(video.url),
          url: video.url || watchUrl(video.id),
          title: video.title,
          duration: video.duration,
          views: formatViews(video.views),
          channel: video.channel?.name,
          uploadedAt: video.uploadedAt,
          thumbnail: video.thumbnail,
        })),
      });
    }
  } catch (error) {
    console.error(errorLabel, error);
    await sendTextMessage(m, "Search failed. Please try again later.", client);
  }
}

const clockOf = (secs) => {
  if (!secs) return undefined;

  const h = Math.floor(secs / 3600);
  const min = Math.floor((secs % 3600) / 60);
  const sec = String(Math.floor(secs % 60)).padStart(2, "0");

  return h ? `${h}:${String(min).padStart(2, "0")}:${sec}` : `${min}:${sec}`;
};

async function sendVideoDetails(m, client, video) {
  let caption = `_*${video.title}*_\n\n`;
  caption += `*Channel:* ${video.channel || "N/A"}\n`;
  caption += `*Duration:* ${video.duration || "N/A"}\n`;
  caption += `*Views:* ${video.views || "N/A"}\n`;

  if (video.uploadedAt) caption += `*Uploaded:* ${video.uploadedAt}\n`;

  caption += `\n*URL:* ${video.url}\n\n`;
  caption += "_Reply with:_\n*1.* Audio\n*2.* Video";

  let thumbnail;

  try {
    const thumbUrl = video.thumbnail || (
      video.id ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : null
    );

    if (thumbUrl) {
      const response = await axios.get(thumbUrl, {
        responseType: "arraybuffer",
        timeout: 10000,
      });

      thumbnail = Buffer.from(response.data);
    }
  } catch (error) {
    console.error("YTS thumbnail error:", error.message);
  }

  let sent;

  if (thumbnail && client && typeof client.sendMessage === "function") {
    sent = trackBotMessage(
      await client.sendMessage(
        m.jid,
        { image: thumbnail, caption },
        { quoted: m }
      )
    );
  } else {
    sent = await sendTextMessage(m, caption, client);
  }

  if (sent?.key?.id && video.url) {
    setReplySession(m.jid, sent.key.id, {
      type: "details",
      url: video.url,
      title: video.title,
    });
  }
}

async function showVideoDetails(m, client, url) {
  try {
    const info = await getVideoInfo(url);
    const id = videoIdOf(url) || info.videoId;

    await sendVideoDetails(m, client, {
      id,
      url: id ? watchUrl(id) : url,
      title: info.title,
      channel: info.channel?.name,
      duration: clockOf(info.lengthSeconds),
      views: info.views != null ? formatViews(info.views) : undefined,
      uploadedAt: info.uploadedAt,
      thumbnail: info.thumbnail,
    });
  } catch (error) {
    console.error("YTS details error:", error);
    await sendTextMessage(m, ytHelpers.failureText(error), client);
  }
}

if (shouldLoadPlugin("search.js")) {
Sparky(
  {
    name: "yts",
    fromMe: isPublic,
    desc: "Search YouTube with detailed info",
    category: "search",
  },
  async ({ m, client, args }) => {
    const query = (args || "").trim();

    if (!query) {
      return sendTextMessage(
        m,
        `Please provide a search query!\nExample: ${helpPrefix()}yts ncs music`,
        client
      );
    }

    const url = youtubeUrlFrom(query);

    if (url) return showVideoDetails(m, client, url);

    await runSearch(
      m,
      client,
      query,
      "_Reply with a number (1-10) to see video details_",
      "yts",
      "YTS search error:"
    );
  }
);
}

module.exports = {
  watchUrl,
  stripItalics,
  listedVideo,
  runSearch,
  sendVideoDetails,
};
