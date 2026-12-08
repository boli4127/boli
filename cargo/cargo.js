/* =====================================================================
   Есхат Cargo · 物流记账后台
   数据：Supabase 表 cargo_clients / cargo_warehouses / cargo_shipments /
         cargo_payments / cargo_settings / cargo_log（数据库自动记录每次操作）
   ===================================================================== */
"use strict";
const CFG = window.BOLI_CONFIG || {};
const T = {clients:"cargo_clients", whs:"cargo_warehouses", ships:"cargo_shipments", pays:"cargo_payments"};
const TBL_NAME = {cargo_clients:"客户", cargo_warehouses:"仓库", cargo_shipments:"货件", cargo_payments:"收付款", cargo_settings:"设置"};
let sb = null;
const S = {user:null, clients:[], whs:[], ships:[], pays:[], settings:{}, route:"home", arg:null,
  f:{ships:{q:"",m:"",c:"",w:""}, pays:{q:"",m:"",k:""}, clients:{q:"",sort:"debt"}, year:new Date().getFullYear(), month:"", logTab:"log"},
  log:[], logMore:true, busy:0};

/* ---------- 小工具 ---------- */
const $ = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num = v => { if (v === null || v === undefined) return 0; const n = parseFloat(String(v).replace(/\s| /g,"").replace(",", ".")); return isFinite(n) ? n : 0; };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const grp = (n, d=0) => { const s = Math.abs(n).toFixed(d).split("."); s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, " "); return (n < 0 && Math.abs(n) >= (d ? 0.005 : 0.5) ? "−" : "") + s.join("."); };
const fT = n => grp(Math.round(n)) + " ₸";
const fU = n => "$" + grp(n, 2);
const fN = (n, d=2) => grp(n, Number.isInteger(n) ? 0 : d);
const fKg = n => fN(r2(n)) + " kg";
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); };
const thisMonth = () => today().slice(0,7);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const daysSince = d => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(d)) / 864e5));
const fDT = s => { const d = new Date(s); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")+" "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")+":"+String(d.getSeconds()).padStart(2,"0"); };
const monthName = m => { const [y, mo] = m.split("-"); return y + " 年 " + (+mo) + " 月"; };
const live = a => a.filter(x => !x.deleted);
function toast(msg, err) { $$(".toast").forEach(x => x.remove()); const t = document.createElement("div"); t.className = "toast" + (err ? " err" : ""); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), err ? 5000 : 2200); }
function csvDownload(name, rows) {
  const csv = "﻿" + rows.map(r => r.map(c => { const s = String(c ?? ""); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s; }).join(",")).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], {type:"text/csv;charset=utf-8"})); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function fileDownload(name, text, type) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); }

/* ---------- 计算 ---------- */
const BASIS = {kg:"按重量 kg", cbm:"按体积 m³", pcs:"按件"};
const BUNIT = {kg:"kg", cbm:"m³", pcs:"件"};
function qtyOf(d, basis) { return basis === "cbm" ? num(d.cbm) : basis === "pcs" ? num(d.pcs) : num(d.kg); }
function calcShip(d) {
  const basis = d.basis || "kg", whBasis = d.whBasis || basis;
  const q = qtyOf(d, basis), wq = qtyOf(d, whBasis);
  const usd = r2(q * num(d.price) + num(d.extra));
  const rate = num(d.rate);
  const kzt = Math.round(usd * rate);
  const whUsd = r2(wq * num(d.whPrice) + num(d.whExtra));
  return {q, wq, usd, rate, kzt, whUsd, profit: r2(usd - whUsd), basis, whBasis};
}
const PAYCUR = {KZT:"₸ 坚戈", USD:"$ 美元", CNY:"¥ 人民币"};
// 客户付款：折算成 ₸。rate = 1 单位该币种 = ? ₸
// 付仓库：折算成 $。rate = 1 美元 = ? 该币种
function calcPay(d) {
  const a = num(d.amount), cur = d.cur || (d.kind === "wh" ? "USD" : "KZT"), rate = num(d.rate);
  if (d.kind === "wh") return {usd: cur === "USD" ? r2(a) : rate > 0 ? r2(a / rate) : 0, cur};
  return {kzt: cur === "KZT" ? Math.round(a) : Math.round(a * rate), cur};
}
const curSign = c => c === "USD" ? "$" : c === "CNY" ? "¥" : "₸";
function clientName(id) { const c = S.clients.find(x => x.id === id); return c ? c.name : "（未知客户）"; }
function whName(id) { const w = S.whs.find(x => x.id === id); return w ? w.name : "—"; }
function lastRate() {
  const s = live(S.ships).filter(x => num(x.rate) > 0).sort((a,b) => (b.date||"").localeCompare(a.date||"") || (b.created_at||"").localeCompare(a.created_at||""))[0];
  return s ? num(s.rate) : num(S.settings.rate) || 0;
}
function refRate() { return num(S.settings.rate) || lastRate() || 0; }
function todayRate() { return num(S.settings.rate) || lastRate() || ""; }

function clientStats(id) {
  const c = S.clients.find(x => x.id === id) || {};
  const ships = live(S.ships).filter(s => s.clientId === id);
  const pays = live(S.pays).filter(p => p.kind !== "wh" && p.clientId === id);
  let charged = num(c.opening), paid = 0, kg = 0, usd = 0, profit = 0;
  const charges = [];
  if (num(c.opening)) charges.push({date: c.openingDate || (c.created_at||"").slice(0,10) || "2000-01-01", amt: num(c.opening)});
  ships.forEach(s => { const k = calcShip(s); charged += k.kzt; kg += num(s.kg); usd += k.usd; profit += k.profit; charges.push({date: s.date, amt: k.kzt}); });
  pays.forEach(p => paid += calcPay(p).kzt);
  const debt = charged - paid;
  // 先进先出：最早一笔还没付清的货是哪天
  charges.sort((a,b) => (a.date||"").localeCompare(b.date||""));
  let left = paid, oldest = null;
  for (const ch of charges) { if (left >= ch.amt) { left -= ch.amt; continue; } oldest = ch.date; break; }
  const lastPay = pays.map(p => p.date).sort().pop() || null;
  return {ships, pays, charged, paid, debt, kg, usd, profit, oldest: debt > 0.5 ? oldest : null, lastPay};
}
function whStats(id) {
  const w = S.whs.find(x => x.id === id) || {};
  const ships = live(S.ships).filter(s => s.whId === id);
  const pays = live(S.pays).filter(p => p.kind === "wh" && p.whId === id);
  let cost = num(w.opening), paid = 0, kg = 0;
  ships.forEach(s => { cost += calcShip(s).whUsd; kg += num(s.kg); });
  pays.forEach(p => paid += calcPay(p).usd);
  return {ships, pays, cost: r2(cost), paid: r2(paid), owe: r2(cost - paid), kg};
}

/* ---------- 数据库 ---------- */
function rowToObj(r) { return Object.assign({}, r.doc || {}, {id: r.id, deleted: !!r.deleted, created_at: r.created_at, updated_at: r.updated_at}); }
const DOC_SKIP = new Set(["id","deleted","created_at","updated_at"]);
function objToDoc(o) { const d = {}; for (const k in o) if (!DOC_SKIP.has(k) && o[k] !== undefined) d[k] = o[k]; return d; }
function setSync(state) { const el = $("#sync"); if (!el) return; el.className = "sync " + state; el.lastChild.textContent = state === "busy" ? " 保存中…" : state === "bad" ? " 未连接" : " 已同步"; }
async function q(p) { const {data, error} = await p; if (error) throw error; return data; }
async function loadAll() {
  const [c, w, s, p, st] = await Promise.all([
    q(sb.from(T.clients).select("*")), q(sb.from(T.whs).select("*")),
    q(sb.from(T.ships).select("*")), q(sb.from(T.pays).select("*")),
    q(sb.from("cargo_settings").select("*"))]);
  S.clients = c.map(rowToObj); S.whs = w.map(rowToObj); S.ships = s.map(rowToObj); S.pays = p.map(rowToObj);
  const main = st.find(x => x.key === "main"); S.settings = main ? main.value || {} : {};
  localBackup();
}
function localBackup() {
  try { localStorage.setItem("eskhat_cargo_backup", JSON.stringify({at: new Date().toISOString(), clients:S.clients, whs:S.whs, ships:S.ships, pays:S.pays, settings:S.settings})); } catch (e) {}
}
async function saveRow(kind, obj) {
  const isNew = !obj.id;
  const id = obj.id || uid();
  setSync("busy");
  try {
    const row = await q(sb.from(T[kind]).upsert({id, doc: objToDoc(obj), deleted: !!obj.deleted}).select().single());
    const o = rowToObj(row), arr = S[kind], i = arr.findIndex(x => x.id === id);
    if (i >= 0) arr[i] = o; else arr.push(o);
    localBackup(); setSync(""); S.log = []; S.logMore = true;
    return o;
  } catch (e) { setSync("bad"); console.error(e); toast("保存失败：" + (e.message || e) + "（数据没有丢，请检查网络后再点保存）", true); throw e; }
}
async function setDeleted(kind, id, del) {
  const o = S[kind].find(x => x.id === id); if (!o) return;
  setSync("busy");
  try {
    const row = await q(sb.from(T[kind]).update({deleted: del}).eq("id", id).select().single());
    Object.assign(o, rowToObj(row)); localBackup(); setSync(""); S.log = []; S.logMore = true;
  } catch (e) { setSync("bad"); toast("操作失败：" + (e.message || e), true); throw e; }
}
async function saveSettings(v) {
  setSync("busy");
  try { await q(sb.from("cargo_settings").upsert({key:"main", value:v})); S.settings = v; setSync(""); S.log = []; S.logMore = true; }
  catch (e) { setSync("bad"); toast("保存失败：" + (e.message || e), true); throw e; }
}
async function loadLog(reset) {
  if (reset) { S.log = []; S.logMore = true; }
  const from = S.log.length, size = 100;
  const rows = await q(sb.from("cargo_log").select("*").order("id", {ascending:false}).range(from, from + size - 1));
  S.log = S.log.concat(rows); S.logMore = rows.length === size;
}
async function rowHistory(id) { return q(sb.from("cargo_log").select("*").eq("row_id", id).order("id", {ascending:false})); }

/* ---------- 启动 / 登录 ---------- */
async function boot() {
  if (!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase)) { $("#root").innerHTML = '<div class="loading">网站还没连上数据库（config.js）。</div>'; return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {auth:{persistSession:true, autoRefreshToken:true, storageKey:"eskhat-cargo-auth"}});
  sb.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT") { S.user = null; renderLogin(); } });
  let session = null; try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  if (session) await enter(session.user); else renderLogin();
}
function renderLogin(err) {
  closeModal();
  $("#root").innerHTML = `<div class="login"><form class="panel" id="lf">
    <img class="big-ic" src="icon-512.png" alt="">
    <h1>Есхат Cargo</h1><p>请输入账号和密码进入后台 · Вход для администратора</p>
    <label class="f">账号</label><input class="in" name="email" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Eskhat" required>
    <div style="height:12px"></div>
    <label class="f">密码</label><input class="in" name="pw" type="password" autocomplete="current-password" required>
    <div style="height:18px"></div>
    <button class="btn p" style="width:100%;justify-content:center;padding:14px">登 录 →</button>
    <div class="err">${esc(err || "")}</div>
  </form></div>`;
  $("#lf").onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = $("button", f); b.disabled = true; b.textContent = "登录中…";
    try {
      const {data, error} = await sb.auth.signInWithPassword({email: loginEmail(f.email.value), password: f.pw.value});
      if (error) throw error; await enter(data.user);
    } catch (er) { renderLogin(/invalid/i.test(er.message||"") ? "账号或密码不对（注意大小写）" : (er.message || "登录失败")); }
  };
}
// 登录页填账号（例如 Eskhat），换成 Supabase 里的登录邮箱；填完整邮箱也可以
const LOGIN_DOMAIN = "eskhat-cargo.local";
function loginEmail(v) { v = String(v || "").trim().toLowerCase(); return v.includes("@") ? v : v + "@" + LOGIN_DOMAIN; }
async function enter(user) {
  let ok = false; try { ok = await q(sb.rpc("is_cargo_admin")); } catch (e) { console.error(e); }
  if (!ok) { await sb.auth.signOut().catch(() => {}); renderLogin("这个账号没有后台权限。"); return; }
  S.user = user;
  $("#root").innerHTML = '<div class="loading">正在读取数据…</div>';
  try { await loadAll(); }
  catch (e) { console.error(e); $("#root").innerHTML = `<div class="loading" style="text-align:center;padding:20px">读取数据失败：${esc(e.message||e)}<br><br>如果是第一次使用，请先在 Supabase 的 SQL Editor 运行 <b>supabase/cargo.sql</b>。</div>`; return; }
  subscribe();
  window.onhashchange = route; route();
}
let rtTimer = null;
function subscribe() {
  try {
    const ch = sb.channel("cargo-rt");
    ["cargo_clients","cargo_warehouses","cargo_shipments","cargo_payments","cargo_settings"].forEach(t =>
      ch.on("postgres_changes", {event:"*", schema:"public", table:t}, () => { clearTimeout(rtTimer); rtTimer = setTimeout(async () => { try { await loadAll(); if (!$("#modal").innerHTML) render(); } catch (e) {} }, 600); }));
    ch.subscribe();
  } catch (e) {}
}

