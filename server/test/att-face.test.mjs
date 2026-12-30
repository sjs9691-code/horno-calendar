import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { memStore } from "./memstore.mjs";
import { handle } from "../netlify/functions/att.mjs";
import { encodeDesc, keyFrom } from "../netlify/lib/face.mjs";

const ORIGIN = "https://sjs9691-code.github.io";
const M = 60e3;
const codeHash = (secret, code) => createHmac("sha256", secret).update("code:" + code).digest("hex");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]).toString("base64");
const vec = f => Array.from({ length: 1024 }, (_, i) => f(i));
const A = i => (i % 2 ? 0.5 : 0), B = i => (i % 2 ? 0 : 0.5);
const near = (f, amp, seed = 1) => encodeDesc(vec(i => f(i) + amp * Math.sin((i + seed) * 12.9898)));
const STRANGER = encodeDesc(vec(() => -0.5));

let att, cal, clock, key;
const now = () => clock;
beforeEach(() => {
  att = memStore();
  cal = memStore({ config: { secret: "calsecret", codes: { admin: { h: codeHash("calsecret", "admin-code-1"), v: 1 } } } });
  clock = Date.UTC(2027, 0, 5, 0, 0);
  key = keyFrom(randomBytes(32).toString("base64"));
});
async function call(a, body = {}, token, faceKey = key) {
  const req = new Request("https://x/att", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: JSON.stringify({ a, ...body }) });
  const res = await handle(req, { ip: "1.1.1.1" }, { att, cal, now, faceKey });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
let qn = 0;
const q = () => "q" + (qn++) + "abcdef";
async function setup() {
  const at = (await call("login", { code: "admin-code-1" })).body.token;
  const staff = (await call("staff.add", { b: "hapjeong", names: ["김민지", "이수현"] }, at)).body.staff;
  const { code } = (await call("pair.new", { b: "hapjeong" }, at)).body;
  const kt = (await call("pair", { code, label: "태블릿" })).body.token;
  await call("pin.set", { b: "hapjeong", pin: "2468" }, at);
  const id = n => staff.find(s => s.name === n).id;
  return { at, kt, kim: id("김민지"), lee: id("이수현") };
}
async function enrolled() {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  assert.equal((await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2), near(A, 0.01, 3)] }, s.kt)).status, 200);
  assert.equal((await call("face.enroll", { et, staff: s.lee, samples: [near(B, 0.01, 1), near(B, 0.01, 2), near(B, 0.01, 3)] }, s.kt)).status, 200);
  return { ...s, et };
}
const facePunch = (kt, kind, desc, extra = {}) => call("punch", { kind, desc, photo: JPEG, q: q(), real: 0.9, live: 0.8, ...extra }, kt);

test("점장 번호: 정하지 않았으면 403, 틀리면 401, 맞으면 등록 목록(특징값은 안 내려감)", async () => {
  const at = (await call("login", { code: "admin-code-1" })).body.token;
  await call("staff.add", { b: "hapjeong", names: ["김민지"] }, at);
  const { code } = (await call("pair.new", { b: "hapjeong" }, at)).body;
  const kt = (await call("pair", { code })).body.token;
  assert.equal((await call("face.list", { pin: "1111" }, kt)).status, 403);
  assert.equal((await call("pin.set", { b: "hapjeong", pin: "12" }, at)).status, 400, "4~6자리");
  const p = await call("pin.set", { b: "hapjeong", pin: "2468" }, at);
  assert.equal(p.body.pins.hapjeong, true);
  assert.equal((await call("face.list", { pin: "0000" }, kt)).status, 401);
  for (let i = 0; i < 9; i++) await call("face.list", { pin: "0000" }, kt);
  assert.equal((await call("face.list", { pin: "2468" }, kt)).status, 429, "10번 틀리면 15분 잠금");
  clock += 16 * M;
  const ok = await call("face.list", { pin: "2468" }, kt);
  assert.equal(ok.status, 200); assert.ok(ok.body.et); assert.equal(ok.body.staff[0].fc, false);
  assert.equal((await call("face.list", { et: ok.body.et }, kt)).status, 200, "15분 안에는 번호 없이");
});

