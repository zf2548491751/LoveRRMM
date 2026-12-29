import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import Parser from "rss-parser";
import { EVENING_SOURCES, MORNING_SOURCES } from "./digest-sources.mjs";

// ---------- 本地 .env.local 加载（不覆盖已有环境变量，不打印密钥） ----------
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env) && m[2]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

// ---------- CLI 参数与时段判定 ----------
const args = process.argv.slice(2);
const DRY_RUN =
  args.includes("--dry-run") || process.env.DIGEST_DRY_RUN === "true";
const FORCE = args.includes("--force") || process.env.DIGEST_FORCE === "true";
const FETCH_ONLY = args.includes("--fetch-only");
const rawSlotArg =
  args.find((a) => a.startsWith("--slot="))?.split("=")[1] ??
  process.env.DIGEST_SLOT ??
  "";

function getShanghaiNow() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    year: Number(parts.year),
    month: parts.month,
    day: parts.day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function resolveSlot(shanghaiNow) {
  const normalized = rawSlotArg.trim().toLowerCase();
  if (normalized === "morning" || normalized === "evening") {
    return normalized;
  }
  if (normalized && normalized !== "auto") {
    console.error(`[Error] 无效的 --slot 参数: ${rawSlotArg}（可选 morning / evening / auto）`);
    process.exit(1);
  }
  return shanghaiNow.hour < 14 ? "morning" : "evening";
}

// ---------- 环境变量 ----------
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUSHPLUS_TOKEN = process.env.PUSHPLUS_TOKEN;
const DIGEST_PUSHPLUS_TOPIC = process.env.DIGEST_PUSHPLUS_TOPIC?.trim() || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";

const FETCH_TIMEOUT_MS = 8000;
const MAX_SUMMARY_LEN = 250;
const MAX_CANDIDATES = 50;
const MIN_CANDIDATES = 5;
const DEFAULT_UA =
  "Mozilla/5.0 (compatible; CoupleSpaceDigest/1.0; +https://github.com/zf2548491751/LoveRRMM)";
const WIKI_UA =
  "CoupleSpaceDigest/1.0 (https://github.com/zf2548491751/LoveRRMM)";

const TRACKING_PARAMS = new Set([
  "spm",
  "from",
  "ref",
  "ref_src",
  "fbclid",
  "gclid",
  "source",
  "feature",
  "mkt_tok",
  "igshid",
  "ncid",
  "ocid",
  "sr_share",
  "at_medium",
  "at_campaign",
]);

const rssParser = new Parser({
  customFields: {
    item: [
      ["content:encoded", "contentEncoded"],
      ["summary", "summary"],
      ["description", "description"],
    ],
  },
});

// ---------- 工具函数 ----------
function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    });
}

function cleanText(raw, maxLen = MAX_SUMMARY_LEN) {
  if (!raw || typeof raw !== "string") return "";
  const stripped = decodeEntities(
    raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length <= maxLen) return stripped;
  return `${stripped.slice(0, maxLen).trim()}…`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl).trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    for (const key of [...u.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
        u.searchParams.delete(key);
      }
    }
    const sorted = [...u.searchParams.entries()].sort(([a], [b]) =>
      a.localeCompare(b)
    );
    u.search = "";
    for (const [k, v] of sorted) u.searchParams.append(k, v);
    let out = u.toString();
    if (out.endsWith("/") && u.pathname !== "/") {
      out = out.slice(0, -1);
    }
    return out;
  } catch {
    return null;
  }
}

function sha256(str) {
  return crypto.createHash("sha256").update(str).digest("hex");
}

function isWithinMaxAge(publishedAt, maxAgeHours, nowMs) {
  if (maxAgeHours == null) return true;
  if (!publishedAt) return true;
  const ts = new Date(publishedAt).getTime();
  if (Number.isNaN(ts)) return true;
  return nowMs - ts <= maxAgeHours * 3600 * 1000;
}

function normalizeTitleKey(title) {
  return String(title ?? "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

// ---------- Supabase 客户端（兼容 Node 18 / 22） ----------
function createSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    realtime: { transport: globalThis.WebSocket ?? class {} },
    global: {
      fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(10000) }),
    },
  });
}

