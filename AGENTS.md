# AGENTS.md — Couple Space 项目维护与 AI 交接文档

> 本文档面向后续接手维护本项目的 AI 工程师与开发者，严格基于仓库当前真实代码与配置编写。
> **安全约定**：本文档不包含任何真实密钥、Token、项目 ID 或个人隐私；所有敏感配置均通过环境变量管理。
> **自动同步约定**：后续任何 AI 或开发者对本仓库进行代码、信源、Prompt、数据库 Schema、环境变量、依赖或工作流改动时，必须在提交前自动同步更新本文件 `AGENTS.md`，确保文档始终与真实代码保持一致。

---

## 1. 项目概览与线上架构

### 1.1 已上线核心功能
- **首页看板 (`/`)**：实时计算「在一起的第 X 天」、展示距离最近的一个纪念日倒计时、统计已兑现承诺数 / 经历总数 / 照片总数，以及最近 3 条经历预览。
- **送礼记录 (`/gifts`)**：支持按送礼人（全部 / 我送的 / TA送的）筛选、展示商品图/价格/场合/外链；登录后额外显示双方累计花费汇总栏，并支持新增、编辑、删除与图片上传（默认私密 `is_public = false`）。
- **承诺清单 (`/promises`)**：支持按状态（全部 / 待实现 / 已兑现）筛选；登录后可新增、删除、勾选兑现状态（自动写入 `completed_at`），并支持上传及灯箱预览兑现证明照片。
- **共同与各自经历 (`/moments`)**：时间轴布局，支持分类 Tab（全部 / 一起经历 / 我的日常 / TA的日常）与多图灯箱浏览；登录后可发布含多图的动态及删除。
- **纪念日与特色节日 (`/anniversaries`)**：支持公历与农历每年重复推算，按 `daysLeft` 升序排列（已过期非重复项沉底）；登录后可新增（配置公历/农历、是否每年重复、提前提醒天数数组）与删除。
- **独立相册 (`/gallery`)**：响应式瀑布流（CSS `columns`），点击进入全屏灯箱支持左右切换与键盘快捷键；登录后可上传照片（附配文与拍摄日期）及删除。
- **鉴权登录 (`/login`)**：基于 Supabase Email/Password 登录；公开注册在 Supabase 控制台关闭，仅限预创建账号登录。
- **全局悬浮音乐播放器**：挂载于根布局 `RootLayout`，通过 APlayer + MetingJS 绑定网易云公开歌单，跨路由切换不中断。
- **微信纪念日定时提醒**：独立 Node.js 脚本 `scripts/notify.mjs` 由 GitHub Actions 每日北京时间 `08:00` 定时触发，整合 4 类推送源（Supabase 自定义纪念日 + 内置女朋友生日 7/6 + 19 个公历/农历重要节日含习俗 + 9 个关键节气），按分级提前规则去重合并后通过 PushPlus 推送。
- **早晚双刊每日反茧房资讯推送**：独立 Node.js 脚本 `scripts/daily-digest.mjs` 由 GitHub Actions 每日北京时间 `08:30`（早刊）/ `20:30`（晚刊）触发，并行抓取 RSS / Hacker News 源池、噪声过滤、Supabase 双层去重、DeepSeek 主编筛选与事件时间提取，排版后通过 PushPlus 推送并落库。

### 1.2 技术栈与主要依赖版本（摘自 `package.json`）
| 类别 | 技术 / 包名 | 版本范围 |
| --- | --- | --- |
| 框架 | `next` (App Router, `src/` 目录) | `^15.2.4` |
| UI 运行时 | `react` / `react-dom` | `^19.0.0` |
| 语言与校验 | `typescript` / `eslint` / `eslint-config-next` | `^5.8.2` / `^9.22.0` / `^15.2.4` |
| 样式与图标 | `tailwindcss` / `lucide-react` / `clsx` / `tailwind-merge` | `^3.4.17` / `^0.475.0` / `^2.1.1` / `^3.0.2` |
| BaaS / 数据库 | `@supabase/supabase-js` / `@supabase/ssr` | `^2.49.1` / `^0.5.2` |
| 客户端图片压缩 | `browser-image-compression` | `^2.0.2` |
| 日期与农历 | `date-fns` / `lunar-javascript` | `^4.1.0` / `^1.6.13` |
| RSS 解析 | `rss-parser` | `^3.13.0` |
| 音乐播放器 | APlayer `1.10.1` + MetingJS `2.0.1` | jsDelivr CDN 动态加载 |

