// 오르노 출퇴근 — 얼굴 특징값 비교와 암호화 (순수 함수 + node:crypto)
// 특징값은 브라우저의 Human(faceres)이 만든 숫자 배열. 비교 공식은 Human match.similarity와 같다.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const MATCH = { order: 2, multiplier: 25, min: 0.2, max: 0.8 };
/* 2026-12-21 매장 실데이터(62건): 같은 사람은 보통 0.6~0.9, 다른 사람끼리도 0.42~0.59까지 나왔다.
   그래서 확실할 때만 기록하고, 애매하면 기록하지 않고 다시 찍게 한다(엉뚱한 사람으로 기록되는 것보다 낫다). */
export const THRESH = 0.62;       // 이 이상이어야 같은 사람
export const SOLO = 0.65;         // 비교할 다른 직원이 없을 때(등록자 1명)는 2등 차이 규칙이 의미 없으니 기준을 올린다
export const GAP = 0.12;          // 1등과 2등(다른 직원)의 차이가 이 이상이어야 인정
export const ENROLL_SELF = 0.6;   // 등록 샘플끼리 이 이상 닮아야 함
export const ENROLL_OTHER = 0.62; // 같은 지점 다른 직원과 전체적으로(중앙값) 이 이상 닮으면 등록 거절. 다른 사람끼리도 0.59까지 나와서 출퇴근 기준과 같게 둔다
const LEN_MIN = 128, LEN_MAX = 2048;

export function similarity(a, b, o = MATCH) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; sum += d * d; }
  const dist = Math.round(100 * o.multiplier * sum) / 100;
  if (dist === 0) return 1;
  const norm = (1 - Math.sqrt(dist) / 100 - o.min) / (o.max - o.min);
  return Math.round(100 * Math.max(Math.min(norm, 1), 0)) / 100;
}

/* 두 사람의 샘플 묶음이 전체적으로 얼마나 닮았는지(모든 짝의 중앙값). 한 장만 우연히 닮은 것에 흔들리지 않는다 */
export function groupSimilarity(as, bs) {
  const v = as.flatMap(a => bs.map(b => similarity(a, b))).sort((x, y) => x - y), h = v.length >> 1;
  return !v.length ? 0 : v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
}

/* templates: [{staff, samples:[number[]]}] → 가장 비슷한 직원과 2등과의 차이
   why: null(인정) | "low"(누구와도 충분히 닮지 않음) | "close"(두 직원 사이에서 헷갈림) */
export function bestMatch(desc, templates) {
  const scored = templates.map(t => ({ staff: t.staff, score: Math.max(0, ...t.samples.map(s => similarity(desc, s))) }))
    .sort((x, y) => y.score - x.score);
  if (!scored.length) return { ok: false, staff: null, score: 0, second: 0, gap: 0, why: "low" };
  const [best, next] = scored, second = next ? next.score : 0, gap = Math.round(100 * (best.score - second)) / 100;
  const why = best.score < (next ? THRESH : SOLO) ? "low" : next && gap < GAP ? "close" : null;
  return { ok: !why, staff: best.staff, score: best.score, second, gap, why };
}

export const encodeDesc = arr => Buffer.from(new Float32Array(arr).buffer).toString("base64");
export function decodeDesc(b64) {
  if (typeof b64 !== "string" || b64.length > 20000) return null;
  const buf = Buffer.from(b64, "base64");
  if (buf.length % 4 || buf.length / 4 < LEN_MIN || buf.length / 4 > LEN_MAX) return null;
  const f = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const out = Array.from(f);
  return out.every(Number.isFinite) ? out : null;
}

/* AES-256-GCM. 저장 형식 {v:1, d: base64(iv 12 | tag 16 | 암호문)} */
export function keyFrom(s) {
  const k = Buffer.from(String(s || ""), "base64");
  if (k.length !== 32) throw new Error("FACE_KEY는 32바이트(base64)여야 해요.");
  return k;
}
export function seal(obj, key) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return { v: 1, d: Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64") };
}
export function open(sealed, key) {
  const b = Buffer.from(sealed.d, "base64"), d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
}
