// 오르노 캘린더 공유 API — Netlify Functions(v2) + Netlify Blobs
// 역할: admin(관리자, 모든 권한) / manager(점장, 자기 지점 실행 일정 보기·완료 체크·공지 읽기)
// 로그인은 접속 코드. 코드는 HMAC 해시로만 저장하고, 토큰은 HMAC 서명(30일). 코드를 바꾸면 그 코드의 기존 로그인은 만료.
import { getStore } from "@netlify/blobs";
import { createHmac, createHash, timingSafeEqual, randomBytes } from "node:crypto";

export const config = { path: "/api" };

const BR = { mapo: "마포본점", hapjeong: "합정점", mokdong: "목동점", sinyongsan: "신용산점", seoulstation: "서울역점", seongsu: "성수점", magok: "마곡점" };
const BIDS = Object.keys(BR);
const TYPES = ["reels", "review", "xhs", "influencer", "shoot", "promo", "etc"];
const TL = { reels: "릴스 촬영", review: "체험단 방문", xhs: "샤오홍슈 방문", influencer: "인플루언서 방문", shoot: "사진 촬영", promo: "프로모션", etc: "기타" };
const ORIGINS = new Set(["https://sjs9691-code.github.io"]);
const DAY = /^2027-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TOKEN_DAYS = 30, MAX_FAIL = 20, LOCK_MS = 15 * 60e3;

const db = () => getStore({ name: "horno27", consistency: "strong" });

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

function headers(req) {
  const o = req.headers.get("origin") || "";
  const h = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Origin" };
  if (ORIGINS.has(o)) Object.assign(h, { "access-control-allow-origin": o, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "86400" });
  return h;
}
const reply = (req, status, body) => new Response(body == null ? null : JSON.stringify(body), { status, headers: headers(req) });

const b64u = buf => Buffer.from(buf).toString("base64url");
const hmac = (secret, data) => createHmac("sha256", secret).update(data).digest();
const codeHash = (secret, code) => hmac(secret, "code:" + code).toString("hex");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, n);
const newId = p => p + Date.now().toString(36) + randomBytes(3).toString("hex");

function sign(cfg, who) {
  const role = who === "admin" ? "admin" : "manager";
  const p = b64u(JSON.stringify({ r: role, b: role === "manager" ? who : null, v: cfg.codes[who].v, exp: Date.now() + TOKEN_DAYS * 864e5 }));
  return p + "." + b64u(hmac(cfg.secret, p));
}
function verify(cfg, token) {
  if (typeof token !== "string") return null;
  const [p, s] = token.split(".");
  if (!p || !s || !same(b64u(hmac(cfg.secret, p)), s)) return null;
  let o;
  try { o = JSON.parse(Buffer.from(p, "base64url").toString("utf8")); } catch { return null; }
  if (!o || typeof o.exp !== "number" || o.exp < Date.now()) return null;
  const who = o.r === "admin" ? "admin" : o.b;
  if (!cfg.codes[who] || cfg.codes[who].v !== o.v) return null;
  return { role: o.r === "admin" ? "admin" : "manager", branch: o.r === "admin" ? null : o.b, name: o.r === "admin" ? "관리자" : BR[o.b] };
}

/* ---------- 데이터 ----------
   tasks, notices: 관리자만 씀
   chk/<지점>: 그 지점 완료 체크 {taskId: {at, note, by}}
   rd/<지점>:  그 지점 공지 읽음 {noticeId: at}
   체크와 읽음을 따로 둬서, 점장이 공지를 읽는 동시에 체크해도 서로 덮어쓰지 않게 한다.
   (branch/<지점>은 첫 버전의 합본 — 새 키가 없을 때만 읽는다) */
async function legacy(s, b) { return (await s.get("branch/" + b, { type: "json" })) || {}; }
async function getChecks(s, b) { const v = await s.get("chk/" + b, { type: "json" }); return v || (await legacy(s, b)).checks || {}; }
async function getReads(s, b) { const v = await s.get("rd/" + b, { type: "json" }); return v || (await legacy(s, b)).reads || {}; }
async function load(s, me) {
  const ids = me.role === "admin" ? BIDS : [me.branch];
  const [tasks, notices, chks, rds] = await Promise.all([
    s.get("tasks", { type: "json" }), s.get("notices", { type: "json" }),
    Promise.all(ids.map(b => getChecks(s, b))), Promise.all(ids.map(b => getReads(s, b)))
  ]);
  return { tasks: tasks || [], notices: notices || [], br: Object.fromEntries(ids.map((b, i) => [b, { checks: chks[i], reads: rds[i] }])) };
}
function view(me, d) {
  const admin = me.role === "admin";
  return {
    me,
    branchNames: BR,
    tasks: d.tasks.filter(t => admin || t.branch === "all" || t.branch === me.branch),
    notices: d.notices.filter(n => admin || n.target === "all" || n.target === me.branch),
    branches: d.br,
    at: Date.now()
  };
}
const board = async (s, me, extra) => ({ ...view(me, await load(s, me)), ...extra });