### 1.3 托管与云服务拓扑
- **前端托管**：Vercel（关联 GitHub `main` 分支，推送代码自动触发构建与部署）。
- **数据库与鉴权**：Supabase（PostgreSQL + Email/Password Auth + Row Level Security）。前端全部页面目前均为 Client Component，直接通过浏览器端 Supabase Client 访问 PostgREST 与 Auth。
- **图床 / 对象存储**：Supabase Storage（公开桶 `media`），图片先在浏览器端压缩为 WebP 后直传，数据库仅保存 Public URL。
- **定时提醒与双刊推送**：GitHub Actions（均锁定 Node.js 22）分别运行两个独立工作流：
  - `Daily Anniversary WeChat Notification`（`scripts/notify.mjs`）：北京时间 `08:00` 读取 `anniversaries` 表并结合内置生日/节日/节气推送 PushPlus。
  - `Daily Anti-Bubble Digest`（`scripts/daily-digest.mjs`）：北京时间 `08:30` / `20:30` 抓取 RSS/HN 源池，结合 Supabase 双层去重与 DeepSeek API（`https://api.deepseek.com/chat/completions`）筛选排版后推送 PushPlus 并落库。

---

## 2. 目录结构与关键文件索引

### 2.1 核心目录树
```text
.
├── .github/
│   └── workflows/
│       ├── daily-notify.yml        # 每日微信纪念日提醒工作流
│       └── daily-digest.yml        # 早晚双刊每日反茧房资讯推送工作流
├── scripts/
│   ├── notify.mjs                  # 独立 ESM 纪念日提醒脚本（Supabase + PushPlus）
│   ├── digest-sources.mjs          # 早/晚刊资讯源池配置（RSS / HN，早8源/晚11源）
│   └── daily-digest.mjs            # 早晚双刊抓取、噪声过滤、双层去重、DeepSeek 筛选与推送脚本
├── supabase/
│   └── schema.sql                  # 7 张业务表、RLS 策略与 media 存储桶建表 SQL
├── src/
│   ├── app/
│   │   ├── globals.css             # Tailwind 指令、全局背景渐变与毛玻璃样式类
│   │   ├── layout.tsx              # 根布局（AuthProvider + Navbar + MusicPlayer）
│   │   ├── page.tsx                # 首页看板
│   │   ├── login/page.tsx          # 登录页
│   │   ├── gifts/page.tsx          # 送礼记录页
│   │   ├── promises/page.tsx       # 承诺清单页
│   │   ├── moments/page.tsx        # 经历时间轴页
│   │   ├── anniversaries/page.tsx  # 纪念日倒计时页
│   │   └── gallery/page.tsx        # 照片墙页
│   ├── components/
│   │   ├── AuthProvider.tsx        # 全局登录态 Context
│   │   ├── Navbar.tsx              # 响应式顶部导航栏与登出控制
│   │   ├── MusicPlayer.tsx         # APlayer + MetingJS 悬浮播放器
│   │   └── ImageLightbox.tsx       # 通用全屏图片灯箱（支持多图切换与键盘控制）
│   ├── lib/
│   │   ├── supabase/
│   │   │   ├── client.ts           # 浏览器端 Supabase 单例客户端
│   │   │   └── server.ts           # 服务端 Supabase 客户端（适配 Next.js 15 异步 cookies）
│   │   ├── date-utils.ts           # 在一起天数 & 公历/农历纪念日倒计时算法
│   │   ├── upload.ts               # WebP 压缩 + Supabase Storage 上传封装
│   │   ├── types.ts                # 业务数据表 TypeScript 接口定义
│   │   └── utils.ts                # Tailwind 类名合并工具 cn()
│   └── types/
│       └── lunar-javascript.d.ts   # lunar-javascript 手写类型声明
├── .env.example                    # 环境变量模板
├── eslint.config.mjs               # ESLint 9 Flat Config
├── next.config.ts                  # Next.js 配置（放行 *.supabase.co 远程图片）
├── postcss.config.mjs              # PostCSS 配置
├── tailwind.config.ts              # Tailwind 主题扩展（cream 色板与中文字体栈）
├── tsconfig.json                   # TypeScript 严格模式配置
└── package.json                    # 依赖与 npm 脚本
```

