import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { memStore } from "./memstore.mjs";
import { handle } from "../netlify/functions/att.mjs";
import { clean } from "../netlify/functions/att-clean.mjs";

const ORIGIN = "https://sjs9691-code.github.io";
const H = 3600e3, M = 60e3;
const codeHash = (secret, code) => createHmac("sha256", secret).update("code:" + code).digest("hex");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]).toString("base64");

let att, cal, clock, ip;
const now = () => clock;
beforeEach(() => {
  att = memStore();
  cal = memStore({ config: { secret: "calsecret", codes: { admin: { h: codeHash("calsecret", "admin-code-1"), v: 1 } }, open: true } });
  clock = Date.UTC(2027, 0, 5, 0, 0); // 09:00 KST
  ip = "1.1.1.1";
});
async function call(a, body = {}, token, method = "POST") {
  const req = new Request("https://x/att", {
    method, headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: method === "POST" ? JSON.stringify({ a, ...body }) : undefined
  });
  const res = await handle(req, { ip }, { att, cal, now });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}
async function admin() { return (await call("login", { code: "admin-code-1" })).body.token; }
async function kiosk(at, b = "hapjeong") {
  const { body: { code } } = await call("pair.new", { b }, at);
  return (await call("pair", { code, label: "카운터 폰" })).body.token;
}
/* 이름(사진) 방식 흐름 테스트용: 얼굴 인식 제외(nf) 직원으로 만든다 */
async function setup() {
  const at = await admin();
  let r = await call("staff.add", { b: "hapjeong", names: ["김민지", "이수현", "김민지"] }, at);
  for (const s of r.body.staff) r = await call("staff.save", { id: s.id, b: s.b, name: s.name, nf: true }, at);
  const kt = await kiosk(at);
  return { at, kt, staff: r.body.staff };
}

test("로그인: 열린 모드여도 토큰 없이는 401, 틀린 코드 401, 10번 틀리면 429", async () => {
  assert.equal((await call("today")).status, 401);
  assert.equal((await call("login", { code: "wrong" })).status, 401);
  for (let i = 0; i < 9; i++) await call("login", { code: "wrong" });
  const r = await call("login", { code: "admin-code-1" });
  assert.equal(r.status, 429);
  ip = "2.2.2.2";
  assert.equal((await call("login", { code: "admin-code-1" })).status, 200);
});

test("동시에 몰아서 보내도 같은 IP는 10번까지만 확인", async () => {
  const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => call("pair", { code: String(100000 + i) })));
  assert.ok(rs.filter(r => r.status === 429).length >= 15, "15번 이상은 429");
});

test("연결 코드는 IP를 바꿔도 전체 1분에 30번까지만", async () => {
  const rs = [];
  for (let i = 0; i < 35; i++) { ip = "9.9.9." + i; rs.push(await call("pair", { code: "123456" })); }
  assert.equal(rs.filter(r => r.status === 429).length, 5);
  clock += 61e3; ip = "8.8.8.8";
  assert.equal((await call("pair", { code: "123456" })).status, 401, "다음 1분에는 다시 확인");
});

test("관리자 코드 버전이 바뀌면 기존 토큰 무효, 7일 지나면 만료", async () => {
  const at = await admin();
  assert.equal((await call("devices", {}, at)).status, 200);
  clock += 7 * 24 * H + M;
  assert.equal((await call("devices", {}, at)).status, 401);
  clock -= 7 * 24 * H + M;
  const cfg = await cal.get("config", { type: "json" }); cfg.codes.admin.v = 2; await cal.setJSON("config", cfg);
  assert.equal((await call("devices", {}, at)).status, 401);
});

test("CORS: 허용 출처만, OPTIONS 204", async () => {
  const r = await call("x", {}, null, "OPTIONS");
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
});

