importScripts("utils.js");

let batchState = { running: false, progress: null, tabId: null };

async function loadBatchState() {
  const data = await chrome.storage.local.get([
    "batchRunning",
    "batchProgress",
  ]);
  batchState.running = Boolean(data.batchRunning);
  batchState.progress = data.batchProgress || null;
}

loadBatchState();

async function setBatchState(running, progress = null, tabId = null) {
  batchState.running = running;
  batchState.progress = progress;
  if (tabId !== null) batchState.tabId = tabId;
  await chrome.storage.local.set({
    batchRunning: running,
    batchProgress: progress,
    batchTabId: batchState.tabId,
  });
}

async function notify(title, message, isError = false) {
  const settings = await getSettings();
  if (!settings.showNotifications) return;

  await chrome.notifications.create({
    type: "basic",
    title,
    message: message.slice(0, 240),
    priority: isError ? 2 : 1,
  });
}

async function handleSaveNote(data, options = {}) {
  const settings = await getSettings();
  const { noteId, title, markdown } = data;

  if (!settings.apiKey?.trim()) {
    throw new Error("请先在扩展设置中填写 Obsidian API Key");
  }

  if (settings.skipDuplicates && !options.force && (await wasExported(noteId))) {
    return { success: true, skipped: true, reason: "duplicate", noteId };
  }

  const vaultPath = await saveToObsidian(markdown, title, noteId, settings);
  await markExported(noteId);

  if (!options.silent) {
    await notify("已保存到 Obsidian", vaultPath);
  }

  return { success: true, vaultPath, noteId };
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === "saveNote") {
    handleSaveNote(request.data, request.options || {})
      .then((result) => sendResponse(result))
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        if (!request.options?.silent) {
          notify("保存失败", message, true);
        }
        sendResponse({ success: false, error: message });
      });
    return true;
  }

  if (request.action === "getSettings") {
    getSettings().then(sendResponse);
    return true;
  }

  if (request.action === "clearHistory") {
    clearExportedHistory().then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === "setBatchState") {
    setBatchState(request.running, request.progress ?? null)
      .then(() => sendResponse({ success: true }))
      .catch((err) =>
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    return true;
  }

  if (request.action === "getBatchState") {
    sendResponse({
      running: batchState.running,
      progress: batchState.progress,
      tabId: batchState.tabId,
    });
    return true;
  }

  if (request.action === "batchFinished") {
    getSettings().then((settings) => {
      if (!settings.showNotifications) return;
      if (request.error) {
        notify("批量抓取失败", request.error, true);
      } else if (request.data) {
        const d = request.data;
        notify(
          "批量抓取完成",
          `保存 ${d.saved}，跳过 ${d.skipped}，失败 ${d.failed}`,
          false
        );
      }
    });
    return false;
  }

  if (request.action === "startBatchOnTab") {
    const { tabId, options } = request;
    setBatchState(true, { phase: "starting", keyword: options?.keyword }, tabId)
      .then(() =>
        chrome.tabs.sendMessage(tabId, {
          action: "startBatchSearch",
          options: options || {},
        })
      )
      .then((res) => sendResponse(res))
      .catch((err) => {
        setBatchState(false, {
          phase: "error",
          error: err instanceof Error ? err.message : String(err),
        });
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }
});
