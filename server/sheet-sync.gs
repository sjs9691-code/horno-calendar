/**
 * 오르노 마케팅 캘린더 ↔ 구글 시트 연동 (Apps Script)
 *
 * '실행 일정' 탭에 적은 샤오홍슈·블로그 체험단·인플루언서·릴스 일정을 캘린더 '실행 일정'으로 보냅니다.
 * 점장이 캘린더에서 '완료 체크'하면 결과가 '상태' 칸에 돌아와요.
 *
 * 설치: 시트 메뉴 [확장 프로그램 → Apps Script] → 이 코드를 통째로 붙여넣고 저장
 *      → 시트 새로고침 → [오르노 캘린더 → 자동 연동 켜기 (처음 한 번)] → 권한 허용
 * 이후: 행을 고치면 바로, 그 밖엔 5분마다 자동으로 맞춥니다.
 */
const API = "https://horno-calendar-api.netlify.app/api";
const SYNC_KEY = "여기에_연동_키를_넣어_주세요"; // 관리자 로그인 → '관리자' 버튼 → 구글 시트 연동 키
const SHEET_NAME = "실행 일정";

// 칸 순서 (A=1)
const C = { start: 1, end: 2, branch: 3, type: 4, creator: 5, people: 6, time: 7, note: 8, memo: 9, status: 10, id: 11 };
const BRANCH = { "마포본점": "mapo", "합정점": "hapjeong", "목동점": "mokdong", "신용산점": "sinyongsan", "서울역점": "seoulstation", "성수점": "seongsu", "마곡점": "magok", "전 지점": "all" };
const TYPE = { "샤오홍슈": "xhs", "블로그 체험단": "review", "인플루언서": "influencer", "릴스 촬영": "reels", "사진 촬영": "shoot", "프로모션": "promo", "기타": "etc" };

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("오르노 캘린더")
    .addItem("지금 캘린더로 보내기", "syncNow")
    .addSeparator()
    .addItem("자동 연동 켜기 (처음 한 번)", "install")
    .addItem("자동 연동 끄기", "uninstall")
    .addToUi();
}

function install() {
  removeTriggers_();
  ScriptApp.newTrigger("syncQuiet").timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger("onEditSync").forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  syncNow();
}
function uninstall() {
  removeTriggers_();
  SpreadsheetApp.getActive().toast("자동 연동을 껐어요. 메뉴에서 '지금 캘린더로 보내기'는 계속 쓸 수 있어요.", "오르노 캘린더", 6);
}
function removeTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function syncNow() { sync_(true); }
function syncQuiet() { sync_(false); }
function onEditSync(e) {
  const r = e && e.range;
  if (!r || r.getSheet().getName() !== SHEET_NAME || r.getLastRow() < 2) return;
  if (r.getColumn() >= C.memo) return; // 내부 메모·상태·ID 칸만 고친 경우엔 보내지 않음
  sync_(false);
}

