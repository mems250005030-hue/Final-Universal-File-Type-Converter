const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { URL } = require("url");

const {
  CONVERTED_DIR,
  FILE_TTL_MS,
  FRONTEND_DIR,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_MB,
  PORT,
  TOKEN_TTL_MS,
  UPLOAD_DIR
} = require("./config");
const { getRequestUser, hashPassword, signToken, verifyPassword } = require("./auth");
const { ensureWorkDirs, startCleanupJob } = require("./cleanup");
const {
  assertSupportedConversion,
  canonicalTarget,
  convertFile,
  getAllowedTargets,
  getMimeType,
  getSourceFormat
} = require("./conversions");
const { readMultipart } = require("./multipart");
const {
  addConversion,
  createUser,
  findUserByEmail,
  getConversionForUser,
  getConversionsForUser,
  updateConversion
} = require("./store");

const JSON_LIMIT = 1024 * 1024;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function sendError(res, error) {
  const statusCode = error.statusCode || 500;
  sendJson(res, statusCode, {
    error: statusCode === 500 ? "Something went wrong. Please try again." : error.message
  });
  if (statusCode === 500) console.error(error);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > JSON_LIMIT) {
        reject(Object.assign(new Error("Request body is too large."), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON request."), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function requireUser(req) {
  const user = getRequestUser(req);
  if (!user) throw Object.assign(new Error("Please sign in to continue."), { statusCode: 401 });
  return user;
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt
  };
}

function authCookie(token) {
  const maxAgeSeconds = Math.floor(TOKEN_TTL_MS / 1000);
  return `converterToken=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

function clearAuthCookie() {
  return "converterToken=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
}

function getBearerToken(req) {
  const authorization = req.headers.authorization || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function safeBaseName(filename) {
  const parsed = path.parse(filename || "converted-file");
  return parsed.name.replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "converted-file";
}

function isExpired(record) {
  return record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now();
}

function historyView(record) {
  const downloadable = record.status === "ready" && record.outputPath && fs.existsSync(record.outputPath) && !isExpired(record);
  return {
    id: record.id,
    originalName: record.originalName,
    sourceFormat: record.sourceFormat,
    targetFormat: record.targetFormat,
    status: downloadable || record.status !== "ready" ? record.status : "expired",
    createdAt: record.createdAt,
    completedAt: record.completedAt,
    expiresAt: record.expiresAt,
    outputName: record.outputName,
    error: record.error,
    downloadable
  };
}

async function handleRegister(req, res) {
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  if (!validateEmail(email)) {
    throw Object.assign(new Error("Enter a valid email address."), { statusCode: 400 });
  }
  if (password.length < 8) {
    throw Object.assign(new Error("Password must be at least 8 characters."), { statusCode: 400 });
  }
  if (findUserByEmail(email)) {
    throw Object.assign(new Error("An account already exists for this email."), { statusCode: 409 });
  }

  const user = createUser({
    id: crypto.randomUUID(),
    email,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });

  const token = signToken(user);
  sendJson(res, 201, { user: publicUser(user), token }, { "Set-Cookie": authCookie(token) });
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const user = findUserByEmail(email);

  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw Object.assign(new Error("Email or password is incorrect."), { statusCode: 401 });
  }

  const token = signToken(user);
  sendJson(res, 200, { user: publicUser(user), token }, { "Set-Cookie": authCookie(token) });
}

async function handleMe(req, res) {
  const user = requireUser(req);
  const bearerToken = getBearerToken(req);
  const headers = bearerToken ? { "Set-Cookie": authCookie(bearerToken) } : {};
  sendJson(res, 200, { user: publicUser(user) }, headers);
}

async function handleLogout(req, res) {
  sendJson(res, 200, { ok: true }, { "Set-Cookie": clearAuthCookie() });
}

async function handleFormats(req, res) {
  sendJson(res, 200, {
    maxUploadMb: MAX_UPLOAD_MB,
    targets: {
      jpg: getAllowedTargets("jpg"),
      jpeg: getAllowedTargets("jpeg"),
      png: getAllowedTargets("png"),
      pdf: getAllowedTargets("pdf"),
      docx: getAllowedTargets("docx"),
      txt: getAllowedTargets("txt")
    }
  });
}

async function handleHistory(req, res) {
  const user = requireUser(req);
  sendJson(res, 200, { conversions: getConversionsForUser(user.id).map(historyView) });
}

async function handleConvert(req, res) {
  const user = requireUser(req);
  const parsed = await readMultipart(req, MAX_UPLOAD_BYTES + 1024 * 1024);
  const upload = parsed.files.file;
  const targetFormat = canonicalTarget(parsed.fields.targetFormat);

  if (!upload) {
    throw Object.assign(new Error("Choose a file to convert."), { statusCode: 400 });
  }
  if (upload.size > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error(`File must be ${MAX_UPLOAD_MB} MB or smaller.`), { statusCode: 413 });
  }

  const sourceFormat = getSourceFormat(upload.originalName);
  assertSupportedConversion(sourceFormat, targetFormat);

  const id = crypto.randomUUID();
  const inputName = `${id}.${sourceFormat}`;
  const outputExtension = targetFormat;
  const outputName = `${safeBaseName(upload.originalName)}.${outputExtension}`;
  const inputPath = path.join(UPLOAD_DIR, inputName);
  const outputPath = path.join(CONVERTED_DIR, `${id}.${outputExtension}`);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + FILE_TTL_MS).toISOString();

  fs.writeFileSync(inputPath, upload.buffer, { mode: 0o600 });

  const record = addConversion({
    id,
    userId: user.id,
    originalName: upload.originalName,
    sourceFormat,
    targetFormat,
    inputPath,
    outputPath,
    outputName,
    status: "processing",
    size: upload.size,
    createdAt: now.toISOString(),
    completedAt: null,
    expiresAt,
    error: null
  });

  try {
    await convertFile(inputPath, sourceFormat, targetFormat, outputPath);
    updateConversion(id, {
      status: "ready",
      completedAt: new Date().toISOString()
    });
    sendJson(res, 201, { conversion: historyView({ ...record, status: "ready", completedAt: new Date().toISOString() }) });
  } catch (error) {
    updateConversion(id, {
      status: "failed",
      error: error.message
    });
    throw error;
  }
}

async function handleDownload(req, res, id) {
  const user = requireUser(req);
  const record = getConversionForUser(id, user.id);
  if (!record) {
    throw Object.assign(new Error("Conversion was not found."), { statusCode: 404 });
  }
  if (record.status !== "ready" || isExpired(record) || !fs.existsSync(record.outputPath)) {
    throw Object.assign(new Error("This converted file has expired."), { statusCode: 410 });
  }

  res.writeHead(200, {
    "Content-Type": getMimeType(record.targetFormat),
    "Content-Disposition": `attachment; filename="${record.outputName.replace(/"/g, "")}"`,
    "Content-Length": fs.statSync(record.outputPath).size
  });
  fs.createReadStream(record.outputPath).pipe(res);
}

