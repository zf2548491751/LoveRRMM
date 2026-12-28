import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import lunarPkg from "lunar-javascript";

const { Lunar, Solar } = lunarPkg;

// ---------- CLI 参数 ----------
const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const FORCE_TEST =
  args.includes("--force-test") || process.env.FORCE_TEST === "true";
const dateArg = args.find((a) => a.startsWith("--date="))?.split("=")[1];

// 本地调试：读取 .env.local（不覆盖已有环境变量，不打印内容）
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env) && m[2]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUSHPLUS_TOKEN = process.env.PUSHPLUS_TOKEN;

if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !PUSHPLUS_TOKEN)) {
  console.error(
    "Missing required environment variables: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PUSHPLUS_TOKEN"
  );
  process.exit(1);
}

// ---------- 配置 ----------
const PERSONAL_REMIND_DAYS = [7, 3, 1, 0]; // 生日 & 自定义纪念日
const FESTIVAL_REMIND_DAYS = [3, 1, 0]; // 日历节日

// 内置固定纪念日（女朋友生日，公历每年循环）
const BUILTIN_ANNIVERSARIES = [{ title: "女朋友生日", month: 7, day: 6 }];

// 重要节日白名单
const SOLAR_FESTIVALS = [
  { m: 1, d: 1, name: "元旦" },
  { m: 2, d: 14, name: "情人节" },
  { m: 3, d: 8, name: "女神节" },
  { m: 5, d: 1, name: "劳动节" },
  { m: 5, d: 20, name: "520" },
  { m: 6, d: 1, name: "儿童节" },
  { m: 10, d: 1, name: "国庆节" },
  { m: 12, d: 24, name: "平安夜" },
  { m: 12, d: 25, name: "圣诞节" },
  { m: 12, d: 31, name: "跨年夜" },
];
const LUNAR_FESTIVALS = [
  { m: 1, d: 1, name: "春节" },
  { m: 1, d: 15, name: "元宵节" },
  { m: 5, d: 5, name: "端午节" },
  { m: 7, d: 7, name: "七夕节" },
  { m: 8, d: 15, name: "中秋节" },
  { m: 9, d: 9, name: "重阳节" },
];

// ---------- 日期工具（全部显式 Asia/Shanghai） ----------
function getShanghaiTodayParts() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [year, month, day] = formatter.format(new Date()).split("-").map(Number);
  return { year, month, day };
}

function resolveToday() {
  if (dateArg) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
      console.error("--date 格式应为 YYYY-MM-DD");
      process.exit(1);
    }
    const [year, month, day] = dateArg.split("-").map(Number);
    return { year, month, day };
  }
  return getShanghaiTodayParts();
}

const toDayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
const pad = (n) => String(n).padStart(2, "0");
const formatYmd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const fromDayNum = (n) => {
  const dt = new Date(n * 86400000);
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
};

function clampSolarDate(year, month, day) {
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: Math.min(day, maxDay) };
}

// 农历转公历：大小月（30 日不存在）回退到月末；
function lunarToSolarParts(lunarYear, lunarMonth, lunarDay) {
  let day = lunarDay;
  while (day >= 28) {
    try {
      const lunar = Lunar.fromYmd(lunarYear, lunarMonth, day);
      // lunar-javascript 对不存在的日期会溢出到下月，需校验
      if (lunar.getMonth() === lunarMonth && lunar.getDay() === day) {
        const solar = lunar.getSolar();
        return { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() };
      }
      day -= 1;
    } catch {
      day -= 1;
    }
  }
  const solar = Lunar.fromYmd(lunarYear, lunarMonth, Math.max(1, lunarDay)).getSolar();
  return { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() };
}

// 下一次出现的公历日期（>= today），支持公历/农历、跨年
function nextOccurrence(today, rule) {
  const todayNum = toDayNum(today.year, today.month, today.day);
  if (rule.kind === "solar") {
    for (const y of [today.year, today.year + 1]) {
      const c = clampSolarDate(y, rule.m, rule.d);
      if (toDayNum(c.year, c.month, c.day) >= todayNum) return c;
    }
  } else {
    const ly = Solar.fromYmd(today.year, today.month, today.day).getLunar().getYear();
    for (const y of [ly, ly + 1]) {
      const c = lunarToSolarParts(y, rule.m, rule.d);
      if (toDayNum(c.year, c.month, c.day) >= todayNum) return c;
    }
  }
  return null;
}

