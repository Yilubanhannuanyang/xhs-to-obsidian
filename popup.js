const DEFAULT_API_URL = "http://127.0.0.1:27123";
const DEFAULT_FOLDER = "Interviews/XHS";

const apiUrlInput = document.getElementById("apiUrl");
const apiKeyInput = document.getElementById("apiKey");
const folderPathInput = document.getElementById("folderPath");
const searchKeywordInput = document.getElementById("searchKeyword");
const autoSaveCheckbox = document.getElementById("autoSaveEnabled");
const batchAutoStartCheckbox = document.getElementById("batchAutoStart");
const exportBtn = document.getElementById("exportBtn");
const previewBtn = document.getElementById("previewBtn");
const batchStartBtn = document.getElementById("batchStartBtn");
const batchStopBtn = document.getElementById("batchStopBtn");
const statusEl = document.getElementById("status");

let keywordSaveTimer = null;

function setStatus(message, type = "") {
  statusEl.textContent = message;
  statusEl.className = `status ${type}`.trim();
}

async function loadSettings() {
  const stored = await chrome.storage.sync.get({
    apiUrl: DEFAULT_API_URL,
    apiKey: "",
    folderPath: DEFAULT_FOLDER,
    autoSaveEnabled: true,
    batchAutoStartOnSearch: false,
    lastSearchKeyword: "",
    lastStatusMessage: "",
    lastStatusType: "",
  });
  apiUrlInput.value = stored.apiUrl;
  apiKeyInput.value = stored.apiKey;
  folderPathInput.value = stored.folderPath;
  if (searchKeywordInput) searchKeywordInput.value = stored.lastSearchKeyword || "";
  if (autoSaveCheckbox) autoSaveCheckbox.checked = stored.autoSaveEnabled;
  if (batchAutoStartCheckbox) {
    batchAutoStartCheckbox.checked = stored.batchAutoStartOnSearch;
  }
  if (stored.lastStatusMessage) {
    setStatus(stored.lastStatusMessage, stored.lastStatusType || "");
  }
}

async function saveSettings() {
  await chrome.storage.sync.set({
    apiUrl: apiUrlInput.value.trim() || DEFAULT_API_URL,
    apiKey: apiKeyInput.value.trim(),
    folderPath: folderPathInput.value.trim() || DEFAULT_FOLDER,
    autoSaveEnabled: autoSaveCheckbox?.checked ?? true,
    batchAutoStartOnSearch: batchAutoStartCheckbox?.checked ?? false,
    lastSearchKeyword: searchKeywordInput?.value.trim() || "",
  });
}

function saveKeywordDebounced() {
  clearTimeout(keywordSaveTimer);
  keywordSaveTimer = setTimeout(() => {
    chrome.storage.sync.set({
      lastSearchKeyword: searchKeywordInput?.value.trim() || "",
    });
  }, 300);
}

async function persistStatus(message, type = "") {
  await chrome.storage.sync.set({
    lastStatusMessage: message,
    lastStatusType: type,
  });
}

function setStatusPersist(message, type = "") {
  setStatus(message, type);
  persistStatus(message, type);
}

async function getActiveXhsTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("无法获取当前标签页");
  if (!tab.url?.includes("xiaohongshu.com")) {
    throw new Error("请先打开小红书页面");
  }
  return tab;
}

async function ensureContentScripts(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: "ping" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js", "batch-search.js"],
    });
  }
}

async function sendToTab(tabId, message) {
  await ensureContentScripts(tabId);
  return chrome.tabs.sendMessage(tabId, message);
}

function getKeyword() {
  return searchKeywordInput?.value.trim() || "";
}

function waitMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function pollBatchUntilDone() {
  const maxMs = 45 * 60 * 1000;
  const start = Date.now();

  while (Date.now() - start < maxMs) {
    const state = await chrome.runtime.sendMessage({ action: "getBatchState" });

    if (state?.running) {
      const p = state.progress;
      if (p?.phase === "processing") {
        setStatus(
          `处理中 ${p.current}/${p.total}\n${(p.title || "").slice(0, 28)}…`
        );
      } else if (p?.phase === "collecting") {
        setStatus("正在扫描并匹配帖子，请保持标签页在前台…");
      } else {
        setStatus("批量抓取进行中，请勿切换或关闭此标签页…");
      }
      await waitMs(1500);
      continue;
    }

    if (state?.progress?.phase === "error") {
      throw new Error(state.progress.error || "批量抓取失败");
    }
    if (state?.progress?.phase === "done" && state.progress.result) {
      return state.progress.result;
    }
    return null;
  }

  throw new Error("批量抓取超时，请查看页面右上角进度面板");
}

async function updateBatchUi() {
  try {
    const tab = await getActiveXhsTab();
    const status = await sendToTab(tab.id, { action: "getBatchStatus" });
    const running = status?.running;
    if (batchStopBtn) batchStopBtn.hidden = !running;
    if (batchStartBtn) batchStartBtn.disabled = running;
  } catch {
    /* ignore */
  }
}