test("등록: 샘플끼리 다르면 거절, 다른 직원과 같은 얼굴이면 거절(대리 출근 준비 차단), 특징값은 암호화", async () => {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  const bad = await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01), near(B, 0.01)] }, s.kt);
  assert.equal(bad.status, 400); assert.equal(bad.body.code, "inconsistent");
  assert.equal((await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2), near(A, 0.01, 3)] }, s.kt)).status, 200);
  const dupe = await call("face.enroll", { et, staff: s.lee, samples: [near(A, 0.01, 4), near(A, 0.01, 5), near(A, 0.01, 6)] }, s.kt);
  assert.equal(dupe.status, 409); assert.equal(dupe.body.code, "similar"); assert.match(dupe.body.error, /김민지/);
  const stored = [...att.m.entries()].filter(([k]) => k.startsWith("face/"));
  assert.equal(stored.length, 1);
  assert.ok(!stored[0][1].includes("samples"), "저장값에 평문이 없음");
  const list = await call("face.list", { et }, s.kt);
  assert.ok(!JSON.stringify(list.body).includes("samples"));
  assert.equal(list.body.staff.find(x => x.id === s.kim).fc, true);
  assert.equal((await call("face.enroll", { et: "가짜", staff: s.kim, samples: [] }, s.kt)).status, 401);
});

test("얼굴 출근: 일치하면 그 직원으로 기록(표시 a, 일치도 저장), 이미 출근이면 409 already", async () => {
  const s = await enrolled();
  const r = await facePunch(s.kt, "in", near(A, 0.05, 9));
  assert.equal(r.status, 200); assert.equal(r.body.name, "김민지"); assert.ok(r.body.score >= 0.5);
  assert.ok(r.body.leaf.includes("_a_"));
  const v = JSON.parse(att.m.get([...att.m.keys()].find(k => k.startsWith("p/"))));
  assert.equal(v.real, 0.9); assert.ok(v.score >= 0.5);
  clock += 5 * M;
  const again = await facePunch(s.kt, "in", near(A, 0.05, 10));
  assert.equal(again.status, 409); assert.equal(again.body.code, "already"); assert.equal(again.body.name, "김민지"); assert.equal(again.body.since, r.body.t);
  const ok = await facePunch(s.kt, "in", near(A, 0.05, 10), { confirm: true });
  assert.equal(ok.status, 200, "confirm이면 그대로 기록");
});

test("출근 없이 퇴근은 409 notin, confirm이면 기록", async () => {
  const s = await enrolled();
  const r = await facePunch(s.kt, "out", near(B, 0.05));
  assert.equal(r.status, 409); assert.equal(r.body.code, "notin"); assert.equal(r.body.name, "이수현");
  assert.equal((await facePunch(s.kt, "out", near(B, 0.05), { confirm: true })).status, 200);
});

test("불일치: 기록하지 않고 불일치 시도로 남김(사진 포함), 본사 확인할 것에 보임", async () => {
  const s = await enrolled();
  const r = await facePunch(s.kt, "in", STRANGER);
  assert.equal(r.status, 403); assert.equal(r.body.code, "nomatch");
  assert.equal([...att.m.keys()].filter(k => k.startsWith("p/")).length, 0);
  assert.equal([...att.m.keys()].filter(k => k.startsWith("fail/")).length, 1);
  const iss = await call("issues", { month: "2027-01" }, s.at);
  assert.equal(iss.body.fails.length, 1);
  const f = iss.body.fails[0];
  assert.equal(f.branch, "합정점"); assert.equal(f.kind, "in"); assert.ok(f.guessName); assert.equal(f.real, 0.9);
  const ph = await call("photo", { key: f.ph }, s.at);
  assert.equal(ph.status, 200); assert.equal(ph.body.data, JPEG);
});

test("비슷한 두 사람 사이(1등과 2등 차이 작음)는 엉뚱한 사람으로 기록하지 않고 차단", async () => {
  const s = await enrolled();
  const mid = encodeDesc(vec(() => 0.25)); // A와 B의 정확히 중간
  const r = await facePunch(s.kt, "in", mid);
  assert.equal(r.status, 403); assert.equal(r.body.code, "nomatch");
});

test("오프라인: 불일치면 불일치로만 남고, 일치면 상태가 안 맞아도 묻지 않고 기록", async () => {
  const s = await enrolled();
  const off = await facePunch(s.kt, "in", STRANGER, { dt: clock - 10 * M });
  assert.equal(off.status, 403);
  const fk = [...att.m.keys()].find(k => k.startsWith("fail/"));
  assert.equal(JSON.parse(att.m.get(fk)).off, true);
  await facePunch(s.kt, "in", near(A, 0.05));
  clock += 6 * M;
  const late = await facePunch(s.kt, "in", near(A, 0.05, 3), { dt: clock - M });
  assert.equal(late.status, 200, "오프라인은 already를 묻지 않음");
  assert.ok(late.body.leaf.includes("_b_"));
});

