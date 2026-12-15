import imageCompression from "browser-image-compression";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export async function uploadImage(file: File, folder = "uploads"): Promise<string> {
  if (!isSupabaseConfigured()) {
    throw new Error("请先在 .env.local 中配置 Supabase 环境变量后再上传图片。");
  }

  const compressedFile = await imageCompression(file, {
    maxSizeMB: 0.5,
    maxWidthOrHeight: 1600,
    useWebWorker: true,
    fileType: "image/webp",
  });

  const filePath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.webp`;
  const supabase = createClient();

  const { error } = await supabase.storage
    .from("media")
    .upload(filePath, compressedFile, {
      contentType: "image/webp",
      upsert: false,
    });

  if (error) {
    throw new Error(`图片上传失败: ${error.message}`);
  }

  const { data } = supabase.storage.from("media").getPublicUrl(filePath);
  return data.publicUrl;
}
