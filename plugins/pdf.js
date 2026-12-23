const { Sparky, isPublic } = require("../lib");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { isLiteMode } = require("../lib/profile");

const PDF_MAX_ITEMS = isLiteMode() ? 20 : 50;
const PDF_MAX_BYTES = (isLiteMode() ? 15 : 60) * 1024 * 1024;
const PDF_TTL_MS = 30 * 60 * 1000;
const pdfStore = {};

function removeTmpFiles(files = []) {
  return Promise.all(
    files.filter(Boolean).map((file) => fs.promises.unlink(file).catch(() => {}))
  );
}

function getChatStore(jid) {
  const entry = pdfStore[jid];
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > PDF_TTL_MS) {
    delete pdfStore[jid];
    return null;
  }
  return entry;
}

function ensureChatStore(jid) {
  let entry = getChatStore(jid);
  if (!entry) {
    entry = { items: [], bytes: 0, updatedAt: Date.now() };
    pdfStore[jid] = entry;
  }
  entry.updatedAt = Date.now();
  return entry;
}

Sparky(
  {
    name: "pdf",
    fromMe: isPublic,
    category: "pdf converters",
    desc: "Convert stored images into PDF",
  },
  async ({ m, client }) => {
    const filePath = path.join(os.tmpdir(), `xbot_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.pdf`);
    const entry = getChatStore(m.jid);
    try {
      if (!entry || entry.items.length === 0) {
        return m.reply("No images stored");
      }

      await m.react("⏳");

      await new Promise((resolve, reject) => {
        const doc = new PDFDocument();
        const writeStream = fs.createWriteStream(filePath);
        writeStream.on("finish", resolve);
        writeStream.on("error", reject);
        doc.on("error", reject);
        doc.pipe(writeStream);

        entry.items.forEach((item, index) => {
          if (index !== 0) doc.addPage();
          if (item.type === "image") {
            doc.image(item.content, { fit: [500, 700], align: "center", valign: "center" });
          } else if (item.type === "text") {
            doc.fontSize(16).text(item.content, { align: "left" });
          }
        });

        doc.end();
      });

      const pdfBuffer = await fs.promises.readFile(filePath);
      await client.sendMessage(
        m.jid,
        {
          document: pdfBuffer,
          mimetype: "application/pdf",
          fileName: "xbotmd.pdf",
        },
        { quoted: m }
      );

      delete pdfStore[m.jid];
      await m.react("✅");
    } catch (err) {
      console.log(err);
      await m.react("❌");
      m.reply("Error creating PDF");
    } finally {
      await removeTmpFiles([filePath]);
    }
  }
);

Sparky(
  {
    name: "addimg",
    fromMe: isPublic,
    category: "pdf converters",
    desc: "Add image to PDF list",
  },
  async ({ m }) => {
    if (!m.quoted || !m.quoted.message.imageMessage) {
      return m.reply("Reply to an image");
    }

    await m.react("⏳");
    const entry = ensureChatStore(m.jid);
    if (entry.items.length >= PDF_MAX_ITEMS) {
      return m.reply(`PDF queue limit reached (${PDF_MAX_ITEMS} items). Send .pdf or .clearpdf first.`);
    }
    const buffer = await m.quoted.download();
    if (entry.bytes + buffer.length > PDF_MAX_BYTES) {
      return m.reply(`PDF memory limit reached (${Math.round(PDF_MAX_BYTES / 1048576)} MB). Send .pdf or .clearpdf first.`);
    }
    entry.items.push({ type: "image", content: buffer });
    entry.bytes += buffer.length;
    await m.react("🍻");
    m.reply(`Image added: ${entry.items.length}`);
  }
);

Sparky(
  {
    name: "addtext",
    fromMe: isPublic,
    category: "pdf converters",
    desc: "Add text to PDF",
  },
  async ({ m }) => {
    const text = m.quoted?.text || m.text.split(" ").slice(1).join(" ");
    if (!text) return m.reply("Provide or reply to text");
    const entry = ensureChatStore(m.jid);
    if (entry.items.length >= PDF_MAX_ITEMS) {
      return m.reply(`PDF queue limit reached (${PDF_MAX_ITEMS} items). Send .pdf or .clearpdf first.`);
    }
    const byteLen = Buffer.byteLength(text, "utf8");
    if (entry.bytes + byteLen > PDF_MAX_BYTES) {
      return m.reply(`PDF memory limit reached (${Math.round(PDF_MAX_BYTES / 1048576)} MB). Send .pdf or .clearpdf first.`);
    }
    entry.items.push({ type: "text", content: text });
    entry.bytes += byteLen;
    m.reply(`Text added: ${entry.items.length}`);
  }
);

Sparky(
  {
    name: "clearpdf",
    fromMe: isPublic,
    category: "pdf converters",
    alias: ["pdfclear"],
    desc: "Clear stored images for PDF creation",
  },
  async ({ m }) => {
    delete pdfStore[m.jid];
    m.reply("Cleared stored images for PDF");
  }
);
