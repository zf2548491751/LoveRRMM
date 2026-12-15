"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Heart,
  Menu,
  X,
  LogIn,
  LogOut,
  Gift,
  CheckCircle2,
  BookHeart,
  CalendarHeart,
  Images,
  Home,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "首页", icon: Home },
  { href: "/gifts", label: "送礼", icon: Gift },
  { href: "/promises", label: "承诺", icon: CheckCircle2 },
  { href: "/moments", label: "经历", icon: BookHeart },
  { href: "/anniversaries", label: "纪念日", icon: CalendarHeart },
  { href: "/gallery", label: "相册", icon: Images },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const siteTitle = process.env.NEXT_PUBLIC_SITE_TITLE || "Our Space";

  const handleSignOut = async () => {
    await signOut();
    setMobileOpen(false);
    router.refresh();
  };

  return (
    <header className="glass-nav sticky top-0 z-40">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 text-lg font-semibold text-rose-600 transition-opacity hover:opacity-85"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-100 text-rose-500 shadow-inner">
            <Heart className="h-5 w-5 fill-rose-500 text-rose-500" />
          </span>
          <span className="tracking-tight">{siteTitle}</span>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-1 md:flex">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium transition-all",
                  active
                    ? "bg-rose-500 text-white shadow-sm shadow-rose-200"
                    : "text-stone-600 hover:bg-rose-50 hover:text-rose-600"
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Desktop Auth */}
        <div className="hidden items-center gap-3 md:flex">
          {loading ? (
            <div className="h-9 w-24 animate-pulse rounded-full bg-rose-100/70" />
          ) : user ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-4 py-1.5 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-100"
            >
              <LogOut className="h-4 w-4" />
              已登录(退出)
            </button>
          ) : (
            <Link
              href="/login"
              className="flex items-center gap-1.5 rounded-full bg-stone-900 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-stone-800"
            >
              <LogIn className="h-4 w-4" />
              登录
            </Link>
          )}
        </div>

        {/* Mobile Menu Button */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="切换导航菜单"
          className="flex h-10 w-10 items-center justify-center rounded-xl text-stone-600 hover:bg-rose-50 md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="border-t border-rose-100 bg-white/95 px-4 pb-4 pt-2 backdrop-blur-md md:hidden">
          <nav className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-rose-500 text-white"
                      : "text-stone-700 hover:bg-rose-50 hover:text-rose-600"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mt-3 border-t border-rose-100 pt-3">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-600"
              >
                <LogOut className="h-4 w-4" />
                已登录(退出)
              </button>
            ) : (
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-medium text-white"
              >
                <LogIn className="h-4 w-4" />
                登录
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
