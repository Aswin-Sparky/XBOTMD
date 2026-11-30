const { Worker } = require("worker_threads");
const path = require("path");
const { EventEmitter } = require("events");

class MediaEngine extends EventEmitter {
  constructor() {
    super();
    this.worker = null;
    this.ready = null;
  }

  ensure() {
    if (this.worker) return this.ready;
    const worker = new Worker(path.join(__dirname, "media-worker.js"));
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      let settled = false;
      const finish = (ok, val) => {
        if (settled) return;
        settled = true;
        worker.unref();
        if (ok) resolve(val);
        else reject(val);
      };

      worker.on("message", (msg) => {
        switch (msg.type) {
          case "ready":
            finish(true);
            break;
          case "fatal":
            finish(false, new Error(msg.msg || "media worker fatal error"));
            break;
          case "event":
            this.emit("event", msg.callId, msg.event, msg.detail);
            break;
          case "pcm":
            this.emit(
              "pcm",
              msg.callId,
              Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength)
            );
            break;
          case "video":
            this.emit("video", msg.callId, {
              data: Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength),
              timestamp: msg.timestamp,
              orientation: msg.orientation,
            });
            break;
          case "log":
            this.emit("log", msg.level, msg.msg);
            break;
        }
      });
      worker.on("error", (err) => {
        finish(false, err);
        this.emit("log", "error", `media worker: ${err.message}`);
      });
      worker.on("exit", (code) => {
        if (this.worker === worker) {
          this.worker = null;
          this.ready = null;
        }
        finish(false, new Error(`media worker exited early (${code})`));
        this.emit("exit", code);
      });
    });
    return this.ready;
  }

  post(msg, transfer) {
    if (this.worker) this.worker.postMessage(msg, transfer);
  }

  async start(cfg) {
    await this.ensure();
    this.post({ type: "start", cfg });
  }

  stop(callId) {
    this.post({ type: "stop", callId });
  }

  rekey(callId, peerLid) {
    this.post({ type: "rekey", callId, peerLid });
  }

  play(callId, pcm) {
    const data = new Uint8Array(pcm);
    this.post({ type: "play", callId, data }, [data.buffer]);
  }

  playVideo(callId, h264) {
    const data = new Uint8Array(h264);
    this.post({ type: "playVideo", callId, data }, [data.buffer]);
  }

  clear(callId) {
    this.post({ type: "clear", callId });
  }

  async terminate() {
    const w = this.worker;
    this.worker = null;
    this.ready = null;
    if (w) {
      await w.terminate().catch(() => {});
    }
  }
}

module.exports = new MediaEngine();