/* ---------- 路由 / 外框 ---------- */
const TABS = [["home","🏠","首页"],["clients","👤","客户"],["ships","📦","货件"],["pays","💰","收付款"],["whs","🏭","仓库"],["report","📊","报表"],["calc","🧮","报价计算器"],["log","🕘","操作记录"],["settings","⚙️","设置"],["help","📖","使用说明"]];
function go(h) { location.hash = "#/" + h; }
function route() {
  const h = (location.hash || "#/home").slice(2).split("/");
  S.route = h[0] || "home"; S.arg = h[1] ? decodeURIComponent(h[1]) : null;
  render(); window.scrollTo(0, 0);
}
function logoHTML() { return `<a class="logo" href="#/home"><img src="icon-180.png" alt=""><span><div class="t">Есхат <em>Cargo</em></div><div class="s">China → Kazakhstan</div></span></a>`; }
function render() {
  if (!S.user) return;
  if (S.route === "calc") { location.hash = "#/home"; quoteCalc(); return; }
  const active = {client:"clients", wh:"whs", profit:"report"}[S.route] || S.route;
  const views = {home:vHome, clients:vClients, client:vClient, ships:vShips, pays:vPays, whs:vWhs, wh:vWh, profit:vProfit, report:vReport, log:vLog, settings:vSettings, more:vMore, help:vHelp};
  const v = views[S.route] || vHome;
  const nDebt = live(S.clients).filter(c => clientStats(c.id).debt > 0.5).length;
  const nWh = live(S.whs).filter(w => whStats(w.id).owe > 0.005).length;
  const badge = {clients: nDebt ? `<span class="bd r">${nDebt}</span>` : "", whs: nWh ? `<span class="bd">${nWh}</span>` : ""};
  const rate = todayRate();
  const d = new Date(), wd = "日一二三四五六"[d.getDay()];
  document.body.classList.remove("drawer");
  $("#root").innerHTML = `<div id="app">
    <aside id="side">
      <div class="me"><img src="icon-180.png" alt=""><b>Есхат Cargo</b><span>你好，Eskhat 👋</span></div>
      <nav class="snav">${TABS.map(([k,i,n]) => `<a href="#/${k}" class="${active===k?"on":""}"><span class="ic">${i}</span>${n}${badge[k] || ""}</a>`).join("")}</nav>
      <div class="promo"><b>📦 来货了？</b><p>记一单货，客户欠款自动增加</p><button class="btn p" data-act="ship">＋ 记一单货</button></div>
      <button class="sout" id="logout">🚪 退出登录</button>
    </aside>
    <div id="mainCol">
      <div id="bar" class="noprint"><button id="burger" aria-label="菜单">☰</button>
        <h1>${S.route === "home" ? "你好 👋" : ""}</h1>
        <span class="pill" style="cursor:default">📅 ${d.getMonth()+1} 月 ${d.getDate()} 日 · 周${wd}</span>
        <button class="pill" id="ratePill" title="修改今日汇率">💱 今日汇率 1$ = <b>${rate ? fN(num(rate)) : "未设置"}</b>${rate ? " ₸" : ""}</button>
        <span class="pill sync" id="sync" style="cursor:default"><i></i> 已同步</span>
      </div>
      <main class="main" id="main">${v()}</main>
    </div>
    <nav class="quick noprint">
      <a href="#/home" class="${active==="home"?"on":""}"><span class="i">🏠</span>首页</a>
      <a href="#/clients" class="${active==="clients"?"on":""}"><span class="i">👤</span>客户</a>
      <a href="#" data-act="ship"><span class="i">➕</span>记货</a>
      <a href="#/pays" class="${active==="pays"?"on":""}"><span class="i">💰</span>收付款</a>
      <a href="#" id="qmenu"><span class="i">☰</span>菜单</a>
    </nav></div>`;
  $("#logout").onclick = logout;
  $("#burger").onclick = () => document.body.classList.add("drawer");
  $("#qmenu").onclick = e => { e.preventDefault(); document.body.classList.add("drawer"); };
  document.body.onclick = e => { if (document.body.classList.contains("drawer") && !e.target.closest("#side") && !e.target.closest("#burger") && !e.target.closest("#qmenu")) document.body.classList.remove("drawer"); };
  $("#ratePill").onclick = rateForm;
  const after = {home:aHome, clients:aClients, client:aClient, ships:aShips, pays:aPays, whs:aWhs, wh:aWh, profit:aProfit, report:aReport, log:aLog, settings:aSettings, more:aMore}[S.route];
  bindCommon(); if (after) after();
}
async function logout() { if (confirm("确定退出登录？")) { await sb.auth.signOut().catch(() => {}); S.user = null; renderLogin(); } }
function bindCommon() {
  $$("[data-go]").forEach(el => el.onclick = e => { if (e.target.closest("[data-act]") && e.target.closest("[data-act]") !== el) return; e.preventDefault(); go(el.dataset.go); });
  $$("[data-act]").forEach(el => el.onclick = e => { e.preventDefault(); e.stopPropagation(); ACT[el.dataset.act](el.dataset.id, el); });
  $$("tr[data-ship]").forEach(el => el.onclick = () => shipForm(el.dataset.ship));
  $$("tr[data-pay]").forEach(el => el.onclick = () => payForm(el.dataset.pay));
}
const ACT = {
  ship: (cid) => shipForm(null, {clientId: cid || undefined}),
  shipWh: (wid) => shipForm(null, {whId: wid}),
  pay: (cid) => payForm(null, {kind:"client", clientId: cid || undefined}),
  whpay: (wid) => payForm(null, {kind:"wh", whId: wid || undefined}),
  client: (id) => clientForm(id), wh: (id) => whForm(id),
  stmt: (id) => statement(id),
  print: () => window.print(),
  remind: (id) => remindForm(id),
  calc: () => quoteCalc(),
  rate: () => rateForm(),
};

/* ---------- 总览 ---------- */
function vHome() {
  const rate = refRate();
  const debtors = live(S.clients).map(c => ({c, st: clientStats(c.id)})).filter(x => x.st.debt > 0.5).sort((a,b) => b.st.debt - a.st.debt);
  const total = debtors.reduce((s,x) => s + x.st.debt, 0);
  const m = thisMonth(), ms = monthStats(m);
  const whOwe = live(S.whs).reduce((s,w) => s + Math.max(0, whStats(w.id).owe), 0);
  const recent = [...live(S.ships).map(s => ({t:"s", d:s})), ...live(S.pays).map(p => ({t:"p", d:p}))]
    .sort((a,b) => (b.d.created_at||"").localeCompare(a.d.created_at||"")).slice(0, 6);
  const nW = live(S.whs).length, nS = live(S.ships).length, nP = live(S.pays).filter(p => p.kind !== "wh").length;
  const firstUse = !(nW && nS && nP);
  return `
  <div class="acts">
    <button class="act o" data-act="ship"><span class="i">📦</span><b>记一单货</b><span>客户欠款自动增加</span></button>
    <button class="act b" data-act="pay"><span class="i">💵</span><b>客户付钱</b><span>欠款自动减少</span></button>
    <button class="act n" data-act="whpay"><span class="i">🏭</span><b>付钱给仓库</b><span>记录付了多少</span></button>
    <button class="act w" data-act="calc"><span class="i">🧮</span><b>报价计算器</b><span>客户问价时快速算</span></button>
  </div>
  ${firstUse ? `<div class="card" style="margin-bottom:22px"><h3>👋 第一次使用？按这 3 步开始</h3><div class="steps">
    <div class="step ${nW ? "done" : ""}"><span class="no">${nW ? "✓" : 1}</span><div class="tx">添加你的仓库<small>记货时要选择付给哪个仓库</small></div><button class="btn s" data-act="wh">添加仓库</button></div>
    <div class="step ${nS ? "done" : ""}"><span class="no">${nS ? "✓" : 2}</span><div class="tx">记第一单货<small>填客户、单号、重量、单价、汇率，自动算出客户欠多少</small></div><button class="btn s p" data-act="ship">记一单货</button></div>
    <div class="step ${nP ? "done" : ""}"><span class="no">${nP ? "✓" : 3}</span><div class="tx">客户付钱后记一笔付款<small>欠款自动减少</small></div><button class="btn s bl" data-act="pay">客户付钱</button></div>
    </div><div style="margin-top:12px"><a href="#/help" style="font-weight:800">📖 查看完整使用说明 →</a></div></div>` : ""}
  <section class="hero">
    <div class="lbl">客户一共还欠我</div>
    <div class="big num">${fT(total)}</div>
    <div class="meta"><span>≈ <b>${rate ? fU(total / rate) : "—"}</b></span><span><b>${debtors.length}</b> 位客户没结清</span></div>
    <div class="debts">${debtors.length ? debtors.map(({c, st}) => { const days = st.oldest ? daysSince(st.oldest) : 0; return `
      <div class="debt ${days > 30 ? "hot" : ""}" data-go="client/${encodeURIComponent(c.id)}" style="cursor:pointer">
        <span class="av">${esc((c.name||"?").slice(0,1).toUpperCase())}</span>
        <span class="who"><span class="n">${esc(c.name)} ${days > 30 ? '<span class="chip r">超过 30 天</span>' : ""}</span>
          <span class="d" style="display:block">${st.oldest ? (days ? "已欠 " + days + " 天" : "今天新欠") : ""}${st.lastPay ? " · 上次付款 " + st.lastPay : " · 还没付过款"}</span></span>
        <span class="a"><b class="num">${fT(st.debt)}</b><small>${rate ? "≈ " + fU(st.debt / rate) : ""}</small></span>
        <button class="wa" data-act="remind" data-id="${c.id}" title="催款">💬</button>
      </div>`; }).join("") : `<div class="debt"><span class="who"><span class="n">🎉 所有客户都结清了</span><span class="d" style="display:block">记货以后，欠钱的客户会显示在这里</span></span></div>`}
    </div>
  </section>
  <div class="grid g4" style="margin-top:22px">
    <div class="card stat o"><span class="ic">💹</span><div class="k">本月利润</div><div class="v num">${fU(ms.profit)}</div><div class="x">${monthName(m)}</div></div>
    <div class="card stat"><span class="ic">📦</span><div class="k">本月货件</div><div class="v num">${ms.ships.length} 单</div><div class="x">${fKg(ms.kg)}</div></div>
    <div class="card stat b"><span class="ic">💵</span><div class="k">本月收到</div><div class="v num">${fT(ms.recv)}</div><div class="x">${ms.cpays.length} 笔付款</div></div>
    <a class="card stat r" href="#/whs" style="text-decoration:none;color:inherit"><span class="ic">🏭</span><div class="k">还要付给仓库</div><div class="v num">${fU(whOwe)}</div><div class="x">点这里查看 ›</div></a>
  </div>
  <div class="h" style="margin-top:28px"><h2 style="font-size:21px">最近记录</h2><div class="grow"></div><a href="#/log" class="sub">全部记录 ›</a></div>
  ${recent.length ? `<div class="tw"><table class="t"><tbody>
    ${recent.map(x => x.t === "s" ? (() => { const k = calcShip(x.d); return `<tr data-ship="${x.d.id}"><td><span class="chip o">📦 货件</span><div class="note">${esc(x.d.date)}</div></td><td><b>${esc(clientName(x.d.clientId))}</b><div class="note">${x.d.track ? "单号 " + esc(x.d.track) : ""} ${fKg(num(x.d.kg))}</div></td><td class="r plus num">+${fT(k.kzt)}</td></tr>`; })()
      : (() => { const k = calcPay(x.d); return x.d.kind === "wh"
        ? `<tr data-pay="${x.d.id}"><td><span class="chip n">🏭 付仓库</span><div class="note">${esc(x.d.date)}</div></td><td><b>${esc(whName(x.d.whId))}</b><div class="note">${esc(x.d.note||"")}</div></td><td class="r num">−${fU(k.usd)}</td></tr>`
        : `<tr data-pay="${x.d.id}"><td><span class="chip b">💵 付款</span><div class="note">${esc(x.d.date)}</div></td><td><b>${esc(clientName(x.d.clientId))}</b><div class="note">${esc([x.d.method, x.d.note].filter(Boolean).join(" · "))}</div></td><td class="r minus num">−${fT(k.kzt)}</td></tr>`; })()).join("")}
  </tbody></table></div>` : `<div class="card empty"><div class="big">📦</div>还没有记录。点上面橙色的「记一单货」开始。</div>`}`;
}
function aHome() {}

/* ---------- 客户列表 ---------- */
function vClients() {
  const f = S.f.clients, rate = refRate();
  let list = live(S.clients).map(c => ({c, st: clientStats(c.id)}));
  if (f.q) { const qq = f.q.toLowerCase(); list = list.filter(x => (x.c.name + " " + (x.c.phone||"") + " " + (x.c.city||"") + " " + (x.c.note||"")).toLowerCase().includes(qq)); }
  list.sort(f.sort === "name" ? (a,b) => a.c.name.localeCompare(b.c.name, "zh") : f.sort === "profit" ? (a,b) => b.st.profit - a.st.profit : (a,b) => b.st.debt - a.st.debt);
  const tot = list.reduce((s,x) => s + Math.max(0, x.st.debt), 0);
  return `<div class="h"><h2>客户</h2><span class="sub">${list.length} 位 · 欠款合计 ${fT(tot)}</span><div class="grow"></div>
    <div class="search"><input class="in" id="cq" placeholder="搜名字 / 电话" value="${esc(f.q)}"></div>
    <div class="seg" id="csort">${[["debt","按欠款"],["profit","按利润"],["name","按名字"]].map(([k,n]) => `<button data-k="${k}" class="${f.sort===k?"on":""}">${n}</button>`).join("")}</div>
    <button class="btn p" data-act="client">＋ 新客户</button></div>
  ${list.length ? `<div class="tw"><table class="t"><thead><tr><th>客户</th><th>电话</th><th class="r">货件</th><th class="r">总重量</th><th class="r">累计应付</th><th class="r">已付</th><th class="r">现在欠款</th><th class="r">利润</th><th>备注</th></tr></thead><tbody>
    ${list.map(({c, st}) => `<tr data-c="${c.id}"><td><b>${esc(c.name)}</b>${c.city ? `<div class="note">${esc(c.city)}</div>` : ""}</td><td>${esc(c.phone||"")}</td><td class="r num">${st.ships.length}</td><td class="r num">${fKg(st.kg)}</td>
      <td class="r num">${fT(st.charged)}</td><td class="r num">${fT(st.paid)}</td>
      <td class="r num ${st.debt > 0.5 ? "plus" : st.debt < -0.5 ? "minus" : ""}">${st.debt < -0.5 ? "预付 " + fT(-st.debt) : fT(st.debt)}${st.debt > 0.5 && rate ? `<div class="note">≈ ${fU(st.debt / rate)}</div>` : ""}</td>
      <td class="r num">${fU(st.profit)}</td><td class="note">${esc(c.note||"")}</td></tr>`).join("")}
  </tbody></table></div>` : `<div class="card empty"><div class="big">👤</div>还没有客户</div>`}`;
}
function aClients() {
  const cq = $("#cq"); cq.oninput = () => { S.f.clients.q = cq.value; const pos = cq.selectionStart; render(); const n = $("#cq"); n.focus(); n.setSelectionRange(pos, pos); };
  $$("#csort button").forEach(b => b.onclick = () => { S.f.clients.sort = b.dataset.k; render(); });
  $$("tr[data-c]").forEach(tr => tr.onclick = () => go("client/" + encodeURIComponent(tr.dataset.c)));
}

