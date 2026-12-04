// 오르노 출퇴근 API — Netlify Functions(v2) + Netlify Blobs 스토어 "horno-att"
// 매장 기기(kiosk): 연결 코드로 한 번 연결 → 명단 보기, 사진 찍어 출퇴근, 2분 안 바로 취소
// 본사 관리자: 캘린더 관리자 코드로 로그인 → 오늘·월별·확인할 것·사진·직원·기기·수정
// 캘린더의 열린 모드(config.open)는 여기 적용하지 않는다. 사진과 근태 기록은 항상 로그인해야 본다.
import { getStore } from "@netlify/blobs";
import { createHmac, createHash, timingSafeEqual, randomBytes, randomInt } from "node:crypto";
import {
  BR, BIDS, kstDate, kstMonth, addDays, prevMonth, nextMonth, DATE_RE, MONTH_RE, STAFF_RE,
  q6, leafOf, parseLeaf, punchKey, photoKey, parseKey, applyFixes, pairShifts, isDup, working
} from "../lib/att-core.mjs";

export const config = { path: "/att" };

const ORIGINS = new Set(["https://sjs9691-code.github.io"]);
const ADMIN_MS = 7 * 864e5, MAX_FAIL = 10, LOCK_MS = 15 * 60e3, PAIR_MS = 10 * 60e3, UNDO_MS = 2 * 60e3;
const PHOTO_MAX = 200_000, OFFLINE_BACK = 24 * 3600e3, OFFLINE_AHEAD = 5 * 60e3;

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
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const newId = (p, now) => p + now.toString(36) + randomBytes(3).toString("hex");
const byName = (a, b) => a.name.localeCompare(b.name, "ko");

/* ---------- 서명 ---------- */
async function secretOf(att) {
  let c = await att.get("cfg", { type: "json" });
  if (!c || !c.secret) { c = { secret: randomBytes(32).toString("hex") }; await att.setJSON("cfg", c); }
  return c.secret;
}
const sign = (secret, o) => { const p = b64u(JSON.stringify(o)); return p + "." + b64u(hmac(secret, p)); };
function unsign(secret, token) {
  const [p, s] = String(token || "").split(".");
  if (!p || !s || !same(b64u(hmac(secret, p)), s)) return null;
  try { return JSON.parse(Buffer.from(p, "base64url").toString("utf8")); } catch { return null; }
}

/* 코드 시도 제한. Blobs에는 원자적 증가가 없어서, 시도마다 고유 키를 하나 쓰고 나서 같은 구간의 키 개수를 센다.
   (읽고-더하고-쓰기 방식은 동시에 수백 번 보내면 모두 0을 읽고 통과한다)
   - 같은 IP: 15분에 10번
   - 연결 코드는 전체 합쳐 1분에 30번 — IP를 바꿔 가며 6자리를 맞히는 것도 막는다 */
async function attempt(att, scope, windowMs, max, now) {
  const prefix = `try/${scope}/${Math.floor(now / windowMs)}/`;
  await att.setJSON(prefix + randomBytes(6).toString("hex"), now);
  const { blobs } = await att.list({ prefix });
  if (blobs.length > max) fail(429, windowMs > 60e3 ? "코드를 여러 번 틀렸어요. 15분 뒤에 다시 해 주세요." : "잠시 후 다시 해 주세요.");
}
async function throttle(att, ip, kind, now) {
  await attempt(att, kind + "/" + createHash("sha256").update(String(ip)).digest("hex").slice(0, 24), LOCK_MS, MAX_FAIL, now);
  if (kind === "pair") await attempt(att, "pair-all", 60e3, 30, now);
}

/* ---------- 읽기 ---------- */
const getStaff = async att => (await att.get("staff", { type: "json" })) || [];
async function listPunches(att, prefix) {
  const { blobs } = await att.list({ prefix });
  const out = [];
  for (const { key } of blobs) {
    const k = parseKey(key);
    if (k) out.push({ id: k.leaf, b: k.b, staff: k.staff, kind: k.kind, t: k.t, off: k.off, q: k.q, ph: photoKey(k.b, k.leaf) });
  }
  return out;
}
async function listFixes(att, months, b) {
  const lists = await Promise.all([...new Set(months)].map(m => att.list({ prefix: `fx/${m}/` + (b ? b + "/" : "") })));
  const keys = lists.flatMap(l => l.blobs.map(x => x.key));
  return (await Promise.all(keys.map(k => att.get(k, { type: "json" })))).filter(Boolean);
}
/* 날짜 목록(또는 월 접두어) 범위의 기록 + 수정 반영. b가 있으면 그 지점만. */
async function effective(att, { dates = [], monthPrefix, months, b }) {
  const sfx = b ? b + "/" : "";
  const prefixes = dates.map(d => `p/${d}/${sfx}`);
  if (monthPrefix) prefixes.push(`p/${monthPrefix}-`);
  const raw = (await Promise.all(prefixes.map(p => listPunches(att, p)))).flat().filter(p => !b || p.b === b);
  const fixes = await listFixes(att, months, b);
  return { raw, fixes, eff: applyFixes(raw, fixes) };
}
const pub = p => p && { id: p.id, t: p.t, kind: p.kind, off: !!p.off, ph: p.ph || null, fix: p.fix || null, note: p.note || "", moved: !!p.moved, from: p.from ?? null };
const pubShift = s => ({ staff: s.staff, b: s.b, date: s.date, st: s.st, min: s.min, in: pub(s.in), out: pub(s.out) });

