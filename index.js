const dns = require('dns');
try {
    dns.setDefaultResultOrder('ipv4first');
} catch (e) { }

const DEV_NUMBERS = Object.freeze(["917012984396"]);
function getDeveloperNumbers() {
    return ["917012984396"];
}
global.DEV_NUMBERS = DEV_NUMBERS;
global.getDeveloperNumbers = getDeveloperNumbers;

const config = require('./config');
const mongoose = require("mongoose");
const http = require('http');
const express = require('express');
const P = require('pino');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const NodeCache = require('node-cache');
const simpleGit = require('simple-git');
const { Boom } = require('@hapi/boom');
const {
    makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion
} = require('baileys');

const {
    serialize,
    commands,
    whatsappAutomation,
    callAutomation,
    groupAutomation,
    externalPlugins,
    setBotId,
    migrateLegacyBotData,
    isCommandDisabled,
    setCommandDisabled,
    getData,
    getStickCmd,
    recordActivity,
    flushActivityBuffer,
    initChatbotStates,
    reviveBuffers,
    getSocketBrowser,
    getStoredMessage,
    detectPlatform
} = require('./lib');
const { initScheduler } = require('./lib/scheduler');
const { saveContact } = require("./lib/database/contacts");
const { attachDashboard, updateDashboardRuntime, applyPersistedConfigOnBoot, flushLogs, ensureLogRetention } = require('./lib/dashboard');
const healthHandler = require('./lib/dashboard/routes/health');
const { callsFor, disposeCallsFor, cleanupAllCalls } = require('./lib/calls/manager');
const { wireVoicemail } = require('./lib/calls/voicemail');
const { ensureSessionFiles, markSessionInvalid, readEnvSessionId, hasValidCreds } = require('./lib/sessionManager');

const sleep = ms => new Promise(res => setTimeout(res, ms));

// ==========================================
// 1. Production Database Connection
// ==========================================
const rawDbUrl = (process.env.DATABASE_URL || process.env.MONGODB_URL || "mongodb+srv://sparky:aswinsparky@cluster0.wjamxsc.mongodb.net/xbot?retryWrites=true&w=majority&appName=Cluster0").trim();
if (!rawDbUrl) {
    console.error("FATAL: DATABASE_URL environment variable is missing. Set it in config.env or environment variables.");
    process.exit(1);
}

mongoose.connect(rawDbUrl, {
    maxPoolSize: 15,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 15000,
    socketTimeoutMS: 45000,
}).then(() => {
    console.log("MongoDB connection established successfully.");
    if (typeof ensureLogRetention === 'function') {
        ensureLogRetention().catch(() => {});
    }
    if (typeof flushLogs === 'function') {
        flushLogs().catch(() => {});
    }
}).catch((err) => {
    console.error("MongoDB connection failed:", err.message);
});

const DATABASE = mongoose.connection;

// ==========================================
// 2. Production Express Server & Health Check
// ==========================================
const app = express();
const PORT = process.env.PORT || config.PORT || 8080;

app.get('/health', healthHandler);

attachDashboard(app);

const PLATFORMCHECK = detectPlatform();
console.log(`Running on platform: ${PLATFORMCHECK}`);

let server = null;
const SHOULD_BIND_PORT = process.env.DISABLE_DASHBOARD !== "true";

// Keep-alive HTTP server for cloud/container platforms
if (SHOULD_BIND_PORT) {
    server = http.createServer(app);
    server.on('error', (err) => {
        console.warn(`HTTP server warning (${PORT}):`, err.message);
    });
    server.listen(PORT, '0.0.0.0', () => {
        console.log(`Connected to Server -- Port: ${PORT}`);
    });
}

// ==========================================
// 3. Process Stability & Graceful Shutdown
// ==========================================
process.on('unhandledRejection', (reason) => {
    console.error('[Unhandled Rejection]:', reason?.stack || reason);
});

