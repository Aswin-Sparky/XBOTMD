const axios = require("axios");
const { getMaxMediaBytes, getMaxMediaMB, getMediaConcurrency } = require("./profile");

class MediaTooLargeError extends Error {
  constructor(maxMB, actualBytes = null) {
    const sizeText = actualBytes ? ` (${(actualBytes / 1048576).toFixed(1)} MB)` : "";
    super(`Media exceeds the ${maxMB} MB limit${sizeText} for the current bot profile.`);
    this.name = "MediaTooLargeError";
    this.code = "MEDIA_TOO_LARGE";
    this.maxMB = maxMB;
    this.actualBytes = actualBytes;
  }
}

let activeDownloads = 0;
const waitQueue = [];

function acquireSlot() {
  const limit = getMediaConcurrency();
  if (activeDownloads < limit) {
    activeDownloads += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseSlot() {
  activeDownloads = Math.max(0, activeDownloads - 1);
  const limit = getMediaConcurrency();
  while (activeDownloads < limit && waitQueue.length > 0) {
    activeDownloads += 1;
    const next = waitQueue.shift();
    next();
  }
}

/**
 * Fetches a remote URL exactly once with timeout, concurrency limit,
 * and streaming size enforcement (aborts early before buffering huge files).
 *
 * Returns { buffer, contentType, contentLength }.
 */
async function fetchMediaOnce(url, options = {}) {
  if (!url || typeof url !== "string") {
    throw new Error("Invalid media URL");
  }
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : getMaxMediaBytes();
  const maxMB = +(maxBytes / 1048576).toFixed(1);
  const timeout = Number.isFinite(options.timeout) && options.timeout > 0
    ? options.timeout
    : 30000;

  await acquireSlot();
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeout);
  timeoutHandle.unref?.();

  try {
    const res = await axios.get(url, {
      responseType: "stream",
      timeout,
      signal: controller.signal,
      maxRedirects: 5,
      headers: {
        DNT: "1",
        "Upgrade-Insecure-Requests": "1",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        ...(options.headers || {}),
      },
      validateStatus: (status) => status >= 200 && status < 300,
    });

    const contentType = String(res.headers?.["content-type"] || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const contentLengthHeader = res.headers?.["content-length"];
    const contentLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;

    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      res.data.destroy();
      controller.abort();
      throw new MediaTooLargeError(maxMB, contentLength);
    }

    const chunks = [];
    let totalBytes = 0;

    await new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        chunks.length = 0;
        reject(err);
      };
      res.data.on("data", (chunk) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          const tooLarge = new MediaTooLargeError(maxMB, totalBytes);
          fail(tooLarge);
          res.data.destroy();
          controller.abort();
          return;
        }
        chunks.push(chunk);
      });
      res.data.on("end", () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      res.data.on("error", fail);
      res.data.on("close", () => {
        if (!settled) fail(new Error("Media download stream closed unexpectedly"));
      });
    });

    const buffer = Buffer.concat(chunks, totalBytes);
    chunks.length = 0;
    return { buffer, contentType, contentLength: totalBytes };
  } catch (err) {
    if (err?.code === "ERR_CANCELED" || err?.name === "CanceledError" || err?.name === "AbortError") {
      throw new Error(`Media download timed out after ${Math.round(timeout / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    releaseSlot();
  }
}

function getActiveMediaDownloads() {
  return activeDownloads;
}

module.exports = {
  MediaTooLargeError,
  fetchMediaOnce,
  getActiveMediaDownloads,
  getMaxMediaMB,
  getMaxMediaBytes,
  getMediaConcurrency,
};
