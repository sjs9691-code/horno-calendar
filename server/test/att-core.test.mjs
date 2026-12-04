import { test } from "node:test";
import assert from "node:assert/strict";
import {
  kstDate, kstHM, kstMonth, addDays, monthDays, prevMonth, nextMonth,
  leafOf, parseLeaf, punchKey, photoKey, parseKey,
  applyFixes, pairShifts, isDup, working, PAIR_MAX_MS
} from "../netlify/lib/att-core.mjs";

const H = 3600e3, M = 60e3;
// 2027-01-05 09:00 KST = 2027-01-05 00:00 UTC
const T0 = Date.UTC(2027, 0, 5, 0, 0);
const P = (staff, kind, t, extra = {}) => ({ id: leafOf({ t, staff, kind, off: false, q: "abc123" }) + (extra.sfx || ""), b: "mapo", staff, kind, t, off: false, ...extra });

test("KST 날짜 경계: UTC 14:59는 같은 날, 15:00은 다음 날", () => {
  assert.equal(kstDate(Date.UTC(2027, 0, 5, 14, 59)), "2027-01-05");
  assert.equal(kstDate(Date.UTC(2027, 0, 5, 15, 0)), "2027-01-06");
  assert.equal(kstHM(T0), "09:00");
  assert.equal(kstMonth(Date.UTC(2027, 0, 31, 15, 0)), "2027-02");
});