function getStaticType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      ".css": "text/css; charset=utf-8",
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".svg": "image/svg+xml"
    }[ext] || "application/octet-stream"
  );
}

function serveStatic(req, res, pathname) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(FRONTEND_DIR, cleanPath));
  if (!filePath.startsWith(FRONTEND_DIR) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  res.writeHead(200, {
    "Content-Type": getStaticType(filePath),
    "Cache-Control": "no-store"
  });
  fs.createReadStream(filePath).pipe(res);
}

async function router(req, res) {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (req.method === "POST" && pathname === "/api/auth/register") return await handleRegister(req, res);
    if (req.method === "POST" && pathname === "/api/auth/login") return await handleLogin(req, res);
    if (req.method === "POST" && pathname === "/api/auth/logout") return await handleLogout(req, res);
    if (req.method === "GET" && pathname === "/api/auth/me") return await handleMe(req, res);
    if (req.method === "GET" && pathname === "/api/formats") return await handleFormats(req, res);
    if (req.method === "GET" && pathname === "/api/conversions") return await handleHistory(req, res);
    if (req.method === "POST" && pathname === "/api/convert") return await handleConvert(req, res);

    const downloadMatch = pathname.match(/^\/api\/conversions\/([a-f0-9-]+)\/download$/i);
    if (req.method === "GET" && downloadMatch) return await handleDownload(req, res, downloadMatch[1]);

    if (pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: "API route not found." });
      return;
    }

    serveStatic(req, res, pathname);
  } catch (error) {
    sendError(res, error);
  }
}

ensureWorkDirs();
startCleanupJob();

http.createServer(router).listen(PORT, () => {
  console.log(`Universal File Type Converter running at http://localhost:${PORT}`);
});