function nextAnniversary(today, item) {
  const todayNum = toDayNum(today.year, today.month, today.day);
  if (!item.repeat_yearly) {
    const [y, m, d] = item.target_date.split("-").map(Number);
    const diff = toDayNum(y, m, d) - todayNum;
    return diff >= 0 ? { date: { year: y, month: m, day: d }, daysLeft: diff } : null;
  }
  const rule = item.is_lunar
    ? { kind: "lunar", m: item.lunar_month ?? 1, d: item.lunar_day ?? 1 }
    : { kind: "solar", m: Number(item.target_date.split("-")[1]), d: Number(item.target_date.split("-")[2]) };
  const date = nextOccurrence(today, rule);
  if (!date) return null;
  return { date, daysLeft: toDayNum(date.year, date.month, date.day) - todayNum };
}

// 判断某公历日期命中的白名单节日
function festivalsOn({ year, month, day }) {
  const names = [];
  for (const f of SOLAR_FESTIVALS) if (f.m === month && f.d === day) names.push(f.name);
  const lunar = Solar.fromYmd(year, month, day).getLunar();
  const lm = lunar.getMonth();
  const ld = lunar.getDay();
  for (const f of LUNAR_FESTIVALS) if (f.m === lm && f.d === ld) names.push(f.name);
  // 除夕：腊月最后一天（次日为正月初一）
  const nextDay = fromDayNum(toDayNum(year, month, day) + 1);
  const nl = Solar.fromYmd(nextDay.year, nextDay.month, nextDay.day).getLunar();
  if (nl.getMonth() === 1 && nl.getDay() === 1) names.push("除夕");
  return names;
}

// ---------- 收集条目 ----------
function collectEntries(today, customItems) {
  const todayNum = toDayNum(today.year, today.month, today.day);
  const map = new Map(); // key -> entry，用于去重
  const add = (name, date, daysLeft, type) => {
    const dateStr = formatYmd(date.year, date.month, date.day);
    const key = `${name}|${dateStr}`;
    const existing = map.get(key);
    if (existing) {
      if (!existing.types.includes(type)) existing.types.push(type);
      return;
    }
    map.set(key, { name, dateStr, date, daysLeft, types: [type] });
  };

  // A/B：生日 + 自定义纪念日
  const birthdayDedupe = new Set();
  for (const b of BUILTIN_ANNIVERSARIES) {
    const date = nextOccurrence(today, { kind: "solar", m: b.month, d: b.day });
    const daysLeft = toDayNum(date.year, date.month, date.day) - todayNum;
    birthdayDedupe.add(`${pad(b.month)}-${pad(b.day)}`);
    if (PERSONAL_REMIND_DAYS.includes(daysLeft)) add(b.title, date, daysLeft, "生日");
  }
  for (const item of customItems) {
    const res = nextAnniversary(today, item);
    if (!res) continue;
    // 数据库中已存在的生日记录：与内置生日去重
    if (
      !item.is_lunar &&
      /生日/.test(item.title) &&
      birthdayDedupe.has(item.target_date.slice(5, 10))
    ) {
      continue;
    }
    if (PERSONAL_REMIND_DAYS.includes(res.daysLeft)) {
      add(item.title, res.date, res.daysLeft, "纪念日");
    }
  }

  // C：日历节日
  for (const offset of FESTIVAL_REMIND_DAYS) {
    const date = fromDayNum(todayNum + offset);
    for (const name of festivalsOn(date)) add(name, date, offset, "节日");
  }
  return [...map.values()].sort((a, b) => a.daysLeft - b.daysLeft);
}

// 最近的下一个节日/纪念日（用于自检消息）
function findNextUpcoming(today, customItems) {
  const todayNum = toDayNum(today.year, today.month, today.day);
  for (let off = 0; off <= 400; off++) {
    const date = fromDayNum(todayNum + off);
    const names = festivalsOn(date);
    if (
      BUILTIN_ANNIVERSARIES.some((b) => b.month === date.month && b.day === date.day)
    ) {
      names.push(BUILTIN_ANNIVERSARIES[0].title);
    }
    for (const item of customItems) {
      const r = nextAnniversary(today, item);
      if (r && r.daysLeft === off) names.push(item.title);
    }
    if (names.length) return { names: [...new Set(names)], daysLeft: off, date };
  }
  return null;
}

