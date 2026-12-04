/* 오르노 출퇴근 — 매장 기기 화면
   흐름: 연결(6자리) → 명단 → 이름 누르기 → 출근/퇴근 → 3·2·1 촬영 → 완료(5초, 잘못 찍었어요)
   인터넷이 끊기면 기기에 쌓아 두고(최대 30건) 연결되면 차례로 보낸다. 시각은 서버가 정한다(오프라인 기록만 기기 시각). */
(function () {
  "use strict";
  var API = "https://horno-calendar-api.netlify.app/att";
  var KEY = "horno-kiosk.v1", QKEY = "horno-kiosk.q", QMAX = 30;
  var REFRESH_MS = 10 * 60e3, IDLE_MS = 20e3, DONE_MS = 5e3, DARK = 40;
  var $ = function (id) { return document.getElementById(id); };

  function load(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 공간 부족: 큐가 너무 크면 오래된 것부터 버린다 */ if (k === QKEY && v.length > 1) { v.shift(); save(k, v); } } }
  var S = load(KEY);          // {token, b, branch}
  var Q = load(QKEY) || [];   // 보내지 못한 기록 [{staff, kind, photo, q, dt, name}]
  var R = null;               // 마지막 명단 {branch, staff:[{id,name,since}], now}
  var skew = 0;               // 서버 시각 - 기기 시각

  /* ---------- 서버 ---------- */
  var TIMEOUT_MS = 15e3; // 반쯤 끊긴 연결에서 화면이 멈추지 않게. 시간 초과는 인터넷 끊김처럼 기기에 보관한다(같은 요청 id라 다시 보내도 1건)
  function api(a, body) {
    var o = { a: a };
    for (var k in body) o[k] = body[k];
    var ctl = window.AbortController ? new AbortController() : null, to = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : 0;
    return fetch(API, { method: "POST", headers: Object.assign({ "content-type": "application/json" }, S && S.token ? { authorization: "Bearer " + S.token } : {}), body: JSON.stringify(o), cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (res) {
        clearTimeout(to);
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) { var e = new Error(j.error || "잠시 후 다시 해 주세요."); e.status = res.status; throw e; }
          return j;
        });
      }, function () { clearTimeout(to); var e = new Error("인터넷 연결이 끊겼어요."); e.net = true; throw e; });
  }
  function rid() { var a = new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }

  /* ---------- 화면 전환 ---------- */
  var SCREENS = ["pair", "main", "confirm", "cam", "done", "msg", "menu"];
  function show(id) { SCREENS.forEach(function (s) { if (s !== "main") $(s).hidden = s !== id; }); $("main").hidden = !S || id === "pair"; $("pair").hidden = id !== "pair"; }
  var idleT = 0;
  function idle(ms) { clearTimeout(idleT); if (ms) idleT = setTimeout(home, ms); }
  function home() { idle(0); closeCam(); show("main"); render(); }
  function alertBox(text, then) {
    $("mtext").textContent = text; show("msg"); $("mok").focus();
    $("mok").onclick = function () { $("msg").hidden = true; (then || home)(); };
  }

  /* ---------- 소리·진동·화면 켜두기 ---------- */
  var ac = null;
  function tone(freq, dur, when) {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === "suspended") ac.resume();
      var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (when || 0);
      o.frequency.value = freq; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* 소리는 없어도 된다 */ }
  }
  function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
  var wl = null;
  function keepAwake() {
    if (!("wakeLock" in navigator) || wl || document.visibilityState !== "visible") return;
    navigator.wakeLock.request("screen").then(function (l) { wl = l; l.addEventListener("release", function () { wl = null; }); }, function () {});
  }

  /* ---------- 시계 ---------- */
  var DOW = "일월화수목금토";
  function nowS() { return Date.now() + skew; }
  function kst(ms) { return new Date(ms + 9 * 3600e3); }
  function hm(ms) { var d = kst(ms); return ("0" + d.getUTCHours()).slice(-2) + ":" + ("0" + d.getUTCMinutes()).slice(-2); }
  function dur(min) { var h = Math.floor(min / 60), m = min % 60; return (h ? h + "시간 " : "") + m + "분"; }
  function tick() {
    var d = kst(nowS());
    $("clk").textContent = hm(nowS());
    $("cdate").textContent = (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일 (" + DOW[d.getUTCDay()] + ")";
    if (!$("main").hidden && $("confirm").hidden) renderTimes();
  }

  /* ---------- 명단 ---------- */
  function merged() {
    // 서버 명단에 아직 못 보낸 기록을 덧씌워 보여준다
    if (!R) return [];
    var map = {};
    R.staff.forEach(function (s) { map[s.id] = { id: s.id, name: s.name, since: s.since, left: s.left || null, q: false }; });
    Q.forEach(function (it) { var s = map[it.staff]; if (s) { s.since = it.kind === "in" ? it.dt : null; s.left = it.kind === "out" ? it.dt : null; s.q = true; } });
    return R.staff.map(function (s) { return map[s.id]; });
  }
  function render() {
    if (!S) return;
    $("bname").textContent = S.branch || "";
    var list = merged(), gin = $("g-in"), gon = $("g-on");
    gin.textContent = ""; gon.textContent = "";
    var on = list.filter(function (s) { return s.since; }).sort(function (a, b) { return a.since - b.since; });
    var off = list.filter(function (s) { return !s.since; });
    off.forEach(function (s) { gin.appendChild(card(s)); });
    on.forEach(function (s) { gon.appendChild(card(s)); });
    $("n-in").textContent = off.length ? off.length + "명" : "";
    $("s-on").hidden = !on.length;
    $("s-in").hidden = !off.length;
    $("empty").hidden = !!list.length || !R;
    renderTimes(); offbar();
  }
  function card(s) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "card" + (s.since ? " on" : "") + (s.q ? " q" : ""); b.dataset.id = s.id;
    var n = document.createElement("b"); n.textContent = s.name; b.appendChild(n);
    var sub = document.createElement("span"); sub.dataset.since = s.since || ""; b.appendChild(sub);
    if (!s.since) sub.textContent = s.left ? hm(s.left) + " 퇴근" : "출근 전";
    b.addEventListener("click", function () { pick(s.id); });
    return b;
  }
  function renderTimes() {
    var now = nowS();
    Array.prototype.forEach.call(document.querySelectorAll(".card span[data-since]"), function (el) {
      var t = +el.dataset.since; if (!t) return;
      var m = Math.floor((now - t) / 60e3);
      el.textContent = hm(t) + " 출근 · " + (m < 1 ? "방금" : dur(m) + "째");
    });
  }
  function offbar() {
    var el = $("offbar");
    el.hidden = !Q.length && navigator.onLine !== false;
    el.textContent = Q.length ? "인터넷이 끊겨 기기에 " + Q.length + "건 보관 중이에요. 연결되면 자동으로 보내요." : "인터넷 연결이 끊겼어요. 찍으면 기기에 보관했다가 보내요.";
  }
  function refresh() {
    if (!S) return Promise.resolve();
    return api("roster", {}).then(function (r) { R = r; skew = r.now - Date.now(); save(KEY + ".r", r); if (!$("main").hidden) render(); }, onErr);
  }
  function onErr(e) {
    if (e.status === 401) return unpair(e.message);
    if (!$("main").hidden) offbar();
  }

  /* ---------- 이름 → 확인 ---------- */
  var cur = null;
  function pick(id) {
    var s = merged().filter(function (x) { return x.id === id; })[0];
    if (!s) return;
    cur = s; tone(880, 0.05); keepAwake();
    var kind = s.since ? "out" : "in";
    $("cname").textContent = s.name;
    $("cstate").textContent = s.since ? "지금 근무 중 · " + hm(s.since) + " 출근" : "아직 출근 전이에요";
    $("cstate").className = "cstate" + (s.since ? " on" : "");
    var m = $("cmain"), alt = $("calt");
    m.textContent = kind === "in" ? "출근 찍기" : "퇴근 찍기"; m.className = "big act" + (kind === "out" ? " out" : ""); m.onclick = function () { shoot(kind); };
    alt.textContent = (kind === "in" ? "퇴근" : "출근") + " 찍기"; alt.onclick = function () { shoot(kind === "in" ? "out" : "in"); };
    show("confirm"); m.focus(); idle(IDLE_MS);
  }

  /* ---------- 카메라 ---------- */
  var stream = null, vid = $("vid");
  function openCam() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("nocam"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 960 } }, audio: false }).then(function (st) {
      stream = st; vid.srcObject = st;
      return new Promise(function (ok) {
        var done = function () { if (vid.videoWidth) ok(); else setTimeout(done, 80); };
        var p = vid.play(); if (p && p.then) p.then(done, done); else done();
      });
    });
  }
  function closeCam() { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; vid.srcObject = null; }
  function camHelp(e) {
    var n = e && e.name;
    if (n === "NotAllowedError" || n === "SecurityError") return "카메라 사용이 막혀 있어요.\n기기 설정 → 브라우저(크롬·사파리) → 카메라를 ‘허용’으로 바꾼 뒤 다시 해 주세요.";
    if (n === "NotFoundError" || (e && e.message === "nocam")) return "이 기기에서 카메라를 찾지 못했어요.";
    if (n === "NotReadableError") return "다른 앱이 카메라를 쓰고 있어요. 다른 앱을 닫고 다시 해 주세요.";
    return "카메라를 켜지 못했어요. 다시 해 주세요.";
  }
  function snap() {
    var vw = vid.videoWidth, vh = vid.videoHeight, W = 360, H = 480;
    var sw = vw, sh = vw * H / W; if (sh > vh) { sh = vh; sw = vh * W / H; }
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d");
    g.translate(W, 0); g.scale(-1, 1); // 화면에 보인 그대로(거울) 저장
    g.drawImage(vid, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
    var s = document.createElement("canvas"); s.width = 24; s.height = 32;
    var sg = s.getContext("2d"); sg.drawImage(c, 0, 0, 24, 32);
    var px = sg.getImageData(0, 0, 24, 32).data, sum = 0;
    for (var i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    return { b64: c.toDataURL("image/jpeg", 0.6).split(",")[1], light: sum / (px.length / 4) };
  }
  function countdown(n) {
    return new Promise(function (ok) {
      var el = $("count");
      (function step(i) {
        if (i === 0) { el.textContent = ""; return ok(); }
        el.textContent = i; el.classList.remove("tick"); void el.offsetWidth; el.classList.add("tick"); tone(660, 0.06);
        setTimeout(function () { step(i - 1); }, 1000);
      })(n);
    });
  }

  /* ---------- 찍기 ---------- */
  var busy = false;
  function shoot(kind) {
    if (busy || !cur) return;
    busy = true; idle(0);
    var s = cur, label = kind === "in" ? "출근" : "퇴근";
    $("ctop").textContent = s.name + " 님 " + label + " · 화면을 봐 주세요";
    $("cmsg").textContent = ""; $("count").textContent = "";
    show("cam");
    openCam().then(function () {
      return countdown(3).then(function () {
        var shot = snap(); flash();
        if (shot.light >= DARK) return shot;
        $("cmsg").textContent = "조금 어두워요. 밝은 쪽을 보고 다시 찍을게요";
        return countdown(2).then(function () { var s2 = snap(); flash(); return s2; });
      });
    }).then(function (shot) {
      closeCam();
      $("cmsg").textContent = "기록하는 중…";
      var it = { staff: s.id, kind: kind, photo: shot.b64, q: rid(), dt: Date.now(), name: s.name };
      return api("punch", { staff: it.staff, kind: kind, photo: it.photo, q: it.q }).then(function (r) {
        R = r.roster; skew = r.roster.now - Date.now();
        doneScr({ name: r.name, kind: kind, t: r.t, min: r.min, undo: function () { return api("undo", { leaf: r.leaf }).then(function (u) { R = u.roster; }); } });
      }, function (e) {
        if (e.net) {
          Q.push(it); while (Q.length > QMAX) Q.shift(); save(QKEY, Q);
          doneScr({ name: s.name, kind: kind, t: nowS(), queued: true, undo: function () {
            if (inflight === it.q) { var e2 = new Error("지금 막 보내는 중이라 여기서는 취소할 수 없어요. 본사에 말씀해 주세요."); return Promise.reject(e2); }
            Q = Q.filter(function (x) { return x.q !== it.q; }); save(QKEY, Q); return Promise.resolve();
          } });
        } else if (e.status === 401) unpair(e.message);
        else alertBox(e.message);
      });
    }, function (e) { closeCam(); alertBox(camHelp(e)); })
      .then(function () { busy = false; }, function () { busy = false; });
  }
  function flash() { var f = $("flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); tone(1400, 0.04); buzz(30); }

  /* ---------- 완료 ---------- */
  var doneT = 0;
  function doneScr(o) {
    var d = $("done");
    d.className = "scr done" + (o.queued ? " q" : o.kind === "out" ? " out" : "");
    $("dname").textContent = o.name + " 님";
    $("dkind").textContent = o.kind === "in" ? "출근" : "퇴근";
    $("dtime").textContent = hm(o.t);
    $("dsub").textContent = o.queued ? "인터넷이 끊겨 기기에 보관했어요. 연결되면 자동으로 보내요."
      : o.kind === "out" && o.min != null ? "오늘 " + dur(o.min) + " 근무했어요. 수고하셨어요!"
      : o.kind === "in" ? "오늘도 잘 부탁드려요!" : "";
    show("done");
    tone(988, 0.08); tone(1318, 0.12, 0.09); buzz(60);
    var left = 5, u = $("dundo");
    var label = function () { u.textContent = "잘못 찍었어요 · " + left; };
    label(); u.disabled = false;
    clearInterval(doneT);
    doneT = setInterval(function () { left--; if (left <= 0) { clearInterval(doneT); home(); } else label(); }, 1000);
    u.onclick = function () {
      clearInterval(doneT); u.disabled = true; u.textContent = "취소하는 중…";
      o.undo().then(function () { alertBox("취소했어요. 다시 찍어 주세요."); }, function (e) { if (e.status === 401) unpair(e.message); else alertBox(e.message); });
    };
  }

  /* ---------- 오프라인 큐 ---------- */
  var flushing = false, inflight = null;
  var DROP = { 400: 1, 403: 1, 404: 1, 409: 1 }; // 서버가 내용을 보고 거절한 것(중복·퇴사 등)만 버린다. 5xx·429는 잠깐 뒤 다시.
  function drop(q) { Q = Q.filter(function (x) { return x.q !== q; }); save(QKEY, Q); }
  function flush() {
    if (flushing || !Q.length || !S) return;
    flushing = true;
    (function next() {
      if (!Q.length) { flushing = false; inflight = null; refresh(); return; }
      var it = Q[0]; inflight = it.q;
      api("punch", { staff: it.staff, kind: it.kind, photo: it.photo, q: it.q, dt: it.dt }).then(function () { inflight = null; drop(it.q); next(); }, function (e) {
        inflight = null;
        if (e.status === 401) { flushing = false; unpair(e.message); return; }
        if (DROP[e.status]) { drop(it.q); next(); return; }
        flushing = false; offbar(); // 인터넷 끊김·서버 오류: 남겨 두고 1분 뒤 다시
      });
    })();
  }

  /* ---------- 연결 ---------- */
  function unpair(why) {
    S = null; R = null; localStorage.removeItem(KEY); localStorage.removeItem(KEY + ".r");
    show("pair"); $("pform").parentNode.hidden = false; $("pdone").hidden = true;
    $("perr").textContent = why || ""; $("pcode").value = "";
  }
  $("pcode").addEventListener("input", function () { this.value = this.value.replace(/\D/g, "").slice(0, 6); $("perr").textContent = ""; });
  $("pform").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var code = $("pcode").value, btn = this.querySelector("button");
    if (!/^\d{6}$/.test(code)) { $("perr").textContent = "숫자 6자리를 넣어 주세요."; return; }
    btn.disabled = true; btn.textContent = "연결하는 중…";
    var ua = navigator.userAgent;
    var label = /iPhone/.test(ua) ? "아이폰" : /iPad|Macintosh.*Mobile/.test(ua) ? "아이패드"
      : /Android/.test(ua) ? (/Mobile/.test(ua) ? "안드로이드 휴대폰" : "안드로이드 태블릿") : "매장 기기";
    api("pair", { code: code, label: label }).then(function (r) {
      S = { token: r.token, b: r.b, branch: r.branch }; save(KEY, S);
      $("pform").parentNode.hidden = true; $("pdone").hidden = false;
      $("pdt").textContent = r.branch + " 출퇴근 기기";
      refresh();
    }, function (e) { $("perr").textContent = e.message; }).then(function () { btn.disabled = false; btn.textContent = "연결하기"; });
  });
  $("pcam").addEventListener("click", function () {
    var b = this;
    openCam().then(function () { closeCam(); b.textContent = "카메라 준비됐어요 ✓"; b.classList.add("ok"); $("pcamerr").textContent = ""; },
      function (e) { $("pcamerr").textContent = camHelp(e); });
  });
  $("pstart").addEventListener("click", function () { keepAwake(); home(); });

  /* ---------- 기기 메뉴: 지점 이름 3초 누르기 ---------- */
  var lpT = 0, brand = $("brand");
  brand.addEventListener("pointerdown", function () { lpT = setTimeout(function () { show("menu"); }, 3000); });
  ["pointerup", "pointerleave", "pointercancel"].forEach(function (ev) { brand.addEventListener(ev, function () { clearTimeout(lpT); }); });
  brand.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
  $("menu").addEventListener("click", function (ev) {
    var m = ev.target.getAttribute && ev.target.getAttribute("data-m");
    if (m === "close") home();
    else if (m === "reload") location.reload();
    else if (m === "cam") openCam().then(function () { closeCam(); alertBox("카메라가 잘 켜져요."); }, function (e) { alertBox(camHelp(e)); });
    else if (m === "unpair" && confirm("이 기기 연결을 해제할까요? 다시 쓰려면 본사에서 새 코드를 받아야 해요.")) unpair("연결을 해제했어요.");
  });
  $("cback").addEventListener("click", home);
  document.addEventListener("pointerdown", function () { if (!$("confirm").hidden) idle(IDLE_MS); keepAwake(); }, true);

  /* ---------- 시작 ---------- */
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { keepAwake(); refresh(); flush(); tick(); } });
  window.addEventListener("online", function () { flush(); refresh(); offbar(); });
  window.addEventListener("offline", offbar);
  window.addEventListener("storage", function (e) { if (e.key === KEY) location.reload(); });
  setInterval(tick, 15e3);
  setInterval(function () { if (!$("main").hidden && $("confirm").hidden) refresh(); }, REFRESH_MS);
  setInterval(flush, 60e3);

  if (!S) { show("pair"); setTimeout(function () { $("pcode").focus(); }, 50); }
  else { R = load(KEY + ".r"); home(); tick(); refresh(); flush(); keepAwake(); }
  tick();
})();