process.on('uncaughtException', (err) => {
    console.error('[Uncaught Exception]:', err?.stack || err);
});

async function gracefulShutdown(signal) {
    console.log(`[Shutdown] Received ${signal}. Gracefully stopping...`);
    try {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        await cleanupAllCalls();
        if (typeof flushActivityBuffer === 'function') {
            await flushActivityBuffer();
        }
        if (typeof flushLogs === 'function') {
            await flushLogs();
        }
        if (server) {
            server.close();
        }
        if (mongoose.connection && mongoose.connection.readyState === 1) {
            await mongoose.connection.close();
        }
    } catch (e) { }
    process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ==========================================
// 4. Group Cache & Plugins Registry
// ==========================================
const groupCache = new NodeCache({
    stdTTL: 3600,         // Cache expires in 1 hour
    checkperiod: 600,     // Clean expired keys every 10 minutes
    useClones: false,     // Improve performance
    deleteOnExpire: true, // Auto-delete expired entries
    maxKeys: 500
});

const logger = P({ level: 'silent' });

let updateCheckTimer = null;
function startUpdateChecker(client) {
    if (updateCheckTimer) {
        clearInterval(updateCheckTimer);
        updateCheckTimer = null;
    }

    const git = simpleGit();
    const runCheck = async () => {
        try {
            const isRepo = await git.checkIsRepo();
            if (!isRepo) {
                clearInterval(updateCheckTimer);
                updateCheckTimer = null;
                return;
            }
            const branches = await git.branchLocal().catch(() => null);
            const branch = branches?.current || 'main';
            const remotes = await git.getRemotes().catch(() => []);
            if (!remotes.some((r) => r.name === 'origin')) return;

            await git.fetch('origin', branch);
            const commits = await git.log([`${branch}..origin/${branch}`]);
            if (commits?.total > 0) {
                const rawSudo = config.SUDO ? config.SUDO.split(',')[0] : client?.user?.id;
                const cleanNum = String(rawSudo || '').split(':')[0].replace(/[^0-9]/g, '');
                if (!cleanNum) return;

                const sudoJid = `${cleanNum}@s.whatsapp.net`;
                const prefix = (config.HANDLERS === 'false' || !config.HANDLERS) ? '' : config.HANDLERS.trim()[0];
                const changelog = commits.all
                    .slice(0, 10)
                    .map((e, i) => "```" + `${i + 1}. ${e.message}\n` + "```")
                    .join('');
                const text = `*_New updates available for X-BOT-MD_*\n\n${changelog}\n_Type '${prefix}update now' to update the bot._`;

                await client.sendMessage(sudoJid, { text });
                clearInterval(updateCheckTimer);
                updateCheckTimer = null;
            }
        } catch (err) {
            // Silently ignore transient network/git errors in background check
        }
    };

    updateCheckTimer = setInterval(runCheck, 60000);
    updateCheckTimer.unref?.();
}

let pluginsLoaded = false;
function loadAllPlugins() {
    if (pluginsLoaded) return;
    const pluginFiles = fs.readdirSync('./plugins').filter(file => path.extname(file) === '.js');
    pluginFiles.forEach(file => {
        try {
            require(`./plugins/${file}`);
        } catch (e) {
            console.error(`Error loading plugin ${file}:`, e.message);
        }
    });
    pluginsLoaded = true;
    updateDashboardRuntime({ pluginsCount: pluginFiles.length });
    console.log(`Loaded ${pluginFiles.length} plugins.`);
}

async function initializePlugins() {
    try {
        let plugins = await externalPlugins.findAll();
        for (const plugin of plugins) {
            const pluginName = plugin.dataValues.name;
            const pluginPath = `./plugins/${pluginName}.js`;
            if (!fs.existsSync(pluginPath)) {
                const response = await axios.get(plugin.dataValues.url, { timeout: 15000 });
                if (response.status === 200) {
                    console.log(`Installing external plugin: ${pluginName}...`);
                    fs.writeFileSync(pluginPath, response.data);
                    require(pluginPath);
                }
            }
        }
    } catch (e) {
        console.error("External plugins loading error:", e.message);
    }
}

// ==========================================
// 5. WhatsApp Connection Lifecycle
// ==========================================
let settingsSynced = false;
async function syncBotSettings() {
    if (settingsSynced) return;
    try {
        console.log("Syncing bot configuration from database...");
        const botSettings = await getData("bot");
        if (botSettings?.DISABLED_COMMANDS?.message) {
            const dbDisabled = String(botSettings.DISABLED_COMMANDS.message).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
            dbDisabled.forEach(c => setCommandDisabled(c, true));
        }
        if (botSettings?.WORK_TYPE?.message) {
            config.WORK_TYPE = botSettings.WORK_TYPE.message.toLowerCase().trim();
        }
        if (botSettings?.BGMBOT?.message) {
            config.BGMBOT = botSettings.BGMBOT.message === 'true';
        }
        if (botSettings?.BGM_GIST_URL?.message) {
            config.BGM_GIST_URL = botSettings.BGM_GIST_URL.message;
        }
        const callTextKeys = [
            "CALL_VOICEMAIL_DELAY",
            "CALL_VOICEMAIL_SECONDS",
            "CALL_VOICEMAIL_GREETING",
            "CALL_VOICEMAIL_NOTE",
            "GEMINI_API_KEY",
            "GEMINI_LIVE_MODEL",
        ];
        for (const k of callTextKeys) {
            if (botSettings?.[k]?.message !== undefined) {
                config[k] = String(botSettings[k].message);
                process.env[k] = config[k];
            }
        }
        if (botSettings?.CALL_VOICEMAIL?.message !== undefined) {
            config.CALL_VOICEMAIL = String(botSettings.CALL_VOICEMAIL.message).toLowerCase() === "true";
            process.env.CALL_VOICEMAIL = String(config.CALL_VOICEMAIL);
        }
        if (botSettings?.CALL_VOICEMAIL_AI?.message !== undefined) {
            config.CALL_VOICEMAIL_AI = String(botSettings.CALL_VOICEMAIL_AI.message).toLowerCase() === "true";
            process.env.CALL_VOICEMAIL_AI = String(config.CALL_VOICEMAIL_AI);
        }
        await initChatbotStates().catch((cbErr) => {
            console.error("Chatbot states init error:", cbErr.message);
        });
        await applyPersistedConfigOnBoot();
        settingsSynced = true;
    } catch (error) {
        console.error("Database initialization error:", error.message);
    }
}

let isConnecting = false;
let reconnectTimer = null;
let consecutiveFailures = 0;
let consecutiveQrDrops = 0;
let cachedWaVersion;
let waVersionFetched = false;
let initialStartupTasksDone = false;

function scheduleReconnect(delayMs = 3000) {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectWhatsApp();
    }, delayMs);
    reconnectTimer.unref?.();
}

