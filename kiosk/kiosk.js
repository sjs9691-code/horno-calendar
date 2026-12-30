/* 오르노 출퇴근 — 매장 기기 화면 (샵앤샵처럼 얼굴로)
   흐름: [출근]/[퇴근] → 카메라 → 얼굴 검사(1명·크기·정면·가짜 얼굴 판별·깜빡임) → 특징값을 서버로 → 서버가 누구인지 찾음
         → 일치: 완료(5초 동안 '잘못 찍었어요') / 불일치: 막힘(불일치 시도로 남음) / 상태가 안 맞음: 물어보고 다시
   얼굴 인식 제외 직원(동의 거부)은 작은 링크에서 이름을 눌러 사진으로 찍는다.
   얼굴 등록은 기기 메뉴(지점 이름 3초) → 점장 번호 → 직원 → 정면 5장(조금씩 다른 프레임).
   어두우면 틀 바깥을 하얗게 켜서 조명으로 쓰고, 시간 안에 못 찍으면 이유·밝기를 본사에 남긴다.
   조명을 켠 동안에는 카메라가 그 밝기에 적응한 뒤의, 흔들리지 않은 화면만 쓴다(낮에는 이 규칙이 걸리지 않는다).
   등록 5장은 모두 같은 조명에서 찍은 것만 모은다. 조명이 바뀌거나 흔들리면 같은 사람도 달라 보인다.
   판정은 서버가 한다(2026-12-21 강화: 애매하면 기록하지 않고 다시 찍기). 기기 쪽 가짜 얼굴 기준은 서버와 같은 0.5.
   인터넷이 끊기면 기기에 쌓아 두고(최대 30건) 연결되면 보낸다. 얼굴 비교는 그때 서버가 한다. */