function sync_(loud) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const ss = SpreadsheetApp.getActive();
    const sh = ss.getSheetByName(SHEET_NAME);
    if (!sh) throw new Error("'" + SHEET_NAME + "' 탭을 찾지 못했어요. 탭 이름을 확인해 주세요.");
    if (!SYNC_KEY || SYNC_KEY.indexOf("여기에") === 0) throw new Error("코드 맨 위 SYNC_KEY에 연동 키를 넣어 주세요.");
    const tz = ss.getSpreadsheetTimeZone();
    const n = Math.max(sh.getLastRow() - 1, 0);
    const vals = n ? sh.getRange(2, 1, n, C.id).getValues() : [];
    const rows = [], status = [], ids = [], seen = {};

    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      let id = String(v[C.id - 1] || "").trim();
      const filled = [C.start, C.end, C.branch, C.type, C.creator, C.people, C.time, C.note]
        .some(function (c) { return String(v[c - 1]).trim() !== ""; });
      if (!filled) { status.push([""]); ids.push([filled ? id : ""]); continue; }
      if (!/^[A-Za-z0-9_-]{6,40}$/.test(id) || seen[id]) id = Utilities.getUuid().replace(/-/g, "").slice(0, 20);
      seen[id] = true;
      ids.push([id]);
      const start = day_(v[C.start - 1], tz), end = day_(v[C.end - 1], tz);
      const branch = BRANCH[String(v[C.branch - 1]).trim()], type = TYPE[String(v[C.type - 1]).trim()];
      const miss = [];
      if (!start) miss.push("방문일(2027년)");
      if (!branch) miss.push("지점");
      if (!type) miss.push("유형");
      if (miss.length) { status.push(["입력 중 · " + miss.join("·") + " 확인"]); continue; }
      const p = v[C.people - 1];
      rows.push({
        i: i,
        body: {
          id: id, s: start, e: end || "", branch: branch, type: type,
          creator: text_(v[C.creator - 1], tz),
          people: typeof p === "number" ? p + "명" : text_(p, tz),
          time: text_(v[C.time - 1], tz),
          note: text_(v[C.note - 1], tz)
        }
      });
      status.push(null);
    }

    const res = UrlFetchApp.fetch(API, {
      method: "post",
      contentType: "application/json",
      muteHttpExceptions: true,
      payload: JSON.stringify({ a: "sheet.sync", key: SYNC_KEY, rows: rows.map(function (r) { return r.body; }) })
    });
    let j = {};
    try { j = JSON.parse(res.getContentText() || "{}"); } catch (err) {}
    if (res.getResponseCode() !== 200) throw new Error(j.error || ("서버 응답 " + res.getResponseCode()));

    rows.forEach(function (r) { status[r.i] = [label_(j.status && j.status[r.body.id], tz)]; });
    if (vals.length) {
      sh.getRange(2, C.status, vals.length, 1).setValues(status.map(function (x) { return x || [""]; }));
      sh.getRange(2, C.id, vals.length, 1).setValues(ids);
    }
    if (loud) ss.toast("캘린더로 보냈어요: " + j.count + "건" + (j.removed ? " · 시트에서 지운 " + j.removed + "건 정리" : ""), "오르노 캘린더", 6);
  } catch (err) {
    if (loud) SpreadsheetApp.getUi().alert("오르노 캘린더 연동 실패\n\n" + err.message);
    else console.error(err);
  } finally {
    lock.releaseLock();
  }
}

// 날짜 칸 → "2027-01-08" (2027년만)
function day_(v, tz) {
  if (v instanceof Date && !isNaN(v)) {
    const s = Utilities.formatDate(v, tz, "yyyy-MM-dd");
    return s.indexOf("2027-") === 0 ? s : "";
  }
  const t = String(v || "").trim();
  if (!t) return "";
  let m = t.match(/^(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})/), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else {
    m = t.match(/^(\d{1,2})\s*[-.\/월]\s*(\d{1,2})/);
    if (!m) return "";
    y = 2027; mo = +m[1]; d = +m[2];
  }
  if (y !== 2027 || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  return y + "-" + ("0" + mo).slice(-2) + "-" + ("0" + d).slice(-2);
}
// 글 칸 (시간 칸이 날짜형이면 "15:00"으로)
function text_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, "HH:mm");
  return String(v == null ? "" : v).trim();
}
// 서버가 돌려준 지점 완료 체크 → 상태 칸 문구
function label_(st, tz) {
  if (!st) return "⚠ 서버 응답 없음";
  if (st.error) return "⚠ " + st.error;
  const done = st.done || [], total = st.total || 1;
  const f = function (x) { return x.b + " " + Utilities.formatDate(new Date(x.at), tz, "M/d HH:mm") + (x.note ? " · " + x.note : ""); };
  if (!done.length) return "캘린더 등록됨 · 점장 완료 체크 전";
  if (total === 1) return "✓ 완료 · " + f(done[0]);
  return "완료 " + done.length + "/" + total + " · " + done.map(f).join(" / ");
}
