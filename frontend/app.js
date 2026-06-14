const state = {
  authMode: "login",
  token: localStorage.getItem("converterToken") || "",
  user: null,
  formats: null,
  currentFile: null,
  latestConversion: null
};

const refs = {
  appPanel: document.getElementById("appPanel"),
  authForm: document.getElementById("authForm"),
  authPanel: document.getElementById("authPanel"),
  authSubmit: document.getElementById("authSubmit"),
  authTitle: document.getElementById("authTitle"),
  clearFileButton: document.getElementById("clearFileButton"),
  convertButton: document.getElementById("convertButton"),
  downloadLatestButton: document.getElementById("downloadLatestButton"),
  dropZone: document.getElementById("dropZone"),
  emailInput: document.getElementById("emailInput"),
  fileInput: document.getElementById("fileInput"),
  fileMeta: document.getElementById("fileMeta"),
  fileName: document.getElementById("fileName"),
  fileRow: document.getElementById("fileRow"),
  formatSummary: document.getElementById("formatSummary"),
  historyList: document.getElementById("historyList"),
  loginTab: document.getElementById("loginTab"),
  passwordInput: document.getElementById("passwordInput"),
  progressFill: document.getElementById("progressFill"),
  readyBox: document.getElementById("readyBox"),
  readyMeta: document.getElementById("readyMeta"),
  readyTitle: document.getElementById("readyTitle"),
  refreshHistoryButton: document.getElementById("refreshHistoryButton"),
  registerTab: document.getElementById("registerTab"),
  sessionBar: document.getElementById("sessionBar"),
  stepProcess: document.getElementById("stepProcess"),
  stepReady: document.getElementById("stepReady"),
  stepUpload: document.getElementById("stepUpload"),
  targetSelect: document.getElementById("targetSelect"),
  toast: document.getElementById("toast"),
  uploadLimitText: document.getElementById("uploadLimitText")
};

function showToast(message) {
  refs.toast.textContent = message;
  refs.toast.classList.remove("hidden");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => refs.toast.classList.add("hidden"), 3600);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function getExtension(filename) {
  return (filename.split(".").pop() || "").toLowerCase();
}

function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  return fetch(path, { ...options, headers });
}

async function readJsonResponse(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "Request failed.");
  }
  return payload;
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isLogin = mode === "login";
  refs.authTitle.textContent = isLogin ? "Sign in" : "Create account";
  refs.authSubmit.textContent = isLogin ? "Sign in" : "Create account";
  refs.loginTab.classList.toggle("active", isLogin);
  refs.registerTab.classList.toggle("active", !isLogin);
  refs.passwordInput.autocomplete = isLogin ? "current-password" : "new-password";
}

function setSession() {
  refs.sessionBar.replaceChildren();

  if (!state.user) {
    const label = document.createElement("span");
    label.className = "session-email";
    label.textContent = "Not signed in";
    refs.sessionBar.append(label);
    return;
  }

  const email = document.createElement("span");
  email.className = "session-email";
  email.textContent = state.user.email;

  const logout = document.createElement("button");
      logout.className = "quiet-button";
      logout.type = "button";
      logout.textContent = "Logout";
  logout.addEventListener("click", async () => {
    if (state.token) {
      await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    }
    state.token = "";
    state.user = null;
    localStorage.removeItem("converterToken");
    renderAuthState();
  });

  refs.sessionBar.append(email, logout);
}

function renderAuthState() {
  const signedIn = Boolean(state.user);
  refs.authPanel.classList.toggle("hidden", signedIn);
  refs.appPanel.classList.toggle("hidden", !signedIn);
  setSession();
  if (signedIn) {
    loadHistory();
  }
}

function resetProgress() {
  refs.progressFill.style.width = "0%";
  for (const item of [refs.stepUpload, refs.stepProcess, refs.stepReady]) {
    item.classList.remove("active", "done");
  }
}

function setProgress(stage, percent) {
  const width = Math.max(0, Math.min(100, percent));
  refs.progressFill.style.width = `${width}%`;
  const order = ["upload", "process", "ready"];
  const activeIndex = order.indexOf(stage);
  for (const [index, item] of [refs.stepUpload, refs.stepProcess, refs.stepReady].entries()) {
    item.classList.toggle("done", activeIndex > index);
    item.classList.toggle("active", activeIndex === index);
  }
}

