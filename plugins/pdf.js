const { Sparky, isPublic } = require("../lib");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { removeFiles } = require("./pluginsCore/ffmpeg");

const pdfStore = {};

Sparky(
  {
    name: "pdf",
    fromMe: isPublic,
    category: "pdf converters",
    desc: "Convert stored images into PDF",
  },
  async ({ m, client }) => {
    const filePath = path.join(os.tmpdir(), `xbot_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.pdf`);
    try {
      if (!pdfStore[m.jid] || pdfStore[m.jid].length === 0) {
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

        pdfStore[m.jid].forEach((item, index) => {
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

      pdfStore[m.jid] = [];
      await m.react("✅");
    } catch (err) {
      console.log(err);
      await m.react("❌");
      m.reply("Error creating PDF");
    } finally {
      await removeFiles([filePath]);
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
    const buffer = await m.quoted.download();
    if (!pdfStore[m.jid]) pdfStore[m.jid] = [];
    pdfStore[m.jid].push({ type: "image", content: buffer });
    await m.react("🍻");
    m.reply(`Image added: ${pdfStore[m.jid].length}`);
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
    if (!pdfStore[m.jid]) pdfStore[m.jid] = [];
    pdfStore[m.jid].push({ type: "text", content: text });
    m.reply(`Text added: ${pdfStore[m.jid].length}`);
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
    pdfStore[m.jid] = [];
    m.reply("Cleared stored images for PDF");
  }
);
