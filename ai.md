# Project Specification: Couple Space (情侣专属空间)

> **Instruction for AI Coding Assistant:**
> You are tasked with building a full-stack web application from scratch. Follow this specification strictly. Execute the tasks step-by-step in the exact order listed in **Section 8 (Step-by-Step Execution Plan)**. Do not skip steps, do not invent unnecessary dependencies, and ensure TypeScript types are strict and error-free.

---

## 1. Tech Stack & Architecture

- **Framework**: Next.js 15 (App Router, TypeScript, `src/` directory)
- **Styling**: Tailwind CSS + `lucide-react` (icons) + `clsx` + `tailwind-merge`
- **Backend-as-a-Service**: Supabase (`@supabase/supabase-js`, `@supabase/ssr`)
  - **Database**: PostgreSQL (via Supabase)
  - **Auth**: Supabase Email/Password Auth (Public sign-up disabled; only 2 pre-created accounts)
  - **Storage**: Supabase Storage (Public bucket `media` for photos)
- **Image Optimization**: `browser-image-compression` (client-side compression to WebP, max 0.5MB, maxWidthOrHeight 1600px before uploading)
- **Date & Lunar Calendar**: `lunar-javascript` (for Chinese Lunar birthdays/festivals) + `date-fns`
- **Music Player**: Global floating player in RootLayout using APlayer + MetingJS (CDN or React wrapper) bound to a NetEase Cloud Music Playlist ID (configurable via env or DB).
- **WeChat Notification**: Standalone Node.js script executed daily via GitHub Actions, querying Supabase and sending HTTP POST to **PushPlus** (or **WxPusher**).
- **Deployment**: Vercel (connected to GitHub).

---

## 2. Environment Variables (`.env.local`)

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key # Only used in GitHub Actions script

# Site Config
NEXT_PUBLIC_SITE_TITLE="Our Space"
NEXT_PUBLIC_COUPLE_START_DATE="2024-01-01" # Format: YYYY-MM-DD
NEXT_PUBLIC_NETEASE_PLAYLIST_ID="123456789" # NetEase Cloud Music Playlist ID

# WeChat Push (Used in GitHub Actions)
PUSHPLUS_TOKEN=your_pushplus_token
```

---

## 3. Database Schema & RLS Policies (`supabase/schema.sql`)

Create a file `supabase/schema.sql` containing the following SQL. The user will execute this in Supabase SQL Editor.

```sql
-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- 1. Gifts Table (送礼列表)
create table public.gifts (
  id uuid default uuid_generate_v4() primary key,
  title text not null,
  price numeric(10, 2) default 0,
  gift_date date not null default current_date,
  occasion text, -- 事件/场合，如：生日、七夕、日常惊喜
  giver text not null check (giver in ('me', 'partner')), -- 送礼人
  item_url text, -- 淘宝/京东等商品链接
  image_url text, -- Supabase Storage 图片 URL
  notes text,
  is_public boolean default false, -- 默认仅登录可见（保护金额隐私）
  created_at timestamptz default now()
);

-- 2. Promises Table (承诺实现情况)
create table public.promises (
  id uuid default uuid_generate_v4() primary key,
  content text not null,
  author text not null check (author in ('me', 'partner', 'both')),
  is_completed boolean default false,
  completed_at timestamptz,
  proof_image_url text, -- 兑现证明照片
  is_public boolean default true,
  created_at timestamptz default now()
);

-- 3. Moments Table (共同/各自经历留言板)
create table public.moments (
  id uuid default uuid_generate_v4() primary key,
  content text not null,
  category text not null check (category in ('together', 'me', 'partner')),
  moment_date date not null default current_date,
  images text[] default '{}', -- 图片 URL 数组
  is_public boolean default true,
  created_at timestamptz default now()
);

-- 4. Anniversaries Table (纪念日/特色节日)
create table public.anniversaries (
  id uuid default uuid_generate_v4() primary key,
  title text not null,
  target_date date not null, -- 原始公历日期
  is_lunar boolean default false, -- 是否按农历计算每年重复
  lunar_month int, -- 农历月 (1-12)
  lunar_day int, -- 农历日 (1-30)
  repeat_yearly boolean default true,
  remind_days_before int[] default '{7, 1, 0}', -- 提前几天微信提醒
  is_public boolean default true,
  created_at timestamptz default now()
);

-- 5. Photos Table (独立照片墙)
create table public.photos (
  id uuid default uuid_generate_v4() primary key,
  image_url text not null,
  caption text,
  taken_date date default current_date,
  is_public boolean default true,
  created_at timestamptz default now()
);

-- Row Level Security (RLS)
alter table public.gifts enable row level security;
alter table public.promises enable row level security;
alter table public.moments enable row level security;
alter table public.anniversaries enable row level security;
alter table public.photos enable row level security;

