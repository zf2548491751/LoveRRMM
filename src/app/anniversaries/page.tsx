"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CalendarHeart,
  Plus,
  Trash2,
  X,
  Bell,
  Moon,
  Sun,
  Lock,
  Globe,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import {
  getNextAnniversaryCountdown,
  formatLunarLabel,
} from "@/lib/date-utils";
import type { Anniversary } from "@/lib/types";
import { cn } from "@/lib/utils";

interface AnniversaryForm {
  title: string;
  target_date: string;
  is_lunar: boolean;
  lunar_month: number;
  lunar_day: number;
  repeat_yearly: boolean;
  remind_days_text: string;
  is_public: boolean;
}

const getDefaultForm = (): AnniversaryForm => ({
  title: "",
  target_date: new Date().toISOString().slice(0, 10),
  is_lunar: false,
  lunar_month: 1,
  lunar_day: 1,
  repeat_yearly: true,
  remind_days_text: "7, 1, 0",
  is_public: true,
});

export default function AnniversariesPage() {
  const { user, isConfigured } = useAuth();
  const [items, setItems] = useState<Anniversary[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<AnniversaryForm>(getDefaultForm);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchItems = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.from("anniversaries").select("*");
      if (!error && data) {
        setItems(data as Anniversary[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems, user]);

  const sortedItems = useMemo(() => {
    return items
      .map((item) => ({
        item,
        ...getNextAnniversaryCountdown(item),
      }))
      .sort((a, b) => {
        // Upcoming (>= 0) first, sorted ascending; past (< 0) at bottom
        if (a.daysLeft >= 0 && b.daysLeft < 0) return -1;
        if (a.daysLeft < 0 && b.daysLeft >= 0) return 1;
        if (a.daysLeft >= 0 && b.daysLeft >= 0) return a.daysLeft - b.daysLeft;
        return b.daysLeft - a.daysLeft;
      });
  }, [items]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const remindDays = form.remind_days_text
        .split(/[,，\s]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0);

      const supabase = createClient();
      const { error } = await supabase.from("anniversaries").insert({
        title: form.title.trim(),
        target_date: form.target_date,
        is_lunar: form.is_lunar,
        lunar_month: form.is_lunar ? form.lunar_month : null,
        lunar_day: form.is_lunar ? form.lunar_day : null,
        repeat_yearly: form.repeat_yearly,
        remind_days_before: remindDays.length > 0 ? remindDays : [7, 1, 0],
        is_public: form.is_public,
      });

      if (error) throw error;

      setModalOpen(false);
      setForm(getDefaultForm());
      await fetchItems();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user || !window.confirm("确定要删除这个纪念日吗？")) return;
    const supabase = createClient();
    await supabase.from("anniversaries").delete().eq("id", id);
    await fetchItems();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
            <CalendarHeart className="h-6 w-6 text-rose-500" />
            纪念日与特色节日
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            支持公历与农历生日自动推算，配合微信定时提醒不错过每个重要日子
          </p>
        </div>

        {user && (
          <button
            type="button"
            onClick={() => {
              setForm(getDefaultForm());
              setErrorMsg(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-rose-500 px-5 py-2.5 text-sm font-medium text-white shadow-md shadow-rose-200 transition hover:bg-rose-600"
          >
            <Plus className="h-4 w-4" />
            添加纪念日
          </button>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-32 animate-pulse rounded-2xl bg-rose-100/40"
            />
          ))}
        </div>
      ) : sortedItems.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-sm text-stone-500">
          还没有添加纪念日，快来记录彼此的生日和特别日子吧
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sortedItems.map(({ item, nextSolarDate, daysLeft }) => {
            const isToday = daysLeft === 0;
            const isPast = daysLeft < 0;

            return (
              <div
                key={item.id}
                className={cn(
                  "glass-card flex items-center justify-between gap-4 rounded-2xl p-5 transition hover:shadow-md",
                  isToday && "border-rose-300 bg-rose-50/70"
                )}
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-lg font-bold text-stone-800">
                      {item.title}
                    </h3>
                    {item.is_lunar ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                        <Moon className="h-3 w-3" />
                        {formatLunarLabel(item.lunar_month, item.lunar_day)}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-600">
                        <Sun className="h-3 w-3" />
                        公历
                      </span>
                    )}
                    {user && (
                      <span
                        title={item.is_public ? "公开" : "私密"}
                        className="text-stone-400"
                      >
                        {item.is_public ? (
                          <Globe className="h-3.5 w-3.5" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" />
                        )}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-stone-500">
                    下次公历日期：
                    <span className="font-medium text-stone-700">
                      {nextSolarDate}
                    </span>
                    {!item.repeat_yearly && "（不重复）"}
                  </p>

                  {item.remind_days_before &&
                    item.remind_days_before.length > 0 && (
                      <p className="inline-flex items-center gap-1 text-xs text-stone-400">
                        <Bell className="h-3 w-3" />
                        提前 {item.remind_days_before.join(" / ")} 天微信提醒
                      </p>
                    )}
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  <div
                    className={cn(
                      "rounded-2xl px-4 py-2 text-center font-bold",
                      isToday
                        ? "bg-rose-500 text-white shadow-md shadow-rose-200"
                        : isPast
                        ? "bg-stone-100 text-stone-500"
                        : "bg-rose-50 text-rose-600"
                    )}
                  >
                    {isToday ? (
                      <span className="text-sm">就是今天!</span>
                    ) : isPast ? (
                      <span className="text-xs">已过去 {Math.abs(daysLeft)} 天</span>
                    ) : (
                      <div>
                        <span className="text-xs font-normal">还有</span>
                        <div className="text-2xl leading-tight tabular-nums">
                          {daysLeft}
                          <span className="ml-0.5 text-xs font-normal">天</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {user && (
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      aria-label="删除纪念日"
                      className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-stone-800">添加纪念日</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-4 rounded-xl bg-rose-50 p-3 text-xs text-rose-600">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  纪念日名称 *
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="例如：在一起纪念日 / TA的农历生日"
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, is_lunar: false }))
                  }
                  className={cn(
                    "flex-1 rounded-xl border py-2 text-xs font-medium transition",
                    !form.is_lunar
                      ? "border-rose-400 bg-rose-50 text-rose-600"
                      : "border-stone-200 text-stone-500"
                  )}
                >
                  公历日期
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      is_lunar: true,
                      repeat_yearly: true,
                    }))
                  }
                  className={cn(
                    "flex-1 rounded-xl border py-2 text-xs font-medium transition",
                    form.is_lunar
                      ? "border-amber-400 bg-amber-50 text-amber-700"
                      : "border-stone-200 text-stone-500"
                  )}
                >
                  农历每年重复
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  原始公历日期 *
                </label>
                <input
                  type="date"
                  required
                  value={form.target_date}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      target_date: e.target.value,
                    }))
                  }
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              {form.is_lunar && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">
                      农历月份 (1-12)
                    </label>
                    <select
                      value={form.lunar_month}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          lunar_month: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-xl border border-rose-100 bg-white px-3 py-2 text-sm outline-none focus:border-rose-400"
                    >
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                        <option key={m} value={m}>
                          {m} 月
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-600">
                      农历日期 (1-30)
                    </label>
                    <select
                      value={form.lunar_day}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          lunar_day: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-xl border border-rose-100 bg-white px-3 py-2 text-sm outline-none focus:border-rose-400"
                    >
                      {Array.from({ length: 30 }, (_, i) => i + 1).map((d) => (
                        <option key={d} value={d}>
                          {d} 日
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  微信提前提醒天数（英文逗号分隔）
                </label>
                <input
                  type="text"
                  value={form.remind_days_text}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      remind_days_text: e.target.value,
                    }))
                  }
                  placeholder="7, 1, 0"
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-xs text-stone-600">
                  <input
                    type="checkbox"
                    checked={form.repeat_yearly}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        repeat_yearly: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-rose-300 text-rose-500"
                  />
                  每年重复计算倒计时
                </label>

                <label className="flex items-center gap-2 text-xs text-stone-600">
                  <input
                    type="checkbox"
                    checked={form.is_public}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        is_public: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-rose-300 text-rose-500"
                  />
                  公开可见
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-sm text-stone-500 hover:bg-stone-100"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-rose-500 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-600 disabled:opacity-60"
                >
                  {saving ? "保存中..." : "保存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