test("이름 방식은 얼굴 인식 제외 직원만, 아니면 403 needface", async () => {
  const s = await enrolled();
  const r = await call("punch", { staff: s.kim, kind: "in", photo: JPEG, q: q() }, s.kt);
  assert.equal(r.status, 403); assert.equal(r.body.code, "needface");
});

test("제외 지정·퇴사 처리·얼굴 삭제를 하면 특징값이 바로 지워짐", async () => {
  const s = await enrolled();
  const has = id => att.m.has("face/" + id);
  assert.ok(has(s.kim) && has(s.lee));
  let r = await call("staff.save", { id: s.kim, b: "hapjeong", name: "김민지", nf: true }, s.at);
  assert.equal(has(s.kim), false); assert.equal(r.body.staff.find(x => x.id === s.kim).fc, false);
  r = await call("staff.save", { id: s.lee, b: "hapjeong", name: "이수현", on: false }, s.at);
  assert.equal(has(s.lee), false);
  // 남은 등록 얼굴이 없으면 noface
  const nf = await facePunch(s.kt, "in", near(A, 0.05));
  assert.equal(nf.status, 403); assert.equal(nf.body.code, "noface");
  // 제외 직원은 이름 방식으로 찍힘
  assert.equal((await call("punch", { staff: s.kim, kind: "in", photo: JPEG, q: q() }, s.kt)).status, 200);
  const t = await call("face.del", { id: s.kim }, s.at);
  assert.equal(t.status, 200);
});

test("본사: punch.info로 일치도, 직원 목록에 fc, 특징값은 어디에도 안 나감", async () => {
  const s = await enrolled();
  const r = await facePunch(s.kt, "in", near(A, 0.05));
  const info = await call("punch.info", { b: "hapjeong", ids: [r.body.leaf] }, s.at);
  assert.ok(info.body.info[r.body.leaf].score >= 0.5);
  const today = await call("today", {}, s.at);
  assert.equal(today.body.staff.find(x => x.id === s.kim).fc, true);
  assert.equal(today.body.branches.find(b => b.b === "hapjeong").shifts[0].in.face, true);
  assert.ok(!JSON.stringify(today.body).includes("samples"));
  const dev = await call("devices", {}, s.at);
  assert.equal(dev.body.pins.hapjeong, true);
});

test("리뷰: 점장 번호를 동시에 몰아서 보내도 10번 넘게는 비교하지 않음", async () => {
  const s = await setup();
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => call("face.list", { pin: String(1000 + i) }, s.kt)));
  assert.ok(rs.filter(r => r.status === 401).length <= 10, "비교까지 간 시도는 10번 이하");
  assert.ok(rs.filter(r => r.status === 429).length >= 30);
});

test("리뷰: 점장 번호를 바꾸면 이미 받은 등록 권한은 바로 무효", async () => {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  await call("pin.set", { b: "hapjeong", pin: "135790" }, s.at);
  const r = await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2)] }, s.kt);
  assert.equal(r.status, 401); assert.equal(r.body.code, "pin");
  assert.equal((await call("face.list", { et }, s.kt)).status, 401, "옛 권한으로 목록도 못 봄(번호 필요)");
});

test("리뷰: 등록자가 1명뿐이면 기준을 0.65로 올림", async () => {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2)] }, s.kt);
  // A와의 유사도가 약 0.6(예전 기준이면 통과)인 얼굴 → 등록자 1명일 때는 차단
  const weak = encodeDesc(vec(i => A(i) + (i % 2 ? -0.275 : 0.275)));
  const r = await facePunch(s.kt, "in", weak);
  assert.equal(r.status, 403); assert.equal(r.body.code, "nomatch"); assert.equal(r.body.why, "low");
  assert.equal((await facePunch(s.kt, "in", near(A, 0.05))).status, 200);
});

test("오인식 방지: 1등이 기준을 넘어도 2등 직원과 차이가 작으면 기록하지 않고 '헷갈림'으로 막음", async () => {
  const s = await enrolled();
  // 김민지(A) 쪽으로 조금 더 닮았지만 이수현(B)과도 비슷한 얼굴: 예전 규칙(0.5·차이 0.03)이면 김민지로 기록됐을 값
  const blend = encodeDesc(vec(i => 0.53 * A(i) + 0.47 * B(i))); // 김민지 약 0.71, 이수현 약 0.63
  const r = await facePunch(s.kt, "in", blend);
  assert.equal(r.status, 403); assert.equal(r.body.code, "nomatch"); assert.equal(r.body.why, "close");
  assert.match(r.body.error, /다시/);
  assert.equal([...att.m.keys()].filter(k => k.startsWith("p/")).length, 0, "아무 이름으로도 기록하지 않음");
  const f = (await call("issues", { month: "2027-01" }, s.at)).body.fails[0];
  assert.equal(f.why, "close"); assert.equal(f.guessName, "김민지"); assert.ok(f.second >= 0.5);
});