### 2.2 关键文件职责速查
| 文件路径 | 核心职责 |
| --- | --- |
| `src/app/layout.tsx` | 根布局；设置页面 Metadata 标题，包裹 `AuthProvider`、`Navbar`、`footer` 及持久化的 `MusicPlayer` |
| `src/components/AuthProvider.tsx` | 订阅 `supabase.auth.onAuthStateChange`，向全局提供 `user`、`loading`、`isConfigured`、`signOut` |
| `src/lib/supabase/client.ts` | 浏览器端单例 `createClient()` 与 `isSupabaseConfigured()` 校验（未配置时回退占位 URL，避免构建期报错） |
| `src/lib/supabase/server.ts` | 服务端 `createClient()`（目前保留供后续服务端组件/Route Handler 使用） |
| `src/lib/upload.ts` | `uploadImage(file, folder)`：压缩图片至 `≤0.5MB` / `≤1600px` WebP 并上传到 `media` 桶返回公开 URL |
| `src/lib/date-utils.ts` | `getDaysTogether()`、`getNextAnniversaryCountdown()`、`formatLunarLabel()`（按 `Asia/Shanghai` 时区计算） |
| `src/components/MusicPlayer.tsx` | 动态加载 APlayer CSS/JS 与 MetingJS，挂载 `<meting-js>` 自定义元素 |
| `src/components/ImageLightbox.tsx` | 通用图片全屏预览组件，支持 `Esc` / `ArrowLeft` / `ArrowRight` 快捷键 |
| `supabase/schema.sql` | 数据库唯一权威 Schema（7 张表 + RLS + Storage 桶与策略） |
| `scripts/notify.mjs` | GitHub Actions 调用的微信提醒脚本，独立实现与前端一致的公历/农历倒计时逻辑 |
| `scripts/digest-sources.mjs` | 早/晚双刊反茧房资讯源池配置（`MORNING_SOURCES` / `EVENING_SOURCES`） |
| `scripts/daily-digest.mjs` | 早晚双刊主脚本：并行抓取、URL/语义双层去重、DeepSeek 主编筛选、HTML 渲染与推送落库 |
| `.github/workflows/daily-notify.yml` | 纪念日定时任务（`cron: "0 0 * * *"`，即北京时间 08:00）与手动触发配置 |
| `.github/workflows/daily-digest.yml` | 早晚双刊定时任务（`cron: "30 0 * * *"` / `"30 12 * * *"`，即北京时间 08:30 / 20:30）与手动触发配置 |

---

## 3. 数据模型与权限规则

> 所有表结构与权限策略均定义在 `supabase/schema.sql`，对应前端类型位于 `src/lib/types.ts`。

### 3.1 数据库表清单（Schema: `public`）

1. **`gifts`（送礼记录）**
   - `id` (`uuid`, PK)
   - `title` (`text`, NOT NULL)：礼物名称
   - `price` (`numeric(10, 2)`, default `0`)：金额
   - `gift_date` (`date`, NOT NULL, default `current_date`)：送礼日期
   - `occasion` (`text`)：场合/节日标签
   - `giver` (`text`, NOT NULL, check `in ('me', 'partner')`)：送礼人
   - `item_url` (`text`)：外部商品链接
   - `image_url` (`text`)：礼物照片 Public URL
   - `notes` (`text`)：备注
   - `is_public` (`boolean`, default `false`)：默认仅登录可见，保护金额隐私
   - `created_at` (`timestamptz`)