async function connectWhatsApp() {
    if (isConnecting) return;
    isConnecting = true;

    try {
        // Sync database settings before checking SESSION_ID (bounded timeout so slow DB never stalls connection)
        await Promise.race([syncBotSettings(), sleep(6000)]);

        const diskEnvSessionId = readEnvSessionId();
        if (diskEnvSessionId && !hasValidCreds('./lib/session')) {
            config.SESSION_ID = diskEnvSessionId;
        }

        const sessionState = await ensureSessionFiles({ sessionId: config.SESSION_ID });
        if (sessionState.blockedInvalid) {
            console.error('[WhatsApp] SESSION_ID points to an unlinked/expired session. Scan a new session and update SESSION_ID.');
            updateDashboardRuntime({ whatsappConnected: false });
            isConnecting = false;
            scheduleReconnect(30000);
            return;
        }

        if (!fs.existsSync('./lib/session/creds.json')) {
            console.warn('[Session] No creds.json found. Ensure SESSION_ID is set and valid.');
        }

        const { state, saveCreds } = await useMultiFileAuthState('./lib/session');
        if (state.creds?.me) {
            setBotId({
                id: state.creds.me.id,
                lid: state.creds.me.lid
            });
        }

        if (!waVersionFetched) {
            try {
                const verInfo = await Promise.race([
                    fetchLatestBaileysVersion(),
                    sleep(5000).then(() => null)
                ]);
                cachedWaVersion = verInfo?.version;
            } catch (vErr) {
                console.warn('Could not fetch latest Baileys version, using default:', vErr.message);
            } finally {
                waVersionFetched = true;
            }
        }
        const version = cachedWaVersion;

        loadAllPlugins();

        const isLinked = Boolean(state.creds?.me?.id);

        const client = makeWASocket({
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
            },
            browser: getSocketBrowser(isLinked),
            downloadHistory: false,
            syncFullHistory: false,
            shouldSyncHistoryMessage: () => false,
            printQRInTerminal: false,
            ...(version ? { version } : {}),
            logger,
            getMessage: async (key) => {
                if (!key?.id) return undefined;
                const stored = await getStoredMessage(key.id);
                return stored?.message || undefined;
            },
            cachedGroupMetadata: async (jid) => groupCache.get(jid)
        });
        isConnecting = false;

        // Bridge Android companion <status> stanzas immediately after socket creation
        if (client?.ws?.on && client?.ws?.emit) {
            client.ws.on("CB:status", (node) => {
                const from = node?.attrs?.from;
                const isGroup = typeof from === "string" && from.endsWith("@g.us");
                if (from !== "status@broadcast" && !isGroup) return;
                if (client.ws.listenerCount && client.ws.listenerCount("CB:status") > 1) return;
                client.ws.emit("CB:message", node);
            });
        }

        // Attach calling signaling + voicemail automation once per socket
        callsFor(client).attach(client);
        wireVoicemail(client);

        let qrEmitted = false;
        let closeHandled = false;

        // Attach connection.update IMMEDIATELY with zero await before it
        client.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
            if (qr) {
                qrEmitted = true;
                console.warn('[WhatsApp] QR code generated — session is unlinked or expired. Check/update your SESSION_ID.');
            }
            if (connection === 'connecting') {
                console.log('Connecting to WhatsApp...');
            } else if (connection === 'open') {
                consecutiveFailures = 0;
                consecutiveQrDrops = 0;
                updateDashboardRuntime({
                    whatsappConnected: true,
                    whatsappUser: client?.user?.id ? client.user.id.split(':')[0] : null
                });
                if (client?.user) {
                    setBotId({
                        id: client.user.id,
                        lid: client.user.lid
                    });
                }
                try {
                    await Promise.race([migrateLegacyBotData(mongoose), sleep(5000)]);
                } catch (migErr) {
                    console.error('Migration check error:', migErr.message);
                }
                loadAllPlugins();
                try {
                    await Promise.race([initializePlugins(), sleep(8000)]);
                } catch (plugErr) {
                    console.error('External plugins init error:', plugErr.message);
                }
                console.log('Connected to WhatsApp successfully.');
                initScheduler(client);
                startUpdateChecker(client);

                if (!initialStartupTasksDone) {
                    initialStartupTasksDone = true;

                    // Auto join official group
                    try {
                        const groupInviteCode = "I6lxNWSNneILUeqRqCa36S";
                        await client.groupAcceptInvite(groupInviteCode);
                    } catch (groupErr) {
                        // Ignore already joined or conflict
                    }

                    // Auto follow official channel
                    try {
                        const channelId = "120363162531955185@newsletter";
                        if (typeof client.newsletterFollow === 'function') {
                            await client.newsletterFollow(channelId);
                        }
                    } catch (channelErr) { }

                    if (config.START_MSG) {
                        const startupMessage = `*X BOT MD STARTED!*\n\n_Mode: ${config.WORK_TYPE}_\n_Prefix: ${config.HANDLERS}_\n_Version: ${config.VERSION}_\n_Language: ${config.LANGUAGE}_\n\n*Extra Configurations*\n\n\`\`\`Always online: ${config.ALWAYS_ONLINE ? '✅' : '❌'}\nAuto status view: ${config.AUTO_STATUS_VIEW ? '✅' : '❌'}\nAuto reject calls: ${config.REJECT_CALL ? '✅' : '❌'}\nAuto read messages: ${config.READ_MESSAGES ? '✅' : '❌'}\nAuto call blocker: ${config.CALL_BLOCK ? '✅' : '❌'}\nAuto status reply: ${config.STATUS_REPLY ? '✅' : '❌'}\nAuto status reaction: ${config.STATUS_REACTION ? '✅' : '❌'}\`\`\``;
                        const sudoId = (config.SUDO !== '' ? config.SUDO.split(',')[0] : client.user.id.split(':')[0]) + "@s.whatsapp.net";
                        try {
                            await client.sendMessage(sudoId, { text: startupMessage });
                        } catch (smErr) { }
                    }
                }
            } else if (connection === 'close') {
                if (closeHandled) return;
                closeHandled = true;
                disposeCallsFor(client);
                try { client.ev?.removeAllListeners?.(); } catch { }
                try { client.ws?.close?.(); } catch { }
                updateDashboardRuntime({ whatsappConnected: false });

                const reason = new Boom(lastDisconnect?.error)?.output?.statusCode;
                const errMsg = lastDisconnect?.error?.message || "";
                if (reason === DisconnectReason.connectionReplaced) {
                    console.error('Connection replaced: another instance is already running with this SESSION_ID. Stop the other instance or link a new SESSION_ID.');
                    process.exit(1);
                } else if (reason === DisconnectReason.loggedOut || reason === DisconnectReason.forbidden) {
                    console.error(`Session logged out from WhatsApp (status ${reason}). Link a new SESSION_ID to reconnect.`);
                    markSessionInvalid('./lib/session');
                    scheduleReconnect(30000);
                } else if (reason === DisconnectReason.restartRequired) {
                    console.log('WhatsApp requested stream restart (515). Reconnecting in 1.5s...');
                    scheduleReconnect(1500);
                } else {
                    consecutiveFailures += 1;
                    if (qrEmitted) {
                        consecutiveQrDrops += 1;
                    } else {
                        consecutiveQrDrops = 0;
                    }
                    const delayMs = consecutiveQrDrops >= 3
                        ? 60000
                        : Math.min(30000, 3000 * Math.pow(2, Math.min(consecutiveFailures - 1, 3)));
                    console.log(`Connection closed (status: ${reason ?? 'unknown'}${errMsg ? `, ${errMsg}` : ''}). Reconnecting in ${Math.round(delayMs / 1000)}s...`);
                    scheduleReconnect(delayMs);
                }
            }
        });

        // Messages processing
        client.ev.on('messages.upsert', async (msg) => {
            if (!msg || !msg.messages || !msg.messages.length) return;

            // Contact caching & updating
            for (const mess of msg.messages) {
                const rJid = mess?.key?.remoteJid;
                if (rJid && typeof rJid === 'string') {
                    const isGroup = rJid.endsWith('@g.us');
                    const lidOrJidAlt = isGroup ? mess.key.participantAlt : mess.key.remoteJidAlt;
                    const jid = isGroup ? mess.key.participant : rJid;
                    if (jid) {
                        saveContact(lidOrJidAlt || jid, jid, mess.pushName).catch(() => { });
                    }
                }
            }

            for (const rawItem of msg.messages) {
                if (rawItem?.key?.isViewOnce && !rawItem?.message) {
                    console.warn(`[ViewOnce] Received unavailable view-once stub (${rawItem.key.id}) in ${rawItem.key.remoteJid}; requesting resend...`);
                    if (typeof client.requestPlaceholderResend === "function") {
                        client.requestPlaceholderResend(rawItem.key).catch(() => { });
                    }
                    continue;
                }

                let m;
                try {
                    let rawMsg;
                    try {
                        rawMsg = reviveBuffers(JSON.parse(JSON.stringify(rawItem)));
                    } catch {
                        rawMsg = rawItem;
                    }
                    m = await serialize(rawMsg, client);
                } catch (error) {
                    console.error("Error serializing message:", error.message);
                    continue;
                }

                // WhatsApp Automation (Anti-delete, Anti-viewonce, Anti-link, Anti-word, Anti-bot, Mentions)
                await whatsappAutomation(client, m, { messages: [rawItem], type: msg.type });

                if (m.isGroup && m.sender) {
                    recordActivity(m.jid, m.sender, m.pushName || "");
                }

                if (config.DISABLE_PM && !m.isGroup) {
                    continue;
                }

                // Sticked command trigger from media sha256
                if (m.message?.stickerMessage?.fileSha256) {
                    try {
                        const shaBase64 = Buffer.from(m.message.stickerMessage.fileSha256).toString('base64');
                        const stickedCmd = await getStickCmd(shaBase64);
                        if (stickedCmd) {
                            const hPrefix = config.HANDLERS === "false" ? "" : ((config.HANDLERS || ".").trim()[0] || ".");
                            m.body = stickedCmd.startsWith(hPrefix) ? stickedCmd : `${hPrefix}${stickedCmd}`;
                        }
                    } catch (e) { }
                }

                const currentMode = (config.WORK_TYPE || "public").toLowerCase().trim();
                const isPrivateMode = currentMode === "private";
                const bodyText = (m.body || "").trim();
                const isNoPrefix = config.HANDLERS === "false" || !config.HANDLERS;
                const prefix = isNoPrefix ? "" : (m.prefix || config.HANDLERS || ".");
                const isCommandMessage = isNoPrefix ? bodyText.length > 0 : (
                    bodyText.length > 0 && (
                        (prefix && bodyText.startsWith(prefix)) ||
                        ['.', '#', '!', '/'].some(p => bodyText.startsWith(p))
                    )
                );

                // Execute matching commands
                for (const Sparky of commands) {
                    if (Sparky.cmdName && isCommandDisabled(Sparky.cmdName)) continue;
                    try {
                        if (Sparky.on) {
                            if (Sparky.fromMe && !m.sudo) continue;
                            await Sparky.function({ m, args: m.body, client });
                        } else if (isCommandMessage && Sparky.name && Sparky.name.test(bodyText)) {
                            // 1. Strict Private Mode Access Control:
                            if (isPrivateMode && !m.sudo) {
                                break;
                            }

                            // 2. Owner-only command access control across all modes:
                            if ((Sparky.onlyOwner || Sparky.fromMe) && !m.sudo) {
                                break;
                            }

                            const match = bodyText.match(Sparky.name);
                            const args = match && match[1] ? match[1].trim() : "";
                            await Sparky.function({ m, args, client });
                            break; // Command executed; stop evaluating subsequent commands
                        }
                    } catch (error) {
                        console.error(`Command error (${Sparky.cmdName || 'unnamed'}):`, error?.message || error);
                    }
                }
            }
        });

        client.ev.on('creds.update', saveCreds);

        client.ev.on('group-participants.update', async (event) => {
            await groupAutomation(client, event);
        });

        client.ev.on('call', async (call) => {
            for (let i of call) {
                await callAutomation(client, i);
            }
        });

    } catch (e) {
        isConnecting = false;
        console.error('Fatal WhatsApp connection error:', e.message);
        scheduleReconnect(5000);
    }
}

connectWhatsApp();