-- Read Policies: Public can read where is_public = true; Authenticated users can read all.
create policy "Public read gifts" on public.gifts for select using (is_public = true or auth.role() = 'authenticated');
create policy "Public read promises" on public.promises for select using (is_public = true or auth.role() = 'authenticated');
create policy "Public read moments" on public.moments for select using (is_public = true or auth.role() = 'authenticated');
create policy "Public read anniversaries" on public.anniversaries for select using (is_public = true or auth.role() = 'authenticated');
create policy "Public read photos" on public.photos for select using (is_public = true or auth.role() = 'authenticated');

-- Write Policies: Only authenticated users can insert, update, delete.
create policy "Auth write gifts" on public.gifts for all using (auth.role() = 'authenticated');
create policy "Auth write promises" on public.promises for all using (auth.role() = 'authenticated');
create policy "Auth write moments" on public.moments for all using (auth.role() = 'authenticated');
create policy "Auth write anniversaries" on public.anniversaries for all using (auth.role() = 'authenticated');
create policy "Auth write photos" on public.photos for all using (auth.role() = 'authenticated');

-- Storage Bucket Setup (Create a public bucket named 'media')
insert into storage.buckets (id, name, public) values ('media', 'media', true) on conflict do nothing;

create policy "Public read media" on storage.objects for select using (bucket_id = 'media');
create policy "Auth upload media" on storage.objects for insert with check (bucket_id = 'media' and auth.role() = 'authenticated');
create policy "Auth delete media" on storage.objects for delete using (bucket_id = 'media' and auth.role() = 'authenticated');
```

---

## 4. Core Business Logic & Utilities

### 4.1 Lunar & Countdown Helper (`src/lib/date-utils.ts`)
- Implement `getDaysTogether(startDate: string): number` to calculate days since `NEXT_PUBLIC_COUPLE_START_DATE`.
- Implement `getNextAnniversaryCountdown(anniversary)`:
  - If `repeat_yearly === false`: calculate days diff from today to `target_date`.
  - If `repeat_yearly === true && is_lunar === false`: find next occurrence of month/day in current or next year.
  - If `repeat_yearly === true && is_lunar === true`: use `Lunar.fromYmd(currentLunarYear, lunar_month, lunar_day).getSolar()` from `lunar-javascript`. If that solar date has passed today, use `currentLunarYear + 1`. Return `{ nextSolarDate: string, daysLeft: number }`.

### 4.2 Image Upload Helper (`src/lib/upload.ts`)
- Accept a `File` object.
- Compress using `browser-image-compression` (`maxSizeMB: 0.5`, `maxWidthOrHeight: 1600`, `fileType: 'image/webp'`).
- Generate unique filename: `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.webp`.
- Upload to Supabase Storage bucket `media`.
- Return the public URL.

---

## 5. Pages & UI Requirements

Use a warm, romantic, clean minimalist design (soft rose/pink/cream accents, rounded cards, glassmorphism navbar, fully responsive for mobile and desktop).

### Global Layout (`src/app/layout.tsx`)
- **Top Navbar**: Logo/Title, Navigation links (`首页`, `送礼`, `承诺`, `经历`, `纪念日`, `相册`), and Auth button (`登录` / `已登录(退出)`).
- **Global Floating Music Player (`src/components/MusicPlayer.tsx`)**:
  - Client component fixed at bottom-left or bottom-right.
  - Load `aplayer` CSS/JS and `meting` JS via Next.js `<Script>` or CDN, rendering `<meting-js server="netease" type="playlist" id={playlistId} fixed="true" mini="true" autoplay="false" theme="#f43f5e"></meting-js>`.
  - Must persist across page navigations (placed in `layout.tsx`).

### Route 1: Home (`src/app/page.tsx`)
- Hero banner showing live counter of days together (`在一起的第 X 天`).
- Next upcoming anniversary highlight card (countdown).
- Quick stats summary (Total Promises Completed / Total Moments / Total Photos).
- Recent 3 Moments preview.

### Route 2: Gifts (`src/app/gifts/page.tsx`)
- **Summary Bar** (visible when logged in): Total count, total amount spent by `me` vs `partner`.
- **Filter**: All / `me` / `partner`.
- **List/Grid**: Display photo, title, price (¥), date, occasion badge, giver badge, notes, and clickable external link button (`查看商品链接` opening `item_url` in new tab).
- **Add/Edit Modal** (Auth only): Form with Image Upload, Title, Price, Date, Occasion, Giver, Item URL (manual paste), Notes, `is_public` toggle.

### Route 3: Promises (`src/app/promises/page.tsx`)
- **Filter**: All / `待实现` / `已兑现`.
- **Card List**: Checkbox/Toggle button to mark `is_completed` (Auth only). When toggled to completed, record `completed_at` and allow uploading a `proof_image_url`.
- **Add Form** (Auth only): Content, Author (`me`/`partner`/`both`), `is_public` toggle.

### Route 4: Moments (`src/app/moments/page.tsx`)
- **Tabs**: `全部`, `一起经历`, `我的日常`, `TA的日常`.
- **Timeline / Feed Layout**: Date, category tag, text content, multi-image grid (click to lightbox preview).
- **Post Form** (Auth only): Textarea, Category select, Date picker, Multi-image upload, `is_public` toggle.

### Route 5: Anniversaries (`src/app/anniversaries/page.tsx`)
- Sorted by `daysLeft` ascending.
- Display title, next solar date, lunar tag (if `is_lunar`), and big countdown badge (`还有 X 天` or `就是今天!`).
- **Add/Delete Modal** (Auth only): Title, Solar/Lunar toggle, Date inputs, Repeat yearly toggle, Remind days before (e.g., `7, 1, 0`).

### Route 6: Gallery (`src/app/gallery/page.tsx`)
- Masonry or responsive CSS Grid of photos.
- Click photo to open full-screen Lightbox modal with caption and `taken_date`.
- **Upload Button** (Auth only): Upload photo + caption + date.

### Route 7: Login (`src/app/login/page.tsx`)
- Simple Email + Password login form using Supabase Auth. Redirect to `/` on success.

---

## 6. WeChat Notification Script & GitHub Actions

### 6.1 Script (`scripts/notify.mjs`)
- Standalone Node.js ESM script (uses `@supabase/supabase-js` and `lunar-javascript`).
- Reads `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PUSHPLUS_TOKEN` from `process.env`.
- Fetches all rows from `anniversaries`.
- Calculates `daysLeft` for each row using the exact same solar/lunar logic (Timezone: `Asia/Shanghai`).
- If `remind_days_before` includes `daysLeft`:
  - Send POST request to `https://www.pushplus.plus/send` with JSON body:
    ```json
    {
      "token": "PUSHPLUS_TOKEN",
      "title": "纪念日提醒：{title}",
      "content": "距离【{title}】还有 {daysLeft} 天（日期：{nextSolarDate}），记得提前准备哦！",
      "template": "html"
    }
    ```