function cleanTask(t, prev) {
  const s = String(t.s || ""), e = String(t.e || "");
  if (!DAY.test(s)) fail(400, "날짜를 2027년 안에서 골라 주세요.");
  if (e && (!DAY.test(e) || e < s)) fail(400, "종료일을 확인해 주세요.");
  const title = clean(t.t, 80);
  if (!title) fail(400, "제목을 적어 주세요.");
  if (t.branch !== "all" && !BIDS.includes(t.branch)) fail(400, "지점을 골라 주세요.");
  return { id: prev ? prev.id : newId("k"), s, e: e || s, t: title, type: TYPES.includes(t.type) ? t.type : "etc", branch: t.branch, d: clean(t.d, 1000), at: prev ? prev.at : Date.now(), up: Date.now() };
}
function cleanNotice(n, prev) {
  const title = clean(n.title, 100);
  if (!title) fail(400, "공지 제목을 적어 주세요.");
  const now = Date.now();
  return { id: prev ? prev.id : newId("n"), title, body: clean(n.body, 3000), target: n.target === "all" || BIDS.includes(n.target) ? n.target : "all", pin: !!n.pin, at: prev ? prev.at : now, rev: !prev || n.renotify ? now : prev.rev, up: now };
}

/* ---------- 동작 ---------- */
async function login(req, ctx, s, cfg, body) {
  const ip = ctx?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  const key = "throttle/" + createHash("sha256").update(ip).digest("hex").slice(0, 24);
  const now = Date.now(), th = (await s.get(key, { type: "json" })) || { n: 0, t: 0 };
  const fresh = now - th.t > LOCK_MS;
  if (!fresh && th.n >= MAX_FAIL) fail(429, "코드를 여러 번 틀렸어요. 15분 뒤에 다시 시도해 주세요.");
  // 시도 횟수를 먼저 올려 둔다(성공하면 지움). 코드가 맞는지 보기 전에 기록해야 동시 시도에도 한도가 걸린다.
  await s.setJSON(key, { n: fresh ? 1 : th.n + 1, t: fresh ? now : th.t });
  const code = clean(body.code, 64);
  const h = code ? codeHash(cfg.secret, code) : "";
  const who = h && Object.keys(cfg.codes).find(k => same(cfg.codes[k].h, h));
  if (!who) fail(401, "접속 코드가 맞지 않아요.");
  await s.delete(key);
  const token = sign(cfg, who);
  const me = verify(cfg, token);
  return { token, ...(await board(s, me)) };
}