// ---------- 信息源抓取 ----------
async function fetchTextWithTimeout(url, headers = {}) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.8",
      ...headers,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  return await res.text();
}

async function fetchRssSource(source, nowMs) {
  const xml = await fetchTextWithTimeout(source.url);
  const feed = await rssParser.parseString(xml);
  const items = [];
  for (const entry of feed.items ?? []) {
    if (items.length >= source.maxItems) break;
    const rawLink = entry.link || entry.guid;
    const url = normalizeUrl(rawLink);
    const title = cleanText(entry.title, 160);
    if (!url || !title) continue;
    const publishedAt = entry.isoDate || entry.pubDate || null;
    if (!isWithinMaxAge(publishedAt, source.maxAgeHours, nowMs)) continue;
    const rawSummary =
      entry.contentSnippet ||
      entry.summary ||
      entry.description ||
      entry.contentEncoded ||
      entry.content ||
      "";
    items.push({
      sourceId: source.id,
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      url,
      urlHash: sha256(url),
      summary: cleanText(rawSummary, MAX_SUMMARY_LEN),
      publishedAt,
    });
  }
  return items;
}

async function fetchHnSource(source, nowMs) {
  const idsText = await fetchTextWithTimeout(source.url, {
    Accept: "application/json",
  });
  const ids = JSON.parse(idsText);
  if (!Array.isArray(ids)) throw new Error("HN API 返回格式异常");
  const targetIds = ids.slice(0, 25);
  const settled = await Promise.allSettled(
    targetIds.map(async (id) => {
      const text = await fetchTextWithTimeout(
        `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
        { Accept: "application/json" }
      );
      return JSON.parse(text);
    })
  );
  const items = [];
  for (const r of settled) {
    if (items.length >= source.maxItems) break;
    if (r.status !== "fulfilled" || !r.value) continue;
    const entry = r.value;
    if (entry.type !== "story" || !entry.url || !entry.title) continue;
    const url = normalizeUrl(entry.url);
    if (!url) continue;
    const publishedAt = entry.time
      ? new Date(entry.time * 1000).toISOString()
      : null;
    if (!isWithinMaxAge(publishedAt, source.maxAgeHours, nowMs)) continue;
    items.push({
      sourceId: source.id,
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title: cleanText(entry.title, 160),
      url,
      urlHash: sha256(url),
      summary: cleanText(
        `Hacker News 热门讨论（热度 ${entry.score ?? 0}，评论 ${entry.descendants ?? 0}）`,
        MAX_SUMMARY_LEN
      ),
      publishedAt,
    });
  }
  return items;
}

async function fetchWikiSource(source, shanghaiNow) {
  const url = source.url
    .replace("{MM}", shanghaiNow.month)
    .replace("{DD}", shanghaiNow.day);
  const text = await fetchTextWithTimeout(url, {
    "User-Agent": WIKI_UA,
    Accept: "application/json",
  });
  const data = JSON.parse(text);
  const selected = Array.isArray(data?.selected) ? data.selected : [];
  const items = [];
  for (const ev of selected) {
    if (items.length >= source.maxItems) break;
    const firstPage = ev?.pages?.[0];
    const pageUrl =
      firstPage?.content_urls?.desktop?.page ||
      firstPage?.content_urls?.mobile?.page;
    const normUrl = normalizeUrl(pageUrl);
    if (!normUrl || !ev?.text) continue;
    const yearLabel = ev.year ? `${ev.year}年` : "历史上的今天";
    const title = cleanText(`${yearLabel}：${ev.text}`, 160);
    const extract = cleanText(firstPage?.extract || ev.text, MAX_SUMMARY_LEN);
    items.push({
      sourceId: source.id,
      sourceName: source.name,
      categoryHint: source.categoryHint,
      title,
      url: normUrl,
      urlHash: sha256(normUrl),
      summary: extract,
      publishedAt: null,
    });
  }
  return items;
}

async function fetchAllSources(sources, shanghaiNow) {
  const nowMs = Date.now();
  const tasks = sources.map((source) => {
    if (source.type === "hn") return fetchHnSource(source, nowMs);
    if (source.type === "wiki") return fetchWikiSource(source, shanghaiNow);
    return fetchRssSource(source, nowMs);
  });
  const settled = await Promise.allSettled(tasks);
  const report = [];
  const allItems = [];
  settled.forEach((result, idx) => {
    const source = sources[idx];
    if (result.status === "fulfilled") {
      const count = result.value.length;
      console.log(`[Fetch OK] ${source.name} (${source.id}): ${count} 条`);
      report.push({ source, ok: true, count, error: null });
      allItems.push(...result.value);
    } else {
      const reason =
        result.reason?.name === "TimeoutError"
          ? `超时 (>${FETCH_TIMEOUT_MS}ms)`
          : result.reason?.message || String(result.reason);
      console.warn(`[Fetch FAIL] ${source.name} (${source.id}): ${reason}`);
      report.push({ source, ok: false, count: 0, error: reason });
    }
  });
  return { report, allItems };
}

// ---------- 第一层去重 + 均衡采样 ----------
async function loadRecentHistory(supabase) {
  if (!supabase) {
    console.warn("[Warn] 未配置 Supabase，去重历史降级为空数组");
    return { recentUrlHashes: new Set(), recentTopics: [] };
  }
  try {
    const sevenDaysAgo = new Date(
      Date.now() - 7 * 24 * 3600 * 1000
    ).toISOString();
    const threeDaysAgoMs = Date.now() - 3 * 24 * 3600 * 1000;
    const { data, error } = await supabase
      .from("digest_items")
      .select("url_hash, title, topic_tag, created_at")
      .gte("created_at", sevenDaysAgo)
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      throw new Error(error.message);
    }
    const recentUrlHashes = new Set();
    const recentTopics = [];
    for (const row of data ?? []) {
      if (row.url_hash) recentUrlHashes.add(row.url_hash);
      const ts = new Date(row.created_at).getTime();
      if (!Number.isNaN(ts) && ts >= threeDaysAgoMs) {
        recentTopics.push({
          title: row.title || "",
          topic_tag: row.topic_tag || "",
        });
      }
    }
    return { recentUrlHashes, recentTopics };
  } catch (err) {
    if (DRY_RUN) {
      console.warn(
        `[Warn] dry-run 读取去重历史失败（将按空历史继续）: ${err.message}`
      );
      return { recentUrlHashes: new Set(), recentTopics: [] };
    }
    throw err;
  }
}

function dedupeAndSample(rawItems, recentUrlHashes, recentTopics) {
  const seenHashes = new Set(recentUrlHashes);
  const seenTitles = new Set(
    recentTopics.map((t) => normalizeTitleKey(t.title)).filter(Boolean)
  );
  const buckets = new Map();

  for (const item of rawItems) {
    const titleKey = normalizeTitleKey(item.title);
    if (seenHashes.has(item.urlHash)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;
    seenHashes.add(item.urlHash);
    if (titleKey) seenTitles.add(titleKey);
    if (!buckets.has(item.sourceId)) buckets.set(item.sourceId, []);
    buckets.get(item.sourceId).push(item);
  }

  // 按源轮询均衡采样，避免高频源霸榜
  const selected = [];
  const queues = [...buckets.values()];
  let round = 0;
  while (selected.length < MAX_CANDIDATES) {
    let added = false;
    for (const q of queues) {
      if (round < q.length) {
        selected.push(q[round]);
        added = true;
        if (selected.length >= MAX_CANDIDATES) break;
      }
    }
    if (!added) break;
    round += 1;
  }

  return selected.map((item, idx) => ({
    ...item,
    candidate_id: idx + 1,
  }));
}

// ---------- DeepSeek 主编筛选 + 第二层语义去重 ----------
function buildPrompt(slot, shanghaiNow, candidates, recentTopics) {
  const isMorning = slot === "morning";
  const slotTitle = isMorning ? "早报（看世界 & 拓视野）" : "晚报（看人间 & 破壁垒）";
  const roleDesc = isMorning
    ? "挑选 5-6 条最有价值的资讯，尽量覆盖：世界要闻、科技/AI 前沿、商业趋势，帮读者跳出信息茧房了解今天全球在发生什么。"
    : "挑选 5-6 条最有启发性的内容，尽量覆盖：大众文化/社会议题、跨界科学/历史冷知识、有趣产品或深度阅读，适合睡前轻松拓展认知。";
  const closingDesc = isMorning
    ? '文末附带「今日一词」：`closing_title` 填 "今日一词"，`closing_note` 用 2 句话解释一个来自当天热点或跨学科的新鲜概念/术语。'
    : '文末附带「今晚聊天引子」：`closing_title` 填 "今晚聊天引子"，`closing_note` 给出 1 个温暖有趣、适合情侣之间睡前聊 5 分钟的开放式问题。';

  const blacklist =
    recentTopics.length > 0
      ? recentTopics
          .map((t, i) => `${i + 1}. ${t.title}${t.topic_tag ? ` [话题:${t.topic_tag}]` : ""}`)
          .join("\n")
      : "（近 3 天暂无已推送记录）";

  const candidateText = candidates
    .map(
      (c) =>
        `[${c.candidate_id}] 来源：${c.sourceName} | 建议板块：${c.categoryHint}\n标题：${c.title}\n摘要：${c.summary || "（无摘要）"}`
    )
    .join("\n\n");

  const systemPrompt = `你是一份温暖克制、反信息茧房的双刊简报主编，为情侣读者撰写每日${slotTitle}。
请严格输出合法的 JSON 对象，不要包含任何 Markdown 代码块标记或额外说明。`;

  const userPrompt = `今天是北京时间 ${shanghaiNow.dateStr}。
任务要求：
1. ${roleDesc}
2. 严禁与下方「近 3 天已推黑名单」发生主题或事件重复（包括同一事件的换皮报道/不同媒体转述）。
3. 剔除标题党、纯娱乐八卦、低质情绪宣泄、软文广告。
4. 英文候选必须改写为自然流畅、克制准确的简体中文，不要机翻腔。
5. **防幻觉红线**：只允许引用下方候选列表中的数字 \`candidate_id\`，禁止自己编造或输出任何 URL。同一 \`candidate_id\` 只能出现一次。
6. 尽量保持来源和板块多元，不要连续挑同一来源的多条内容。
7. ${closingDesc}

输出 JSON 结构必须严格为：
{
  "headline": "一句话概括本期总标题（12-22字，温暖清晰不标题党）",
  "items": [
    {
      "candidate_id": 1,
      "category": "板块短标签（如 世界要闻 / 科技前沿 / 商业趋势 / 跨界科学 / 历史冷知识 / 文化观察 / 深度阅读）",
      "title": "精炼中文标题（14-28字）",
      "summary": "两句核心事实，客观克制（50-100字）",
      "why_it_matters": "一句‘为什么值得了解’（20-45字）",
      "topic_tag": "2-6字短话题标签，用于后续语义去重"
    }
  ],
  "closing_title": "${isMorning ? "今日一词" : "今晚聊天引子"}",
  "closing_note": "收尾内容正文"
}

【近 3 天已推黑名单】
${blacklist}

【候选资讯列表（共 ${candidates.length} 条）】
${candidateText}`;

  return { systemPrompt, userPrompt };
}

function validateAndHydrate(parsed, candidates) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("DeepSeek 返回非对象 JSON");
  }
  const candidateMap = new Map(candidates.map((c) => [c.candidate_id, c]));
  const usedIds = new Set();
  const hydratedItems = [];

  for (const raw of Array.isArray(parsed.items) ? parsed.items : []) {
    const cid = Number(raw?.candidate_id);
    if (!Number.isInteger(cid) || usedIds.has(cid)) continue;
    const origin = candidateMap.get(cid);
    if (!origin) continue;
    const title = cleanText(raw.title, 80);
    const summary = cleanText(raw.summary, 220);
    if (!title || !summary) continue;
    usedIds.add(cid);
    hydratedItems.push({
      candidate_id: cid,
      category: cleanText(raw.category || origin.categoryHint, 16) || "精选",
      title,
      summary,
      why_it_matters: cleanText(raw.why_it_matters || "", 120),
      topic_tag: cleanText(raw.topic_tag || "", 24),
      url: origin.url,
      url_hash: origin.urlHash,
      source_name: origin.sourceName,
    });
  }

  if (hydratedItems.length < 3) {
    throw new Error(`有效回填条目过少（仅 ${hydratedItems.length} 条）`);
  }

  return {
    headline: cleanText(parsed.headline || "今日反茧房精选简报", 60),
    items: hydratedItems.slice(0, 6),
    closing_title: cleanText(parsed.closing_title || "今日寄语", 24),
    closing_note: cleanText(parsed.closing_note || "", 260),
  };
}

async function callDeepSeekEditor(slot, shanghaiNow, candidates, recentTopics) {
  if (!DEEPSEEK_API_KEY) {
    throw new Error("缺少环境变量 DEEPSEEK_API_KEY");
  }
  const { systemPrompt, userPrompt } = buildPrompt(
    slot,
    shanghaiNow,
    candidates,
    recentTopics
  );

  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify({
          model: DEEPSEEK_MODEL,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          response_format: { type: "json_object" },
          temperature: 0.4,
        }),
        signal: AbortSignal.timeout(60000),
      });

      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`DeepSeek HTTP ${res.status}: ${rawText.slice(0, 200)}`);
      }
      const data = JSON.parse(rawText);
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new Error("DeepSeek 响应内容为空");
      const parsed = JSON.parse(
        content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim()
      );
      return validateAndHydrate(parsed, candidates);
    } catch (err) {
      lastErr = err;
      console.warn(
        `[Warn] DeepSeek 主编筛选第 ${attempt} 次失败: ${err.message}`
      );
    }
  }
  throw lastErr;
}

