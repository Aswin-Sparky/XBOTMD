const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const ffmpeg = require("fluent-ffmpeg");

function resolveFfmpegPath() {
  const candidates = [
    process.env.FFMPEG_PATH,
    "C:/ffmpeg/bin/ffmpeg.exe",
    "./ffmpeg",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ffmpeg.exe")
      : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const wingetPkgDir = path.join(
      process.env.LOCALAPPDATA,
      "Microsoft",
      "WinGet",
      "Packages",
    );
    try {
      const dirs = fs.readdirSync(wingetPkgDir);
      for (const dir of dirs) {
        if (!dir.toLowerCase().includes("ffmpeg")) continue;
        const pkgPath = path.join(wingetPkgDir, dir);
        const subDirs = fs.readdirSync(pkgPath);
        for (const sub of subDirs) {
          const binPath = path.join(pkgPath, sub, "bin", "ffmpeg.exe");
          if (fs.existsSync(binPath)) return binPath;
        }
      }
    } catch (_) {}
  }

  return null;
}

const RESOLVED_FFMPEG_PATH = resolveFfmpegPath();
if (RESOLVED_FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(RESOLVED_FFMPEG_PATH);
}

// Process-wide ffmpeg concurrency and timeout guard (caps parallel mux/encode jobs)
const { getFfmpegConcurrency } = require("../../lib/profile");
const FFMPEG_CONCURRENCY = getFfmpegConcurrency();
const FFMPEG_TIMEOUT_S = Math.max(30, parseInt(process.env.FFMPEG_TIMEOUT || "600", 10) || 600);

(function limitFfmpeg() {
  if (!ffmpeg || !ffmpeg.prototype) return;
  const proto = ffmpeg.prototype;
  if (proto.__xbotYtLimited) return;
  proto.__xbotYtLimited = true;
  const originalRun = proto.run;
  let active = 0;
  const waiting = [];

  const next = () => {
    while (active < FFMPEG_CONCURRENCY && waiting.length) {
      active++;
      waiting.shift()();
    }
  };

  proto.run = proto.exec = proto.execute = function (...args) {
    startTempSweeper();
    if (!this.options.timeout) this.options.timeout = FFMPEG_TIMEOUT_S;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active--;
      next();
    };
    this.once("end", release);
    this.once("error", release);

    let queued = false;
    const start = () => {
      try {
        originalRun.apply(this, args);
      } catch (err) {
        if (!queued) {
          release();
          throw err;
        }
        this.emit("error", err);
      }
    };
    waiting.push(start);
    next();
    if (waiting.includes(start)) queued = true;
    return this;
  };
})();

const BASE_TEMP_DIR = path.join(os.tmpdir(), "xbot_yt");

function getTempSubdir(subdir = "") {
  const dir = subdir ? path.join(BASE_TEMP_DIR, subdir) : BASE_TEMP_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function uniqueTempPath(name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  return path.join(
    getTempSubdir(),
    `${base}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`
  );
}

async function createTmpFile(fileBuffer, extension) {
  startTempSweeper();
  const tmpFilePath = path.join(
    os.tmpdir(),
    `tempfile-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${extension}`
  );
  await fs.promises.writeFile(tmpFilePath, fileBuffer);
  return tmpFilePath;
}

async function createFile(extension) {
  return path.join(
    os.tmpdir(),
    `tempfile-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${extension}`
  );
}

function removeFiles(files = []) {
  return Promise.all(
    files.filter(Boolean).map((file) => fs.promises.unlink(file).catch(() => {}))
  );
}

async function withTempFiles(fn) {
  const tracked = [];
  try {
    return await fn(tracked);
  } finally {
    await removeFiles(tracked);
  }
}

function runFfmpeg(command, output) {
  startTempSweeper();
  return new Promise((resolve, reject) => {
    command
      .on("end", () => resolve(output))
      .on("error", (err) => reject(err))
      .save(output);
  });
}

function execBin(bin, args = []) {
  startTempSweeper();
  const targetBin =
    bin === "ffmpeg" && RESOLVED_FFMPEG_PATH ? RESOLVED_FFMPEG_PATH : bin;
  return new Promise((resolve, reject) => {
    execFile(targetBin, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(err);
      resolve({ stdout, stderr });
    });
  });
}

async function sweepTempDir(dir = BASE_TEMP_DIR, maxAgeMs = 30 * 60 * 1000) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  const cutoff = Date.now() - maxAgeMs;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        await sweepTempDir(full, maxAgeMs);
        const left = await fs.promises.readdir(full);
        if (left.length === 0) await fs.promises.rmdir(full);
      } else if ((await fs.promises.stat(full)).mtimeMs < cutoff) {
        await fs.promises.unlink(full);
      }
    } catch (_) {}
  }
}

let tempSweepTimer = null;
function startTempSweeper() {
  if (tempSweepTimer) return;
  sweepTempDir().catch(() => {});
  tempSweepTimer = setInterval(() => sweepTempDir().catch(() => {}), 15 * 60 * 1000);
  tempSweepTimer.unref?.();
}

function stopTempSweeper() {
  if (tempSweepTimer) {
    clearInterval(tempSweepTimer);
    tempSweepTimer = null;
  }
}

module.exports = {
  ffmpeg,
  FFMPEG_CONCURRENCY,
  FFMPEG_TIMEOUT_S,
  BASE_TEMP_DIR,
  getTempSubdir,
  uniqueTempPath,
  createTmpFile,
  createFile,
  removeFiles,
  withTempFiles,
  runFfmpeg,
  execBin,
  sweepTempDir,
  startTempSweeper,
  stopTempSweeper,
};
