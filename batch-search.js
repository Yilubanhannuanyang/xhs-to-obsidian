/**
 * 搜索页批量：筛选「公司+岗位+面经」相关帖子，自动点开并保存
 */

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function jitter(ms, ratio = 0.35) {
  const delta = Math.floor(ms * ratio);
  return ms + randomBetween(-delta, delta);
}

/** 小红书风控 / 扫码验证页 */
function isRiskControlPage() {
  const text = (document.body?.innerText || "").slice(0, 4000);
  return (
    /Sorry.*Page.*Isn.*Available/i.test(text) ||
    /请打开小红书.*App.*扫码/i.test(text) ||
    /请打开小红书App扫码/i.test(text) ||
    /页面不存在|访问受限|异常访问|操作频繁|安全验证/i.test(text) ||
    (text.includes("扫码") && text.includes("小红书"))
  );
}

function assertNotBlocked() {
  if (isRiskControlPage()) {
    throw new Error(
      "触发小红书风控（需 App 扫码验证）。请先在浏览器完成验证，并将每批抓取篇数降到 5～10，间隔调大后再试。"
    );
  }
}

function isSearchPage() {
  if (/search_result|\/search\//.test(location.pathname)) return true;
  if (location.search.includes("keyword=")) return true;
  return false;
}

function getSearchKeyword() {
  const params = new URLSearchParams(location.search);
  const fromUrl =
    params.get("keyword") ||
    params.get("q") ||
    params.get("search") ||
    "";
  if (fromUrl) return decodeURIComponent(fromUrl).trim();
  const input = document.querySelector(
    'input[type="search"], input[placeholder*="搜索"], #search-input, [class*="search-input"]'
  );
  return (input?.value || "").trim();
}

function hasMianjingInTitle(title) {
  return /面经|面试经验|面试记录|面试攻略|面试题|技术面|HR面|一面|二面|三面|四面|面经分享|校招面|社招面|秋招面|春招面/.test(
    title
  );
}

const COMPANY_KEYWORDS = [
  "字节跳动", "字节", "腾讯", "阿里", "阿里巴巴", "蚂蚁金服", "蚂蚁",
  "美团", "百度", "华为", "京东", "网易", "快手", "滴滴", "拼多多",
  "小红书", "微软", "谷歌", "亚马逊", "苹果", "Apple", "Google",
  "米哈游", "携程", "B站", "哔哩哔哩", "商汤", "理想", "蔚来", "oppo",
  "vivo", "小米", "顺丰", "中金", "中信", "招行", "工商银行",
];

function normalizeText(text) {
  return (text || "").replace(/\s+/g, "").toLowerCase();
}

function extractCompaniesFromKeyword(keyword) {
  const norm = keyword.replace(/\s+/g, "");
  const found = [];
  const sorted = [...COMPANY_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const company of sorted) {
    if (!norm.includes(company)) continue;
    if (found.some((f) => f.includes(company) || company.includes(f))) continue;
    found.push(company);
  }
  return found;
}

function buildRolePhrases(keyword) {
  const phrases = new Set();
  let roleText = keyword.replace(/\s+/g, "");

  const sortedCompanies = [...COMPANY_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const company of sortedCompanies) {
    if (roleText.includes(company)) {
      roleText = roleText.replace(company, "");
    }
  }
  roleText = roleText.replace(/面经/g, "").trim();

  if (roleText.length >= 2) {
    phrases.add(roleText);
    if (roleText.length >= 3) {
      for (let len = 2; len < roleText.length; len++) {
        phrases.add(roleText.slice(-len));
      }
    }
  }

  keyword.split(/[\s,，、+｜|/]+/).forEach((token) => {
    const clean = token.replace(/面经/g, "").trim();
    if (clean.length < 2) return;
    const isCompany = sortedCompanies.some(
      (c) => clean === c || clean.includes(c) || c.includes(clean)
    );
    if (!isCompany) phrases.add(clean);
  });

  return [...phrases].filter((p) => p.length >= 2);
}

function analyzeSearchKeyword(keyword) {
  const companies = extractCompaniesFromKeyword(keyword);
  const rolePhrases = buildRolePhrases(keyword);
  return {
    companies,
    rolePhrases,
    requireCompany: companies.length > 0,
  };
}

/**
 * 标题需含面经；岗位词命中任一即可（如 运营 或 数据运营）
 * 仅当搜索词含公司名时，才要求标题也含该公司
 */
function isRelevantMianjingTitle(title, keyword) {
  const t = normalizeText(title);
  if (!hasMianjingInTitle(title)) return false;

  const { companies, rolePhrases, requireCompany } = analyzeSearchKeyword(keyword);

  if (requireCompany) {
    const companyOk = companies.some((c) => t.includes(normalizeText(c)));
    if (!companyOk) return false;
  }

  if (rolePhrases.length === 0) return true;

  return rolePhrases.some((p) => t.includes(normalizeText(p)));
}

function findCardTitle(anchor) {
  const card =
    anchor.closest("section") ||
    anchor.closest('[class*="note"]') ||
    anchor.closest('[class*="feed"]') ||
    anchor.closest("li") ||
    anchor.parentElement?.parentElement;

  let best = (anchor.getAttribute("title") || "").trim();

  if (card) {
    const candidates = card.querySelectorAll(
      '[class*="title"], .title, span, a, p'
    );
    for (const node of candidates) {
      const text = (node.innerText || "").trim();
      if (text.length >= 8 && text.length < 120) {
        if (!best || text.length > best.length) best = text;
      }
    }
  }

  if (!best) best = (anchor.innerText || "").trim();
  return best.split("\n")[0].trim();
}

function collectFeedCards() {
  const map = new Map();
  const anchors = document.querySelectorAll(
    'a[href*="/explore/"], a[href*="/discovery/item/"]'
  );

  anchors.forEach((a) => {
    const href = a.getAttribute("href") || "";
    const m = href.match(/\/(?:explore|discovery\/item)\/([a-zA-Z0-9]+)/);
    if (!m) return;

    const noteId = m[1];
    if (map.has(noteId)) return;

    const title = findCardTitle(a);
    if (!title || title.length < 4) return;

    map.set(noteId, {
      noteId,
      title,
      href: href.startsWith("http")
        ? href
        : `https://www.xiaohongshu.com${href}`,
      element: a,
    });
  });

  return [...map.values()];
}

async function scrollFeed(maxScrolls, scrollDelay) {
  const merged = new Map();

  for (let i = 0; i < maxScrolls; i++) {
    assertNotBlocked();
    collectFeedCards().forEach((c) => merged.set(c.noteId, c));
    window.scrollBy({ top: window.innerHeight * 0.6, behavior: "smooth" });
    await sleep(jitter(scrollDelay));
    await sleep(randomBetween(400, 900));
  }

  collectFeedCards().forEach((c) => merged.set(c.noteId, c));
  return [...merged.values()];
}

async function setBatchRunning(running, progress = null) {
  await chrome.runtime.sendMessage({
    action: "setBatchState",
    running,
    progress,
  });
}

async function isBatchRunning() {
  const data = await chrome.runtime.sendMessage({ action: "getBatchState" });
  return Boolean(data?.running);
}

function updateBatchPanel(text, running) {
  let panel = document.getElementById("xhs-batch-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "xhs-batch-panel";
    panel.style.cssText = [
      "position:fixed",
      "top:72px",
      "right:16px",
      "z-index:2147483646",
      "width:280px",
      "padding:14px 16px",
      "border-radius:12px",
      "background:#1a1a1ae6",
      "color:#fff",
      "font:12px/1.5 -apple-system,sans-serif",
      "box-shadow:0 8px 32px rgba(0,0,0,.35)",
    ].join(";");
    document.body.appendChild(panel);
  }
  panel.innerHTML = `
    <div style="font-weight:600;margin-bottom:8px;color:#ff6b7a">面经批量抓取</div>
    <p style="white-space:pre-wrap;margin:0">${text}</p>
    ${
      running
        ? `<button id="xhs-batch-stop" style="margin-top:10px;width:100%;padding:8px;border:none;border-radius:6px;background:#ff2442;color:#fff;cursor:pointer">停止</button>`
        : ""
    }
  `;
  document.getElementById("xhs-batch-stop")?.addEventListener("click", stopBatch);
}

let batchAbort = false;

async function stopBatch() {
  batchAbort = true;
  await setBatchRunning(false, null);
  updateBatchPanel("已停止批量抓取", false);
  showToast("批量抓取已停止", "skip");
}

async function waitForNoteDetail(timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (batchAbort) return false;
    if (
      document.querySelector("#detail-desc, #detail-title") ||
      getNoteId()
    ) {
      await sleep(600);
      return true;
    }
    await sleep(300);
  }
  return false;
}

