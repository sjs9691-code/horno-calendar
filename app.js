/* 오르노 마케팅 캘린더 2027 — 앱 로직. 데이터는 data.js(window.DATA) */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const DATA = window.DATA;
if (!DATA) { $("body").innerHTML = '<p class="empty">데이터를 불러오지 못했어요. 새로고침해 주세요.</p>'; return; }

/* ---------- 상수·도우미 ---------- */
const CATS = [["hol","공휴일"],["iss","이슈&기념일"],["food","외식·푸드데이"],["evt","행사"],["fest","축제·한강"],["sea","절기·세시"],["inb","외국인 연휴"],["act","오르노 제안"],["menu","시즌 메뉴"],["etc","운영·기타"],["my","내 일정"]];
const VIEWS = ["grid", "list", "season", "year"], VBTN = [["vg", "grid"], ["vl", "list"], ["vs", "season"], ["vy", "year"]];
const CN = Object.fromEntries(CATS), CO = Object.fromEntries(CATS.map((c, i) => [c[0], i]));
const DOW = ["일","월","화","수","목","금","토"];
const BR = ["마포본점","합정점","목동점","신용산점","서울역점","성수점","마곡점"];
const bk = b => b.replace(/본?점$/, "");
const BRX = Object.fromEntries(BR.map(b => [b, new RegExp(bk(b) + (b === "성수점" ? "(?!기)" : ""))]));
const GN = { f: "과일", v: "채소·허브", s: "해산물" }, USES = ["피자","빠에야","파스타","샐러드","사이드","디저트","음료"];
const Y0 = "2027-01-01", Y1 = "2027-12-31";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const dt = s => { const [a, b, c] = s.split("-").map(Number); return new Date(Date.UTC(a, b - 1, c)); };
const iso = d => d.toISOString().slice(0, 10);
const add = (d, n) => new Date(d.getTime() + n * 864e5);
const diff = (a, b) => Math.round((dt(a) - dt(b)) / 864e5);
const fmt = s => { const d = dt(s); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${DOW[d.getUTCDay()]})`; };
const fmtS = s => { const d = dt(s); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`; };
const hid = s => { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const localISO = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
const obj = x => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
const isDay = s => typeof s === "string" && /^2027-\d\d-\d\d$/.test(s);
const validMy = u => u && typeof u.id === "string" && /^u[a-z0-9]+$/.test(u.id) && typeof u.t === "string" && u.t.trim() && isDay(u.s) && (!u.e || isDay(u.e));
const wide = matchMedia("(min-width: 1000px)"), reduce = matchMedia("(prefers-reduced-motion: reduce)");
const smooth = () => (reduce.matches ? "auto" : "smooth");
const sideDet = () => wide.matches && st.view !== "year";
let TODAY = localISO();
const in27 = () => TODAY >= Y0 && TODAY <= Y1;

/* ---------- 저장 (이 기기 localStorage) ---------- */
const KEY = "horno27.v2";
const S = (() => {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (_) {}
  const fresh = !o.v;
  if (fresh) { try { const old = JSON.parse(localStorage.getItem("horno27") || "null"); if (old) { o.on = old.on; o.view = old.view; } } catch (_) {} }
  let on = Array.isArray(o.on) ? o.on.filter(k => Object.hasOwn(CN, k)) : CATS.map(c => c[0]);
  if (fresh && Array.isArray(o.on)) on = [...new Set([...on, "menu", "my"])];
  return {
    v: 2, on,
    view: VIEWS.includes(o.view) ? o.view : null,
    br: BR.includes(o.br) ? o.br : "",
    theme: ["auto", "light", "dark"].includes(o.theme) ? o.theme : "auto",
    ideas: typeof o.ideas === "boolean" ? o.ideas : null,
    my: Array.isArray(o.my) ? o.my.filter(validMy) : [],
    notes: obj(o.notes), done: obj(o.done), chk: obj(o.chk)
  };
})();
let warned = false;
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
  catch (_) { if (!warned) { warned = true; toast("이 브라우저에선 저장이 안 돼요. 사생활 보호 모드인지 확인해 주세요."); } return false; }
}
// 다른 탭·창이 저장한 최신 내용을 먼저 읽어 와서 덮어쓰기를 막는다 (입력 중인 메모는 보존)
let memoT = null, memoId = null;
function syncIn() {
  let o;
  try { o = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { return false; }
  if (!o || o.v !== 2) return false;
  const typing = memoT && memoId ? [memoId, S.notes[memoId]] : null;
  S.my = Array.isArray(o.my) ? o.my.filter(validMy) : []; S.notes = obj(o.notes); S.done = obj(o.done); S.chk = obj(o.chk);
  if (typing) { if (typing[1]) S.notes[typing[0]] = typing[1]; else delete S.notes[typing[0]]; }
  return true;
}

/* ---------- 데이터 ---------- */
const BASE = DATA.events.map(e => ({ ...e, e: e.e || e.s, id: "e" + hid(e.s + "|" + e.t) }));
const HOL = new Set();
for (const e of BASE) if (e.c === "hol") for (let d = dt(e.s); iso(d) <= e.e; d = add(d, 1)) HOL.add(iso(d));
let EV = [], EVM = new Map();
function build() {
  const my = S.my.map(u => ({ id: u.id, t: u.t, s: u.s, e: u.e && u.e >= u.s ? u.e : u.s, c: Object.hasOwn(CN, u.c) ? u.c : "my", near: u.near || "", d: u.d || "", mine: 1 }));
  EV = [...BASE, ...my];
  EVM = new Map(EV.map(e => [e.id, e]));
}
const IG = DATA.ings.map((g, i) => ({ ...g, id: i }));
const startOf = g => { for (const x of g.m) { const pv = x === 1 ? 12 : x - 1; if (!g.m.includes(pv)) return x; } return g.m[0]; };
const runTxt = a => { if (!a.length) return ""; const s = startOf({ m: a }); let e = s; while (a.includes(e === 12 ? 1 : e + 1) && (e === 12 ? 1 : e + 1) !== s) e = e === 12 ? 1 : e + 1; return s === e ? `${s}월` : `${s}~${e}월`; };
const sortKey = g => { const s = startOf(g); return s >= 11 ? s - 12 : s; };
const launchTxt = g => { const p = startOf({ m: g.p }), pre = p === 1 ? 12 : p - 1; return g.m.includes(pre) ? `${pre}월 하순 출시 → ${p}월 피크 프로모션` : `${pre}월 하순 예고 → ${p}월 출시`; };
const sortEv = (a, b) => a.s.localeCompare(b.s) || diff(b.e, b.s) - diff(a.e, a.s) || CO[a.c] - CO[b.c];
const inMonth = (e, m) => e.s <= `2027-${pad(m)}-31` && e.e >= `2027-${pad(m)}-01`;

/* ---------- 상태 ---------- */
const st = { m: 1, view: S.view || (innerWidth < 600 ? "list" : "grid"), on: new Set(S.on), sel: null, ing: null, det: "ev", g: "all", u: "all", uo: false };
// 지점 관련도: 1 = 선택한 지점 관련(또는 전 지점), -1 = 다른 지점 전용, 0 = 공통
const rel = e => {
  if (!S.br) return 0;
  const tx = [e.near, e.t, e.d, e.tip].filter(Boolean).join(" ");
  if (BRX[S.br].test(tx) || tx.includes("전 지점")) return 1;
  return BR.some(b => b !== S.br && BRX[b].test(tx)) ? -1 : 0;
};
const dday = e => {
  const a = diff(e.s, TODAY), b = diff(e.e, TODAY);
  if (a > 0) return { t: `D-${a}`, c: a <= 7 ? "soon" : "" };
  if (b >= 0) return { t: a === 0 && b === 0 ? "오늘" : "진행 중", c: "now" };
  return { t: "지남", c: "past" };
};
const evCls = e => { const r = rel(e); return `c-${e.c}${e.est ? " est" : ""}${S.done[e.id] ? " done" : ""}${r > 0 ? " mine" : r < 0 ? " other" : ""}${S.notes[e.id] ? " memo" : ""}`; };

/* ---------- 렌더: 상단 ---------- */
function rib() {
  const cm = in27() ? +TODAY.slice(5, 7) : 0;
  $("rib").innerHTML = DATA.months.map(mo => {
    const k = BASE.filter(e => e.k && e.s.slice(5, 7) === pad(mo.m)).sort(sortEv).slice(0, 3);
    const pk = IG.filter(g => g.p.includes(mo.m)).sort((a, b) => (b.used || 0) - (a.used || 0) || "fvs".indexOf(a.g) - "fvs".indexOf(b.g)).slice(0, 3).map(g => g.n.replace(/\s*\(.*\)/, "").split("·")[0]);
    return `<button type="button" data-m="${mo.m}" aria-current="${mo.m === st.m}"><b>${mo.m}월${mo.m === cm ? '<i class="now">이번 달</i>' : ""}</b>${k.map(e => `<span>${esc(e.t)}</span>`).join("")}<span class="rp">제철 ${esc(pk.join("·"))}</span></button>`;
  }).join("");
}
function flt() {
  const all = CATS.every(([k]) => st.on.has(k));
  $("flt").innerHTML = `<button type="button" class="fc all" data-fc="all" aria-pressed="${all}">전체</button>` +
    CATS.map(([k, n]) => `<button type="button" class="fc" data-fc="${k}" aria-pressed="${st.on.has(k)}"><i class="sw c-${k}"></i>${n}</button>`).join("");
}
function bar() {
  $("mt").textContent = `2027년 ${st.m}월`;
  $("dmon").textContent = `${st.m}월`;
  for (const id of ["prev", "dprev"]) $(id).disabled = st.m === 1;
  for (const id of ["next", "dnext"]) $(id).disabled = st.m === 12;
  for (const [id, v] of VBTN) $(id).setAttribute("aria-pressed", st.view === v);
  const sv = st.view === "season", yv = st.view === "year";
  $("fbar").hidden = sv; $("flt").hidden = yv; document.querySelector(".wrap").classList.toggle("full", yv); $("ifl").hidden = !sv; $("bnote").hidden = sv || yv;
  $("br").value = S.br; $("brs").classList.toggle("on", !!S.br);
  $("ptitle").textContent = yv ? `오르노 연간 계획표 2027${S.br ? ` · ${S.br}` : ""}` : `오르노 마케팅 캘린더 · 2027년 ${st.m}월${S.br ? ` · ${S.br}` : ""}`;
}

/* ---------- 렌더: 달력 ---------- */
function grid() {
  const m = st.m, first = dt(`2027-${pad(m)}-01`), last = new Date(Date.UTC(2027, m, 0)), f = iso(first), l = iso(last);
  const vis = EV.filter(e => st.on.has(e.c));
  let h = `<div class="cal"><div class="dow" aria-hidden="true">${DOW.map(d => `<div>${d}</div>`).join("")}</div>`;
  for (let ws = add(first, -first.getUTCDay()); ws <= last; ws = add(ws, 7)) {
    const a = iso(ws), b = iso(add(ws, 6)), days = [...Array(7)].map((_, i) => add(ws, i));
    const its = vis.filter(e => e.s <= b && e.e >= a).sort(sortEv).map(e => ({ e, c1: Math.max(diff(e.s, a), 0), c2: Math.min(diff(e.e, a), 6) }));
    const lanes = [];
    for (const it of its) { let k = 0; while ((lanes[k] || []).some(([x, y]) => !(it.c2 < x || it.c1 > y))) k++; (lanes[k] = lanes[k] || []).push([it.c1, it.c2]); it.ln = k; }
    h += `<div class="wk"><div class="bgc">${days.map(d => `<div class="${d.getUTCMonth() + 1 !== m ? "out" : ""}${iso(d) === TODAY ? " tdy" : ""}"></div>`).join("")}</div><div class="fg" style="grid-template-rows:auto repeat(${lanes.length},auto)">`;
    h += days.map((d, i) => {
      const s = iso(d), o = d.getUTCMonth() + 1 !== m;
      const cls = `dn${i === 0 ? " sun" : i === 6 ? " sat" : ""}${HOL.has(s) ? " hol" : ""}${o ? " out" : ""}${s === TODAY ? " today" : ""}`;
      if (s < Y0 || s > Y1) return `<div class="${cls}" style="grid-column:${i + 1}">${d.getUTCDate()}</div>`;
      return `<button type="button" class="${cls}" data-add="${s}" style="grid-column:${i + 1}" aria-label="${fmt(s)}${s === TODAY ? ", 오늘" : ""}${HOL.has(s) ? ", 공휴일" : ""}. 이날 일정 추가"${o ? ' tabindex="-1"' : ""}>${d.getUTCDate()}</button>`;
    }).join("");
    h += its.map(({ e, c1, c2, ln }) => {
      const multi = e.e !== e.s, outAll = e.e < f || e.s > l;
      const cls = `ev ${evCls(e)}${multi ? "" : " one"}${e.s < a ? " cl" : ""}${e.e > b ? " cr" : ""}${outAll ? " dim" : ""}`;
      return `<button type="button" class="${cls}" data-id="${e.id}" aria-pressed="${st.sel === e.id}" style="grid-row:${ln + 2};grid-column:${c1 + 1}/${c2 + 2}" title="${esc(e.t)}${e.est ? " (예상)" : ""}${S.notes[e.id] ? " · 메모 있음" : ""}">${S.done[e.id] ? "✓ " : ""}${esc(e.t)}</button>`;
    }).join("");
    h += `</div></div>`;
  }
  return h + `</div>`;
}
function listItem(e) {
  const r = rel(e), memo = S.notes[e.id], done = !!S.done[e.id];
  return `<li><button type="button" class="${done ? "done" : ""}${r < 0 ? " other" : ""}" data-id="${e.id}" aria-pressed="${st.sel === e.id}"><b><i class="pill c-${e.c}">${CN[e.c]}</i>${done ? '<i class="pill ok">완료</i>' : ""}${r > 0 ? `<i class="pill pin">${esc(S.br)}</i>` : ""}${esc(e.t)}${e.est ? " (예상)" : ""}</b>${e.e !== e.s ? `<span>${fmt(e.s)} ~ ${fmt(e.e)}</span>` : ""}${e.near ? `<span>${e.mine ? "지점" : "가까운 지점"}: ${esc(e.near)}</span>` : ""}${e.d ? `<span>${esc(e.d)}</span>` : ""}${memo ? `<span class="ms">✎ ${esc(memo)}</span>` : ""}</button></li>`;
}
function list() {
  const m = st.m, n = new Date(Date.UTC(2027, m, 0)).getUTCDate(), f = `2027-${pad(m)}-01`;
  const vis = EV.filter(e => st.on.has(e.c) && inMonth(e, m));
  const tday = in27() && +TODAY.slice(5, 7) === m ? +TODAY.slice(8) : 0;
  let h = "";
  for (let d = 1; d <= n; d++) {
    const s = `2027-${pad(m)}-${pad(d)}`, its = vis.filter(e => e.s === s || (d === 1 && e.s < f && e.e >= f)).sort(sortEv);
    if (!its.length && d !== tday) continue;
    const w = dt(s).getUTCDay(), cl = w === 0 || HOL.has(s) ? "r" : w === 6 ? "b" : "";
    h += `<div class="ld${d === tday ? " today" : ""}"><time class="${cl}" datetime="${s}">${d}<small>${DOW[w]}요일</small>${d === tday ? "<em>오늘</em>" : ""}</time><ul>${its.length ? its.map(listItem).join("") : '<li class="none">오늘은 등록된 일정이 없어요.</li>'}</ul></div>`;
  }
  return `<div class="list">${h || '<p class="empty">선택한 분류에 해당하는 일정이 없어요.</p>'}</div>`;
}

/* ---------- 렌더: 제철 메뉴 ---------- */
function ifl() {
  const b = (k, v, l) => `<button type="button" data-${k}="${v}" aria-pressed="${st[k] === v}">${l}</button>`;
  $("ifl").innerHTML = b("g", "all", "전체") + Object.entries(GN).map(([k, n]) => b("g", k, n)).join("") + '<i class="sep"></i>' + b("u", "all", "모든 메뉴") + USES.map(u => b("u", u, u)).join("") + `<label><input type="checkbox" id="uo" ${st.uo ? "checked" : ""}> 오르노에서 써 본 재료만</label>`;
}
function season() {
  const m = st.m, rows0 = IG.filter(g => (st.g === "all" || g.g === st.g) && (st.u === "all" || g.use.includes(st.u)) && (!st.uo || g.used));
  let h = `<p class="leg"><span><i style="background:var(--ss)"></i>제철</span><span><i style="background:var(--pk)"></i>피크</span><span><i style="background:color-mix(in srgb,var(--green) 18%,transparent)"></i>선택한 달 (${m}월)</span><span><em class="uz" style="margin:0">●</em> 오르노에서 써 본 재료</span></p>`;
  h += `<div class="scroll"><table class="gt"><thead><tr><th class="nm">재료 · 오르노 적용</th>${[...Array(12)].map((_, i) => `<th class="${i + 1 === m ? "cur" : ""}">${i + 1}월</th>`).join("")}</tr></thead><tbody>`;
  for (const [k, n] of Object.entries(GN)) {
    const rows = rows0.filter(g => g.g === k).sort((a, b) => sortKey(a) - sortKey(b) || a.m.length - b.m.length);
    if (!rows.length) continue;
    h += `<tr class="grp"><th colspan="13">${n} ${rows.length}</th></tr>`;
    h += rows.map(g => `<tr data-ing="${g.id}" aria-selected="${st.det === "ing" && st.ing === g.id}"><th class="nm"><button type="button" data-ing="${g.id}"><span>${esc(g.n)}${g.used ? '<em class="uz">●</em>' : ""}</span><small>${esc(g.use.join("·"))}</small></button></th>${[...Array(12)].map((_, i) => {
      const x = i + 1, on = g.m.includes(x), pk = g.p.includes(x), pv = x === 1 ? 12 : x - 1, nx = x === 12 ? 1 : x + 1;
      const c = on ? (pk ? "p" : "s") + (g.m.includes(pv) && x !== 1 ? "" : " s0 p0") + (g.m.includes(nx) && x !== 12 ? "" : " s9 p9") : "";
      return `<td class="${c} ${x === m ? "cur" : ""}" data-ing="${g.id}">${on ? "<b></b>" : ""}</td>`;
    }).join("")}</tr>`).join("");
  }
  return h + `</tbody></table></div>` + (rows0.length ? "" : '<p class="empty">조건에 맞는 재료가 없어요.</p>');
}

/* ---------- 렌더: 연간표 (본사 연간계획표 양식) ---------- */
const YROWS = [
  ["신메뉴·시즌 메뉴", e => e.c === "menu"],
  ["마케팅", e => e.c === "act"],
  ["운영·기타", e => e.c === "etc"],
  ["내 일정", e => e.c === "my"],
  ["비고 (연휴·큰 행사)", e => e.k && ["hol", "inb", "evt", "fest", "iss", "food"].includes(e.c)]
];
function yearView() {
  const cm = in27() ? +TODAY.slice(5, 7) : 0;
  let h = `<p class="leg">본사 연간계획표와 같은 틀이에요. 칸을 누르면 상세가 나오고, 내가 추가한 일정은 분류에 맞는 줄에 들어가요.${S.br ? ` 지금은 ${esc(S.br)}와 공통 일정만 보여요.` : ""}</p>`;
  h += `<div class="scroll"><table class="yt"><thead><tr><th class="nm">구분</th>${[...Array(12)].map((_, i) => `<th class="${i + 1 === st.m ? "cur" : ""}${i + 1 === cm ? " now" : ""}">${i + 1}월</th>`).join("")}</tr></thead><tbody>`;
  for (const [label, fn] of YROWS) {
    const rows = EV.filter(e => fn(e) && rel(e) >= 0);
    if (label === "내 일정" && !rows.length) continue;
    h += `<tr><th class="nm">${label}</th>${[...Array(12)].map((_, i) => {
      const its = rows.filter(e => +e.s.slice(5, 7) === i + 1).sort(sortEv);
      return `<td class="${i + 1 === st.m ? "cur" : ""}">${its.map(e => `<button type="button" class="yi${S.done[e.id] ? " done" : ""}" data-id="${e.id}" aria-pressed="${st.sel === e.id}"><span class="d">${+e.s.slice(8)}일</span>${S.done[e.id] ? "✓ " : ""}${esc(e.t)}${e.est ? " (예상)" : ""}</button>`).join("")}</td>`;
    }).join("")}</tr>`;
  }
  return h + `</tbody></table></div>`;
}

/* ---------- 렌더: 상세 ---------- */
function gcal(e) {
  const p = new URLSearchParams({ action: "TEMPLATE", text: e.t, dates: `${e.s.replace(/-/g, "")}/${iso(add(dt(e.e), 1)).replace(/-/g, "")}`, details: [e.d, e.tip ? `오르노 활용: ${e.tip}` : ""].filter(Boolean).join("\n") });
  return "https://calendar.google.com/calendar/render?" + p.toString();
}
function evDet(e) {
  const dd = dday(e), done = !!S.done[e.id];
  return `<div class="dh"><span class="pill c-${e.c}">${CN[e.c]}</span><span class="dd ${dd.c}">${dd.t}</span></div>
<h3 class="dtt" id="dlg-t">${esc(e.t)}</h3>
<time datetime="${e.s}">2027년 ${fmt(e.s)}${e.e !== e.s ? ` ~ ${fmt(e.e)}` : ""}</time>
${e.est ? '<span class="estn">2027 일정 미발표 · 예년 기준 예상 날짜</span>' : ""}
${e.near ? `<p class="near"><b>${e.mine ? "지점" : "가까운 지점"}</b>${esc(e.near)}</p>` : ""}
${e.d ? `<p>${esc(e.d)}</p>` : ""}
${e.tip ? `<div class="tip"><b>오르노 활용</b>${esc(e.tip)}</div>` : ""}
<div class="mtool">
  <button type="button" class="btn donebtn${done ? " on" : ""}" data-act="done" aria-pressed="${done}">${done ? "✓ 완료함" : "완료 표시"}</button>
  <label class="mlab" for="memo-${e.id}">내 메모<span class="saved" aria-live="polite"></span></label>
  <textarea id="memo-${e.id}" data-memo="${e.id}" rows="3" placeholder="진행 상황·담당자·확정 날짜 등. 이 기기에만 저장돼요.">${esc(S.notes[e.id] || "")}</textarea>
</div>
<div class="acts">
  <a class="btn" href="${esc(gcal(e))}" target="_blank" rel="noopener">구글 캘린더에 추가 ↗</a>
  <button type="button" class="btn" data-act="ics1">.ics 받기</button>
  ${e.mine ? '<button type="button" class="btn" data-act="edit">수정·삭제</button>' : '<button type="button" class="btn" data-act="copy">링크 복사</button>'}
</div>`;
}
function ingDet(g) {
  return `<div class="dh"><span class="pill c-menu">${GN[g.g]}</span>${g.used ? '<em class="uz">● 오르노에서 써 본 재료</em>' : ""}</div>
<h3 class="dtt" id="dlg-t">${esc(g.n)}</h3><time>제철 ${runTxt(g.m)} · 피크 ${runTxt(g.p)}</time>
${g.used ? '<div class="tip"><b>재출시 + 응용</b>검증된 메뉴는 그대로 다시 내고, 아래 응용 메뉴 1종을 더해 시즌마다 새로움을 주세요.</div>' : ""}
<div class="chips" style="margin-bottom:8px">${g.use.map(u => `<span>${esc(u)}</span>`).join("")}</div>
<ul class="ideal">${g.idea.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
${g.note ? `<p style="margin-top:10px">${esc(g.note)}</p>` : ""}
<p class="launch"><b>출시 타이밍</b> ${esc(launchTxt(g))}</p>`;
}
function detHTML() {
  const e = st.det === "ev" && st.sel ? EVM.get(st.sel) : null, g = st.det === "ing" && st.ing != null ? IG[st.ing] : null;
  if (e) return evDet(e);
  if (g) return ingDet(g);
  return '<h3 class="dtt" id="dlg-t" style="margin-top:0">상세</h3><p class="note" style="margin:0">일정이나 재료를 누르면 설명과 오르노 활용 아이디어가 여기에 나와요. 날짜 숫자를 누르면 그날 내 일정을 추가할 수 있어요.</p>';
}

/* ---------- 렌더: 사이드바 ---------- */
function upHTML() {
  if (TODAY > Y1) return "";
  const from = TODAY < Y0 ? Y0 : TODAY, lim = iso(add(dt(from), 21));
  const arr = EV.filter(e => st.on.has(e.c) && e.e >= from && rel(e) >= 0 && (e.c !== "sea" || e.k)).sort(sortEv);
  let pick = arr.filter(e => e.s <= lim);
  if (pick.length < 5) pick = arr.slice(0, 5);
  pick = pick.slice(0, 8);
  const head = TODAY < Y0 ? `<small>2027년까지 D-${diff(Y0, TODAY)}</small>` : `<small>오늘 ${fmtS(TODAY)}${S.br ? ` · ${esc(S.br)}` : ""}</small>`;
  return `<section class="card up"><h3>다가오는 일정 ${head}</h3>${pick.length ? `<ul>${pick.map(e => { const dd = dday(e); return `<li><button type="button" data-id="${e.id}" data-go="1" class="${S.done[e.id] ? "done" : ""}"><span class="dd ${dd.c}">${dd.t}</span><span class="ut"><i class="sw c-${e.c}"></i>${esc(e.t)}</span><time datetime="${e.s}">${fmtS(e.s)}</time></button></li>`; }).join("")}</ul>` : '<p class="note" style="margin:0">선택한 분류에 다가오는 일정이 없어요.</p>'}</section>`;
}
function chkCard(t, title, arr, cls = "") {
  const keys = arr.map(x => `${t}:${st.m}:${x}`), n = keys.filter(k => S.chk[k]).length;
  return `<section class="card ck ${cls}"><h3>${title} <small class="prog" data-prog>${n}/${arr.length}</small></h3><ul class="chk">${arr.map((x, i) => `<li><label><input type="checkbox" data-chk="${esc(keys[i])}" ${S.chk[keys[i]] ? "checked" : ""}><span>${esc(x)}</span></label></li>`).join("")}</ul></section>`;
}
function side() {
  const mo = DATA.months[st.m - 1], now = IG.filter(x => x.m.includes(st.m));
  const ich = k => { const a = now.filter(x => x.g === k).sort((p, q) => (q.p.includes(st.m) - p.p.includes(st.m)) || (q.used || 0) - (p.used || 0)); return a.length ? `<div><em>${GN[k].split("·")[0]}</em><div class="chips">${a.map(x => `<button type="button" data-ing="${x.id}" class="${x.p.includes(st.m) ? "pk" : ""}">${esc(x.n)}${x.used ? '<i class="uz">●</i>' : ""}</button>`).join("")}</div></div>` : ""; };
  const cand = IG.filter(x => x.p.includes(st.m) || startOf(x) === st.m).sort((p, q) => (q.used || 0) - (p.used || 0) || (q.p.includes(st.m) - p.p.includes(st.m)) || "fvs".indexOf(p.g) - "fvs".indexOf(q.g)).slice(0, 7);
  const li = a => `<ul>${a.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`, ch = a => `<div class="chips">${a.map(x => `<span>${esc(x)}</span>`).join("")}</div>`;
  $("side").innerHTML =
    (sideDet() ? `<section class="card det"><div class="dc">${detHTML()}</div></section>` : "") +
    upHTML() +
    `<section class="card pt"><h3>${st.m}월 포인트</h3><p>${esc(mo.note)}</p></section>` +
    chkCard("r", "프로모션 아이디어", mo.promo, "menu-l") +
    chkCard("p", "미리 준비하기", mo.prep) +
    `<section class="card"><h3>${st.m}월 제철 식재료</h3><div class="prod">${ich("f")}${ich("v")}${ich("s")}<p class="note">진한 칩은 이달이 피크, ●는 오르노에서 써 본 재료. 누르면 메뉴 아이디어가 나와요.</p></div></section>
<section class="card menu-l cand"><h3>이달 시즌 메뉴 후보</h3><ul>${cand.map(x => `<li><button type="button" data-ing="${x.id}">${esc(x.n)}</button> ${esc(x.idea[0])}</li>`).join("")}</ul></section>
<section class="card trig"><h3>이달의 이슈 트리거</h3><p class="note" style="margin:0 0 6px">이런 일이 생기면 바로 꺼내 쓰는 대응 아이디어</p>${li(mo.trig)}</section>
<section class="card"><h3>시즌 키워드</h3>${ch(mo.kw)}</section>
<section class="card"><h3>매년 이 시기 <small>2027 일정 미발표</small></h3>${li(mo.annual)}</section>`;
}
function ideas() {
  $("ib").innerHTML = DATA.ideas.map(x => `<article><h3>${esc(x.t)}</h3><p class="why">${esc(x.why)}</p><p class="do">${esc(x.do)}</p><button type="button" data-m="${x.m}">${esc(x.when)} 보기 →</button></article>`).join("");
}

/* ---------- 렌더 묶음 ---------- */
function renderBody() {
  const sv = st.view === "season", wideTbl = sv || st.view === "year", prev = $("body").querySelector(".scroll");
  const keep = prev && wideTbl && renderBody.v === st.view && renderBody.m === st.m ? prev.scrollLeft : null;
  if (sv) ifl();
  $("body").innerHTML = sv ? season() : st.view === "year" ? yearView() : st.view === "grid" ? grid() : list();
  if (wideTbl) {
    const sc = $("body").querySelector(".scroll");
    if (sc && keep != null) sc.scrollLeft = keep;
    else if (sc && sc.scrollWidth > sc.clientWidth) { const th = sc.querySelector("thead th.cur"), nm = sc.querySelector("thead .nm"); if (th) sc.scrollLeft = Math.max(0, th.offsetLeft - nm.offsetWidth - th.offsetWidth * 1.5); }
  }
  renderBody.m = st.m; renderBody.v = st.view;
}
function render() {
  rib(); flt(); bar(); renderBody(); side();
  if ($("sheet").open && sheetMode === "det") {
    const none = st.det === "ev" ? !st.sel || !EVM.has(st.sel) : st.ing == null;
    if (none) $("sheet").close(); else $("sheetc").innerHTML = `<div class="dc">${detHTML()}</div>`;
  }
}
function setHash() {
  const h = st.det === "ev" && st.sel ? `#${st.sel}` : `#m${st.m}`;
  if (location.hash !== h) history.replaceState(null, "", h);
}
function go(m, sel) {
  const nm = Math.min(12, Math.max(1, m)), changed = nm !== st.m;
  st.m = nm;
  if (sel !== undefined) { st.sel = sel; st.det = "ev"; }
  else if (st.sel && EVM.get(st.sel) && !inMonth(EVM.get(st.sel), st.m)) st.sel = null;
  setHash(); render();
  if (changed && $("cal").getBoundingClientRect().top < 0) $("cal").scrollIntoView({ block: "start" });
}
function pick(id, jump) {
  const e = EVM.get(id); if (!e) return;
  st.det = "ev";
  if (jump && !inMonth(e, st.m)) go(+e.s.slice(5, 7), id);
  else { st.sel = id; setHash(); render(); }
  showDetail();
}
function showDetail() {
  if (sideDet()) { $("side").scrollTo({ top: 0, behavior: smooth() }); return; }
  openSheet(detHTML(), "det");
}
function goToday() {
  if (TODAY < Y0) { go(1); toast(`2027년까지 ${diff(Y0, TODAY)}일 남았어요. 1월을 보여 드려요.`); return; }
  if (TODAY > Y1) { go(12); return; }
  go(+TODAY.slice(5, 7));
  const el = document.querySelector(st.view === "list" ? ".ld.today" : ".dn.today");
  if (el) el.scrollIntoView({ block: "center", behavior: smooth() });
}

/* ---------- 다이얼로그 (바텀시트·폼) ---------- */
let sheetMode = "";
function openSheet(html, mode) {
  sheetMode = mode;
  $("sheetc").innerHTML = `<div class="dc">${html}</div>`;
  const d = $("sheet");
  unclose(d);
  if (!d.open) d.showModal();
  $("sheetc").scrollTop = 0;
}
function unclose(d) { clearTimeout(d._t); d.classList.remove("closing"); d.style.transform = ""; d.style.transition = ""; }
function closeDlg(d) {
  if (!d || !d.open || d.classList.contains("closing")) return;
  if (reduce.matches) { d.close(); return; }
  d.classList.add("closing");
  d._t = setTimeout(() => { d.close(); unclose(d); if (d.id === "sheet") sheetClosed(); }, 240);
}
// 휴대폰에선 시트가 곧 선택 상태이므로, 닫으면 선택을 풀어 새로고침 때 다시 뜨지 않게
function sheetClosed() {
  if (sheetMode === "det" && !sideDet()) { st.sel = null; st.ing = null; setHash(); renderBody(); }
  sheetMode = "";
}
for (const d of [$("sheet"), $("form")]) {
  d.addEventListener("cancel", ev => { ev.preventDefault(); closeDlg(d); });
  // 바깥(배경)을 눌렀다 뗐을 때만 닫기. 입력창에서 드래그하다 바깥에서 손을 떼도 닫히지 않게
  let downOut = false;
  d.addEventListener("pointerdown", ev => { downOut = ev.target === d; });
  d.addEventListener("click", ev => { if (ev.target === d && downOut) closeDlg(d); downOut = false; });
  d.addEventListener("close", () => { if (d.id === "sheet" && !d.open) sheetClosed(); });
  // 휴대폰: 손잡이 영역을 아래로 끌어 닫기
  const top = d.querySelector(".sh-top");
  let y0 = null, t0 = 0, dy = 0;
  top.addEventListener("pointerdown", ev => {
    if (wide.matches || ev.target.closest("button") || y0 !== null) return;
    y0 = ev.clientY; t0 = performance.now(); dy = 0;
    top.setPointerCapture(ev.pointerId); d.style.transition = "none";
  });
  top.addEventListener("pointermove", ev => { if (y0 === null) return; dy = ev.clientY - y0; d.style.transform = `translateY(${dy > 0 ? dy : dy / 6}px)`; });
  const end = () => {
    if (y0 === null) return;
    const v = dy / Math.max(1, performance.now() - t0); y0 = null;
    d.style.transition = ""; d.style.transform = "";
    if (dy > 90 || (dy > 24 && v > 0.35)) closeDlg(d);
  };
  top.addEventListener("pointerup", end);
  top.addEventListener("pointercancel", end);
}

const F = n => $("ff").elements.namedItem(n);
$("fc").innerHTML = [["my", "내 일정"], ...CATS.filter(c => c[0] !== "my")].map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
function openForm(e, date) {
  const f = $("ff");
  f.reset(); $("ferr").textContent = ""; F("t").removeAttribute("aria-invalid");
  f.dataset.id = e ? e.id : "";
  $("form-t").textContent = e ? "내 일정 수정" : "일정 추가";
  F("t").value = e ? e.t : "";
  F("s").value = e ? e.s : date || (in27() && +TODAY.slice(5, 7) === st.m ? TODAY : `2027-${pad(st.m)}-01`);
  F("e").value = e && e.e !== e.s ? e.e : "";
  F("c").value = e ? e.c : "my";
  F("near").value = e ? e.near : S.br || "";
  F("d").value = e ? e.d : "";
  $("fdel").hidden = !e;
  const d = $("form"); unclose(d);
  if (!d.open) d.showModal();
}
$("ff").addEventListener("submit", ev => {
  ev.preventDefault();
  if ($("form").classList.contains("closing")) return; // 저장 두 번 누름 방지
  const t = F("t").value.trim(), s = F("s").value, e = F("e").value, err = msg => { $("ferr").textContent = msg; };
  if (!t) { F("t").setAttribute("aria-invalid", "true"); F("t").focus(); return err("제목을 적어 주세요."); }
  if (!isDay(s)) return err("시작일을 2027년 안에서 골라 주세요.");
  if (e && !isDay(e)) return err("종료일을 2027년 안에서 골라 주세요.");
  if (e && e < s) return err("종료일이 시작일보다 빨라요.");
  const id = $("ff").dataset.id || "u" + Date.now().toString(36);
  $("ff").dataset.id = id;
  const item = { id, t, s, e: e && e > s ? e : s, c: Object.hasOwn(CN, F("c").value) ? F("c").value : "my", near: F("near").value, d: F("d").value.trim() };
  syncIn();
  const i = S.my.findIndex(x => x.id === id);
  if (i >= 0) S.my[i] = item; else S.my.push(item);
  persist(); build();
  if (!st.on.has(item.c)) { st.on.add(item.c); S.on = [...st.on]; persist(); }
  closeDlg($("form"));
  go(+s.slice(5, 7), id);
  toast(i >= 0 ? "수정했어요." : "일정을 추가했어요. 이 기기에 저장돼요.");
});
$("fdel").addEventListener("click", () => {
  syncIn();
  const id = $("ff").dataset.id, i = S.my.findIndex(x => x.id === id);
  if (i < 0) return;
  const [old] = S.my.splice(i, 1), note = S.notes[id], dn = S.done[id];
  delete S.notes[id]; delete S.done[id];
  persist(); build(); st.sel = null; setHash();
  closeDlg($("form")); render();
  toast(`‘${old.t}’ 일정을 지웠어요.`, { label: "되돌리기", fn: () => { syncIn(); if (!S.my.some(x => x.id === id)) S.my.splice(Math.min(i, S.my.length), 0, old); if (note) S.notes[id] = note; if (dn) S.done[id] = dn; persist(); build(); st.sel = id; st.det = "ev"; setHash(); render(); } });
});

/* ---------- 토스트 ---------- */
let toastT;
function toast(msg, action) {
  const t = $("toast");
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ""}`;
  if (action) t.querySelector("button").onclick = () => { action.fn(); hideToast(); };
  try { if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); } catch (_) {}
  clearTimeout(toastT); toastT = setTimeout(hideToast, action ? 6500 : 2800);
}
function hideToast() { try { $("toast").hidePopover(); } catch (_) {} }

/* ---------- 내보내기·백업 ---------- */
function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
  a.href = url; a.download = name;
  (document.querySelector("dialog[open]") || document.body).append(a);
  a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const icsEsc = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
const enc = new TextEncoder();
function fold(line) {
  let out = "", cur = "", len = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (len + b > 74) { out += cur + "\r\n "; cur = ""; len = 1; } cur += ch; len += b; }
  return out + cur;
}
function ics(items, name) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Horno//Marketing Calendar 2027//KO", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsEsc(name)}`, "X-WR-TIMEZONE:Asia/Seoul"];
  for (const e of items) {
    const desc = [e.d, e.tip && `오르노 활용: ${e.tip}`, e.near && `${e.mine ? "지점" : "가까운 지점"}: ${e.near}`, S.notes[e.id] && `내 메모: ${S.notes[e.id]}`, e.est && "※ 2027 일정 미발표, 예년 기준 예상 날짜"].filter(Boolean).join("\n");
    L.push("BEGIN:VEVENT", `UID:${e.id}@horno-calendar-2027`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${e.s.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${iso(add(dt(e.e), 1)).replace(/-/g, "")}`, `SUMMARY:${icsEsc((e.est ? "(예상) " : "") + e.t)}`, `DESCRIPTION:${icsEsc(desc)}`, `CATEGORIES:${icsEsc(CN[e.c])}`, "TRANSP:TRANSPARENT", "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
function backup() {
  const data = { app: "horno-calendar-2027", v: 2, at: new Date().toISOString(), my: S.my, notes: S.notes, done: S.done, chk: S.chk };
  download(JSON.stringify(data, null, 1), `오르노캘린더_백업_${localISO()}.json`, "application/json");
  toast(`백업 파일을 저장했어요 (내 일정 ${S.my.length}개 · 메모 ${Object.keys(S.notes).length}개).`);
}
async function restore(file) {
  if (!file) return;
  try {
    const o = JSON.parse(await file.text());
    if (!o || o.app !== "horno-calendar-2027") throw new Error("not a backup");
    const my = (Array.isArray(o.my) ? o.my : []).filter(validMy);
    const notes = Object.fromEntries(Object.entries(obj(o.notes)).filter(([, v]) => typeof v === "string" && v.trim()));
    const on = src => Object.fromEntries(Object.entries(obj(src)).filter(([, v]) => v).map(([k]) => [k, 1]));
    const when = typeof o.at === "string" ? o.at.slice(0, 10) : "날짜 모름";
    if (!window.confirm(`${when} 백업을 불러올까요?\n내 일정 ${my.length}개 · 메모 ${Object.keys(notes).length}개\n\n같은 일정의 메모·내 일정은 백업 내용으로 바뀌고, 이 기기에만 있는 내용은 그대로 남아요.`)) return;
    syncIn();
    for (const u of my) { const i = S.my.findIndex(x => x.id === u.id); if (i >= 0) S.my[i] = u; else S.my.push(u); }
    Object.assign(S.notes, notes); Object.assign(S.done, on(o.done)); Object.assign(S.chk, on(o.chk));
    persist(); build(); render();
    toast(`불러왔어요: 내 일정 ${my.length}개 · 메모 ${Object.keys(notes).length}개.`);
  } catch (_) { toast("오르노 캘린더 백업 파일이 아니에요."); }
}
const KEYS_HTML = `<h3 class="dtt" id="dlg-t" style="margin-top:0">단축키</h3><dl class="keys"><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>이전 · 다음 달</dd><dt><kbd>T</kbd></dt><dd>오늘로 이동</dd><dt><kbd>/</kbd></dt><dd>검색</dd><dt><kbd>N</kbd></dt><dd>일정 추가</dd><dt><kbd>Esc</kbd></dt><dd>창 닫기</dd></dl><p class="note">휴대폰에선 달력을 좌우로 밀어 달을 넘길 수 있어요.</p>`;
function cmd(c) {
  try { $("menu").hidePopover(); } catch (_) {}
  if (c === "ics") {
    const items = EV.filter(e => st.on.has(e.c) && rel(e) >= 0);
    if (!items.length) { toast("켜 둔 분류에 일정이 없어요."); return; }
    download(ics(items, `오르노 2027${S.br ? " · " + S.br : ""}`), `오르노2027_캘린더${S.br ? "_" + S.br : ""}.ics`, "text/calendar;charset=utf-8");
    toast(`${items.length}개 일정을 .ics로 저장했어요. 구글·애플 캘린더에서 ‘가져오기’ 하세요.`);
  } else if (c === "print" || c === "printYear") { printWant = c === "printYear" ? "year" : "grid"; setTimeout(() => window.print(), 60); }
  else if (c === "backup") backup();
  else if (c === "restore") $("file").click();
  else if (c === "keys") openSheet(KEYS_HTML, "keys");
}
// 인쇄: 메뉴에서 고른 형식, 아니면(Ctrl+P) 연간표 보기일 땐 연간표, 그 외엔 이번 달 달력
let printView = null, printWant = null;
addEventListener("beforeprint", () => {
  const want = printWant || (st.view === "year" ? "year" : "grid");
  if (st.view !== want) { printView = st.view; st.view = want; bar(); renderBody(); }
  document.documentElement.classList.toggle("p-year", want === "year");
  const mo = DATA.months[st.m - 1], li = a => `<ul>${a.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  $("printx").innerHTML = want === "year" ? "" : `<div><h3>${st.m}월 포인트</h3><p>${esc(mo.note)}</p></div><div><h3>프로모션 아이디어</h3>${li(mo.promo)}</div><div><h3>미리 준비하기</h3>${li(mo.prep)}</div>`;
});
addEventListener("afterprint", () => {
  printWant = null; document.documentElement.classList.remove("p-year");
  if (printView) { st.view = printView; printView = null; bar(); renderBody(); }
});

/* ---------- 메모·체크 즉시 반영 ---------- */
const savePrefs = () => { syncIn(); persist(); };
function memoUI(id) {
  for (const b of $("body").querySelectorAll(`[data-id="${id}"]`)) {
    b.classList.toggle("memo", !!S.notes[id] && b.classList.contains("ev"));
    if (b.closest(".ld")) {
      let ms = b.querySelector(".ms");
      if (!S.notes[id]) { if (ms) ms.remove(); continue; }
      if (!ms) { ms = document.createElement("span"); ms.className = "ms"; b.append(ms); }
      ms.textContent = "✎ " + S.notes[id];
    }
  }
}
document.addEventListener("input", ev => {
  const t = ev.target;
  if (!t.dataset || !t.dataset.memo) return;
  const id = t.dataset.memo, sv = t.closest(".mtool")?.querySelector(".saved");
  if (!memoT || memoId !== id) { if (memoT) flush(); syncIn(); }
  memoId = id;
  if (t.value.trim()) S.notes[id] = t.value; else delete S.notes[id];
  if (sv) sv.textContent = "입력 중…";
  clearTimeout(memoT);
  memoT = setTimeout(() => { syncIn(); memoT = null; const ok = persist(); if (sv) sv.textContent = ok ? "저장됨" : "저장 실패"; memoUI(id); }, 500);
});
document.addEventListener("change", ev => {
  const t = ev.target;
  if (t.dataset && t.dataset.chk) {
    syncIn();
    if (t.checked) S.chk[t.dataset.chk] = 1; else delete S.chk[t.dataset.chk];
    persist();
    const card = t.closest(".ck");
    if (card) { const all = [...card.querySelectorAll("[data-chk]")]; card.querySelector("[data-prog]").textContent = `${all.filter(x => x.checked).length}/${all.length}`; }
  } else if (t.id === "uo") { st.uo = t.checked; renderBody(); }
  else if (t.id === "br") { S.br = t.value; savePrefs(); render(); }
  else if (t.id === "file") { const f = t.files[0]; t.value = ""; restore(f); }
});
// 입력 중인 메모가 있을 때만 즉시 저장 (다른 탭의 저장을 덮어쓰지 않도록)
function flush() { if (memoT) { syncIn(); clearTimeout(memoT); memoT = null; persist(); } }
addEventListener("pagehide", flush);
// 다른 탭·창의 최신 메모·체크·내 일정을 이 탭에도 반영 (입력 중인 메모는 유지)
const typingMemo = () => !!(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.memo);
function refreshFromStore() {
  if (!syncIn()) return;
  build();
  if (st.sel && !EVM.has(st.sel)) st.sel = null;
  if (!typingMemo()) render();
}
addEventListener("storage", ev => { if (ev.key === KEY && ev.newValue) refreshFromStore(); });

/* ---------- 클릭 ---------- */
document.addEventListener("click", ev => {
  if (!ev.target.closest(".srch")) $("res").hidden = true;
  const t = ev.target.closest("[data-close],[data-cmd],[data-fc],[data-act],[data-add],[data-m],[data-g],[data-u],[data-ing],[data-id]");
  if (!t) return;
  const ds = t.dataset;
  if (ds.close !== undefined) { closeDlg(t.closest("dialog")); return; }
  if (ds.cmd) { cmd(ds.cmd); return; }
  if (ds.fc) {
    const k = ds.fc;
    if (k === "all") st.on = CATS.every(([c]) => st.on.has(c)) ? new Set() : new Set(CATS.map(c => c[0]));
    else if (st.on.has(k)) st.on.delete(k); else st.on.add(k);
    S.on = [...st.on]; savePrefs(); render(); return;
  }
  if (ds.act) { act(ds.act); return; }
  if (ds.add) { openForm(null, ds.add); return; }
  if (ds.m) { go(+ds.m); if (t.closest(".ib")) $("cal").scrollIntoView({ behavior: smooth(), block: "start" }); return; }
  if (ds.g) { st.g = ds.g; renderBody(); return; }
  if (ds.u) { st.u = ds.u; renderBody(); return; }
  if (ds.ing) { $("res").hidden = true; st.ing = +ds.ing; st.det = "ing"; setHash(); render(); showDetail(); return; }
  if (ds.id) { $("res").hidden = true; pick(ds.id, !!ds.go); }
});
function act(a) {
  const e = EVM.get(st.sel); if (!e) return;
  if (a === "done") {
    syncIn();
    if (S.done[e.id]) delete S.done[e.id]; else S.done[e.id] = 1;
    persist(); render();
    const b = document.querySelector('[data-act="done"]'); if (b) b.focus({ preventScroll: true });
  } else if (a === "ics1") download(ics([e], "오르노 2027"), `${e.t.replace(/[\\/:*?"<>|]/g, "").trim() || "오르노_일정"}.ics`, "text/calendar;charset=utf-8");
  else if (a === "copy") {
    const url = location.href.split("#")[0] + "#" + e.id;
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast("이 일정 링크를 복사했어요."), () => { window.prompt("링크를 복사하세요", url); });
  } else if (a === "edit") { if ($("sheet").open) $("sheet").close(); openForm(e); }
}

/* ---------- 검색 ---------- */
function search() {
  const q = $("q").value.trim().toLowerCase(), r = $("res");
  if (!q) { r.hidden = true; return; }
  const hits = EV.filter(e => [e.t, e.d, e.tip, CN[e.c], e.near, S.notes[e.id]].filter(Boolean).join(" ").toLowerCase().includes(q)).sort(sortEv).slice(0, 30);
  const ih = IG.filter(g => [g.n, ...g.idea, ...g.use].join(" ").toLowerCase().includes(q)).slice(0, 12);
  r.innerHTML = ih.map(g => `<button type="button" data-ing="${g.id}"><time>제철 ${runTxt(g.m)}</time><span>${esc(g.n)}${g.used ? " ●" : ""}</span></button>`).join("") +
    hits.map(e => `<button type="button" data-id="${e.id}" data-go="1"><time>${esc(fmtS(e.s))}</time><span><i class="sw c-${e.c}"></i> ${esc(e.t)}${S.notes[e.id] && S.notes[e.id].toLowerCase().includes(q) ? " <small>메모</small>" : ""}</span></button>`).join("") ||
    `<p>‘${esc(q)}’ 검색 결과가 없어요.</p>`;
  r.hidden = false;
}
$("q").addEventListener("input", search);
$("q").addEventListener("focus", () => { if ($("q").value.trim()) search(); });
$("q").addEventListener("keydown", ev => {
  const first = $("res").querySelector("button");
  if (ev.key === "ArrowDown" && first && !$("res").hidden) { ev.preventDefault(); first.focus(); }
  else if (ev.key === "Enter" && first && !$("res").hidden) { ev.preventDefault(); first.click(); }
  else if (ev.key === "Escape") { if ($("q").value) { $("q").value = ""; search(); } else $("q").blur(); }
});
$("res").addEventListener("keydown", ev => {
  const bs = [...$("res").querySelectorAll("button")], i = bs.indexOf(document.activeElement);
  if (ev.key === "ArrowDown") { ev.preventDefault(); bs[Math.min(i + 1, bs.length - 1)]?.focus(); }
  else if (ev.key === "ArrowUp") { ev.preventDefault(); if (i <= 0) $("q").focus(); else bs[i - 1].focus(); }
  else if (ev.key === "Escape") { $("res").hidden = true; $("q").focus(); }
});

/* ---------- 조작 ---------- */
$("prev").addEventListener("click", () => go(st.m - 1));
$("next").addEventListener("click", () => go(st.m + 1));
$("dprev").addEventListener("click", () => go(st.m - 1));
$("dnext").addEventListener("click", () => go(st.m + 1));
$("today").addEventListener("click", goToday);
$("dtoday").addEventListener("click", goToday);
$("add").addEventListener("click", () => openForm());
$("dadd").addEventListener("click", () => openForm());
$("dmon").addEventListener("click", () => $("cal").scrollIntoView({ behavior: smooth(), block: "start" }));
for (const [id, v] of VBTN) $(id).addEventListener("click", () => { st.view = S.view = v; savePrefs(); render(); });
$("menu").addEventListener("beforetoggle", ev => {
  if (ev.newState !== "open") return;
  const r = $("more").getBoundingClientRect(), m = $("menu");
  m.style.top = `${Math.round(Math.min(r.bottom + 6, innerHeight - 330))}px`;
  m.style.right = `${Math.max(8, Math.round(innerWidth - r.right))}px`;
});
const THEMES = ["auto", "light", "dark"], TL = { auto: "자동", light: "라이트", dark: "다크" };
function applyTheme() {
  if (S.theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = S.theme;
  $("theme").textContent = `화면 ${TL[S.theme]}`;
  $("theme").setAttribute("aria-label", `화면 모드 ${TL[S.theme]}. 누르면 바뀌어요`);
}
$("theme").addEventListener("click", () => { S.theme = THEMES[(THEMES.indexOf(S.theme) + 1) % 3]; savePrefs(); applyTheme(); });

document.addEventListener("keydown", ev => {
  if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing) return;
  if (!(ev.target instanceof Element) || ev.target.closest("input,textarea,select,[contenteditable],.res,.menu") || document.querySelector("dialog[open]")) return;
  const k = ev.code;
  if (k === "ArrowLeft") go(st.m - 1);
  else if (k === "ArrowRight") go(st.m + 1);
  else if (k === "KeyT") goToday();
  else if (k === "KeyN") { ev.preventDefault(); openForm(); }
  else if (k === "Slash") { ev.preventDefault(); $("q").focus(); }
});

// 휴대폰: 달력·목록을 좌우로 밀어 달 넘기기
let sw = null;
$("body").addEventListener("touchstart", ev => { sw = st.view === "season" || st.view === "year" || ev.touches.length > 1 ? null : [ev.touches[0].clientX, ev.touches[0].clientY, Date.now()]; }, { passive: true });
$("body").addEventListener("touchend", ev => {
  if (!sw) return;
  const t = ev.changedTouches[0], dx = t.clientX - sw[0], dy = t.clientY - sw[1], ms = Date.now() - sw[2]; sw = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6 && ms < 800) go(st.m + (dx < 0 ? 1 : -1));
}, { passive: true });

