const WsLib = require("ws");

const GEMINI_LIVE_WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const DEFAULT_LIVE_MODEL = "models/gemini-3.8-live";
const SETUP_TIMEOUT_MS = 15000;

function sanitizeErrorText(text) {
  return String(text || "").replace(/key=[^&\s"']+/gi, "key=***");
}

function normalizeModelName(model) {
  const raw = String(model || DEFAULT_LIVE_MODEL).trim();
  if (!raw) return DEFAULT_LIVE_MODEL;
  if (raw.startsWith("models/") || raw.startsWith("projects/")) return raw;
  return `models/${raw}`;
}

async function decodeWsPayload(data) {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  if (data && typeof data.text === "function") {
    return await data.text();
  }
  if (data && typeof data.arrayBuffer === "function") {
    return Buffer.from(await data.arrayBuffer()).toString("utf8");
  }
  return String(data || "");
}

function connectGeminiLive(
  { apiKey, instruction = "", tools = [], model = DEFAULT_LIVE_MODEL, inputRate = 16000 } = {},
  handlers = {}
) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) {
    return Promise.reject(new Error("Missing GEMINI_API_KEY"));
  }

  const WebSocketCtor = WsLib || globalThis.WebSocket;
  if (!WebSocketCtor) {
    return Promise.reject(new Error("WebSocket implementation unavailable"));
  }

  const wsUrl = `${GEMINI_LIVE_WS_URL}?key=${encodeURIComponent(cleanKey)}`;
  const setupPayload = {
    setup: {
      model: normalizeModelName(model),
      generationConfig: {
        responseModalities: ["AUDIO"],
      },
      ...(instruction
        ? { systemInstruction: { parts: [{ text: String(instruction) }] } }
        : {}),
      ...(Array.isArray(tools) && tools.length
        ? { tools: [{ functionDeclarations: tools }] }
        : {}),
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          silenceDurationMs: 1200,
        },
      },
    },
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let closed = false;
    let setupTimer = null;
    const ws = new WebSocketCtor(wsUrl);

    const isOpen = () => ws.readyState === 1;

    const sendJson = (obj) => {
      if (closed || !isOpen()) return false;
      try {
        ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    };

    const failSetup = (msg) => {
      clearTimeout(setupTimer);
      const errMsg = sanitizeErrorText(msg || "Gemini Live connection failed");
      if (!settled) {
        settled = true;
        try {
          ws.close();
        } catch {}
        reject(new Error(errMsg));
      } else if (!closed) {
        closed = true;
        handlers.close?.(errMsg);
      }
    };

    setupTimer = setTimeout(() => failSetup("Gemini Live setup timed out"), SETUP_TIMEOUT_MS);
    setupTimer.unref?.();

    const session = {
      sendAudio(pcm) {
        if (!pcm || !pcm.length) return;
        sendJson({
          realtimeInput: {
            audio: {
              data: Buffer.from(pcm).toString("base64"),
              mimeType: `audio/pcm;rate=${inputRate}`,
            },
          },
        });
      },
      sendText(text) {
        if (!text) return;
        sendJson({
          clientContent: {
            turns: [{ role: "user", parts: [{ text: String(text) }] }],
            turnComplete: true,
          },
        });
      },
      close() {
        clearTimeout(setupTimer);
        if (closed) return;
        closed = true;
        try {
          ws.close(1000, "call ended");
        } catch {}
      },
    };

    const onOpen = () => {
      sendJson(setupPayload);
    };

    const onMessage = async (raw) => {
      let msg;
      try {
        const str = await decodeWsPayload(raw?.data !== undefined ? raw.data : raw);
        msg = JSON.parse(str);
      } catch {
        return;
      }

      if (msg.setupComplete && !settled) {
        clearTimeout(setupTimer);
        settled = true;
        resolve(session);
        return;
      }

      if (msg.error) {
        const errText = msg.error.message || JSON.stringify(msg.error);
        failSetup(errText);
        return;
      }

      const sc = msg.serverContent;
      if (sc) {
        if (sc.interrupted) handlers.interrupted?.();
        const parts = sc.modelTurn?.parts || [];
        for (const part of parts) {
          const inline = part?.inlineData;
          if (inline?.data && (!inline.mimeType || String(inline.mimeType).startsWith("audio/"))) {
            handlers.audio?.(Buffer.from(inline.data, "base64"));
          }
        }
        if (sc.outputTranscription?.text) handlers.said?.(sc.outputTranscription.text);
        if (sc.inputTranscription?.text) handlers.heard?.(sc.inputTranscription.text);
        if (sc.generationComplete) handlers.generated?.();
        if (sc.turnComplete) handlers.turn?.();
      }

      const functionCalls = msg.toolCall?.functionCalls || [];
      if (functionCalls.length) {
        const responses = [];
        for (const fc of functionCalls) {
          handlers.tool?.(fc.name, fc.args || {});
          if (fc.id) {
            responses.push({
              id: fc.id,
              name: fc.name,
              response: { ok: true },
            });
          }
        }
        if (responses.length) {
          sendJson({ toolResponse: { functionResponses: responses } });
        }
      }

      if (msg.goAway) {
        const reason = msg.goAway.timeLeft ? `Gemini goAway (${msg.goAway.timeLeft})` : "Gemini session closing";
        if (!closed) {
          closed = true;
          handlers.close?.(reason);
        }
      }
    };

    const onClose = (codeOrEv, reasonBuf) => {
      clearTimeout(setupTimer);
      let code;
      let reason = "";
      if (typeof codeOrEv === "number") {
        code = codeOrEv;
        reason = reasonBuf ? Buffer.from(reasonBuf).toString("utf8") : "";
      } else if (codeOrEv && typeof codeOrEv === "object") {
        code = codeOrEv.code;
        reason = codeOrEv.reason || "";
      }
      const detail = sanitizeErrorText(
        reason || (code && code !== 1000 ? `WebSocket closed (${code})` : "Connection closed")
      );
      if (!settled) {
        settled = true;
        reject(new Error(detail));
        return;
      }
      if (!closed) {
        closed = true;
        handlers.close?.(detail);
      }
    };

    const onError = (err) => {
      const msg = err?.message || err?.error?.message || "Gemini Live WebSocket error";
      failSetup(msg);
    };

    if (typeof ws.on === "function") {
      ws.on("open", onOpen);
      ws.on("message", onMessage);
      ws.on("close", onClose);
      ws.on("error", onError);
    } else {
      ws.addEventListener("open", onOpen);
      ws.addEventListener("message", onMessage);
      ws.addEventListener("close", onClose);
      ws.addEventListener("error", onError);
    }
  });
}

module.exports = {
  connectGeminiLive,
  GEMINI_LIVE_WS_URL,
  DEFAULT_LIVE_MODEL,
  sanitizeErrorText,
};
