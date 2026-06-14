const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : path.join(ROOT_DIR, "storage");

const MAX_UPLOAD_MB = Number.parseInt(process.env.MAX_UPLOAD_MB || "15", 10);
const FILE_TTL_MINUTES = Number.parseInt(process.env.FILE_TTL_MINUTES || "30", 10);
const TOKEN_TTL_HOURS = Number.parseInt(process.env.TOKEN_TTL_HOURS || "8", 10);

module.exports = {
  ROOT_DIR,
  FRONTEND_DIR: path.join(ROOT_DIR, "frontend"),
  STORAGE_DIR,
  UPLOAD_DIR: path.join(STORAGE_DIR, "uploads"),
  CONVERTED_DIR: path.join(STORAGE_DIR, "converted"),
  DATA_DIR: path.join(STORAGE_DIR, "data"),
  PORT: Number.parseInt(process.env.PORT || "3000", 10),
  MAX_UPLOAD_BYTES: MAX_UPLOAD_MB * 1024 * 1024,
  MAX_UPLOAD_MB,
  FILE_TTL_MS: FILE_TTL_MINUTES * 60 * 1000,
  FILE_TTL_MINUTES,
  TOKEN_TTL_MS: TOKEN_TTL_HOURS * 60 * 60 * 1000
};
