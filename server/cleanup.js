const fs = require("fs");
const path = require("path");
const { CONVERTED_DIR, FILE_TTL_MS, UPLOAD_DIR } = require("./config");

function ensureWorkDirs() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(CONVERTED_DIR, { recursive: true });
}

function removeOldFiles(directory, now = Date.now()) {
  if (!fs.existsSync(directory)) return 0;
  let removed = 0;

  for (const entry of fs.readdirSync(directory)) {
    const filePath = path.join(directory, entry);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) continue;

    if (now - stat.mtimeMs >= FILE_TTL_MS) {
      fs.unlinkSync(filePath);
      removed += 1;
    }
  }

  return removed;
}

function cleanupOldFiles() {
  ensureWorkDirs();
  return removeOldFiles(UPLOAD_DIR) + removeOldFiles(CONVERTED_DIR);
}

function startCleanupJob() {
  cleanupOldFiles();
  setInterval(cleanupOldFiles, 5 * 60 * 1000).unref();
}

module.exports = {
  cleanupOldFiles,
  ensureWorkDirs,
  startCleanupJob
};
