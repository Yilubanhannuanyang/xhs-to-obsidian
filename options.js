const DEFAULT_SETTINGS = {
  apiUrl: "http://127.0.0.1:27123",
  apiKey: "",
  folderPath: "Interviews/XHS",
  autoSaveEnabled: true,
  autoSaveDelay: 2500,
  skipDuplicates: true,
  maxRetries: 5,
  retryInterval: 1500,
  showNotifications: true,
  batchAutoStartOnSearch: false,
  batchMaxScrolls: 4,
  batchScrollDelay: 2800,
  batchMaxNotes: 12,
  batchBetweenDelay: 4500,
};

const textFields = [
  "apiUrl",
  "apiKey",
  "folderPath",
  "autoSaveDelay",
  "maxRetries",
  "retryInterval",
  "batchMaxScrolls",
  "batchScrollDelay",
  "batchMaxNotes",
  "batchBetweenDelay",
];

const checkboxes = [
  "autoSaveEnabled",
  "skipDuplicates",
  "showNotifications",
  "batchAutoStartOnSearch",
];

const statusEl = document.getElementById("status");

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = `status ${isError ? "err" : ""}`.trim();
}

async function load() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  textFields.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = stored[id];
  });
  checkboxes.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(stored[id]);
  });
}

async function save() {
  const data = { ...DEFAULT_SETTINGS };
  textFields.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    data[id] =
      el.type === "number" ? Number(el.value) : el.value.trim();
  });
  checkboxes.forEach((id) => {
    const el = document.getElementById(id);
    if (el) data[id] = el.checked;
  });
  await chrome.storage.sync.set(data);
  setStatus("设置已保存");
}

document.getElementById("saveBtn").addEventListener("click", save);

document.getElementById("clearHistoryBtn").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ action: "clearHistory" });
  setStatus("导出记录已清除");
});

load();