test("인식 실패(시간 초과) 기록: 이유·밝기·사진을 남기고 본사 확인할 것에 보임, 같은 요청은 한 번만", async () => {
  const s = await enrolled();
  const qq = q();
  const r = await call("scanfail", { kind: "in", q: qq, why: "dark", bright: 31.7, real: 0.41, live: 0.9, photo: JPEG }, s.kt);
  assert.equal(r.status, 200);
  await call("scanfail", { kind: "in", q: qq, why: "dark", bright: 31.7, real: 0.41, live: 0.9, photo: JPEG }, s.kt);
  assert.equal([...att.m.keys()].filter(k => k.startsWith("fail/")).length, 1);
  assert.equal((await call("scanfail", { kind: "in", q: q(), why: "<script>", photo: JPEG }, s.kt)).status, 400, "정해진 이유만");
  assert.equal((await call("scanfail", { kind: "in", q: q(), why: "dark" })).status, 401, "기기 연결 필요");
  const f = (await call("issues", { month: "2027-01" }, s.at)).body.fails[0];
  assert.equal(f.scan, "dark"); assert.equal(f.bright, 32); assert.equal(f.guessName, null);
  assert.equal((await call("photo", { key: f.ph }, s.at)).status, 200);
});

test("리뷰: 깨진 템플릿 하나는 건너뛰고 나머지로 계속 인식", async () => {
  const s = await enrolled();
  att.m.set("face/" + s.lee, JSON.stringify({ v: 1, d: Buffer.alloc(60, 1).toString("base64") }));
  const r = await facePunch(s.kt, "in", near(A, 0.05));
  assert.equal(r.status, 200); assert.equal(r.body.name, "김민지");
});

test("리뷰: 서버도 가짜·살아 있는 얼굴 점수 최소값을 확인, 같은 요청의 불일치 기록은 한 번만", async () => {
  const s = await enrolled();
  const lowLive = await call("punch", { kind: "in", desc: near(A, 0.05), photo: JPEG, q: q(), real: 0.9, live: 0.2 }, s.kt);
  assert.equal(lowLive.status, 400); assert.equal(lowLive.body.code, "live");
  assert.equal((await call("punch", { kind: "in", desc: near(A, 0.05), photo: JPEG, q: q() }, s.kt)).status, 400, "점수 없이 보내면 거절");
  const qq = q();
  await call("punch", { kind: "in", desc: STRANGER, photo: JPEG, q: qq, real: 0.9, live: 0.9 }, s.kt);
  clock += 30e3;
  await call("punch", { kind: "in", desc: STRANGER, photo: JPEG, q: qq, real: 0.9, live: 0.9, dt: clock - 10e3 }, s.kt);
  assert.equal([...att.m.keys()].filter(k => k.startsWith("fail/")).length, 1);
});

test("FACE_KEY가 없으면 얼굴 기능은 503", async () => {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt, null)).body.et;
  assert.equal((await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2)] }, s.kt, null)).status, 503);
  assert.equal((await call("punch", { kind: "in", desc: near(A, 0.01), photo: JPEG, q: q() }, s.kt, null)).status, 503);
});