(function () {
  "use strict";
  var API = "https://horno-calendar-api.netlify.app/att";
  var KEY = "horno-kiosk.v1", QKEY = "horno-kiosk.q", QMAX = 30;
  var REFRESH_MS = 10 * 60e3, IDLE_MS = 20e3, TIMEOUT_MS = 15e3, SCAN_MS = 20e3, BLINK_HINT_MS = 4e3;
  // 시험 모드: localhost에서만 가짜 얼굴 판별·깜빡임 기준을 끈다(사진으로 시험하려고). 실제 주소에서는 항상 켜져 있다.
  var LOCAL = location.hostname === "localhost";
  // dark: 얼굴 부분 평균 밝기(0~255)가 이보다 낮으면 어둡다고 안내 / same: 등록 샘플끼리 이보다 닮으면 같은 장면이라 다시 찍음
  var TH = { conf: 0.6, size: 200, real: LOCAL ? 0 : 0.5, live: LOCAL ? 0 : 0.5, blink: !LOCAL, gapMs: 600, samples: 5, dark: 70, same: 0.97,
    // 여기부터 화면 조명을 켰을 때만. settleMs: 켠 뒤 이만큼 지나 잡은 화면부터 쓴다 / floor: 켜고도 얼굴이 이보다 어두우면 등록하지 않는다
    // crisp: 이번 촬영에서 가장 또렷했던 화면의 이 비율보다 흐리면 흔들린 것으로 보고 건너뛴다 / soft: 이만큼 이어서 흐리면 기준을 낮춘다(멈추지 않게)
    settleMs: 1200, floor: 30, crisp: 0.55, soft: 8,
    // 등록. self: 샘플끼리 이 이상 닮아야 함(서버 ENROLL_SELF와 같은 값) / redo: 튀는 장을 버리고 다시 찍는 횟수
    self: 0.6, redo: 4 };
  var $ = function (id) { return document.getElementById(id); };

  function load(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { if (k === QKEY && v.length > 1) { v.shift(); save(k, v); } } }
  var S = load(KEY);          // {token, b, branch}
  var Q = load(QKEY) || [];   // 보내지 못한 기록. 얼굴 방식 {kind, desc, photo, q, dt, real, live} / 이름 방식 {staff, kind, photo, q, dt, name}
  var R = null;               // 마지막 명단 {branch, staff:[{id,name,since,left,nf}], now}
  var skew = 0;

  /* ---------- 서버 ---------- */
  function api(a, body) {
    var o = { a: a };
    for (var k in body) o[k] = body[k];
    var ctl = window.AbortController ? new AbortController() : null, to = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : 0;
    return fetch(API, { method: "POST", headers: Object.assign({ "content-type": "application/json" }, S && S.token ? { authorization: "Bearer " + S.token } : {}), body: JSON.stringify(o), cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (res) {
        clearTimeout(to);
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) { var e = new Error(j.error || "잠시 후 다시 해 주세요."); e.status = res.status; e.code = j.code; e.data = j; throw e; }
          return j;
        });
      }, function () { clearTimeout(to); var e = new Error("인터넷 연결이 끊겼어요."); e.net = true; throw e; });
  }
  function rid() { var a = new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }
  /* 서버(face.mjs similarity)와 같은 공식 — 등록 샘플이 서로 너무 같은지, 너무 다른지 볼 때 쓴다 */
  function similarity(a, b) {
    if (!a || !b || a.length !== b.length || !a.length) return 0;
    var sum = 0; for (var i = 0; i < a.length; i++) { var d = a[i] - b[i]; sum += d * d; }
    var dist = Math.round(100 * 25 * sum) / 100; if (dist === 0) return 1;
    return Math.round(100 * Math.max(Math.min((1 - Math.sqrt(dist) / 100 - 0.2) / 0.6, 1), 0)) / 100;
  }
  /* 서로 모두 닮은(self 이상) 장들 가운데 가장 큰 묶음. 5장뿐이라 조합을 전부 따져 본다 */
  function agreeing(shots) {
    var best = [], bestSum = -1;
    for (var m = 1; m < 1 << shots.length; m++) {
      var set = shots.filter(function (_, i) { return m >> i & 1; }), sum = 0, ok = true;
      for (var a = 0; ok && a < set.length; a++) for (var b = a + 1; ok && b < set.length; b++) { var v = similarity(set[a].desc, set[b].desc); sum += v; ok = v >= TH.self; }
      if (ok && (set.length > best.length || (set.length === best.length && sum > bestSum))) { best = set; bestSum = sum; }
    }
    return best;
  }
  function b64f(arr) { var u = new Uint8Array(new Float32Array(arr).buffer), s = ""; for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }

  /* ---------- 화면 전환 ---------- */
  var SCREENS = ["pair", "main", "nfl", "confirm", "cam", "done", "msg", "menu", "epin", "elist"];
  function show(id) { SCREENS.forEach(function (s) { if (s !== "main") $(s).hidden = s !== id; }); $("main").hidden = !S || id === "pair"; $("pair").hidden = id !== "pair"; }
  var idleT = 0;
  function idle(ms) { clearTimeout(idleT); if (ms) idleT = setTimeout(home, ms); }
  function home() { idle(0); attempt++; stopScan(); closeCam(); busy = false; show("main"); render(); }
  /* 촬영 시도 번호: 취소(home)하면 올라가서, 카메라·모델이 늦게 준비돼도 지난 시도는 이어서 찍지 않는다 */
  var attempt = 0;
  function stale(my) { if (my === attempt) return false; if ($("cam").hidden) closeCam(); return true; }
  /* 알림·선택 창. btns: [{label, fn, pri}] (없으면 [확인]) */
  function ask(text, btns) {
    $("mtext").textContent = text;
    var box = $("mbtns"); box.textContent = "";
    (btns && btns.length ? btns : [{ label: "확인", fn: home, pri: true }]).forEach(function (b, i) {
      var el = document.createElement("button");
      el.type = "button"; el.className = "big " + (b.pri || (i === 0 && !btns) ? "pri" : "ghost"); el.textContent = b.label;
      el.onclick = function () { $("msg").hidden = true; (b.fn || home)(); };
      box.appendChild(el);
    });
    show("msg"); box.firstChild.focus(); idle(30e3);
  }
  function alertBox(text, then) { ask(text, [{ label: "확인", fn: then || home, pri: true }]); }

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
  }

  /* ---------- 첫 화면 ---------- */
  function merged() {
    if (!R) return [];
    var map = {};
    R.staff.forEach(function (s) { map[s.id] = { id: s.id, name: s.name, since: s.since, left: s.left || null, nf: !!s.nf, q: false }; });
    Q.forEach(function (it) { var s = it.staff && map[it.staff]; if (s) { s.since = it.kind === "in" ? it.dt : null; s.left = it.kind === "out" ? it.dt : null; s.q = true; } });
    return R.staff.map(function (s) { return map[s.id]; });
  }
  function render() {
    if (!S) return;
    $("bname").textContent = S.branch || "";
    var list = merged(), on = list.filter(function (s) { return s.since; }).sort(function (a, b) { return a.since - b.since; });
    var g = $("g-on"); g.textContent = "";
    on.forEach(function (s) {
      var c = document.createElement("span"); c.className = "chip";
      var b = document.createElement("b"); b.textContent = s.name; c.appendChild(b);
      c.appendChild(document.createTextNode(" " + hm(s.since) + "~"));
      g.appendChild(c);
    });
    $("n-on").textContent = on.length + "명";
    if (!on.length) { var e = document.createElement("span"); e.className = "none"; e.textContent = "아직 아무도 없어요"; g.appendChild(e); }
    $("nfLink").hidden = !list.some(function (s) { return s.nf; });
    offbar();
  }
  function offbar() {
    var el = $("offbar");
    el.hidden = !Q.length && navigator.onLine !== false;
    el.textContent = Q.length ? "인터넷이 끊겨 기기에 " + Q.length + "건 보관 중이에요. 연결되면 자동으로 보내요." : "인터넷 연결이 끊겼어요. 찍으면 기기에 보관했다가 보내요.";
  }
  function refresh() {
    if (!S) return Promise.resolve();
    return api("roster", {}).then(function (r) { R = r; skew = r.now - Date.now(); save(KEY + ".r", r); if (!$("main").hidden) render(); }, function (e) {
      if (e.status === 401) return unpair(e.message);
      if (!$("main").hidden) offbar();
    });
  }

  /* ---------- 카메라 ---------- */
  var stream = null, vid = $("vid");
  function openCam() {
    if (stream) return Promise.resolve();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("nocam"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 1280 } }, audio: false }).then(function (st) {
      stream = st; vid.srcObject = st;
      return new Promise(function (ok) {
        var done = function () { if (vid.videoWidth) ok(); else setTimeout(done, 80); };
        var p = vid.play(); if (p && p.then) p.then(done, done); else done();
      });
    });
  }
  function closeCam() { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; vid.srcObject = null; litAt = 0; $("cam").classList.remove("lit"); }
  /* 화면 조명: 틀 바깥을 하얗게 켠다. 한 번 켜면 이번 촬영이 끝날 때까지(closeCam) 켜 둔다 */
  var litAt = 0;
  function light() { if (!litAt) { litAt = Date.now(); crispest = softs = seen = 0; $("cam").classList.add("lit"); } }
  function camHelp(e) {
    var n = e && e.name;
    if (n === "NotAllowedError" || n === "SecurityError") return "카메라 사용이 막혀 있어요.\n기기 설정 → 브라우저(크롬·사파리) → 카메라를 ‘허용’으로 바꾼 뒤 다시 해 주세요.";
    if (n === "NotFoundError" || (e && e.message === "nocam")) return "이 기기에서 카메라를 찾지 못했어요.";
    if (n === "NotReadableError") return "다른 앱이 카메라를 쓰고 있어요. 다른 앱을 닫고 다시 해 주세요.";
    if (e && e.message === "human") return "얼굴 인식을 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.";
    return "카메라를 켜지 못했어요. 다시 해 주세요.";
  }
  function snap() {
    var vw = vid.videoWidth, vh = vid.videoHeight, W = 360, H = 480;
    var sw = vw, sh = vw * H / W; if (sh > vh) { sh = vh; sw = vh * W / H; }
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d");
    g.translate(W, 0); g.scale(-1, 1);
    g.drawImage(vid, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
    return c.toDataURL("image/jpeg", 0.6).split(",")[1];
  }
  function flash() { var f = $("flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); tone(1400, 0.04); buzz(30); }

  /* ---------- 얼굴 인식 (Human) ---------- */
  var human = null, humanP = null;
  function loadHuman() {
    if (humanP) return humanP;
    $("ready").hidden = false; $("ready").textContent = "얼굴 인식 준비 중…";
    humanP = import("./human/human.esm.js").then(function (H) {
      human = new H.Human({
        modelBasePath: new URL("./human/", location.href).href, cacheSensitivity: 0, debug: false, warmup: "face",
        filter: { enabled: true, equalization: true },
        face: { enabled: true, detector: { rotation: false, maxDetected: 2, minConfidence: 0.5, return: false }, mesh: { enabled: true }, iris: { enabled: true },
          description: { enabled: true }, emotion: { enabled: false }, antispoof: { enabled: true }, liveness: { enabled: true } },
        body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, segmentation: { enabled: false }, gesture: { enabled: true }
      });
      return human.load().then(function () { return human.warmup(); }).then(function () { $("ready").hidden = true; return human; });
    }).catch(function (e) {
      humanP = null; human = null;
      $("ready").textContent = "얼굴 인식을 불러오지 못했어요. 인터넷을 확인하고 새로고침해 주세요.";
      var err = new Error("human"); err.cause = e; throw err;
    });
    return humanP;
  }
  var scanning = 0;
  function stopScan() { scanning++; }
  function setMsg(t) { if ($("cmsg").textContent !== t) $("cmsg").textContent = t; }
  /* 밝기(0~255): box(얼굴 영역, 영상 좌표)가 없으면 화면 전체 */
  var lc = document.createElement("canvas"); lc.width = lc.height = 16;
  var lg = lc.getContext("2d", { willReadFrequently: true });
  function brightness(box) {
    try {
      var vw = vid.videoWidth, vh = vid.videoHeight, x = 0, y = 0, w = vw, h = vh;
      if (box) { x = Math.max(0, box[0]); y = Math.max(0, box[1]); w = Math.min(vw - x, box[2]); h = Math.min(vh - y, box[3]); }
      if (!(w > 0 && h > 0)) return null;
      lg.drawImage(vid, x, y, w, h, 0, 0, 16, 16);
      var d = lg.getImageData(0, 0, 16, 16).data, s = 0;
      for (var i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return Math.round(s / 256);
    } catch (e) { return null; }
  }
  /* 지금 영상 한 장을 떠 둔다. 검사하는 동안에도 영상은 바뀌므로, 인식과 또렷함을 같은 장으로 봐야 한다 */
  var fc = document.createElement("canvas"), fg = fc.getContext("2d");
  function grab() {
    var w = vid.videoWidth, h = vid.videoHeight; if (!w || !h) return vid;
    if (fc.width !== w || fc.height !== h) { fc.width = w; fc.height = h; }
    fg.drawImage(vid, 0, 0, w, h); return fc;
  }
  /* 또렷함: 떠 둔 장의 얼굴 부분을 48칸으로 줄여 이웃 칸과의 차이를 잰다. 기기·조명마다 값이 달라서 같은 촬영 안에서만 견준다 */
  var sc = document.createElement("canvas"); sc.width = sc.height = 48;
  var sg = sc.getContext("2d", { willReadFrequently: true });
  function crispness(box) {
    try {
      sg.imageSmoothingQuality = "high";
      sg.drawImage(fc, box[0] + box[2] * 0.12, box[1] + box[3] * 0.2, box[2] * 0.76, box[3] * 0.65, 0, 0, 48, 48);
      var d = sg.getImageData(0, 0, 48, 48).data, g = [], n = 48 * 48, m = 0, v = 0, e = 0, i;
      for (i = 0; i < n; i++) { g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; m += g[i] / n; }
      for (i = 0; i < n; i++) v += (g[i] - m) * (g[i] - m);
      for (var y = 1; y < 47; y++) for (var x = 1; x < 47; x++) { i = y * 48 + x; var l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - 48] - g[i + 48]; e += l * l; }
      return e / Math.max(v, n);
    } catch (err) { return 0; }
  }
  var crispest = 0, softs = 0, seen = 0;
  function blurred(c) {
    seen++; crispest = Math.max(crispest, c);
    if (c >= TH.crisp * crispest) { softs = 0; return false; }
    if (++softs <= TH.soft) return true;
    crispest = c; softs = 0; return false;
  }
  var DARK_MSG = "조명이 어두워요. 밝은 쪽을 보거나 화면에 조금 더 가까이 와 주세요";
  /* 조건이 모두 맞는 프레임을 기다렸다가 {desc, real, live, photo}를 돌려준다. needBlink=false면 깜빡임은 안 본다(등록용).
     시간이 다 되면 마지막으로 막힌 이유(why)·밝기·점수를 붙인 timeout 오류를 낸다.
     어두우면 화면 조명을 켜고, 켜기 전이나 켠 직후에 잡은 화면과 흔들린 화면은 쓰지 않는다. */
  function scan(needBlink) {
    var my = ++scanning, start = Date.now(), closedAt = 0, blinked = !needBlink || !TH.blink;
    var last = { why: "noface", bright: null, real: null, live: null };
    return new Promise(function (resolve, reject) {
      (function loop() {
        if (my !== scanning) return reject(new Error("stop"));
        if (Date.now() - start > SCAN_MS) { var to = new Error("timeout"); to.last = last; to.photo = vid.videoWidth ? snap() : null; return reject(to); }
        var at = Date.now();   // 이 장을 뜬 시각(검사가 오래 걸리는 기기도 있어서 끝난 시각으로 보면 안 된다)
        human.detect(litAt ? grab() : vid).then(function (r) {
          if (my !== scanning) return reject(new Error("stop"));
          var faces = r.face || [], f = faces[0], g = (r.gesture || []).map(function (x) { return x.gesture; }), t = Date.now();
          var closed = g.indexOf("blink left eye") >= 0 || g.indexOf("blink right eye") >= 0;
          if (closed && !closedAt) closedAt = t;
          if (!closed && closedAt) { var d = t - closedAt; if (d >= 10 && d <= 800) blinked = true; closedAt = 0; }
          var lum = brightness(faces.length === 1 ? f.box : null), dark = lum != null && lum < TH.dark;
          if (dark) light();
          var why = "", msg = "", crisp = 0;
          if (!faces.length) { why = "noface"; msg = dark ? DARK_MSG : "얼굴이 화면 가운데 오게 해 주세요"; }
          else if (faces.length > 1) { why = "multi"; msg = "한 사람만 화면에 나와 주세요"; }
          else if (Math.min(f.box[2], f.box[3]) < TH.size) { why = "far"; msg = "조금 더 가까이 와 주세요"; }
          else if (g.indexOf("facing center") < 0) { why = "angle"; msg = "화면 정면을 봐 주세요"; }
          else if (litAt && at < litAt + TH.settleMs) { why = "dark"; msg = "화면을 밝게 켰어요. 그대로 잠깐만 계세요"; }
          else if (litAt && !needBlink && lum != null && lum < TH.floor) { why = "dark"; msg = DARK_MSG; }
          else if (!(f.score >= TH.conf) || !(f.embedding && f.embedding.length)) { why = dark ? "dark" : "check"; msg = dark ? DARK_MSG : "확인하는 중…"; }
          else if (!((f.real || 0) >= TH.real) || !((f.live || 0) >= TH.live)) { why = dark ? "dark" : "real"; msg = dark ? DARK_MSG : "확인하는 중…"; }
          else if (litAt && (blurred(crisp = crispness(f.box)) || (!needBlink && seen < 3))) { why = "dark"; msg = "그대로 잠깐 멈춰 주세요"; }
          else if (!blinked) { why = "blink"; msg = t - start > BLINK_HINT_MS ? "눈을 한 번 깜빡여 주세요" : "확인하는 중…"; }
          else return resolve({ desc: Array.prototype.slice.call(f.embedding), real: f.real || 0, live: f.live || 0, photo: snap(), lit: !!litAt, crisp: crisp });
          last = { why: why, bright: lum, real: f ? f.real || 0 : null, live: f ? f.live || 0 : null };
          setMsg(msg);
          setTimeout(loop, 40);
        }, reject);
      })();
    });
  }
  /* 시간 초과를 본사에 남긴다(원인 확인용). 실패해도 화면 흐름에는 영향 없음 */
  function reportScan(kind, e) {
    if (!e || !e.last || !e.photo || !navigator.onLine) return;
    var l = e.last;
    api("scanfail", { kind: kind, q: rid(), why: l.why, bright: l.bright, real: l.real, live: l.live, photo: e.photo }).catch(function () {});
  }
  function scanHelp(e) {
    var why = e && e.last && e.last.why;
    if (why === "dark") return "얼굴을 확인하지 못했어요.\n조명이 어두워요. 밝은 곳에서 화면 가까이 정면을 보고 다시 해 주세요.";
    if (why === "blink") return "얼굴을 확인하지 못했어요.\n화면을 보면서 눈을 한 번 천천히 깜빡여 주세요.";
    if (why === "far") return "얼굴을 확인하지 못했어요.\n화면에 조금 더 가까이 와서 다시 해 주세요.";
    return "얼굴을 확인하지 못했어요.\n밝은 곳에서 화면 정면을 보고 다시 해 주세요.";
  }

  /* ---------- 얼굴로 찍기 ---------- */
  var busy = false, fails = 0, failAt = 0;
  /* 얼굴이 두 번 안 되면 이름+사진으로 찍는 길을 보여 준다(출퇴근 기록이 빠지지 않게). 3분 쉬면 다시 처음부터 센다 */
  function failed() { if (Date.now() - failAt > 3 * 60e3) fails = 0; failAt = Date.now(); return ++fails; }
  function failBtns(kind, n) {
    var again = { label: "다시 하기", pri: n < 2, fn: function () { startFace(kind); } }, home0 = { label: "처음으로", fn: home };
    return n < 2 ? [again, home0] : [{ label: "이름으로 찍기 (사진 남김)", pri: true, fn: function () { openByName(kind); } }, again, home0];
  }
  function startFace(kind) {
    if (busy) return;
    busy = true; idle(0); keepAwake(); tone(880, 0.05);
    $("ctop").textContent = (kind === "in" ? "출근" : "퇴근") + " · 화면을 봐 주세요";
    $("count").textContent = ""; setMsg(human ? "확인하는 중…" : "얼굴 인식 준비 중…");
    show("cam");
    var my = ++attempt;
    Promise.all([openCam(), loadHuman()]).then(function () {
      if (stale(my)) throw new Error("stop");
      setMsg("확인하는 중…"); return scan(true);
    }).then(function (res) {
      if (stale(my)) throw new Error("stop");
      flash(); closeCam(); setMsg("기록하는 중…");
      send(kind, res, false);
    }).catch(function (e) {
      if (stale(my) || e.message === "stop") return;
      closeCam(); busy = false;
      if (e.message === "timeout") {
        reportScan(kind, e);
        ask(scanHelp(e), failBtns(kind, failed()));
      }
      else alertBox(camHelp(e));
    });
  }
  function send(kind, res, confirm) {
    var it = { kind: kind, desc: b64f(res.desc), photo: res.photo, q: rid(), real: res.real, live: res.live, dt: Date.now() };
    api("punch", { kind: kind, desc: it.desc, photo: it.photo, q: it.q, real: it.real, live: it.live, confirm: confirm }).then(function (r) {
      busy = false; fails = 0; R = r.roster; skew = r.roster.now - Date.now();
      doneScr({ name: r.name, kind: kind, t: r.t, min: r.min, undo: function () { return api("undo", { leaf: r.leaf }).then(function (u) { R = u.roster; }); } });
    }, function (e) {
      busy = false;
      if (e.net) {
        Q.push(it); while (Q.length > QMAX) Q.shift(); save(QKEY, Q);
        return doneScr({ name: "", kind: kind, t: nowS(), queued: true, undo: queuedUndo(it) });
      }
      if (e.status === 401) return unpair(e.message);
      var d = e.data || {};
      if (e.code === "already") return ask(d.name + " 님은 " + hm(d.since) + "에 이미 출근했어요.\n퇴근을 찍을까요?", [
        { label: "퇴근 찍기", pri: true, fn: function () { resend("out", res); } }, { label: "취소", fn: home }]);
      if (e.code === "notin") return ask(d.name + " 님은 오늘 출근 기록이 없어요.\n어떻게 찍을까요?", [
        { label: "퇴근으로 찍기", pri: true, fn: function () { resend("out", res); } }, { label: "출근으로 찍기", fn: function () { resend("in", res); } }, { label: "취소", fn: home }]);
      if (e.code === "nomatch") {
        tone(220, 0.25); buzz(200);
        return ask(e.message || "얼굴이 확인되지 않았어요.\n화면 정면을 보고 다시 해 주세요.", failBtns(kind, failed()));
      }
      if (e.code === "noface") return ask("이 지점에 등록된 얼굴이 아직 없어요.\n이름을 눌러 사진으로 찍어 주세요.", failBtns(kind, 2));
      alertBox(e.message);
    });
  }
  function resend(kind, res) { busy = true; show("cam"); setMsg("기록하는 중…"); send(kind, res, true); }
  function queuedUndo(it) {
    return function () {
      if (inflight === it.q) return Promise.reject(new Error("지금 막 보내는 중이라 여기서는 취소할 수 없어요. 본사에 말씀해 주세요."));
      Q = Q.filter(function (x) { return x.q !== it.q; }); save(QKEY, Q); return Promise.resolve();
    };
  }
  $("bIn").addEventListener("click", function () { startFace("in"); });
  $("bOut").addEventListener("click", function () { startFace("out"); });
  $("camx").addEventListener("click", home);

  /* ---------- 얼굴 인식 제외 직원: 이름 → 사진 ---------- */
  var cur = null, byName = null;   // byName: 얼굴이 안 돼서 이름으로 찍는 중이면 "in"|"out"
  function openByName(kind) { byName = kind; nameList(function (s) { return !s.nf; }, "이름을 눌러 주세요", "본인 이름만 눌러 주세요. 사진이 함께 남고 본사가 확인해요."); }
  function openNf() { byName = null; nameList(function (s) { return s.nf; }, "얼굴 인식 제외 직원", "본사가 지정한 직원만 이름으로 찍을 수 있어요."); }
  function nameList(want, title, hint) {
    $("nfl-t").textContent = title; $("nfl").querySelector(".hint").textContent = hint;
    var g = $("g-nf"); g.textContent = "";
    merged().filter(want).forEach(function (s) {
      var b = document.createElement("button"); b.type = "button"; b.className = "card" + (s.since ? " on" : "");
      var n = document.createElement("b"); n.textContent = s.name; b.appendChild(n);
      var sub = document.createElement("span"); sub.textContent = s.since ? hm(s.since) + " 출근 · 근무 중" : s.left ? hm(s.left) + " 퇴근" : "출근 전"; b.appendChild(sub);
      b.addEventListener("click", function () { pick(s); });
      g.appendChild(b);
    });
    show("nfl"); idle(IDLE_MS);
  }
  $("nfLink").addEventListener("click", openNf);
  function pick(s) {
    cur = s; tone(880, 0.05);
    var kind = byName || (s.since ? "out" : "in");
    $("cname").textContent = s.name;
    $("cstate").textContent = s.since ? "지금 근무 중 · " + hm(s.since) + " 출근" : "아직 출근 전이에요";
    $("cstate").className = "cstate" + (s.since ? " on" : "");
    var m = $("cmain"), alt = $("calt");
    m.textContent = kind === "in" ? "출근 찍기" : "퇴근 찍기"; m.className = "big act" + (kind === "out" ? " out" : ""); m.onclick = function () { shoot(kind); };
    alt.textContent = (kind === "in" ? "퇴근" : "출근") + " 찍기"; alt.onclick = function () { shoot(kind === "in" ? "out" : "in"); };
    show("confirm"); idle(IDLE_MS);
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
  function shoot(kind) {
    if (busy || !cur) return;
    busy = true; idle(0);
    var s = cur, fb = !s.nf;
    $("ctop").textContent = s.name + " 님 " + (kind === "in" ? "출근" : "퇴근") + " · 화면을 봐 주세요";
    setMsg(""); show("cam");
    openCam().then(function () { return countdown(3); }).then(function () {
      var photo = snap(); flash(); closeCam(); setMsg("기록하는 중…");
      var it = { staff: s.id, kind: kind, photo: photo, q: rid(), dt: Date.now(), name: s.name, fb: fb };
      return api("punch", { staff: it.staff, kind: kind, photo: photo, q: it.q, fb: fb }).then(function (r) {
        fails = 0; R = r.roster; skew = r.roster.now - Date.now();
        doneScr({ name: r.name, kind: kind, t: r.t, min: r.min, undo: function () { return api("undo", { leaf: r.leaf }).then(function (u) { R = u.roster; }); } });
      }, function (e) {
        if (e.net) { Q.push(it); while (Q.length > QMAX) Q.shift(); save(QKEY, Q); doneScr({ name: s.name, kind: kind, t: nowS(), queued: true, undo: queuedUndo(it) }); }
        else if (e.status === 401) unpair(e.message);
        else alertBox(e.message);
      });
    }, function (e) { closeCam(); alertBox(camHelp(e)); })
      .then(function () { busy = false; }, function () { busy = false; });
  }
  $("cback").addEventListener("click", home);

  /* ---------- 완료 ---------- */
  var doneT = 0;
  function doneScr(o) {
    var d = $("done");
    d.className = "scr done" + (o.queued ? " q" : o.kind === "out" ? " out" : "");
    $("dname").textContent = o.name ? o.name + " 님" : "기록 대기";
    $("dkind").textContent = o.kind === "in" ? "출근" : "퇴근";
    $("dtime").textContent = hm(o.t);
    $("dsub").textContent = o.queued ? "인터넷이 끊겨 기기에 보관했어요. 연결되면 " + (o.name ? "" : "얼굴을 확인해서 ") + "기록해요."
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
  var DROP = { 400: 1, 403: 1, 404: 1, 409: 1 }; // 서버가 내용을 보고 거절한 것(불일치·중복·퇴사 등)만 버린다. 5xx·429는 잠깐 뒤 다시.
  function drop(q) { Q = Q.filter(function (x) { return x.q !== q; }); save(QKEY, Q); }
  function flush() {
    if (flushing || !Q.length || !S) return;
    flushing = true;
    (function next() {
      if (!Q.length) { flushing = false; inflight = null; refresh(); return; }
      var it = Q[0]; inflight = it.q;
      var body = it.desc ? { kind: it.kind, desc: it.desc, photo: it.photo, q: it.q, dt: it.dt, real: it.real, live: it.live } : { staff: it.staff, kind: it.kind, photo: it.photo, q: it.q, dt: it.dt, fb: !!it.fb };
      api("punch", body).then(function () { inflight = null; drop(it.q); next(); }, function (e) {
        inflight = null;
        if (e.status === 401) { flushing = false; unpair(e.message); return; }
        if (DROP[e.status]) { drop(it.q); next(); return; }
        flushing = false; offbar();
      });
    })();
  }

  /* ---------- 얼굴 등록 (점장) ---------- */
  var ET = null;
  function openEnroll() { $("epcode").value = ""; $("eperr").textContent = ""; show("epin"); setTimeout(function () { $("epcode").focus(); }, 50); idle(60e3); }
  $("epform").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var pin = $("epcode").value.replace(/\D/g, ""), btn = this.querySelector("button[type=submit]");
    if (pin.length < 4) { $("eperr").textContent = "숫자 4~6자리를 넣어 주세요."; return; }
    btn.disabled = true;
    api("face.list", { pin: pin }).then(function (r) { ET = r.et; renderEnroll(r.staff); loadHuman().catch(function () {}); }, function (e) {
      if (e.status === 401 && e.code !== "pin" && /기기 연결/.test(e.message)) return unpair(e.message);
      $("eperr").textContent = e.message;
    }).then(function () { btn.disabled = false; });
  });
  function renderEnroll(staff) {
    var g = $("g-en"); g.textContent = "";
    staff.forEach(function (s) {
      var b = document.createElement("button"); b.type = "button"; b.className = "card" + (s.fc ? " on" : "") + (s.nf ? " dim" : "");
      var n = document.createElement("b"); n.textContent = s.name; b.appendChild(n);
      var sub = document.createElement("span"); sub.textContent = s.nf ? "얼굴 인식 제외" : s.fc ? "등록됨 ✓ (누르면 추가·다시 등록)" : "미등록"; b.appendChild(sub);
      b.disabled = !!s.nf;
      b.addEventListener("click", function () {
        if (!s.fc) return enroll(s);
        ask(s.name + " 님은 이미 등록돼 있어요.\n잘 인식되지 않으면 지금 밝기에서 얼굴을 추가해 주세요.", [
          { label: "얼굴 추가하기 (기존 유지)", pri: true, fn: function () { enroll(s, true); } },
          { label: "처음부터 다시 등록", fn: function () { enroll(s); } }, { label: "목록으로", fn: refreshEnroll }]);
      });
      g.appendChild(b);
    });
    show("elist"); idle(5 * 60e3);
  }
  function refreshEnroll() { return api("face.list", { et: ET }).then(function (r) { ET = r.et; renderEnroll(r.staff); }, function (e) { alertBox(e.message, openEnroll); }); }
  function enroll(s, add) {
    if (busy) return;
    busy = true; idle(0);
    $("ctop").textContent = s.name + " 님 얼굴 등록 · 정면을 봐 주세요";
    setMsg(human ? "확인하는 중…" : "얼굴 인식 준비 중…"); show("cam");
    var shots = [], lit = null, my = ++attempt, retry = 0, redo = 0;
    Promise.all([openCam(), loadHuman()]).then(function () {
      if (stale(my)) throw new Error("stop");
      return (function take(again) {
        setMsg("찍는 중 " + (shots.length + 1) + " / " + TH.samples + (again ? " · 고개를 아주 살짝 움직여 주세요" : ""));
        return scan(false).then(function (res) {
          if (stale(my)) throw new Error("stop");
          // 찍는 도중에 화면 조명이 켜졌으면 켜지기 전에 찍은 장은 버리고 처음부터 모은다
          if (res.lit !== lit) { shots = []; retry = 0; lit = res.lit; }
          // 방금 찍은 것과 거의 같은 장면이면 버리고 다시(조금씩 다른 각도·표정이 있어야 조명이 바뀌어도 잘 맞는다). 20번 넘게 같으면 그냥 쓴다
          if (retry < 20 && shots.some(function (p) { return similarity(p.desc, res.desc) >= TH.same; })) { retry++; return new Promise(function (ok) { setTimeout(ok, 250); }).then(function () { return take(true); }); }
          retry = 0; shots.push(res); flash();
          if (redo < TH.redo) {
            // 나중에 훨씬 또렷한 장이 나왔으면 그에 비해 흔들렸던 장을, 5장이 찼는데 한 장만 다른 장들과 안 닮았으면 그 장을 버리고 다시 찍는다.
            // 두 장 이상 안 닮았으면(두 사람이 섞였을 수 있음) 그대로 보내서 서버가 거절하게 둔다
            var had = shots.length;
            if (lit) shots = shots.filter(function (p) { return p.crisp >= TH.crisp * crispest; });
            if (shots.length >= TH.samples) { var keep = agreeing(shots); if (keep.length === shots.length - 1) shots = keep; }
            if (shots.length < had) redo++;
          }
          if (shots.length >= TH.samples) return null;
          return new Promise(function (ok) { setTimeout(ok, TH.gapMs); }).then(function () { return take(false); });
        });
      })(false);
    }).then(function () {
      if (stale(my)) throw new Error("stop");
      closeCam(); setMsg("저장하는 중…");
      return api("face.enroll", { et: ET, staff: s.id, add: !!add, samples: shots.map(function (p) { return b64f(p.desc); }) }).then(function () {
        busy = false; tone(988, 0.08); tone(1318, 0.12, 0.09);
        ask(s.name + (add ? " 님 얼굴을 추가했어요." : " 님 얼굴을 등록했어요."), [{ label: "목록으로", pri: true, fn: refreshEnroll }]);
      }, function (e) {
        busy = false;
        if (e.code === "pin") return alertBox("시간이 지났어요. 점장 번호를 다시 넣어 주세요.", openEnroll);
        ask(e.message, [{ label: "다시 찍기", pri: true, fn: function () { enroll(s, add); } }, { label: "목록으로", fn: refreshEnroll }]);
      });
    }).catch(function (e) {
      if (stale(my) || e.message === "stop") return;
      closeCam(); busy = false;
      if (e.message === "timeout") ask(scanHelp(e), [{ label: "다시 찍기", pri: true, fn: function () { enroll(s, add); } }, { label: "목록으로", fn: refreshEnroll }]);
      else alertBox(camHelp(e), refreshEnroll);
    });
  }

  /* ---------- 연결 ---------- */
  function unpair(why) {
    // 보관 중이던 기록(사진·얼굴 특징값)도 함께 지운다. 연결이 끊긴 기기는 어차피 보낼 수 없다.
    S = null; R = null; ET = null; Q = []; localStorage.removeItem(KEY); localStorage.removeItem(KEY + ".r"); localStorage.removeItem(QKEY);
    attempt++; stopScan(); closeCam(); busy = false;
    show("pair"); $("pfirst").hidden = false; $("pdone").hidden = true;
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
      $("pfirst").hidden = true; $("pdone").hidden = false;
      $("pdt").textContent = r.branch + " 출퇴근 기기";
      refresh(); loadHuman().catch(function () {});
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
  brand.addEventListener("pointerdown", function () { lpT = setTimeout(function () { show("menu"); idle(60e3); }, 3000); });
  ["pointerup", "pointerleave", "pointercancel"].forEach(function (ev) { brand.addEventListener(ev, function () { clearTimeout(lpT); }); });
  brand.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
  $("menu").addEventListener("click", function (ev) {
    var m = ev.target.getAttribute && ev.target.getAttribute("data-m");
    if (m === "close") home();
    else if (m === "enroll") openEnroll();
    else if (m === "reload") location.reload();
    else if (m === "cam") openCam().then(function () { closeCam(); alertBox("카메라가 잘 켜져요."); }, function (e) { alertBox(camHelp(e)); });
    else if (m === "unpair" && confirm("이 기기 연결을 해제할까요? 다시 쓰려면 본사에서 새 코드를 받아야 해요.")) unpair("연결을 해제했어요.");
  });
  document.querySelectorAll("[data-home]").forEach(function (b) { b.addEventListener("click", home); });
  document.addEventListener("pointerdown", function () { if (!$("confirm").hidden || !$("nfl").hidden) idle(IDLE_MS); keepAwake(); }, true);

  /* ---------- 시작 ---------- */
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { keepAwake(); refresh(); flush(); tick(); } });
  window.addEventListener("online", function () { flush(); refresh(); offbar(); });
  window.addEventListener("offline", offbar);
  window.addEventListener("storage", function (e) { if (e.key === KEY) location.reload(); });
  setInterval(tick, 15e3);
  setInterval(function () { if (!$("main").hidden && $("cam").hidden && $("msg").hidden) refresh(); }, REFRESH_MS);
  setInterval(flush, 60e3);

  if (!S) { show("pair"); setTimeout(function () { $("pcode").focus(); }, 50); }
  else { R = load(KEY + ".r"); home(); tick(); refresh(); flush(); keepAwake(); loadHuman().catch(function () {}); }
  tick();
})();