async function closeNoteDetail(searchPageUrl) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const closeBtn = document.querySelector(
      '.close-circle, .close-box, [class*="close-wrapper"] button, [aria-label="关闭"], [class*="Close"], svg[class*="close"]'
    );
    if (closeBtn) {
      closeBtn.click();
      await sleep(jitter(700));
    }

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
      })
    );
    await sleep(jitter(500));

    if (
      !document.querySelector("#detail-desc, #detail-title") &&
      !getNoteId()
    ) {
      return;
    }
  }

  if (
    searchPageUrl &&
    getNoteId() &&
    location.href.split("?")[0] !== searchPageUrl.split("?")[0]
  ) {
    location.replace(searchPageUrl);
    await sleep(jitter(2000));
  }
}

async function saveCurrentNote(retries = 5, searchKeyword = "") {
  const settings = await getAutoSettings();

  for (let i = 0; i < retries; i++) {
    if (batchAbort) return { success: false, error: "aborted" };

    try {
      const data = extractNote();
      if (searchKeyword) {
        data.markdown = data.markdown.replace(
          "platform: xiaohongshu",
          `platform: xiaohongshu\nsearch_keyword: "${searchKeyword.replace(/"/g, '\\"')}"`
        );
      }
      const result = await chrome.runtime.sendMessage({
        action: "saveNote",
        data,
        options: { silent: true },
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (i < retries - 1 && msg.includes("未能提取")) {
        await sleep(settings?.retryInterval ?? 1500);
        continue;
      }
      return { success: false, error: msg };
    }
  }
  return { success: false, error: "提取超时" };
}

async function openCard(card) {
  assertNotBlocked();
  card.element.scrollIntoView({ behavior: "smooth", block: "center" });
  await sleep(jitter(800));
  card.element.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, view: window })
  );
  await sleep(jitter(600));
}