test("연결 코드: 한 번만, 10분 지나면 거절, 매장 기기 토큰으로 관리자 동작 불가", async () => {
  const at = await admin();
  const { body: { code } } = await call("pair.new", { b: "hapjeong" }, at);
  assert.match(code, /^\d{6}$/);
  const ok = await call("pair", { code, label: "폰" });
  assert.equal(ok.status, 200); assert.equal(ok.body.branch, "합정점");
  assert.equal((await call("pair", { code })).status, 401);
  const c2 = (await call("pair.new", { b: "hapjeong" }, at)).body.code;
  clock += 11 * M;
  assert.equal((await call("pair", { code: c2 })).status, 401);
  assert.equal((await call("today", {}, ok.body.token)).status, 401);
  assert.equal((await call("roster", {}, at)).status, 401);
});

test("직원 한꺼번에 추가: 중복 이름 건너뜀, 같은 지점 같은 이름 거절", async () => {
  const { at, staff } = await setup();
  assert.deepEqual(staff.filter(s => s.b === "hapjeong").map(s => s.name).sort(), ["김민지", "이수현"]);
  const r = await call("staff.save", { b: "hapjeong", name: "김민지" }, at);
  assert.equal(r.status, 400); assert.match(r.body.error, /김민지B/);
  assert.equal((await call("staff.save", { b: "mapo", name: "김민지" }, at)).status, 200);
});

test("명단 → 출근 → 근무 중 → 3분 안 중복 409 → 퇴근하면 근무시간", async () => {
  const { kt, staff } = await setup();
  const kim = staff.find(s => s.name === "김민지");
  let r = await call("roster", {}, kt);
  assert.equal(r.body.branch, "합정점"); assert.equal(r.body.staff.length, 2); assert.equal(r.body.staff[0].since, null);
  r = await call("punch", { staff: kim.id, kind: "in", photo: JPEG, q: "q1aaaaaa" }, kt);
  assert.equal(r.status, 200); assert.equal(r.body.name, "김민지");
  assert.equal(r.body.roster.staff.find(s => s.id === kim.id).since, clock);
  clock += 2 * M;
  r = await call("punch", { staff: kim.id, kind: "in", photo: JPEG, q: "q2bbbbbb" }, kt);
  assert.equal(r.status, 409); assert.match(r.body.error, /방금 출근/);
  clock += 9 * H;
  r = await call("punch", { staff: kim.id, kind: "out", photo: JPEG, q: "q3cccccc" }, kt);
  assert.equal(r.body.min, 9 * 60 + 2);
  assert.equal(r.body.roster.staff.find(s => s.id === kim.id).since, null);
  assert.equal(r.body.roster.staff.find(s => s.id === kim.id).left, clock, "오늘 퇴근 시각");
  assert.equal(r.body.roster.staff.find(s => s.name === "이수현").left, null);
});

test("같은 요청 재전송은 1건만 저장", async () => {
  const { kt, staff } = await setup();
  const id = staff[0].id;
  await call("punch", { staff: id, kind: "in", photo: JPEG, q: "same01xx" }, kt);
  clock += 5 * M;
  const r = await call("punch", { staff: id, kind: "in", photo: JPEG, q: "same01xx" }, kt);
  assert.equal(r.status, 200);
  assert.equal([...att.m.keys()].filter(k => k.startsWith("p/")).length, 1);
});

test("오프라인 기록: 기기 시각 사용(24시간 안), 범위 밖이면 서버 시각, 둘 다 f 표시", async () => {
  const { kt, staff } = await setup();
  let r = await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "off1aaaa", dt: clock - 2 * H }, kt);
  assert.equal(r.body.t, clock - 2 * H);
  r = await call("punch", { staff: staff[1].id, kind: "in", photo: JPEG, q: "off2aaaa", dt: clock - 30 * H }, kt);
  assert.equal(r.body.t, clock);
  assert.ok([...att.m.keys()].filter(k => k.startsWith("p/")).every(k => k.includes("_f_")));
});