### 6.2 GitHub Workflow (`.github/workflows/daily-notify.yml`)
- Trigger: `schedule` with cron `'0 0 * * *'` (08:00 AM Beijing Time / UTC+8) and `workflow_dispatch` (for manual testing).
- Steps: Checkout -> Setup Node 20 -> `npm ci` -> `node scripts/notify.mjs` with GitHub Secrets injected.

---

## 7. Directory Structure

```text
.
├── .github/workflows/daily-notify.yml
├── scripts/notify.mjs
├── supabase/schema.sql
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   ├── login/page.tsx
│   │   ├── gifts/page.tsx
│   │   ├── promises/page.tsx
│   │   ├── moments/page.tsx
│   │   ├── anniversaries/page.tsx
│   │   └── gallery/page.tsx
│   ├── components/
│   │   ├── Navbar.tsx
│   │   ├── MusicPlayer.tsx
│   │   ├── ImageLightbox.tsx
│   │   └── AuthProvider.tsx
│   └── lib/
│       ├── supabase/
│       │   ├── client.ts
│       │   └── server.ts
│       ├── date-utils.ts
│       └── upload.ts
├── .env.example
└── package.json
```

---

## 8. Step-by-Step Execution Plan (Execute in Order)

1. **Step 1: Project Init**
   - Initialize Next.js 15 (TypeScript, Tailwind, App Router, `src/`).
   - Install dependencies: `@supabase/supabase-js`, `@supabase/ssr`, `lucide-react`, `browser-image-compression`, `lunar-javascript`, `date-fns`, `clsx`, `tailwind-merge`.
   - Create `.env.example` and `supabase/schema.sql`.
2. **Step 2: Supabase & Core Utils**
   - Create `src/lib/supabase/client.ts`, `src/lib/supabase/server.ts`, `src/lib/date-utils.ts`, and `src/lib/upload.ts`.
   - Create `src/components/AuthProvider.tsx` to track user login state globally.
3. **Step 3: Layout, Auth & Music Player**
   - Build `src/components/Navbar.tsx`, `src/components/MusicPlayer.tsx`, `src/components/ImageLightbox.tsx`.
   - Assemble `src/app/layout.tsx` and `src/app/login/page.tsx`.
4. **Step 4: Core Feature Pages (Part 1)**
   - Build `src/app/page.tsx` (Home Dashboard).
   - Build `src/app/gifts/page.tsx` (Gifts CRUD + Image Upload + External Link).
   - Build `src/app/promises/page.tsx` (Promises CRUD + Status Toggle + Proof Image).
5. **Step 5: Core Feature Pages (Part 2)**
   - Build `src/app/moments/page.tsx` (Moments Timeline + Multi-image Upload + Category Filter).
   - Build `src/app/anniversaries/page.tsx` (Solar/Lunar Countdown + CRUD).
   - Build `src/app/gallery/page.tsx` (Photo Wall + Lightbox).
6. **Step 6: WeChat Notification Automation**
   - Create `scripts/notify.mjs` and `.github/workflows/daily-notify.yml`.
7. **Step 7: Verification**
   - Run `npm run build` and fix any TypeScript or ESLint errors until the build succeeds cleanly.