import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import Parser from "rss-parser";
import {
  EVENING_FALLBACK_SOURCE_IDS,
  EVENING_SOURCES,
  MORNING_SOURCES,
} from "./digest-sources.mjs";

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

const SHANGHAI_TZ = "Asia/Shanghai";

function getShanghaiNow() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHANGHAI_TZ,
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

function formatShanghaiDateTime(input) {
  if (!input) return { full: "", short: "", ts: NaN };
  const date = input instanceof Date ? input : new Date(input);
  const ts = date.getTime();
  if (Number.isNaN(ts)) return { full: "", short: "", ts: NaN };
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHANGHAI_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  return {
    full: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
    short: `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
    ts,
  };
}

function resolveSlot(shanghaiNow) {
  const normalized = rawSlotArg.trim().toLowerCase();
  if (normalized === "morning" || normalized === "evening") {
    return normalized;
  }
  if (normalized && normalized !== "auto") {
    console.error(
      `[Error] 无效的 --slot 参数: ${rawSlotArg}（可选 morning / evening / auto）`
    );
    process.exit(1);
  }
  return shanghaiNow.hour < 14 ? "morning" : "evening";
}

// ---------- 环境变量与常量 ----------
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUSHPLUS_TOKEN = process.env.PUSHPLUS_TOKEN;
const DIGEST_PUSHPLUS_TOPIC = process.env.DIGEST_PUSHPLUS_TOPIC?.trim() || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";

const FETCH_TIMEOUT_MS = 8000;
const MAX_SUMMARY_LEN = 360; // 保留更完整的开头时间线索（不抓正文页面）
const MAX_CANDIDATES = 60;
const MIN_CANDIDATES = 5;
const TARGET_EVENING_MIN = 10;
const RELAXED_MAX_AGE_HOURS = 168;
const DEFAULT_UA =
  "Mozilla/5.0 (compatible; CoupleSpaceDigest/1.0; +https://github.com/zf2548491751/LoveRRMM)";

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
      ["pubDate", "pubDate"],
      ["updated", "updated"],
    ],
  },
});

// ---------- 文本 / URL 工具 ----------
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

function isWithinMaxAge(publishedTs, maxAgeHours, nowMs) {
  if (maxAgeHours == null) return true;
  if (!Number.isFinite(publishedTs)) return true;
  return nowMs - publishedTs <= maxAgeHours * 3600 * 1000;
}

function normalizeTitleKey(title) {
  return String(title ?? "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

// 轻量检测 RSS 标题/摘要中是否含事件时间或统计时段线索（仅用于 fetch-only 统计）
function detectRssEventTimeCue(item) {
  const text = `${item.title} ${item.summary}`;
  const periodPatterns = [
    /20\d{2}年\d{1,2}月(数据|统计|利润|营收|CPI|PPI|销量|增长|下降)?/i,
    /今年前\d+个月|前三季度|上半年|下半年|第[一二三四]季度|Q[1-4]\s*20\d{2}|20\d{2}年至今|截至目前|过去\d+年/i,
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+20\d{2}\b|\bfrom\s+20\d{2}\s+to\s+20\d{2}\b|\bsince\s+20\d{2}\b/i,
  ];
  for (const re of periodPatterns) {
    const m = text.match(re);
    if (m) return { type: "period", cue: m[0] };
  }
  const exactPatterns = [
    /\d{1,2}月\d{1,2}日/,
    /昨日|昨天|前天|今日|今天(早间|上午|下午|晚间|凌晨)|当地时间\d{1,2}日|本周[一二三四五六日天]|上周[一二三四五六日天]/,
    /\b(yesterday|on\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2})\b/i,
  ];
  for (const re of exactPatterns) {
    const m = text.match(re);
    if (m) return { type: "exact", cue: m[0] };
  }
  return { type: "unknown", cue: null };
}

// ---------- 代码层噪声黑名单过滤（晚刊严格执行） ----------
const EVENING_SOURCE_NOISE_RULES = {
  solidot: [
    {
      reason: "纯科研/生物/天文/冷知识",
      re: /基因|昆虫|蚂蚁|果蝇|小鼠|菌株|细菌|病毒株|细胞实验|蛋白质|天文|星系|黑洞|系外行星|望远镜|火星车|考古|古生物|化石|恐龙|新物种|量子纠缠|超导|粒子对撞|物理学家|生物学家/i,
    },
    {
      reason: "纯数学难题",
      re: /数学家|猜想|定理|素数|几何证明|拓扑|黎曼|费马|算法复杂度/,
    },
    {
      reason: "开源小工具/内核/漏洞补丁",
      re: /linux\s*内核|kernel|发行版|ubuntu|fedora|debian|arch\s*linux|git\s*\d|编译器|gcc|llvm|rust\s*\d|python\s*3\.|开源工具|命令行|shell|vim|emacs|cve-\d+|漏洞补丁|安全补丁|firefox\s*\d|chrome\s*\d|驱动更新/i,
    },
  ],
  mashable: [
    {
      reason: "每日猜词攻略/占卜月相",
      re: /\b(wordle|connections|strands|mini crossword|quordle|pips|nyt\b.*(hint|answer|clue)|hints?\s+and\s+answers?|moon phase|horoscope|today's\s+wordle)\b/i,
    },
    {
      reason: "导购打折/affiliate 榜单",
      re: /\b(deals?|on sale|discount|save\s*\$?\d|best\s+.+\s+to\s+buy|gift\s+guide|shop\s+now|off\s+at\s+amazon|price\s+drop|where\s+to\s+buy|promo\s+code|coupon|lowest\s+price|bundle\s+deal|mashable\s+shopping)\b/i,
    },
  ],
  ithome: [
    {
      reason: "降价促销/国补券广告",
      re: /国补|领券|到手价|史低|直降|立减|补贴价|低至\s*\d|促销|特惠|限时优惠|京东|天猫|淘宝|拼多多|大促|秒杀|券后|优惠券|首发价\s*\d+元.*购|开售.*补贴/,
    },
    {
      reason: "固件/驱动/测试版更新日志",
      re: /固件|驱动|beta|测试版|更新日志|推送.*更新|版本号|预览版|公测版|内测|补丁|修复.*bug|release\s*candidate|rc\d+/i,
    },
    {
      reason: "小众配件",
      re: /充电宝|手机壳|保护壳|数据线|扩展坞|散热背夹|钢化膜|键帽|鼠标垫|表带|转接头|读卡器|贴膜/,
    },
    {
      reason: "纯参数跑分/爆料快讯",
      re: /跑分|geekbench|安兔兔|入网|工信部|3c认证|渲染图|曝光.*参数|拆解|sku|工程机/i,
    },
  ],
  "wired-business": [
    {
      reason: "导购评测榜单",
      re: /\b(best\s+.+\s+202\d|buying\s+guide|review:|tested:|deals?|gift\s+guide|promo\s+code|coupon|wired\s+recommends)\b/i,
    },
    {
      reason: "播客/电台预告",
      re: /\b(podcast|listen:|episode\s+\d+|transcript)\b/i,
    },
  ],
  "wired-culture": [
    {
      reason: "导购评测榜单",
      re: /\b(best\s+.+\s+202\d|buying\s+guide|review:|tested:|deals?|gift\s+guide|promo\s+code|coupon|what\s+to\s+watch)\b/i,
    },
    {
      reason: "影视剧单集剧评/乐评/书评",
      re: /\b(recap|episode\s+\d+|spoiler|season\s+\d+\s+finale|movie\s+review|album\s+review|book\s+review)\b/i,
    },
    {
      reason: "播客/电台预告",
      re: /\b(podcast|playlist|listen:)\b/i,
    },
  ],
  "npr-culture": [
    {
      reason: "播客/电台节目预告",
      re: /\b(podcast|tiny\s+desk|npr\s+music|playlist|new\s+music\s+friday|listen:|episode\s+\d+|all\s+songs\s+considered|pop\s+culture\s+happy\s+hour)\b/i,
    },
    {
      reason: "乐评/书评/小众演艺动态",
      re: /\b(album\s+review|book\s+review|movie\s+review|recap|spoiler|box\s+office|grammy|emmy|oscar|red\s+carpet|tour\s+dates|broadway|in\s+memoriam|obituary)\b/i,
    },
  ],
  "cnbc-business": [
    {
      reason: "纯大盘涨跌播报",
      re: /\b(dow|s&p\s*500|nasdaq|stocks?\s+(rise|fall|drop|gain|slip|climb|slide|close|edge|jump|tumble|rally|dip)|wall\s+street|futures|treasury\s+yields?|market\s+open|premarket|closing\s+bell|5\s+things\s+to\s+know\s+before\s+the\s+stock\s+market)\b/i,
    },
    {
      reason: "财报前瞻/纯股价异动",
      re: /\b(earnings\s+preview|stocks?\s+making\s+the\s+biggest\s+moves|shares?\s+(jump|plunge|soar|tumble|surge|sink|pop|fall|rise|slip)|analyst\s+upgrades?|price\s+target|dividend|ipo\s+filing)\b/i,
    },
  ],
  gcores: [
    {
      reason: "播客/电台预告",
      re: /电台|播客|gadio|vol\.\s*\d+|节目预告|机核电台|核市奇谭/i,
    },
    {
      reason: "商城卖货/促销/抽奖/影游PV",
      re: /商城|预售|促销|折扣|优惠|抽奖|福利|限时|好物推荐|种草|清单|团购|周边上新|吉考斯|首曝pv|实机演示|宣传片|试玩版/i,
    },
  ],
  ifanr: [
    {
      reason: "播客/早报预告",
      re: /播客|电台|早报｜|早报\||节目预告/i,
    },
    {
      reason: "商城卖货/促销/抽奖/折扣",
      re: /商城|预售|促销|折扣|优惠|抽奖|福利|限时|好物推荐|种草|清单|团购|开箱.*送|爱范儿.*商店/,
    },
  ],
  huxiu: [
    {
      reason: "公关通稿/纯B2B/SaaS/垂类软文",
      re: /\b(b2b|saas|erp|crm)\b|数智化转型|供应链金融|工业互联网|专精特新|宣布完成.*融资|战略合作|发布会回顾|品牌专访|荣获.*奖|数字化底座/i,
    },
  ],
};

const EVENING_GLOBAL_NOISE_RULES = [
  {
    reason: "纯学术论文/冷门科普",
    re: /\b(nature|science|cell)\s+(journal|study|paper)|论文显示|发表于\s*《?(nature|science|cell)|科学家发现|研究发现.*小鼠|基因编辑|黑洞|星系|化石|新物种/i,
  },
  {
    reason: "宏观硬时政/地缘/关税/利率",
    re: /美联储|央行利率|加息|降息|关税|军事打击|导弹|外交制裁|停火谈判|北约|核协议|\b(federal reserve|interest rate cut|rate hike|tariff war|military strike|missile strike)\b/i,
  },
];

function filterNoiseItem(item, slot) {
  if (slot !== "evening") return { blocked: false, reason: null };
  const text = `${item.title} ${item.summary}`;
  const sourceRules = EVENING_SOURCE_NOISE_RULES[item.sourceId] ?? [];
  for (const rule of sourceRules) {
    if (rule.re.test(text)) return { blocked: true, reason: rule.reason };
  }
  for (const rule of EVENING_GLOBAL_NOISE_RULES) {
    if (rule.re.test(text)) return { blocked: true, reason: rule.reason };
  }
  return { blocked: false, reason: null };
}

// ---------- Supabase 客户端（兼容 Node 18 / 20 / 22） ----------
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
      Accept:
        "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.8",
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

async function fetchRssSource(source, nowMs, overrideMaxAgeHours = undefined) {
  const xml = await fetchTextWithTimeout(source.url);
  const feed = await rssParser.parseString(xml);
  const items = [];
  const effectiveMaxAge =
    overrideMaxAgeHours !== undefined ? overrideMaxAgeHours : source.maxAgeHours;
  let expiredCount = 0;

  for (const entry of feed.items ?? []) {
    if (items.length >= source.maxItems) break;
    const rawLink = entry.link || entry.guid;
    const url = normalizeUrl(rawLink);
    const title = cleanText(entry.title, 180);
    if (!url || !title) continue;

    // 保留原始 RSS 发布时间（含原时区），同时转为北京时间 YYYY-MM-DD HH:mm
    const rawPublishedAt = entry.pubDate || entry.updated || entry.isoDate || "";
    const parsedTime = formatShanghaiDateTime(entry.isoDate || rawPublishedAt);
    if (!isWithinMaxAge(parsedTime.ts, effectiveMaxAge, nowMs)) {
      expiredCount += 1;
      continue;
    }

    const rawSummary =
      entry.contentSnippet ||
      entry.summary ||
      entry.description ||
      entry.contentEncoded ||
      entry.content ||
      "";
    const ageHours = Number.isFinite(parsedTime.ts)
      ? Math.max(0, Math.round(((nowMs - parsedTime.ts) / 3600000) * 10) / 10)
      : null;

    items.push({
      sourceId: source.id,
      sourceName: source.name,
      categoryHint: source.categoryHint,
      maxPoolItems: source.maxPoolItems ?? 6,
      maxSelected: source.maxSelected ?? null,
      title,
      url,
      urlHash: sha256(url),
      summary: cleanText(rawSummary, MAX_SUMMARY_LEN),
      rawPublishedAt: rawPublishedAt || "(无发布时间)",
      publishedAt: parsedTime.full,
      publishedAtShort: parsedTime.short,
      publishedTs: parsedTime.ts,
      ageHours,
    });
  }
  return { items, expiredCount, totalFeedItems: (feed.items ?? []).length };
}

async function fetchHnSource(source, nowMs, overrideMaxAgeHours = undefined) {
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
  const effectiveMaxAge =
    overrideMaxAgeHours !== undefined ? overrideMaxAgeHours : source.maxAgeHours;
  let expiredCount = 0;

  for (const r of settled) {
    if (items.length >= source.maxItems) break;
    if (r.status !== "fulfilled" || !r.value) continue;
    const entry = r.value;
    if (entry.type !== "story" || !entry.url || !entry.title) continue;
    const url = normalizeUrl(entry.url);
    if (!url) continue;
    const rawPublishedAt = entry.time
      ? new Date(entry.time * 1000).toISOString()
      : "";
    const parsedTime = formatShanghaiDateTime(rawPublishedAt);
    if (!isWithinMaxAge(parsedTime.ts, effectiveMaxAge, nowMs)) {
      expiredCount += 1;
      continue;
    }
    const ageHours = Number.isFinite(parsedTime.ts)
      ? Math.max(0, Math.round(((nowMs - parsedTime.ts) / 3600000) * 10) / 10)
      : null;
    items.push({
      sourceId: source.id,
      sourceName: source.name,
      categoryHint: source.categoryHint,
      maxPoolItems: source.maxPoolItems ?? 7,
      maxSelected: source.maxSelected ?? null,
      title: cleanText(entry.title, 180),
      url,
      urlHash: sha256(url),
      summary: cleanText(
        `Hacker News 热门讨论（热度 ${entry.score ?? 0}，评论 ${entry.descendants ?? 0}）`,
        MAX_SUMMARY_LEN
      ),
      rawPublishedAt: rawPublishedAt || "(无发布时间)",
      publishedAt: parsedTime.full,
      publishedAtShort: parsedTime.short,
      publishedTs: parsedTime.ts,
      ageHours,
    });
  }
  return { items, expiredCount, totalFeedItems: targetIds.length };
}

async function fetchAllSources(sources, slot, overrideMaxAgeHours = undefined) {
  const nowMs = Date.now();
  const tasks = sources.map((source) =>
    source.type === "hn"
      ? fetchHnSource(source, nowMs, overrideMaxAgeHours)
      : fetchRssSource(source, nowMs, overrideMaxAgeHours)
  );
  const settled = await Promise.allSettled(tasks);
  const report = [];
  const allKept = [];
  const allBlocked = [];

  settled.forEach((result, idx) => {
    const source = sources[idx];
    if (result.status === "fulfilled") {
      const { items, expiredCount, totalFeedItems } = result.value;
      const kept = [];
      const blocked = [];
      for (const item of items) {
        const check = filterNoiseItem(item, slot);
        if (check.blocked) {
          blocked.push({ ...item, blockReason: check.reason });
        } else {
          kept.push(item);
        }
      }
      console.log(
        `[Fetch OK] ${source.name} (${source.id}): Feed=${totalFeedItems}, 过窗=${items.length}, 拦截=${blocked.length}, 留用=${kept.length}${expiredCount ? `, 过期=${expiredCount}` : ""}`
      );
      report.push({
        source,
        ok: true,
        rawCount: items.length,
        keptCount: kept.length,
        blocked,
        expiredCount,
        error: null,
      });
      allKept.push(...kept);
      allBlocked.push(...blocked);
    } else {
      const reason =
        result.reason?.name === "TimeoutError"
          ? `超时 (>${FETCH_TIMEOUT_MS}ms)`
          : result.reason?.message || String(result.reason);
      console.warn(`[Fetch FAIL] ${source.name} (${source.id}): ${reason}`);
      report.push({
        source,
        ok: false,
        rawCount: 0,
        keptCount: 0,
        blocked: [],
        expiredCount: 0,
        error: reason,
      });
    }
  });
  return { report, allItems: allKept, allBlocked };
}

// ---------- 第一层去重 + 单源均衡采样 ----------
async function loadRecentHistory(supabase, shanghaiNow, currentSlot) {
  if (!supabase) {
    console.warn("[Warn] 未配置 Supabase，去重历史降级为空数组");
    return {
      recentUrlHashes: new Set(),
      recentTopics: [],
      todayMorningTopics: [],
    };
  }
  try {
    const sevenDaysAgo = new Date(
      Date.now() - 7 * 24 * 3600 * 1000
    ).toISOString();
    const threeDaysAgoMs = Date.now() - 3 * 24 * 3600 * 1000;
    const { data, error } = await supabase
      .from("digest_items")
      .select("url_hash, title, topic_tag, slot, created_at")
      .gte("created_at", sevenDaysAgo)
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) throw new Error(error.message);

    const recentUrlHashes = new Set();
    const recentTopics = [];
    const todayMorningTopics = [];

    for (const row of data ?? []) {
      const createdSh = formatShanghaiDateTime(row.created_at);
      const isTodaySameSlot =
        FORCE &&
        row.slot === currentSlot &&
        createdSh.full.startsWith(shanghaiNow.dateStr);
      // --force 强制重跑时忽略当日同场次已推记录，避免把当天最好的新闻全过滤掉
      if (isTodaySameSlot) continue;

      if (row.url_hash) recentUrlHashes.add(row.url_hash);
      if (
        Number.isFinite(createdSh.ts) &&
        createdSh.ts >= threeDaysAgoMs
      ) {
        recentTopics.push({
          title: row.title || "",
          topic_tag: row.topic_tag || "",
          slot: row.slot || "",
        });
      }
      if (
        row.slot === "morning" &&
        createdSh.full.startsWith(shanghaiNow.dateStr)
      ) {
        todayMorningTopics.push({
          title: row.title || "",
          topic_tag: row.topic_tag || "",
        });
      }
    }
    return { recentUrlHashes, recentTopics, todayMorningTopics };
  } catch (err) {
    if (DRY_RUN) {
      console.warn(
        `[Warn] dry-run 读取去重历史失败（将按空历史继续）: ${err.message}`
      );
      return {
        recentUrlHashes: new Set(),
        recentTopics: [],
        todayMorningTopics: [],
      };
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
    if (!buckets.has(item.sourceId)) {
      buckets.set(item.sourceId, {
        cap: item.maxPoolItems ?? 6,
        items: [],
      });
    }
    const bucket = buckets.get(item.sourceId);
    // 单源池上限截断，避免高频大户源淹没其他源
    if (bucket.items.length < bucket.cap) {
      bucket.items.push(item);
    }
  }

  // 按源轮询均衡采样
  const selected = [];
  const queues = [...buckets.values()].map((b) => b.items);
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
function buildTimeRulesText(slot) {
  const staleHint =
    slot === "morning"
      ? "\n- 早刊旧闻过滤：若某条候选标注了 `[发布已超48h]` 且无新进展，优先降权或不选；若因重要不得不选，必须在 `event_time` 或 `summary` 中交代发生背景。"
      : "";
  return `【事件发生时间提取规则（严禁编造，严格区分发生时间与报道发布时间）】
- 每条候选都提供了 \`发布时间(北京时间)\`，仅代表媒体发稿时刻。
- 必须输出独立字段 \`event_time\`（字符串或 null）和 \`event_time_type\`（三选一：\`"exact"\` / \`"period"\` / \`"unknown"\`）：
  1. 原文明确写了发生日期或相对时间（结合发布时间换算，如发布于 2026-12-29 写“昨日”→“12月28日”；“12月24日检测到攻击”→“12月24日”；若写了“当地时间28日晚”等精确时段也一并保留，但严禁无中生有补具体几点）：设 \`event_time_type: "exact"\`，\`event_time\` 填简短时间。
  2. 阶段性数据、政策统计或长期趋势（如“2026年11月数据”“2014年至今”“今年前9个月”）：设 \`event_time_type: "period"\`，\`event_time\` 填对应时段。
  3. 原文完全没写明事件发生时间：设 \`event_time_type: "unknown"\`，\`event_time: null\`。**严禁把发稿时间冒充成发生时间**。
- 不要自行输出 \`published_at\`，脚本会直接从本地候选回填真实北京时间发布时间。${staleHint}`;
}

function buildPrompt(
  slot,
  shanghaiNow,
  candidates,
  recentTopics,
  todayMorningTopics,
  relaxedQuota
) {
  const isMorning = slot === "morning";
  const slotTitle = isMorning
    ? "早报（看世界 & 拓视野）"
    : "晚报（商业消费 · 城市社会 · 饭桌谈资）";

  const morningBlacklist =
    isMorning || todayMorningTopics.length === 0
      ? ""
      : `\n【今日早刊已入选（晚刊严禁重复报道或换皮转述）】\n${todayMorningTopics
          .map(
            (t, i) =>
              `${i + 1}. ${t.title}${t.topic_tag ? ` [话题:${t.topic_tag}]` : ""}`
          )
          .join("\n")}\n`;

  const blacklist =
    recentTopics.length > 0
      ? recentTopics
          .map(
            (t, i) =>
              `${i + 1}. ${t.title}${t.topic_tag ? ` [话题:${t.topic_tag}]` : ""}`
          )
          .join("\n")
      : "（近 3 天暂无已推送记录）";

  const candidateText = candidates
    .map((c) => {
      const staleTag =
        c.ageHours != null && c.ageHours > 48 ? " [发布已超48h]" : "";
      return `[${c.candidate_id}] 来源：${c.sourceName} | 建议板块：${c.categoryHint} | 发布时间(北京时间)：${c.publishedAt || "未知"}${staleTag}\n标题：${c.title}\n摘要：${c.summary || "（无摘要）"}`;
    })
    .join("\n\n");

  const systemPrompt = isMorning
    ? `你是一份克制犀利、反信息茧房的早刊主编，为读者挑选全球要闻、科技前沿与商业趋势。\n请严格输出合法的 JSON 对象，不要包含 Markdown 代码块或任何额外文字。`
    : `你是一份懂商业、懂城市生活、擅长抓现实反差的晚刊主编，专门挑选“能当饭桌谈资”的新闻。\n请严格输出合法的 JSON 对象，不要包含 Markdown 代码块或任何额外文字。`;

  const slotRules = isMorning
    ? `1. 挑选 **9-10 条**最有价值的资讯，建议配比：世界要闻 3 条、科技/AI 前沿 3 条、商业趋势 3-4 条，帮读者全面了解今天全球在发生什么。
2. 剔除标题党、纯娱乐八卦、软文广告与无信息密度的情绪文。
3. 每条底部的 \`why_it_matters\`（展示为“👀 一句看点”）：写 1 句口语化、有信息密度或轻微锐评的话，不要说教，严禁出现“人类智识”“数字时代的长情”“反思我们如何定义”“关乎生态与农业”“鲜活样本”“重新定义XX的价值”等 AI 升华套话。
4. 结尾模块（**已移除「今日一词」**，严禁输出教科书式名词解释）：在以下两种形式中**二选一**：
   - 若当天入选新闻中有 2 条存在明显因果或趋势关联：\`closing_type: "connection"\`，\`closing_title: "🔗 隐藏连线"\`，\`closing_note\` 用 2-3 句话点出它们合起来说明什么趋势；
   - 否则：\`closing_type: "number"\`，\`closing_title: "📊 一个数字"\`，\`closing_note\` 抓取当天最反常识的一组数字做对比解读，严格控制在 80 字以内。`
    : `1. **选题标准**：优先选“有现实反差、有具体数字、和钱包/工作/城市生活/大厂热点有关、能当饭桌谈资”的新闻。
2. **硬性排除**：纯学术论文/冷门科普（如基因改造、昆虫、天文冷知识）、纯数学难题、抽象哲学文化评论、小众开源/怀旧工具、程序员圈自嗨、宏观地缘/关税/央行利率硬时政、公关通稿/导购打折/猜词攻略/播客预告/大盘涨跌播报。
3. **目标挑选 9-10 条，栏目定位配比参考**：
   - 3 条 商业消费 / 行业洗牌
   - 3 条 社会城市观察
   - 2 条 大众可感知的 AI / 数码热点
   - 1-2 条 轻奇闻或文化流行
4. **单源配额**：Solidot 最多入选 1 条（且只允许商业消费、大公司动态、社会趋势）；${
        relaxedQuota
          ? "当前已触发兜底放宽，非 Solidot 高质量商业/社会源最多可入选 2 条。"
          : "常规模式下**优先每个信源最多 1 条**；仅高质量商业/社会源（虎嗅、界面新闻）在确有好稿时可放宽至 2 条。"
      }
5. **一句看点（\`why_it_matters\`）**：1 句话，口语化、有信息密度或轻微锐评，不要说教。严禁 AI 升华套话（如“人类智识”“数字时代的长情”“反思我们如何定义”“关乎生态与农业”“鲜活样本”“重新定义XX的价值”等）。
6. **今晚聊天引子（\`closing_note\`）**：
   - \`closing_type: "chat"\`，\`closing_title: "今晚聊天引子"\`。
   - **必须绑定当天晚刊里的 1 条具体新闻**，写成一个可直接抛给朋友/伴侣的“二选一轻站队 / 消费观碰撞 / 轻吐槽”问题，不超过 2 句话，有张力、容易接话。
   - 禁止生成“改造日常习惯/变慢变愉快/聊聊梦想”之类的温吞鸡汤题。
   - 反例（差）：如果你们可以一起改造一个日常小习惯变得更慢更愉快，最想改哪个？
   - 正例（好）：同样预算买钻戒，一折买同参数人工钻，还是坚持买天然钻/干脆买黄金？你会觉得省钱派务实，还是少了点仪式感？`;

  const userPrompt = `今天是北京时间 ${shanghaiNow.dateStr}。
任务要求：
${slotRules}
- 严禁与「近 3 天已推黑名单」发生主题或事件重复（包括同一事件换皮转述）。
- 英文候选必须改写为自然流畅、克制准确的简体中文，不要机翻腔。
- **防幻觉红线**：只允许引用下方候选列表中的数字 \`candidate_id\`，禁止编造任何 URL 或发布时间。同一 \`candidate_id\` 只能出现一次。

${buildTimeRulesText(slot)}

输出 JSON 结构必须严格为：
{
  "headline": "一句话概括本期总标题（12-22字，有画面感或数字感，不标题党）",
  "items": [
    {
      "candidate_id": 1,
      "category": "板块短标签（如 商业消费 / 行业洗牌 / 社会观察 / 城市生活 / AI数码 / 文化流行 / 世界要闻 / 科技前沿）",
      "title": "精炼中文标题（14-28字）",
      "event_time": "12月28日 或 2026年11月数据 或 null",
      "event_time_type": "exact | period | unknown",
      "summary": "两句核心事实，保留关键数字与反差（50-105字）",
      "why_it_matters": "一句看点（口语化、有信息密度或轻锐评，18-42字，禁AI升华套话）",
      "topic_tag": "2-6字短话题标签，用于语义去重"
    }
  ],
  "closing_type": "${isMorning ? "connection | number" : "chat"}",
  "closing_title": "${isMorning ? "🔗 隐藏连线 或 📊 一个数字" : "今晚聊天引子"}",
  "closing_note": "收尾内容正文（不要重复带标题前缀）"
}
${morningBlacklist}
【近 3 天已推黑名单】
${blacklist}

【候选资讯列表（共 ${candidates.length} 条）】
${candidateText}`;

  return { systemPrompt, userPrompt };
}

function normalizeEventTime(rawType, rawEventTime) {
  const cleaned =
    rawEventTime == null ? "" : cleanText(String(rawEventTime), 48);
  const isEmpty =
    !cleaned || /^(null|none|unknown|未知|无|暂无)$/i.test(cleaned);
  if (rawType === "exact" && !isEmpty) {
    return { event_time_type: "exact", event_time: cleaned };
  }
  if (rawType === "period" && !isEmpty) {
    return { event_time_type: "period", event_time: cleaned };
  }
  return { event_time_type: "unknown", event_time: null };
}

function validateAndHydrate(parsed, candidates, slot, relaxedQuota) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("DeepSeek 返回非对象 JSON");
  }
  const candidateMap = new Map(candidates.map((c) => [c.candidate_id, c]));
  const usedIds = new Set();
  const sourceCount = new Map();
  const hydratedItems = [];

  for (const raw of Array.isArray(parsed.items) ? parsed.items : []) {
    const cid = Number(raw?.candidate_id);
    if (!Number.isInteger(cid) || usedIds.has(cid)) continue;
    const origin = candidateMap.get(cid);
    if (!origin) continue;

    // 晚刊代码层强制单源配额：Solidot 永远 ≤1；常规模式 huxiu/jiemian 允许 ≤2（其他 ≤1）；兜底放宽时非 Solidot 允许 ≤2
    if (slot === "evening") {
      const cap =
        origin.sourceId === "solidot"
          ? 1
          : relaxedQuota
            ? 2
            : (origin.maxSelected ?? 1);
      const used = sourceCount.get(origin.sourceId) ?? 0;
      if (used >= cap) continue;
      sourceCount.set(origin.sourceId, used + 1);
    }

    const title = cleanText(raw.title, 80);
    const summary = cleanText(raw.summary, 240);
    if (!title || !summary) continue;

    const { event_time_type, event_time } = normalizeEventTime(
      raw.event_time_type,
      raw.event_time
    );

    usedIds.add(cid);
    hydratedItems.push({
      candidate_id: cid,
      category: cleanText(raw.category || origin.categoryHint, 16) || "精选",
      title,
      event_time,
      event_time_type,
      published_at: origin.publishedAt || "",
      published_at_short: origin.publishedAtShort || origin.publishedAt || "",
      raw_published_at: origin.rawPublishedAt || "",
      summary,
      why_it_matters: cleanText(raw.why_it_matters || "", 120),
      topic_tag: cleanText(raw.topic_tag || "", 24),
      url: origin.url,
      url_hash: origin.urlHash,
      source_name: origin.sourceName,
      source_id: origin.sourceId,
    });
  }

  if (hydratedItems.length < 4) {
    throw new Error(`有效回填条目过少（仅 ${hydratedItems.length} 条）`);
  }

  // 收尾模块规范化（早刊：隐藏连线 / 一个数字；晚刊：今晚聊天引子）
  let closingType = parsed.closing_type;
  let closingTitle = cleanText(parsed.closing_title || "", 24);
  if (slot === "morning") {
    if (closingType !== "connection" && closingType !== "number") {
      closingType = closingTitle.includes("数字") ? "number" : "connection";
    }
    closingTitle = closingType === "number" ? "📊 一个数字" : "🔗 隐藏连线";
  } else {
    closingType = "chat";
    closingTitle = "今晚聊天引子";
  }
  const closingNote = cleanText(parsed.closing_note || "", 260).replace(
    /^(?:🔗\s*隐藏连线|📊\s*一个数字|隐藏连线|一个数字|今晚聊天引子)\s*[：:]\s*/,
    ""
  );

  return {
    headline: cleanText(parsed.headline || "今日精选简报", 60),
    items: hydratedItems.slice(0, 10),
    closing_type: closingType,
    closing_title: closingTitle,
    closing_note: closingNote,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callDeepSeekEditor(
  slot,
  shanghaiNow,
  candidates,
  recentTopics,
  todayMorningTopics,
  relaxedQuota
) {
  if (!DEEPSEEK_API_KEY) {
    throw new Error("缺少环境变量 DEEPSEEK_API_KEY");
  }
  const { systemPrompt, userPrompt } = buildPrompt(
    slot,
    shanghaiNow,
    candidates,
    recentTopics,
    todayMorningTopics,
    relaxedQuota
  );

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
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
          max_tokens: 4500,
        }),
        signal: AbortSignal.timeout(90000),
      });

      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`DeepSeek HTTP ${res.status}: ${rawText.slice(0, 200)}`);
      }
      const data = JSON.parse(rawText);
      const choice = data?.choices?.[0];
      const content = choice?.message?.content;
      if (!content || !content.trim()) {
        throw new Error(
          `DeepSeek 响应内容为空 (finish_reason=${choice?.finish_reason ?? "unknown"}, snippet=${rawText.slice(0, 180)})`
        );
      }
      const parsed = JSON.parse(
        content.replace(/^```json\s*/i, "").replace(/```$/i, "").trim()
      );
      return validateAndHydrate(parsed, candidates, slot, relaxedQuota);
    } catch (err) {
      lastErr = err;
      console.warn(
        `[Warn] DeepSeek 主编筛选第 ${attempt}/3 次失败: ${err.message}`
      );
      if (attempt < 3) {
        await sleep(attempt * 3000);
      }
    }
  }
  throw lastErr;
}