function updateTargetOptions() {
  refs.targetSelect.replaceChildren();

  if (!state.currentFile || !state.formats) {
    refs.targetSelect.disabled = true;
    refs.targetSelect.append(new Option("Choose a file first", ""));
    refs.convertButton.disabled = true;
    return;
  }

  const ext = getExtension(state.currentFile.name);
  const targets = state.formats.targets[ext] || [];
  if (!targets.length) {
    refs.targetSelect.disabled = true;
    refs.targetSelect.append(new Option("Unsupported file type", ""));
    refs.convertButton.disabled = true;
    return;
  }

  for (const target of targets) {
    refs.targetSelect.append(new Option(target.toUpperCase(), target));
  }
  refs.targetSelect.disabled = false;
  refs.convertButton.disabled = false;
}

function setFile(file) {
  state.currentFile = file;
  refs.readyBox.classList.add("hidden");
  resetProgress();

  if (!file) {
    refs.fileRow.classList.add("hidden");
    refs.fileInput.value = "";
    updateTargetOptions();
    return;
  }

  const maxBytes = (state.formats?.maxUploadMb || 15) * 1024 * 1024;
  if (file.size > maxBytes) {
    showToast(`File must be ${state.formats.maxUploadMb} MB or smaller.`);
    setFile(null);
    return;
  }

  refs.fileName.textContent = file.name;
  refs.fileMeta.textContent = `${formatBytes(file.size)} . ${getExtension(file.name).toUpperCase()}`;
  refs.fileRow.classList.remove("hidden");
  updateTargetOptions();
}

function renderFormatSummary() {
  if (!state.formats) return;
  refs.uploadLimitText.textContent = `Maximum ${state.formats.maxUploadMb} MB`;
  refs.formatSummary.textContent = "PDF, DOCX, TXT, JPG, JPEG, PNG";
}

async function loadFormats() {
  const response = await fetch("/api/formats");
  state.formats = await readJsonResponse(response);
  renderFormatSummary();
  updateTargetOptions();
}