2. **`promises`（承诺清单）**
   - `id` (`uuid`, PK)
   - `content` (`text`, NOT NULL)：承诺内容
   - `author` (`text`, NOT NULL, check `in ('me', 'partner', 'both')`)：承诺归属
   - `is_completed` (`boolean`, default `false`)：是否已兑现
   - `completed_at` (`timestamptz`)：兑现时间
   - `proof_image_url` (`text`)：兑现证明照片 URL
   - `is_public` (`boolean`, default `true`)
   - `created_at` (`timestamptz`)

3. **`moments`（共同/各自经历）**
   - `id` (`uuid`, PK)
   - `content` (`text`, NOT NULL)：正文内容
   - `category` (`text`, NOT NULL, check `in ('together', 'me', 'partner')`)：分类
   - `moment_date` (`date`, NOT NULL, default `current_date`)：经历日期
   - `images` (`text[]`, default `'{}'`)：多图 Public URL 数组
   - `is_public` (`boolean`, default `true`)
   - `created_at` (`timestamptz`)

4. **`anniversaries`（纪念日/特色节日）**
   - `id` (`uuid`, PK)
   - `title` (`text`, NOT NULL)：名称
   - `target_date` (`date`, NOT NULL)：原始公历日期
   - `is_lunar` (`boolean`, default `false`)：是否按农历每年重复
   - `lunar_month` (`int`)：农历月 (`1-12`)
   - `lunar_day` (`int`)：农历日 (`1-30`)
   - `repeat_yearly` (`boolean`, default `true`)：是否每年重复计算
   - `remind_days_before` (`int[]`, default `'{7, 1, 0}'`)：提前微信提醒天数
   - `is_public` (`boolean`, default `true`)
   - `created_at` (`timestamptz`)

5. **`photos`（独立照片墙）**
   - `id` (`uuid`, PK)
   - `image_url` (`text`, NOT NULL)：照片 Public URL
   - `caption` (`text`)：配文
   - `taken_date` (`date`, default `current_date`)：拍摄日期
   - `is_public` (`boolean`, default `true`)
   - `created_at` (`timestamptz`)

6. **`digest_runs`（每日反茧房双刊推送记录）**
   - `id` (`uuid`, PK)
   - `digest_date` (`date`, NOT NULL)：北京时间 `YYYY-MM-DD`
   - `slot` (`text`, NOT NULL, check `in ('morning', 'evening')`)：期数
   - `headline` (`text`)：当期总标题
   - `closing_note` (`text`)：收尾模块（早刊「🔗 隐藏连线」/「📊 一个数字」；晚刊「今晚聊天引子」）
   - `raw_payload` (`jsonb`, NOT NULL)：完整结构化简报 JSON（内含每条资讯的独立时间字段 `event_time`、`event_time_type`、`published_at` 及收尾字段 `closing_type` / `closing_title`）
   - `created_at` (`timestamptz`)
   - 唯一约束：`unique (digest_date, slot)`（用于每日每场幂等锁）

7. **`digest_items`（已推送资讯明细，用于双层去重）**
   - `id` (`uuid`, PK)
   - `run_id` (`uuid`, NOT NULL, FK → `digest_runs.id` `on delete cascade`)
   - `slot` (`text`, NOT NULL, check `in ('morning', 'evening')`)
   - `category` (`text`, NOT NULL)：板块标签
   - `title` (`text`, NOT NULL)
   - `url` (`text`, NOT NULL)
   - `url_hash` (`text`, NOT NULL)：标准化 URL 的 SHA-256 哈希
   - `topic_tag` (`text`)：短话题标签（用于近 3 天语义去重）
   - `source_name` (`text`)
   - `summary` (`text`)
   - `why_it_matters` (`text`)：数据库列名为历史兼容字段，当前内容为「👀 一句看点」
   - `created_at` (`timestamptz`)
   - 索引：`digest_items_created_at_idx (created_at desc)`、`digest_items_url_hash_idx (url_hash)`

