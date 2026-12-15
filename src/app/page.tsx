"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Heart,
  CalendarHeart,
  CheckCircle2,
  BookHeart,
  Images,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import {
  getDaysTogether,
  getNextAnniversaryCountdown,
  formatLunarLabel,
} from "@/lib/date-utils";
import type { Anniversary, Moment } from "@/lib/types";

interface HomeStats {
  completedPromises: number;
  totalMoments: number;
  totalPhotos: number;
}

interface NextAnniversaryInfo {
  item: Anniversary;
  nextSolarDate: string;
  daysLeft: number;
}

const CATEGORY_LABELS: Record<Moment["category"], string> = {
  together: "一起经历",
  me: "我的日常",
  partner: "TA的日常",
};

export default function HomePage() {
  const { user, isConfigured } = useAuth();
  const startDate = process.env.NEXT_PUBLIC_COUPLE_START_DATE || "2024-01-01";
  const siteTitle = process.env.NEXT_PUBLIC_SITE_TITLE || "Our Space";
  const daysTogether = getDaysTogether(startDate);

  const [stats, setStats] = useState<HomeStats>({
    completedPromises: 0,
    totalMoments: 0,
    totalPhotos: 0,
  });
  const [nextAnniversary, setNextAnniversary] =
    useState<NextAnniversaryInfo | null>(null);
  const [recentMoments, setRecentMoments] = useState<Moment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }

    let active = true;
    const supabase = createClient();

    async function loadDashboard() {
      setLoading(true);
      try {
        const [promisesRes, momentsCountRes, photosRes, annivRes, recentRes] =
          await Promise.all([
            supabase
              .from("promises")
              .select("id", { count: "exact", head: true })
              .eq("is_completed", true),
            supabase
              .from("moments")
              .select("id", { count: "exact", head: true }),
            supabase.from("photos").select("id", { count: "exact", head: true }),
            supabase.from("anniversaries").select("*"),
            supabase
              .from("moments")
              .select("*")
              .order("moment_date", { ascending: false })
              .order("created_at", { ascending: false })
              .limit(3),
          ]);

        if (!active) return;

        setStats({
          completedPromises: promisesRes.count ?? 0,
          totalMoments: momentsCountRes.count ?? 0,
          totalPhotos: photosRes.count ?? 0,
        });

        const anniversaries = (annivRes.data as Anniversary[] | null) ?? [];
        const upcoming = anniversaries
          .map((item) => {
            const countdown = getNextAnniversaryCountdown(item);
            return { item, ...countdown };
          })
          .filter((entry) => entry.daysLeft >= 0)
          .sort((a, b) => a.daysLeft - b.daysLeft);

        setNextAnniversary(upcoming[0] ?? null);
        setRecentMoments((recentRes.data as Moment[] | null) ?? []);
      } catch {
        // Silently degrade if tables haven't been initialized yet
      } finally {
        if (active) setLoading(false);
      }
    }

    loadDashboard();
    return () => {
      active = false;
    };
  }, [isConfigured, user]);

  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-rose-500 via-rose-400 to-pink-400 p-8 text-white shadow-xl shadow-rose-200/60 sm:p-12">
        <div className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full bg-white/15 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 left-12 h-48 w-48 rounded-full bg-pink-200/20 blur-2xl" />

        <div className="relative flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3.5 py-1 text-xs font-medium backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{siteTitle} · 始于 {startDate}</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
              在一起的第{" "}
              <span className="inline-block rounded-2xl bg-white/20 px-4 py-1 tabular-nums backdrop-blur-sm">
                {daysTogether}
              </span>{" "}
              天
            </h1>
            <p className="max-w-lg text-sm text-rose-50 sm:text-base">
              记录每一份用心挑选的礼物、每一个认真兑现的承诺，以及属于我们的平凡与浪漫瞬间。
            </p>
          </div>

          {/* Next Upcoming Anniversary Highlight */}
          <div className="w-full rounded-2xl bg-white/15 p-5 backdrop-blur-md md:w-72">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-rose-100">
              <CalendarHeart className="h-4 w-4" />
              <span>下一个纪念日</span>
            </div>
            {loading ? (
              <div className="h-14 animate-pulse rounded-xl bg-white/20" />
            ) : nextAnniversary ? (
              <div>
                <p className="truncate text-lg font-bold">
                  {nextAnniversary.item.title}
                </p>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-xs text-rose-100">
                    {nextAnniversary.nextSolarDate}
                    {nextAnniversary.item.is_lunar
                      ? ` · ${formatLunarLabel(
                          nextAnniversary.item.lunar_month,
                          nextAnniversary.item.lunar_day
                        )}`
                      : ""}
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-rose-500">
                    {nextAnniversary.daysLeft === 0
                      ? "就是今天!"
                      : `还有 ${nextAnniversary.daysLeft} 天`}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-rose-50">暂未添加纪念日</p>
                <Link
                  href="/anniversaries"
                  className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4 hover:text-white"
                >
                  去添加一个 <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Configuration Notice if env not set */}
      {!isConfigured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-800">
          当前尚未配置 Supabase 环境变量。请在项目根目录创建{" "}
          <code className="rounded bg-amber-100 px-1.5 py-0.5">.env.local</code>{" "}
          并执行{" "}
          <code className="rounded bg-amber-100 px-1.5 py-0.5">
            supabase/schema.sql
          </code>{" "}
          后即可完整使用所有功能。
        </div>
      )}

      {/* Quick Stats Summary */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Link
          href="/promises"
          className="glass-card group flex items-center justify-between rounded-2xl p-5 transition hover:-translate-y-0.5 hover:border-rose-200 hover:shadow-md"
        >
          <div>
            <p className="text-xs font-medium text-stone-500">已兑现的承诺</p>
            <p className="mt-1 text-3xl font-bold text-stone-800 tabular-nums">
              {loading ? "-" : stats.completedPromises}
            </p>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-500 transition group-hover:scale-105">
            <CheckCircle2 className="h-6 w-6" />
          </div>
        </Link>

        <Link
          href="/moments"
          className="glass-card group flex items-center justify-between rounded-2xl p-5 transition hover:-translate-y-0.5 hover:border-rose-200 hover:shadow-md"
        >
          <div>
            <p className="text-xs font-medium text-stone-500">共同与各自经历</p>
            <p className="mt-1 text-3xl font-bold text-stone-800 tabular-nums">
              {loading ? "-" : stats.totalMoments}
            </p>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-500 transition group-hover:scale-105">
            <BookHeart className="h-6 w-6" />
          </div>
        </Link>

        <Link
          href="/gallery"
          className="glass-card group flex items-center justify-between rounded-2xl p-5 transition hover:-translate-y-0.5 hover:border-rose-200 hover:shadow-md"
        >
          <div>
            <p className="text-xs font-medium text-stone-500">相册照片数</p>
            <p className="mt-1 text-3xl font-bold text-stone-800 tabular-nums">
              {loading ? "-" : stats.totalPhotos}
            </p>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-pink-50 text-pink-500 transition group-hover:scale-105">
            <Images className="h-6 w-6" />
          </div>
        </Link>
      </section>

      {/* Recent 3 Moments */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Heart className="h-5 w-5 fill-rose-400 text-rose-400" />
            <h2 className="text-xl font-bold text-stone-800">最近点滴</h2>
          </div>
          <Link
            href="/moments"
            className="inline-flex items-center gap-1 text-sm font-medium text-rose-500 hover:text-rose-600"
          >
            查看全部 <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-44 animate-pulse rounded-2xl bg-rose-100/40"
              />
            ))}
          </div>
        ) : recentMoments.length === 0 ? (
          <div className="glass-card rounded-2xl p-10 text-center text-sm text-stone-500">
            还没有记录任何经历，去写下第一条属于你们的故事吧。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {recentMoments.map((moment) => (
              <Link
                key={moment.id}
                href="/moments"
                className="glass-card flex flex-col justify-between rounded-2xl p-5 transition hover:-translate-y-0.5 hover:border-rose-200 hover:shadow-md"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-600">
                      {CATEGORY_LABELS[moment.category]}
                    </span>
                    <span className="text-stone-400">{moment.moment_date}</span>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-stone-700">
                    {moment.content}
                  </p>
                </div>

                {moment.images && moment.images.length > 0 && (
                  <div className="mt-4 grid grid-cols-3 gap-1.5">
                    {moment.images.slice(0, 3).map((img, idx) => (
                      <div
                        key={idx}
                        className="aspect-square overflow-hidden rounded-lg bg-rose-50"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img}
                          alt="经历配图"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
