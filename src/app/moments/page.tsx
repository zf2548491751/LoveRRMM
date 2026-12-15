"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BookHeart,
  Upload,
  Trash2,
  X,
  Send,
  Lock,
  Globe,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import { uploadImage } from "@/lib/upload";
import { ImageLightbox, type LightboxImage } from "@/components/ImageLightbox";
import type { Moment, MomentCategory } from "@/lib/types";
import { cn } from "@/lib/utils";

type TabFilter = "all" | MomentCategory;

const CATEGORY_META: Record<
  MomentCategory,
  { label: string; badgeClass: string }
> = {
  together: { label: "一起经历", badgeClass: "bg-rose-100 text-rose-600" },
  me: { label: "我的日常", badgeClass: "bg-sky-100 text-sky-600" },
  partner: { label: "TA的日常", badgeClass: "bg-pink-100 text-pink-600" },
};

export default function MomentsPage() {
  const { user, isConfigured } = useAuth();
  const [moments, setMoments] = useState<Moment[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabFilter>("all");

  // Post form state
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<MomentCategory>("together");
  const [momentDate, setMomentDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [images, setImages] = useState<string[]>([]);
  const [isPublic, setIsPublic] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Lightbox
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const fetchMoments = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("moments")
        .select("*")
        .order("moment_date", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        setMoments(data as Moment[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchMoments();
  }, [fetchMoments, user]);

  const filtered = useMemo(() => {
    if (activeTab === "all") return moments;
    return moments.filter((m) => m.category === activeTab);
  }, [moments, activeTab]);

  const handleMultiUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploadedUrls: string[] = [];
      for (const file of Array.from(fileList)) {
        const url = await uploadImage(file, "moments");
        uploadedUrls.push(url);
      }
      setImages((prev) => [...prev, ...uploadedUrls]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "图片上传失败");
    } finally {
      setUploading(false);
    }
  };

  const handlePost = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || !content.trim()) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.from("moments").insert({
        content: content.trim(),
        category,
        moment_date: momentDate,
        images,
        is_public: isPublic,
      });

      if (error) throw error;

      setContent("");
      setCategory("together");
      setMomentDate(new Date().toISOString().slice(0, 10));
      setImages([]);
      setIsPublic(true);
      await fetchMoments();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "发布失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user || !window.confirm("确定要删除这条动态吗？")) return;
    const supabase = createClient();
    await supabase.from("moments").delete().eq("id", id);
    await fetchMoments();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
          <BookHeart className="h-6 w-6 text-rose-500" />
          共同与各自经历
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          把平凡的日常与闪闪发光的瞬间都存进时间轴里
        </p>
      </div>

      {/* Post Form (Auth Only) */}
      {user && (
        <form
          onSubmit={handlePost}
          className="glass-card space-y-4 rounded-2xl p-5"
        >
          {errorMsg && (
            <div className="rounded-xl bg-rose-50 p-3 text-xs text-rose-600">
              {errorMsg}
            </div>
          )}

          <textarea
            rows={3}
            required
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="记录今天发生的小事、旅行回忆，或者想对TA说的话..."
            className="w-full resize-none rounded-xl border border-rose-100 bg-white px-4 py-3 text-sm outline-none focus:border-rose-400"
          />

          {images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {images.map((url, idx) => (
                <div
                  key={url + idx}
                  className="relative h-20 w-20 overflow-hidden rounded-xl border border-rose-100"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt="待发布图片"
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setImages((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MomentCategory)}
                className="rounded-xl border border-rose-100 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-rose-400"
              >
                <option value="together">一起经历</option>
                <option value="me">我的日常</option>
                <option value="partner">TA的日常</option>
              </select>

              <input
                type="date"
                value={momentDate}
                onChange={(e) => setMomentDate(e.target.value)}
                className="rounded-xl border border-rose-100 bg-white px-3 py-1.5 text-xs text-stone-700 outline-none focus:border-rose-400"
              />

              <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-100">
                <Upload className="h-3.5 w-3.5" />
                {uploading ? "上传中..." : "添加图片"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={uploading}
                  onChange={(e) => handleMultiUpload(e.target.files)}
                  className="hidden"
                />
              </label>

              <label className="flex items-center gap-1.5 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="h-4 w-4 rounded border-rose-300 text-rose-500"
                />
                公开
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting || uploading}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-600 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "发布中..." : "发布动态"}
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { value: "all", label: "全部" },
            { value: "together", label: "一起经历" },
            { value: "me", label: "我的日常" },
            { value: "partner", label: "TA的日常" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setActiveTab(tab.value)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-medium transition",
              activeTab === tab.value
                ? "bg-rose-500 text-white shadow-sm"
                : "bg-white/80 text-stone-600 hover:bg-rose-50 hover:text-rose-600"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Timeline Feed */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-36 animate-pulse rounded-2xl bg-rose-100/40"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-sm text-stone-500">
          这里还没有动态记录
        </div>
      ) : (
        <div className="relative space-y-5 before:absolute before:bottom-4 before:left-3.5 before:top-4 before:w-0.5 before:bg-rose-100 sm:before:left-5">
          {filtered.map((moment) => {
            const meta = CATEGORY_META[moment.category];
            return (
              <article
                key={moment.id}
                className="relative pl-10 sm:pl-14"
              >
                <span className="absolute left-2 top-6 h-3.5 w-3.5 rounded-full border-2 border-white bg-rose-400 shadow sm:left-3.5" />

                <div className="glass-card rounded-2xl p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-xs font-medium",
                          meta.badgeClass
                        )}
                      >
                        {meta.label}
                      </span>
                      <time className="text-xs text-stone-400">
                        {moment.moment_date}
                      </time>
                      {user && (
                        <span
                          title={moment.is_public ? "公开" : "私密"}
                          className="text-stone-400"
                        >
                          {moment.is_public ? (
                            <Globe className="h-3.5 w-3.5" />
                          ) : (
                            <Lock className="h-3.5 w-3.5" />
                          )}
                        </span>
                      )}
                    </div>

                    {user && (
                      <button
                        type="button"
                        onClick={() => handleDelete(moment.id)}
                        aria-label="删除动态"
                        className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-stone-700 sm:text-base">
                    {moment.content}
                  </p>

                  {moment.images && moment.images.length > 0 && (
                    <div
                      className={cn(
                        "mt-4 grid gap-2",
                        moment.images.length === 1
                          ? "max-w-sm grid-cols-1"
                          : moment.images.length === 2
                          ? "max-w-lg grid-cols-2"
                          : "max-w-xl grid-cols-3"
                      )}
                    >
                      {moment.images.map((url, idx) => (
                        <button
                          key={url + idx}
                          type="button"
                          onClick={() => {
                            setLightboxImages(
                              moment.images.map((u) => ({
                                url: u,
                                caption: moment.content,
                                date: moment.moment_date,
                              }))
                            );
                            setLightboxIndex(idx);
                          }}
                          className="aspect-square overflow-hidden rounded-xl bg-rose-50"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt="动态图片"
                            className="h-full w-full object-cover transition duration-300 hover:scale-105"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ImageLightbox
        images={lightboxImages}
        currentIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onChangeIndex={setLightboxIndex}
      />
    </div>
  );
}
