const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./config");

const DATA_FILE = path.join(DATA_DIR, "app-data.json");

function ensureStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    writeStore({ users: [], conversions: [] });
  }
}

function readStore() {
  ensureStore();
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  return JSON.parse(raw);
}

function writeStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2));
  fs.renameSync(tmpFile, DATA_FILE);
}

function withStore(mutator) {
  const store = readStore();
  const result = mutator(store);
  writeStore(store);
  return result;
}

function findUserByEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  return readStore().users.find((user) => user.email === normalized) || null;
}

function findUserById(id) {
  return readStore().users.find((user) => user.id === id) || null;
}

function createUser(user) {
  return withStore((store) => {
    store.users.push(user);
    return user;
  });
}

function addConversion(record) {
  return withStore((store) => {
    store.conversions.unshift(record);
    return record;
  });
}

function updateConversion(id, patch) {
  return withStore((store) => {
    const record = store.conversions.find((item) => item.id === id);
    if (!record) return null;
    Object.assign(record, patch);
    return record;
  });
}

function getConversionForUser(id, userId) {
  return readStore().conversions.find((item) => item.id === id && item.userId === userId) || null;
}

function getConversionsForUser(userId) {
  return readStore().conversions.filter((item) => item.userId === userId);
}

module.exports = {
  DATA_FILE,
  addConversion,
  createUser,
  findUserByEmail,
  findUserById,
  getConversionForUser,
  getConversionsForUser,
  updateConversion
};
