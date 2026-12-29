-- =====================================================================
-- Anti-Bubble Daily Digest Tables (早晚双刊每日反茧房资讯推送)
-- =====================================================================

-- 6. Digest Runs Table (每次早/晚刊推送记录与幂等锁)
create table public.digest_runs (
  id uuid default uuid_generate_v4() primary key,
  digest_date date not null, -- 北京时间 YYYY-MM-DD
  slot text not null check (slot in ('morning', 'evening')),
  headline text,
  closing_note text,
  raw_payload jsonb not null,
  created_at timestamptz default now(),
  unique (digest_date, slot)
);

-- 7. Digest Items Table (已推送资讯明细，用于双层去重)
create table public.digest_items (
  id uuid default uuid_generate_v4() primary key,
  run_id uuid not null references public.digest_runs(id) on delete cascade,
  slot text not null check (slot in ('morning', 'evening')),
  category text not null,
  title text not null,
  url text not null,
  url_hash text not null, -- 标准化 URL 后的 SHA-256 哈希
  topic_tag text,
  source_name text,
  summary text,
  why_it_matters text,
  created_at timestamptz default now()
);

create index digest_items_created_at_idx on public.digest_items (created_at desc);
create index digest_items_url_hash_idx on public.digest_items (url_hash);

-- Row Level Security (RLS): 仅允许已登录用户读写，脚本端使用 SERVICE_ROLE_KEY 绕过 RLS
alter table public.digest_runs enable row level security;
alter table public.digest_items enable row level security;

create policy "Auth read digest_runs" on public.digest_runs for select using (auth.role() = 'authenticated');
create policy "Auth write digest_runs" on public.digest_runs for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

create policy "Auth read digest_items" on public.digest_items for select using (auth.role() = 'authenticated');
create policy "Auth write digest_items" on public.digest_items for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');