// ---------- 消息渲染 ----------
const when = (n) => (n === 0 ? "今天" : `还有 ${n} 天`);

function renderMessage(entries, today) {
  const todays = entries.filter((e) => e.daysLeft === 0);
  const upcoming = entries.filter((e) => e.daysLeft > 0);
  const title = todays.length
    ? `🎉 今日：${todays.map((e) => e.name).join("、")}`
    : `⏰ 节日预告：${upcoming.map((e) => `${e.name}(${e.daysLeft}天)`).join("、")}`;

  const line = (e) =>
    `<li><b>${e.name}</b>（${e.dateStr}）${e.daysLeft === 0 ? "" : `· ${when(e.daysLeft)}`}${
      e.types.length > 1 ? ` <small>[${e.types.join("/")}]</small>` : ""
    }</li>`;

  let html = `<h3>📅 ${formatYmd(today.year, today.month, today.day)}</h3>`;
  if (todays.length) html += `<h3>🎉 今天</h3><ul>${todays.map(line).join("")}</ul>`;
  if (upcoming.length) html += `<h3>⏰ 即将到来</h3><ul>${upcoming.map(line).join("")}</ul>`;
  return { title, content: html };
}

function renderForConsole({ title, content }) {
  const text = content
    .replace(/<\/(h3|li|ul)>/g, "\n")
    .replace(/<li>/g, "  - ")
    .replace(/<[^>]+>/g, "");
  return `标题: ${title}\n正文:\n${text.trim()}`;
}

async function sendPushPlus({ title, content }) {
  const res = await fetch("https://www.pushplus.plus/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: PUSHPLUS_TOKEN, title, content, template: "html" }),
  });
  const data = await res.json();
  if (!res.ok || data.code !== 200) {
    throw new Error(`PushPlus API error: ${JSON.stringify(data)}`);
  }
  return data;
}

async function loadCustomItems() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.warn("[Warn] 无 Supabase 配置，跳过自定义纪念日（仅 dry-run 允许）");
    return [];
  }
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    // 脚本不使用 Realtime；为兼容本地 Node 20 提供占位 transport
    realtime: { transport: globalThis.WebSocket ?? class {} },
    global: { fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(10000) }) },
  });
  let lastErr;
  for (let i = 1; i <= 3; i++) {
    try {
      const { data, error } = await supabase.from("anniversaries").select("*");
      if (error) throw new Error(error.message);
      return data ?? [];
    } catch (e) {
      lastErr = e;
      console.warn(`[Warn] 读取纪念日失败(第${i}次): ${e.message}`);
    }
  }
  if (DRY_RUN) {
    console.warn("[Warn] dry-run 下数据库不可用，按无自定义纪念日继续");
    return [];
  }
  console.error("Failed to fetch anniversaries:", lastErr?.message);
  process.exit(1);
}
async function main() {
  const today = resolveToday();
  console.log(
    `[Info] 模拟/实际日期(Asia/Shanghai): ${formatYmd(today.year, today.month, today.day)} dryRun=${DRY_RUN} forceTest=${FORCE_TEST}`
  );
  const customItems = await loadCustomItems();
  console.log(`[Info] 自定义纪念日数量: ${customItems.length}`);

  const entries = collectEntries(today, customItems);
  let message;

  if (entries.length) {
    message = renderMessage(entries, today);
  } else if (FORCE_TEST) {
    const next = findNextUpcoming(today, customItems);
    const nextText = next
      ? `${next.names.join("、")}（${formatYmd(next.date.year, next.date.month, next.date.day)}，还有 ${next.daysLeft} 天）`
      : "暂无";
    message = {
      title: "✅ 推送通道自检成功",
      content: `<h3>✅ 推送通道自检成功</h3><p>日期：${formatYmd(today.year, today.month, today.day)}</p><p>下一个最近节日：<b>${nextText}</b></p>`,
    };
  } else {
    console.log("今日无推送");
    return;
  }

  if (DRY_RUN) {
    console.log("[Dry-run] 不调用推送接口：");
    console.log(renderForConsole(message));
    return;
  }
  await sendPushPlus(message);
  console.log(`[Sent] ${message.title}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error("Notification script failed:", err);
  process.exit(1);
});



