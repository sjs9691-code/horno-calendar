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