exportBtn.addEventListener("click", async () => {
  exportBtn.disabled = true;
  setStatusPersist("正在提取并保存…");
  try {
    await saveSettings();
    const tab = await getActiveXhsTab();
    const result = await sendToTab(tab.id, { action: "extract" });
    if (!result?.success) throw new Error(result?.error || "提取失败");

    const saveResult = await chrome.runtime.sendMessage({
      action: "saveNote",
      data: result.data,
    });
    if (!saveResult?.success) throw new Error(saveResult?.error || "保存失败");
    setStatusPersist(
      saveResult.skipped
        ? "本篇已保存过，已跳过"
        : `已保存：${saveResult.vaultPath}`,
      "ok"
    );
  } catch (err) {
    setStatusPersist(err instanceof Error ? err.message : String(err), "err");
  } finally {
    exportBtn.disabled = false;
  }
});

previewBtn?.addEventListener("click", async () => {
  previewBtn.disabled = true;
  setStatusPersist("正在扫描当前页…");
  try {
    await saveSettings();
    const tab = await getActiveXhsTab();
    const result = await sendToTab(tab.id, {
      action: "previewBatchMatches",
      keyword: getKeyword(),
    });
    if (!result?.success) throw new Error(result?.error || "预览失败");

    const list = result.matched
      .slice(0, 8)
      .map((m, i) => `${i + 1}. ${m.title}`)
      .join("\n");
    const more =
      result.matched.length > 8
        ? `\n…还有 ${result.matched.length - 8} 条`
        : "";
    setStatusPersist(
      `关键词「${result.keyword}」\n扫描 ${result.scanned} 条，匹配 ${result.matched.length} 条：\n${list || "（无）"}${more}`,
      result.matched.length ? "ok" : "err"
    );
  } catch (err) {
    setStatusPersist(err instanceof Error ? err.message : String(err), "err");
  } finally {
    previewBtn.disabled = false;
  }
});

batchStartBtn?.addEventListener("click", async () => {
  batchStartBtn.disabled = true;
  if (batchStopBtn) batchStopBtn.hidden = false;
  setStatusPersist("正在启动批量任务…");
  try {
    await saveSettings();
    const tab = await getActiveXhsTab();
    const startRes = await sendToTab(tab.id, {
      action: "startBatchSearch",
      options: { keyword: getKeyword() },
    });

    if (startRes?.error) throw new Error(startRes.error);
    if (!startRes?.started && !startRes?.success) {
      throw new Error(startRes?.error || "无法启动批量任务");
    }

    setStatusPersist(
      "批量已启动：请保持小红书标签页在前台，看页面右上角进度（弹窗可关闭）",
      "ok"
    );

    const d = await pollBatchUntilDone();
    if (d) {
      setStatusPersist(
        `完成：保存 ${d.saved}，跳过 ${d.skipped}，失败 ${d.failed}\n匹配 ${d.matched}/${d.scanned} 条`,
        "ok"
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let hint = msg;
    if (
      msg.includes("back/forward cache") ||
      msg.includes("message channel is closed")
    ) {
      hint =
        "连接已断开（通常因切换标签页或抓取过久）。请刷新小红书页面后重试，并保持该页在前台。";
    }
    setStatusPersist(hint, "err");
  } finally {
    batchStartBtn.disabled = false;
    updateBatchUi();
  }
});

batchStopBtn?.addEventListener("click", async () => {
  try {
    const tab = await getActiveXhsTab();
    await sendToTab(tab.id, { action: "stopBatchSearch" });
    setStatusPersist("已发送停止指令", "ok");
  } catch (err) {
    setStatusPersist(err instanceof Error ? err.message : String(err), "err");
  }
  updateBatchUi();
});

if (searchKeywordInput) {
  searchKeywordInput.addEventListener("input", saveKeywordDebounced);
  searchKeywordInput.addEventListener("blur", () => saveSettings());
}

if (autoSaveCheckbox) {
  autoSaveCheckbox.addEventListener("change", async () => {
    await saveSettings();
    setStatusPersist(autoSaveCheckbox.checked ? "单篇自动保存已开启" : "已关闭", "ok");
  });
}

if (batchAutoStartCheckbox) {
  batchAutoStartCheckbox.addEventListener("change", async () => {
    await saveSettings();
    setStatusPersist(
      batchAutoStartCheckbox.checked
        ? "进入搜索页将自动批量抓取"
        : "搜索页自动批量已关闭",
      "ok"
    );
  });
}

document.getElementById("openOptions")?.addEventListener("click", async (e) => {
  e.preventDefault();
  await saveSettings();
  chrome.runtime.openOptionsPage();
});

loadSettings();
updateBatchUi();
