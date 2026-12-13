const fs = require("fs");
const axios = require("axios");
const path = require("path");

function isValidPluginCode(code) {
  if (typeof code !== "string") return false;
  const trimmed = code.replace(/^\uFEFF/, "").trim();
  if (!trimmed || trimmed.startsWith("<")) return false;
  try {
    // Validate exact CommonJS module body syntax without executing plugin code
    new Function("exports", "require", "module", "__filename", "__dirname", trimmed);
    return true;
  } catch {
    return false;
  }
}

async function fetchPluginCode(rawUrl) {
  const url = (rawUrl || "").trim();
  if (!url) return null;

  const axiosOpts = {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "*/*",
    },
    timeout: 15000,
    maxRedirects: 10,
  };

  const gistMatch = url.match(/gist\.github(?:usercontent)?\.com\/(?:([^\/?#]+)\/)?([a-f0-9]{20,40})/i);
  if (gistMatch) {
    const [, gistUser, gistId] = gistMatch;
    try {
      const apiRes = await axios.get(`https://api.github.com/gists/${gistId}`, axiosOpts);
      const files = apiRes.data?.files;
      if (files && typeof files === "object") {
        const jsKey = Object.keys(files).find((k) => k.endsWith(".js")) || Object.keys(files)[0];
        const targetFile = files[jsKey];
        if (targetFile) {
          if (!targetFile.truncated && isValidPluginCode(targetFile.content)) return targetFile.content;
          if (targetFile.raw_url) {
            const rawRes = await axios.get(targetFile.raw_url, axiosOpts);
            const rawText = typeof rawRes.data === "string" ? rawRes.data : "";
            if (isValidPluginCode(rawText)) return rawText;
          }
        }
      }
    } catch {}

    try {
      const cleanBase = url.split("#")[0].split("?")[0];
      const candidates = [];
      if (cleanBase.includes("/raw")) {
        candidates.push(cleanBase.replace("gist.githubusercontent.com", "gist.github.com"));
      } else {
        candidates.push(`https://gist.github.com/${gistUser ? `${gistUser}/` : ""}${gistId}/raw`);
        candidates.push(`https://gist.githubusercontent.com/${gistUser || "raw"}/${gistId}/raw`);
      }
      for (const candidate of candidates) {
        try {
          const rawRes = await axios.get(candidate, axiosOpts);
          const rawText = typeof rawRes.data === "string" ? rawRes.data : "";
          if (isValidPluginCode(rawText)) return rawText;
        } catch {}
      }
    } catch {}
  }

  if (url.includes("pastebin.com")) {
    let pbUrl = url.split("#")[0].split("?")[0];
    if (!pbUrl.includes("/raw/")) pbUrl = pbUrl.replace("pastebin.com/", "pastebin.com/raw/");
    try {
      const pbRes = await axios.get(pbUrl, axiosOpts);
      if (isValidPluginCode(pbRes.data)) return pbRes.data;
    } catch {}
  }

  const ghBlobMatch = url.match(/^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/(?:blob|raw)\/(?:refs\/heads\/)?([^\/]+)\/(.+)$/i);
  if (ghBlobMatch) {
    const [, owner, repo, branch, filePath] = ghBlobMatch;
    const rawGhUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
    try {
      const ghRes = await axios.get(rawGhUrl, axiosOpts);
      const rawText = typeof ghRes.data === "string" ? ghRes.data : "";
      if (isValidPluginCode(rawText)) return rawText;
    } catch {}
  }

  if (url.includes("raw.githubusercontent.com")) {
    try {
      const ghRes = await axios.get(url, axiosOpts);
      const rawText = typeof ghRes.data === "string" ? ghRes.data : "";
      if (isValidPluginCode(rawText)) return rawText;
    } catch {}
  }

  try {
    const res = await axios.get(url, axiosOpts);
    if (res.status === 200 && res.data) {
      const content = typeof res.data === "string" ? res.data : JSON.stringify(res.data, null, 2);
      if (isValidPluginCode(content)) return content;

      const rawBlobMatch = content.match(/"rawBlobUrl":"([^"]+)"/);
      if (rawBlobMatch) {
        let rUrl = rawBlobMatch[1].replace(/\\u0026/g, "&");
        if (rUrl.startsWith("/")) rUrl = "https://github.com" + rUrl;
        const rRes = await axios.get(rUrl, axiosOpts);
        const rText = typeof rRes.data === "string" ? rRes.data : "";
        if (isValidPluginCode(rText)) return rText;
      }

      const embMatch = content.match(/<script type="application\/json" data-target="react-app\.embeddedData">([\s\S]*?)<\/script>/);
      if (embMatch) {
        try {
          const parsed = JSON.parse(embMatch[1]);
          const rawLines = parsed?.payload?.blob?.rawLines;
          if (Array.isArray(rawLines) && rawLines.length) {
            const joined = rawLines.join("\n");
            if (isValidPluginCode(joined)) return joined;
          }
        } catch {}
      }

      const rawHrefMatch = content.match(/href="([^"]*\/raw(?:\/[^"]*)?)"/);
      if (rawHrefMatch) {
        let rUrl = rawHrefMatch[1];
        if (rUrl.startsWith("/")) rUrl = new URL(url).origin + rUrl;
        const rRes = await axios.get(rUrl, axiosOpts);
        const rText = typeof rRes.data === "string" ? rRes.data : "";
        if (isValidPluginCode(rText)) return rText;
      }

      const codeBlockMatch = content.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i) || content.match(/<code[^>]*>([\s\S]*?)<\/code>/i);
      if (codeBlockMatch) {
        const extracted = codeBlockMatch[1]
          .replace(/<[^>]+>/g, "")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'");
        if (
          (extracted.includes("pattern") ||
            extracted.includes("Sparky") ||
            extracted.includes("System") ||
            extracted.includes("Function")) &&
          isValidPluginCode(extracted)
        ) {
          return extracted;
        }
      }
    }
  } catch {}

  return null;
}

function extractPluginName(data, url) {
  const patternMatch = data.match(/(?:pattern|name)\s*:\s*["']([^"'\s\(\?\:\,\/]+)/i);
  if (patternMatch && patternMatch[1]) {
    const clean = patternMatch[1].replace(/[^a-zA-Z0-9_-]/g, "");
    if (clean) return clean;
  }

  try {
    const pathname = new URL(url).pathname;
    const base = path.basename(pathname);
    if (base && base.endsWith(".js") && base.length > 3) {
      const clean = base.replace(/\.js$/, "").replace(/[^a-zA-Z0-9_-]/g, "");
      if (clean) return clean;
    }
  } catch {}

  return `plugin_${Date.now()}`;
}

async function restoreExternalPlugins({
  pluginsDir,
  externalPluginsModel,
  fetchCodeFn = fetchPluginCode,
  requireFn = require,
  logger = console,
} = {}) {
  const summary = { restored: [], repaired: [], failed: [], skipped: [] };
  if (!externalPluginsModel || !pluginsDir) return summary;

  const plugins = await externalPluginsModel.findAll();
  for (const plugin of plugins || []) {
    const pluginName = String(plugin?.name || plugin?.dataValues?.name || "").trim();
    const pluginUrl = String(plugin?.url || plugin?.dataValues?.url || "").trim();
    const cachedCode = String(plugin?.code || plugin?.dataValues?.code || "");
    if (!pluginName) continue;

    const pluginPath = path.resolve(pluginsDir, `${pluginName}.js`);
    try {
      let exists = fs.existsSync(pluginPath);
      let diskCode = "";
      let diskValid = false;

      if (exists) {
        try {
          diskCode = fs.readFileSync(pluginPath, "utf8");
          diskValid = isValidPluginCode(diskCode);
        } catch {
          diskValid = false;
        }
      }

      if (diskValid) {
        if (!cachedCode && typeof plugin.save === "function") {
          plugin.code = diskCode;
          await plugin.save().catch(() => {});
        }
        summary.skipped.push(pluginName);
        continue;
      }

      const wasCorrupted = exists && !diskValid;
      let code = null;
      if (pluginUrl) {
        code = await fetchCodeFn(pluginUrl).catch(() => null);
      }
      if (!isValidPluginCode(code) && isValidPluginCode(cachedCode)) {
        code = cachedCode;
      }

      if (!isValidPluginCode(code)) {
        if (wasCorrupted) {
          try {
            fs.unlinkSync(pluginPath);
          } catch {}
        }
        logger.error(
          `[Plugin Restore] Could not retrieve valid JavaScript for external plugin '${pluginName}' (${pluginUrl}).`
        );
        summary.failed.push(pluginName);
        continue;
      }

      logger.log(
        `${wasCorrupted ? "Repairing" : "Installing"} external plugin: ${pluginName}...`
      );
      fs.writeFileSync(pluginPath, code, "utf8");
      try {
        const resolved = requireFn.resolve(pluginPath);
        if (requireFn.cache && requireFn.cache[resolved]) {
          delete requireFn.cache[resolved];
        }
      } catch {}
      requireFn(pluginPath);

      if (code !== cachedCode && typeof plugin.save === "function") {
        plugin.code = code;
        await plugin.save().catch(() => {});
      }

      if (wasCorrupted) summary.repaired.push(pluginName);
      else summary.restored.push(pluginName);
    } catch (err) {
      logger.error(
        `[Plugin Restore] Error loading external plugin '${pluginName}':`,
        err?.message || err
      );
      summary.failed.push(pluginName);
    }
  }
  return summary;
}

module.exports = {
  fetchPluginCode,
  extractPluginName,
  isValidPluginCode,
  restoreExternalPlugins,
};
