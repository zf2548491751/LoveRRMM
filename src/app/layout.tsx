import type { Metadata } from "next";
import { AuthProvider } from "@/components/AuthProvider";
import { Navbar } from "@/components/Navbar";
import { MusicPlayer } from "@/components/MusicPlayer";
import "./globals.css";

const siteTitle = process.env.NEXT_PUBLIC_SITE_TITLE || "Our Space";

export const metadata: Metadata = {
  title: {
    default: `${siteTitle} · 情侣专属空间`,
    template: `%s | ${siteTitle}`,
  },
  description: "记录我们的送礼、承诺、共同经历、纪念日与美好瞬间。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen flex-col">
        <AuthProvider>
          <Navbar />
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 sm:pt-8">
            {children}
          </main>
          <footer className="border-t border-rose-100/80 py-6 text-center text-xs text-stone-400">
            Made with love · {siteTitle}
          </footer>
          <MusicPlayer />
        </AuthProvider>
      </body>
    </html>
  );
}
