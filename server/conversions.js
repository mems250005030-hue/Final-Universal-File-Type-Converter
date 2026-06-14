const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const zlib = require("zlib");

const sharp = require("sharp");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const { Document, Packer, Paragraph, TextRun } = require("docx");

const SUPPORTED_TARGETS = {
  jpg: ["png", "pdf"],
  jpeg: ["png", "pdf"],
  png: ["jpg", "pdf"],
  pdf: ["txt", "docx"],
  docx: ["txt", "pdf"],
  txt: ["pdf", "docx"]
};

const MIME_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  pdf: "application/pdf",
  png: "image/png",
  txt: "text/plain; charset=utf-8"
};

let pdfjsPromise = null;

function getSourceFormat(filename) {
  const ext = path.extname(filename || "").toLowerCase().replace(".", "");
  if (ext === "jpeg") return "jpeg";
  return ext;
}

function canonicalTarget(format) {
  const normalized = String(format || "").trim().toLowerCase();
  return normalized === "jpeg" ? "jpg" : normalized;
}

function getAllowedTargets(sourceFormat) {
  return SUPPORTED_TARGETS[sourceFormat] || [];
}

function assertSupportedConversion(sourceFormat, targetFormat) {
  if (!SUPPORTED_TARGETS[sourceFormat]) {
    throw Object.assign(new Error("Unsupported source file type."), { statusCode: 400 });
  }
  if (!getAllowedTargets(sourceFormat).includes(targetFormat)) {
    throw Object.assign(new Error("This conversion is not supported."), { statusCode: 400 });
  }
}

function getMimeType(format) {
  return MIME_TYPES[format] || "application/octet-stream";
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function findEndOfCentralDirectory(buffer) {
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function extractZipEntry(buffer, wantedName) {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd === -1) throw new Error("Invalid DOCX archive.");

  const centralDirectorySize = buffer.readUInt32LE(eocd + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(eocd + 16);
  let position = centralDirectoryOffset;
  const end = centralDirectoryOffset + centralDirectorySize;

  while (position < end) {
    if (buffer.readUInt32LE(position) !== 0x02014b50) break;

    const method = buffer.readUInt16LE(position + 10);
    const compressedSize = buffer.readUInt32LE(position + 20);
    const fileNameLength = buffer.readUInt16LE(position + 28);
    const extraLength = buffer.readUInt16LE(position + 30);
    const commentLength = buffer.readUInt16LE(position + 32);
    const localHeaderOffset = buffer.readUInt32LE(position + 42);
    const name = buffer.slice(position + 46, position + 46 + fileNameLength).toString("utf8");

    if (name === wantedName) {
      if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error("Invalid DOCX entry header.");
      }

      const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.slice(dataStart, dataStart + compressedSize);

      if (method === 0) return compressed;
      if (method === 8) return zlib.inflateRawSync(compressed);
      throw new Error("Unsupported DOCX compression method.");
    }

    position += 46 + fileNameLength + extraLength + commentLength;
  }

  throw new Error("DOCX document text could not be found.");
}

function extractDocxText(inputPath) {
  const archive = fs.readFileSync(inputPath);
  const xml = extractZipEntry(archive, "word/document.xml").toString("utf8");
  return xml
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:br\s*\/>/g, "\n")
    .split(/<\/w:p>/i)
    .map((paragraph) => {
      const chunks = [];
      const regex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi;
      let match;
      while ((match = regex.exec(paragraph))) {
        chunks.push(decodeXml(match[1]));
      }
      return chunks.join("");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function createDocxFromText(text, outputPath) {
  const lines = String(text || "No readable text was found.").split(/\r?\n/);
  const paragraphs = lines.map(
    (line) =>
      new Paragraph({
        children: [new TextRun(line || " ")]
      })
  );

  const document = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs
      }
    ]
  });

  fs.writeFileSync(outputPath, await Packer.toBuffer(document));
}

function cleanPdfText(text) {
  return String(text || "No readable text was found.")
    .replace(/\r/g, "")
    .replace(/[^\x09\x0a\x20-\x7e\xa0-\xff]/g, "?");
}

function wrapText(text, font, size, maxWidth) {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function createPdfFromText(text, outputPath) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 54;
  const fontSize = 11;
  const lineHeight = 16;
  const maxWidth = pageWidth - margin * 2;
  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const drawLine = (line) => {
    if (y < margin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    page.drawText(line, {
      x: margin,
      y,
      size: fontSize,
      font,
      color: rgb(0.12, 0.13, 0.15)
    });
    y -= lineHeight;
  };

  for (const paragraph of cleanPdfText(text).split("\n")) {
    for (const line of wrapText(paragraph, font, fontSize, maxWidth)) {
      drawLine(line);
    }
    y -= 5;
  }

  fs.writeFileSync(outputPath, await pdfDoc.save());
}

async function loadPdfJs() {
  if (!pdfjsPromise) {
    const pdfjsPath = require.resolve("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjsPromise = import(pathToFileURL(pdfjsPath).href);
  }
  return pdfjsPromise;
}

async function extractPdfText(inputPath) {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(fs.readFileSync(inputPath));
  const loadingTask = pdfjs.getDocument({ data, disableWorker: true });
  const pdf = await loadingTask.promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str).join(" ").trim());
  }

  return pages.join("\n\n").trim();
}

async function createPdfFromImage(inputPath, sourceFormat, outputPath) {
  const pdfDoc = await PDFDocument.create();
  const bytes = Uint8Array.from(fs.readFileSync(inputPath));
  const image = sourceFormat === "png" ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
  const maxSide = 1100;
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = image.width * scale;
  const height = image.height * scale;
  const page = pdfDoc.addPage([width, height]);
  page.drawImage(image, { x: 0, y: 0, width, height });
  fs.writeFileSync(outputPath, await pdfDoc.save());
}

async function convertFile(inputPath, sourceFormat, targetFormat, outputPath) {
  assertSupportedConversion(sourceFormat, targetFormat);

  if ((sourceFormat === "jpg" || sourceFormat === "jpeg" || sourceFormat === "png") && targetFormat !== "pdf") {
    const sharpTarget = targetFormat === "jpg" ? "jpeg" : targetFormat;
    await sharp(inputPath).toFormat(sharpTarget, { quality: 90 }).toFile(outputPath);
    return;
  }

  if ((sourceFormat === "jpg" || sourceFormat === "jpeg" || sourceFormat === "png") && targetFormat === "pdf") {
    await createPdfFromImage(inputPath, sourceFormat === "png" ? "png" : "jpg", outputPath);
    return;
  }

  if (sourceFormat === "txt") {
    const text = fs.readFileSync(inputPath, "utf8");
    if (targetFormat === "pdf") await createPdfFromText(text, outputPath);
    if (targetFormat === "docx") await createDocxFromText(text, outputPath);
    return;
  }

  if (sourceFormat === "docx") {
    const text = extractDocxText(inputPath);
    if (targetFormat === "txt") fs.writeFileSync(outputPath, text || "No readable text was found.", "utf8");
    if (targetFormat === "pdf") await createPdfFromText(text, outputPath);
    return;
  }

  if (sourceFormat === "pdf") {
    const text = await extractPdfText(inputPath);
    if (targetFormat === "txt") fs.writeFileSync(outputPath, text || "No readable text was found.", "utf8");
    if (targetFormat === "docx") await createDocxFromText(text, outputPath);
  }
}

module.exports = {
  assertSupportedConversion,
  canonicalTarget,
  convertFile,
  getAllowedTargets,
  getMimeType,
  getSourceFormat
};