async function submitAuth(event) {
  event.preventDefault();
  refs.authSubmit.disabled = true;

  try {
    const response = await fetch(`/api/auth/${state.authMode === "login" ? "login" : "register"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: refs.emailInput.value,
        password: refs.passwordInput.value
      })
    });
    const payload = await readJsonResponse(response);
    state.token = payload.token;
    state.user = payload.user;
    localStorage.setItem("converterToken", state.token);
    refs.authForm.reset();
    renderAuthState();
    showToast(state.authMode === "login" ? "Signed in." : "Account created.");
  } catch (error) {
    showToast(error.message);
  } finally {
    refs.authSubmit.disabled = false;
  }
}

function convertSelectedFile() {
  if (!state.currentFile || !refs.targetSelect.value) return;

  const formData = new FormData();
  formData.append("file", state.currentFile);
  formData.append("targetFormat", refs.targetSelect.value);

  refs.convertButton.disabled = true;
  refs.readyBox.classList.add("hidden");
  setProgress("upload", 8);

  const request = new XMLHttpRequest();
  request.open("POST", "/api/convert");
  request.setRequestHeader("Authorization", `Bearer ${state.token}`);

  request.upload.onprogress = (event) => {
    if (!event.lengthComputable) return;
    const percent = 8 + (event.loaded / event.total) * 55;
    setProgress("upload", percent);
  };

  request.upload.onload = () => {
    setProgress("process", 72);
  };

  request.onload = async () => {
    refs.convertButton.disabled = false;
    let payload = {};
    try {
      payload = JSON.parse(request.responseText || "{}");
    } catch {
      showToast("Conversion finished with an unreadable response.");
      return;
    }

    if (request.status >= 200 && request.status < 300) {
      state.latestConversion = payload.conversion;
      setProgress("ready", 100);
      refs.readyTitle.textContent = payload.conversion.outputName;
      refs.readyMeta.textContent = `Expires ${new Date(payload.conversion.expiresAt).toLocaleTimeString()}`;
      refs.readyBox.classList.remove("hidden");
      await loadHistory();
      showToast("Conversion ready.");
      return;
    }

    resetProgress();
    showToast(payload.error || "Conversion failed.");
    await loadHistory();
  };

  request.onerror = () => {
    refs.convertButton.disabled = false;
    resetProgress();
    showToast("Network error during upload.");
  };

  request.send(formData);
}

async function downloadConversion(conversion) {
  if (!conversion?.downloadable) {
    showToast("This converted file is no longer available.");
    await loadHistory();
    return;
  }

  const downloadUrl = `/api/conversions/${conversion.id}/download`;
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = conversion.outputName || "converted-file";
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  showToast("Download started. If it does not save here, open the app in Chrome or Edge.");
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function renderHistory(conversions) {
  refs.historyList.replaceChildren();
  if (!conversions.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No conversions yet.";
    refs.historyList.append(empty);
    return;
  }

  for (const conversion of conversions) {
    const item = document.createElement("article");
    item.className = "history-item";

    const main = document.createElement("div");
    main.className = "history-main";

    const name = document.createElement("div");
    name.className = "history-name";
    name.textContent = conversion.originalName;

    const meta = document.createElement("div");
    meta.className = "history-meta";
    const route = document.createElement("span");
    route.textContent = `${conversion.sourceFormat.toUpperCase()} -> ${conversion.targetFormat.toUpperCase()}`;
    const createdAt = document.createElement("span");
    createdAt.textContent = formatDate(conversion.createdAt);
    meta.append(route, createdAt);

    const status = document.createElement("span");
    status.className = `history-status ${conversion.status}`;
    status.textContent = conversion.status;

    main.append(name, meta, status);

    const action = document.createElement("button");
    action.className = conversion.downloadable ? "primary-button" : "quiet-button";
    action.type = "button";
    action.textContent = conversion.downloadable ? "Download" : "Unavailable";
    action.disabled = !conversion.downloadable;
    action.addEventListener("click", () => downloadConversion(conversion));

    item.append(main, action);
    refs.historyList.append(item);
  }
}

async function loadHistory() {
  if (!state.user) return;
  try {
    const response = await apiFetch("/api/conversions");
    const payload = await readJsonResponse(response);
    renderHistory(payload.conversions);
  } catch (error) {
    showToast(error.message);
  }
}

async function restoreSession() {
  if (!state.token) {
    renderAuthState();
    return;
  }

  try {
    const response = await apiFetch("/api/auth/me");
    const payload = await readJsonResponse(response);
    state.user = payload.user;
  } catch {
    state.token = "";
    localStorage.removeItem("converterToken");
  }
  renderAuthState();
}

function bindEvents() {
  refs.loginTab.addEventListener("click", () => setAuthMode("login"));
  refs.registerTab.addEventListener("click", () => setAuthMode("register"));
  refs.authForm.addEventListener("submit", submitAuth);
  refs.refreshHistoryButton.addEventListener("click", loadHistory);
  refs.convertButton.addEventListener("click", convertSelectedFile);
  refs.clearFileButton.addEventListener("click", () => setFile(null));
  refs.downloadLatestButton.addEventListener("click", () => {
    if (state.latestConversion) downloadConversion(state.latestConversion);
  });

  refs.dropZone.addEventListener("click", () => refs.fileInput.click());
  refs.dropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") refs.fileInput.click();
  });
  refs.dropZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    refs.dropZone.classList.add("dragging");
  });
  refs.dropZone.addEventListener("dragleave", () => refs.dropZone.classList.remove("dragging"));
  refs.dropZone.addEventListener("drop", (event) => {
    event.preventDefault();
    refs.dropZone.classList.remove("dragging");
    const [file] = event.dataTransfer.files;
    if (file) setFile(file);
  });
  refs.fileInput.addEventListener("change", () => {
    const [file] = refs.fileInput.files;
    if (file) setFile(file);
  });
}

async function init() {
  bindEvents();
  setAuthMode("login");
  resetProgress();
  await loadFormats();
  await restoreSession();
}

init().catch((error) => showToast(error.message));