test("사진 형식 오류 400, 퇴사자·다른 지점 직원 거절", async () => {
  const { at, kt, staff } = await setup();
  assert.equal((await call("punch", { staff: staff[0].id, kind: "in", photo: Buffer.from("not jpeg").toString("base64"), q: "bad1aaaa" }, kt)).status, 400);
  await call("staff.save", { id: staff[0].id, b: "hapjeong", name: staff[0].name, on: false }, at);
  assert.equal((await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "bad2aaaa" }, kt)).status, 400);
  const other = (await call("staff.save", { b: "mapo", name: "박서준" }, at)).body.staff.find(s => s.name === "박서준");
  assert.equal((await call("punch", { staff: other.id, kind: "in", photo: JPEG, q: "bad3aaaa" }, kt)).status, 400);
  assert.equal((await call("roster", {}, kt)).body.staff.length, 1, "퇴사자는 명단에서 빠짐");
});

test("잘못 찍었어요: 같은 기기 2분 안만 취소, 다른 기기 403", async () => {
  const { at, kt, staff } = await setup();
  const r = await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "undo1aaa" }, kt);
  const kt2 = await kiosk(at);
  assert.equal((await call("undo", { leaf: r.body.leaf }, kt2)).status, 403);
  const u = await call("undo", { leaf: r.body.leaf }, kt);
  assert.equal(u.status, 200);
  assert.equal(u.body.roster.staff.find(s => s.id === staff[0].id).since, null);
  const r2 = await call("punch", { staff: staff[1].id, kind: "in", photo: JPEG, q: "undo2aaa" }, kt);
  clock += 3 * M;
  assert.equal((await call("undo", { leaf: r2.body.leaf }, kt)).status, 403);
});

test("기기 연결 해제 → 그 기기 401, devices 목록에서 빠짐", async () => {
  const { at, kt } = await setup();
  const d = (await call("devices", {}, at)).body.devices;
  assert.equal(d.length, 1); assert.equal(d[0].label, "카운터 폰"); assert.equal(d[0].b, "hapjeong");
  await call("dev.off", { id: d[0].id }, at);
  assert.equal((await call("roster", {}, kt)).status, 401);
  assert.equal((await call("devices", {}, at)).body.devices.length, 0);
});

test("월별: 월말 밤 출근 → 다음 달 1일 새벽 퇴근도 한 근무", async () => {
  const { at, kt, staff } = await setup();
  clock = Date.UTC(2027, 0, 31, 14, 0); // 1/31 23:00 KST
  await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "mm1aaaaa" }, kt);
  clock += 4 * H; // 2/1 03:00 KST
  await call("punch", { staff: staff[0].id, kind: "out", photo: JPEG, q: "mm2aaaaa" }, kt);
  const at2 = await admin(); // 처음 토큰은 7일이 지나 만료
  assert.equal((await call("month", { b: "hapjeong", month: "2027-01" }, at)).status, 401);
  const r = await call("month", { b: "hapjeong", month: "2027-01" }, at2);
  assert.equal(r.status, 200);
  const sh = r.body.shifts.filter(s => s.staff === staff[0].id);
  assert.equal(sh.length, 1); assert.equal(sh[0].st, "ok"); assert.equal(sh[0].min, 240); assert.equal(sh[0].date, "2027-01-31");
  const feb = await call("month", { b: "hapjeong", month: "2027-02" }, at2);
  assert.equal(feb.body.shifts.length, 0, "2월 표에는 출근 누락으로 잡히지 않음");
});

test("확인할 것 → 퇴근 시각 넣기(add) → 사라짐, 시각 고치기(move), 취소(void), 이력 남음", async () => {
  const { at, kt, staff } = await setup();
  const id = staff[0].id;
  const r1 = await call("punch", { staff: id, kind: "in", photo: JPEG, q: "fx1aaaaa" }, kt);
  clock += 20 * H;
  let iss = await call("issues", { month: "2027-01" }, at);
  assert.equal(iss.body.items.length, 1); assert.equal(iss.body.items[0].st, "noout"); assert.equal(iss.body.items[0].name, "김민지");
  const t0 = r1.body.t;
  assert.equal((await call("fix", { op: "add", b: "hapjeong", staff: id, kind: "out", t: t0 + 8 * H, note: "퇴근 누락 보정" }, at)).status, 200);
  iss = await call("issues", { month: "2027-01" }, at);
  assert.equal(iss.body.items.length, 0);
  await call("fix", { op: "move", b: "hapjeong", target: r1.body.leaf, t: t0 - 30 * M }, at);
  let m = await call("month", { b: "hapjeong", month: "2027-01" }, at);
  const s = m.body.shifts.find(x => x.staff === id);
  assert.equal(s.min, 8 * 60 + 30); assert.equal(s.in.moved, true); assert.ok(s.in.ph, "옮긴 기록도 사진 유지");
  await call("fix", { op: "void", b: "hapjeong", target: s.out.id, tm: s.out.t }, at);
  m = await call("month", { b: "hapjeong", month: "2027-01" }, at);
  assert.equal(m.body.shifts.find(x => x.staff === id).st, "noout");
  assert.equal(m.body.fixes.length, 3);
  assert.equal((await call("fix", { op: "add", b: "hapjeong", staff: "s없음", kind: "out", t: t0 }, at)).status, 400);
  const fut = await call("fix", { op: "add", b: "hapjeong", staff: id, kind: "out", t: clock + 2 * H }, at);
  assert.equal(fut.status, 400); assert.match(fut.body.error, /아직 오지 않은/);
});

