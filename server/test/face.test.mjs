import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { similarity, bestMatch, decodeDesc, encodeDesc, seal, open, keyFrom, THRESH, GAP } from "../netlify/lib/face.mjs";
import { leafOf, parseLeaf } from "../netlify/lib/att-core.mjs";

const vec = (v, n = 1024) => Array.from({ length: n }, (_, i) => (typeof v === "function" ? v(i) : v));

test("유사도: Human match.similarity와 같은 값", () => {
  const a = vec(0);
  assert.equal(similarity(a, a), 1);
  assert.equal(similarity(a, vec(0.3)), 0.53);   // dist = 25*92.16 = 2304, root 48 → (1-.48-.2)/.6
  assert.equal(similarity(a, vec(0.1)), 1);      // 1을 넘으면 1로 자름
  assert.equal(similarity(a, vec(0.5)), 0);      // 0 아래는 0
  assert.equal(similarity(a, vec(0, 512)), 0, "길이가 다르면 0");
});

test("bestMatch: 1등이 기준 이상이고 2등과 차이가 나야 일치", () => {
  const A = vec(i => (i % 2 ? 0.3 : 0)), B = vec(i => (i % 2 ? 0 : 0.3));
  const t = [{ staff: "sA", samples: [A] }, { staff: "sB", samples: [B] }];
  let m = bestMatch(vec(i => (i % 2 ? 0.29 : 0.01)), t);
  assert.equal(m.staff, "sA"); assert.ok(m.ok); assert.ok(m.score >= THRESH); assert.ok(m.gap >= GAP);
  m = bestMatch(vec(0.15), t);
  assert.equal(m.ok, false, "둘 다 비슷하면 차단");
  m = bestMatch(vec(0.9), t);
  assert.equal(m.ok, false, "아무와도 안 닮으면 차단");
  assert.equal(bestMatch(A, []).ok, false);
  // 직원마다 샘플 중 가장 비슷한 값을 쓴다
  m = bestMatch(A, [{ staff: "sA", samples: [vec(0.9), A] }]);
  assert.equal(m.score, 1);
});

/* 2026-12-21 실제 매장 데이터: 다른 사람끼리도 0.42~0.59가 나와서 기준을 올림.
   P에서 ±c만큼 떨어진 벡터의 유사도 = (0.8 - 1.6c) / 0.6 */
const away = c => vec(i => (i % 2 ? c : -c));
test("bestMatch(강화): 0.62 이상 + 2등과 0.12 이상 차이일 때만 인정, 이유(low/close)를 돌려줌", () => {
  const P = vec(0);
  const t = (a, b) => [{ staff: "sA", samples: [away(a)] }, { staff: "sB", samples: [away(b)] }];
  let m = bestMatch(P, t(0.2375, 0.3));            // 0.70 vs 0.53 → 차이 0.17
  assert.equal(m.score, 0.7); assert.equal(m.ok, true); assert.equal(m.why, null);
  m = bestMatch(P, t(0.2375, 0.26));               // 0.70 vs 0.64 → 차이 0.06: 둘 사이에서 헷갈림
  assert.equal(m.ok, false); assert.equal(m.why, "close"); assert.equal(m.staff, "sA");
  m = bestMatch(P, t(0.275, 0.45));                // 0.60: 예전엔 통과, 이제는 낮음
  assert.equal(m.score, 0.6); assert.equal(m.ok, false); assert.equal(m.why, "low");
  assert.ok(THRESH >= 0.62 && GAP >= 0.12);
});
test("bestMatch(강화): 등록자가 1명뿐이면 0.65 이상이어야 인정", () => {
  const P = vec(0);
  assert.equal(bestMatch(P, [{ staff: "sA", samples: [away(0.26)] }]).ok, false, "0.64는 차단");
  const m = bestMatch(P, [{ staff: "sA", samples: [away(0.2375)] }]);
  assert.equal(m.ok, true); assert.equal(m.score, 0.7);
});

test("특징값 인코딩 왕복과 검증", () => {
  const a = vec(i => Math.sin(i) / 3);
  const back = decodeDesc(encodeDesc(a));
  assert.equal(back.length, 1024);
  assert.ok(Math.abs(back[5] - a[5]) < 1e-6);
  assert.equal(decodeDesc("abc"), null);
  assert.equal(decodeDesc(Buffer.alloc(40).toString("base64")), null, "너무 짧음");
  assert.equal(decodeDesc(Buffer.from(new Float32Array(vec(NaN, 128)).buffer).toString("base64")), null, "NaN");
});

test("암호화 왕복, 다른 키로는 못 엶, 평문이 안 보임", () => {
  const key = keyFrom(randomBytes(32).toString("base64"));
  const s = seal({ samples: ["SECRETVALUE"] }, key);
  assert.equal(s.v, 1); assert.ok(!JSON.stringify(s).includes("SECRETVALUE"));
  assert.deepEqual(open(s, key), { samples: ["SECRETVALUE"] });
  assert.throws(() => open(s, keyFrom(randomBytes(32).toString("base64"))));
  assert.throws(() => keyFrom("short"));
});

test("leaf 표시 칸: a=얼굴·실시간, b=얼굴·오프라인, 기존 l/f도 읽힘", () => {
  const t = Date.UTC(2027, 0, 5);
  const a = parseLeaf(leafOf({ t, staff: "s1", kind: "in", off: false, face: true, q: "qqqqqq" }));
  assert.equal(a.face, true); assert.equal(a.off, false);
  const b = parseLeaf(leafOf({ t, staff: "s1", kind: "out", off: true, face: true, q: "qqqqqq" }));
  assert.equal(b.face, true); assert.equal(b.off, true);
  const l = parseLeaf(leafOf({ t, staff: "s1", kind: "in", off: false, q: "qqqqqq" }));
  assert.equal(l.face, false); assert.equal(l.off, false);
  assert.ok(leafOf({ t, staff: "s1", kind: "in", off: true, q: "q" }).includes("_f_"));
});