async function saveTask(s, body) {
  const tasks = (await s.get("tasks", { type: "json" })) || [];
  const prev = body.task && body.task.id ? tasks.find(x => x.id === body.task.id) : null;
  if (body.task && body.task.id && !prev) fail(404, "이미 지워진 일정이에요.");
  if (prev && prev.src === "sheet") fail(400, "구글 시트에서 온 일정이에요. 시트에서 고쳐 주세요.");
  const t = cleanTask(body.task || {}, prev);
  if (prev) tasks[tasks.indexOf(prev)] = t; else { if (tasks.length >= 3000) fail(400, "일정이 너무 많아요."); tasks.push(t); }
  await s.setJSON("tasks", tasks);
  return t.id;
}
async function delTask(s, body) {
  const tasks = (await s.get("tasks", { type: "json" })) || [];
  const t = tasks.find(x => x.id === body.id);
  if (t && t.src === "sheet") fail(400, "구글 시트에서 온 일정이에요. 시트에서 그 행을 지워 주세요.");
  await s.setJSON("tasks", tasks.filter(x => x.id !== body.id));
  // 지점 완료 기록에서도 지운다
  await Promise.all(BIDS.map(async b => { const c = await getChecks(s, b); if (c[body.id]) { delete c[body.id]; await s.setJSON("chk/" + b, c); } }));
}
async function check(s, me, body) {
  const tasks = (await s.get("tasks", { type: "json" })) || [];
  const t = tasks.find(x => x.id === body.id) || fail(404, "이미 지워진 일정이에요.");
  const b = me.role === "admin" ? body.branch : me.branch;
  if (!BIDS.includes(b)) fail(400, "지점을 확인해 주세요.");
  if (t.branch !== "all" && t.branch !== b) fail(403, "다른 지점 일정이에요.");
  const c = await getChecks(s, b);
  if (body.done === true) c[t.id] = { at: Date.now(), note: clean(body.note, 300), by: me.role === "admin" ? "admin" : b };
  else delete c[t.id];
  await s.setJSON("chk/" + b, c);
}
async function saveNotice(s, body) {
  const list = (await s.get("notices", { type: "json" })) || [];
  const prev = body.notice && body.notice.id ? list.find(x => x.id === body.notice.id) : null;
  if (body.notice && body.notice.id && !prev) fail(404, "이미 지워진 공지예요.");
  const n = cleanNotice(body.notice || {}, prev);
  if (prev) list[list.indexOf(prev)] = n; else { if (list.length >= 500) fail(400, "공지가 너무 많아요."); list.push(n); }
  await s.setJSON("notices", list);
}
async function delNotice(s, body) {
  const list = (await s.get("notices", { type: "json" })) || [];
  await s.setJSON("notices", list.filter(x => x.id !== body.id));
}
async function markRead(s, me, body) {
  if (me.role !== "manager") return;
  const notices = (await s.get("notices", { type: "json" })) || [];
  const live = new Set(notices.filter(n => n.target === "all" || n.target === me.branch).map(n => n.id));
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter(id => live.has(id)).slice(0, 200);
  if (!ids.length) return;
  const r = await getReads(s, me.branch), now = Date.now();
  for (const k of Object.keys(r)) if (!live.has(k)) delete r[k]; // 지워진 공지 기록 정리
  for (const id of ids) r[id] = now;
  await s.setJSON("rd/" + me.branch, r);
}
async function setCode(s, cfg, body) {
  const who = body.who;
  if (who !== "admin" && !BIDS.includes(who)) fail(400, "대상을 골라 주세요.");
  const code = clean(body.code, 64);
  if (!/^[0-9A-Za-z]{6,32}$/.test(code)) fail(400, "코드는 영문·숫자 6~32자로 정해 주세요.");
  if (who === "admin" && code.length < 8) fail(400, "관리자 코드는 8자 이상이어야 해요.");
  const h = codeHash(cfg.secret, code);
  if (Object.entries(cfg.codes).some(([k, v]) => k !== who && same(v.h, h))) fail(400, "다른 지점에서 쓰는 코드예요.");
  cfg.codes[who] = { h, v: ((cfg.codes[who] && cfg.codes[who].v) || 0) + 1 };
  await s.setJSON("config", cfg);
  return who === "admin" ? sign(cfg, "admin") : null;
}

/* ---------- 구글 시트 연동 ----------
   시트의 Apps Script가 5분마다(그리고 고칠 때마다) 전체 행을 보낸다. 연동 키로만 받는다.
   시트에서 온 일정(src: "sheet")은 시트가 원본: 시트에 없는 행은 지우고, 앱에서는 고치지 못하게 한다.
   응답으로 행마다 지점 완료 체크를 돌려줘서 시트의 '상태' 칸에 적게 한다. */