// ---------- 微信 HTML 排版 ----------
function renderDigestHtml(digest, slot, shanghaiNow) {
  const isMorning = slot === "morning";
  const badge = isMorning ? "☀️ 早刊 · 看世界" : "🌙 晚刊 · 看人间";

  const cardsHtml = digest.items
    .map(
      (item, idx) => `
      <div style="background:#ffffff;border:1px solid #f5e6d8;border-radius:12px;padding:14px 16px;margin-bottom:12px;">
        <div style="margin-bottom:6px;">
          <span style="display:inline-block;background:#ffe4e6;color:#f43f5e;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;">${escapeHtml(item.category)}</span>
          <span style="font-size:11px;color:#a8a29e;margin-left:6px;">0${idx + 1} · ${escapeHtml(item.source_name)}</span>
        </div>
        <div style="font-size:15px;font-weight:700;color:#292524;line-height:1.45;margin-bottom:6px;">${escapeHtml(item.title)}</div>
        <div style="font-size:13px;color:#44403c;line-height:1.65;margin-bottom:6px;">${escapeHtml(item.summary)}</div>
        ${
          item.why_it_matters
            ? `<div style="font-size:12px;color:#78716c;background:#fffbf5;border-left:3px solid #fda4af;padding:6px 10px;border-radius:4px;margin-bottom:8px;line-height:1.55;">💡 <b>为什么值得了解：</b>${escapeHtml(item.why_it_matters)}</div>`
            : ""
        }
        <div style="font-size:12px;">
          <a href="${escapeHtml(item.url)}" target="_blank" style="color:#f43f5e;text-decoration:none;font-weight:500;">阅读原文 →</a>
        </div>
      </div>`
    )
    .join("\n");

  const closingHtml = digest.closing_note
    ? `
      <div style="background:linear-gradient(135deg,#fff1f2,#fffbf5);border:1px solid #fecdd3;border-radius:12px;padding:14px 16px;margin-top:16px;">
        <div style="font-size:13px;font-weight:700;color:#f43f5e;margin-bottom:6px;">✨ ${escapeHtml(digest.closing_title)}</div>
        <div style="font-size:13px;color:#44403c;line-height:1.7;">${escapeHtml(digest.closing_note)}</div>
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:12px;background:#fffbf5;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;color:#44403c;">
  <div style="max-width:600px;margin:0 auto;">
    <div style="background:#ffffff;border:1px solid #fecdd3;border-radius:14px;padding:16px 18px;margin-bottom:14px;">
      <div style="font-size:12px;font-weight:600;color:#f43f5e;letter-spacing:0.5px;">${badge} · ${escapeHtml(shanghaiNow.dateStr)}</div>
      <div style="font-size:18px;font-weight:700;color:#1c1917;line-height:1.4;margin-top:6px;">${escapeHtml(digest.headline)}</div>
    </div>
    ${cardsHtml}
    ${closingHtml}
    <div style="text-align:center;font-size:11px;color:#a8a29e;margin-top:18px;">Couple Space · 每日反茧房双刊（共 ${digest.items.length} 条）</div>
  </div>
</body>
</html>`;
}