/* ---------- 单个客户页面 ---------- */
function clientLedger(id) {
  const c = S.clients.find(x => x.id === id), st = clientStats(id);
  const items = [];
  if (num(c.opening)) items.push({date: c.openingDate || (c.created_at||"").slice(0,10), t:"o", amt: num(c.opening), c});
  st.ships.forEach(s => items.push({date: s.date, t:"s", amt: calcShip(s).kzt, d: s}));
  st.pays.forEach(p => items.push({date: p.date, t:"p", amt: -calcPay(p).kzt, d: p}));
  items.sort((a,b) => (a.date||"").localeCompare(b.date||"") || (a.t === "p") - (b.t === "p") || ((a.d||{}).created_at||"").localeCompare((b.d||{}).created_at||""));
  let bal = 0; items.forEach(i => { bal += i.amt; i.bal = bal; });
  return {c, st, items};
}
function vClient() {
  const c = S.clients.find(x => x.id === S.arg);
  if (!c) return `<div class="card empty">找不到这个客户。<a href="#/clients">返回客户列表</a></div>`;
  const {st, items} = clientLedger(c.id), rate = refRate();
  return `<a class="back noprint" href="#/clients">‹ 返回客户列表</a><div class="card" style="margin-bottom:16px"><div class="prof">
      <div class="av">${esc((c.name||"?").slice(0,1).toUpperCase())}</div>
      <div><div class="nm">${esc(c.name)} ${c.deleted ? '<span class="chip r">已删除</span>' : ""}</div><div class="ct">${[c.phone, c.city].filter(Boolean).map(esc).join(" · ") || "—"}</div>${c.note ? `<div class="ct">📝 ${esc(c.note)}</div>` : ""}</div>
      <div class="bal"><div class="k">${st.debt < -0.5 ? "客户预付余额" : "现在欠我"}</div><div class="v num" style="color:${st.debt > 0.5 ? "var(--org)" : "var(--blue)"}">${fT(Math.abs(st.debt))}</div>
        <div class="x">${rate ? "≈ " + fU(Math.abs(st.debt) / rate) : ""}${st.oldest ? " · 最早一笔欠了 " + daysSince(st.oldest) + " 天" : ""}</div></div>
    </div>
    <div class="row noprint" style="margin-top:16px">
      <button class="btn p" data-act="ship" data-id="${c.id}">📦 记一单货</button>
      <button class="btn bl" data-act="pay" data-id="${c.id}">💵 客户付钱</button>
      <button class="btn" data-act="stmt" data-id="${c.id}">🧾 对账单（中 / 俄）</button>
      ${st.debt > 0.5 ? `<button class="btn" data-act="remind" data-id="${c.id}">💬 催款消息</button>` : ""}
      <button class="btn" data-act="client" data-id="${c.id}">✎ 编辑客户</button>
    </div></div>
  <div class="grid g4" style="margin-bottom:18px">
    <div class="card stat"><div class="k">货件</div><div class="v num">${st.ships.length} 单</div><div class="x">${fKg(st.kg)}</div></div>
    <div class="card stat o"><div class="k">累计应付</div><div class="v num">${fT(st.charged)}</div><div class="x">${fU(st.usd)}</div></div>
    <div class="card stat b"><div class="k">已付</div><div class="v num">${fT(st.paid)}</div><div class="x">${st.pays.length} 笔${st.lastPay ? " · 上次 " + st.lastPay : ""}</div></div>
    <div class="card stat"><div class="k">这位客户给我的利润</div><div class="v num">${fU(st.profit)}</div><div class="x">只算货件差价</div></div>
  </div>
  <div class="h"><h2 style="font-size:19px">账目明细</h2><span class="sub">按日期，余额自动累计 · 点一行可修改</span></div>
  ${items.length ? `<div class="tw"><table class="t"><thead><tr><th>日期</th><th>类型</th><th>单号 / 方式</th><th>明细</th><th class="r">应付 +</th><th class="r">付款 −</th><th class="r">余额</th><th>备注</th></tr></thead><tbody>
    ${items.map(i => i.t === "o" ? `<tr><td>${esc(i.date)}</td><td><span class="chip">期初欠款</span></td><td>—</td><td class="note">${esc(i.c.openingNote||"建档前就欠的")}</td><td class="r plus num">${fT(i.amt)}</td><td></td><td class="r num"><b>${fT(i.bal)}</b></td><td></td></tr>`
      : i.t === "s" ? (() => { const s = i.d, k = calcShip(s); return `<tr data-ship="${s.id}"><td>${esc(s.date)}</td><td><span class="chip o">货件</span></td><td><span class="trk">${esc(s.track||"—")}</span>${s.goods ? `<div class="note">${esc(s.goods)}</div>` : ""}</td>
        <td class="note">${shipDetail(s, k)}</td><td class="r plus num">${fT(k.kzt)}</td><td></td><td class="r num"><b>${fT(i.bal)}</b></td><td class="note">${esc(s.note||"")}</td></tr>`; })()
      : (() => { const p = i.d; return `<tr data-pay="${p.id}"><td>${esc(p.date)}</td><td><span class="chip b">付款</span></td><td>${esc(p.method||"")}</td>
        <td class="note">${payDetail(p)}</td><td></td><td class="r minus num">${fT(-i.amt)}</td><td class="r num"><b>${fT(i.bal)}</b></td><td class="note">${esc(p.note||"")}</td></tr>`; })()).join("")}
  </tbody><tfoot><tr><td colspan="4">合计</td><td class="r num">${fT(st.charged)}</td><td class="r num">${fT(st.paid)}</td><td class="r num">${fT(st.debt)}</td><td></td></tr></tfoot></table></div>`
  : `<div class="card empty"><div class="big">📦</div>这位客户还没有记录</div>`}`;
}
function shipDetail(s, k) {
  return `${fN(k.q)} ${BUNIT[k.basis]} × ${fU(num(s.price))}${num(s.extra) ? " + " + fU(num(s.extra)) + (s.extraNote ? "（" + esc(s.extraNote) + "）" : "") : ""} = <b>${fU(k.usd)}</b> · 汇率 ${fN(k.rate)}`;
}
function payDetail(p) {
  const cur = p.cur || "KZT";
  return cur === "KZT" ? `${fT(num(p.amount))}` : `${curSign(cur)}${grp(num(p.amount), 2)} × ${fN(num(p.rate))} ₸`;
}
function aClient() {}