### 3.2 权限边界（RLS & Storage Policies）
- **无后端 API Route / Middleware 拦截**：数据读写权限完全由 Supabase PostgreSQL **Row Level Security (RLS)** 强制保证（定义于 `supabase/schema.sql` 第 66–92 行），前端 UI 根据 `useAuth().user` 控制新增/编辑/删除按钮显隐。
- **数据表读权限**：5 张表均启用 RLS，未登录访客仅可读取 `is_public = true` 的记录；已登录用户（`auth.role() = 'authenticated'`）可读全部记录。
- **数据表写权限**：5 张表的 `INSERT / UPDATE / DELETE` 均仅允许 `auth.role() = 'authenticated'`。
- **Storage (`media` 桶) 权限**：公开读（`select`），仅已登录用户可上传（`insert`）和删除（`delete`）。
- **定时脚本权限**：`scripts/notify.mjs` 与 `scripts/daily-digest.mjs` 使用 `SUPABASE_SERVICE_ROLE_KEY` 绕过 RLS。`digest_runs` 与 `digest_items` 两张表仅允许已登录用户（`auth.role() = 'authenticated'`）读写，不对未登录访客开放。

---

## 4. 环境变量清单（仅变量名）

> 模板见 `.env.example`，本地开发写在 `.env.local`（已被 `.gitignore` 忽略，禁止提交）。

| 变量名 | 本地 `.env.local` | Vercel 线上 | GitHub Actions Secrets | 用途说明 |
| --- | :---: | :---: | :---: | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | 必填 | 必填 | 必填 | Supabase 项目根地址（**不要**带 `/rest/v1/` 后缀） |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 必填 | 必填 | 不需要 | Supabase 前端公开密钥（兼容传统 `anon` JWT 或新版 `sb_publishable_*`） |
| `SUPABASE_SERVICE_ROLE_KEY` | 选填（仅本地测脚本） | **不要配置** | 必填 | Supabase 服务端高权限密钥（兼容 `service_role` 或新版 `sb_secret_*`），仅用于 `scripts/notify.mjs` 与 `scripts/daily-digest.mjs` |
| `NEXT_PUBLIC_SITE_TITLE` | 选填 | 推荐 | 不需要 | 站点标题（导航栏 Logo、页面 `<title>`、页脚，默认 `"Our Space"`） |
| `NEXT_PUBLIC_COUPLE_START_DATE` | 选填 | 推荐 | 不需要 | 在一起的起始日期，格式 `YYYY-MM-DD`（默认 `"2024-01-01"`） |
| `NEXT_PUBLIC_NETEASE_PLAYLIST_ID` | 选填 | 推荐 | 不需要 | 网易云音乐公开歌单纯数字 ID；为空时自动隐藏播放器 |
| `PUSHPLUS_TOKEN` | 选填（仅本地测脚本） | **不要配置** | 必填 | PushPlus 微信推送接口 Token，仅用于 `scripts/notify.mjs` 与 `scripts/daily-digest.mjs` |
| `DEEPSEEK_API_KEY` | 选填（仅本地测脚本） | **不要配置** | 必填 | DeepSeek API 密钥，仅用于 `scripts/daily-digest.mjs` 主编筛选 |
| `DEEPSEEK_MODEL` | 选填 | **不要配置** | 选填 | DeepSeek 模型名（默认 `deepseek-chat`） |
| `DIGEST_PUSHPLUS_TOPIC` | 选填 | **不要配置** | 选填 | PushPlus 群组编码（可选，留空仅发给 Token 本人） |

---

## 5. 核心业务流与特殊约定

### 5.1 图片上传流程
- 统一入口：`src/lib/upload.ts` 中的 `uploadImage(file, folder)`。
- 前端先调用 `browser-image-compression` 压缩：目标格式 `image/webp`、`maxSizeMB: 0.5`、`maxWidthOrHeight: 1600`、`useWebWorker: true`。
- 生成路径 `${folder}/${Date.now()}-${random}.webp` 并上传至 Supabase Storage `media` 桶（各模块目录：`gifts`、`promises`、`moments`、`gallery`）。
- 上传成功后调用 `getPublicUrl()` 获取公开 URL，直接写入数据库对应字段（`image_url` / `proof_image_url` / `images[]`）。
- 注意：删除数据库记录时目前**不会**级联删除 Storage 中的旧图片文件。

