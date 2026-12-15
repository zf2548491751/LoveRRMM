"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

export interface LightboxImage {
  url: string;
  caption?: string | null;
  date?: string | null;
}

interface ImageLightboxProps {
  images: LightboxImage[];
  currentIndex: number | null;
  onClose: () => void;
  onChangeIndex?: (nextIndex: number) => void;
}

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onChangeIndex,
}: ImageLightboxProps) {
  const isOpen = currentIndex !== null && images[currentIndex] !== undefined;

  useEffect(() => {
    if (!isOpen || currentIndex === null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && onChangeIndex && images.length > 1) {
        onChangeIndex((currentIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && onChangeIndex && images.length > 1) {
        onChangeIndex((currentIndex + 1) % images.length);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, currentIndex, images.length, onClose, onChangeIndex]);

  if (!isOpen || currentIndex === null) return null;

  const current = images[currentIndex];
  const hasMultiple = images.length > 1 && Boolean(onChangeIndex);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="关闭预览"
        className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white transition-colors hover:bg-white/25"
      >
        <X className="h-6 w-6" />
      </button>

      {hasMultiple && onChangeIndex && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex((currentIndex - 1 + images.length) % images.length);
            }}
            aria-label="上一张"
            className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white transition-colors hover:bg-white/25"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex((currentIndex + 1) % images.length);
            }}
            aria-label="下一张"
            className="absolute right-4 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2.5 text-white transition-colors hover:bg-white/25"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}

      <div
        className="flex max-h-[90vh] max-w-4xl flex-col items-center gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.caption || "照片预览"}
          className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
        {(current.caption || current.date || hasMultiple) && (
          <div className="flex flex-col items-center gap-1 text-center text-white">
            {current.caption && (
              <p className="max-w-xl text-sm font-medium text-white/95">
                {current.caption}
              </p>
            )}
            <div className="flex items-center gap-3 text-xs text-white/65">
              {current.date && <span>{current.date}</span>}
              {hasMultiple && (
                <span>
                  {currentIndex + 1} / {images.length}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
