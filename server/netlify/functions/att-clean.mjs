// 오르노 출퇴근 — 매일 03:00(KST) 정리: 90일 지난 사진, 만료된 연결 코드, 하루 지난 코드 틀림 기록
// 출퇴근 시각 기록(p/)과 수정 이력(fx/)은 지우지 않는다.
import { getStore } from "@netlify/blobs";
import { kstDate, addDays } from "../lib/att-core.mjs";

export const config = { schedule: "0 18 * * *" };
const KEEP_DAYS = 90, SWEEP_DAYS = 30; // 91~120일 전 날짜를 매일 훑는다(며칠 실행이 빠져도 따라잡음)

export async function clean(att, now = Date.now()) {
  const today = kstDate(now), out = { photos: 0, pairs: 0, throttles: 0, tries: 0 };
  // 코드 시도 기록: try/<범위>/<구간 번호>/<임의값> — 값이 시도 시각
  const { blobs: tries } = await att.list({ prefix: "try/" });
  for (const x of tries) { const v = await att.get(x.key, { type: "json" }); if (!(now - v < 864e5)) { await att.delete(x.key); out.tries++; } }
  for (let i = KEEP_DAYS + 1; i <= KEEP_DAYS + SWEEP_DAYS; i++) {
    const d = addDays(today, -i);
    // 출퇴근 사진(ph/), 얼굴 불일치 시도 사진(fph/)과 그 기록(fail/)
    for (const prefix of [`ph/${d}/`, `fph/${d}/`, `fail/${d}/`]) {
      const { blobs } = await att.list({ prefix });
      await Promise.all(blobs.map(x => att.delete(x.key)));
      if (prefix !== `fail/${d}/`) out.photos += blobs.length;
    }
  }
  for (const [prefix, dead, k] of [["pair/", v => !v || v.exp < now, "pairs"], ["throttle/", v => !v || now - v.t > 864e5, "throttles"]]) {
    const { blobs } = await att.list({ prefix });
    for (const x of blobs) if (dead(await att.get(x.key, { type: "json" }))) { await att.delete(x.key); out[k]++; }
  }
  return out;
}

export default async () => {
  const r = await clean(getStore({ name: "horno-att", consistency: "strong" }));
  console.log("att-clean", JSON.stringify(r));
};