### 5.2 纪念日与倒计时逻辑
- 前端实现：`src/lib/date-utils.ts`；后端脚本实现：`scripts/notify.mjs`。两处均强制按 **`Asia/Shanghai`** 获取当日日期，避免 UTC 跨日误差。
- **在一起天数 (`getDaysTogether`)**：起始日当天记为第 `1` 天（`diff >= 0 ? diff + 1 : 0`）。
- **倒计时规则 (`getNextAnniversaryCountdown`)**：
  - `repeat_yearly = false`：直接计算距 `target_date` 的天数差（可为负数表示已过去）。
  - `repeat_yearly = true && is_lunar = false`：按公历月日取今年或明年最近一次日期，闰年 2 月 29 日在平年自动回退至 2 月 28 日。
  - `repeat_yearly = true && is_lunar = true`：先用 `Solar.fromYmd(...).getLunar().getYear()` 获取当前农历年，再用 `Lunar.fromYmd(lunarYear, lunarMonth, lunarDay).getSolar()` 换算公历；若当年已过则推算 `lunarYear + 1`；若遇小月无 30 日则自动向下回退至有效日期。
- **微信提醒触发（`scripts/notify.mjs`）**：整合 4 类推送源——① 数据库 `anniversaries` 自定义纪念日（公历/农历循环）、② 内置固定纪念日（女朋友生日，公历 7 月 6 日，与数据库同日生日自动去重）、③ 19 个公历/农历重要节日白名单（附习俗提醒与寄语，含除夕）、④ 9 个关键换季节气（立春/春分/清明/立夏/夏至/立秋/秋分/立冬/冬至，由 `getJieQi()` 识别）。
  - **分级提前提醒**：生日/自定义纪念日提前 `7, 3, 1, 0` 天；公历/农历节日提前 `1, 0` 天；9 个节气仅当天（`0`）。
  - **去重合并与调试**：同日多条命中按“名称+日期”去重并合并为单条分层消息；支持 `--date=YYYY-MM-DD`、`--dry-run`、`--force-test`。

### 5.3 音乐播放器配置与换歌方法
- 组件位置：`src/components/MusicPlayer.tsx`（在 `src/app/layout.tsx` 中全局挂载）。
- **换歌方法**：无需改代码，只需在网易云音乐将目标歌单设为公开，复制歌单链接中的纯数字 `id`，更新环境变量 `NEXT_PUBLIC_NETEASE_PLAYLIST_ID`（本地改 `.env.local`，线上改 Vercel Environment Variables 并重新部署即可）。
- 播放器主题色当前硬编码在 `MusicPlayer.tsx` 的 `theme="#f43f5e"`，如更换全站主色需同步调整此处。

### 5.4 样式规范
- **UI 框架**：Tailwind CSS v3 + `lucide-react` 图标库，无重型组件库。
- **视觉体系**：温暖浪漫极简风（Rose 玫瑰粉 + Pink 浅粉 + Cream 奶油白 + Stone 暖灰文字）。
- **核心样式定义位置**：
  - `tailwind.config.ts`：扩展了 `cream` 色板（`50/100/200`）与中文优先系统字体栈。
  - `src/app/globals.css`：定义全局背景渐变及 `.glass-card`、`.glass-nav` 两个复用毛玻璃类。

### 5.5 早晚双刊每日反茧房资讯推送规则
- **脚本与配置**：信源位于 `scripts/digest-sources.mjs`，主流程位于 `scripts/daily-digest.mjs`。
- **早刊源池（8 源，看世界 & 拓视野）**：BBC 中文、纽约时报中文网、德国之声中文网、钛媒体、TechCrunch、少数派、The Verge、Hacker News Top Stories JSON API。
- **晚刊源池（11 源，商业消费 / 城市社会 / 饭桌谈资）**：虎嗅、界面新闻、IT之家、爱范儿、机核 GCORES、Solidot 奇客、CNBC Business、Wired Business、Wired Culture、NPR Culture/Pop、Mashable。
  - 已停用并移除：阮一峰的网络日志、Aeon、小众软件、Quanta Magazine、维基百科·历史上的今天。
  - 注释预留海外候选源（待 GitHub Actions 海外网络按需启用）：Rest of World、The Guardian Life&Style、The Guardian Society。
