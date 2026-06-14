const path = require("path");

function getBoundary(contentType) {
  const match = String(contentType || "").match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  return match ? match[1] || match[2] : null;
}

function parseDisposition(header) {
  const result = {};
  for (const part of String(header || "").split(";")) {
    const [rawKey, ...rawValue] = part.trim().split("=");
    if (!rawValue.length) continue;
    const key = rawKey.trim();
    const value = rawValue.join("=").trim().replace(/^"|"$/g, "");
    result[key] = value;
  }
  return result;
}

function safeOriginalName(filename) {
  const baseName = path.basename(String(filename || "upload"));
  return baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 160) || "upload";
}

function parseMultipartBuffer(body, boundary) {
  const boundaryBuffer = Buffer.from(`--${boundary}`);
  const headerEndMarker = Buffer.from("\r\n\r\n");
  const fields = {};
  const files = {};

  let position = body.indexOf(boundaryBuffer);
  while (position !== -1) {
    position += boundaryBuffer.length;
    if (body[position] === 45 && body[position + 1] === 45) break;
    if (body[position] === 13 && body[position + 1] === 10) position += 2;

    const headerEnd = body.indexOf(headerEndMarker, position);
    if (headerEnd === -1) break;

    const headers = body.slice(position, headerEnd).toString("utf8");
    const contentDisposition = headers
      .split(/\r?\n/)
      .find((line) => line.toLowerCase().startsWith("content-disposition:"));
    const disposition = parseDisposition((contentDisposition || "").replace(/^content-disposition:\s*/i, ""));

    const dataStart = headerEnd + headerEndMarker.length;
    const nextBoundary = body.indexOf(Buffer.from(`\r\n--${boundary}`), dataStart);
    if (nextBoundary === -1) break;

    const data = body.slice(dataStart, nextBoundary);
    if (disposition.name) {
      if (disposition.filename) {
        files[disposition.name] = {
          buffer: data,
          originalName: safeOriginalName(disposition.filename),
          size: data.length
        };
      } else {
        fields[disposition.name] = data.toString("utf8");
      }
    }

    position = nextBoundary + 2;
  }

  return { fields, files };
}

function readMultipart(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const boundary = getBoundary(req.headers["content-type"]);
    if (!boundary) {
      reject(Object.assign(new Error("Invalid multipart form data."), { statusCode: 400 }));
      return;
    }

    const contentLength = Number.parseInt(req.headers["content-length"] || "0", 10);
    if (contentLength > maxBodyBytes) {
      reject(Object.assign(new Error("Upload is larger than the allowed limit."), { statusCode: 413 }));
      return;
    }

    const chunks = [];
    let total = 0;
    let tooLarge = false;

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("Upload is larger than the allowed limit."), { statusCode: 413 }));
        return;
      }

      try {
        resolve(parseMultipartBuffer(Buffer.concat(chunks), boundary));
      } catch (error) {
        reject(Object.assign(error, { statusCode: 400 }));
      }
    });

    req.on("error", reject);
  });
}

module.exports = {
  readMultipart
};