function renderDigestPlainText(digest, slot, shanghaiNow) {
  const label = slot === "morning" ? "早刊" : "晚刊";
  const lines = [
    `【${label} · ${shanghaiNow.dateStr}】${digest.headline}`,
    "",
  ];
  digest.items.forEach((item, idx) => {
    lines.push(`${idx + 1}. [${item.category}] ${item.title}（${item.source_name}）`);
    lines.push(`   ${item.summary}`);
    if (item.why_it_matters) lines.push(`   💡 ${item.why_it_matters}`);
    lines.push(`   链接：${item.url}`);
    lines.push("");
  });
  if (digest.closing_note) {
    lines.push(`✨ ${digest.closing_title}：${digest.closing_note}`);
  }
  return lines.join("\n");
}

// ---------- PushPlus 推送 ----------
async function sendPushPlus({ title, content }) {
  if (!PUSHPLUS_TOKEN) {
    throw new Error("缺少环境变量 PUSHPLUS_TOKEN");
  }
  const payload = {
    token: PUSHPLUS_TOKEN,
    title,
    content,
    template: "html",
  };
  if (DIGEST_PUSHPLUS_TOPIC) {
    payload.topic = DIGEST_PUSHPLUS_TOPIC;
  }
  const res = await fetch("https://www.pushplus.plus/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (!res.ok || data.code !== 200) {
    throw new Error(`PushPlus API error: ${JSON.stringify(data)}`);
  }
  return data;
}

