/* 오르노 출퇴근 관리 — 본사 화면
   탭: 오늘 · 월별 · 확인할 것 · 직원 · 기기. 칸이나 줄을 누르면 하루 상세(사진·시각 고치기·취소·기록 추가·이력).
   로그인은 캘린더 관리자 코드. 토큰은 이 기기에 7일 보관. 사진은 화면에 보일 때만 받아 온다. */
(function () {
  "use strict";
  var API = "https://horno-calendar-api.netlify.app/att";
  var AKEY = "horno-att.admin";
  var KIOSK_URL = "https://sjs9691-code.github.io/horno-calendar/kiosk/";
  var BR = { mapo: "마포본점", hapjeong: "합정점", mokdong: "목동점", sinyongsan: "신용산점", seoulstation: "서울역점", seongsu: "성수점", magok: "마곡점" };
  var BIDS = Object.keys(BR);
  var STALE_MS = 3 * 3600e3;
  var ST = { ok: "정상", open: "근무 중", noout: "퇴근 누락", noin: "출근 누락" };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

  var A = null; try { A = JSON.parse(localStorage.getItem(AKEY) || "null"); } catch (e) {}
  if (A && !(A.exp > Date.now())) A = null;
  var tab = "today", T = null, M = null, I = null, D = null, STAFF = [], sb = "mapo";
  var photos = new Map();

  /* ---------- 시간 (한국 시각) ---------- */
  var KST = 9 * 3600e3, DOW = "일월화수목금토";
  function kd(ms) { return new Date(ms + KST).toISOString().slice(0, 10); }
  function hm(ms) { return new Date(ms + KST).toISOString().slice(11, 16); }
  function dowOf(date) { return new Date(date + "T00:00:00Z").getUTCDay(); }
  function md(date) { return +date.slice(5, 7) + "월 " + +date.slice(8) + "일 (" + DOW[dowOf(date)] + ")"; }
  function addDays(d, n) { return new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
  function toMs(date, hhmm) { var p = hhmm.split(":"); return Date.parse(date + "T00:00:00Z") + (+p[0] * 60 + +p[1]) * 60e3 - KST; }
  function hrs(min) { return String(Math.round(min / 6) / 10); }
  function dur(min) { var h = Math.floor(min / 60), m = min % 60; return h ? h + "시간" + (m ? " " + m + "분" : "") : m + "분"; }
  function ago(ms) {
    if (!ms) return "접속 기록 없음";
    var m = Math.floor((Date.now() - ms) / 60e3);
    if (m < 1) return "방금 접속"; if (m < 60) return m + "분 전 접속";
    var h = Math.floor(m / 60); return h < 24 ? h + "시간 전 접속" : Math.floor(h / 24) + "일 전 접속";
  }
  function today() { return kd(Date.now()); }
  function monthNow() { return today().slice(0, 7); }

  /* ---------- 서버 ---------- */
  function api(a, body) {
    var o = { a: a }; for (var k in body || {}) o[k] = body[k];
    return fetch(API, { method: "POST", cache: "no-store", headers: Object.assign({ "content-type": "application/json" }, A ? { authorization: "Bearer " + A.token } : {}), body: JSON.stringify(o) })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (res.status === 401 && a !== "login") { logout(j.error || "다시 로그인해 주세요."); }
          if (!res.ok) { var e = new Error(j.error || "잠시 후 다시 해 주세요."); e.status = res.status; throw e; }
          return j;
        });
      }, function () { throw new Error("인터넷 연결을 확인해 주세요."); });
  }
  var toastT = 0;
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3200); }
  function oops(e) { if (e && e.status !== 401) toast(e.message || "잠시 후 다시 해 주세요."); }

  /* ---------- 로그인 ---------- */
  function logout(why) {
    A = null; localStorage.removeItem(AKEY); photos.clear();
    $("tabs").hidden = true; $("logout").hidden = true;
    document.querySelectorAll(".panel").forEach(function (p) { p.hidden = true; });
    $("login").hidden = false; $("lerr").textContent = why || ""; $("lcode").value = ""; $("lcode").focus();
  }
  $("lform").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = this.querySelector("button"), code = $("lcode").value.trim();
    if (!code) { $("lerr").textContent = "관리자 코드를 넣어 주세요."; return; }
    btn.disabled = true;
    api("login", { code: code }).then(function (r) {
      A = { token: r.token, exp: r.exp }; localStorage.setItem(AKEY, JSON.stringify(A)); start();
    }, function (e) { $("lerr").textContent = e.message; }).then(function () { btn.disabled = false; });
  });
  $("logout").addEventListener("click", function () { logout("로그아웃했어요."); });

  /* ---------- 탭 ---------- */
  function setTab(name, noLoad) {
    tab = name;
    document.querySelectorAll("#tabs [role=tab]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.tab === name)); });
    document.querySelectorAll(".panel").forEach(function (p) { p.hidden = p.id !== "p-" + name; });
    if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
    if (!noLoad) load(name);
  }
  $("tabs").addEventListener("click", function (ev) { var b = ev.target.closest("[role=tab]"); if (b) setTab(b.dataset.tab); });
  window.addEventListener("hashchange", function () {
    var h = location.hash.slice(1);
    if (A && h !== tab && ["today", "month", "issues", "staff", "devices"].indexOf(h) >= 0) setTab(h);
  });
  function load(name) {
    var f = { today: loadToday, month: loadMonth, issues: loadIssues, staff: loadStaff, devices: loadDevices }[name];
    return f ? f().catch(oops) : Promise.resolve();
  }

  /* ---------- 사진 (보일 때만 받아 오기) ---------- */
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); fillPhoto(e.target); } });
  }, { rootMargin: "200px" }) : null;
  function getPhoto(key) {
    if (!photos.has(key)) photos.set(key, api("photo", { key: key }).then(function (r) { return "data:image/jpeg;base64," + r.data; }, function (e) { photos.delete(key); throw e; }));
    return photos.get(key);
  }
  function fillPhoto(img) { getPhoto(img.dataset.ph).then(function (src) { img.src = src; }, function () { img.alt = "사진 없음"; img.classList.add("gone"); }); }
  function thumb(p, label) {
    if (!p || !p.ph) return '<span class="thumb" aria-hidden="true"></span>';
    return '<img class="thumb" data-ph="' + esc(p.ph) + '" data-cap="' + esc(label) + '" alt="' + esc(label) + ' 사진">';
  }
  function hydrate(root) { root.querySelectorAll("img[data-ph]:not([src])").forEach(function (img) { if (io) io.observe(img); else fillPhoto(img); }); }
  document.addEventListener("click", function (ev) {
    var img = ev.target.closest && ev.target.closest("img.thumb[data-ph]");
    if (!img || !(img.closest(".dlg") || img.closest("#ilist"))) return;
    ev.stopPropagation();
    getPhoto(img.dataset.ph).then(function (src) {
      var big = new Image(); big.src = src; big.alt = img.dataset.cap + " 사진";
      $("pvb").replaceChildren(big); $("pvt").textContent = img.dataset.cap; $("pv").showModal(); $("pv").focus();
    }, oops);
  });

  function tags(p) {
    if (!p) return "";
    var t = "";
    if (p.off) t += ' <span class="tag off" title="인터넷이 끊겨 기기 시각으로 기록">오프라인</span>';
    if (p.moved) t += ' <span class="tag" title="' + esc(p.note) + '">고침</span>';
    else if (p.fix) t += ' <span class="tag" title="' + esc(p.note) + '">추가</span>';
    else if (!p.face) t += ' <span class="tag" title="얼굴 확인 없이 이름과 사진으로 찍은 기록(얼굴 인식 제외 직원 등)">사진만</span>';
    return t;
  }
  function faceTag(s) {
    return s.nf ? '<span class="tag off">얼굴 인식 제외</span>' : s.fc ? '<span class="tag on">얼굴 등록 ✓</span>' : '<span class="tag bad">얼굴 미등록</span>';
  }
  function nameOf(id) { var s = STAFF.filter(function (x) { return x.id === id; })[0]; return s ? s.name : "(지워진 직원)"; }
  function mergeStaff(list) { var m = new Map(STAFF.map(function (s) { return [s.id, s]; })); list.forEach(function (s) { m.set(s.id, s); }); STAFF = Array.from(m.values()); }

  /* ---------- 오늘 ---------- */
  function loadToday(quiet) {
    if (!$("tdate").value) $("tdate").value = today();
    return api("today", { date: $("tdate").value }).then(function (r) { T = r; mergeStaff(r.staff); renderToday(); $("tupd").textContent = hm(Date.now()) + " 기준 · 1분마다 새로고침"; });
  }
  function stat(n, label, cls, go) {
    return go ? '<button class="stat ' + (cls || "") + '" type="button" data-go="' + go + '"><b>' + n + "</b><span>" + label + " →</span></button>"
      : '<div class="stat ' + (cls || "") + '"><b>' + n + "</b><span>" + label + "</span></div>";
  }
  function renderToday() {
    var isToday = T.date === today();
    var all = [].concat.apply([], T.branches.map(function (b) { return b.shifts; }));
    var working = all.filter(function (s) { return s.st === "open"; }).length;
    var came = new Set(all.filter(function (s) { return s.in && kd(s.in.t) === T.date; }).map(function (s) { return s.staff; })).size;
    var devs = [].concat.apply([], T.branches.map(function (b) { return b.devices; }));
    var stale = devs.filter(function (d) { return !d.seen || T.now - d.seen > STALE_MS; }).length;
    var iss = issueCount(I);
    $("tstats").innerHTML = stat(working, isToday ? "지금 근무 중" : "그날 근무 중이던 사람") + stat(came, isToday ? "오늘 출근" : "그날 출근")
      + stat(iss, "이번 달 확인할 것", iss ? "warn" : "", "issues") + stat(stale, "3시간 넘게 연락 없는 기기", stale ? "warn" : "", "devices");
    var staffOf = function (b) { return STAFF.filter(function (s) { return s.b === b && s.on; }).length; };
    var blank = T.branches.filter(function (b) { return !b.shifts.length && !b.devices.length && !staffOf(b.b); });
    $("tlist").innerHTML = T.branches.filter(function (b) { return blank.indexOf(b) < 0; }).map(function (b) {
      var sh = b.shifts.slice().sort(function (x, y) { return (x.st === "open" ? 0 : 1) - (y.st === "open" ? 0 : 1) || ((x.in || x.out).t - (y.in || y.out).t); });
      var on = sh.filter(function (s) { return s.st === "open"; }).length;
      var last = b.devices.reduce(function (m, d) { return Math.max(m, d.seen || 0); }, 0);
      var dv = !b.devices.length ? '<span class="dv bad">연결된 매장 기기 없음</span>'
        : '<span class="dv' + (T.now - last > STALE_MS ? " bad" : " mut") + '">기기 ' + b.devices.length + "대 · " + ago(last) + "</span>";
      return '<div class="br"><div class="br-h"><h2>' + b.branch + '</h2><span class="mut">근무 중 ' + on + " · 기록 " + sh.length + "건</span>" + dv + "</div>"
        + (sh.length ? sh.map(function (s) { return rowHTML(b.b, s); }).join("") : '<p class="none">이날 기록이 없어요.</p>') + "</div>";
    }).join("") + (blank.length ? '<p class="mut sm blank">아직 직원·기기를 등록하지 않은 지점: ' + blank.map(function (b) { return b.branch; }).join(", ")
      + ' — <button class="linkbtn" type="button" data-go="staff">직원 넣기</button> · <button class="linkbtn" type="button" data-go="devices">기기 연결</button></p>' : "");
    hydrate($("tlist"));
  }
  function rowHTML(b, s) {
    var nm = nameOf(s.staff);
    var du = s.st === "ok" ? dur(s.min) : '<span class="tag ' + (s.st === "open" ? "on" : "bad") + '">' + ST[s.st] + "</span>";
    var day = s.in && s.out && kd(s.out.t) !== kd(s.in.t) ? " <small>(다음 날)</small>" : "";
    return '<button class="row" type="button" data-b="' + b + '" data-staff="' + esc(s.staff) + '" data-date="' + s.date + '">'
      + '<span class="ph">' + thumb(s.in || s.out, nm + " " + (s.in ? "출근" : "퇴근")) + "</span>"
      + '<span class="nm">' + esc(nm) + "</span>"
      + '<span class="tm tin"><small>출근</small>' + (s.in ? hm(s.in.t) + tags(s.in) : "—") + "</span>"
      + '<span class="tm tout"><small>퇴근</small>' + (s.out ? hm(s.out.t) + day + tags(s.out) : "—") + "</span>"
      + '<span class="du">' + du + "</span></button>";
  }
  $("tlist").addEventListener("click", function (ev) {
    var r = ev.target.closest(".row"); if (r) return openDay(r.dataset.b, r.dataset.staff, r.dataset.date);
    var g = ev.target.closest("[data-go]"); if (g) setTab(g.dataset.go);
  });
  $("tstats").addEventListener("click", function (ev) { var b = ev.target.closest("[data-go]"); if (b) setTab(b.dataset.go); });
  $("tdate").addEventListener("change", function () { loadToday().catch(oops); });
  $("tprev").addEventListener("click", function () { $("tdate").value = addDays($("tdate").value || today(), -1); loadToday().catch(oops); });
  $("tnext").addEventListener("click", function () { $("tdate").value = addDays($("tdate").value || today(), 1); loadToday().catch(oops); });
  $("ttoday").addEventListener("click", function () { $("tdate").value = today(); loadToday().catch(oops); });

  /* ---------- 월별 ---------- */
  function monthDays(month) { var out = []; for (var d = month + "-01"; d.slice(0, 7) === month; d = addDays(d, 1)) out.push(d); return out; }
  function loadMonth() {
    return api("month", { b: $("mbr").value, month: $("mmon").value || monthNow() }).then(function (r) { M = r; mergeStaff(r.staff); renderMonth(); });
  }
  function byStaffDate(m) {
    var g = {};
    m.shifts.forEach(function (s) { ((g[s.staff] = g[s.staff] || {})[s.date] = g[s.staff][s.date] || []).push(s); });
    return g;
  }
  function renderMonth() {
    var days = monthDays(M.month), g = byStaffDate(M);
    var rows = M.staff.filter(function (s) { return s.on || g[s.id]; });
    if (!rows.length) { $("mwrap").innerHTML = '<p class="empty">' + M.branch + "에 등록된 직원이 없어요. 직원 탭에서 추가해 주세요.</p>"; return; }
    var td0 = today();
    var head = '<tr><th class="nm" scope="col">이름</th><th scope="col" class="sum">합계<small>시간</small></th><th scope="col" class="sum">일수</th><th scope="col" class="sum">누락</th>' + days.map(function (d) {
      var w = dowOf(d); return '<th scope="col" class="' + (w === 6 ? "sat" : w === 0 ? "sun" : "") + (d === td0 ? " now" : "") + '"' + (d === td0 ? ' aria-current="date"' : "") + ">" + +d.slice(8) + "<small>" + DOW[w] + "</small></th>";
    }).join("") + "</tr>";
    var body = rows.map(function (s) {
      var tot = 0, n = 0, bad = 0;
      var cells = days.map(function (d) {
        var list = (g[s.id] || {})[d] || [];
        if (!list.length) return '<td><button type="button" data-d="' + d + '" aria-label="' + esc(s.name) + " " + md(d) + ' 기록 없음"></button></td>';
        var mins = list.filter(function (x) { return x.st === "ok"; }).reduce(function (a, x) { return a + x.min; }, 0);
        var isBad = list.some(function (x) { return x.st === "noout" || x.st === "noin"; });
        var isOn = list.some(function (x) { return x.st === "open"; });
        tot += mins; if (mins) n++; if (isBad) bad++;
        var txt = isBad ? "누락" : isOn ? "근무" : hrs(mins);
        return '<td class="' + (isBad ? "bad" : isOn ? "on" : "v") + '"><button type="button" data-d="' + d + '" aria-label="' + esc(s.name) + " " + md(d) + " " + txt + '">' + txt + "</button></td>";
      }).join("");
      return '<tr class="' + (s.on ? "" : "off") + '" data-staff="' + esc(s.id) + '"><th class="nm" scope="row">' + esc(s.name) + (s.on ? "" : " (퇴사)") + "</th>"
        + '<td class="sum">' + hrs(tot) + '</td><td class="sum">' + n + '</td><td class="sum' + (bad ? " badn" : "") + '">' + (bad || "") + "</td>" + cells + "</tr>";
    }).join("");
    $("mwrap").innerHTML = '<table class="mtab"><caption class="sr">' + esc(M.branch + " " + M.month) + " 근무표</caption><thead>" + head + "</thead><tbody>" + body + "</tbody></table>";
  }
  $("mwrap").addEventListener("click", function (ev) { var b = ev.target.closest("button[data-d]"); if (b) openDay(M.b, b.closest("tr").dataset.staff, b.dataset.d); });
  $("mbr").addEventListener("change", function () { loadMonth().catch(oops); });
  $("mmon").addEventListener("change", function () { loadMonth().catch(oops); });
  $("mcsv").addEventListener("click", function () {
    if (!M) return;
    var q = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [["지점", "이름", "날짜", "요일", "출근", "퇴근", "근무(분)", "근무(시간)", "상태", "비고"].join(",")];
    var sh = M.shifts.slice().sort(function (a, b) { return nameOf(a.staff).localeCompare(nameOf(b.staff), "ko") || a.date.localeCompare(b.date); });
    sh.forEach(function (s) {
      var note = [s.in, s.out].filter(Boolean).map(function (p) { return p.off ? "오프라인 기록" : p.moved ? "시각 고침" + (p.note ? "(" + p.note + ")" : "") : p.fix ? "관리자 추가" + (p.note ? "(" + p.note + ")" : "") : ""; }).filter(Boolean).join(" / ");
      var outDate = s.out && s.in && kd(s.out.t) !== kd(s.in.t) ? "다음 날 " : "";
      lines.push([M.branch, nameOf(s.staff), s.date, DOW[dowOf(s.date)], s.in ? hm(s.in.t) : "", s.out ? outDate + hm(s.out.t) : "", s.st === "ok" ? s.min : "", s.st === "ok" ? hrs(s.min) : "", ST[s.st], note].map(q).join(","));
    });
    lines.push("");
    lines.push(["지점", "이름", "", "", "", "", "합계(분)", "합계(시간)", "근무일수", "누락"].join(","));
    var g = byStaffDate(M);
    M.staff.filter(function (s) { return g[s.id]; }).forEach(function (s) {
      var all = [].concat.apply([], Object.keys(g[s.id]).map(function (d) { return g[s.id][d]; }));
      var tot = all.filter(function (x) { return x.st === "ok"; }).reduce(function (a, x) { return a + x.min; }, 0);
      var n = Object.keys(g[s.id]).filter(function (d) { return g[s.id][d].some(function (x) { return x.st === "ok"; }); }).length;
      lines.push([M.branch, s.name, "", "", "", "", tot, hrs(tot), n, all.filter(function (x) { return x.st === "noout" || x.st === "noin"; }).length].map(q).join(","));
    });
    var blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "오르노_출퇴근_" + M.branch + "_" + M.month + ".csv";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  /* ---------- 확인할 것 ---------- */
  function loadIssues() {
    var mon = $("imon").value || monthNow();
    return api("issues", { month: mon }).then(function (r) { if (mon === monthNow()) { I = r; badge(); } renderIssues(r); });
  }
  function loadBadge() { return api("issues", { month: monthNow() }).then(function (r) { I = r; badge(); if (tab === "today" && T) renderToday(); }); }
  function issueCount(r) { return r ? r.items.length + (r.fails || []).length : 0; }
  function badge() { var n = issueCount(I); $("ibdg").hidden = !n; $("ibdg").textContent = n; }
  function failsHTML(fails) {
    if (!fails || !fails.length) return "";
    return '<h2 class="ish">얼굴 확인 실패 <small>' + fails.length + '건 · 기록되지 않은 시도예요. 대리 출근인지, 조명 문제인지 사진으로 확인해 주세요.</small></h2>'
      + fails.map(function (f) {
        var when = md(kd(f.t)).replace(/ \(.\)/, "") + " " + hm(f.t);
        var cap = f.branch + " " + when + " " + (f.kind === "in" ? "출근" : "퇴근") + " 시도";
        return '<div class="iss fail">' + thumb({ ph: f.ph }, cap)
          + '<div class="who"><b>' + esc(f.branch) + " · " + when + '</b><span class="tag bad">' + (f.kind === "in" ? "출근" : "퇴근") + (f.scan ? " 시도 · 얼굴 못 찾음" : " 시도 막힘") + "</span>"
          + (f.off ? '<span class="tag off">오프라인</span>' : "")
          + '<span class="mut">' + failWhy(f) + "</span></div></div>";
      }).join("");
  }
  var SCAN_WHY = { dark: "조명이 어두움", noface: "얼굴을 찾지 못함", multi: "여러 사람이 비침", far: "너무 멀리 있음", angle: "정면을 보지 않음", real: "진짜 얼굴 확인 점수가 낮음", blink: "눈 깜빡임을 못 봄", check: "얼굴 특징을 읽지 못함" };
  function failWhy(f) {
    var pct = function (v) { return Math.round(100 * v) + "%"; };
    if (f.scan) return "기기에서 시간 초과 · " + (SCAN_WHY[f.scan] || "확인 못 함") + (f.bright != null ? " (밝기 " + f.bright + "/255)" : "");
    if (f.why === "close") return "두 직원 사이에서 헷갈려 막음: " + esc(f.guessName || "?") + " " + pct(f.score) + ", 다음 직원 " + pct(f.second) + " (차이 12%p 이상이어야 기록)";
    if (f.guessName && f.score >= 0.3) return "가장 비슷한 직원: " + esc(f.guessName) + " " + pct(f.score) + (f.why ? " (기준 62%)" : "");
    return "등록된 직원 중 닮은 사람 없음";
  }
  function renderIssues(r) {
    if (!r.items.length && !(r.fails || []).length) { $("ilist").innerHTML = '<p class="ok-big">확인할 것이 없어요 ✓</p>'; return; }
    $("ilist").innerHTML = (r.items.length ? '<h2 class="ish">출퇴근 누락 <small>' + r.items.length + "건</small></h2>" : "") + r.items.map(function (s, i) {
      var noout = s.st === "noout", known = noout ? s.in : s.out;
      return '<div class="iss"><div class="who"><b>' + esc(s.name) + '</b><span class="mut">' + s.branch + " · " + md(s.date) + '</span><span class="tag bad">' + ST[s.st] + '</span><span class="mut">' + (noout ? "출근 " : "퇴근 ") + hm(known.t) + "</span></div>"
        + '<form data-i="' + i + '"><label class="sr" for="it' + i + '">' + (noout ? "퇴근" : "출근") + ' 시각</label><input type="time" id="it' + i + '" required>'
        + '<button class="btn sm pri" type="submit">' + (noout ? "퇴근" : "출근") + ' 시각 넣기</button><button class="btn sm" type="button" data-more>자세히</button></form></div>';
    }).join("") + failsHTML(r.fails);
    hydrate($("ilist"));
    $("ilist").onsubmit = function (ev) {
      ev.preventDefault();
      var f = ev.target, s = r.items[+f.dataset.i], v = f.querySelector("input").value;
      if (!v) return;
      var noout = s.st === "noout", base = noout ? s.in : s.out;
      var t = toMs(kd(base.t), v);
      if (noout && t <= base.t) t += 864e5;      // 출근보다 이른 시각이면 다음 날 새벽 퇴근
      if (!noout && t >= base.t) t -= 864e5;     // 퇴근보다 늦은 시각이면 전날 출근
      fixReq({ op: "add", b: s.b, staff: s.staff, kind: noout ? "out" : "in", t: t, note: (noout ? "퇴근" : "출근") + " 누락 보정" }).then(function () { toast("넣었어요."); loadIssues(); });
    };
    $("ilist").onclick = function (ev) { if (!ev.target.hasAttribute || !ev.target.hasAttribute("data-more")) return; var s = r.items[+ev.target.closest("form").dataset.i]; openDay(s.b, s.staff, s.date); };
  }
  $("imon").addEventListener("change", function () { loadIssues().catch(oops); });

  /* ---------- 하루 상세 ---------- */
  var DAY = null; // {b, staff, date}
  function fixReq(body) {
    if (body.target && body.staff == null && DAY) body.staff = DAY.staff;
    return api("fix", body).then(function (r) {
      // 다른 화면 숫자도 맞춘다
      if (T) loadToday().catch(oops);
      if (M && (!DAY || (M.b === body.b))) loadMonth().catch(oops);
      loadBadge().catch(oops);
      if (DAY && $("day").open) openDay(DAY.b, DAY.staff, DAY.date, true);
      return r;
    }, function (e) { oops(e); throw e; });
  }
  function openDay(b, staff, date, keep) {
    DAY = { b: b, staff: staff, date: date };
    var month = date.slice(0, 7);
    return api("month", { b: b, month: month }).then(function (m) {
      mergeStaff(m.staff);
      if (M && M.b === b && M.month === month) { M = m; if (tab === "month") renderMonth(); }
      var nm = nameOf(staff);
      var sh = m.shifts.filter(function (s) { return s.staff === staff && s.date === date; });
      var ids = new Set([].concat.apply([], sh.map(function (s) { return [s.in, s.out].filter(Boolean).map(function (p) { return p.id; }); })));
      var fixDate = function (f) {
        if (f.t) return kd(f.t);
        var m36 = /^([0-9a-z]{9})_s/.exec(f.target || "");
        return m36 ? kd(parseInt(m36[1], 36)) : null;
      };
      var hist = m.fixes.filter(function (f) { return (f.staff === staff && fixDate(f) === date) || ids.has("v_" + f.id) || ids.has("m_" + f.id); });
      $("dayt").textContent = nm + " · " + md(date);
      var punch = function (p, label) {
        return '<div class="pn" data-id="' + esc(p.id) + '" data-t="' + p.t + '">' + thumb(p, nm + " " + label + " " + hm(p.t))
          + '<div><p class="k">' + label + tags(p) + '</p><p class="t">' + hm(p.t) + (kd(p.t) !== date ? ' <small class="mut">' + md(kd(p.t)) + "</small>" : "") + "</p>"
          + (p.note ? '<p class="note">' + esc(p.note) + (p.moved && p.from ? " · 원래 " + hm(p.from) : "") + "</p>" : "")
          + '<div class="acts"><button class="btn sm" type="button" data-act="move">시각 고치기</button><button class="btn sm danger" type="button" data-act="void">이 기록 취소</button></div></div></div>';
      };
      var html = sh.length ? sh.map(function (s) {
        return '<p class="sum-line">' + (s.st === "ok" ? "근무 " + dur(s.min) : '<span class="tag ' + (s.st === "open" ? "on" : "bad") + '">' + ST[s.st] + "</span>") + "</p>"
          + (s.in ? punch(s.in, "출근") : "") + (s.out ? punch(s.out, "퇴근") : "");
      }).join("") : '<p class="mut">이날 기록이 없어요.</p>';
      var lastSt = sh.length ? sh[sh.length - 1].st : "";
      var wantOut = lastSt === "open" || lastSt === "noout";
      html += '<form class="add" id="addf"><h3>기록 추가</h3>'
        + '<label class="sr" for="ak">종류</label><select id="ak"><option value="in">출근</option><option value="out"' + (wantOut ? " selected" : "") + ">퇴근</option></select>"
        + '<label class="sr" for="ad">날짜</label><input type="date" id="ad" value="' + date + '">'
        + '<label class="sr" for="at">시각</label><input type="time" id="at" required>'
        + '<label class="sr" for="an">메모</label><input type="text" id="an" maxlength="200" placeholder="메모 (예: 점장 확인)">'
        + '<button class="btn sm pri" type="submit">추가</button></form>';
      if (hist.length) html += '<div><p class="k mut">수정 이력</p><ul class="hist">' + hist.map(function (f) {
        var when = new Date(f.at + KST).toISOString().slice(5, 16).replace("T", " ").replace("-", "/");
        var what = f.op === "add" ? (f.kind === "in" ? "출근" : "퇴근") + " " + hm(f.t) + " 추가" : f.op === "move" ? "시각을 " + hm(f.t) + "(으)로 고침" : "기록 취소";
        return "<li>" + when + " · " + esc(f.by || "관리자") + " · " + what + (f.note ? " — " + esc(f.note) : "") + "</li>";
      }).join("") + "</ul></div>";
      $("dayc").innerHTML = html;
      hydrate($("dayc"));
      // 얼굴로 찍은 기록은 일치도를 붙인다
      var faceIds = [].concat.apply([], sh.map(function (s) { return [s.in, s.out]; })).filter(function (p) { return p && p.face && /^[0-9a-z]{9}_s/.test(p.id); }).map(function (p) { return p.id; });
      if (faceIds.length) api("punch.info", { b: b, ids: faceIds }).then(function (r) {
        faceIds.forEach(function (id) {
          var v = r.info[id], el = $("dayc").querySelector('.pn[data-id="' + id + '"] .t');
          if (v && v.score != null && el) el.insertAdjacentHTML("afterend", '<p class="note">얼굴 일치 ' + Math.round(100 * v.score) + "%</p>");
        });
      }, function () {});
      if (!$("day").open) { $("day").showModal(); $("day").focus(); }
    }).catch(oops);
  }
  $("dayc").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-act]"); if (!b || !DAY) return;
    var pn = b.closest(".pn"), id = pn.dataset.id, t = +pn.dataset.t;
    if (b.dataset.act === "void") {
      if (confirm("이 기록을 취소할까요? 사진과 원래 기록은 수정 이력으로 남아요.")) fixReq({ op: "void", b: DAY.b, target: id, tm: t }).then(function () { toast("취소했어요."); }, function () {});
    } else if (b.dataset.act === "move") {
      var acts = b.parentNode;
      acts.innerHTML = '<label class="sr" for="mv">새 시각</label><input type="time" id="mv" value="' + hm(t) + '"><input type="text" id="mvn" maxlength="200" placeholder="고친 이유 (선택)"><button class="btn sm pri" type="button" data-act="save">저장</button>';
      $("mv").focus();
    } else if (b.dataset.act === "save") {
      var v = $("mv").value; if (!v) return;
      fixReq({ op: "move", b: DAY.b, target: id, tm: t, t: toMs(kd(t), v), note: $("mvn").value.trim() }).then(function () { toast("고쳤어요."); }, function () {});
    }
  });
  $("dayc").addEventListener("submit", function (ev) {
    ev.preventDefault(); if (!DAY) return;
    var d = $("ad").value, v = $("at").value; if (!d || !v) return;
    fixReq({ op: "add", b: DAY.b, staff: DAY.staff, kind: $("ak").value, t: toMs(d, v), note: $("an").value.trim() }).then(function () { toast("추가했어요."); }, function () {});
  });

  /* ---------- 직원 ---------- */
  function loadStaff() { return api("today", { date: today() }).then(function (r) { STAFF = r.staff; renderStaff(); }); }
  function renderStaff() {
    $("sbr").innerHTML = BIDS.map(function (b) {
      var n = STAFF.filter(function (s) { return s.b === b && s.on; }).length;
      return '<button type="button" data-b="' + b + '" aria-pressed="' + (b === sb) + '">' + BR[b] + "<small>" + n + "</small></button>";
    }).join("");
    var list = STAFF.filter(function (s) { return s.b === sb; }).sort(function (a, b) { return a.name.localeCompare(b.name, "ko"); });
    var on = list.filter(function (s) { return s.on; }), off = list.filter(function (s) { return !s.on; });
    var row = function (s) {
      return '<div class="st' + (s.on ? "" : " out") + '" data-id="' + esc(s.id) + '"><span class="n">' + esc(s.name) + " " + (s.on ? faceTag(s) : "") + "</span>"
        + (s.on && s.fc ? '<button class="btn sm" type="button" data-s="fdel">얼굴 삭제</button>' : "")
        + (s.on ? (s.nf ? '<button class="btn sm" type="button" data-s="face">제외 풀기</button>' : '<button class="btn sm" type="button" data-s="noface">얼굴 인식 제외</button>') : "")
        + '<button class="btn sm" type="button" data-s="rename">이름 바꾸기</button>'
        + (s.on ? '<button class="btn sm danger" type="button" data-s="off">퇴사 처리</button>' : '<button class="btn sm" type="button" data-s="on">복귀</button>') + "</div>";
    };
    var unreg = on.filter(function (s) { return !s.fc && !s.nf; }).length;
    $("slist").innerHTML = (unreg ? '<p class="note-box">얼굴 미등록 <b>' + unreg + "명</b> — 등록 전에는 출퇴근을 찍을 수 없어요. 매장 태블릿에서 지점 이름을 3초 누르고 <b>직원 얼굴 등록</b>을 해 주세요(점장 번호는 기기 탭에서 정해요).</p>" : "")
      + (on.length ? on.map(row).join("") : '<p class="empty">' + BR[sb] + " 직원이 아직 없어요. 오른쪽에서 추가해 주세요.</p>")
      + (off.length ? '<details class="gone"><summary>퇴사 처리한 직원 ' + off.length + "명</summary>" + off.map(row).join("") + "</details>" : "");
  }
  $("sbr").addEventListener("click", function (ev) { var b = ev.target.closest("[data-b]"); if (b) { sb = b.dataset.b; renderStaff(); } });
  $("slist").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-s]"); if (!b) return;
    var s = STAFF.filter(function (x) { return x.id === b.closest(".st").dataset.id; })[0]; if (!s) return;
    var body = { id: s.id, b: s.b, name: s.name, on: s.on, nf: !!s.nf }, act = b.dataset.s;
    if (act === "fdel") {
      if (!confirm(s.name + " 님의 얼굴 등록을 지울까요? 다시 등록하기 전에는 출퇴근을 찍을 수 없어요.")) return;
      return api("face.del", { id: s.id }).then(function (r) { STAFF = r.staff; renderStaff(); toast("얼굴 등록을 지웠어요."); }, oops);
    }
    if (act === "rename") { var n = prompt("새 이름", s.name); if (!n || n.trim() === s.name) return; body.name = n.trim(); }
    else if (act === "off") { if (!confirm(s.name + " 님을 퇴사 처리할까요? 매장 화면 명단에서 빠지고 얼굴 등록은 바로 지워져요. 지난 기록은 그대로 남아요.")) return; body.on = false; }
    else if (act === "noface") { if (!confirm(s.name + " 님을 얼굴 인식 제외로 바꿀까요?\n얼굴 인식 동의를 거부한 직원에게만 쓰세요. 등록된 얼굴은 바로 지워지고, 매장에서 이름을 눌러 사진으로 찍게 돼요.")) return; body.nf = true; }
    else if (act === "face") { body.nf = false; }
    else body.on = true;
    api("staff.save", body).then(function (r) { STAFF = r.staff; renderStaff(); toast(act === "face" ? "제외를 풀었어요. 매장에서 얼굴을 등록해 주세요." : "바꿨어요."); }, oops);
  });
  $("sform").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var names = $("snames").value.split(/\n/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!names.length) { $("serr").textContent = "이름을 적어 주세요."; return; }
    $("serr").textContent = "";
    api("staff.add", { b: sb, names: names }).then(function (r) {
      STAFF = r.staff; renderStaff(); $("snames").value = "";
      toast(BR[sb] + "에 " + r.added.length + "명 추가했어요." + (r.skipped.length ? " 이미 있는 이름: " + r.skipped.join(", ") : ""));
    }, function (e) { $("serr").textContent = e.message; });
  });

  /* ---------- 기기 ---------- */
  var PINS = {};
  function loadDevices() { return api("devices", {}).then(function (r) { D = r.devices; PINS = r.pins || {}; renderDevices(); }); }
  function renderDevices() {
    var now = Date.now();
    $("dlist").innerHTML = BIDS.map(function (b) {
      var ds = D.filter(function (d) { return d.b === b; });
      return '<div class="dbr"><div class="dbr-h"><h2>' + BR[b] + '</h2><span class="mut sm">' + (ds.length ? "기기 " + ds.length + "대" : "연결된 기기 없음") + " · 점장 번호 " + (PINS[b] ? "설정됨" : '<span class="r">없음</span>') + "</span>"
        + '<button class="btn sm" type="button" data-pin="' + b + '">' + (PINS[b] ? "점장 번호 바꾸기" : "점장 번호 정하기") + "</button>"
        + '<button class="btn sm pri" type="button" data-pair="' + b + '">연결 코드 만들기</button></div>'
        + ds.map(function (d) {
          var stale = !d.seen || now - d.seen > STALE_MS;
          return '<div class="dev"><b>' + esc(d.label) + '</b><span class="mut">' + md(kd(d.at)).replace(/ \(.\)/, "") + ' 연결</span><span class="' + (stale ? "dv bad" : "mut") + '">' + ago(d.seen) + '</span><button class="btn sm danger" type="button" data-off="' + esc(d.id) + '">연결 해제</button></div>';
        }).join("") + "</div>";
    }).join("");
  }
  var pcT = 0;
  $("dlist").addEventListener("click", function (ev) {
    var p = ev.target.closest("[data-pair]"), o = ev.target.closest("[data-off]"), pn = ev.target.closest("[data-pin]");
    if (p) api("pair.new", { b: p.dataset.pair }).then(showCode, oops);
    if (o && confirm("이 기기 연결을 해제할까요? 그 기기에서는 더 이상 출퇴근을 찍을 수 없어요.")) api("dev.off", { id: o.dataset.off }).then(function (r) { D = r.devices; PINS = r.pins || PINS; renderDevices(); toast("연결을 해제했어요."); }, oops);
    if (pn) {
      var v = prompt(BR[pn.dataset.pin] + " 점장 번호(숫자 4~6자리)\n매장 태블릿에서 직원 얼굴을 등록할 때 써요. 점장에게만 알려 주세요.");
      if (v == null) return;
      if (!/^\d{4,6}$/.test(v.trim())) return toast("숫자 4~6자리로 정해 주세요.");
      api("pin.set", { b: pn.dataset.pin, pin: v.trim() }).then(function (r) { PINS = r.pins || PINS; renderDevices(); toast("점장 번호를 정했어요."); }, oops);
    }
  });
  function showCode(r) {
    $("pct").textContent = r.branch + " 연결 코드";
    $("pcc").textContent = r.code.slice(0, 3) + " " + r.code.slice(3);
    var text = "[오르노 출퇴근] " + r.branch + " 매장 기기 연결 코드: " + r.code + " (10분 안에 입력)\n매장 기기에서 " + KIOSK_URL + " 를 열고 코드를 넣어 주세요.";
    $("pccopy").onclick = function () {
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast("복사했어요. 점장에게 문자로 보내 주세요."); }, function () { prompt("아래 문구를 복사해 주세요.", text); });
    };
    clearInterval(pcT);
    var tick = function () {
      var left = Math.max(0, Math.round((r.exp - Date.now()) / 1000));
      $("pcl").textContent = left ? "점장이 매장 기기에서 넣으면 돼요 · " + Math.floor(left / 60) + ":" + ("0" + left % 60).slice(-2) + " 남음" : "시간이 지났어요. 새 코드를 만들어 주세요.";
      $("pcc").style.opacity = left ? 1 : .35; $("pccopy").disabled = !left;
      if (!left) clearInterval(pcT);
    };
    tick(); pcT = setInterval(tick, 1000);
    $("pc").showModal(); $("pc").focus();
  }
  $("pc").addEventListener("close", function () { clearInterval(pcT); loadDevices().catch(oops); });

  /* ---------- 대화상자 공통 ---------- */
  document.querySelectorAll(".dlg").forEach(function (d) {
    d.addEventListener("click", function (ev) { if (ev.target === d || ev.target.closest("[data-close]")) d.close(); });
  });
  $("day").addEventListener("close", function () { DAY = null; });

  /* ---------- 시작 ---------- */
  function start() {
    $("login").hidden = true; $("tabs").hidden = false; $("logout").hidden = false;
    $("tdate").value = today(); $("mmon").value = monthNow(); $("imon").value = monthNow();
    $("mbr").innerHTML = BIDS.map(function (b) { return '<option value="' + b + '">' + BR[b] + "</option>"; }).join("");
    var h = location.hash.slice(1);
    setTab(["today", "month", "issues", "staff", "devices"].indexOf(h) >= 0 ? h : "today");
    loadBadge().catch(oops);
  }
  setInterval(function () {
    if (!A || document.visibilityState !== "visible" || $("day").open) return;
    if (tab === "today" && $("tdate").value === today()) loadToday().catch(function () {});
    if (tab === "devices" && !$("pc").open) loadDevices().catch(function () {});
  }, 60e3);
  document.addEventListener("visibilitychange", function () { if (A && document.visibilityState === "visible" && tab === "today") loadToday().catch(function () {}); });

  if (A) start(); else logout("");
})();