async function roster(att, b, now) {
  const today = kstDate(now), y = addDays(today, -1);
  const [staff, { eff }] = await Promise.all([getStaff(att), effective(att, { dates: [y, today], months: [kstMonth(now), y.slice(0, 7)], b })]);
  const shifts = pairShifts(eff, now), w = working(shifts);
  const left = new Map(); // 오늘 퇴근한 사람: 마지막 퇴근 시각 ("출근 전" 대신 "14:10 퇴근"으로 보여 준다)
  for (const s of shifts) if (s.out && kstDate(s.out.t) === today) left.set(s.staff, s.out.t);
  return { b, branch: BR[b], now, staff: staff.filter(s => s.b === b && s.on).sort(byName).map(s => ({ id: s.id, name: s.name, since: w.get(s.id) ?? null, left: w.has(s.id) ? null : left.get(s.id) ?? null })) };
}

/* ---------- 매장 기기 ---------- */
async function pair(att, ip, body, now) {
  await throttle(att, ip, "pair", now);
  const code = String(body.code || "").replace(/\D/g, "");
  const p = /^\d{6}$/.test(code) ? await att.get("pair/" + code, { type: "json" }) : null;
  if (!p || p.exp < now) fail(401, "연결 코드가 맞지 않거나 10분이 지났어요. 본사에 새 코드를 받아 주세요.");
  await att.delete("pair/" + code);
  const dev = { id: newId("d", now), b: p.b, label: clean(body.label, 30) || "매장 기기", at: now, off: false };
  await Promise.all([att.setJSON("dev/" + dev.id, dev), att.setJSON("seen/" + dev.id, now)]);
  return { token: sign(await secretOf(att), { r: "k", d: dev.id, b: dev.b }), b: dev.b, branch: BR[dev.b] };
}

