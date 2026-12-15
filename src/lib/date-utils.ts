import { differenceInCalendarDays, format } from "date-fns";
import { Lunar, Solar } from "lunar-javascript";

export interface AnniversaryCountdownInput {
  target_date: string;
  is_lunar: boolean;
  lunar_month?: number | null;
  lunar_day?: number | null;
  repeat_yearly: boolean;
}

export interface AnniversaryCountdownResult {
  nextSolarDate: string;
  daysLeft: number;
}

function getTodayDateParts(): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.format(new Date()).split("-").map(Number);
  return { year: parts[0], month: parts[1], day: parts[2] };
}

function parseYmd(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function makeSolarDate(year: number, month: number, day: number): Date {
  // Clamp day to valid days in the month (e.g., Feb 29 -> Feb 28 in non-leap years)
  const maxDay = new Date(year, month, 0).getDate();
  return new Date(year, month - 1, Math.min(day, maxDay));
}

function lunarToSolarDate(lunarYear: number, lunarMonth: number, lunarDay: number): Date {
  let day = lunarDay;
  while (day >= 28) {
    try {
      const solar = Lunar.fromYmd(lunarYear, lunarMonth, day).getSolar();
      return new Date(solar.getYear(), solar.getMonth() - 1, solar.getDay());
    } catch {
      day -= 1;
    }
  }
  const solar = Lunar.fromYmd(lunarYear, lunarMonth, Math.max(1, lunarDay)).getSolar();
  return new Date(solar.getYear(), solar.getMonth() - 1, solar.getDay());
}

export function getDaysTogether(startDate: string): number {
  if (!startDate) return 0;
  const { year, month, day } = getTodayDateParts();
  const today = new Date(year, month - 1, day);
  const start = parseYmd(startDate);
  const diff = differenceInCalendarDays(today, start);
  return diff >= 0 ? diff + 1 : 0;
}

export function getNextAnniversaryCountdown(
  anniversary: AnniversaryCountdownInput
): AnniversaryCountdownResult {
  const { year: todayYear, month: todayMonth, day: todayDay } = getTodayDateParts();
  const today = new Date(todayYear, todayMonth - 1, todayDay);

  if (!anniversary.repeat_yearly) {
    const target = parseYmd(anniversary.target_date);
    return {
      nextSolarDate: format(target, "yyyy-MM-dd"),
      daysLeft: differenceInCalendarDays(target, today),
    };
  }

  if (!anniversary.is_lunar) {
    const [, m, d] = anniversary.target_date.split("-").map(Number);
    let candidate = makeSolarDate(todayYear, m, d);
    if (differenceInCalendarDays(candidate, today) < 0) {
      candidate = makeSolarDate(todayYear + 1, m, d);
    }
    return {
      nextSolarDate: format(candidate, "yyyy-MM-dd"),
      daysLeft: differenceInCalendarDays(candidate, today),
    };
  }

  // Lunar yearly repeat
  const lunarMonth = anniversary.lunar_month ?? 1;
  const lunarDay = anniversary.lunar_day ?? 1;
  const currentLunarYear = Solar.fromYmd(todayYear, todayMonth, todayDay)
    .getLunar()
    .getYear();

  let candidate = lunarToSolarDate(currentLunarYear, lunarMonth, lunarDay);
  if (differenceInCalendarDays(candidate, today) < 0) {
    candidate = lunarToSolarDate(currentLunarYear + 1, lunarMonth, lunarDay);
  }

  return {
    nextSolarDate: format(candidate, "yyyy-MM-dd"),
    daysLeft: differenceInCalendarDays(candidate, today),
  };
}

export function formatLunarLabel(month?: number | null, day?: number | null): string {
  if (!month || !day) return "";
  const months = [
    "",
    "正月",
    "二月",
    "三月",
    "四月",
    "五月",
    "六月",
    "七月",
    "八月",
    "九月",
    "十月",
    "冬月",
    "腊月",
  ];
  const days = [
    "",
    "初一",
    "初二",
    "初三",
    "初四",
    "初五",
    "初六",
    "初七",
    "初八",
    "初九",
    "初十",
    "十一",
    "十二",
    "十三",
    "十四",
    "十五",
    "十六",
    "十七",
    "十八",
    "十九",
    "二十",
    "廿一",
    "廿二",
    "廿三",
    "廿四",
    "廿五",
    "廿六",
    "廿七",
    "廿八",
    "廿九",
    "三十",
  ];
  return `农历${months[month] ?? `${month}月`}${days[day] ?? `${day}日`}`;
}
