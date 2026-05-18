/**
 * 从小红书笔记页提取标题、正文、图文与视频，并转为 Markdown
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

function normalizeMediaUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  let url = raw.trim().replace(/\\u002F/g, "/").replace(/\\\//g, "/");
  if (!url) return "";
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("/")) return `https://www.xiaohongshu.com${url}`;
  return url;
}

function collectUrlsFromValue(value, bucket, depth = 0) {
  if (depth > 8 || value == null) return;
  if (typeof value === "string") {
    const u = normalizeMediaUrl(value);
    if (!u) return;
    if (/\.(mp4|m3u8|mov|webm)(\?|$)/i.test(u) || u.includes("/stream/")) {
      bucket.videos.push(u);
    } else if (
      /\.(jpg|jpeg|png|gif|webp|bmp|heic|avif)(\?|$)/i.test(u) ||
      /sns-webpic|xhscdn|ci\.xiaohongshu/i.test(u)
    ) {
      bucket.images.push(u);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectUrlsFromValue(item, bucket, depth + 1));
    return;
  }
  if (typeof value === "object") {
    Object.values(value).forEach((v) =>
      collectUrlsFromValue(v, bucket, depth + 1)
    );
  }
}

function extractImageUrlsFromItem(img) {
  const urls = [];
  if (!img) return urls;
  const candidates = [
    img.urlDefault,
    img.url,
    img.urlPre,
    img.original,
    img.picUrl,
    img.cover?.urlDefault,
    img.cover?.url,
  ];
  if (Array.isArray(img.infoList)) {
    img.infoList.forEach((info) => {
      candidates.push(info?.url, info?.urlDefault, info?.imageScene);
    });
  }
  candidates.forEach((c) => {
    const u = normalizeMediaUrl(c);
    if (u) urls.push(u);
  });
  return urls;
}

function extractVideoUrlsFromNote(note) {
  const videos = [];
  if (!note) return videos;

  const push = (v) => {
    const u = normalizeMediaUrl(v);
    if (u) videos.push(u);
  };

  const video = note.video || note.videoInfo || {};
  push(video.url);
  push(video.media?.url);
  push(video.consumer?.originVideoKey);

  const stream = video.media?.stream || video.stream;
  if (stream) {
    ["h264", "h265", "av1"].forEach((codec) => {
      const list = stream[codec];
      if (!Array.isArray(list)) return;
      list.forEach((item) => {
        push(item.masterUrl);
        push(item.backupUrls?.[0]);
        push(item.url);
      });
    });
  }

  if (Array.isArray(note.videoList)) {
    note.videoList.forEach((v) => extractVideoUrlsFromNote({ video: v }).forEach(push));
  }

  return videos;
}

function detectNoteType(note, images, videos) {
  const type = (note?.type || note?.noteType || "").toLowerCase();
  if (type === "video" || videos.length > 0) return "video";
  if (images.length > 0) return "image_text";
  return "text";
}

function parseInitialStateJson() {
  const markers = [
    "window.__INITIAL_STATE__",
    "window.__INITIAL_SSR_STATE__",
  ];

  for (const script of document.querySelectorAll("script")) {
    const text = script.textContent || "";
    if (!text.includes("noteDetailMap") && !markers.some((m) => text.includes(m))) {
      continue;
    }

    for (const marker of markers) {
      const idx = text.indexOf(marker);
      if (idx === -1) continue;
      const braceStart = text.indexOf("{", idx);
      if (braceStart === -1) continue;

      let depth = 0;
      for (let i = braceStart; i < text.length; i++) {
        const ch = text[i];
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(text.slice(braceStart, i + 1));
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  return null;
}

function getNoteFromState(state) {
  if (!state) return null;

  const noteMap = state?.note?.noteDetailMap || state?.noteDetailMap;
  if (noteMap && typeof noteMap === "object") {
    const noteId = getNoteId();
    const entry =
      (noteId && noteMap[noteId]) ||
      Object.values(noteMap).find((n) => n?.note) ||
      Object.values(noteMap)[0];
    if (entry?.note || entry) return entry?.note || entry;
  }

  const noteView = state?.NoteView?.noteInfo || state?.note?.note;
  if (noteView) return noteView;

  return null;
}

function extractFromMeta() {
  const ogTitle = document.querySelector('meta[property="og:title"]');
  const ogDesc = document.querySelector('meta[property="og:description"]');
  const ogImage = document.querySelector('meta[property="og:image"]');
  const ogVideo = document.querySelector(
    'meta[property="og:video"], meta[property="og:video:url"]'
  );
  const title = ogTitle?.content?.trim() || "";
  const desc = ogDesc?.content?.trim() || "";
  const images = ogImage?.content ? [normalizeMediaUrl(ogImage.content)] : [];
  const videos = ogVideo?.content ? [normalizeMediaUrl(ogVideo.content)] : [];
  if (title || desc || images.length || videos.length) {
    return { title, body: desc, images, videos };
  }
  return null;
}

function extractFromInitialState() {
  try {
    const state = parseInitialStateJson();
    const note = getNoteFromState(state);
    if (!note) return null;

    const title = (note.title || note.display_title || "").trim();
    const body = (note.desc || note.description || note.content || "").trim();
    const author =
      note.user?.nickname ||
      note.user?.nickName ||
      note.author?.nickname ||
      "";

    const images = [];
    (note.imageList || note.images || []).forEach((img) => {
      extractImageUrlsFromItem(img).forEach((u) => images.push(u));
    });

    if (note.cover?.url || note.cover?.urlDefault) {
      images.push(normalizeMediaUrl(note.cover.url || note.cover.urlDefault));
    }

    const videos = extractVideoUrlsFromNote(note);

    const mediaBucket = { images: [], videos: [] };
    collectUrlsFromValue(note.video, mediaBucket);
    videos.push(...mediaBucket.videos);
    images.push(...mediaBucket.images);

    const noteType = detectNoteType(note, images, videos);

    if (title || body || images.length || videos.length) {
      return {
        title,
        body,
        author,
        images: [...new Set(images.filter(Boolean))],
        videos: [...new Set(videos.filter(Boolean))],
        noteType,
      };
    }
  } catch {
    /* ignore */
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

  const imageSelectors = [
    "#detail-desc img",
    ".note-content img",
    "article img",
    ".swiper-slide img",
    '[class*="carousel"] img',
    '[class*="slider"] img',
    '[class*="note"] img',
    '[class*="media"] img',
    "img[src*='sns-webpic']",
    "img[src*='xhscdn']",
  ];
  const images = [];
  imageSelectors.forEach((sel) => {
    document.querySelectorAll(sel).forEach((img) => {
      [
        img.currentSrc,
        img.src,
        img.getAttribute("data-src"),
        img.getAttribute("data-original"),
      ].forEach((s) => {
        const u = normalizeMediaUrl(s);
        if (u && !u.startsWith("data:")) images.push(u);
      });
    });
  });

  const videos = [];
  document
    .querySelectorAll(
      "video source[src], video[src], [class*='video'] video source, [class*='video'] video"
    )
    .forEach((el) => {
      const u = normalizeMediaUrl(el.src || el.getAttribute("src"));
      if (u) videos.push(u);
    });

  const bgEls = document.querySelectorAll(
    '[style*="background-image"], [class*="cover"]'
  );
  bgEls.forEach((el) => {
    const style = el.getAttribute("style") || "";
    const m = style.match(/url\(["']?([^"')]+)["']?\)/);
    if (m?.[1]) {
      const u = normalizeMediaUrl(m[1]);
      if (u && !u.includes(".mp4")) images.push(u);
    }
  });

  const noteType = detectNoteType(null, images, videos);

  return {
    title,
    body,
    author,
    images: [...new Set(images)],
    videos: [...new Set(videos)],
    noteType,
  };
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