async function punch(att, dev, body, now) {
  const kind = body.kind === "in" || body.kind === "out" ? body.kind : fail(400, "출근인지 퇴근인지 골라 주세요.");
  const staff = (await getStaff(att)).find(s => s.id === body.staff);
  if (!staff || staff.b !== dev.b || !staff.on) fail(400, "명단에 없는 직원이에요. 화면을 새로고침해 주세요.");
  const q = String(body.q || "");
  if (!/^[0-9a-z]{6,64}$/i.test(q)) fail(400, "요청 형식이 잘못됐어요.");
  const buf = typeof body.photo === "string" ? Buffer.from(body.photo, "base64") : Buffer.alloc(0);
  if (buf.length < 500 || buf.length > PHOTO_MAX || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) fail(400, "사진이 제대로 찍히지 않았어요. 다시 찍어 주세요.");
  let t = now, off = false;
  if (body.dt != null) { off = true; const dt = Number(body.dt); if (Number.isFinite(dt) && dt >= now - OFFLINE_BACK && dt <= now + OFFLINE_AHEAD) t = Math.floor(dt); }
  const d = kstDate(t), y = addDays(d, -1);
  const { raw, fixes, eff } = await effective(att, { dates: [y, d, addDays(d, 1)], months: [kstMonth(t), y.slice(0, 7)], b: dev.b });
  const qq = q6(q), dupReq = raw.find(p => p.q === qq && p.staff === staff.id && p.kind === kind);
  let leaf, all = eff;
  if (dupReq) leaf = dupReq.id; // 응답을 못 받고 다시 보낸 같은 요청: 저장하지 않고 성공으로 답한다
  else {
    if (isDup(eff, staff.id, kind, t)) fail(409, `방금 ${kind === "in" ? "출근" : "퇴근"}을 찍었어요.`);
    leaf = leafOf({ t, staff: staff.id, kind, off, q });
    await att.set(photoKey(dev.b, leaf), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    await att.setJSON(punchKey(dev.b, leaf), { dev: dev.id, at: now });
    all = applyFixes([...raw, { id: leaf, b: dev.b, staff: staff.id, kind, t, off }], fixes);
  }
  const shift = pairShifts(all, now).find(s => s.out && s.out.id === leaf);
  await att.setJSON("seen/" + dev.id, now);
  return { ok: true, name: staff.name, kind, t: parseLeaf(leaf).t, leaf, off, min: shift && shift.st === "ok" ? shift.min : null, roster: await roster(att, dev.b, now) };
}

async function undo(att, dev, body, now) {
  const p = parseLeaf(body.leaf) || fail(400, "요청 형식이 잘못됐어요.");
  const v = await att.get(punchKey(dev.b, p.leaf), { type: "json" });
  if (!v) fail(404, "이미 지워졌거나 없는 기록이에요.");
  if (v.dev !== dev.id) fail(403, "이 기기에서 찍은 기록만 취소할 수 있어요.");
  if (now - v.at > UNDO_MS) fail(403, "2분이 지나서 여기서는 취소할 수 없어요. 본사에 말씀해 주세요.");
  const f = { id: newId("f", now), op: "void", target: p.leaf, b: dev.b, staff: p.staff, kind: p.kind, note: "매장 기기에서 바로 취소", at: now, by: "기기" };
  await att.setJSON(`fx/${kstMonth(p.t)}/${dev.b}/${f.id}`, f);
  return { ok: true, roster: await roster(att, dev.b, now) };
}

/* ---------- 관리자 ---------- */
async function login(att, cal, ip, body, now) {
  await throttle(att, ip, "login", now);
  const cfg = await cal.get("config", { type: "json" });
  const a = cfg && cfg.codes && cfg.codes.admin;
  const code = clean(body.code, 64);
  if (!a || !code || !same(a.h, hmac(cfg.secret, "code:" + code).toString("hex"))) fail(401, "관리자 코드가 맞지 않아요.");
  const exp = now + ADMIN_MS;
  return { token: sign(await secretOf(att), { r: "a", v: a.v, exp }), exp };
}

async function staffSave(att, body, now) {
  const list = await getStaff(att);
  const prev = body.id ? list.find(s => s.id === body.id) || fail(404, "없는 직원이에요.") : null;
  const b = prev ? prev.b : BIDS.includes(body.b) ? body.b : fail(400, "지점을 골라 주세요.");
  const name = clean(body.name, 20) || fail(400, "이름을 적어 주세요.");
  if (list.some(s => s.b === b && s.id !== (prev && prev.id) && s.name === name)) fail(400, `같은 지점에 '${name}'이(가) 이미 있어요. ${name}B처럼 구분해 주세요.`);
  const s = { id: prev ? prev.id : newId("s", now), b, name, on: body.on === undefined ? (prev ? prev.on : true) : !!body.on, at: prev ? prev.at : now, up: now };
  if (prev) list[list.indexOf(prev)] = s; else { if (list.length >= 1000) fail(400, "직원이 너무 많아요."); list.push(s); }
  await att.setJSON("staff", list);
  return { staff: list, id: s.id };
}
async function staffAdd(att, body, now) {
  const b = BIDS.includes(body.b) ? body.b : fail(400, "지점을 골라 주세요.");
  const names = (Array.isArray(body.names) ? body.names : String(body.names || "").split(/\n/)).map(n => clean(n, 20)).filter(Boolean).slice(0, 100);
  const list = await getStaff(att), added = [], skipped = [];
  for (const name of names) {
    if (list.some(s => s.b === b && s.name === name)) { skipped.push(name); continue; }
    const s = { id: newId("s", now), b, name, on: true, at: now, up: now };
    list.push(s); added.push(name);
  }
  if (list.length > 1000) fail(400, "직원이 너무 많아요.");
  if (added.length) await att.setJSON("staff", list);
  return { staff: list, added, skipped };
}

async function pairNew(att, body, now) {
  const b = BIDS.includes(body.b) ? body.b : fail(400, "지점을 골라 주세요.");
  for (let i = 0; i < 8; i++) {
    const code = String(randomInt(0, 1e6)).padStart(6, "0");
    const ex = await att.get("pair/" + code, { type: "json" });
    if (ex && ex.exp > now) continue;
    const exp = now + PAIR_MS;
    await att.setJSON("pair/" + code, { b, exp });
    return { code, exp, b, branch: BR[b] };
  }
  fail(503, "잠시 후 다시 해 주세요.");
}
async function devices(att) {
  const { blobs } = await att.list({ prefix: "dev/" });
  const devs = (await Promise.all(blobs.map(x => att.get(x.key, { type: "json" })))).filter(d => d && !d.off);
  const seen = await Promise.all(devs.map(d => att.get("seen/" + d.id, { type: "json" })));
  return devs.map((d, i) => ({ id: d.id, b: d.b, label: d.label, at: d.at, seen: seen[i] || null })).sort((a, b) => a.at - b.at);
}
async function devOff(att, body, now) {
  const d = await att.get("dev/" + String(body.id || "").replace(/[^0-9a-z]/g, ""), { type: "json" });
  if (!d) fail(404, "없는 기기예요.");
  await att.setJSON("dev/" + d.id, { ...d, off: true, offAt: now });
}

async function fix(att, body, now) {
  const b = BIDS.includes(body.b) ? body.b : fail(400, "지점을 골라 주세요.");
  const op = ["add", "void", "move"].includes(body.op) ? body.op : fail(400, "수정 방법을 골라 주세요.");
  const okT = t => Number.isFinite(t) && t > now - 400 * 864e5 && t < now + 3600e3;
  const needT = t => {
    if (!Number.isFinite(t)) fail(400, "시각을 확인해 주세요.");
    if (t >= now + 3600e3) fail(400, "아직 오지 않은 시각은 넣을 수 없어요.");
    if (t <= now - 400 * 864e5) fail(400, "400일보다 오래된 기록은 고칠 수 없어요.");
  };
  const f = { id: newId("f", now), op, b, note: clean(body.note, 200) || { add: "기록 추가", void: "기록 취소", move: "시각 고침" }[op], at: now, by: "관리자" };
  let month, targetT = null;
  if (op === "add") {
    const staff = (await getStaff(att)).find(s => s.id === body.staff && s.b === b);
    if (!staff) fail(400, "그 지점 직원이 아니에요.");
    if (body.kind !== "in" && body.kind !== "out") fail(400, "출근인지 퇴근인지 골라 주세요.");
    needT(Number(body.t));
    Object.assign(f, { staff: staff.id, kind: body.kind, t: Math.floor(Number(body.t)) });
    month = kstMonth(f.t);
  } else {
    const target = String(body.target || "");
    const leaf = parseLeaf(target);
    if (leaf) {
      if (!(await att.get(punchKey(b, leaf.leaf), { type: "json" }))) fail(404, "없는 기록이에요.");
      Object.assign(f, { target: leaf.leaf, staff: leaf.staff, kind: leaf.kind });
      targetT = leaf.t;
    } else if (/^[mv]_f[0-9a-z]{6,40}$/.test(target) && okT(Number(body.tm))) {
      Object.assign(f, { target }, STAFF_RE.test(body.staff) ? { staff: body.staff } : {});
      targetT = Number(body.tm);
    } else fail(400, "고칠 기록을 확인해 주세요.");
    month = kstMonth(targetT);
    if (op === "move") {
      needT(Number(body.t)); f.t = Math.floor(Number(body.t));
      // 수정은 원래 기록의 달에 저장되고, 화면은 그 달과 앞뒤 하루만 함께 읽는다. 다른 달로 멀리 옮기면 어느 달에도 안 보이게 된다.
      if (kstMonth(f.t) !== month && Math.abs(f.t - targetT) > 864e5) fail(400, "다른 달로는 하루 안에서만 옮길 수 있어요. 이 기록을 취소하고 새로 추가해 주세요.");
    }
  }
  await att.setJSON(`fx/${month}/${b}/${f.id}`, f);
  return { ok: true, id: f.id };
}

async function today(att, body, now) {
  const date = DATE_RE.test(body.date) ? body.date : kstDate(now);
  const y = addDays(date, -1), n = addDays(date, 1);
  const [staff, devs, { eff }] = await Promise.all([getStaff(att), devices(att), effective(att, { dates: [y, date, n], months: [y.slice(0, 7), date.slice(0, 7), n.slice(0, 7)] })]);
  const shifts = pairShifts(eff, now).filter(s => s.date === date || (s.st === "open" && date === kstDate(now)));
  return {
    date, now, staff,
    branches: BIDS.map(b => ({ b, branch: BR[b], shifts: shifts.filter(s => s.b === b).map(pubShift), devices: devs.filter(d => d.b === b) }))
  };
}
async function monthView(att, body, now) {
  const b = BIDS.includes(body.b) ? body.b : fail(400, "지점을 골라 주세요.");
  const month = MONTH_RE.test(body.month) ? body.month : kstMonth(now);
  const [staff, { eff, fixes }] = await Promise.all([getStaff(att), effective(att, { monthPrefix: month, dates: [addDays(month + "-01", -1), nextMonth(month) + "-01"], months: [prevMonth(month), month, nextMonth(month)], b })]);
  return {
    b, branch: BR[b], month, now,
    staff: staff.filter(s => s.b === b).sort(byName),
    shifts: pairShifts(eff, now).filter(s => s.date.startsWith(month)).map(pubShift),
    fixes: fixes.filter(f => f.b === b).sort((x, y) => x.at - y.at)
  };
}
async function issues(att, body, now) {
  const month = MONTH_RE.test(body.month) ? body.month : kstMonth(now);
  const [staff, { eff }] = await Promise.all([getStaff(att), effective(att, { monthPrefix: month, dates: [addDays(month + "-01", -1), nextMonth(month) + "-01"], months: [prevMonth(month), month, nextMonth(month)] })]);
  const names = new Map(staff.map(s => [s.id, s.name]));
  const items = pairShifts(eff, now).filter(s => s.date.startsWith(month) && (s.st === "noout" || s.st === "noin"))
    .map(s => ({ ...pubShift(s), branch: BR[s.b], name: names.get(s.staff) || "(지워진 직원)" }));
  return { month, items };
}
async function photo(att, body) {
  const key = String(body.key || "");
  if (!key.startsWith("ph/") || !parseKey(key)) fail(400, "사진 주소가 잘못됐어요.");
  const ab = await att.get(key, { type: "arrayBuffer" });
  if (!ab) fail(404, "사진이 없어요. 90일이 지나 지워졌을 수 있어요.");
  return { data: Buffer.from(ab).toString("base64") };
}

/* ---------- 입구 ---------- */
export async function handle(req, ctx, { att, cal, now: clock = Date.now }) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "POST만 받아요." });
  try {
    const now = clock();
    let body;
    try { body = await req.json(); } catch { fail(400, "요청 형식이 잘못됐어요."); }
    if (!body || typeof body !== "object") fail(400, "요청 형식이 잘못됐어요.");
    const ip = ctx?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
    if (body.a === "login") return reply(req, 200, await login(att, cal, ip, body, now));
    if (body.a === "pair") return reply(req, 200, await pair(att, ip, body, now));

    const tok = unsign(await secretOf(att), (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    const KIOSK = ["roster", "punch", "undo"];
    if (KIOSK.includes(body.a)) {
      if (!tok || tok.r !== "k") fail(401, "매장 기기 연결이 필요해요.");
      const dev = await att.get("dev/" + tok.d, { type: "json" });
      if (!dev || dev.off) fail(401, "본사에서 이 기기 연결을 끊었어요. 새 연결 코드로 다시 연결해 주세요.");
      if (body.a === "roster") { await att.setJSON("seen/" + dev.id, now); return reply(req, 200, await roster(att, dev.b, now)); }
      if (body.a === "punch") return reply(req, 200, await punch(att, dev, body, now));
      return reply(req, 200, await undo(att, dev, body, now));
    }

    const cfg = await cal.get("config", { type: "json" });
    const a = cfg && cfg.codes && cfg.codes.admin;
    if (!tok || tok.r !== "a" || !(tok.exp > now) || !a || a.v !== tok.v) fail(401, "로그인이 필요해요.");
    switch (body.a) {
      case "today": return reply(req, 200, await today(att, body, now));
      case "month": return reply(req, 200, await monthView(att, body, now));
      case "issues": return reply(req, 200, await issues(att, body, now));
      case "photo": return reply(req, 200, await photo(att, body));
      case "staff.save": return reply(req, 200, await staffSave(att, body, now));
      case "staff.add": return reply(req, 200, await staffAdd(att, body, now));
      case "pair.new": return reply(req, 200, await pairNew(att, body, now));
      case "devices": return reply(req, 200, { devices: await devices(att) });
      case "dev.off": await devOff(att, body, now); return reply(req, 200, { devices: await devices(att) });
      case "fix": return reply(req, 200, await fix(att, body, now));
      default: fail(400, "알 수 없는 요청이에요.");
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(req, e.status, { error: e.message });
    console.error(e);
    return reply(req, 500, { error: "서버 오류가 났어요. 잠시 후 다시 해 주세요." });
  }
}

const store = name => getStore({ name, consistency: "strong" });
export default (req, ctx) => handle(req, ctx, { att: store("horno-att"), cal: store("horno27") });
