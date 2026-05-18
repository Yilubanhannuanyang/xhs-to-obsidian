/**
 * 从小红书笔记页提取标题、正文，并转为 Markdown
 */

function getNoteId() {
  const match = location.pathname.match(
    /\/(?:explore|discovery\/item)\/([a-zA-Z0-9]+)/
  );
  return match ? match[1] : null;
}

function textOf(el) {
  if (!el) return "";
  return (el.innerText || el.textContent || "").trim();
}

function extractFromMeta() {
  const ogTitle = document.querySelector('meta[property="og:title"]');
  const ogDesc = document.querySelector('meta[property="og:description"]');
  const title = ogTitle?.content?.trim() || "";
  const desc = ogDesc?.content?.trim() || "";
  if (title || desc) return { title, body: desc };
  return null;
}

function extractFromInitialState() {
  const scripts = document.querySelectorAll("script");
  for (const script of scripts) {
    const text = script.textContent || "";
    if (!text.includes("noteDetailMap") && !text.includes("__INITIAL_STATE__")) {
      continue;
    }
    try {
      const stateMatch = text.match(
        /window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?:<\/script>|$)/
      );
      if (!stateMatch) continue;
      const state = JSON.parse(stateMatch[1]);
      const noteMap =
        state?.note?.noteDetailMap ||
        state?.note?.firstNoteId ||
        state?.noteDetailMap;
      if (!noteMap || typeof noteMap !== "object") continue;

      const noteId = getNoteId();
      const entry =
        (noteId && noteMap[noteId]) ||
        Object.values(noteMap).find((n) => n?.note) ||
        Object.values(noteMap)[0];
      const note = entry?.note || entry;
      if (!note) continue;

      const title = (note.title || note.display_title || "").trim();
      const body = (note.desc || note.description || note.content || "").trim();
      const author =
        note.user?.nickname ||
        note.user?.nickName ||
        note.author?.nickname ||
        "";
      const images = (note.imageList || note.images || [])
        .map((img) => img.urlDefault || img.url || img.infoList?.[0]?.url)
        .filter(Boolean);

      if (title || body) {
        return { title, body, author, images };
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function extractFromDom() {
  const titleSelectors = [
    "#detail-title",
    ".note-detail-title",
    ".title",
    "h1",
    '[class*="note"] h1',
    '[class*="title"]',
  ];
  const bodySelectors = [
    "#detail-desc",
    ".note-text",
    ".desc",
    '[class*="desc"]',
    '[class*="content"]',
    "article",
  ];

  let title = "";
  for (const sel of titleSelectors) {
    const el = document.querySelector(sel);
    const t = textOf(el);
    if (t && t.length < 200) {
      title = t;
      break;
    }
  }

  let body = "";
  for (const sel of bodySelectors) {
    const el = document.querySelector(sel);
    const t = textOf(el);
    if (t && t.length > body.length && t !== title) {
      body = t;
    }
  }

  const authorEl = document.querySelector(
    '.username, .author-name, [class*="author"] a, [class*="user-name"]'
  );
  const author = textOf(authorEl);

  const images = [
    ...document.querySelectorAll(
      "#detail-desc img, .note-content img, article img"
    ),
  ]
    .map((img) => img.src || img.getAttribute("data-src"))
    .filter((src) => src && !src.startsWith("data:"));

  return { title, body, author, images: [...new Set(images)] };
}

function escapeMarkdown(text) {
  return text.replace(/([\\`*_{}[\]()#+\-.!|>])/g, "\\$1");
}

function bodyToMarkdownParagraphs(body) {
  if (!body) return "";
  return body
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => escapeMarkdown(line))
    .join("\n\n");
}

function buildMarkdown({ title, body, author, images, url, noteId }) {
  const now = new Date().toISOString().slice(0, 10);
  const safeTitle = title || "未命名笔记";
  const lines = [
    "---",
    `title: "${safeTitle.replace(/"/g, '\\"')}"`,
    `source: "${url}"`,
    noteId ? `xhs_id: "${noteId}"` : null,
    author ? `author: "${author.replace(/"/g, '\\"')}"` : null,
    `date: ${now}`,
    "platform: xiaohongshu",
    "tags:",
    "  - xiaohongshu",
    "  - interview",
    "---",
    "",
    `# ${safeTitle}`,
    "",
  ];

  if (author) {
    lines.push(`> 作者：${author}`, "");
  }

  const paragraphs = bodyToMarkdownParagraphs(body);
  if (paragraphs) {
    lines.push(paragraphs, "");
  }

  if (images && images.length > 0) {
    lines.push("## 图片", "");
    images.forEach((src, i) => {
      lines.push(`![图片${i + 1}](${src})`, "");
    });
  }

  lines.push("---", "", `原文链接：[打开笔记](${url})`);

  return lines.filter((l) => l !== null).join("\n");
}

function extractNote() {
  if (!location.hostname.includes("xiaohongshu.com")) {
    throw new Error("请在小红书笔记详情页使用此插件");
  }

  const noteId = getNoteId();
  const isNotePage =
    noteId ||
    /\/explore\//.test(location.pathname) ||
    /\/discovery\/item\//.test(location.pathname) ||
    document.querySelector("#detail-title, #detail-desc");

  if (!isNotePage) {
    throw new Error("当前页面不是笔记详情页，请先打开一篇笔记");
  }

  const url = location.href.split("?")[0];
  const fromState = extractFromInitialState();
  const fromDom = extractFromDom();
  const fromMeta = extractFromMeta();

  const title =
    fromState?.title || fromDom.title || fromMeta?.title || "未命名笔记";
  const body = fromState?.body || fromDom.body || fromMeta?.body || "";
  const author = fromState?.author || fromDom.author || "";
  const images = [
    ...new Set([...(fromState?.images || []), ...(fromDom.images || [])]),
  ];

  if (!body && !title) {
    throw new Error("未能提取到内容，请等待页面加载完成后再试");
  }

  const markdown = buildMarkdown({
    title,
    body,
    author,
    images,
    url,
    noteId,
  });

  return { title, body, author, markdown, url, noteId };
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === "ping") {
    sendResponse({ ok: true });
    return true;
  }

  if (request.action === "extract") {
    try {
      sendResponse({ success: true, data: extractNote() });
    } catch (err) {
      sendResponse({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  }

  if (request.action === "triggerAutoSave") {
    scheduleAutoSave(0);
    sendResponse({ success: true });
    return true;
  }
});

/* ── 全自动保存（单篇） ── */

let autoSaveTimer = null;
let savingInProgress = false;

function pageKey() {
  return `${location.pathname}|${getNoteId() || ""}`;
}

function isNotePage() {
  const noteId = getNoteId();
  return Boolean(
    noteId ||
      /\/explore\//.test(location.pathname) ||
      /\/discovery\/item\//.test(location.pathname) ||
      document.querySelector("#detail-title, #detail-desc")
  );
}

function showToast(text, type = "ok") {
  const id = "xhs-obsidian-toast";
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("div");
    el.id = id;
    el.style.cssText = [
      "position:fixed",
      "bottom:24px",
      "right:24px",
      "z-index:2147483647",
      "max-width:320px",
      "padding:12px 16px",
      "border-radius:10px",
      "font:13px/1.4 -apple-system,sans-serif",
      "color:#fff",
      "box-shadow:0 4px 20px rgba(0,0,0,.2)",
      "transition:opacity .3s",
    ].join(";");
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.background =
    type === "ok" ? "#0a7a3e" : type === "skip" ? "#666" : "#c41e1e";
  el.style.opacity = "1";
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => {
    el.style.opacity = "0";
  }, 3500);
}

async function getAutoSettings() {
  return chrome.runtime.sendMessage({ action: "getSettings" });
}

async function isBatchActive() {
  try {
    const data = await chrome.runtime.sendMessage({ action: "getBatchState" });
    return Boolean(data?.running);
  } catch {
    return false;
  }
}

function scheduleAutoSave(delayMs) {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => runAutoSave(0), delayMs ?? 0);
}

async function runAutoSave(attempt) {
  const settings = await getAutoSettings();
  if (!settings?.autoSaveEnabled) return;
  if (await isBatchActive()) return;
  if (!isNotePage()) return;
  if (savingInProgress) return;

  try {
    savingInProgress = true;
    const data = extractNote();

    const result = await chrome.runtime.sendMessage({
      action: "saveNote",
      data,
      options: { silent: true },
    });

    if (result?.success) {
      if (result.skipped) {
        showToast("本篇已保存过，已跳过", "skip");
      } else {
        showToast(`已自动保存：${result.vaultPath}`, "ok");
      }
    } else if (result?.error) {
      throw new Error(result.error);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const canRetry =
      attempt < (settings?.maxRetries ?? 5) &&
      (msg.includes("未能提取") || msg.includes("不是笔记"));

    if (canRetry) {
      setTimeout(
        () => runAutoSave(attempt + 1),
        settings?.retryInterval ?? 1500
      );
      return;
    }
    showToast(`自动保存失败：${msg}`, "err");
  } finally {
    savingInProgress = false;
  }
}

function initAutoSave() {
  getAutoSettings().then((settings) => {
    if (!settings?.autoSaveEnabled) return;
    scheduleAutoSave(settings.autoSaveDelay ?? 2500);
  });

  let lastUrl = location.href;
  const onNavigate = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    getAutoSettings().then((s) => {
      if (s?.autoSaveEnabled && !isBatchActive()) {
        scheduleAutoSave(s.autoSaveDelay ?? 2500);
      }
    });
  };

  window.addEventListener("popstate", onNavigate);

  const origPush = history.pushState.bind(history);
  const origReplace = history.replaceState.bind(history);
  history.pushState = (...args) => {
    origPush(...args);
    onNavigate();
  };
  history.replaceState = (...args) => {
    origReplace(...args);
    onNavigate();
  };

  let domTimer = null;
  const domObserver = new MutationObserver(() => {
    if (!document.querySelector("#detail-title, #detail-desc")) return;
    clearTimeout(domTimer);
    domTimer = setTimeout(async () => {
      const s = await getAutoSettings();
      if (s?.autoSaveEnabled && !(await isBatchActive())) {
        scheduleAutoSave(s.autoSaveDelay ?? 2500);
      }
    }, 400);
  });
  domObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

initAutoSave();
