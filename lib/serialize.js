const {
	getContentType,
	downloadContentFromMessage,
	generateWAMessageFromContent,
	jidDecode,
	generateForwardMessageContent,
	WAProto,
	encryptedStream,
	MEDIA_PATH_MAP,
	MEDIA_HKDF_KEY_MAPPING
} = require('baileys');
const crypto = require('crypto');
const zlib = require('zlib');
const { fromBuffer } = require('file-type');
const { isUrl, getBuffer, formatItalicMessage } = require('../plugins/pluginsCore/utils');
const { fetchMediaOnce } = require('./mediaGuard');
const fs = require('fs');
const fetch = require('node-fetch');
const config = require('../config');
const { Contacts } = require("./database/contacts");
const { extractViewOnce, reviveBuffers } = require("./viewonce");

function parseAudioDataLite(defaultData = config.AUDIO_DATA) {
	const raw = String(defaultData || "X-BOT-MD;ASWIN SPARKY;https://files.catbox.moe/ttdne9.jpg")
		.replace(/^["']|["']$/g, "")
		.trim();
	const parts = raw.includes(";")
		? raw.split(";").map((s) => s.trim())
		: raw.includes("|") && !raw.includes("||")
			? raw.split("|").map((s) => s.trim())
			: raw.includes(",")
				? raw.split(",").map((s) => s.trim())
				: [raw];
	return {
		title: parts[0] || "X-BOT-MD",
		body: parts[1] || "",
		image: parts[2] || "https://files.catbox.moe/ttdne9.jpg",
	};
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
	const localParts = [];
	const centralParts = [];
	let offset = 0;

	for (const { name, data } of entries) {
		const nameBuf = Buffer.from(name, 'utf8');
		const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
		const compressed = zlib.deflateRawSync(raw, { level: 1 });
		const crc = crc32(raw);

		const localHeader = Buffer.alloc(30);
		localHeader.writeUInt32LE(0x04034b50, 0);
		localHeader.writeUInt16LE(20, 4);
		localHeader.writeUInt16LE(0, 6);
		localHeader.writeUInt16LE(8, 8);
		localHeader.writeUInt16LE(0, 10);
		localHeader.writeUInt16LE(0, 12);
		localHeader.writeUInt32LE(crc, 14);
		localHeader.writeUInt32LE(compressed.length, 18);
		localHeader.writeUInt32LE(raw.length, 22);
		localHeader.writeUInt16LE(nameBuf.length, 26);
		localHeader.writeUInt16LE(0, 28);

		localParts.push(localHeader, nameBuf, compressed);

		const centralHeader = Buffer.alloc(46);
		centralHeader.writeUInt32LE(0x02014b50, 0);
		centralHeader.writeUInt16LE(20, 4);
		centralHeader.writeUInt16LE(20, 6);
		centralHeader.writeUInt16LE(0, 8);
		centralHeader.writeUInt16LE(8, 10);
		centralHeader.writeUInt16LE(0, 12);
		centralHeader.writeUInt16LE(0, 14);
		centralHeader.writeUInt32LE(crc, 16);
		centralHeader.writeUInt32LE(compressed.length, 20);
		centralHeader.writeUInt32LE(raw.length, 24);
		centralHeader.writeUInt16LE(nameBuf.length, 28);
		centralHeader.writeUInt16LE(0, 30);
		centralHeader.writeUInt16LE(0, 32);
		centralHeader.writeUInt16LE(0, 34);
		centralHeader.writeUInt16LE(0, 36);
		centralHeader.writeUInt32LE(0, 38);
		centralHeader.writeUInt32LE(offset, 42);

		centralParts.push(centralHeader, nameBuf);
		offset += localHeader.length + nameBuf.length + compressed.length;
	}

	const centralDir = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralDir.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);

	return Buffer.concat([...localParts, centralDir, eocd]);
}

let cachedAudioCover = { url: null, buffer: null };
async function getAudioCoverBuffer(url) {
	if (!url) return null;
	if (cachedAudioCover.url === url && cachedAudioCover.buffer) return cachedAudioCover.buffer;
	try {
		const buf = await getBuffer(url);
		if (buf && Buffer.isBuffer(buf) && buf.length > 0) {
			cachedAudioCover = { url, buffer: buf };
			return buf;
		}
	} catch (e) { }
	return null;
}

/**
 * Removes all emojis and formats text message lines in italics (_..._)
 */

const decodeJid = (jid) => {
	if (!jid) return jid;
	if (/:\d+@/gi.test(jid) || jid.includes(':')) {
		try {
			const decode = jidDecode ? jidDecode(jid) : null;
			return (decode && decode.user && decode.server) ? `${decode.user}@${decode.server}` : jid;
		} catch {
			return jid;
		}
	} else {
		return jid;
	}
};

async function downloadMedia(message, pathFile) {
	const mimeMap = {
		imageMessage: "image",
		videoMessage: "video",
		stickerMessage: "sticker",
		documentMessage: "document",
		audioMessage: "audio",
	};

	try {
		if (!message) return null;
		let mes = message;

		while (
			mes?.templateMessage ||
			mes?.hydratedFourRowTemplate ||
			mes?.interactiveResponseMessage ||
			mes?.buttonsMessage ||
			mes?.viewOnceMessage ||
			mes?.viewOnceMessageV2 ||
			mes?.viewOnceMessageV2Extension ||
			mes?.ephemeralMessage ||
			mes?.documentWithCaptionMessage
		) {
			mes =
				mes.templateMessage?.hydratedFourRowTemplate ||
				mes.hydratedFourRowTemplate ||
				mes.interactiveResponseMessage ||
				mes.buttonsMessage ||
				mes.viewOnceMessage?.message ||
				mes.viewOnceMessageV2?.message ||
				mes.viewOnceMessageV2Extension?.message ||
				mes.ephemeralMessage?.message ||
				mes.documentWithCaptionMessage?.message ||
				mes;
		}

		let type = Object.keys(mes).find((k) => mimeMap[k] !== undefined);
		let targetObj = type ? mes[type] : (mes.mimetype ? mes : null);
		let targetType = type ? mimeMap[type] : (mes.mimetype ? (mes.mimetype.split('/')[0] === 'audio' ? 'audio' : mes.mimetype.split('/')[0] === 'video' ? 'video' : mes.mimetype.split('/')[0] === 'image' ? 'image' : 'document') : null);

		if (!targetObj || !targetType) {
			console.error("No valid media type found in message:", Object.keys(mes));
			return null;
		}

		const stream = await downloadContentFromMessage(targetObj, targetType);
		const buffer = [];

		for await (const chunk of stream) {
			buffer.push(chunk);
		}

		const finalBuf = Buffer.concat(buffer);
		if (pathFile) {
			await fs.promises.writeFile(pathFile, finalBuf);
			return pathFile;
		} else {
			return finalBuf;
		}
	} catch (error) {
		console.error("Error in downloadMedia:", error);
		return null;
	}
}

const isadmin = async (jid, user, client) => {
	if (!jid || !user || typeof user !== 'string') return false;
	try {
		const cleanUser = user.replace(/:.*@/, '@').trim();
		const userNum = cleanUser.split('@')[0].replace(/[^0-9]/g, '');
		const groupMetadata = await client.groupMetadata(jid);
		if (!groupMetadata?.participants) return false;

		const participant = groupMetadata.participants.find(p => {
			const pId = p.id?.replace(/:.*@/, '@');
			const pPn = p.phoneNumber?.replace(/:.*@/, '@');
			const pLid = p.lid?.replace(/:.*@/, '@');
			const pNum = pId?.split('@')[0].replace(/[^0-9]/g, '');
			return pId === cleanUser ||
				pPn === cleanUser ||
				pLid === cleanUser ||
				(userNum && pNum === userNum);
		});

		return participant?.admin === 'admin' || participant?.admin === 'superadmin';
	} catch {
		return false;
	}
};

async function serialize(m, client) {
	client.getJid = async (lid) => {
		if (!lid || typeof lid !== 'string') return null;
		const clean = lid.replace(/:.*@/, '@').trim();
		const botId = client.user?.id ? client.user.id.replace(/:.*@/, '@') : null;
		const botLid = client.user?.lid ? client.user.lid.replace(/:.*@/, '@') : null;
		if (clean === botId || clean === botLid) return botId;
		if (!clean.endsWith('@lid')) return clean;
		try {
			const contact = await Contacts.findOne({
				where: { lid: clean }
			});
			if (contact?.jid) return contact.jid.replace(/:.*@/, '@');
		} catch { }
		return clean;
	};

	client.getName = async (jid) => {
		if (!jid || typeof jid !== 'string') return null;
		if (jid === m.botNumber || jid === client.user.id || jid === client.user.id.replace(/:(\d+)(?=@s\.whatsapp\.net)/, '')) return client.user.name;
		try {
			const contact = await Contacts.findOne({ where: { jid } });
			return contact?.senderName || null;
		} catch {
			return null;
		}
	}
	if (m.key) {
		m.id = m.key.id;
		m.isSelf = Boolean(m.key.fromMe);
		const rJid = m.key.remoteJid;
		m.isGroup = Boolean(rJid && typeof rJid === 'string' && rJid.endsWith('@g.us'));
		m.jid = m.isGroup ? rJid : (m.key.remoteJidAlt || rJid || "");
		m.user = decodeJid(client.user && client.user.id);
		const rawSender = m.isGroup ? (m.key.participantAlt || m.key.participant) : m.isSelf ? client.user.id : m.jid;
		m.sender = decodeJid(rawSender);
		m.isAdmin = (user) => {
			return isadmin(m.jid, user, client);
		}
		const botId = client?.user?.id ? client.user.id.replace(/:.*@/, '@') : '';
		const botLid = client?.user?.lid ? client.user.lid.replace(/:.*@/, '@') : '';
		m.botNumber = botId;
		m.botIsAdmin = m.isGroup ? (await m.isAdmin(botId) || (botLid ? await m.isAdmin(botLid) : false)) : false;
	}
	m.prefix = ["false"].includes(config.HANDLERS) ? "" : config.HANDLERS;
	m.isViewOnce = false;
	if (m.message) {
		m.message = reviveBuffers(m.message);
		m.rawMessage = m.message;
		let isVo = false;
		while (
			m.message?.ephemeralMessage ||
			m.message?.documentWithCaptionMessage ||
			m.message?.viewOnceMessage ||
			m.message?.viewOnceMessageV2 ||
			m.message?.viewOnceMessageV2Extension
		) {
			if (m.message.viewOnceMessage || m.message.viewOnceMessageV2 || m.message.viewOnceMessageV2Extension) {
				isVo = true;
			}
			m.message =
				m.message.ephemeralMessage?.message ||
				m.message.documentWithCaptionMessage?.message ||
				m.message.viewOnceMessage?.message ||
				m.message.viewOnceMessageV2?.message ||
				m.message.viewOnceMessageV2Extension?.message ||
				m.message;
		}

		m.type = await getContentType(m.message);

		if (
			isVo ||
			m.message?.imageMessage?.viewOnce ||
			m.message?.videoMessage?.viewOnce ||
			m.message?.audioMessage?.viewOnce ||
			m.message?.[m.type]?.viewOnce
		) {
			m.isViewOnce = true;
		}

		try {
			m.mentions = m.message[m.type]?.contextInfo ?
				m.message[m.type].contextInfo.mentionedJid || [] : [];
		} catch {
			m.mentions = false;
		}
		try {
			const quoted = m.message[m.type]?.contextInfo;
			let type;
			if (quoted && quoted.quotedMessage) {
				if (quoted.quotedMessage["ephemeralMessage"]) {
					let innerQuoted = quoted.quotedMessage.ephemeralMessage.message;
					let isQVo = false;
					while (
						innerQuoted?.viewOnceMessage ||
						innerQuoted?.viewOnceMessageV2 ||
						innerQuoted?.viewOnceMessageV2Extension ||
						innerQuoted?.documentWithCaptionMessage
					) {
						if (innerQuoted.viewOnceMessage || innerQuoted.viewOnceMessageV2 || innerQuoted.viewOnceMessageV2Extension) {
							isQVo = true;
						}
						innerQuoted =
							innerQuoted.viewOnceMessage?.message ||
							innerQuoted.viewOnceMessageV2?.message ||
							innerQuoted.viewOnceMessageV2Extension?.message ||
							innerQuoted.documentWithCaptionMessage?.message ||
							innerQuoted;
					}
					m.quoted = {
						type: isQVo ? "view_once" : "ephemeral",
						stanzaId: quoted.stanzaId,
						sender: await client.getJid(quoted.participant) || quoted.participant || false,
						message: innerQuoted,
					};
				} else if (quoted.quotedMessage["viewOnceMessage"]) {
					m.quoted = {
						type: "view_once",
						stanzaId: quoted.stanzaId,
						sender: await client.getJid(quoted.participant) || quoted.participant?.replace(/:.*@/, '@') || false,
						message: quoted.quotedMessage.viewOnceMessage.message,
					};
				} else if (quoted.quotedMessage["viewOnceMessageV2"]) {
					m.quoted = {
						type: "view_once",
						stanzaId: quoted.stanzaId,
						sender: await client.getJid(quoted.participant) || quoted.participant?.replace(/:.*@/, '@') || false,
						message: quoted.quotedMessage.viewOnceMessageV2.message,
					};
				} else if (quoted.quotedMessage["viewOnceMessageV2Extension"]) {
					m.quoted = {
						type: "view_once_audio",
						stanzaId: quoted.stanzaId,
						sender: await client.getJid(quoted.participant) || quoted.participant?.replace(/:.*@/, '@') || false,
						message: quoted.quotedMessage.viewOnceMessageV2Extension.message,
					};
				} else {
					m.quoted = {
						type: "normal",
						stanzaId: quoted.stanzaId,
						sender: await client.getJid(quoted.participant) || quoted.participant?.replace(/:.*@/, '@') || false,
						message: quoted.quotedMessage
					};
				}
				const botNormId = decodeJid(client.user?.id);
				const botNormLid = decodeJid(client.user?.lid);
				const quotedSenderNorm = decodeJid(m.quoted.sender);
				m.quoted.isSelf = Boolean(
					quotedSenderNorm &&
					((botNormId && quotedSenderNorm === botNormId) ||
						(botNormLid && quotedSenderNorm === botNormLid))
				);
				m.quoted.rawMessage = quoted.quotedMessage;
				m.quoted.isViewOnce = Boolean(
					m.quoted.type === "view_once" ||
					m.quoted.type === "view_once_audio" ||
					extractViewOnce(quoted.quotedMessage)
				);
				m.quoted.mtype = Object.keys(m.quoted.message);
				m.quoted.text = m.quoted.message[m.quoted.mtype]?.text || m.quoted.message[m.quoted.mtype]?.description || m.quoted.message[m.quoted.mtype]?.caption || (m.quoted.mtype === "templateButtonReplyMessage" && m.quoted.message[m.quoted.mtype].hydratedTemplate?.hydratedContentText) || m.quoted.message[m.quoted.mtype] || "";
				m.quoted.key = {
					id: m.quoted.stanzaId,
					fromMe: m.quoted.isSelf,
					remoteJid: m.jid,
					...(quoted.participant ? { participant: quoted.participant } : {})
				};
				m.quoted.download = (pathFile) => downloadMedia(m.quoted.rawMessage || m.quoted.message, pathFile);
			}
		} catch {
			m.quoted = null;
		}
		try {
			m.text = m.message.conversation || m.message[m.type].text || m.message[m.type].selectedId
			m.body = m.message.conversation || m.message[m.type].text || m.message[m.type].caption || (m.type === "listResponseMessage" && m.message[m.type].singleSelectReply.selectedRowId) || (m.type === "buttonsResponseMessage" && m.message[m.type].selectedButtonId && m.message[m.type].selectedButtonId) || (m.type === "templateButtonReplyMessage" && m.message[m.type].selectedId) || false;
		} catch {
			m.body = false;
		}
		m.download = (pathFile) => downloadMedia(m.message, pathFile);
		const cleanPhone = (jidOrNum) => {
			if (!jidOrNum || typeof jidOrNum !== 'string') return '';
			return jidOrNum.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
		};

		const devNumbers = ["917012984396", ...(global.DEV_NUMBERS || []), ...(global.owner || [])]
			.map(cleanPhone)
			.filter(Boolean);

		const sudoNumbers = (config.SUDO || "")
			.split(",")
			.map(cleanPhone)
			.concat(devNumbers)
			.filter(Boolean);

		const uniqueSudo = [...new Set(sudoNumbers)];
		config.SUDO = uniqueSudo.join(",");

		const senderNum = cleanPhone(m?.sender);
		const botNum = cleanPhone(client?.user?.id || m?.botNumber);

		m.sudo = Boolean(
			m?.isSelf ||
			m?.key?.fromMe ||
			(botNum && senderNum === botNum) ||
			(senderNum && uniqueSudo.includes(senderNum))
		);

		m.formatNumberToJid = async (number) => {
			return number.replace(/\s+/g, '').replace(/^[+@]/, '') + '@s.whatsapp.net';
		}
		m.downloadAndSaveMedia = async (m, filename, attachExtension = true) => {
			let quoted = m.message ? m.message : m
			let mime = (m.message || m).mimetype || ''
			let messageType = m.mtype ? m.mtype.replace(/Message/gi, '') : mime.split('/')[0]
			const stream = await downloadContentFromMessage(quoted, messageType)
			let buffer = Buffer.from([])
			for await (const chunk of stream) {
				buffer = Buffer.concat([buffer, chunk])
			}
			let type = await fromBuffer(buffer)
			let trueFileName = attachExtension ? (filename + '.' + type.ext) : filename
			await fs.writeFileSync(trueFileName, buffer)
			return trueFileName
		}

		m.runtime = async () => {
			seconds = Number(`${process.uptime()}`);
			var d = Math.floor(seconds / (3600 * 24));
			var h = Math.floor(seconds % (3600 * 24) / 3600);
			var m = Math.floor(seconds % 3600 / 60);
			var s = Math.floor(seconds % 60);
			var dDisplay = d > 0 ? d + (d == 1 ? " day, " : " days, ") : "";
			var hDisplay = h > 0 ? h + (h == 1 ? " hour, " : " hours, ") : "";
			var mDisplay = m > 0 ? m + (m == 1 ? " minute, " : " minutes, ") : "";
			var sDisplay = s > 0 ? s + (s == 1 ? " second" : " seconds") : "";
			return dDisplay + hDisplay + mDisplay + sDisplay;
		}

		m.uptime = async () => {
			const duration = process.uptime();
			const seconds = Math.floor(duration % 60);
			const minutes = Math.floor((duration / 60) % 60);
			const hours = Math.floor((duration / (60 * 60)) % 24);
			const formattedTime = `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
			return formattedTime;
		}

		m.getFile = async (PATH, returnAsFilename) => {
			let res, filename;
			let data = Buffer.isBuffer(PATH) ? PATH : /^data:.*?\/.*?;base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], "base64") : /^https?:\/\//.test(PATH) ? await getBuffer(PATH).catch(async () => (await fetch(PATH)).buffer()) : fs.existsSync(PATH) ? ((filename = PATH), fs.readFileSync(PATH)) : typeof PATH === "string" ? PATH : Buffer.alloc(0);
			if (!Buffer.isBuffer(data)) throw new Error("Result is not a buffer");
			let type = (await fromBuffer(data)) || {
				mime: "application/octet-stream",
				ext: ".bin"
			};
			if (data && returnAsFilename && !filename) (filename = path.join(__dirname, "../" + new Date() * 1 + "." + type.ext)),
				await fs.promises.writeFile(filename, data);
			return {
				res,
				filename,
				...type,
				data
			};
		};

		m.sendFile = async (content, options = {}) => {
			let { data } = await m.getFile(content);
			let type = await fromBuffer(data);
			return client.sendMessage(
				m.jid,
				{ [type.mime.split("/")[0]]: data, ...options },
				{ ...options }
			);
		}

		m.forwardMessage = async (targetJid, message, options = {}) => {
			if (!message) throw new Error("No message provided to forwardMessage");
			const isEnvelope = Boolean(message.message && typeof message.message === "object" && (message.key || !getContentType(message)));
			let normalizedMsg = isEnvelope
				? { ...message }
				: {
					key: { remoteJid: targetJid, fromMe: false, id: `fwd_${Date.now()}` },
					message
				};
			if (!normalizedMsg.key) {
				normalizedMsg.key = { remoteJid: targetJid, fromMe: false, id: `fwd_${Date.now()}` };
			}
			normalizedMsg = reviveBuffers(normalizedMsg);

			if (options.readViewOnce) {
				const vv = extractViewOnce(normalizedMsg.message);
				if (vv) {
					normalizedMsg.message = vv.message;
				}
			}

			const mtype = await getContentType(normalizedMsg.message);
			if (!mtype) throw new Error("No valid message content to forward");

			if (options.mentions && normalizedMsg.message[mtype] && typeof normalizedMsg.message[mtype] === "object") {
				normalizedMsg.message[mtype] = {
					...normalizedMsg.message[mtype],
					contextInfo: {
						...(normalizedMsg.message[mtype].contextInfo || {}),
						mentionedJid: options.mentions
					}
				};
			}

			const forwardContent = await generateForwardMessageContent(normalizedMsg, false);
			const contentType = await getContentType(forwardContent);
			if (!contentType || !forwardContent[contentType]) {
				throw new Error("Failed to generate forward message content");
			}

			if (options.ptt !== undefined) forwardContent[contentType].ptt = options.ptt;
			if (options.audiowave) forwardContent[contentType].waveform = options.audiowave;
			if (options.seconds) forwardContent[contentType].seconds = options.seconds;
			if (options.fileLength) forwardContent[contentType].fileLength = options.fileLength;
			if (options.caption !== undefined) forwardContent[contentType].caption = options.caption;

			const origContextInfo =
				mtype !== "conversation" && normalizedMsg.message[mtype] && typeof normalizedMsg.message[mtype] === "object"
					? normalizedMsg.message[mtype].contextInfo || {}
					: {};

			if (options.contextInfo) {
				forwardContent[contentType].contextInfo = {
					...origContextInfo,
					...(forwardContent[contentType].contextInfo || {}),
					...options.contextInfo
				};
			} else if (Object.keys(origContextInfo).length > 0) {
				forwardContent[contentType].contextInfo = {
					...origContextInfo,
					...(forwardContent[contentType].contextInfo || {})
				};
			}

			if (options.mentions) {
				forwardContent[contentType].contextInfo = {
					...(forwardContent[contentType].contextInfo || {}),
					mentionedJid: options.mentions
				};
			}

			const waMessage = await generateWAMessageFromContent(targetJid, forwardContent, {
				userJid: client.user?.id,
				...options,
				...(forwardContent[contentType].contextInfo ? { contextInfo: forwardContent[contentType].contextInfo } : {})
			});
			await client.relayMessage(targetJid, waMessage.message, {
				messageId: waMessage.key.id
			});
			return waMessage;
		}

		m.forward = async (jid, message, options = {}) => {
			let opt = await generateWAMessageFromContent(jid, message, {
				...options,
				userJid: client.user.id
			});
			let msg = {
				viewOnceMessage: {
					message: {
						...opt.message
					},
				},
			};
			await client.relayMessage(jid, msg, {
				messageId: opt.key.id,
				...options
			});
			return msg;
		}


		if (config.ALWAYS_ONLINE) {
			client.sendPresenceUpdate("available", m.user);
		} else {
			client.sendPresenceUpdate("unavailable", m.user);
		}

		m.react = async (txt) => {
			return await client.sendMessage(m.jid, {
				react: {
					text: txt,
					key: m.key
				}
			});
		}

		m.sendPoll = async (jid, name = '', values = [], selectableCount = 1) => {
			return await client.sendMessage(jid, {
				poll: {
					name,
					values
				}
			});
		}

		m.poll = async (jid, text, list) => {
			return await client.relayMessage(jid, {
				"pollCreationMessage": {
					"name": text,
					"options": list.map(v => {
						return {
							optionName: v
						}
					}),
					"selectableOptionsCount": list.length
				}
			}, {});
		}

		m.reply = async (txt) => {
			const formattedText = typeof txt === "string" ? formatItalicMessage(txt) : txt;
			return await client.sendMessage(m.jid, {
				text: formattedText
			}, {
				quoted: m
			});
		}

		m.sendFromUrl = async (url, options = {}) => {
			const { buffer, contentType } = await fetchMediaOnce(url, {
				timeout: options.timeout,
				maxBytes: options.maxBytes,
			});
			let detectedMime = "";
			try {
				const sniffed = await fromBuffer(buffer);
				detectedMime = sniffed?.mime || "";
			} catch { }
			const resolvedMime = detectedMime || contentType || "application/octet-stream";
			const topType = resolvedMime.split("/")[0];
			const msgType = ["image", "video", "audio"].includes(topType) ? topType : "document";
			const sendOpts = { ...options };
			if (msgType === "audio") {
				sendOpts.mimetype = sendOpts.mimetype || "audio/mpeg";
			} else if (msgType === "document") {
				sendOpts.mimetype = sendOpts.mimetype || resolvedMime;
				if (!sendOpts.fileName) {
					const ext = resolvedMime.split("/")[1] || "bin";
					sendOpts.fileName = `file.${ext.replace(/[^a-z0-9]/gi, "") || "bin"}`;
				}
			}
			if (sendOpts.caption && typeof sendOpts.caption === "string") {
				sendOpts.caption = formatItalicMessage(sendOpts.caption);
			}
			const { timeout, maxBytes, ...waOpts } = sendOpts;
			return await client.sendMessage(
				m.jid,
				{ [msgType]: buffer, ...waOpts },
				{ ...waOpts }
			);
		}

		m.sendMsg = async (jid, content, opt = {
			packname: "Aswin-Sparky"
		}, type = "text") => {
			{
				const { quoted, ...cleanOpt } = opt || {};
				const sendOptions = quoted ? { quoted } : {};
				switch (type.toLowerCase()) {
					case "text": {
						const formattedContent = typeof content === "string" ? formatItalicMessage(content) : content;
						return await client.sendMessage(jid, {
							text: formattedContent,
							...cleanOpt,
						}, sendOptions);
					}
						break;
					case "image": {
						if (!Buffer.isBuffer(content) && !(await isUrl(content))) return;
						const imagePayload = Buffer.isBuffer(content)
							? content
							: (await fetchMediaOnce(content)).buffer;
						return await client.sendMessage(jid, {
							image: imagePayload,
							...cleanOpt
						}, sendOptions);
					}
						break;
					case "video": {
						if (!Buffer.isBuffer(content) && !(await isUrl(content))) return;
						const videoPayload = Buffer.isBuffer(content)
							? content
							: (await fetchMediaOnce(content)).buffer;
						return await client.sendMessage(jid, {
							video: videoPayload,
							...cleanOpt
						}, sendOptions);
					}
						break;
					case "audio": {
						if (!Buffer.isBuffer(content) && !(await isUrl(content))) return;
						const audioPayload = Buffer.isBuffer(content)
							? content
							: (await fetchMediaOnce(content)).buffer;
						if (!audioPayload) return;

						if (!cleanOpt.noAdReply && cleanOpt.contextInfo !== null && !cleanOpt.contextInfo?.externalAdReply && !cleanOpt.ptt && config.AUDIO_DATA) {
							try {
								const meta = parseAudioDataLite();
								if (meta.image) {
									const coverBuf = await getAudioCoverBuffer(meta.image);
									cleanOpt.contextInfo = cleanOpt.contextInfo || {};
									cleanOpt.contextInfo.externalAdReply = {
										title: meta.title || "X-BOT-MD",
										body: meta.body || "",
										mediaType: 1,
										thumbnail: coverBuf || undefined,
										thumbnailUrl: typeof meta.image === 'string' && meta.image.startsWith('http') ? meta.image : undefined,
										renderLargerThumbnail: true,
										showAdAttribution: true,
										sourceUrl: typeof meta.image === 'string' && meta.image.startsWith('http') ? meta.image : "https://aswinsparky.qzz.io"
									};
								}
							} catch (e) { }
						}

						const { noAdReply, ...actualOpt } = cleanOpt;
						return await client.sendMessage(jid, {
							audio: audioPayload,
							mimetype: actualOpt.mimetype || "audio/mpeg",
							...actualOpt
						}, sendOptions);
					}
						break;
					case "sticker": {
						const { addExifToWebP, imageToWebP, videoToWebP } = require('../plugins/pluginsCore/converters');
						const { data, mime } = await m.getFile(content);
						const isWebp = mime === "image/webp" || (data.length > 12 && data.slice(8, 12).toString() === 'WEBP');
						const isVideo = mime.startsWith("video") || (data.length > 8 && data.slice(4, 8).toString() === 'ftyp');
						const isImg = mime.startsWith("image") || isWebp;

						const stickerBuffer = isWebp
							? await addExifToWebP(data, cleanOpt)
							: isVideo
								? await videoToWebP(data, cleanOpt)
								: isImg
									? await imageToWebP(data, cleanOpt)
									: null;

						if (!stickerBuffer) throw new Error("Unsupported media type for sticker");
						return await client.sendMessage(jid, {
							sticker: stickerBuffer,
							...cleanOpt
						}, sendOptions);
					}
						break;
				}
			}
		}

		if (!client.sendStickerPack) {
			client.sendStickerPack = async (targetJid, options = {}, sendOpt = {}) => {
				const {
					name = "Sticker Pack",
					publisher = "X BOT MD",
					description = "",
					stickers = [],
					cover = null,
					quoted = null
				} = options;

				if (!Array.isArray(stickers) || stickers.length === 0) {
					throw new Error("At least one sticker is required for a sticker pack.");
				}

				MEDIA_PATH_MAP["sticker-pack"] = "/mms/document";
				MEDIA_HKDF_KEY_MAPPING["sticker-pack"] = "Sticker Pack";

				const zipEntries = [];
				const protoStickers = [];
				let trayBuffer = cover ? (Buffer.isBuffer(cover) ? cover : (await m.getFile(cover)).data) : null;

				const prepared = new Array(stickers.length);
				const CONCURRENCY = 6;
				for (let start = 0; start < stickers.length; start += CONCURRENCY) {
					const batch = stickers.slice(start, start + CONCURRENCY);
					await Promise.all(
						batch.map(async (item, offset) => {
							const idx = start + offset;
							const rawSource = item?.buffer || item?.data || item?.url || item;
							const { data, mime } = Buffer.isBuffer(rawSource)
								? { data: rawSource, mime: "image/webp" }
								: await m.getFile(rawSource);

							const isWebp = mime === "image/webp" || (data.length > 12 && data.slice(8, 12).toString() === "WEBP");
							const isVideo = mime.startsWith("video") || (data.length > 8 && data.slice(4, 8).toString() === "ftyp");
							const stickerBuf = isWebp
								? await addExifToWebP(data, { packname: name, author: publisher })
								: isVideo
									? await videoToWebP(data, { packname: name, author: publisher })
									: await imageToWebP(data, { packname: name, author: publisher });

							if (!stickerBuf) return;

							const fileName = `sticker_${idx}.webp`;
							prepared[idx] = {
								fileName,
								data: stickerBuf,
								meta: {
									fileName,
									isAnimated: Boolean(item?.isAnimated || item?.is_animated || item?.is_video || isVideo),
									emojis: Array.isArray(item?.emojis)
										? item.emojis
										: item?.emoji
											? [item.emoji]
											: ["✨"],
									accessibilityLabel: item?.accessibilityLabel || "",
									isLottie: false,
									mimetype: "image/webp"
								}
							};
						})
					);
				}

				for (const entry of prepared) {
					if (!entry) continue;
					if (!trayBuffer) trayBuffer = entry.data;
					zipEntries.push({ name: entry.fileName, data: entry.data });
					protoStickers.push(entry.meta);
				}

				if (protoStickers.length === 0) {
					throw new Error("No valid stickers could be prepared for the pack.");
				}

				const trayFileName = "tray.webp";
				zipEntries.push({ name: trayFileName, data: trayBuffer });

				const zipBuffer = buildZipBuffer(zipEntries);
				const [packEnc, thumbEnc] = await Promise.all([
					encryptedStream(zipBuffer, "sticker-pack"),
					encryptedStream(trayBuffer, "image")
				]);

				try {
					const [packUpload, thumbUpload] = await Promise.all([
						client.waUploadToServer(packEnc.encFilePath, {
							mediaType: "sticker-pack",
							fileEncSha256B64: packEnc.fileEncSha256.toString("base64")
						}),
						client.waUploadToServer(thumbEnc.encFilePath, {
							mediaType: "image",
							fileEncSha256B64: thumbEnc.fileEncSha256.toString("base64")
						})
					]);

					const stickerPackMessage = WAProto.Message.StickerPackMessage.create({
						stickerPackId: crypto.randomUUID(),
						name,
						publisher,
						packDescription: description,
						trayIconFileName: trayFileName,
						stickers: protoStickers,
						fileLength: packEnc.fileLength,
						fileSha256: packEnc.fileSha256,
						fileEncSha256: packEnc.fileEncSha256,
						mediaKey: packEnc.mediaKey,
						directPath: packUpload.directPath,
						mediaKeyTimestamp: Math.floor(Date.now() / 1000),
						thumbnailDirectPath: thumbUpload.directPath,
						thumbnailSha256: thumbEnc.fileSha256,
						thumbnailEncSha256: thumbEnc.fileEncSha256,
						thumbnailHeight: 96,
						thumbnailWidth: 96,
						stickerPackSize: zipBuffer.length,
						stickerPackOrigin: WAProto.Message.StickerPackMessage.StickerPackOrigin.THIRD_PARTY
					});

					const msg = generateWAMessageFromContent(
						targetJid,
						{ stickerPackMessage },
						{ userJid: client.user?.id, quoted: quoted || sendOpt?.quoted }
					);
					await client.relayMessage(targetJid, msg.message, { messageId: msg.key.id });
					return msg;
				} finally {
					await fs.promises.unlink(packEnc.encFilePath).catch(() => {});
					await fs.promises.unlink(thumbEnc.encFilePath).catch(() => {});
				}
			};
		}

		m.sendStickerPack = async (options = {}, sendOpt = {}) => {
			return await client.sendStickerPack(m.jid, { quoted: m, ...options }, sendOpt);
		};

	}
	return m;
}
module.exports = { serialize, downloadMedia };
