"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Gift as GiftIcon,
  Plus,
  ExternalLink,
  Pencil,
  Trash2,
  X,
  Upload,
  Lock,
  Globe,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import { uploadImage } from "@/lib/upload";
import { ImageLightbox, type LightboxImage } from "@/components/ImageLightbox";
import type { Gift, GiverRole } from "@/lib/types";
import { cn } from "@/lib/utils";

type FilterValue = "all" | GiverRole;

interface GiftFormState {
  title: string;
  price: string;
  gift_date: string;
  occasion: string;
  giver: GiverRole;
  item_url: string;
  image_url: string;
  notes: string;
  is_public: boolean;
}

const getDefaultForm = (): GiftFormState => ({
  title: "",
  price: "",
  gift_date: new Date().toISOString().slice(0, 10),
  occasion: "",
  giver: "me",
  item_url: "",
  image_url: "",
  notes: "",
  is_public: false,
});

export default function GiftsPage() {
  const { user, isConfigured } = useAuth();
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterValue>("all");

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<GiftFormState>(getDefaultForm);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Lightbox state
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const fetchGifts = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("gifts")
        .select("*")
        .order("gift_date", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        setGifts(data as Gift[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchGifts();
  }, [fetchGifts, user]);

  const filteredGifts = useMemo(() => {
    if (filter === "all") return gifts;
    return gifts.filter((g) => g.giver === filter);
  }, [gifts, filter]);

  const summary = useMemo(() => {
    let meTotal = 0;
    let partnerTotal = 0;
    for (const g of gifts) {
      const val = Number(g.price) || 0;
      if (g.giver === "me") meTotal += val;
      else partnerTotal += val;
    }
    return {
      count: gifts.length,
      meTotal,
      partnerTotal,
    };
  }, [gifts]);

  const openAddModal = () => {
    setEditingId(null);
    setForm(getDefaultForm());
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (gift: Gift) => {
    setEditingId(gift.id);
    setForm({
      title: gift.title,
      price: String(gift.price ?? 0),
      gift_date: gift.gift_date,
      occasion: gift.occasion ?? "",
      giver: gift.giver,
      item_url: gift.item_url ?? "",
      image_url: gift.image_url ?? "",
      notes: gift.notes ?? "",
      is_public: gift.is_public,
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const url = await uploadImage(file, "gifts");
      setForm((prev) => ({ ...prev, image_url: url }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const supabase = createClient();
      const payload = {
        title: form.title.trim(),
        price: Number(form.price) || 0,
        gift_date: form.gift_date,
        occasion: form.occasion.trim() || null,
        giver: form.giver,
        item_url: form.item_url.trim() || null,
        image_url: form.image_url.trim() || null,
        notes: form.notes.trim() || null,
        is_public: form.is_public,
      };

      if (editingId) {
        const { error } = await supabase
          .from("gifts")
          .update(payload)
          .eq("id", editingId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("gifts").insert(payload);
        if (error) throw error;
      }

      setModalOpen(false);
      await fetchGifts();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user || !window.confirm("确定要删除这条送礼记录吗？")) return;
    const supabase = createClient();
    await supabase.from("gifts").delete().eq("id", id);
    await fetchGifts();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
            <GiftIcon className="h-6 w-6 text-rose-500" />
            送礼记录
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            珍藏每一次互相准备的惊喜与心意
          </p>
        </div>

        {user && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-rose-500 px-5 py-2.5 text-sm font-medium text-white shadow-md shadow-rose-200 transition hover:bg-rose-600"
          >
            <Plus className="h-4 w-4" />
            添加礼物
          </button>
        )}
      </div>

      {/* Summary Bar (Auth Only) */}
      {user && (
        <div className="glass-card grid grid-cols-1 gap-4 rounded-2xl p-5 sm:grid-cols-3">
          <div>
            <p className="text-xs text-stone-500">礼物总数</p>
            <p className="mt-1 text-2xl font-bold text-stone-800 tabular-nums">
              {summary.count} 件
            </p>
          </div>
          <div>
            <p className="text-xs text-stone-500">我送出的累计金额</p>
            <p className="mt-1 text-2xl font-bold text-rose-500 tabular-nums">
              ¥{summary.meTotal.toFixed(2)}
            </p>
          </div>
          <div>
            <p className="text-xs text-stone-500">TA 送出的累计金额</p>
            <p className="mt-1 text-2xl font-bold text-pink-500 tabular-nums">
              ¥{summary.partnerTotal.toFixed(2)}
            </p>
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        {(
          [
            { value: "all", label: "全部" },
            { value: "me", label: "我送的" },
            { value: "partner", label: "TA送的" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setFilter(tab.value)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-medium transition",
              filter === tab.value
                ? "bg-rose-500 text-white shadow-sm"
                : "bg-white/80 text-stone-600 hover:bg-rose-50 hover:text-rose-600"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Gift Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-72 animate-pulse rounded-2xl bg-rose-100/40"
            />
          ))}
        </div>
      ) : filteredGifts.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-sm text-stone-500">
          暂无送礼记录{!user && "（部分私密记录需登录后查看）"}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGifts.map((gift) => (
            <div
              key={gift.id}
              className="glass-card flex flex-col overflow-hidden rounded-2xl transition hover:shadow-md"
            >
              {gift.image_url ? (
                <button
                  type="button"
                  onClick={() => {
                    setLightboxImages([
                      {
                        url: gift.image_url!,
                        caption: gift.title,
                        date: gift.gift_date,
                      },
                    ]);
                    setLightboxIndex(0);
                  }}
                  className="aspect-[4/3] w-full overflow-hidden bg-rose-50"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={gift.image_url}
                    alt={gift.title}
                    className="h-full w-full object-cover transition duration-300 hover:scale-105"
                  />
                </button>
              ) : (
                <div className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-rose-50 to-pink-50 text-rose-300">
                  <GiftIcon className="h-12 w-12" />
                </div>
              )}

              <div className="flex flex-1 flex-col p-5">
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-medium",
                      gift.giver === "me"
                        ? "bg-rose-100 text-rose-600"
                        : "bg-pink-100 text-pink-600"
                    )}
                  >
                    {gift.giver === "me" ? "我送的" : "TA送的"}
                  </span>
                  {gift.occasion && (
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                      {gift.occasion}
                    </span>
                  )}
                  {user && (
                    <span
                      title={gift.is_public ? "公开可见" : "仅登录可见"}
                      className="ml-auto text-stone-400"
                    >
                      {gift.is_public ? (
                        <Globe className="h-3.5 w-3.5" />
                      ) : (
                        <Lock className="h-3.5 w-3.5" />
                      )}
                    </span>
                  )}
                </div>

                <h3 className="text-base font-bold text-stone-800">
                  {gift.title}
                </h3>

                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-lg font-bold text-rose-500 tabular-nums">
                    ¥{Number(gift.price || 0).toFixed(2)}
                  </span>
                  <span className="text-xs text-stone-400">
                    {gift.gift_date}
                  </span>
                </div>

                {gift.notes && (
                  <p className="mt-2.5 line-clamp-3 text-xs leading-relaxed text-stone-600">
                    {gift.notes}
                  </p>
                )}

                <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                  {gift.item_url ? (
                    <a
                      href={gift.item_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50/70 px-3 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-100"
                    >
                      查看商品链接
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span />
                  )}

                  {user && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(gift)}
                        aria-label="编辑礼物"
                        className="rounded-lg p-1.5 text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(gift.id)}
                        aria-label="删除礼物"
                        className="rounded-lg p-1.5 text-stone-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-stone-800">
                {editingId ? "编辑礼物" : "添加新礼物"}
              </h2>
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
                  礼物名称 *
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="例如：拍立得相机"
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    金额 (¥)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.price}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, price: e.target.value }))
                    }
                    placeholder="0.00"
                    className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    送礼日期 *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.gift_date}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        gift_date: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    送礼人
                  </label>
                  <select
                    value={form.giver}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        giver: e.target.value as GiverRole,
                      }))
                    }
                    className="w-full rounded-xl border border-rose-100 bg-white px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                  >
                    <option value="me">我送的</option>
                    <option value="partner">TA送的</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-600">
                    场合/节日
                  </label>
                  <input
                    type="text"
                    value={form.occasion}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, occasion: e.target.value }))
                    }
                    placeholder="如：生日、七夕、惊喜"
                    className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  商品链接（可选）
                </label>
                <input
                  type="url"
                  value={form.item_url}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, item_url: e.target.value }))
                  }
                  placeholder="https://..."
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  礼物照片
                </label>
                <div className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-100">
                    <Upload className="h-4 w-4" />
                    {uploading ? "压缩上传中..." : "选择并上传图片"}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploading}
                      onChange={(e) => handleImageUpload(e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                  {form.image_url && (
                    <div className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={form.image_url}
                        alt="预览"
                        className="h-10 w-10 rounded-lg object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, image_url: "" }))
                        }
                        className="text-xs text-stone-400 hover:text-rose-500"
                      >
                        移除
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  备注/感想
                </label>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="记录当时的心情或小故事..."
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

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
                  className="h-4 w-4 rounded border-rose-300 text-rose-500 focus:ring-rose-400"
                />
                公开可见（默认关闭，保护金额隐私）
              </label>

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
                  disabled={saving || uploading}
                  className="rounded-xl bg-rose-500 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-600 disabled:opacity-60"
                >
                  {saving ? "保存中..." : "保存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ImageLightbox
        images={lightboxImages}
        currentIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  );
}