test("날짜 계산", () => {
  assert.equal(addDays("2027-01-31", 1), "2027-02-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(monthDays("2027-02").length, 28);
  assert.equal(monthDays("2028-02").length, 29);
  assert.equal(monthDays("2027-01")[30], "2027-01-31");
  assert.equal(prevMonth("2027-01"), "2026-12");
  assert.equal(nextMonth("2026-12"), "2027-01");
});

test("leaf 왕복과 키", () => {
  const leaf = leafOf({ t: T0, staff: "s1abc", kind: "in", off: true, q: "a1b2c3d4e5" });
  const p = parseLeaf(leaf);
  assert.deepEqual({ t: p.t, staff: p.staff, kind: p.kind, off: p.off, q: p.q }, { t: T0, staff: "s1abc", kind: "in", off: true, q: "a1b2c3" });
  assert.equal(punchKey("mapo", leaf), "p/2027-01-05/mapo/" + leaf);
  assert.equal(photoKey("mapo", leaf), "ph/2027-01-05/mapo/" + leaf);
  const k = parseKey("p/2027-01-05/mapo/" + leaf);
  assert.equal(k.b, "mapo"); assert.equal(k.date, "2027-01-05"); assert.equal(k.staff, "s1abc");
  assert.equal(parseLeaf("bad_leaf"), null);
  assert.equal(parseKey("p/2027-01-05/nowhere/" + leaf), null);
  // 시간 순서 = 문자열 순서
  const a = leafOf({ t: T0, staff: "s1", kind: "in", off: false, q: "aaaaaa" }), b = leafOf({ t: T0 + 1, staff: "s1", kind: "in", off: false, q: "aaaaaa" });
  assert.ok(a < b);
});

test("정상 짝짓기", () => {
  const sh = pairShifts([P("s1", "in", T0), P("s1", "out", T0 + 9 * H + 5 * M)], T0 + 20 * H);
  assert.equal(sh.length, 1);
  assert.equal(sh[0].st, "ok"); assert.equal(sh[0].min, 545); assert.equal(sh[0].date, "2027-01-05");
});

test("퇴근 누락: 출근이 두 번 연속", () => {
  const sh = pairShifts([P("s1", "in", T0), P("s1", "in", T0 + 24 * H), P("s1", "out", T0 + 32 * H)], T0 + 40 * H);
  assert.deepEqual(sh.map(s => s.st), ["noout", "ok"]);
  assert.equal(sh[0].date, "2027-01-05"); assert.equal(sh[1].date, "2027-01-06");
});

test("출근 누락: 퇴근만 있음", () => {
  const sh = pairShifts([P("s1", "out", T0 + 9 * H)], T0 + 20 * H);
  assert.equal(sh[0].st, "noin"); assert.equal(sh[0].in, null); assert.equal(sh[0].date, "2027-01-05");
});

test("16시간 넘으면 짝짓지 않음", () => {
  const sh = pairShifts([P("s1", "in", T0), P("s1", "out", T0 + PAIR_MAX_MS + M)], T0 + 30 * H);
  assert.deepEqual(sh.map(s => s.st), ["noout", "noin"]);
});

test("자정 넘김: 23시 출근 → 다음 날 3시 퇴근은 출근일, 240분", () => {
  const tin = Date.UTC(2027, 0, 5, 14, 0); // 23:00 KST
  const sh = pairShifts([P("s1", "in", tin), P("s1", "out", tin + 4 * H)], tin + 10 * H);
  assert.equal(sh.length, 1); assert.equal(sh[0].st, "ok"); assert.equal(sh[0].min, 240); assert.equal(sh[0].date, "2027-01-05");
});

test("열린 근무: 16시간 이내면 open, 넘으면 noout", () => {
  assert.equal(pairShifts([P("s1", "in", T0)], T0 + 3 * H)[0].st, "open");
  assert.equal(pairShifts([P("s1", "in", T0)], T0 + 17 * H)[0].st, "noout");
  const w = working(pairShifts([P("s1", "in", T0), P("s2", "in", T0), P("s2", "out", T0 + H)], T0 + 2 * H));
  assert.equal(w.get("s1"), T0); assert.equal(w.has("s2"), false);
});

test("직원별로 따로 짝짓고, 시각 순으로 정렬해서 본다", () => {
  const sh = pairShifts([P("s2", "out", T0 + 8 * H), P("s1", "out", T0 + 9 * H), P("s2", "in", T0), P("s1", "in", T0 + H)], T0 + 20 * H);
  assert.equal(sh.length, 2); assert.ok(sh.every(s => s.st === "ok"));
  assert.equal(sh.find(s => s.staff === "s1").min, 480);
});

test("fix 반영: void, add, move(사진 유지), move한 기록을 다시 void", () => {
  const a = P("s1", "in", T0, { ph: "ph/x" }), b = P("s1", "in", T0 + 24 * H);
  let eff = applyFixes([a, b], [{ id: "f1", op: "void", target: b.id, at: 1 }]);
  assert.deepEqual(eff.map(p => p.id), [a.id]);
  eff = applyFixes([a], [{ id: "f2", op: "add", b: "mapo", staff: "s1", kind: "out", t: T0 + 8 * H, note: "퇴근 누락 보정", at: 1 }]);
  assert.equal(eff.length, 2);
  const added = eff.find(p => p.id === "m_f2");
  assert.equal(added.fix, "f2"); assert.equal(added.note, "퇴근 누락 보정"); assert.equal(added.b, "mapo");
  eff = applyFixes([a], [{ id: "f3", op: "move", target: a.id, t: T0 + 30 * M, note: "시각 고침", at: 1 }]);
  assert.equal(eff.length, 1);
  assert.equal(eff[0].id, "v_f3"); assert.equal(eff[0].t, T0 + 30 * M); assert.equal(eff[0].ph, "ph/x");
  assert.equal(eff[0].moved, true); assert.equal(eff[0].from, T0); assert.equal(eff[0].staff, "s1"); assert.equal(eff[0].kind, "in");
  eff = applyFixes([a], [{ id: "f5", op: "void", target: "v_f4", at: 2 }, { id: "f4", op: "move", target: a.id, t: T0 + M, at: 1 }]);
  assert.equal(eff.length, 0, "at 순서대로 적용");
  eff = applyFixes([a], [{ id: "f6", op: "void", target: "없는id", at: 1 }]);
  assert.equal(eff.length, 1, "없는 대상은 무시");
  // 같은 밀리초: id 순서로는 void(fa)가 add(fz)보다 앞이지만, 대상이 생긴 뒤에 적용돼야 한다
  eff = applyFixes([a], [{ id: "fz", op: "add", b: "mapo", staff: "s1", kind: "out", t: T0 + H, at: 5 }, { id: "fa", op: "void", target: "m_fz", at: 5 }]);
  assert.deepEqual(eff.map(p => p.id), [a.id]);
});

test("isDup: 같은 종류 3분 안만 중복", () => {
  const eff = [P("s1", "in", T0)];
  assert.equal(isDup(eff, "s1", "in", T0 + 2 * M), true);
  assert.equal(isDup(eff, "s1", "in", T0 + 4 * M), false);
  assert.equal(isDup(eff, "s1", "out", T0 + M), false);
  assert.equal(isDup(eff, "s2", "in", T0 + M), false);
});