addEventListener("hashchange", () => {
  const h = location.hash.slice(1);
  if (/^m\d{1,2}$/.test(h)) { const m = +h.slice(1); if (m >= 1 && m <= 12 && m !== st.m) go(m); }
  else if (EVM.has(h) && h !== st.sel) pick(h, true);
});
wide.addEventListener("change", () => { if (sideDet() && $("sheet").open && sheetMode === "det") $("sheet").close(); render(); });
const checkDay = () => { const t = localISO(); if (t !== TODAY) { TODAY = t; if (!typingMemo()) render(); } };
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { flush(); return; }
  refreshFromStore(); checkDay();
});
setInterval(checkDay, 60000); // 켜 둔 채 자정을 넘기면 '오늘' 갱신
if ("ResizeObserver" in window) new ResizeObserver(() => document.documentElement.style.setProperty("--barh", $("bar").offsetHeight + "px")).observe($("bar"));

/* ---------- 시작 ---------- */
build(); applyTheme(); ideas();
const idd = $("ideas");
idd.open = S.ideas ?? innerWidth >= 720;
idd.addEventListener("toggle", () => { if (S.ideas !== idd.open) { S.ideas = idd.open; savePrefs(); } });
let openDet = false;
{
  // 공유용 링크: ?view=year 로 열면 연간표부터 (본사 공유용)
  const qv = new URLSearchParams(location.search).get("view");
  if (VIEWS.includes(qv)) st.view = qv;
  const h = location.hash.slice(1);
  if (/^m\d{1,2}$/.test(h) && +h.slice(1) >= 1 && +h.slice(1) <= 12) st.m = +h.slice(1);
  else if (EVM.has(h)) { const e = EVM.get(h); st.m = +e.s.slice(5, 7); st.sel = h; openDet = true; }
  else if (in27()) st.m = +TODAY.slice(5, 7);
}
setHash(); render();
if (openDet) showDetail();
const cur = document.querySelector('.rib [aria-current="true"]');
if (cur && st.m > 1) $("rib").scrollLeft = cur.offsetLeft - ($("rib").clientWidth - cur.offsetWidth) / 2;
})();
