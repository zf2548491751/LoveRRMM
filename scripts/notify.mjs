import { createClient } from "@supabase/supabase-js";
import lunarPkg from "lunar-javascript";

const { Lunar, Solar } = lunarPkg;

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUSHPLUS_TOKEN = process.env.PUSHPLUS_TOKEN;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !PUSHPLUS_TOKEN) {
  console.error(
    "Missing required environment variables: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PUSHPLUS_TOKEN"
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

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

function toUtcDayNumber(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function formatYmd(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function clampSolarDate(year, month, day) {
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: Math.min(day, maxDay) };
}

function lunarToSolarParts(lunarYear, lunarMonth, lunarDay) {
  let day = lunarDay;
  while (day >= 28) {
    try {
      const solar = Lunar.fromYmd(lunarYear, lunarMonth, day).getSolar();
      return {
        year: solar.getYear(),
        month: solar.getMonth(),
        day: solar.getDay(),
      };
    } catch {
      day -= 1;
    }
  }
  const solar = Lunar.fromYmd(lunarYear, lunarMonth, Math.max(1, lunarDay)).getSolar();
  return {
    year: solar.getYear(),
    month: solar.getMonth(),
    day: solar.getDay(),
  };
}

function getNextAnniversaryCountdown(anniversary) {
  const today = getShanghaiTodayParts();
  const todayNum = toUtcDayNumber(today.year, today.month, today.day);

  if (!anniversary.repeat_yearly) {
    const [y, m, d] = anniversary.target_date.split("-").map(Number);
    return {
      nextSolarDate: formatYmd(y, m, d),
      daysLeft: toUtcDayNumber(y, m, d) - todayNum,
    };
  }

  if (!anniversary.is_lunar) {
    const [, m, d] = anniversary.target_date.split("-").map(Number);
    let candidate = clampSolarDate(today.year, m, d);
    let diff =
      toUtcDayNumber(candidate.year, candidate.month, candidate.day) - todayNum;
    if (diff < 0) {
      candidate = clampSolarDate(today.year + 1, m, d);
      diff =
        toUtcDayNumber(candidate.year, candidate.month, candidate.day) - todayNum;
    }
    return {
      nextSolarDate: formatYmd(candidate.year, candidate.month, candidate.day),
      daysLeft: diff,
    };
  }

  const lunarMonth = anniversary.lunar_month ?? 1;
  const lunarDay = anniversary.lunar_day ?? 1;
  const currentLunarYear = Solar.fromYmd(today.year, today.month, today.day)
    .getLunar()
    .getYear();

  let candidate = lunarToSolarParts(currentLunarYear, lunarMonth, lunarDay);
  let diff =
    toUtcDayNumber(candidate.year, candidate.month, candidate.day) - todayNum;
  if (diff < 0) {
    candidate = lunarToSolarParts(currentLunarYear + 1, lunarMonth, lunarDay);
    diff =
      toUtcDayNumber(candidate.year, candidate.month, candidate.day) - todayNum;
  }

  return {
    nextSolarDate: formatYmd(candidate.year, candidate.month, candidate.day),
    daysLeft: diff,
  };
}

async function sendPushPlus({ title, content }) {
  const res = await fetch("https://www.pushplus.plus/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: PUSHPLUS_TOKEN,
      title,
      content,
      template: "html",
    }),
  });

  const data = await res.json();
  if (!res.ok || data.code !== 200) {
    throw new Error(`PushPlus API error: ${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  const { data: anniversaries, error } = await supabase
    .from("anniversaries")
    .select("*");

  if (error) {
    console.error("Failed to fetch anniversaries:", error.message);
    process.exit(1);
  }

  if (!anniversaries || anniversaries.length === 0) {
    console.log("No anniversaries found.");
    return;
  }

  let sentCount = 0;

  for (const item of anniversaries) {
    const { nextSolarDate, daysLeft } = getNextAnniversaryCountdown(item);
    const remindDays = Array.isArray(item.remind_days_before)
      ? item.remind_days_before
      : [7, 1, 0];

    console.log(
      `[Check] ${item.title}: next=${nextSolarDate}, daysLeft=${daysLeft}, remindDays=[${remindDays.join(",")}]`
    );

    if (remindDays.includes(daysLeft)) {
      const title = `纪念日提醒：${item.title}`;
      const content =
        daysLeft === 0
          ? `今天就是【${item.title}】（日期：${nextSolarDate}），祝你们开心幸福！`
          : `距离【${item.title}】还有 ${daysLeft} 天（日期：${nextSolarDate}），记得提前准备哦！`;

      await sendPushPlus({ title, content });
      sentCount += 1;
      console.log(`[Sent] ${title}`);
    }
  }

  console.log(`Done. Total notifications sent: ${sentCount}`);
}

main().catch((err) => {
  console.error("Notification script failed:", err);
  process.exit(1);
});