test("다른 달로 옮기기: 하루 안은 되고, 멀리는 거절", async () => {
  const { kt, staff } = await setup();
  clock = Date.UTC(2027, 0, 31, 14, 0); // 1/31 23:00 KST
  const at = await admin();
  const r = await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "mv1aaaaa" }, kt);
  clock += 40 * 24 * H;
  const at2 = await admin();
  const far = await call("fix", { op: "move", b: "hapjeong", target: r.body.leaf, t: Date.UTC(2027, 1, 20, 0, 0) }, at2);
  assert.equal(far.status, 400); assert.match(far.body.error, /하루 안/);
  assert.equal((await call("fix", { op: "move", b: "hapjeong", target: r.body.leaf, t: r.body.t + 2 * H }, at2)).status, 200);
  const feb = await call("month", { b: "hapjeong", month: "2027-02" }, at2);
  assert.equal(feb.body.shifts.filter(s => s.staff === staff[0].id).length, 1, "2월 1일 01:00으로 옮긴 기록이 2월에 보임");
  assert.ok(at);
});

test("오늘: 지점별 근무·기기 접속, 사진 받기", async () => {
  const { at, kt, staff } = await setup();
  const r = await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "td1aaaaa" }, kt);
  const t = await call("today", {}, at);
  assert.equal(t.body.date, "2027-01-05");
  const hj = t.body.branches.find(b => b.b === "hapjeong");
  assert.equal(hj.shifts.length, 1); assert.equal(hj.shifts[0].st, "open");
  assert.equal(hj.devices.length, 1); assert.equal(hj.devices[0].seen, clock);
  const ph = await call("photo", { key: hj.shifts[0].in.ph }, at);
  assert.equal(ph.status, 200); assert.equal(ph.body.data, JPEG);
  assert.equal((await call("photo", { key: "config" }, at)).status, 400);
  assert.equal((await call("photo", { key: hj.shifts[0].in.ph }, kt)).status, 401);
  assert.ok(r.body.leaf);
});

test("정리: 90일 지난 사진·만료 코드·하루 지난 시도 기록만 지움", async () => {
  const { at, kt, staff } = await setup();
  await call("punch", { staff: staff[0].id, kind: "in", photo: JPEG, q: "cl1aaaaa" }, kt);
  await call("pair.new", { b: "mapo" }, at);
  await call("login", { code: "wrong" });
  clock += 95 * 24 * H;
  await call("punch", { staff: staff[0].id, kind: "out", photo: JPEG, q: "cl2aaaaa" }, kt);
  const r = await clean(att, clock);
  const keys = [...att.m.keys()];
  assert.equal(keys.filter(k => k.startsWith("ph/")).length, 1, "최근 사진만 남음");
  assert.equal(keys.filter(k => k.startsWith("p/")).length, 2, "출퇴근 기록은 남음");
  assert.equal(keys.filter(k => k.startsWith("pair/")).length, 0);
  assert.equal(keys.filter(k => k.startsWith("try/")).length, 0, "하루 지난 코드 시도 기록 지움");
  assert.equal(r.photos, 1);
});
