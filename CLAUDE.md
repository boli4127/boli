# Boli 账本 — 项目说明（给 Claude 看的记忆文件）

> 每次在这个仓库开新对话，Claude 会先读这个文件。改了架构、加了功能、换了设置，都要更新这里。
> 本仓库是**公开**的：这里不要写邮箱、密码、service_role key 或任何私人信息。

## 用户和业务
- 老板做中国 ↔ 哈萨克斯坦生意，经手 **美元 USD / 坚戈 KZT / 人民币 CNY**，也给客户换汇。
- **回复一律用中文**，一步一步讲，用户不写代码；主要在 **iPad + Safari** 上操作，遇到问题会发截图。
- 客户在哈萨克斯坦，客户网站要有 **中文 + 俄语**。

## 用户提出过的要求（按时间）
1. 进账 / 出账会计系统：每笔记录当时汇率，三种货币，按客户统计，自动算利润，好看好用。
2. 更美观；发给客户能看到汇率，但汇率由老板自己调；后台数据只有老板能看（隐私）。
3. 做成网站（GitHub Pages）。
4. 做成真正的软件：后台要**密码登录**；客户能**在线预约换汇**（写多少钱、怎么换）；以后**方便更新**；每次修改**自动保存**；全程自动化。
5. 问过能否用 iPad 当数据库 → 解释了不行（订单需要 24 小时在线的服务器），保留 Supabase。
6. 只要**一个网址**：客户页右上角显示「内部管理登录」，点进去填账号密码进后台，客户进不去。
7. 页面重新设计：**不要绿色**，好看、新奇、好玩。
8. 嫌上一版 low：要**高级感**、客户一看就被吸引，可以有**可爱的小动态表情**；人民币和坚戈要**双向换汇**（两个方向分别填汇率），不是只有一个汇率。
9. 设计改成 **3D**，**不要飘来飘去**。
10. **白色网页更好**（客户页和后台都用白色）；**每单可以有自己的卖出汇率**；记账时「客户/对方」点开能选已有客户或添加新客户；**每位客户的账目和订单都归到他的个人档案**。
11. 换汇记账：填收进金额、付出金额、**付出的人民币是多少汇率买来的**（如 69）；**卖出汇率根据收进和付出自动计算**。
12. 客户页汇率不显示小数点（填 70.5 显示 705）→ 原因：iPad 俄/哈地区键盘的小数点是**逗号**，`num()` 现在把单个逗号当小数点。客户申请换汇时可填**期望汇率**，老板**接受或不接受**，不接受时**客户能收到消息**。

## 架构
| 文件 | 作用 |
|---|---|
| `index.html` | **唯一的网址**。访客看到客户页（已发布汇率、在线预约、查订单，中 / 俄）；右上角「内部管理登录」→ 邮箱+密码 → 同一页面变成后台（概览 / 订单 / 流水 / 客户 / 汇率）。已登录的设备打开直接进后台 |
| `admin.html` | 只是跳转到 `./`（旧链接兼容） |
| `app.js` | 全部程序（按 `/* ---------- 章节 ---------- */` 分段）；`S.role` = `client` / `owner` |
| `app.css` | 白色高级感设计（用户明确说**白色更好**）：客户页（`.pub`）白底 + 淡香槟/淡蓝光晕 + 有厚度的白色卡片 + 香槟金点缀 + 中文衬线立体标题；后台也是白色顶栏；**3D 风格**：两枚有厚度的 3D 硬币宝宝（¥ 和 ₸，`coin3d()` = 正面 SVG + 背面 + 12 层边缘）站在发光展台上，鼠标移动时转角度、点一下原地翻转；卡片 3D 倾斜 + 反光（`.tilt`）；按钮立体可按下；标题和汇率数字是浮雕字。**用户不要飘来飘去的动画**（不加漂浮、弹跳、飘落、闪烁星星）。后台是同色系的浅色（也有深色模式）。**用户不要绿色**：进账钴蓝、出账珊瑚红。字体：Playfair Display + Noto Serif SC（标题）、Manrope（正文/数字） |
| `config.js` | 唯一配置：Supabase URL + anon key + 公司名 |
| `supabase/setup.sql` | 建表、RLS 权限、`place_order` / `order_status` / `claim_admin` 函数、实时同步；**可重复运行** |
| `SETUP.md` | 给用户的上线步骤 |
| `claude-artifact.html` | 早期的 Claude Artifact 版本（https://claude.ai/artifact/MWUafEqnSyYRhbXYwzPf87），已不是主版本 |

- 前端：纯 HTML/CSS/JS，无构建步骤；supabase-js 2.45.4 从 jsdelivr 加载。
- 后端：**Supabase**（Postgres + Auth + Realtime）。
  - 项目 ref：`ehltorpszvtuupqwzocg`，区域 Tokyo (ap-northeast-1)，免费版。
  - `txns` / `clients`：`{id text, doc jsonb, updated_at}`，记录内容放在 `doc` 里，加字段不用改表。
  - `settings`：`key='public'`（客户汇率，anon 可读）、`key='internal'`（内部汇率，仅管理员）。
  - `orders`：客户订单；anon 只能通过 `place_order` RPC 下单（汇率在服务器端按已发布汇率计算），用 `order_status(code)` 查单。
  - `admins`：管理员邮箱；**第一个登录后台的账号自动成为管理员**（`claim_admin`）。