async function finishBatch(progress) {
  await setBatchRunning(false, progress);
}

async function runBatchSearch(options = {}) {
  if (!isSearchPage() && !location.hostname.includes("xiaohongshu.com")) {
    throw new Error("请在小红书搜索结果页使用此功能");
  }

  assertNotBlocked();

  const settings = await getAutoSettings();
  const keyword = (options.keyword || getSearchKeyword() || "").trim();
  if (!keyword) {
    throw new Error("未检测到搜索关键词，请先在搜索栏搜索后再开始");
  }

  const searchPageUrl = location.href;
  batchAbort = false;
  await setBatchRunning(true, { phase: "collecting", keyword });

  updateBatchPanel(
    `正在扫描搜索结果…\n关键词：${keyword}\n请保持本标签页在前台`,
    true
  );
  showToast(`开始批量抓取：${keyword}`, "ok");

  const maxScrolls = options.maxScrolls ?? settings.batchMaxScrolls ?? 4;
  const scrollDelay = options.scrollDelay ?? settings.batchScrollDelay ?? 2800;
  const maxNotes = options.maxNotes ?? settings.batchMaxNotes ?? 12;
  const betweenDelay = options.betweenDelay ?? settings.batchBetweenDelay ?? 4500;

  let cards = await scrollFeed(maxScrolls, scrollDelay);
  let matched = cards.filter((c) => isRelevantMianjingTitle(c.title, keyword));

  if (matched.length === 0) {
    const errMsg = `未找到匹配帖子。已扫描 ${cards.length} 条`;
    updateBatchPanel(`未找到符合规则的帖子\n${errMsg}`, false);
    throw new Error(errMsg);
  }

  matched = matched.slice(0, maxNotes);

  let saved = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < matched.length; i++) {
    if (batchAbort) break;
    assertNotBlocked();

    const card = matched[i];
    const progress = {
      phase: "processing",
      keyword,
      current: i + 1,
      total: matched.length,
      title: card.title,
    };
    await setBatchRunning(true, progress);
    updateBatchPanel(
      `处理中 ${i + 1}/${matched.length}\n${card.title.slice(0, 40)}…`,
      true
    );

    try {
      await openCard(card);
      const loaded = await waitForNoteDetail();
      if (!loaded) {
        failed++;
        continue;
      }

      const isVideoNote = document.querySelector("video, [class*='video-player']");
      const saveDelay = isVideoNote
        ? (settings?.autoSaveDelay ?? 2500) + 2000
        : (settings?.autoSaveDelay ?? 2500);
      await sleep(saveDelay);
      const result = await saveCurrentNote(
        settings?.maxRetries ?? 5,
        keyword
      );

      if (result?.success) {
        if (result.skipped) skipped++;
        else saved++;
        showToast(
          result.skipped
            ? `跳过：${card.title.slice(0, 20)}…`
            : `已保存 ${saved} 篇`,
          result.skipped ? "skip" : "ok"
        );
      } else {
        failed++;
        console.warn("[xhs-batch] save failed:", card.title, result?.error);
      }
    } catch (e) {
      failed++;
      console.warn("[xhs-batch] card error:", e);
    }

    await closeNoteDetail(searchPageUrl);
    await sleep(jitter(betweenDelay));
  }

  const summary = `完成：保存 ${saved}，跳过 ${skipped}，失败 ${failed}\n匹配 ${matched.length} 条 / 扫描 ${cards.length} 条`;
  updateBatchPanel(summary, false);
  showToast(summary.replace("\n", " "), "ok");

  return { saved, skipped, failed, matched: matched.length, scanned: cards.length };
}