// ---------- 主流程 ----------
async function main() {
  const shanghaiNow = getShanghaiNow();
  const slot = resolveSlot(shanghaiNow);
  const sources = slot === "morning" ? MORNING_SOURCES : EVENING_SOURCES;

  console.log(
    `[Info] 日期(Asia/Shanghai)=${shanghaiNow.dateStr} ${String(shanghaiNow.hour).padStart(2, "0")}:${String(shanghaiNow.minute).padStart(2, "0")} | slot=${slot} | dryRun=${DRY_RUN} | force=${FORCE} | fetchOnly=${FETCH_ONLY}`
  );

  const supabase = FETCH_ONLY ? null : createSupabaseAdmin();

  // 幂等检查
  if (!FETCH_ONLY && !DRY_RUN && !FORCE) {
    if (!supabase) {
      throw new Error(
        "缺少环境变量 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY"
      );
    }
    const { data: existing, error } = await supabase
      .from("digest_runs")
      .select("id, created_at")
      .eq("digest_date", shanghaiNow.dateStr)
      .eq("slot", slot)
      .maybeSingle();

    if (error) {
      throw new Error(`幂等检查查询 digest_runs 失败: ${error.message}`);
    }
    if (existing) {
      console.log(
        `[Skip] ${shanghaiNow.dateStr} (${slot}) 已存在推送记录（run_id=${existing.id}），正常退出。`
      );
      return;
    }
  }

  // 并行抓取
  const { report, allItems } = await fetchAllSources(sources, shanghaiNow);
  const okCount = report.filter((r) => r.ok).length;
  console.log(
    `[Summary] ${slot} 源池：${okCount}/${report.length} 个源成功，共抓取有效条目 ${allItems.length} 条`
  );

  if (FETCH_ONLY) {
    if (allItems.length < MIN_CANDIDATES) {
      console.error(
        `[Error] 有效候选不足（${allItems.length} < ${MIN_CANDIDATES}）`
      );
      process.exit(1);
    }
    return;
  }

  if (allItems.length < MIN_CANDIDATES) {
    throw new Error(
      `有效候选条目不足（仅 ${allItems.length} 条，至少需要 ${MIN_CANDIDATES} 条）`
    );
  }

  // 第一层去重
  const { recentUrlHashes, recentTopics } = await loadRecentHistory(supabase);
  const candidates = dedupeAndSample(allItems, recentUrlHashes, recentTopics);
  console.log(
    `[Dedupe] 历史 url_hash=${recentUrlHashes.size} 条，近3天话题=${recentTopics.length} 条，进入 DeepSeek 筛选候选=${candidates.length} 条`
  );

  if (candidates.length < MIN_CANDIDATES) {
    throw new Error(
      `去重后候选不足（仅 ${candidates.length} 条，至少需要 ${MIN_CANDIDATES} 条）`
    );
  }

  // 第二层去重 + DeepSeek 筛选
  const digest = await callDeepSeekEditor(
    slot,
    shanghaiNow,
    candidates,
    recentTopics
  );
  const html = renderDigestHtml(digest, slot, shanghaiNow);
  const pushTitle = `${slot === "morning" ? "早刊" : "晚刊"}｜${digest.headline}`;

  if (DRY_RUN) {
    console.log("\n================ DRY-RUN 简报预览 ================");
    console.log(renderDigestPlainText(digest, slot, shanghaiNow));
    console.log("==================================================");
    const previewPath = path.resolve("tmp-digest-preview.html");
    fs.writeFileSync(previewPath, html, "utf8");
    console.log(`[Dry-run] 已生成 HTML 预览文件: ${previewPath}`);
    return;
  }

  // 正式推送（先推送成功，再落库）
  await sendPushPlus({ title: pushTitle, content: html });
  console.log(`[Sent] ${pushTitle}`);

  if (!supabase) {
    throw new Error(
      "推送已成功，但缺少 Supabase 密钥无法落库（请检查环境变量）"
    );
  }

  const { data: runRow, error: runError } = await supabase
    .from("digest_runs")
    .upsert(
      {
        digest_date: shanghaiNow.dateStr,
        slot,
        headline: digest.headline,
        closing_note: digest.closing_note,
        raw_payload: {
          ...digest,
          slot,
          digest_date: shanghaiNow.dateStr,
          model: DEEPSEEK_MODEL,
        },
      },
      { onConflict: "digest_date,slot" }
    )
    .select("id")
    .single();

  if (runError) {
    throw new Error(`写入 digest_runs 失败: ${runError.message}`);
  }

  if (FORCE) {
    const { error: delErr } = await supabase
      .from("digest_items")
      .delete()
      .eq("run_id", runRow.id);
    if (delErr) {
      throw new Error(`--force 清理旧 digest_items 失败: ${delErr.message}`);
    }
  }

  const itemsPayload = digest.items.map((item) => ({
    run_id: runRow.id,
    slot,
    category: item.category,
    title: item.title,
    url: item.url,
    url_hash: item.url_hash,
    topic_tag: item.topic_tag || null,
    source_name: item.source_name,
    summary: item.summary,
    why_it_matters: item.why_it_matters || null,
  }));

  const { error: itemsError } = await supabase
    .from("digest_items")
    .insert(itemsPayload);

  if (itemsError) {
    throw new Error(`写入 digest_items 失败: ${itemsError.message}`);
  }

  console.log(
    `[Saved] run_id=${runRow.id}, digest_items 写入 ${itemsPayload.length} 条`
  );
}

main().catch((err) => {
  console.error("Daily digest script failed:", err);
  process.exit(1);
});
