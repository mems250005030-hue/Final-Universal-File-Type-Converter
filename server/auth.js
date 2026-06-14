const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { DATA_DIR, TOKEN_TTL_MS } = require("./config");
const { findUserById } = require("./store");

const SECRET_FILE = path.join(DATA_DIR, "token-secret.txt");
const HASH_ITERATIONS = 120000;
const HASH_BYTES = 64;
const HASH_ALGORITHM = "sha512";

function getTokenSecret() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SECRET_FILE)) {
    fs.writeFileSync(SECRET_FILE, crypto.randomBytes(48).toString("hex"));
  }
  return fs.readFileSync(SECRET_FILE, "utf8").trim();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .pbkdf2Sync(password, salt, HASH_ITERATIONS, HASH_BYTES, HASH_ALGORITHM)
    .toString("hex");
  return `pbkdf2$${HASH_ITERATIONS}$${salt}$${hash}`;
}

function verifyPassword(password, storedHash) {
  const [scheme, iterationsText, salt, expectedHash] = String(storedHash || "").split("$");
  if (scheme !== "pbkdf2" || !iterationsText || !salt || !expectedHash) return false;

  const actualHash = crypto
    .pbkdf2Sync(password, salt, Number.parseInt(iterationsText, 10), HASH_BYTES, HASH_ALGORITHM)
    .toString("hex");

  const actual = Buffer.from(actualHash, "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function signToken(user) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      exp: Date.now() + TOKEN_TTL_MS
    })
  ).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const signature = crypto.createHmac("sha256", getTokenSecret()).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

function verifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  const unsigned = `${header}.${payload}`;
  const expected = crypto.createHmac("sha256", getTokenSecret()).update(unsigned).digest("base64url");
  const actualSignature = Buffer.from(signature);
  const expectedSignature = Buffer.from(expected);
  if (actualSignature.length !== expectedSignature.length) return null;
  if (!crypto.timingSafeEqual(actualSignature, expectedSignature)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return findUserById(parsed.sub);
  } catch {
    return null;
  }
}

function getCookieToken(req) {
  const cookies = String(req.headers.cookie || "").split(";");
  for (const cookie of cookies) {
    const [rawName, ...rawValue] = cookie.trim().split("=");
    if (rawName === "converterToken") {
      return decodeURIComponent(rawValue.join("="));
    }
  }
  return "";
}

function getRequestUser(req) {
  const authorization = req.headers.authorization || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1] : getCookieToken(req);
  if (!token) return null;
  return verifyToken(token);
}

module.exports = {
  getRequestUser,
  hashPassword,
  signToken,
  verifyToken,
  verifyPassword
};