async function runBatchSearchAsync(options) {
  try {
    const data = await runBatchSearch(options);
    await finishBatch({ phase: "done", result: data, summary: "抓取完成" });
    chrome.runtime.sendMessage({
      action: "batchFinished",
      data,
    }).catch(() => {});
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    updateBatchPanel(`批量失败\n${error}`, false);
    showToast(error, "err");
    await finishBatch({ phase: "error", error });
    chrome.runtime.sendMessage({
      action: "batchFinished",
      error,
    }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === "startBatchSearch") {
    (async () => {
      if (await isBatchRunning()) {
        sendResponse({ success: false, error: "已有批量任务在运行" });
        return;
      }
      runBatchSearchAsync(request.options || {});
      sendResponse({ success: true, started: true });
    })();
    return true;
  }

  if (request.action === "stopBatchSearch") {
    stopBatch().then(() => sendResponse({ success: true }));
    return true;
  }

  if (request.action === "getBatchStatus") {
    chrome.runtime
      .sendMessage({ action: "getBatchState" })
      .then((data) =>
        sendResponse({
          running: Boolean(data?.running),
          progress: data?.progress,
        })
      )
      .catch(() => sendResponse({ running: false, progress: null }));
    return true;
  }

  if (request.action === "previewBatchMatches") {
    try {
      assertNotBlocked();
      const keyword = (request.keyword || getSearchKeyword() || "").trim();
      const cards = collectFeedCards();
      const matched = cards.filter((c) =>
        isRelevantMianjingTitle(c.title, keyword)
      );
      sendResponse({
        success: true,
        keyword,
        scanned: cards.length,
        matched: matched.map((c) => ({ noteId: c.noteId, title: c.title })),
      });
    } catch (err) {
      sendResponse({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  }
});

async function tryAutoStartBatch() {
  const settings = await getAutoSettings();
  if (!settings?.batchAutoStartOnSearch) return;
  if (!isSearchPage()) return;
  if (await isBatchRunning()) return;

  const keyword = getSearchKeyword();
  if (!keyword) return;

  await sleep(2000);
  if (await isBatchRunning()) return;

  runBatchSearch({ keyword }).catch((err) => {
    showToast(`自动批量失败：${err.message}`, "err");
  });
}

function initBatchSearch() {
  if (isSearchPage()) {
    tryAutoStartBatch();
  }

  let lastUrl = location.href;
  const checkSearchNav = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (isSearchPage()) tryAutoStartBatch();
  };

  window.addEventListener("popstate", checkSearchNav);
  const origPush = history.pushState.bind(history);
  history.pushState = (...args) => {
    origPush(...args);
    checkSearchNav();
  };
}

initBatchSearch();