- 对客户汇率是**双向**的：每个币种对 `{b,q,buy,sell,r,on}`，都写成 1 b = ? q。`buy` = 客户用 b 换 q，`sell` = 客户用 q 换 b；`r` = 中间价（兼容旧数据）。服务器端 `_pair_rate` 按方向取价。主打 CNY⇄KZT 排第一。
- 每笔账的汇率存为「每 1 美元的单位数」：`rates: {CNY, KZT}`。换汇（fx）的利润 = 收进 − 付出（按本笔汇率折算）。
- 换汇（fx）记账表单（用户明确要求的填法）：老板只填 **收进金额**、**付出金额**、**付出那笔钱的购进汇率**（例：给客户的人民币是 69 买来的 → 「人民币购进汇率 · 1 CNY = ? KZT」填 69）。**本单卖出汇率自动算** = 收进 ÷ 付出（按 `dealPair` 显示成 1 大币 = ? 小币），不要让老板填卖出汇率。利润 = 收进 − 付出×购进汇率。保存 `dealRate/dealBase/dealQuote/costRate`，`ratesFromCost` 把购进汇率换算成 `rates` 供统计。购进汇率默认带上一笔同方向换汇的值（`lastCost`）。
- 网站订单在「待处理」时可以逐单改汇率（`data-orate`），客户得的金额自动重算。
- 记账表单的客户选择器（`renderPicker` / `pickClient`）：搜索、选择、添加新客户。客户卡片点开是**客户档案**（`openClientDetail`）：全部账目 + 网站订单（按名字或电话匹配）+ 汇总 + 为TA记一笔。
- 订单的**期望汇率**：`orders.want_rate/want_base/want_quote`（1 base = rate quote）。后台订单卡片 `wantBox()`：「✓ 接受期望汇率」= 按期望重算 `rate/to_amount`、状态 `confirmed`；「✕ 不接受」= 状态 `rejected`。两者都自动写一段客户语言（中/俄）的回复到 `admin_note`（`orderMsg()`，老板可改），客户在网站「我的订单」看到（每 60 秒自动刷新，有新回复显示横幅和 NEW），后台还有「WhatsApp 通知客户」按钮（`wa.me` 链接，带好消息内容）。
- **Supabase 的 pgcrypto 装在 `extensions` schema**，`search_path = public` 的函数里不能用 `gen_random_bytes`（2026-12 曾导致所有下单失败）；订单号用 `md5(random()...)`。本地测试要模仿：`create extension pgcrypto schema extensions`。
- 后台的「客户页面」预览里也**可以提交预约**（是真实订单，方便老板测试；老板的 iPad 已登录，打开网站直接进后台，只能用预览看客户页）。下单请求超过 25 秒没回应会提示失败。
- `num()` 规则：单个逗号 = 小数点（70,5 → 70.5）；多个逗号或同时有点 = 千位分隔。
- 订单「完成并记账」= 生成一笔 fx：`currency`=客户要的币种（我们付出），`toCurrency`=客户付的币种（我们收进）。

## Есхат Cargo（物流记账，2026-12-05 新增，`cargo/` 文件夹）
用户要求：物流网站（不查物流动态）；记物流单号；在**单个客户页面**记货件和重量，用**当时汇率**（每单自己填）算成坚戈，**自动累加客户欠款**；客户付多少就记多少，自动减；要付哪个**仓库**多少钱；货件单价（美元）；**利润（美元）**单独页面自动算；**每一处都能写备注**；**每次操作都有数据记录**防丢失；**账号密码登录**；名字 **Есхат Cargo**，设计独特吸引人；**欠款客户集中显示**；**每月报表**。

| 文件 | 作用 |
|---|---|
| `cargo/index.html` | 网址 `/boli/cargo/`，只有后台。**独立账号**（用户要求不和 Boli 共用）：登录页填账号 `Eskhat`，`loginEmail()` 换成 Supabase 登录邮箱 `eskhat@eskhat-cargo.local`；权限看 `cargo_admins` 表 / `is_cargo_admin()`，Boli 账号进不来。密码不写在仓库里。读取 `../config.js` |
| `cargo/cargo.js` | 全部程序。第 3 版布局（2026-12-08，用户要「像物理网站那样，但不要一模一样、换颜色」）：**左侧深梅紫侧边栏**（图标 + 菜单 `TABS` + 红/黄数字角标 + 「来货了？记一单货」+ 退出），窄屏（≤1020px，iPad 竖屏）侧边栏变抽屉（☰），底部有快捷栏。顶部：日期、**💱 今日汇率**（`rateForm`，存 `settings.rate`，新货件 / 美元付款默认用 `todayRate()`）、同步状态。新增功能：**💬 催款消息**（`remindForm`，俄/中文模板，WhatsApp `wa.me` / Telegram 分享 / 复制）、**🧮 报价计算器**（`quoteCalc`，不保存，可一键转成货件）。`#/help` 使用说明 |
| `cargo/cargo.css` | 第 3 版：暖米色→淡紫渐变背景 + 毛玻璃白卡片 + 深梅紫（`--plum`）+ 暖橙（`--org`）圆角胶囊按钮。仍然大字（17px 起）、不飘动、不用绿色 |
| `cargo/icon.svg` / `icon-180.png` / `icon-512.png` / `manifest.json` | 网站图标：深紫圆角底 + 带速度线的快递货车（橙色货箱、白色车头，用户 2026-12-08 要求换成货车样式）（PNG 由 SVG 用 Playwright 生成；iPad 主屏幕用 180 PNG） |
| `supabase/cargo.sql` | Cargo 的表、触发器、权限；可重复运行 |

