"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Upload,
  Image as ImageIcon,
  Lock,
  Globe,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import { uploadImage } from "@/lib/upload";
import { ImageLightbox, type LightboxImage } from "@/components/ImageLightbox";
import type { PromiseAuthor, PromiseItem } from "@/lib/types";
import { cn } from "@/lib/utils";

type FilterStatus = "all" | "pending" | "completed";

const AUTHOR_LABELS: Record<PromiseAuthor, string> = {
  me: "我的承诺",
  partner: "TA的承诺",
  both: "共同约定",
};

export default function PromisesPage() {
  const { user, isConfigured } = useAuth();
  const [promises, setPromises] = useState<PromiseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterStatus>("all");

  // Add form state
  const [content, setContent] = useState("");
  const [author, setAuthor] = useState<PromiseAuthor>("both");
  const [isPublic, setIsPublic] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Proof uploading state (by promise id)
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  // Lightbox
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const fetchPromises = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("promises")
        .select("*")
        .order("is_completed", { ascending: true })
        .order("created_at", { ascending: false });

      if (!error && data) {
        setPromises(data as PromiseItem[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchPromises();
  }, [fetchPromises, user]);

  const filtered = useMemo(() => {
    if (filter === "pending") return promises.filter((p) => !p.is_completed);
    if (filter === "completed") return promises.filter((p) => p.is_completed);
    return promises;
  }, [promises, filter]);

  const handleAdd = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || !content.trim()) return;

    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from("promises").insert({
        content: content.trim(),
        author,
        is_public: isPublic,
      });
      if (!error) {
        setContent("");
        setAuthor("both");
        setIsPublic(true);
        await fetchPromises();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleComplete = async (item: PromiseItem) => {
    if (!user) return;
    const nextCompleted = !item.is_completed;
    const supabase = createClient();
    await supabase
      .from("promises")
      .update({
        is_completed: nextCompleted,
        completed_at: nextCompleted ? new Date().toISOString() : null,
      })
      .eq("id", item.id);
    await fetchPromises();
  };

  const handleUploadProof = async (item: PromiseItem, file: File | undefined) => {
    if (!user || !file) return;
    setUploadingId(item.id);
    try {
      const url = await uploadImage(file, "promises");
      const supabase = createClient();
      await supabase
        .from("promises")
        .update({
          proof_image_url: url,
          is_completed: true,
          completed_at: item.completed_at ?? new Date().toISOString(),
        })
        .eq("id", item.id);
      await fetchPromises();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "上传证明照片失败");
    } finally {
      setUploadingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user || !window.confirm("确定要删除这条承诺吗？")) return;
    const supabase = createClient();
    await supabase.from("promises").delete().eq("id", id);
    await fetchPromises();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
          <CheckCircle2 className="h-6 w-6 text-rose-500" />
          我们的承诺
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          许下的每一个心愿，都要一起认真兑现
        </p>
      </div>

      {/* Add Promise Form (Auth Only) */}
      {user && (
        <form
          onSubmit={handleAdd}
          className="glass-card space-y-3 rounded-2xl p-5"
        >
          <textarea
            rows={2}
            required
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="写下新的承诺或约定，例如：一起去看一次海边日出..."
            className="w-full resize-none rounded-xl border border-rose-100 bg-white px-4 py-2.5 text-sm outline-none focus:border-rose-400"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={author}
                onChange={(e) => setAuthor(e.target.value as PromiseAuthor)}
                className="rounded-xl border border-rose-100 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-rose-400"
              >
                <option value="both">共同约定</option>
                <option value="me">我的承诺</option>
                <option value="partner">TA的承诺</option>
              </select>

              <label className="flex items-center gap-1.5 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="h-4 w-4 rounded border-rose-300 text-rose-500"
                />
                公开展示
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 disabled:opacity-60"
            >
              <Plus className="h-4 w-4" />
              {submitting ? "添加中..." : "许下承诺"}
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        {(
          [
            { value: "all", label: `全部 (${promises.length})` },
            {
              value: "pending",
              label: `待实现 (${promises.filter((p) => !p.is_completed).length})`,
            },
            {
              value: "completed",
              label: `已兑现 (${promises.filter((p) => p.is_completed).length})`,
            },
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

      {/* Promise List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-2xl bg-rose-100/40"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-sm text-stone-500">
          当前分类下还没有承诺记录
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <div
              key={item.id}
              className={cn(
                "glass-card flex flex-col justify-between gap-4 rounded-2xl p-5 transition sm:flex-row sm:items-center",
                item.is_completed && "bg-emerald-50/40 border-emerald-100"
              )}
            >
              <div className="flex items-start gap-3.5">
                <button
                  type="button"
                  disabled={!user}
                  onClick={() => handleToggleComplete(item)}
                  aria-label="切换承诺状态"
                  className={cn(
                    "mt-0.5 shrink-0 transition",
                    user ? "cursor-pointer hover:scale-110" : "cursor-default"
                  )}
                >
                  {item.is_completed ? (
                    <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                  ) : (
                    <Circle className="h-6 w-6 text-rose-300" />
                  )}
                </button>

                <div className="space-y-1.5">
                  <p
                    className={cn(
                      "text-sm font-medium leading-relaxed text-stone-800 sm:text-base",
                      item.is_completed && "text-stone-500 line-through"
                    )}
                  >
                    {item.content}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
                    <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-600">
                      {AUTHOR_LABELS[item.author]}
                    </span>
                    {item.is_completed && item.completed_at && (
                      <span className="text-emerald-600">
                        兑现于 {item.completed_at.slice(0, 10)}
                      </span>
                    )}
                    {user && (
                      <span title={item.is_public ? "公开" : "私密"}>
                        {item.is_public ? (
                          <Globe className="h-3.5 w-3.5" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" />
                        )}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-center">
                {item.proof_image_url && (
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxImages([
                        {
                          url: item.proof_image_url!,
                          caption: `兑现证明：${item.content}`,
                          date: item.completed_at?.slice(0, 10) ?? null,
                        },
                      ]);
                      setLightboxIndex(0);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    查看证明
                  </button>
                )}

                {user && item.is_completed && (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingId === item.id
                      ? "上传中..."
                      : item.proof_image_url
                      ? "更换证明"
                      : "上传证明"}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingId === item.id}
                      onChange={(e) =>
                        handleUploadProof(item, e.target.files?.[0])
                      }
                      className="hidden"
                    />
                  </label>
                )}

                {user && (
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    aria-label="删除承诺"
                    className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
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