- **代码层噪声黑名单与配额控制**：
  - 对晚刊按源拦截猜词攻略/导购打折/国补券广告/固件更新日志/小众配件/跑分爆料/纯大盘涨跌与股价异动/播客与电台预告/商城促销/影游 PV/纯科研实验/纯数学难题/开源工具内核/公关通稿与纯 B2B 软文/硬宏观地缘关税利率。
  - 单源均衡截断（`maxPoolItems`）轮询采样最多 60 条进候选池。
  - 早/晚刊每期目标篇幅均为 **9–10 条**（早刊：世界要闻 3、科技/AI 前沿 3、商业趋势 3–4；晚刊：商业消费/行业洗牌 3、社会城市观察 3、大众可感知 AI/数码 2、轻奇闻/文化流行 1–2）。
  - 晚刊常规模式下优先每源 1 条，允许高质量源 `huxiu` / `jiemian` 最多入选 2 条；`solidot` 即使触发兜底放宽也严格限制 ≤1 条（兜底模式其他非 `solidot` 源允许 ≤2 条）。
  - 晚刊候选不足 10 条时两级兜底：① 放宽时间窗口至 168h（仍守噪声黑名单）；② 复用 `EVENING_FALLBACK_SOURCE_IDS` 中的高关注商业/社会源并避开当天早刊已推条目。
- **双层去重与早晚错位**：第一层用规范化 URL 的 SHA-256 `url_hash`（7 天）与规范化标题（3 天 + 今日早刊）硬去重；第二层将近 3 天 `title + topic_tag` 与今日早刊条目注入 DeepSeek Prompt 做语义去重。启用 `--force` 强制重跑时，自动跳过当日同场次历史条目（保留过去 7 天与另一场次去重）。
- **稳定性与重试容错**：DeepSeek 调用（`max_tokens: 4500`，超时 90s）与 PushPlus 推送（超时 25s）均内置 3 次重试 + 退避等待，并输出 `finish_reason` 诊断日志，应对海外 Runner 到国内 PushPlus 的偶发握手超时及模型偶发空响应。
- **独立时间字段与 `Asia/Shanghai` 转换**：所有原始 RSS 发布时间（含原时区）统一转为北京时间 `YYYY-MM-DD HH:mm`（`published_at` / `published_at_short`）；模型输出独立字段 `event_time` 与 `event_time_type`（`exact` / `period` / `unknown`），严禁编造或把发稿时间冒充为发生时间；早刊对发布超 48h 的旧闻附加降权/提示。**注**：当前抓取层仅读取 RSS 摘要（截断至 360 字以保留开头时间线索），未额外抓取原文网页正文。
- **文风与结尾模块**：
  - 每条底部统一渲染 `👀 一句看点`（口语化、有信息密度或轻微锐评，禁用 AI 升华套话；数据库列名仍复用历史兼容字段 `why_it_matters`）。
  - 早刊结尾：移除「今日一词」，改为「`🔗 隐藏连线` / `📊 一个数字`」二选一（`closing_type`: `connection | number`）。
  - 晚刊结尾：「今晚聊天引子」必须绑定当期 1 条具体新闻，写成 ≤2 句的“二选一轻站队 / 消费观碰撞 / 轻吐槽”问题，内置正反例约束。
- **先推后落库与调试**：`--dry-run` 仅在终端输出并写入 `tmp-digest-preview.html`（已 gitignore）；`--fetch-only` 输出各源抓取、噪声拦截示例、候选池分布、跨时区转换抽样与 RSS 事件时间线索统计；正式模式须 PushPlus 返回 `code === 200` 后再写入 `digest_runs` 与 `digest_items`。

---

## 6. 本地开发、部署与调试命令

### 6.1 标准开发与构建命令
```bash
# 安装依赖
npm install

# 本地开发（默认 http://localhost:3000）
npm run dev

# 生产构建与 TypeScript / ESLint 完整校验（提交前必跑）
npm run build

# 单独执行代码规范检查
npm run lint
```

### 6.2 发布部署流程
Vercel 已绑定 GitHub 仓库 `main` 分支，推送即自动构建上线：
```bash
git status
git add .
git commit -m "feat/style/fix: 简要描述改动"
git push origin main
```

