"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Images, Upload, Trash2, X, Plus } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { createClient } from "@/lib/supabase/client";
import { uploadImage } from "@/lib/upload";
import { ImageLightbox, type LightboxImage } from "@/components/ImageLightbox";
import type { Photo } from "@/lib/types";

export default function GalleryPage() {
  const { user, isConfigured } = useAuth();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(true);

  // Upload modal
  const [modalOpen, setModalOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [takenDate, setTakenDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [isPublic, setIsPublic] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Lightbox
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const fetchPhotos = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("photos")
        .select("*")
        .order("taken_date", { ascending: false })
        .order("created_at", { ascending: false });

      if (!error && data) {
        setPhotos(data as Photo[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    fetchPhotos();
  }, [fetchPhotos, user]);

  const lightboxImages: LightboxImage[] = photos.map((p) => ({
    url: p.image_url,
    caption: p.caption,
    date: p.taken_date,
  }));

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const url = await uploadImage(file, "gallery");
      setImageUrl(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!user || !imageUrl) {
      setErrorMsg("请先选择并上传一张照片");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.from("photos").insert({
        image_url: imageUrl,
        caption: caption.trim() || null,
        taken_date: takenDate || null,
        is_public: isPublic,
      });

      if (error) throw error;

      setModalOpen(false);
      setImageUrl("");
      setCaption("");
      setTakenDate(new Date().toISOString().slice(0, 10));
      setIsPublic(true);
      await fetchPhotos();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user || !window.confirm("确定要删除这张照片吗？")) return;
    const supabase = createClient();
    await supabase.from("photos").delete().eq("id", id);
    await fetchPhotos();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-stone-800">
            <Images className="h-6 w-6 text-rose-500" />
            我们的相册
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            定格每一个值得反复回味的温柔画面
          </p>
        </div>

        {user && (
          <button
            type="button"
            onClick={() => {
              setImageUrl("");
              setCaption("");
              setTakenDate(new Date().toISOString().slice(0, 10));
              setIsPublic(true);
              setErrorMsg(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-rose-500 px-5 py-2.5 text-sm font-medium text-white shadow-md shadow-rose-200 transition hover:bg-rose-600"
          >
            <Plus className="h-4 w-4" />
            上传照片
          </button>
        )}
      </div>

      {loading ? (
        <div className="columns-1 gap-4 space-y-4 sm:columns-2 lg:columns-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-60 animate-pulse break-inside-avoid rounded-2xl bg-rose-100/40"
            />
          ))}
        </div>
      ) : photos.length === 0 ? (
        <div className="glass-card rounded-2xl p-12 text-center text-sm text-stone-500">
          相册还是空的，上传第一张合影吧
        </div>
      ) : (
        <div className="columns-1 gap-4 space-y-4 sm:columns-2 lg:columns-3">
          {photos.map((photo, index) => (
            <figure
              key={photo.id}
              className="glass-card group relative break-inside-avoid overflow-hidden rounded-2xl transition hover:shadow-md"
            >
              <button
                type="button"
                onClick={() => setLightboxIndex(index)}
                className="block w-full overflow-hidden bg-rose-50"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.image_url}
                  alt={photo.caption || "相册照片"}
                  className="w-full object-cover transition duration-300 group-hover:scale-105"
                />
              </button>

              {(photo.caption || photo.taken_date) && (
                <figcaption className="flex items-center justify-between gap-2 px-4 py-3">
                  <p className="truncate text-sm font-medium text-stone-700">
                    {photo.caption || "未命名照片"}
                  </p>
                  {photo.taken_date && (
                    <span className="shrink-0 text-xs text-stone-400">
                      {photo.taken_date}
                    </span>
                  )}
                </figcaption>
              )}

              {user && (
                <button
                  type="button"
                  onClick={() => handleDelete(photo.id)}
                  aria-label="删除照片"
                  className="absolute right-2.5 top-2.5 rounded-full bg-black/50 p-1.5 text-white opacity-0 transition hover:bg-rose-500 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </figure>
          ))}
        </div>
      )}

      {/* Upload Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-stone-800">上传新照片</h2>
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
                <label className="mb-1.5 block text-xs font-medium text-stone-600">
                  选择照片 *
                </label>
                {imageUrl ? (
                  <div className="relative overflow-hidden rounded-2xl border border-rose-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageUrl}
                      alt="预览"
                      className="max-h-56 w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setImageUrl("")}
                      className="absolute right-2 top-2 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-rose-200 bg-rose-50/40 py-8 text-xs text-rose-500 transition hover:bg-rose-50">
                    <Upload className="h-6 w-6" />
                    <span>
                      {uploading
                        ? "正在压缩并上传 (WebP)..."
                        : "点击选择图片（自动压缩至 0.5MB 以内）"}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploading}
                      onChange={(e) => handleFileChange(e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  照片配文
                </label>
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="写一句关于这张照片的回忆..."
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-600">
                  拍摄日期
                </label>
                <input
                  type="date"
                  value={takenDate}
                  onChange={(e) => setTakenDate(e.target.value)}
                  className="w-full rounded-xl border border-rose-100 px-3.5 py-2 text-sm outline-none focus:border-rose-400"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="h-4 w-4 rounded border-rose-300 text-rose-500"
                />
                公开可见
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
                  disabled={saving || uploading || !imageUrl}
                  className="rounded-xl bg-rose-500 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-rose-600 disabled:opacity-60"
                >
                  {saving ? "保存中..." : "保存到相册"}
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
        onChangeIndex={setLightboxIndex}
      />
    </div>
  );
}