/* ---------- 货件 ---------- */
function months(list) { return [...new Set(list.map(x => (x.date||"").slice(0,7)).filter(Boolean))].sort().reverse(); }
function filteredShips() {
  const f = S.f.ships; let l = live(S.ships);
  if (f.m) l = l.filter(s => (s.date||"").startsWith(f.m));
  if (f.c) l = l.filter(s => s.clientId === f.c);
  if (f.w) l = l.filter(s => s.whId === f.w);
  if (f.q) { const qq = f.q.toLowerCase(); l = l.filter(s => [s.track, s.goods, s.note, clientName(s.clientId), whName(s.whId)].join(" ").toLowerCase().includes(qq)); }
  return l.sort((a,b) => (b.date||"").localeCompare(a.date||"") || (b.created_at||"").localeCompare(a.created_at||""));
}
function vShips() {
  const f = S.f.ships, l = filteredShips();
  const t = l.reduce((a,s) => { const k = calcShip(s); a.kg += num(s.kg); a.pcs += num(s.pcs); a.usd += k.usd; a.kzt += k.kzt; a.wh += k.whUsd; a.p += k.profit; return a; }, {kg:0,pcs:0,usd:0,kzt:0,wh:0,p:0});
  return `<div class="h"><h2>货件</h2><span class="sub">点一行可以修改</span><div class="grow"></div><button class="btn" id="sx">⇩ 导出 Excel</button><button class="btn p" data-act="ship">＋ 记一单货</button></div>
  <div class="row" style="margin-bottom:14px">
    <div class="search" style="flex:1"><input class="in" id="sq" placeholder="搜物流单号 / 品名 / 客户 / 备注" value="${esc(f.q)}"></div>
    <select class="in" id="sm" style="width:auto"><option value="">全部月份</option>${months(live(S.ships)).map(m => `<option ${f.m===m?"selected":""} value="${m}">${monthName(m)}</option>`).join("")}</select>
    <select class="in" id="sc" style="width:auto"><option value="">全部客户</option>${live(S.clients).sort((a,b)=>a.name.localeCompare(b.name,"zh")).map(c => `<option ${f.c===c.id?"selected":""} value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
    <select class="in" id="sw" style="width:auto"><option value="">全部仓库</option>${live(S.whs).map(w => `<option ${f.w===w.id?"selected":""} value="${w.id}">${esc(w.name)}</option>`).join("")}</select>
  </div>
  ${l.length ? `<div class="tw"><table class="t"><thead><tr><th>日期 / 单号</th><th>客户</th><th class="r">重量</th><th class="r">客户应付</th><th class="r">付仓库</th><th class="r">利润</th><th>备注</th></tr></thead><tbody>
  ${l.map(s => { const k = calcShip(s); return `<tr data-ship="${s.id}"><td>${esc(s.date)}<div><span class="trk">${esc(s.track||"—")}</span></div></td><td><b>${esc(clientName(s.clientId))}</b>${s.goods ? `<div class="note">${esc(s.goods)}${num(s.pcs) ? " · " + fN(num(s.pcs)) + " 件" : ""}</div>` : ""}</td>
    <td class="r num">${fKg(num(s.kg))}${num(s.cbm) ? `<div class="note">${fN(num(s.cbm),3)} m³</div>` : ""}</td>
    <td class="r num"><span class="plus">${fT(k.kzt)}</span><div class="note">${fU(k.usd)} × ${fN(k.rate)}</div></td>
    <td class="r num">${fU(k.whUsd)}<div class="note">${esc(whName(s.whId))}</div></td>
    <td class="r num ${k.profit < 0 ? "neg" : ""}"><b>${fU(k.profit)}</b></td><td class="note">${esc(s.note||"")}</td></tr>`; }).join("")}
  </tbody><tfoot><tr><td colspan="2">合计 ${l.length} 单</td><td class="r num">${fKg(t.kg)}</td><td class="r num">${fT(t.kzt)}<div class="note">${fU(t.usd)}</div></td><td class="r num">${fU(t.wh)}</td><td class="r num">${fU(t.p)}</td><td></td></tr></tfoot></table></div>`
  : `<div class="card empty"><div class="big">📦</div>${f.q || f.m || f.c || f.w ? "没有找到符合条件的货件" : "还没有货件"}</div>`}`;
}
function aShips() {
  const f = S.f.ships, sq = $("#sq");
  sq.oninput = () => { f.q = sq.value; const pos = sq.selectionStart; render(); const n = $("#sq"); n.focus(); n.setSelectionRange(pos, pos); };
  $("#sm").onchange = e => { f.m = e.target.value; render(); };
  $("#sc").onchange = e => { f.c = e.target.value; render(); };
  $("#sw").onchange = e => { f.w = e.target.value; render(); };
  $("#sx").onclick = () => csvDownload("Eskhat-Cargo-货件-" + today() + ".csv", [["日期","物流单号","客户","品名","件数","重量kg","体积m3","计费方式","客户单价$","额外费用$","额外费用备注","客户应付$","汇率(1$=₸)","客户应付₸","仓库","仓库计费方式","仓库单价$","仓库额外$","付仓库$","利润$","备注"],
    ...filteredShips().map(s => { const k = calcShip(s); return [s.date, s.track, clientName(s.clientId), s.goods, num(s.pcs), num(s.kg), num(s.cbm), BASIS[k.basis], num(s.price), num(s.extra), s.extraNote, k.usd, k.rate, k.kzt, whName(s.whId), BASIS[k.whBasis], num(s.whPrice), num(s.whExtra), k.whUsd, k.profit, s.note]; })]);
}

/* ---------- 收付款 ---------- */
function vPays() {
  const f = S.f.pays; let l = live(S.pays);
  if (f.k) l = l.filter(p => (p.kind || "client") === f.k);
  if (f.m) l = l.filter(p => (p.date||"").startsWith(f.m));
  if (f.q) { const qq = f.q.toLowerCase(); l = l.filter(p => [p.note, p.method, p.kind === "wh" ? whName(p.whId) : clientName(p.clientId)].join(" ").toLowerCase().includes(qq)); }
  l.sort((a,b) => (b.date||"").localeCompare(a.date||"") || (b.created_at||"").localeCompare(a.created_at||""));
  const inK = l.filter(p => p.kind !== "wh").reduce((s,p) => s + calcPay(p).kzt, 0), outU = l.filter(p => p.kind === "wh").reduce((s,p) => s + calcPay(p).usd, 0);
  return `<div class="h"><h2>收付款</h2><span class="sub">收到客户 ${fT(inK)} · 付给仓库 ${fU(outU)}</span><div class="grow"></div>
    <button class="btn bl" data-act="pay">＋ 客户付款</button><button class="btn n" data-act="whpay">＋ 付款给仓库</button></div>
  <div class="row" style="margin-bottom:14px">
    <div class="search" style="flex:1"><input class="in" id="pq" placeholder="搜客户 / 仓库 / 备注" value="${esc(f.q)}"></div>
    <div class="seg" id="pk">${[["","全部"],["client","客户付款"],["wh","付仓库"]].map(([k,n]) => `<button data-k="${k}" class="${f.k===k?"on":""}">${n}</button>`).join("")}</div>
    <select class="in" id="pm" style="width:auto"><option value="">全部月份</option>${months(live(S.pays)).map(m => `<option ${f.m===m?"selected":""} value="${m}">${monthName(m)}</option>`).join("")}</select>
  </div>
  ${l.length ? `<div class="tw"><table class="t"><thead><tr><th>日期</th><th>类型</th><th>客户 / 仓库</th><th>方式</th><th class="r">原金额</th><th class="r">汇率</th><th class="r">折算</th><th>备注</th></tr></thead><tbody>
  ${l.map(p => { const k = calcPay(p), cur = k.cur; return p.kind === "wh"
    ? `<tr data-pay="${p.id}"><td>${esc(p.date)}</td><td><span class="chip n">付仓库</span></td><td><b>${esc(whName(p.whId))}</b></td><td>${esc(p.method||"")}</td><td class="r num">${curSign(cur)}${grp(num(p.amount),2)}</td><td class="r num">${cur === "USD" ? "—" : "1$ = " + fN(num(p.rate)) + curSign(cur)}</td><td class="r num"><b>${fU(k.usd)}</b></td><td class="note">${esc(p.note||"")}</td></tr>`
    : `<tr data-pay="${p.id}"><td>${esc(p.date)}</td><td><span class="chip b">客户付款</span></td><td><b>${esc(clientName(p.clientId))}</b></td><td>${esc(p.method||"")}</td><td class="r num">${curSign(cur)}${grp(num(p.amount), cur === "KZT" ? 0 : 2)}</td><td class="r num">${cur === "KZT" ? "—" : "1" + curSign(cur) + " = " + fN(num(p.rate)) + "₸"}</td><td class="r num minus">${fT(k.kzt)}</td><td class="note">${esc(p.note||"")}</td></tr>`; }).join("")}
  </tbody></table></div>` : `<div class="card empty"><div class="big">💸</div>还没有收付款记录</div>`}`;
}
function aPays() {
  const f = S.f.pays, pq = $("#pq");
  pq.oninput = () => { f.q = pq.value; const pos = pq.selectionStart; render(); const n = $("#pq"); n.focus(); n.setSelectionRange(pos, pos); };
  $$("#pk button").forEach(b => b.onclick = () => { f.k = b.dataset.k; render(); });
  $("#pm").onchange = e => { f.m = e.target.value; render(); };
}

/* ---------- 仓库 ---------- */
function vWhs() {
  const l = live(S.whs).map(w => ({w, st: whStats(w.id)})).sort((a,b) => b.st.owe - a.st.owe);
  const tot = l.reduce((s,x) => s + Math.max(0, x.st.owe), 0);
  return `<div class="h"><h2>仓库</h2><span class="sub">还要付 ${fU(tot)}</span><div class="grow"></div><button class="btn n" data-act="whpay">＋ 付款给仓库</button><button class="btn p" data-act="wh">＋ 新仓库</button></div>
  ${l.length ? `<div class="grid g3">${l.map(({w, st}) => `<a class="card" href="#/wh/${encodeURIComponent(w.id)}" style="text-decoration:none;color:inherit;display:block">
      <div class="row"><div class="av" style="width:44px;height:44px;font-size:16px;border-radius:12px;background:var(--org);box-shadow:0 3px 0 #b8380b">🏭</div><div><b style="font-size:16px">${esc(w.name)}</b><div class="note" style="color:var(--mute);font-size:13px">${esc([w.contact, w.address].filter(Boolean).join(" · "))}</div></div></div>
      <div style="margin-top:14px" class="stat ${st.owe > 0.005 ? "r" : "b"}"><div class="k">${st.owe < -0.005 ? "预付余额" : "还要付给它"}</div><div class="v num">${fU(Math.abs(st.owe))}</div><div class="x">${st.ships.length} 单 · ${fKg(st.kg)} · 已付 ${fU(st.paid)}</div></div>
      ${w.note ? `<div class="note" style="margin-top:8px;color:var(--mute);font-size:13px">📝 ${esc(w.note)}</div>` : ""}
    </a>`).join("")}</div>` : `<div class="card empty"><div class="big">🏭</div>还没有仓库。先添加一个仓库，新货件里就能选择它。</div>`}`;
}
function aWhs() {}
function vWh() {
  const w = S.whs.find(x => x.id === S.arg);
  if (!w) return `<div class="card empty">找不到这个仓库。<a href="#/whs">返回</a></div>`;
  const st = whStats(w.id);
  const items = [];
  if (num(w.opening)) items.push({date: (w.created_at||"").slice(0,10), t:"o", amt: num(w.opening)});
  st.ships.forEach(s => items.push({date: s.date, t:"s", amt: calcShip(s).whUsd, d: s}));
  st.pays.forEach(p => items.push({date: p.date, t:"p", amt: -calcPay(p).usd, d: p}));
  items.sort((a,b) => (a.date||"").localeCompare(b.date||"") || (a.t === "p") - (b.t === "p"));
  let bal = 0; items.forEach(i => { bal = r2(bal + i.amt); i.bal = bal; });
  return `<a class="back noprint" href="#/whs">‹ 返回仓库列表</a><div class="card" style="margin-bottom:16px"><div class="prof">
      <div class="av" style="background:var(--org);box-shadow:0 4px 0 #b8380b">🏭</div>
      <div><div class="nm">${esc(w.name)}</div><div class="ct">${esc([w.contact, w.address].filter(Boolean).join(" · ") || "—")}</div>${w.note ? `<div class="ct">📝 ${esc(w.note)}</div>` : ""}</div>
      <div class="bal"><div class="k">${st.owe < -0.005 ? "预付余额" : "我还要付给它"}</div><div class="v num" style="color:${st.owe > 0.005 ? "var(--red)" : "var(--blue)"}">${fU(Math.abs(st.owe))}</div><div class="x">累计成本 ${fU(st.cost)} · 已付 ${fU(st.paid)}</div></div>
    </div>
    <div class="row noprint" style="margin-top:16px"><button class="btn n" data-act="whpay" data-id="${w.id}">＋ 付款给这个仓库</button><button class="btn p" data-act="shipWh" data-id="${w.id}">＋ 新货件</button><button class="btn" data-act="wh" data-id="${w.id}">✎ 编辑仓库</button></div></div>
  ${items.length ? `<div class="tw"><table class="t"><thead><tr><th>日期</th><th>类型</th><th>单号 / 方式</th><th>客户</th><th>明细</th><th class="r">应付 +</th><th class="r">已付 −</th><th class="r">余额</th><th>备注</th></tr></thead><tbody>
    ${items.map(i => i.t === "o" ? `<tr><td>${esc(i.date)}</td><td><span class="chip">期初</span></td><td></td><td></td><td></td><td class="r num">${fU(i.amt)}</td><td></td><td class="r num"><b>${fU(i.bal)}</b></td><td></td></tr>`
      : i.t === "s" ? (() => { const s = i.d, k = calcShip(s); return `<tr data-ship="${s.id}"><td>${esc(s.date)}</td><td><span class="chip o">货件</span></td><td><span class="trk">${esc(s.track||"—")}</span></td><td>${esc(clientName(s.clientId))}</td>
        <td class="note">${fN(k.wq)} ${BUNIT[k.whBasis]} × ${fU(num(s.whPrice))}${num(s.whExtra) ? " + " + fU(num(s.whExtra)) : ""}</td><td class="r num">${fU(k.whUsd)}</td><td></td><td class="r num"><b>${fU(i.bal)}</b></td><td class="note">${esc(s.note||"")}</td></tr>`; })()
      : `<tr data-pay="${i.d.id}"><td>${esc(i.d.date)}</td><td><span class="chip n">付款</span></td><td>${esc(i.d.method||"")}</td><td></td><td class="note">${(i.d.cur||"USD") === "USD" ? "" : curSign(i.d.cur) + grp(num(i.d.amount),2) + " ÷ " + fN(num(i.d.rate))}</td><td></td><td class="r num minus">${fU(-i.amt)}</td><td class="r num"><b>${fU(i.bal)}</b></td><td class="note">${esc(i.d.note||"")}</td></tr>`).join("")}
  </tbody></table></div>` : `<div class="card empty">这个仓库还没有记录</div>`}`;
}
function aWh() {}

/* ---------- 利润 ---------- */
function monthStats(m) {
  const ships = live(S.ships).filter(s => (s.date||"").startsWith(m));
  const cpays = live(S.pays).filter(p => p.kind !== "wh" && (p.date||"").startsWith(m));
  const wpays = live(S.pays).filter(p => p.kind === "wh" && (p.date||"").startsWith(m));
  const r = {m, ships, cpays, wpays, kg:0, pcs:0, usd:0, kzt:0, wh:0, profit:0, recv:0, whPaid:0};
  ships.forEach(s => { const k = calcShip(s); r.kg += num(s.kg); r.pcs += num(s.pcs); r.usd += k.usd; r.kzt += k.kzt; r.wh += k.whUsd; r.profit += k.profit; });
  cpays.forEach(p => r.recv += calcPay(p).kzt);
  wpays.forEach(p => r.whPaid += calcPay(p).usd);
  r.usd = r2(r.usd); r.wh = r2(r.wh); r.profit = r2(r.profit); r.whPaid = r2(r.whPaid);
  return r;
}
function vProfit() {
  const y = S.f.year, years = [...new Set([new Date().getFullYear(), ...live(S.ships).map(s => +(s.date||"").slice(0,4)).filter(Boolean)])].sort((a,b) => b - a);
  const ms = Array.from({length:12}, (_, i) => monthStats(y + "-" + String(i+1).padStart(2,"0")));
  const yr = ms.reduce((a,m) => { a.usd += m.usd; a.wh += m.wh; a.profit += m.profit; a.kg += m.kg; a.n += m.ships.length; return a; }, {usd:0, wh:0, profit:0, kg:0, n:0});
  const maxP = Math.max(1, ...ms.map(m => Math.abs(m.profit)));
  const yShips = live(S.ships).filter(s => (s.date||"").startsWith(String(y)));
  const byC = {}; yShips.forEach(s => { const k = calcShip(s), o = byC[s.clientId] = byC[s.clientId] || {n:0, kg:0, usd:0, p:0}; o.n++; o.kg += num(s.kg); o.usd += k.usd; o.p += k.profit; });
  const byW = {}; yShips.forEach(s => { const k = calcShip(s), o = byW[s.whId||""] = byW[s.whId||""] || {n:0, kg:0, wh:0, p:0}; o.n++; o.kg += num(s.kg); o.wh += k.whUsd; o.p += k.profit; });
  return `<div class="seg noprint" style="margin-bottom:16px"><button data-go="report" class="${S.route==="report"?"on":""}">📅 月报</button><button data-go="profit" class="${S.route==="profit"?"on":""}">📈 全年利润</button></div><div class="h"><h2>利润</h2><span class="sub">利润 = 客户应付 $ − 付给仓库 $（每单自动算）</span><div class="grow"></div>
    <select class="in" id="py" style="width:auto">${years.map(v => `<option ${v===y?"selected":""}>${v}</option>`).join("")}</select></div>
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card stat o"><div class="k">${y} 年利润</div><div class="v num">${fU(yr.profit)}</div><div class="x">利润率 ${yr.usd ? (yr.profit / yr.usd * 100).toFixed(1) : 0}%</div></div>
    <div class="card stat"><div class="k">客户应付合计</div><div class="v num">${fU(yr.usd)}</div><div class="x">${yr.n} 单</div></div>
    <div class="card stat r"><div class="k">仓库成本合计</div><div class="v num">${fU(yr.wh)}</div><div class="x">${fKg(yr.kg)}</div></div>
    <div class="card stat b"><div class="k">每公斤平均利润</div><div class="v num">${yr.kg ? fU(yr.profit / yr.kg) : "—"}</div><div class="x">每单平均 ${yr.n ? fU(yr.profit / yr.n) : "—"}</div></div>
  </div>
  <div class="card" style="margin-bottom:16px"><h3>每月利润（美元）</h3>
    <div class="bars">${ms.map(m => `<div class="col ${m.profit < 0 ? "neg" : ""}"><i style="height:${Math.abs(m.profit) / maxP * 88}%"></i>${m.profit ? `<span class="lb" style="bottom:calc(${Math.abs(m.profit) / maxP * 88}% + 4px)">${grp(Math.round(m.profit))}</span>` : ""}
      <span class="tip">${monthName(m.m)}<br>利润 ${fU(m.profit)}<br>${m.ships.length} 单 · ${fKg(m.kg)}</span></div>`).join("")}</div>
    <div class="axis">${ms.map((m, i) => `<span>${i+1}月</span>`).join("")}</div></div>
  <div class="tw" style="margin-bottom:16px"><table class="t"><thead><tr><th>月份</th><th class="r">单数</th><th class="r">重量</th><th class="r">客户应付 $</th><th class="r">仓库成本 $</th><th class="r">利润 $</th><th class="r">利润率</th></tr></thead><tbody>
    ${ms.filter(m => m.ships.length).map(m => `<tr data-m="${m.m}"><td><b>${monthName(m.m)}</b></td><td class="r num">${m.ships.length}</td><td class="r num">${fKg(m.kg)}</td><td class="r num">${fU(m.usd)}</td><td class="r num">${fU(m.wh)}</td><td class="r num ${m.profit<0?"neg":"plus"}">${fU(m.profit)}</td><td class="r num">${m.usd ? (m.profit / m.usd * 100).toFixed(1) + "%" : "—"}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">${y} 年还没有货件</td></tr>`}
  </tbody><tfoot><tr><td>全年</td><td class="r num">${yr.n}</td><td class="r num">${fKg(yr.kg)}</td><td class="r num">${fU(yr.usd)}</td><td class="r num">${fU(yr.wh)}</td><td class="r num">${fU(yr.profit)}</td><td class="r num">${yr.usd ? (yr.profit / yr.usd * 100).toFixed(1) + "%" : "—"}</td></tr></tfoot></table></div>
  <div class="grid g2">
    <div><div class="h"><h2 style="font-size:17px">按客户</h2></div><div class="tw"><table class="t"><thead><tr><th>客户</th><th class="r">单数</th><th class="r">重量</th><th class="r">利润 $</th></tr></thead><tbody>
      ${Object.entries(byC).sort((a,b) => b[1].p - a[1].p).map(([id, o]) => `<tr data-c="${id}"><td><b>${esc(clientName(id))}</b></td><td class="r num">${o.n}</td><td class="r num">${fKg(o.kg)}</td><td class="r num plus">${fU(o.p)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">—</td></tr>`}</tbody></table></div></div>
    <div><div class="h"><h2 style="font-size:17px">按仓库</h2></div><div class="tw"><table class="t"><thead><tr><th>仓库</th><th class="r">单数</th><th class="r">重量</th><th class="r">成本 $</th><th class="r">利润 $</th></tr></thead><tbody>
      ${Object.entries(byW).sort((a,b) => b[1].p - a[1].p).map(([id, o]) => `<tr data-w="${id}"><td><b>${esc(whName(id))}</b></td><td class="r num">${o.n}</td><td class="r num">${fKg(o.kg)}</td><td class="r num">${fU(o.wh)}</td><td class="r num plus">${fU(o.p)}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">—</td></tr>`}</tbody></table></div></div>
  </div>`;
}
function aProfit() {
  $("#py").onchange = e => { S.f.year = +e.target.value; render(); };
  $$("tr[data-m]").forEach(tr => tr.onclick = () => { S.f.month = tr.dataset.m; go("report"); });
  $$("tr[data-c]").forEach(tr => tr.onclick = () => go("client/" + encodeURIComponent(tr.dataset.c)));
  $$("tr[data-w]").forEach(tr => tr.onclick = () => tr.dataset.w && go("wh/" + encodeURIComponent(tr.dataset.w)));
}

/* ---------- 月报 ---------- */
function debtAt(dateEnd) {
  let tot = 0;
  live(S.clients).forEach(c => {
    let d = 0;
    if (num(c.opening) && (c.openingDate || (c.created_at||"").slice(0,10)) <= dateEnd) d += num(c.opening);
    live(S.ships).forEach(s => { if (s.clientId === c.id && s.date <= dateEnd) d += calcShip(s).kzt; });
    live(S.pays).forEach(p => { if (p.kind !== "wh" && p.clientId === c.id && p.date <= dateEnd) d -= calcPay(p).kzt; });
    if (d > 0.5) tot += d;
  });
  return tot;
}
function vReport() {
  const all = [...new Set([thisMonth(), ...months(live(S.ships)), ...months(live(S.pays))])].sort().reverse();
  const m = S.f.month || thisMonth(), r = monthStats(m);
  const end = m + "-31", prevEnd = (() => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1, 0); return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); })();
  const dStart = debtAt(prevEnd), dEnd = debtAt(end);
  const byC = {};
  r.ships.forEach(s => { const k = calcShip(s), o = byC[s.clientId] = byC[s.clientId] || {n:0, kg:0, usd:0, kzt:0, p:0, recv:0}; o.n++; o.kg += num(s.kg); o.usd += k.usd; o.kzt += k.kzt; o.p += k.profit; });
  r.cpays.forEach(p => { const o = byC[p.clientId] = byC[p.clientId] || {n:0, kg:0, usd:0, kzt:0, p:0, recv:0}; o.recv += calcPay(p).kzt; });
  const byW = {};
  r.ships.forEach(s => { const o = byW[s.whId||""] = byW[s.whId||""] || {n:0, kg:0, cost:0, paid:0}; o.n++; o.kg += num(s.kg); o.cost += calcShip(s).whUsd; });
  r.wpays.forEach(p => { const o = byW[p.whId||""] = byW[p.whId||""] || {n:0, kg:0, cost:0, paid:0}; o.paid += calcPay(p).usd; });
  const avgRate = r.usd ? r.kzt / r.usd : 0;
  return `<div class="seg noprint" style="margin-bottom:16px"><button data-go="report" class="${S.route==="report"?"on":""}">📅 月报</button><button data-go="profit" class="${S.route==="profit"?"on":""}">📈 全年利润</button></div><div class="h"><h2>月度报表</h2><span class="sub">每月自动生成 · 可打印 / 存 PDF / 导出 Excel</span><div class="grow"></div>
    <select class="in noprint" id="rm" style="width:auto">${all.map(x => `<option ${x===m?"selected":""} value="${x}">${monthName(x)}</option>`).join("")}</select>
    <button class="btn" id="rx">⇩ 导出 Excel</button><button class="btn n" data-act="print">🖨 打印 / 存 PDF</button></div>
  <div class="printonly" style="margin-bottom:14px">${logoHTML()}</div>
  <section class="hero" style="margin-bottom:16px;padding:22px">
    <div class="lbl">◆ ${monthName(m)} 报表 · Отчёт за месяц</div>
    <div class="grid g4" style="margin-top:14px">
      <div><div class="lbl" style="color:#c5cbe3;letter-spacing:.5px">本月利润</div><div class="big num" style="font-size:34px;margin:6px 0">${fU(r.profit)}</div></div>
      <div><div class="lbl" style="color:#c5cbe3;letter-spacing:.5px">货件</div><div class="big num" style="font-size:34px;margin:6px 0">${r.ships.length} 单</div><div class="meta">${fKg(r.kg)} · ${fN(r.pcs)} 件</div></div>
      <div><div class="lbl" style="color:#c5cbe3;letter-spacing:.5px">本月收款</div><div class="big num" style="font-size:34px;margin:6px 0">${fT(r.recv)}</div><div class="meta">${r.cpays.length} 笔</div></div>
      <div><div class="lbl" style="color:#c5cbe3;letter-spacing:.5px">月底客户总欠款</div><div class="big num" style="font-size:34px;margin:6px 0">${fT(dEnd)}</div><div class="meta">月初 ${fT(dStart)} · ${dEnd >= dStart ? "增加" : "减少"} ${fT(Math.abs(dEnd - dStart))}</div></div>
    </div></section>
  <div class="grid g4" style="margin-bottom:16px">
    <div class="card stat o"><div class="k">客户应付（美元）</div><div class="v num">${fU(r.usd)}</div><div class="x">平均汇率 ${avgRate ? fN(r2(avgRate)) : "—"}</div></div>
    <div class="card stat o"><div class="k">客户应付（坚戈）</div><div class="v num">${fT(r.kzt)}</div><div class="x">本月新增欠款</div></div>
    <div class="card stat r"><div class="k">仓库成本</div><div class="v num">${fU(r.wh)}</div><div class="x">本月已付仓库 ${fU(r.whPaid)}</div></div>
    <div class="card stat b"><div class="k">利润率</div><div class="v num">${r.usd ? (r.profit / r.usd * 100).toFixed(1) + "%" : "—"}</div><div class="x">每公斤 ${r.kg ? fU(r.profit / r.kg) : "—"}</div></div>
  </div>
  <div class="h"><h2 style="font-size:17px">按客户</h2></div>
  <div class="tw" style="margin-bottom:16px"><table class="t"><thead><tr><th>客户</th><th class="r">单数</th><th class="r">重量</th><th class="r">应付 $</th><th class="r">应付 ₸</th><th class="r">本月付款 ₸</th><th class="r">利润 $</th><th class="r">现在欠款</th></tr></thead><tbody>
    ${Object.entries(byC).sort((a,b) => b[1].kzt - a[1].kzt).map(([id, o]) => `<tr data-c="${id}"><td><b>${esc(clientName(id))}</b></td><td class="r num">${o.n}</td><td class="r num">${fKg(o.kg)}</td><td class="r num">${fU(o.usd)}</td><td class="r num plus">${fT(o.kzt)}</td><td class="r num minus">${fT(o.recv)}</td><td class="r num">${fU(o.p)}</td><td class="r num">${fT(clientStats(id).debt)}</td></tr>`).join("") || `<tr><td colspan="8" class="empty">这个月没有记录</td></tr>`}
  </tbody></table></div>
  <div class="h"><h2 style="font-size:17px">按仓库</h2></div>
  <div class="tw" style="margin-bottom:16px"><table class="t"><thead><tr><th>仓库</th><th class="r">单数</th><th class="r">重量</th><th class="r">本月成本 $</th><th class="r">本月已付 $</th><th class="r">现在还欠它</th></tr></thead><tbody>
    ${Object.entries(byW).map(([id, o]) => `<tr><td><b>${esc(whName(id))}</b></td><td class="r num">${o.n}</td><td class="r num">${fKg(o.kg)}</td><td class="r num">${fU(o.cost)}</td><td class="r num">${fU(o.paid)}</td><td class="r num">${id ? fU(whStats(id).owe) : "—"}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">—</td></tr>`}
  </tbody></table></div>
  <div class="h"><h2 style="font-size:17px">本月货件明细</h2></div>
  <div class="tw"><table class="t"><thead><tr><th>日期</th><th>单号</th><th>客户</th><th class="r">重量</th><th class="r">应付 $</th><th class="r">汇率</th><th class="r">应付 ₸</th><th class="r">仓库 $</th><th class="r">利润 $</th><th>备注</th></tr></thead><tbody>
    ${r.ships.sort((a,b) => (a.date||"").localeCompare(b.date||"")).map(s => { const k = calcShip(s); return `<tr data-ship="${s.id}"><td>${esc(s.date)}</td><td><span class="trk">${esc(s.track||"—")}</span></td><td>${esc(clientName(s.clientId))}</td><td class="r num">${fKg(num(s.kg))}</td><td class="r num">${fU(k.usd)}</td><td class="r num">${fN(k.rate)}</td><td class="r num">${fT(k.kzt)}</td><td class="r num">${fU(k.whUsd)}</td><td class="r num"><b>${fU(k.profit)}</b></td><td class="note">${esc(s.note||"")}</td></tr>`; }).join("") || `<tr><td colspan="10" class="empty">—</td></tr>`}
  </tbody></table></div>
  <p class="sub" style="color:var(--mute);font-size:12px;margin-top:14px">生成时间 ${fDT(new Date())}</p>`;
}
function aReport() {
  $("#rm").onchange = e => { S.f.month = e.target.value; render(); };
  $$("tr[data-c]").forEach(tr => tr.onclick = () => go("client/" + encodeURIComponent(tr.dataset.c)));
  $("#rx").onclick = () => {
    const m = S.f.month || thisMonth(), r = monthStats(m);
    csvDownload("Eskhat-Cargo-月报-" + m + ".csv", [
      ["Есхат Cargo 月报", monthName(m)], [],
      ["利润 $", r.profit], ["货件单数", r.ships.length], ["总重量 kg", r2(r.kg)], ["客户应付 $", r.usd], ["客户应付 ₸", r.kzt], ["仓库成本 $", r.wh], ["收到客户付款 ₸", r.recv], ["付给仓库 $", r.whPaid], ["月底客户总欠款 ₸", Math.round(debtAt(m + "-31"))], [],
      ["日期","物流单号","客户","品名","件数","重量kg","客户应付$","汇率","客户应付₸","仓库","仓库$","利润$","备注"],
      ...r.ships.map(s => { const k = calcShip(s); return [s.date, s.track, clientName(s.clientId), s.goods, num(s.pcs), num(s.kg), k.usd, k.rate, k.kzt, whName(s.whId), k.whUsd, k.profit, s.note]; }), [],
      ["收款日期","客户","金额","币种","汇率","折算₸","方式","备注"],
      ...r.cpays.map(p => [p.date, clientName(p.clientId), num(p.amount), p.cur||"KZT", num(p.rate), calcPay(p).kzt, p.method, p.note]), [],
      ["付仓库日期","仓库","金额","币种","汇率","折算$","方式","备注"],
      ...r.wpays.map(p => [p.date, whName(p.whId), num(p.amount), p.cur||"USD", num(p.rate), calcPay(p).usd, p.method, p.note])]);
  };
}

/* ---------- 操作记录 / 回收站 ---------- */
const ACTION = {create:["＋","新增"], update:["✎","修改"], delete:["🗑","删除"], restore:["↺","恢复"], purge:["✕","彻底删除"]};
const FIELD = {name:"名字", phone:"电话", city:"城市", note:"备注", opening:"期初欠款", openingNote:"期初备注", openingDate:"期初日期", contact:"联系人", address:"地址",
  date:"日期", clientId:"客户", whId:"仓库", track:"物流单号", goods:"品名", pcs:"件数", kg:"重量kg", cbm:"体积m³", basis:"计费方式", price:"客户单价$", extra:"额外费用$", extraNote:"额外费用备注",
  rate:"汇率", whBasis:"仓库计费方式", whPrice:"仓库单价$", whExtra:"仓库额外$", kind:"类型", amount:"金额", cur:"币种", method:"方式", statementNote:"对账单备注"};
function fieldVal(k, v) { if (k === "clientId") return clientName(v); if (k === "whId") return whName(v); if (k === "basis" || k === "whBasis") return BASIS[v] || v; if (k === "kind") return v === "wh" ? "付仓库" : "客户付款"; return v === "" || v === undefined || v === null ? "（空）" : String(v); }
function docOf(x) { if (!x) return {}; return x.doc || x.value || {}; }
function describe(l) {
  const d = Object.assign({}, docOf(l.old_doc), docOf(l.new_doc));
  if (l.tbl === "cargo_shipments") { const k = calcShip(d); return `单号 ${d.track || "—"} · ${clientName(d.clientId)} · ${fKg(num(d.kg))} · ${fU(k.usd)} × ${fN(k.rate)} = ${fT(k.kzt)}`; }
  if (l.tbl === "cargo_payments") return d.kind === "wh" ? `付给 ${whName(d.whId)} ${curSign(d.cur||"USD")}${grp(num(d.amount),2)}` : `${clientName(d.clientId)} 付款 ${curSign(d.cur||"KZT")}${grp(num(d.amount), (d.cur||"KZT") === "KZT" ? 0 : 2)} → ${fT(calcPay(d).kzt)}`;
  if (l.tbl === "cargo_clients" || l.tbl === "cargo_warehouses") return d.name || "";
  if (l.tbl === "cargo_settings") return "默认汇率等设置";
  return "";
}
function diffHTML(l) {
  if (l.action !== "update") return "";
  const a = docOf(l.old_doc), b = docOf(l.new_doc);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  if (!keys.length) return "";
  return `<div class="diff">${keys.map(k => `<div>${esc(FIELD[k] || k)}：<s>${esc(fieldVal(k, a[k]))}</s> → <b>${esc(fieldVal(k, b[k]))}</b></div>`).join("")}</div>`;
}
function logItem(l) {
  const [ic, an] = ACTION[l.action] || ["•", l.action];
  return `<div class="li"><div class="ic ${l.action}">${ic}</div><div><div class="tt">${an}${TBL_NAME[l.tbl] || l.tbl}</div><div class="ds">${esc(describe(l))}</div>${diffHTML(l)}</div>
    <div class="tm">${fDT(l.at)}<div style="font-weight:600;margin-top:2px">${esc((l.actor||"").split("@")[0])}</div></div></div>`;
}
function vLog() {
  const tab = S.f.logTab;
  const head = `<div class="h"><h2>${tab === "trash" ? "回收站" : "操作记录"}</h2><span class="sub">${tab === "trash" ? "删除的记录都在这里，随时可以恢复" : "每一次新增、修改、删除都由数据库自动记录，不能更改"}</span><div class="grow"></div>
    <div class="seg" id="lt"><button data-k="log" class="${tab==="log"?"on":""}">操作记录</button><button data-k="trash" class="${tab==="trash"?"on":""}">回收站</button></div></div>`;
  if (tab === "trash") {
    const del = [...S.ships.filter(x => x.deleted).map(x => ["ships", x]), ...S.pays.filter(x => x.deleted).map(x => ["pays", x]), ...S.clients.filter(x => x.deleted).map(x => ["clients", x]), ...S.whs.filter(x => x.deleted).map(x => ["whs", x])]
      .sort((a,b) => (b[1].updated_at||"").localeCompare(a[1].updated_at||""));
    const tn = {ships:"cargo_shipments", pays:"cargo_payments", clients:"cargo_clients", whs:"cargo_warehouses"};
    return head + (del.length ? `<div class="log">${del.map(([k, x]) => `<div class="li"><div class="ic delete">🗑</div><div><div class="tt">${TBL_NAME[tn[k]]}</div><div class="ds">${esc(describe({tbl: tn[k], new_doc: {doc: x}}))}</div></div>
      <div class="tm">删除于 ${fDT(x.updated_at)}<div style="margin-top:6px"><button class="btn s bl" data-restore="${k}:${x.id}">↺ 恢复</button></div></div></div>`).join("")}</div>` : `<div class="card empty"><div class="big">🗑</div>回收站是空的</div>`);
  }
  return head + `<div class="log" id="logs">${S.log.length ? S.log.map(logItem).join("") : `<div class="card empty">正在读取…</div>`}</div>
    ${S.logMore && S.log.length ? `<div style="text-align:center;margin-top:16px"><button class="btn" id="lmore">加载更多</button></div>` : ""}`;
}
function aLog() {
  $$("#lt button").forEach(b => b.onclick = () => { S.f.logTab = b.dataset.k; render(); });
  $$("[data-restore]").forEach(b => b.onclick = async () => { const [k, id] = b.dataset.restore.split(":"); b.disabled = true; try { await setDeleted(k, id, false); toast("已恢复"); render(); } catch (e) { b.disabled = false; } });
  if (S.f.logTab === "log" && !S.log.length) loadLog(true).then(() => { if (S.route === "log") render(); if (!S.log.length && $("#logs")) $("#logs").innerHTML = `<div class="card empty">还没有操作记录</div>`; }).catch(e => { if ($("#logs")) $("#logs").innerHTML = `<div class="card empty">读取失败：${esc(e.message||e)}</div>`; });
  const mb = $("#lmore"); if (mb) mb.onclick = async () => { mb.disabled = true; await loadLog(false); render(); };
}

/* ---------- 今日汇率 ---------- */
function rateForm() {
  const cur = todayRate();
  openModal(`<form id="rf">${mh("💱 今日汇率")}
    <div class="fg"><div class="c12"><label class="f">1 美元 = 多少坚戈 ₸</label><input class="in" name="rate" inputmode="decimal" value="${esc(cur)}" required style="font-size:26px;font-weight:800"></div>
    <div class="tip">保存后，新记的货件和美元付款会自动填这个汇率（每单还可以单独改）。已经记好的货件不会变。</div></div>
    <div class="mf"><button type="button" class="btn" data-close>取消</button><button class="btn p" id="msave">保存</button></div></form>`);
  const f = $("#rf"); f.rate.focus(); f.rate.select();
  f.onsubmit = async e => { e.preventDefault(); const r = num(f.rate.value); if (!(r > 0)) { toast("请填写汇率", true); return; }
    try { await saveSettings(Object.assign({}, S.settings, {rate: r, rateDate: today()})); closeModal(); toast("今日汇率已更新：1$ = " + fN(r) + " ₸"); render(); } catch (er) {} };
}

/* ---------- 催款消息 ---------- */
function remindForm(id, lang) {
  lang = lang || "ru";
  const c = S.clients.find(x => x.id === id), st = clientStats(id), rate = refRate();
  const days = st.oldest ? daysSince(st.oldest) : 0;
  const tx = lang === "ru"
    ? `Здравствуйте, ${c.name}!\nЭто Есхат Cargo. Напоминаем, что за доставку груза у вас остаток к оплате: ${fT(st.debt)}${rate ? " (≈ " + fU(st.debt / rate) + ")" : ""}.\n${st.lastPay ? "Последняя оплата: " + st.lastPay + ".\n" : ""}Пожалуйста, оплатите при возможности. Спасибо! 🙏`
    : `${c.name} 您好！\n这里是 Есхат Cargo。提醒您，目前运费还有 ${fT(st.debt)}${rate ? "（约 " + fU(st.debt / rate) + "）" : ""} 未结清。\n${st.lastPay ? "上次付款：" + st.lastPay + "。\n" : ""}方便时请安排付款，谢谢！🙏`;
  const phone = String(c.phone || "").replace(/\D/g, "");
  openModal(`${mh("💬 给 " + esc(c.name) + " 发催款消息")}
    <div class="row" style="margin-bottom:12px"><div class="seg" id="rl"><button data-l="ru" class="${lang==="ru"?"on":""}">Русский</button><button data-l="zh" class="${lang==="zh"?"on":""}">中文</button></div>
      <span class="chip o">欠 ${fT(st.debt)}</span>${days ? `<span class="chip ${days > 30 ? "r" : ""}">已欠 ${days} 天</span>` : ""}</div>
    <textarea class="in" id="rtx" style="min-height:170px">${esc(tx)}</textarea>
    <p style="color:var(--mute);font-weight:700;font-size:14px;margin:8px 0 0">文字可以先改再发。${phone ? "" : "这位客户没有填电话，WhatsApp 按钮需要在「编辑客户」里填电话。"}</p>
    <div class="mf"><button class="btn" id="rcopy">📋 复制文字</button>
      <a class="btn n" id="rtg" target="_blank" rel="noopener">✈️ Telegram</a>
      ${phone ? `<a class="btn p" id="rwa" target="_blank" rel="noopener">🟢 WhatsApp</a>` : ""}</div>`);
  const txt = () => $("#rtx").value;
  const upd = () => { $("#rtg").href = "https://t.me/share/url?url=" + encodeURIComponent(" ") + "&text=" + encodeURIComponent(txt()); const w = $("#rwa"); if (w) w.href = "https://wa.me/" + phone + "?text=" + encodeURIComponent(txt()); };
  $("#rtx").oninput = upd; upd();
  $$("#rl button").forEach(b => b.onclick = () => remindForm(id, b.dataset.l));
  $("#rcopy").onclick = () => copyText(txt());
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast("已复制，可以粘贴发给客户"); }
  catch (e) { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("已复制"); }
}

/* ---------- 报价计算器（不保存，只算） ---------- */
function quoteCalc() {
  const st = S.settings;
  openModal(`<form id="qf">${mh("🧮 报价计算器")}
    <div class="fg">
      <div class="tip">客户问价时用：填重量和单价，马上算出要收多少坚戈、你赚多少。<b>不会保存</b>，也不会改欠款。</div>
      <div class="c4"><label class="f">重量 / 数量</label><input class="in" name="q" inputmode="decimal" placeholder="例如 50"></div>
      <div class="c4"><label class="f">计费方式</label><select class="in" name="basis">${Object.entries(BASIS).map(([k,n]) => `<option value="${k}" ${(st.basis||"kg")===k?"selected":""}>${n}</option>`).join("")}</select></div>
      <div class="c4"><label class="f">汇率 1 $ = ? ₸</label><input class="in" name="rate" inputmode="decimal" value="${esc(todayRate())}"></div>
      <div class="c4"><label class="f">给客户的单价 $</label><input class="in" name="price" inputmode="decimal" value="${esc(st.price||"")}"></div>
      <div class="c4"><label class="f">仓库单价 $</label><input class="in" name="wh" inputmode="decimal" value="${esc(st.whPrice||"")}"></div>
      <div class="c4"><label class="f">额外费用 $</label><input class="in" name="extra" inputmode="decimal"></div>
      <div class="calc" id="qcalc"></div>
    </div>
    <div class="mf"><button type="button" class="btn" id="qcopy">📋 复制俄语报价</button><div class="grow"></div><button type="button" class="btn" data-close>关闭</button><button type="button" class="btn p" id="qship">按这个价格记一单货 →</button></div></form>`);
  const f = $("#qf");
  const read = () => ({q: num(f.q.value), basis: f.basis.value, rate: num(f.rate.value), price: num(f.price.value), wh: num(f.wh.value), extra: num(f.extra.value)});
  const calc = x => { const usd = r2(x.q * x.price + x.extra), kzt = Math.round(usd * x.rate), wu = r2(x.q * x.wh); return {usd, kzt, wu, p: r2(usd - wu)}; };
  const upd = () => { const x = read(), k = calc(x);
    $("#qcalc").innerHTML = `<div class="o"><div class="k">客户付 $</div><div class="v num">${fU(k.usd)}</div></div><div class="o"><div class="k">客户付 ₸</div><div class="v num">${fT(k.kzt)}</div></div><div class="r"><div class="k">付仓库 $</div><div class="v num">${fU(k.wu)}</div></div><div class="${k.p < 0 ? "r" : "b"}"><div class="k">我赚 $</div><div class="v num">${fU(k.p)}</div><div class="f">${x.q ? "每" + BUNIT[x.basis] + " " + fU(k.p / x.q) : ""}</div></div>`; };
  $$("input,select", f).forEach(el => el.addEventListener("input", upd)); upd(); f.q.focus();
  $("#qcopy").onclick = () => { const x = read(), k = calc(x), u = {kg:"кг", cbm:"м³", pcs:"шт"}[x.basis];
    copyText(`Есхат Cargo — расчёт доставки\n${fN(x.q)} ${u} × ${fU(x.price)}${x.extra ? " + " + fU(x.extra) : ""} = ${fU(k.usd)}\nКурс: 1$ = ${fN(x.rate)} ₸\nК оплате: ${fT(k.kzt)}`); };
  $("#qship").onclick = () => { const x = read(); closeModal(); shipForm(null, {basis: x.basis, rate: x.rate || todayRate(), price: x.price || "", whPrice: x.wh || "", extra: x.extra || "", [x.basis === "cbm" ? "cbm" : x.basis === "pcs" ? "pcs" : "kg"]: x.q || ""}); };
}

/* ---------- 更多 ---------- */
function vMore() {
  return `<div class="h"><h2>更多</h2></div><div class="tiles">
    <a class="tile" href="#/help"><span class="i">📖</span><b>使用说明</b><span>一步一步教你怎么用</span></a>
    <a class="tile" href="#/log"><span class="i">🕘</span><b>操作记录</b><span>每次新增、修改、删除都在这里</span></a>
    <a class="tile" href="#/log" id="totrash"><span class="i">🗑</span><b>回收站</b><span>删错了可以恢复</span></a>
    <a class="tile" href="#/settings"><span class="i">⚙️</span><b>设置</b><span>默认单价、汇率、对账单文字</span></a>
    <button class="tile" id="mbk"><span class="i">💾</span><b>下载备份</b><span>把全部数据存到 iPad</span></button>
    <button class="tile" id="mlo"><span class="i">🚪</span><b>退出登录</b><span>换设备或别人用之前</span></button>
  </div>`;
}
function aMore() {
  $("#totrash").onclick = e => { e.preventDefault(); S.f.logTab = "trash"; go("log"); };
  $("#mbk").onclick = downloadBackup;
  $("#mlo").onclick = logout;
}
function downloadBackup() { fileDownload("Eskhat-Cargo-备份-" + today() + ".json", JSON.stringify({app:"Eskhat Cargo", at:new Date().toISOString(), clients:S.clients, warehouses:S.whs, shipments:S.ships, payments:S.pays, settings:S.settings}, null, 1), "application/json"); toast("备份文件已下载"); }

/* ---------- 使用说明 ---------- */
function vHelp() {
  return `<div class="h"><h2>📖 使用说明</h2><span class="sub">按顺序看一遍就会用</span></div>
  <div class="help">
    <div class="card"><h3><span class="no">1</span>先添加仓库（只做一次）</h3><ol>
      <li>点上面的 <b>🏭 仓库</b> → <b>＋ 新仓库</b>。</li>
      <li>填仓库名字（例如「义乌仓」），可以写联系人、地址、备注 → <b>保存</b>。</li>
      <li>以后记货时就能选这个仓库，系统自动算出你还欠这个仓库多少钱。</li></ol></div>
    <div class="card"><h3><span class="no">2</span>记一单货（最常用）</h3><ol>
      <li>首页点橙色的 <b>📦 记一单货</b>（或左边菜单下面的「＋ 记一单货」）（或在客户页面点 <b>📦 记一单货</b>，客户会自动选好）。</li>
      <li><b>客户</b>：输入名字，从列表里选；新客户直接输入名字，点「＋ 新建客户」。</li>
      <li>填 <b>物流单号</b>、<b>重量 kg</b>（也可以填件数、体积）。</li>
      <li>填 <b>客户单价 $</b> 和 <b>本单汇率</b>（1 美元 = 多少坚戈，每单可以不一样）。</li>
      <li>选 <b>仓库</b>，填 <b>仓库单价 $</b>。</li>
      <li>最下面深蓝色区域会<b>自动算出</b>：客户要付多少美元 / 坚戈、付仓库多少、你赚多少。点 <b>保存</b>。</li>
      <li>保存后客户的欠款<b>自动增加</b>。老客户下次记货，单价和仓库会自动带上次的。</li></ol></div>
    <div class="card"><h3><span class="no">3</span>客户付钱了</h3><ol>
      <li>首页点蓝色的 <b>💵 客户付钱</b>，选客户。</li>
      <li>选币种：坚戈直接填金额；付美元或人民币，再填当天汇率，系统自动换算成坚戈。</li>
      <li>要全部结清就点 <b>「= 全部结清」</b>，金额自动填好。</li>
      <li>选付款方式（现金 / Kaspi / 转账…），写备注 → <b>保存</b>，欠款<b>自动减少</b>。</li></ol></div>
    <div class="card"><h3><span class="no">4</span>付钱给仓库</h3><ol>
      <li>首页点深蓝色的 <b>🏭 付钱给仓库</b>，选仓库，填金额（美元、人民币或坚戈都可以）。</li>
      <li>在 <b>🏭 仓库</b> 页面能看到每个仓库还欠多少。</li></ol></div>
    <div class="card"><h3><span class="no">5</span>看谁欠钱、发对账单</h3><ol>
      <li><b>🏠 首页</b> 深蓝色大框里：所有欠钱的客户，欠得多的排前面，超过 30 天的标红。</li>
      <li>点一个客户进入他的页面：每一单货、每一笔付款、每一步的余额都列出来。</li>
      <li>点 <b>🧾 对账单</b>：可以选俄语或中文，<b>打印 / 存 PDF</b>，或者<b>复制文字</b>发 WhatsApp / Telegram。</li></ol></div>
    <div class="card"><h3><span class="no">6</span>利润和月报</h3><ol>
      <li>点 <b>📊 报表</b>：<b>月报</b>看每个月的利润、货量、收款、月底总欠款，可以打印或导出 Excel。</li>
      <li><b>全年利润</b>：每月利润柱状图，按客户、按仓库排名。</li>
      <li>利润 = 客户应付美元 − 付仓库美元，每单自动算。</li></ol></div>
    <div class="card"><h3><span class="no">7</span>新功能</h3><ol>
      <li><b>💱 今日汇率</b>：每天点一次最上面的「今日汇率」改成当天的汇率，新记的货就自动用这个汇率。</li>
      <li><b>💬 催款</b>：首页欠款客户右边的 💬，或客户页面的「催款消息」，自动写好俄语 / 中文消息，可以直接发 WhatsApp、Telegram 或复制。</li>
      <li><b>🧮 报价计算器</b>：客户问价时，填重量和单价马上算出多少坚戈、你赚多少；满意的话一键变成一单货。</li>
      <li>左边菜单上的<b>红色数字</b> = 还有几位客户欠钱；黄色数字 = 还欠几个仓库的钱。</li></ol></div>
    <div class="card"><h3><span class="no">?</span>常见问题</h3>
      <div class="q">写错了怎么改？</div><div class="a">在任何列表里点那一行，就会打开修改窗口，改完点保存。修改前后的内容会自动记在「操作记录」里。</div>
      <div class="q">删错了怎么办？</div><div class="a">☰ 更多 → 🗑 回收站 → 点「恢复」。数据库不允许真正删除，所以不会丢。</div>
      <div class="q">客户多付了钱？</div><div class="a">系统会显示「预付余额」，下一单货会自动先扣掉。</div>
      <div class="q">建档前客户就欠我钱？</div><div class="a">编辑客户 → 填「期初欠款」，会算进他的欠款里。</div>
      <div class="q">怎么像 App 一样打开？</div><div class="a">Safari 点分享按钮 → 「添加到主屏幕」。</div>
      <div class="q">数据安全吗？</div><div class="a">数据存在云端数据库，换设备登录也在；每一次操作都有记录；建议每月在 ☰ 更多 → 💾 下载备份 存一份。</div>
    </div>
  </div>`;
}

/* ---------- 设置 ---------- */
function vSettings() {
  const s = S.settings;
  const lb = (() => { try { return JSON.parse(localStorage.getItem("eskhat_cargo_backup") || "null"); } catch (e) { return null; } })();
  return `<div class="h"><h2>设置</h2></div>
  <div class="grid g2">
    <form class="card" id="setf"><h3>默认值（新货件会自动填好，每单仍可以改）</h3>
      <div class="fg">
        <div><label class="f">今日汇率 1 $ = ? ₸ <small>（新货件自动填这个，也可以点左上角的汇率修改）</small></label><input class="in" name="rate" inputmode="decimal" value="${esc(s.rate||"")}" placeholder="${lastRate() || "例如 520"}"></div>
        <div><label class="f">默认计费方式</label><select class="in" name="basis">${Object.entries(BASIS).map(([k,n]) => `<option value="${k}" ${(s.basis||"kg")===k?"selected":""}>${n}</option>`).join("")}</select></div>
        <div><label class="f">默认客户单价 $</label><input class="in" name="price" inputmode="decimal" value="${esc(s.price||"")}"></div>
        <div><label class="f">默认仓库单价 $</label><input class="in" name="whPrice" inputmode="decimal" value="${esc(s.whPrice||"")}"></div>
        <div class="c12"><label class="f">对账单底部文字 <small>（例如付款方式、电话，会显示在客户对账单上）</small></label><textarea class="in" name="statementNote">${esc(s.statementNote||"")}</textarea></div>
      </div>
      <div class="row" style="margin-top:14px"><button class="btn p">保存设置</button></div></form>
    <div class="card"><h3>数据安全</h3>
      <p style="color:var(--ink2);line-height:1.7;margin-top:0">✔ 所有数据保存在云端数据库（Supabase），换设备登录也在。<br>✔ 每次新增 / 修改 / 删除都会自动写进「操作记录」，谁、什么时候、改了什么都能查到。<br>✔ 删除只是放进回收站，随时能恢复；数据库不允许真正删除。<br>✔ 这台设备上也自动保存了一份副本${lb ? `（${fDT(lb.at)}）` : ""}。</p>
      <div class="row"><button class="btn n" id="bk">⇩ 下载全部数据备份</button><button class="btn" id="bkc">⇩ 客户欠款表 Excel</button></div>
      <p style="color:var(--mute);font-size:13px">建议每月下载一次备份文件，保存在 iPad「文件」或网盘里。</p></div>
  </div>`;
}
function aSettings() {
  $("#setf").onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const v = Object.assign({}, S.settings, {rate: num(f.rate.value) || "", basis: f.basis.value, price: num(f.price.value) || "", whPrice: num(f.whPrice.value) || "", statementNote: f.statementNote.value.trim()});
    try { await saveSettings(v); toast("设置已保存"); render(); } catch (er) {}
  };
  $("#bk").onclick = downloadBackup;
  $("#bkc").onclick = () => csvDownload("Eskhat-Cargo-客户欠款-" + today() + ".csv", [["客户","电话","城市","货件单数","总重量kg","累计应付₸","已付₸","现在欠款₸","最早未结清日期","上次付款","备注"],
    ...live(S.clients).map(c => { const st = clientStats(c.id); return [c.name, c.phone, c.city, st.ships.length, r2(st.kg), Math.round(st.charged), Math.round(st.paid), Math.round(st.debt), st.oldest || "", st.lastPay || "", c.note]; })]);
}

/* ---------- 弹窗 ---------- */
function openModal(html, wide) {
  $("#modal").innerHTML = `<div class="mask"><div class="modal ${wide ? "w" : ""}">${html}</div></div>`;
  const mask = $("#modal .mask");
  mask.onclick = e => { if (e.target === mask && confirm("关闭这个窗口？没保存的内容会丢失。")) closeModal(); };
  $$("#modal [data-close]").forEach(b => b.onclick = closeModal);
  document.body.style.overflow = "hidden";
}
function closeModal() { const m = $("#modal"); if (m) m.innerHTML = ""; document.body.style.overflow = ""; document.body.classList.remove("printing-modal"); }
function mh(title) { return `<div class="mh"><h3>${title}</h3><button class="mx" data-close type="button">✕</button></div>`; }

// 下拉选择：客户 / 仓库，可直接新建
function pickerHTML(kind, id) {
  const list = kind === "client" ? S.clients : S.whs, cur = list.find(x => x.id === id);
  return `<div class="pick" data-pick="${kind}"><input class="in" autocomplete="off" placeholder="${kind === "client" ? "搜索或输入新客户名字" : "选择或输入新仓库"}" value="${esc(cur ? cur.name : "")}"><input type="hidden" value="${esc(id || "")}"><div class="list" hidden></div></div>`;
}
function mountPicker(el, onPick) {
  const kind = el.dataset.pick, inp = el.querySelector(".in"), hid = el.querySelector("input[type=hidden]"), box = el.querySelector(".list");
  const show = () => {
    const qq = inp.value.trim().toLowerCase(), arr = live(kind === "client" ? S.clients : S.whs).filter(x => !qq || (x.name + " " + (x.phone||"")).toLowerCase().includes(qq)).sort((a,b) => a.name.localeCompare(b.name, "zh")).slice(0, 30);
    const exact = arr.some(x => x.name.toLowerCase() === qq);
    box.innerHTML = arr.map(x => `<button type="button" data-id="${x.id}">${kind === "client" ? "👤" : "🏭"} ${esc(x.name)} <span style="color:var(--mute);font-weight:600;margin-left:auto">${kind === "client" ? (() => { const d = clientStats(x.id).debt; return d > 0.5 ? "欠 " + fT(d) : ""; })() : ""}</span></button>`).join("")
      + (qq && !exact ? `<button type="button" class="add" data-new="1">＋ 新建${kind === "client" ? "客户" : "仓库"}「${esc(inp.value.trim())}」</button>` : "")
      + (!arr.length && !qq ? `<div class="empty" style="padding:12px">输入名字即可新建</div>` : "");
    box.hidden = false;
    $$("button", box).forEach(b => b.onmousedown = async e => {
      e.preventDefault();
      if (b.dataset.new) {
        const name = inp.value.trim(); b.disabled = true;
        try { const o = await saveRow(kind === "client" ? "clients" : "whs", {name}); hid.value = o.id; inp.value = o.name; toast("已新建" + (kind === "client" ? "客户 " : "仓库 ") + name); }
        catch (er) { return; }
      } else { const o = (kind === "client" ? S.clients : S.whs).find(x => x.id === b.dataset.id); hid.value = o.id; inp.value = o.name; }
      box.hidden = true; onPick && onPick(hid.value);
    });
  };
  inp.onfocus = show; inp.oninput = () => { hid.value = ""; show(); };
  inp.onblur = () => setTimeout(() => { box.hidden = true; const o = (kind === "client" ? S.clients : S.whs).find(x => x.id === hid.value); if (o) inp.value = o.name; }, 150);
  return () => hid.value;
}

async function historyBlock(id) {
  const box = $("#hist"); if (!box) return;
  box.innerHTML = `<div class="sub" style="color:var(--mute)">读取中…</div>`;
  try { const rows = await rowHistory(id); box.innerHTML = rows.length ? `<div class="log">${rows.map(logItem).join("")}</div>` : `<div class="sub">没有记录</div>`; }
  catch (e) { box.innerHTML = `<div class="sub">读取失败：${esc(e.message||e)}</div>`; }
}
function footer(o, kind) {
  return `<div class="mf">${o && o.id ? `<button type="button" class="btn d" id="mdel">🗑 删除</button><button type="button" class="btn g" id="mhist">🕘 修改历史</button>` : ""}<div class="grow"></div>
    <button type="button" class="btn" data-close>取消</button><button class="btn p" id="msave">保存</button></div><div id="hist" style="margin-top:12px"></div>`;
}
function bindFooter(o, kind, label) {
  const del = $("#mdel"); if (del) del.onclick = async () => { if (!confirm("确定删除这条" + label + "？\n删除后可以在「操作记录 → 回收站」恢复。")) return; try { await setDeleted(kind, o.id, true); closeModal(); toast("已删除（可在回收站恢复）"); render(); } catch (e) {} };
  const h = $("#mhist"); if (h) h.onclick = () => historyBlock(o.id);
}

/* --- 货件表单 --- */
function shipForm(id, preset) {
  const o = id ? S.ships.find(x => x.id === id) : null, st = S.settings;
  let d = o ? Object.assign({}, o) : Object.assign({date: today(), basis: st.basis || "kg", rate: todayRate(), price: st.price || "", whPrice: st.whPrice || ""}, preset || {});
  if (!o && d.clientId) Object.assign(d, prefillFromClient(d.clientId));
  if (!o && !d.whId && live(S.whs).length === 1) d.whId = live(S.whs)[0].id;
  const v = k => esc(d[k] ?? "");
  openModal(`<form id="sf">${mh(o ? "修改货件" : "新货件")}
    <div class="fg">
      <div class="tip">填好下面的内容，最下面会<b>自动算出</b>客户要付多少、付仓库多少、你赚多少。汇率每单都可以不一样。</div><div class="sec c12"><span class="no">1</span>客户和货物</div>
      <div><label class="f">客户 *</label>${pickerHTML("client", d.clientId)}</div>
      <div class="c3"><label class="f">日期</label><input class="in" type="date" name="date" value="${v("date")}" required></div>
      <div class="c3"><label class="f">物流单号</label><input class="in" name="track" value="${v("track")}" placeholder="可填多个，用逗号隔开"></div>
      <div><label class="f">品名 / 货物</label><input class="in" name="goods" value="${v("goods")}" placeholder="例如 衣服、配件"></div>
      <div class="c3"><label class="f">件数</label><input class="in" name="pcs" inputmode="decimal" value="${v("pcs")}"></div>
      <div class="c3"><label class="f">重量 kg</label><input class="in" name="kg" inputmode="decimal" value="${v("kg")}"></div>
      <div class="c3"><label class="f">体积 m³ <small>可不填</small></label><input class="in" name="cbm" inputmode="decimal" value="${v("cbm")}"></div>
      <div class="c3"><label class="f">计费方式</label><select class="in" name="basis">${Object.entries(BASIS).map(([k,n]) => `<option value="${k}" ${d.basis===k?"selected":""}>${n}</option>`).join("")}</select></div>

      <div class="sec c12"><span class="no">2</span>客户的价格</div>
      <div class="c3"><label class="f">单价 $ / <span id="u1">${BUNIT[d.basis||"kg"]}</span></label><input class="in" name="price" inputmode="decimal" value="${v("price")}"></div>
      <div class="c3"><label class="f">额外费用 $ <small>包装/保险等</small></label><input class="in" name="extra" inputmode="decimal" value="${v("extra")}"></div>
      <div class="c3"><label class="f">额外费用备注</label><input class="in" name="extraNote" value="${v("extraNote")}"></div>
      <div class="c3"><label class="f">本单汇率 1 $ = ? ₸</label><input class="in" name="rate" inputmode="decimal" value="${v("rate")}" required></div>

      <div class="sec c12"><span class="no n">3</span>仓库的价格</div>
      <div><label class="f">仓库</label>${pickerHTML("wh", d.whId)}</div>
      <div class="c3"><label class="f">仓库计费方式</label><select class="in" name="whBasis">${Object.entries(BASIS).map(([k,n]) => `<option value="${k}" ${(d.whBasis||d.basis)===k?"selected":""}>${n}</option>`).join("")}</select></div>
      <div class="c3"><label class="f">仓库单价 $ / <span id="u2">${BUNIT[d.whBasis||d.basis||"kg"]}</span></label><input class="in" name="whPrice" inputmode="decimal" value="${v("whPrice")}"></div>
      <div class="c3"><label class="f">仓库额外费用 $</label><input class="in" name="whExtra" inputmode="decimal" value="${v("whExtra")}"></div>
      <div class="c8" style="grid-column:span 9"><label class="f">备注</label><input class="in" name="note" value="${v("note")}" placeholder="任何需要记住的事"></div>

      <div class="calc" id="calc"></div>
    </div>${footer(o)}</form>`, true);
  const f = $("#sf");
  const getC = mountPicker($('[data-pick="client"]', f), cid => { if (!o) { const p = prefillFromClient(cid); for (const k in p) if (f[k] && !f[k].dataset.touched) f[k].value = p[k]; if (p.whId) setWh(p.whId); upd(); } });
  const getW = mountPicker($('[data-pick="wh"]', f), upd);
  function setWh(id) { const el = $('[data-pick="wh"]', f); $("input[type=hidden]", el).value = id; $(".in", el).value = whName(id); }
  $$("input,select", f).forEach(el => el.addEventListener("input", () => { el.dataset.touched = 1; upd(); }));
  function read() { const x = {}; ["date","track","goods","pcs","kg","cbm","basis","price","extra","extraNote","rate","whBasis","whPrice","whExtra","note"].forEach(k => x[k] = f[k].value.trim()); ["pcs","kg","cbm","price","extra","rate","whPrice","whExtra"].forEach(k => x[k] = x[k] === "" ? "" : num(x[k])); x.clientId = getC(); x.whId = getW(); return x; }
  function upd() {
    const x = read(), k = calcShip(x);
    $("#u1").textContent = BUNIT[x.basis]; $("#u2").textContent = BUNIT[x.whBasis];
    const cs = x.clientId ? clientStats(x.clientId) : null, prev = o && !o.deleted && o.clientId === x.clientId ? calcShip(o).kzt : 0;
    $("#calc").innerHTML = `<div class="o"><div class="k">客户应付 $</div><div class="v num">${fU(k.usd)}</div><div class="f">${fN(k.q)} ${BUNIT[k.basis]} × ${fU(num(x.price))}${num(x.extra) ? " + " + fU(num(x.extra)) : ""}</div></div>
      <div class="o"><div class="k">客户应付 ₸</div><div class="v num">${fT(k.kzt)}</div><div class="f">× ${fN(k.rate)}</div></div>
      <div class="r"><div class="k">付给仓库 $</div><div class="v num">${fU(k.whUsd)}</div><div class="f">${fN(k.wq)} ${BUNIT[k.whBasis]} × ${fU(num(x.whPrice))}</div></div>
      <div class="${k.profit < 0 ? "r" : "b"}"><div class="k">我的利润 $</div><div class="v num">${fU(k.profit)}</div><div class="f">${cs ? "保存后客户欠款 " + fT(cs.debt - prev + k.kzt) : "请选择客户"}</div></div>`;
  }
  upd();
  bindFooter(o, "ships", "货件");
  f.onsubmit = async e => {
    e.preventDefault(); const x = read();
    if (!x.clientId) { toast("请选择客户（或输入名字后点「新建客户」）", true); $('[data-pick="client"] .in', f).focus(); return; }
    if (!(num(x.rate) > 0)) { toast("请填写本单汇率", true); f.rate.focus(); return; }
    if (!num(x.kg) && !num(x.pcs) && !num(x.cbm) && !num(x.extra)) { if (!confirm("重量、件数、体积都没填，客户应付是 0。确定保存？")) return; }
    const b = $("#msave"); b.disabled = true; b.textContent = "保存中…";
    try { await saveRow("ships", Object.assign(o ? {id: o.id, deleted: o.deleted} : {}, x)); closeModal(); toast(o ? "货件已修改" : "货件已保存，客户欠款已自动增加"); render(); }
    catch (er) { b.disabled = false; b.textContent = "保存"; }
  };
}
function prefillFromClient(cid) {
  const last = live(S.ships).filter(s => s.clientId === cid).sort((a,b) => (b.date||"").localeCompare(a.date||"") || (b.created_at||"").localeCompare(a.created_at||""))[0];
  if (!last) return {};
  const p = {basis: last.basis || "kg", price: last.price ?? "", whBasis: last.whBasis || last.basis || "kg", whPrice: last.whPrice ?? ""};
  if (last.whId) p.whId = last.whId;
  return p;
}

/* --- 收款 / 付仓库 表单 --- */
const METHODS = ["现金","Kaspi","银行转账","微信/支付宝","其他"];
function payForm(id, preset) {
  const o = id ? S.pays.find(x => x.id === id) : null;
  const d = o ? Object.assign({}, o) : Object.assign({date: today()}, preset || {});
  const wh = d.kind === "wh";
  if (!d.cur) d.cur = wh ? "USD" : "KZT";
  if (!o && !d.rate && d.cur === "USD") d.rate = todayRate();
  const v = k => esc(d[k] ?? "");
  const curs = wh ? ["USD","CNY","KZT"] : ["KZT","USD","CNY"];
  openModal(`<form id="pf">${mh(o ? (wh ? "修改付仓库记录" : "修改客户付款") : (wh ? "付款给仓库" : "客户付款"))}
    <div class="fg">
      <div><label class="f">${wh ? "仓库" : "客户"} *</label>${pickerHTML(wh ? "wh" : "client", wh ? d.whId : d.clientId)}</div>
      <div><label class="f">日期</label><input class="in" type="date" name="date" value="${v("date")}" required></div>
      <div class="c12"><label class="f">币种</label><div class="seg" id="cur">${curs.map(c => `<button type="button" data-c="${c}" class="${d.cur===c?"on":""}">${PAYCUR[c]}</button>`).join("")}</div></div>
      <div><label class="f">金额 <span id="cs"></span></label><input class="in" name="amount" inputmode="decimal" value="${v("amount")}" required>
        ${wh ? "" : `<button type="button" class="btn s g" id="payall" style="margin-top:6px;color:var(--org)">= 全部结清</button>`}</div>
      <div id="rw"><label class="f" id="rl"></label><input class="in" name="rate" inputmode="decimal" value="${v("rate")}"></div>
      <div class="c12"><label class="f">付款方式</label><div class="seg" id="met">${METHODS.map(m => `<button type="button" class="${d.method===m?"on":""}">${m}</button>`).join("")}</div></div>
      <div class="c12"><label class="f">备注</label><input class="in" name="note" value="${v("note")}" placeholder="例如 谁转的、转账截图在哪"></div>
      <div class="calc" id="calc" style="grid-template-columns:repeat(3,1fr)"></div>
    </div>${footer(o)}</form>`);
  const f = $("#pf");
  let cur = d.cur, method = d.method || "";
  const getP = mountPicker($("[data-pick]", f), upd);
  $$("#cur button").forEach(b => b.onclick = () => { cur = b.dataset.c; $$("#cur button").forEach(x => x.classList.toggle("on", x === b)); if (!f.rate.value && cur === "USD" && !wh) f.rate.value = todayRate(); upd(); });
  $$("#met button").forEach(b => b.onclick = () => { const on = !b.classList.contains("on"); $$("#met button").forEach(x => x.classList.remove("on")); if (on) b.classList.add("on"); method = on ? b.textContent : ""; });
  $$("input", f).forEach(el => el.addEventListener("input", upd));
  const pa = $("#payall"); if (pa) pa.onclick = () => { const id2 = getP(); if (!id2) { toast("先选择客户", true); return; } const st = clientStats(id2), prev = o && !o.deleted && o.clientId === id2 ? calcPay(o).kzt : 0, owe = st.debt + prev; const r = num(f.rate.value); f.amount.value = cur === "KZT" ? Math.round(owe) : r > 0 ? r2(owe / r) : ""; upd(); };
  function read() { return {kind: wh ? "wh" : "client", date: f.date.value, cur, amount: num(f.amount.value), rate: cur === (wh ? "USD" : "KZT") ? "" : num(f.rate.value), method, note: f.note.value.trim(), [wh ? "whId" : "clientId"]: getP()}; }
  function upd() {
    const x = read();
    $("#cs").textContent = "（" + curSign(cur) + "）";
    $("#rw").style.visibility = cur === (wh ? "USD" : "KZT") ? "hidden" : "visible";
    $("#rl").textContent = wh ? `汇率 1 $ = ? ${curSign(cur)}` : `汇率 1 ${curSign(cur)} = ? ₸`;
    const k = calcPay(x);
    if (wh) {
      const st = x.whId ? whStats(x.whId) : null, prev = o && !o.deleted && o.whId === x.whId ? calcPay(o).usd : 0;
      $("#calc").innerHTML = `<div class="b"><div class="k">折算美元</div><div class="v num">${fU(k.usd)}</div></div><div class="r"><div class="k">付款前还欠仓库</div><div class="v num">${st ? fU(st.owe + prev) : "—"}</div></div><div><div class="k">付款后还欠</div><div class="v num">${st ? fU(st.owe + prev - k.usd) : "—"}</div></div>`;
    } else {
      const st = x.clientId ? clientStats(x.clientId) : null, prev = o && !o.deleted && o.clientId === x.clientId ? calcPay(o).kzt : 0;
      const after = st ? st.debt + prev - k.kzt : 0;
      $("#calc").innerHTML = `<div class="b"><div class="k">抵扣坚戈</div><div class="v num">${fT(k.kzt)}</div></div><div class="o"><div class="k">付款前欠款</div><div class="v num">${st ? fT(st.debt + prev) : "—"}</div></div><div class="${after < -0.5 ? "b" : ""}"><div class="k">${after < -0.5 ? "多付（预付余额）" : "付款后还欠"}</div><div class="v num">${st ? fT(Math.abs(after)) : "—"}</div></div>`;
    }
  }
  upd();
  bindFooter(o, "pays", wh ? "付款记录" : "收款记录");
  f.onsubmit = async e => {
    e.preventDefault(); const x = read();
    if (!(wh ? x.whId : x.clientId)) { toast(wh ? "请选择仓库" : "请选择客户", true); return; }
    if (!(x.amount > 0)) { toast("请填写金额", true); f.amount.focus(); return; }
    if (cur !== (wh ? "USD" : "KZT") && !(x.rate > 0)) { toast("请填写汇率", true); f.rate.focus(); return; }
    const b = $("#msave"); b.disabled = true; b.textContent = "保存中…";
    try { await saveRow("pays", Object.assign(o ? {id: o.id, deleted: o.deleted} : {}, x)); closeModal(); toast(wh ? "已记录付给仓库" : "收款已记录，欠款已自动减少"); render(); }
    catch (er) { b.disabled = false; b.textContent = "保存"; }
  };
}

/* --- 客户 / 仓库 表单 --- */
function clientForm(id) {
  const o = id ? S.clients.find(x => x.id === id) : null, d = o || {}, v = k => esc(d[k] ?? "");
  openModal(`<form id="cf">${mh(o ? "编辑客户" : "新客户")}
    <div class="fg">
      <div><label class="f">名字 *</label><input class="in" name="name" value="${v("name")}" required></div>
      <div><label class="f">电话 / WhatsApp</label><input class="in" name="phone" value="${v("phone")}" inputmode="tel"></div>
      <div><label class="f">城市</label><input class="in" name="city" value="${v("city")}" placeholder="例如 Алматы"></div>
      <div><label class="f">期初欠款 ₸ <small>建档前就欠的钱，没有就空着</small></label><input class="in" name="opening" inputmode="decimal" value="${v("opening")}"></div>
      <div><label class="f">期初欠款日期</label><input class="in" type="date" name="openingDate" value="${esc(d.openingDate || today())}"></div>
      <div><label class="f">期初欠款备注</label><input class="in" name="openingNote" value="${v("openingNote")}"></div>
      <div class="c12"><label class="f">备注</label><textarea class="in" name="note">${v("note")}</textarea></div>
    </div>${footer(o)}</form>`);
  bindFooter(o, "clients", "客户（他的货件和付款不会被删除）");
  $("#cf").onsubmit = async e => {
    e.preventDefault(); const f = e.target, name = f.name.value.trim();
    if (!o && live(S.clients).some(c => c.name.toLowerCase() === name.toLowerCase()) && !confirm("已经有一位叫「" + name + "」的客户，还要再建一个吗？")) return;
    const b = $("#msave"); b.disabled = true;
    try {
      const saved = await saveRow("clients", Object.assign({}, o ? {id:o.id, deleted:o.deleted} : {}, objToDoc(o || {}), {name, phone: f.phone.value.trim(), city: f.city.value.trim(), opening: f.opening.value.trim() === "" ? "" : num(f.opening.value), openingDate: f.openingDate.value, openingNote: f.openingNote.value.trim(), note: f.note.value.trim()}));
      closeModal(); toast("客户已保存"); if (!o) go("client/" + encodeURIComponent(saved.id)); else render();
    } catch (er) { b.disabled = false; }
  };
}
function whForm(id) {
  const o = id ? S.whs.find(x => x.id === id) : null, d = o || {}, v = k => esc(d[k] ?? "");
  openModal(`<form id="wf">${mh(o ? "编辑仓库" : "新仓库")}
    <div class="fg">
      <div><label class="f">仓库名字 *</label><input class="in" name="name" value="${v("name")}" required placeholder="例如 义乌仓 / 广州仓"></div>
      <div><label class="f">联系人 / 电话</label><input class="in" name="contact" value="${v("contact")}"></div>
      <div class="c12"><label class="f">地址</label><input class="in" name="address" value="${v("address")}"></div>
      <div><label class="f">期初欠仓库 $ <small>没有就空着</small></label><input class="in" name="opening" inputmode="decimal" value="${v("opening")}"></div>
      <div class="c12"><label class="f">备注</label><textarea class="in" name="note">${v("note")}</textarea></div>
    </div>${footer(o)}</form>`);
  bindFooter(o, "whs", "仓库");
  $("#wf").onsubmit = async e => {
    e.preventDefault(); const f = e.target; const b = $("#msave"); b.disabled = true;
    try { await saveRow("whs", Object.assign({}, o ? {id:o.id, deleted:o.deleted} : {}, objToDoc(o || {}), {name: f.name.value.trim(), contact: f.contact.value.trim(), address: f.address.value.trim(), opening: f.opening.value.trim() === "" ? "" : num(f.opening.value), note: f.note.value.trim()})); closeModal(); toast("仓库已保存"); render(); }
    catch (er) { b.disabled = false; }
  };
}

/* --- 客户对账单（中 / 俄） --- */
const SL = {
  zh: {title:"对账单", client:"客户", date:"日期", type:"类型", track:"物流单号", detail:"明细", charge:"应付", paid:"已付", bal:"余额", ship:"货件", pay:"付款", open:"期初欠款", total:"合计应付", totalPaid:"合计已付", debt:"目前欠款", credit:"预付余额", from:"起始日期", all:"全部", printed:"打印日期", copy:"复制文字（发 WhatsApp / Telegram）"},
  ru: {title:"Акт сверки", client:"Клиент", date:"Дата", type:"Тип", track:"Трек-номер", detail:"Детали", charge:"Начислено", paid:"Оплачено", bal:"Остаток", ship:"Груз", pay:"Оплата", open:"Начальный долг", total:"Итого начислено", totalPaid:"Итого оплачено", debt:"Текущий долг", credit:"Переплата", from:"С даты", all:"Все", printed:"Дата", copy:"Скопировать текст (WhatsApp / Telegram)"}};
function statement(id, lang, from) {
  lang = lang || "ru"; from = from || "";
  const L = SL[lang], {c, items} = clientLedger(id);
  const before = items.filter(i => from && i.date < from), shown = items.filter(i => !from || i.date >= from);
  const startBal = before.length ? before[before.length - 1].bal : 0;
  const ch = shown.filter(i => i.amt > 0).reduce((s,i) => s + i.amt, 0), pd = shown.filter(i => i.amt < 0).reduce((s,i) => s - i.amt, 0), end = startBal + ch - pd;
  const det = i => i.t === "s" ? `${fN(calcShip(i.d).q)} ${lang === "ru" ? {kg:"кг",cbm:"м³",pcs:"шт"}[calcShip(i.d).basis] : BUNIT[calcShip(i.d).basis]} × ${fU(num(i.d.price))}${num(i.d.extra) ? " + " + fU(num(i.d.extra)) : ""} = ${fU(calcShip(i.d).usd)} × ${fN(calcShip(i.d).rate)}` : i.t === "p" ? ((i.d.cur||"KZT") === "KZT" ? (i.d.method || "") : curSign(i.d.cur) + grp(num(i.d.amount),2) + " × " + fN(num(i.d.rate))) : (i.c.openingNote || "");
  openModal(`${mh("🧾 " + L.title)}
    <div class="row noprint" style="margin-bottom:14px"><div class="seg" id="sl"><button data-l="ru" class="${lang==="ru"?"on":""}">Русский</button><button data-l="zh" class="${lang==="zh"?"on":""}">中文</button></div>
      <label class="f" style="margin:0">${L.from}</label><input class="in" type="date" id="sfrom" value="${esc(from)}" style="width:auto"><button class="btn s g" id="sall">${L.all}</button></div>
    <div class="stmt" id="stmt">
      <div class="hd"><div>${logoHTML()}</div><div style="text-align:right"><div style="font:800 20px var(--disp)">${L.title}</div><div style="color:var(--mute);font-weight:700">${L.printed}: ${today()}</div></div></div>
      <div style="font-size:16px"><b>${L.client}:</b> ${esc(c.name)} ${c.phone ? " · " + esc(c.phone) : ""}</div>
      <div class="tot"><div><div class="k">${L.total}</div><div class="v num">${fT(ch)}</div></div><div><div class="k">${L.totalPaid}</div><div class="v num">${fT(pd)}</div></div><div><div class="k">${end < -0.5 ? L.credit : L.debt}</div><div class="v num" style="color:${end > 0.5 ? "var(--org)" : "var(--blue)"}">${fT(Math.abs(end))}</div></div></div>
      <div class="tw"><table class="t"><thead><tr><th>${L.date}</th><th>${L.type}</th><th>${L.track}</th><th>${L.detail}</th><th class="r">${L.charge}</th><th class="r">${L.paid}</th><th class="r">${L.bal}</th></tr></thead><tbody>
        ${from && before.length ? `<tr><td>${esc(from)}</td><td colspan="5">${L.bal}</td><td class="r num"><b>${fT(startBal)}</b></td></tr>` : ""}
        ${shown.map(i => `<tr><td>${esc(i.date)}</td><td>${i.t === "s" ? L.ship : i.t === "p" ? L.pay : L.open}</td><td>${i.t === "s" ? `<span class="trk">${esc(i.d.track||"—")}</span>` : ""}</td><td class="note">${esc(det(i))}</td>
          <td class="r num">${i.amt > 0 ? fT(i.amt) : ""}</td><td class="r num">${i.amt < 0 ? fT(-i.amt) : ""}</td><td class="r num"><b>${fT(i.bal)}</b></td></tr>`).join("")}
      </tbody></table></div>
      ${S.settings.statementNote ? `<p style="white-space:pre-wrap;color:var(--ink2);margin-top:14px">${esc(S.settings.statementNote)}</p>` : ""}
    </div>
    <div class="mf"><button class="btn" id="scopy">📋 ${L.copy}</button><div class="grow"></div><button class="btn" data-close>关闭</button><button class="btn n" id="sprint">🖨 打印 / 存 PDF</button></div>`, true);
  $$("#sl button").forEach(b => b.onclick = () => statement(id, b.dataset.l, $("#sfrom").value));
  $("#sfrom").onchange = e => statement(id, lang, e.target.value);
  $("#sall").onclick = () => statement(id, lang, "");
  $("#sprint").onclick = () => { document.body.classList.add("printing-modal"); window.print(); setTimeout(() => document.body.classList.remove("printing-modal"), 500); };
  $("#scopy").onclick = async () => {
    const lines = [`Есхат Cargo — ${L.title}`, `${L.client}: ${c.name}`, ""];
    if (from && before.length) lines.push(`${from} ${L.bal}: ${fT(startBal)}`);
    shown.forEach(i => lines.push(`${i.date} ${i.t === "s" ? L.ship + " " + (i.d.track||"") : i.t === "p" ? L.pay : L.open}: ${i.amt > 0 ? "+" : "−"}${fT(Math.abs(i.amt))}${i.t === "s" ? " (" + det(i) + ")" : ""}`));
    lines.push("", `${L.total}: ${fT(ch)}`, `${L.totalPaid}: ${fT(pd)}`, `${end < -0.5 ? L.credit : L.debt}: ${fT(Math.abs(end))}`);
    if (S.settings.statementNote) lines.push("", S.settings.statementNote);
    const text = lines.join("\n");
    try { await navigator.clipboard.writeText(text); toast("已复制，可以粘贴发给客户"); }
    catch (e) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("已复制"); }
  };
}

boot();