### 6.3 手动触发微信通知测试
- **方式 A（推荐，GitHub Actions）**：
  - 纪念日提醒：**Actions → Daily Anniversary WeChat Notification → Run workflow**，可勾选 `force_test: true` 在无命中日期发送通道自检消息。
  - 早晚双刊：**Actions → Daily Anti-Bubble Digest → Run workflow**，支持输入 `slot`（`auto` / `morning` / `evening`）、`dry_run`（演练不推送不落库）、`force`（忽略今日幂等锁强制重跑）。
- **方式 B（本地运行，需 Node.js 22+）**：确保环境变量 `NEXT_PUBLIC_SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`PUSHPLUS_TOKEN` 已注入当前终端，执行：
  ```bash
  # 纪念日提醒
  npm run notify

  # 早晚双刊反茧房资讯推送
  npm run digest
  npm run digest:dry
  node scripts/daily-digest.mjs --slot=morning --fetch-only
  node scripts/daily-digest.mjs --slot=evening --fetch-only
  ```

---

## 7. 已知坑点与修改禁区

1. **Node.js 版本兼容性（重要）**：
   - 当前锁定的 `@supabase/supabase-js` 在 Node.js 环境中依赖原生 `WebSocket`（需 **Node.js 22+**）。因此 `.github/workflows/daily-notify.yml` 与 `.github/workflows/daily-digest.yml` 均已固定使用 `node-version: "22"`，**切勿降级回 Node 20**，否则脚本会因缺少 `WebSocket` 报错。
   - Next.js 浏览器端页面不受此限制，但本地若需执行 `npm run notify` 或 `npm run digest` 建议使用 Node 22+。
2. **`lunar-javascript` 缺少官方 TS 类型**：
   - 手写声明文件位于 `src/types/lunar-javascript.d.ts`。**切勿删除**，否则 `npm run build` 会因隐式 `any` 失败；若调用 `lunar-javascript` 新方法，需同步补充该声明文件。
3. **日期算法双端同步**：
   - `src/lib/date-utils.ts`（前端 TS）与 `scripts/notify.mjs`（独立 ESM 脚本）各自维护了一份公历/农历倒计时逻辑。**修改任何纪念日换算规则时，必须两处同步更新**，防止页面倒计时与微信提醒日期不一致。
4. **Supabase 客户端构建期兜底**：
   - `src/lib/supabase/client.ts` 与 `server.ts` 在缺少环境变量时会回退到占位 URL，确保 `next build` 静态预渲染不崩溃。切勿在模块顶层直接 `throw` 缺失环境变量异常。
5. **Next.js 15 异步 `cookies()` 与 `@supabase/ssr` 类型**：
   - `src/lib/supabase/server.ts` 中 `cookies()` 必须 `await`，且 `setAll` 的参数 `cookiesToSet` 必须显式标注类型（`{ name: string; value: string; options?: CookieOptions }[]`），否则严格模式构建会报隐式 `any`。
6. **图片标签约定**：
   - 业务页面中渲染用户上传图片使用了原生 `<img>`（搭配 `eslint-disable-next-line @next/next/no-img-element`）以避免外部动态尺寸和 `next/image` 域名限制开销；若改用 `next/image`，需确认 `next.config.ts` 中 `remotePatterns` 覆盖所有图床域名。
7. **安全与文档自动同步铁律**：
   - **严禁**把 `SUPABASE_SERVICE_ROLE_KEY`、`PUSHPLUS_TOKEN`、`DEEPSEEK_API_KEY` 添加 `NEXT_PUBLIC_` 前缀或暴露到客户端代码/Vercel 前端环境变量中。
   - **严禁**将 `.env.local` 或临时备份目录（`scripts/_backup_before_refactor/`）提交到 Git。
   - **自动同步规则**：后续任何改动只要涉及功能、信息源池、过滤规则、Prompt 模板、数据库表结构、RLS 策略、环境变量、依赖或 GitHub Actions 工作流，**必须在提交前自动同步更新 `AGENTS.md`**（以及按需同步 `supabase/schema.sql`、`src/lib/types.ts`、`.env.example`），不得只改代码不改文档。
