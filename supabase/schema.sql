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