const NOTE_TYPE_LABELS = {
  video: "视频",
  image_text: "图文",
  text: "文字",
};

function buildMarkdown({
  title,
  body,
  author,
  images,
  videos,
  noteType,
  url,
  noteId,
}) {
  const now = new Date().toISOString().slice(0, 10);
  const safeTitle = title || "未命名笔记";
  const type = noteType || detectNoteType(null, images || [], videos || []);
  const typeLabel = NOTE_TYPE_LABELS[type] || "笔记";

  const lines = [
    "---",
    `title: "${safeTitle.replace(/"/g, '\\"')}"`,
    `source: "${url}"`,
    noteId ? `xhs_id: "${noteId}"` : null,
    author ? `author: "${author.replace(/"/g, '\\"')}"` : null,
    `note_type: ${type}`,
    `date: ${now}`,
    "platform: xiaohongshu",
    "tags:",
    "  - xiaohongshu",
    "  - interview",
    images?.length ? `image_count: ${images.length}` : null,
    videos?.length ? `video_count: ${videos.length}` : null,
    "---",
    "",
    `# ${safeTitle}`,
    "",
    `> 笔记类型：**${typeLabel}**`,
    "",
  ];

  if (author) {
    lines.push(`> 作者：${author}`, "");
  }

  const paragraphs = bodyToMarkdownParagraphs(body);
  if (paragraphs) {
    lines.push("## 正文", "", paragraphs, "");
  }

  if (videos && videos.length > 0) {
    lines.push("## 视频", "");
    const primaryVideo = videos[0];
    const cover = images?.[0];
    lines.push(
      `[▶ 点击播放 / 下载视频](${primaryVideo})`,
      "",
      "> 说明：视频链接来自小红书 CDN，可能有时效。若无法播放，请用下方原文链接在手机 App 中打开。",
      ""
    );
    if (cover) {
      lines.push("### 视频封面", "", `![视频封面](${cover})`, "");
    }
    if (videos.length > 1) {
      lines.push("### 备用视频地址", "");
      videos.forEach((v, i) => {
        lines.push(`${i + 1}. [视频流 ${i + 1}](${v})`);
      });
      lines.push("");
    }
    lines.push("```text", primaryVideo, "```", "");
  }

  const galleryImages =
    type === "video" && images?.length > 1 ? images.slice(1) : images || [];

  if (galleryImages.length > 0) {
    lines.push("## 图片", "");
    if (type === "image_text") {
      lines.push(
        "> 图文笔记：以下为提取到的图片（Obsidian 需联网显示；可配合「Local Images」等插件下载到本地）。",
        ""
      );
    }
    galleryImages.forEach((src, i) => {
      lines.push(`![图片${i + 1}](${src})`, "");
    });
  }

  if (type === "video" && images?.length === 1 && !galleryImages.length) {
    lines.push("## 图片", "", `![封面](${images[0]})`, "");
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
    ...new Set([
      ...(fromState?.images || []),
      ...(fromDom.images || []),
      ...(fromMeta?.images || []),
    ]),
  ].filter(Boolean);

  const videos = [
    ...new Set([
      ...(fromState?.videos || []),
      ...(fromDom.videos || []),
      ...(fromMeta?.videos || []),
    ]),
  ].filter(Boolean);

  const noteType =
    fromState?.noteType ||
    fromDom.noteType ||
    detectNoteType(null, images, videos);

  const hasContent =
    body || title || images.length > 0 || videos.length > 0;

  if (!hasContent) {
    throw new Error("未能提取到内容，请等待页面加载完成后再试");
  }

  const markdown = buildMarkdown({
    title,
    body,
    author,
    images,
    videos,
    noteType,
    url,
    noteId,
  });

  return {
    title,
    body,
    author,
    images,
    videos,
    noteType,
    markdown,
    url,
    noteId,
  };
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
