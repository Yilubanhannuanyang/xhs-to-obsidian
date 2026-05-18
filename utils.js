const DEFAULT_API_URL = "http://127.0.0.1:27123";
const DEFAULT_FOLDER = "Interviews/XHS";

const DEFAULT_SETTINGS = {
  apiUrl: DEFAULT_API_URL,
  apiKey: "",
  folderPath: DEFAULT_FOLDER,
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

function sanitizeFileName(name) {
  return (
    name
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "未命名笔记"
  );
}

function buildVaultPath(folder, title, noteId) {
  const base = folder.replace(/^\/+|\/+$/g, "");
  const fileName = noteId
    ? `${sanitizeFileName(title)}-${noteId}`
    : `${sanitizeFileName(title)}-${Date.now()}`;
  return `${base}/${fileName}.md`;
}

function encodeVaultPath(vaultPath) {
  return vaultPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function getSettings() {
  return chrome.storage.sync.get(DEFAULT_SETTINGS);
}

async function wasExported(noteId) {
  if (!noteId) return false;
  const { exportedNoteIds = {} } = await chrome.storage.local.get(
    "exportedNoteIds"
  );
  return Boolean(exportedNoteIds[noteId]);
}

async function markExported(noteId) {
  if (!noteId) return;
  const { exportedNoteIds = {} } = await chrome.storage.local.get(
    "exportedNoteIds"
  );
  exportedNoteIds[noteId] = Date.now();

  const ids = Object.entries(exportedNoteIds);
  if (ids.length > 3000) {
    ids.sort((a, b) => a[1] - b[1]);
    const trimmed = Object.fromEntries(ids.slice(-2000));
    await chrome.storage.local.set({ exportedNoteIds: trimmed });
  } else {
    await chrome.storage.local.set({ exportedNoteIds });
  }
}

async function clearExportedHistory() {
  await chrome.storage.local.remove("exportedNoteIds");
}

async function saveToObsidian(markdown, title, noteId, settings) {
  const apiUrl = (settings.apiUrl || DEFAULT_API_URL).replace(/\/$/, "");
  const apiKey = (settings.apiKey || "").trim();
  const folder = settings.folderPath || DEFAULT_FOLDER;

  if (!apiKey) {
    throw new Error("请先在扩展设置中填写 Obsidian API Key");
  }

  const vaultPath = buildVaultPath(folder, title, noteId);
  const url = `${apiUrl}/vault/${encodeVaultPath(vaultPath)}`;

  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "text/markdown",
    },
    body: markdown,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Obsidian API 错误 (${response.status}): ${errText || response.statusText}`
    );
  }

  return vaultPath;
}
