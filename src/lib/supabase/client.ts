import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured(): boolean {
  return (
    Boolean(SUPABASE_URL) &&
    Boolean(SUPABASE_ANON_KEY) &&
    SUPABASE_URL.startsWith("http")
  );
}

let browserClient: SupabaseClient | null = null;

export function createClient(): SupabaseClient {
  if (!browserClient) {
    const url = isSupabaseConfigured()
      ? SUPABASE_URL
      : "https://placeholder.supabase.co";
    const key = isSupabaseConfigured()
      ? SUPABASE_ANON_KEY
      : "placeholder-anon-key";
    browserClient = createBrowserClient(url, key);
  }
  return browserClient;
}