async function sheetSync(s, cfg, body) {
  const key = clean(body.key, 128);
  if (!cfg.syncHash || !key || !same(cfg.syncHash, hmac(cfg.secret, "sync:" + key).toString("hex"))) fail(401, "연동 키가 맞지 않아요. 관리자 화면에서 새 키를 받아 시트 코드에 넣어 주세요.");
  if (!Array.isArray(body.rows)) fail(400, "rows가 없어요.");
  const rows = body.rows.slice(0, 2000);
  const tasks = (await s.get("tasks", { type: "json" })) || [];
  const keep = tasks.filter(t => t.src !== "sheet");
  const prev = new Map(tasks.filter(t => t.src === "sheet").map(t => [t.id, t]));
  const status = {}, out = [], seen = new Set();
  for (const r of rows) {
    const rid = String((r && r.id) || "");
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(rid) || seen.has(rid)) continue;
    seen.add(rid);
    const id = "g" + rid;
    try {
      const creator = clean(r.creator, 60), type = TYPES.includes(r.type) ? r.type : "etc";
      if (r.branch !== "all" && !BIDS.includes(r.branch)) fail(400, "지점을 확인해 주세요.");
      const name = r.branch === "all" ? "전 지점" : BR[r.branch];
      const t = cleanTask({ s: r.s, e: r.e, t: `${name} ${TL[type]}${creator ? " · " + creator : ""}`, type, branch: r.branch, d: clean(r.note, 800) }, prev.get(id) || { id, at: Date.now() });
      Object.assign(t, { src: "sheet", cr: creator, pp: clean(r.people, 20), tm: clean(r.time, 20) });
      out.push(t); status[rid] = { ok: true };
    } catch (e) { status[rid] = { error: e instanceof HttpError ? e.message : "내용을 확인해 주세요." }; }
  }
  if (!out.length && prev.size && body.allowEmpty !== true) fail(409, "보낼 행이 하나도 없어요. 시트를 일부러 비운 게 아니라면 시트를 확인해 주세요.");
  if (keep.length + out.length > 3000) fail(400, "일정이 너무 많아요.");
  await s.setJSON("tasks", [...keep, ...out]);
  const gone = [...prev.keys()].filter(id => !out.some(t => t.id === id));
  const chks = Object.fromEntries(await Promise.all(BIDS.map(async b => [b, await getChecks(s, b)])));
  if (gone.length) await Promise.all(BIDS.map(async b => { let ch = false; for (const id of gone) if (chks[b][id]) { delete chks[b][id]; ch = true; } if (ch) await s.setJSON("chk/" + b, chks[b]); }));
  for (const t of out) {
    const bs = t.branch === "all" ? BIDS : [t.branch];
    Object.assign(status[t.id.slice(1)], { total: bs.length, done: bs.filter(b => chks[b][t.id]).map(b => ({ b: BR[b], at: chks[b][t.id].at, note: chks[b][t.id].note || "" })) });
  }
  return { ok: true, count: out.length, removed: gone.length, status };
}
async function newSyncKey(s, cfg) {
  const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789", buf = randomBytes(32);
  const key = Array.from(buf, x => ALPHA[x % ALPHA.length]).join("");
  cfg.syncHash = hmac(cfg.secret, "sync:" + key).toString("hex");
  await s.setJSON("config", cfg);
  return key;
}

export default async (req, ctx) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "POST만 받아요." });
  try {
    const s = db();
    const cfg = await s.get("config", { type: "json" });
    if (!cfg || !cfg.secret || !cfg.codes) fail(503, "서버 설정이 아직 안 됐어요.");
    let body;
    try { body = await req.json(); } catch { fail(400, "요청 형식이 잘못됐어요."); }
    if (!body || typeof body !== "object") fail(400, "요청 형식이 잘못됐어요.");
    if (body.a === "login") return reply(req, 200, await login(req, ctx, s, cfg, body));
    if (body.a === "sheet.sync") return reply(req, 200, await sheetSync(s, cfg, body));
    let me = verify(cfg, (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    // 열린 모드(config.open=true): 로그인 없이 관리자 권한. 접속 코드·연동 키 변경만은 막는다.
    if (!me && cfg.open === true) me = { role: "admin", branch: null, name: "관리자", open: true };
    if (!me) fail(401, "로그인이 만료됐어요. 다시 로그인해 주세요.");
    const admin = () => { if (me.role !== "admin") fail(403, "관리자만 할 수 있어요."); };
    const locked = () => { if (me.open) fail(403, "열린 모드에서는 바꿀 수 없어요."); };
    switch (body.a) {
      case "board": return reply(req, 200, await board(s, me));
      case "task.save": { admin(); const id = await saveTask(s, body); return reply(req, 200, await board(s, me, { id })); }
      case "task.del": admin(); await delTask(s, body); return reply(req, 200, await board(s, me));
      case "check": await check(s, me, body); return reply(req, 200, await board(s, me));
      case "notice.save": admin(); await saveNotice(s, body); return reply(req, 200, await board(s, me));
      case "notice.del": admin(); await delNotice(s, body); return reply(req, 200, await board(s, me));
      case "read": await markRead(s, me, body); return reply(req, 200, await board(s, me));
      case "code.set": { admin(); locked(); const token = await setCode(s, cfg, body); return reply(req, 200, { ok: true, token }); }
      case "sync.key": admin(); locked(); return reply(req, 200, { ok: true, key: await newSyncKey(s, cfg) });
      default: fail(400, "알 수 없는 요청이에요.");
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(req, e.status, { error: e.message });
    console.error(e);
    return reply(req, 500, { error: "서버 오류가 났어요. 잠시 후 다시 해 주세요." });
  }
};