/* 2026-12-29 신용산·마포: 서로 다른 직원이 0.5를 넘어 등록이 막혔다. off만큼 떨어뜨리면 유사도가 정해진다(0.2937 → 0.55) */
const shift = (off, seed) => encodeDesc(vec(i => A(i) + off + 0.01 * Math.sin((i + seed) * 12.9898)));
async function enrollLee(samples) {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2), near(A, 0.01, 3)] }, s.kt);
  return { s, r: await call("face.enroll", { et, staff: s.lee, samples }, s.kt) };
}
test("등록: 다른 사람끼리도 나오는 정도(0.55)로 닮으면 등록된다", async () => {
  const { r } = await enrollLee([shift(0.2937, 4), shift(0.2937, 5), shift(0.2937, 6)]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
test("등록: 5장 가운데 1장만 우연히 많이 닮아도 막지 않는다", async () => {
  const { r } = await enrollLee([shift(0.2, 4), shift(0.2937, 5), shift(0.2937, 6), shift(0.2937, 7), shift(0.2937, 8)]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
test("등록: 전체적으로 같은 사람 수준(0.7)이면 여전히 막는다", async () => {
  const { r } = await enrollLee([shift(0.237, 4), shift(0.237, 5), shift(0.237, 6)]);
  assert.equal(r.status, 409); assert.equal(r.body.code, "similar");
});
test("두 이름에 같은 얼굴이 등록돼 있어도 출근은 기록되지 않는다", async () => {
  const { bestMatch, decodeDesc } = await import("../netlify/lib/face.mjs");
  const a = [1, 2, 3].map(n => decodeDesc(near(A, 0.01, n))), b = [4, 5, 6].map(n => decodeDesc(near(A, 0.01, n)));
  const m = bestMatch(decodeDesc(near(A, 0.01, 9)), [{ staff: "x", samples: a }, { staff: "y", samples: b }]);
  assert.equal(m.ok, false); assert.equal(m.why, "close");
});

/* 2026-12-30: 얼굴이 안 되면 이름+사진으로 남기기(fb), 다른 조명 얼굴 추가 등록(add) */
const byNameFb = (s, extra = {}) => call("punch", { staff: s.kim, kind: "in", photo: JPEG, q: q(), fb: true, ...extra }, s.kt);
test("이름+사진(fb): 얼굴 등록된 직원은 방금 두 번 실패한 뒤에만, '사진만' 기록으로 남는다", async () => {
  const s = await enrolled();
  assert.equal((await byNameFb(s)).body.code, "needface", "실패 없이 바로는 안 됨");
  await facePunch(s.kt, "in", STRANGER);
  assert.equal((await byNameFb(s)).body.code, "needface", "한 번으로는 안 됨");
  await call("scanfail", { kind: "in", q: q(), why: "blink", photo: JPEG }, s.kt);
  const r = await byNameFb(s);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.name, "김민지"); assert.ok(r.body.leaf.includes("_l_"));
  assert.equal(JSON.parse(att.m.get([...att.m.keys()].find(k => k.startsWith("p/")))).fb, true);
  assert.ok([...att.m.keys()].some(k => k.startsWith("ph/")), "사진이 남는다");
});
test("이름+사진(fb): 10분 지난 실패는 치지 않고, fb 표시가 없으면 예전처럼 막는다", async () => {
  const s = await enrolled();
  await facePunch(s.kt, "in", STRANGER); await facePunch(s.kt, "in", STRANGER);
  assert.equal((await call("punch", { staff: s.kim, kind: "in", photo: JPEG, q: q() }, s.kt)).body.code, "needface");
  clock += 11 * M;
  assert.equal((await byNameFb(s)).body.code, "needface");
});
test("이름+사진(fb): 얼굴을 아직 등록하지 않은 직원은 바로 된다", async () => {
  const s = await setup();
  assert.equal((await byNameFb(s)).status, 200);
});
test("이름+사진(fb): 인터넷이 끊겨 쌓였던 것은 버리지 않고 찍은 시각으로 기록한다", async () => {
  const s = await enrolled(), dt = clock - 60 * M;
  const r = await byNameFb(s, { dt });
  assert.equal(r.status, 200); assert.equal(r.body.t, dt); assert.equal(r.body.off, true);
});
test("추가 등록: 기존 얼굴을 지우지 않고 더해서, 두 조명 모두 인식한다", async () => {
  const s = await enrolled();
  const day = n => shift(0.25, n);
  assert.equal((await facePunch(s.kt, "in", day(20))).status === 200 && (await facePunch(s.kt, "in", shift(0.3, 20))).status, 403, "전에는 낮 얼굴이 안 됨");
  const r = await call("face.enroll", { et: s.et, staff: s.kim, add: true, samples: [shift(0.29, 4), shift(0.29, 5), shift(0.29, 6)] }, s.kt);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.added, true);
  clock += 5 * M;
  assert.equal((await facePunch(s.kt, "in", shift(0.3, 21), { confirm: true })).body.name, "김민지");
  clock += 5 * M;
  assert.equal((await facePunch(s.kt, "in", near(A, 0.02, 30), { confirm: true })).body.name, "김민지", "예전 조명도 그대로");
});
test("추가 등록: 기존 얼굴과 전혀 다르면 거절하고 기존 것을 지킨다", async () => {
  const s = await setup();
  const et = (await call("face.list", { pin: "2468" }, s.kt)).body.et;
  await call("face.enroll", { et, staff: s.kim, samples: [near(A, 0.01, 1), near(A, 0.01, 2)] }, s.kt);
  const before = att.m.get("face/" + s.kim);
  const r = await call("face.enroll", { et, staff: s.kim, add: true, samples: [near(B, 0.01, 1), near(B, 0.01, 2)] }, s.kt);
  assert.equal(r.status, 409); assert.equal(r.body.code, "differs"); assert.equal(att.m.get("face/" + s.kim), before);
});