- 表：`cargo_clients` / `cargo_warehouses` / `cargo_shipments` / `cargo_payments`：`{id, doc jsonb, deleted, created_at, updated_at}`；`cargo_settings`（`key='main'`）；`cargo_log`（触发器 `cargo_audit` 自动记录每次 create/update/delete/restore 的前后内容，前端只读）。
- **不允许真正删除**：authenticated 没有 DELETE 权限，删除 = `deleted=true`，回收站可恢复。
- 货件 doc：`date, clientId, track, goods, pcs, kg, cbm, basis(kg/cbm/pcs), price($/单位), extra($), extraNote, rate(1$=?₸), whId, whBasis, whPrice, whExtra, note`。`calcShip()`：客户应付$ = 数量×price+extra；₸ = round($×rate)；付仓库$ = 数量×whPrice+whExtra；利润$ = 两者之差。
- 收付款 doc：`kind('client'|'wh'), date, clientId|whId, amount, cur(KZT/USD/CNY), rate, method, note`。客户付款折算成 ₸（rate = 1 该币 = ?₸）；付仓库折算成 $（rate = 1$ = ? 该币）。
- 客户欠款以 **坚戈** 为准（`clientStats`），支持期初欠款 `opening/openingDate/openingNote`；欠款天数按先进先出算最早未付清的那笔。仓库应付以 **美元** 为准（`whStats`）。
- 新货件自动带入：该客户上一单的单价/计费方式/仓库/仓库单价；汇率默认最近一单的汇率。
- 对账单：俄语 / 中文，可选起始日期，打印 / 存 PDF，复制文字发 WhatsApp。
- 本机副本：每次读取/保存后写 `localStorage.eskhat_cargo_backup`；设置页可下载 JSON 全量备份和欠款表 CSV。

## 网址
- Есхат Cargo：https://boli4127.github.io/boli/cargo/
- 网站（客户和后台同一个网址）：https://boli4127.github.io/boli/ （2026-12-05 GitHub 账号改名为 boli4127，仓库现在是 boli4127/boli），后台从右上角「内部管理登录」进入
- Supabase 控制台：https://supabase.com/dashboard/project/ehltorpszvtuupqwzocg

## 当前状态（2026-11-26）
- GitHub Pages 从 `main` 分支 `/ (root)` 发布；PR #1 已合并。改动走新分支 + PR，用户在 GitHub 点 Merge。
- 已完成：Supabase 项目创建、`setup.sql` 运行成功、后台账号已创建、`config.js` 已填 URL 和 anon key。
- 双向汇率、期望汇率 / 未接受状态（2026-12-12）都需要用户把新版 `supabase/setup.sql` 在 SQL Editor **再运行一次**。
- 待用户确认：已关闭 Supabase「Allow new users to sign up」；第一次登录后台、发布汇率。
- 尚未在真实 Supabase 上端到端测试过（云端开发环境连不上 supabase.co）。

## 修改时的约定
- 改完用 Playwright + 假的 supabase 客户端（拦截 jsdelivr 的 supabase-js 和 `config.js`）走一遍：登录 → 发布汇率 → 客户下单 → 后台确认 → 完成并记账。
- Cargo 用同样方法测：登录 → 新仓库 → 新货件（新建客户）→ 客户付款 → 付仓库 → 修改 / 删除 / 回收站恢复 → 操作记录、利润、月报、对账单。
- 改数据库：Boli 只追加到 `supabase/setup.sql`，Cargo 只改 `supabase/cargo.sql`，保持可重复运行（`if not exists` / `create or replace` / `drop policy if exists`），并提醒用户在 SQL Editor 再运行一次。可用本机 PostgreSQL 16 先测（需要建 `anon` / `authenticated` 角色和 `auth.jwt()` 桩）。
- 界面文字：后台中文；客户页中 / 俄两套（`L.zh` / `L.ru`）。
- 提交信息末尾不写模型名。
- 每次改了 `app.js` / `app.css` / `config.js`，把 `index.html` 里它们的 `?v=` 版本号换成新的时间（防 Safari 缓存旧文件）。Cargo 同理：改 `cargo/` 文件后更新 `cargo/index.html` 的 `?v=`。