// ---------- 时间标签格式化 & 微信 HTML 排版 ----------
function formatTimeTag(item) {
  const pubShort = item.published_at_short || item.published_at || "未知";
  if (item.event_time_type === "exact" && item.event_time) {
    return `🕒 事件：${item.event_time}｜报道：${pubShort}`;
  }
  if (item.event_time_type === "period" && item.event_time) {
    return `🕒 数据时段：${item.event_time}｜报道：${pubShort}`;
  }
  return `🕒 报道：${pubShort}（原文未写具体发生时间）`;
}

function renderDigestHtml(digest, slot, shanghaiNow) {
  const isMorning = slot === "morning";
  const badge = isMorning ? "☀️ 早刊 · 看世界" : "🌙 晚刊 · 饭桌谈资";
  const closingIcon = slot === "morning" ? "" : "💬 ";

  const cardsHtml = digest.items
    .map(
      (item, idx) => `
      <div style="background:#ffffff;border:1px solid #f5e6d8;border-radius:12px;padding:14px 16px;margin-bottom:12px;">
        <div style="margin-bottom:6px;">
          <span style="display:inline-block;background:#ffe4e6;color:#f43f5e;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;">${escapeHtml(item.category)}</span>
          <span style="font-size:11px;color:#a8a29e;margin-left:6px;">${String(idx + 1).padStart(2, "0")} · ${escapeHtml(item.source_name)}</span>
        </div>
        <div style="font-size:15px;font-weight:700;color:#292524;line-height:1.45;margin-bottom:4px;">${escapeHtml(item.title)}</div>
        <div style="font-size:11px;color:#a8a29e;line-height:1.4;margin-bottom:8px;">${escapeHtml(formatTimeTag(item))}</div>
        <div style="font-size:13px;color:#44403c;line-height:1.65;margin-bottom:6px;">${escapeHtml(item.summary)}</div>
        ${
          item.why_it_matters
            ? `<div style="font-size:12px;color:#57534e;background:#fffbf5;border-left:3px solid #fda4af;padding:6px 10px;border-radius:4px;margin-bottom:8px;line-height:1.55;">👀 <b>一句看点：</b>${escapeHtml(item.why_it_matters)}</div>`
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
        <div style="font-size:13px;font-weight:700;color:#f43f5e;margin-bottom:6px;">${closingIcon}${escapeHtml(digest.closing_title)}</div>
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
  const closingPrefix = slot === "morning" ? "" : "💬 ";
  const lines = [
    `【${label} · ${shanghaiNow.dateStr}】${digest.headline}`,
    "",
  ];
  digest.items.forEach((item, idx) => {
    lines.push(
      `${idx + 1}. [${item.category}] ${item.title}（${item.source_name}）`
    );
    lines.push(`   ${formatTimeTag(item)}`);
    lines.push(`   ${item.summary}`);
    if (item.why_it_matters) lines.push(`   👀 一句看点：${item.why_it_matters}`);
    lines.push(`   链接：${item.url}`);
    lines.push("");
  });
  if (digest.closing_note) {
    lines.push(`${closingPrefix}${digest.closing_title}：${digest.closing_note}`);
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

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch("https://www.pushplus.plus/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json();
      if (!res.ok || data.code !== 200) {
        throw new Error(`PushPlus API error: ${JSON.stringify(data)}`);
      }
      return data;
    } catch (err) {
      lastErr = err;
      const causeMsg = err?.cause?.code || err?.cause?.message || "";
      console.warn(
        `[Warn] PushPlus 推送第 ${attempt}/3 次失败: ${err.message}${causeMsg ? ` (${causeMsg})` : ""}`
      );
      if (attempt < 3) {
        await sleep(attempt * 2000);
      }
    }
  }
  throw lastErr;
}

// ---------- fetch-only 诊断报告 ----------
function printFetchDiagnostics(report, candidates, slot) {
  console.log(`\n--- 噪声过滤拦截示例（${slot}）---`);
  let totalBlocked = 0;
  for (const r of report) {
    if (!r.blocked?.length) continue;
    totalBlocked += r.blocked.length;
    console.log(`• ${r.source.name} (${r.source.id}) 拦截 ${r.blocked.length} 条：`);
    for (const b of r.blocked.slice(0, 3)) {
      console.log(`    - [${b.blockReason}] ${b.title}`);
    }
  }
  if (totalBlocked === 0) console.log("（无拦截条目）");

  console.log(`\n--- 均衡采样进候选池分布（共 ${candidates.length} 条）---`);
  const dist = new Map();
  for (const c of candidates) {
    dist.set(c.sourceName, (dist.get(c.sourceName) ?? 0) + 1);
  }
  for (const [name, cnt] of dist.entries()) {
    console.log(`• ${name}: ${cnt} 条`);
  }

  console.log("\n--- 跨时区发布时间转换抽样（原始 RSS -> 北京时间）---");
  const isCjk = (s) => /[\u4e00-\u9fff]/.test(s);
  const zhSamples = candidates.filter((c) => isCjk(c.title)).slice(0, 3);
  const enSamples = candidates.filter((c) => !isCjk(c.title)).slice(0, 3);
  for (const s of [...zhSamples, ...enSamples]) {
    console.log(
      `• [${s.sourceName}] raw="${s.rawPublishedAt}" => Asia/Shanghai="${s.publishedAt}" | ${s.title.slice(0, 42)}`
    );
  }

  console.log("\n--- RSS 摘要事件时间线索统计（未抓正文）---");
  let exact = 0;
  let period = 0;
  let unknown = 0;
  for (const c of candidates) {
    const res = detectRssEventTimeCue(c);
    if (res.type === "exact") exact += 1;
    else if (res.type === "period") period += 1;
    else unknown += 1;
  }
  console.log(
    `• 可直接看到具体日期/相对时间: ${exact} 条 | 阶段/数据时段: ${period} 条 | 无明确线索(将回退报道时间): ${unknown} 条`
  );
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
  let { report, allItems } = await fetchAllSources(sources, slot);
  const okCount = report.filter((r) => r.ok).length;
  console.log(
    `[Summary] ${slot} 源池：${okCount}/${report.length} 个源成功，过滤后留用 ${allItems.length} 条`
  );

  // 第一层去重历史
  const { recentUrlHashes, recentTopics, todayMorningTopics } = FETCH_ONLY
    ? { recentUrlHashes: new Set(), recentTopics: [], todayMorningTopics: [] }
    : await loadRecentHistory(supabase, shanghaiNow, slot);

  let candidates = dedupeAndSample(allItems, recentUrlHashes, [
    ...recentTopics,
    ...(slot === "evening" ? todayMorningTopics : []),
  ]);
  let relaxedQuota = false;

  // 晚刊不足 6 条的两级兜底：1) 放宽时间窗口到 168h  2) 回退早刊高关注商业/社会源
  if (slot === "evening" && candidates.length < TARGET_EVENING_MIN) {
    console.warn(
      `[Fallback-1] 晚刊去重后仅 ${candidates.length} 条 (<${TARGET_EVENING_MIN})，放宽时间窗口至 ${RELAXED_MAX_AGE_HOURS}h 重抓…`
    );
    const relaxedRes = await fetchAllSources(
      sources,
      slot,
      RELAXED_MAX_AGE_HOURS
    );
    report = relaxedRes.report;
    allItems = relaxedRes.allItems;
    candidates = dedupeAndSample(allItems, recentUrlHashes, [
      ...recentTopics,
      ...todayMorningTopics,
    ]);
    relaxedQuota = true;

    if (candidates.length < TARGET_EVENING_MIN) {
      console.warn(
        `[Fallback-2] 放宽后仍仅 ${candidates.length} 条，启用早刊高关注商业/社会回退源…`
      );
      const fallbackSources = MORNING_SOURCES.filter((s) =>
        EVENING_FALLBACK_SOURCE_IDS.includes(s.id)
      );
      const fbRes = await fetchAllSources(fallbackSources, slot);
      candidates = dedupeAndSample(
        [...allItems, ...fbRes.allItems],
        recentUrlHashes,
        [...recentTopics, ...todayMorningTopics]
      );
    }
  }

  console.log(
    `[Dedupe] 历史 url_hash=${recentUrlHashes.size} 条，近3天话题=${recentTopics.length} 条，今日早刊=${todayMorningTopics.length} 条，进入筛选候选=${candidates.length} 条${relaxedQuota ? " [已放宽兜底]" : ""}`
  );

  if (FETCH_ONLY) {
    printFetchDiagnostics(report, candidates, slot);
    if (candidates.length < MIN_CANDIDATES) {
      console.error(
        `[Error] 有效候选不足（${candidates.length} < ${MIN_CANDIDATES}）`
      );
      process.exit(1);
    }
    return;
  }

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
    recentTopics,
    todayMorningTopics,
    relaxedQuota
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
