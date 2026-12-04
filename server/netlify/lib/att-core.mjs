// 오르노 출퇴근 — 순수 계산(저장소·네트워크 없음). 서버(att.mjs)가 쓰고 테스트가 직접 부른다.
// 시간대는 한국 시각(UTC+9 고정). 기록 하나 = "punch", 출근~퇴근 한 쌍 = "shift".

export const BR = { mapo: "마포본점", hapjeong: "합정점", mokdong: "목동점", sinyongsan: "신용산점", seoulstation: "서울역점", seongsu: "성수점", magok: "마곡점" };
export const BIDS = Object.keys(BR);
export const KST = 9 * 3600e3;
export const PAIR_MAX_MS = 16 * 3600e3; // 출근 후 이 안에 찍은 퇴근만 한 근무로 본다
export const DUP_MS = 3 * 60e3;         // 같은 사람·같은 종류를 이 안에 또 찍으면 중복

/* ---------- 날짜 ---------- */
export const kstDate = ms => new Date(ms + KST).toISOString().slice(0, 10);
export const kstHM = ms => new Date(ms + KST).toISOString().slice(11, 16);
export const kstMonth = ms => kstDate(ms).slice(0, 7);
export const addDays = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export function monthDays(month) {
  const out = [];
  for (let d = month + "-01"; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}
export const prevMonth = month => addDays(month + "-01", -1).slice(0, 7);
export const nextMonth = month => addDays(month + "-28", 4).slice(0, 7);
export const DATE_RE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTH_RE = /^20\d\d-(0[1-9]|1[0-2])$/;

/* ---------- 키 ----------
   leaf = <시각 36진수 9자리>_<직원id>_<in|out>_<표시>_<요청id 6자리>
   시각 칸 길이가 같아서 문자열 순서 = 시간 순서.
   표시: l=사진·실시간, f=사진·오프라인(기기 시각), a=얼굴 확인·실시간, b=얼굴 확인·오프라인 */
const LEAF_RE = /^([0-9a-z]{9})_(s[0-9a-z]{1,30})_(in|out)_([lfab])_([0-9a-z]{6})$/;
export const STAFF_RE = /^s[0-9a-z]{1,30}$/;
export const q6 = q => (String(q || "").toLowerCase().replace(/[^0-9a-z]/g, "") + "000000").slice(0, 6);
const flagOf = (off, face) => face ? (off ? "b" : "a") : (off ? "f" : "l");
export const leafOf = ({ t, staff, kind, off, face, q }) => `${Math.floor(t).toString(36).padStart(9, "0")}_${staff}_${kind}_${flagOf(off, face)}_${q6(q)}`;
export function parseLeaf(leaf) {
  const m = LEAF_RE.exec(String(leaf));
  return m ? { leaf: m[0], t: parseInt(m[1], 36), staff: m[2], kind: m[3], off: m[4] === "f" || m[4] === "b", face: m[4] === "a" || m[4] === "b", q: m[5] } : null;
}
export const punchKey = (b, leaf) => `p/${kstDate(parseLeaf(leaf).t)}/${b}/${leaf}`;
export const photoKey = (b, leaf) => "ph" + punchKey(b, leaf).slice(1);
export function parseKey(key) {
  const m = /^ph?\/(\d{4}-\d{2}-\d{2})\/([a-z]+)\/([^/]+)$/.exec(String(key));
  if (!m || !BIDS.includes(m[2])) return null;
  const p = parseLeaf(m[3]);
  return p ? { ...p, date: m[1], b: m[2] } : null;
}

/* ---------- 수정 반영 ----------
   punch: {id, b, staff, kind, t, off, ph?, fix?, note?, moved?, from?}
   fix:   {id, op:"add"|"void"|"move", target?, b?, staff?, kind?, t?, note?, at}
   실제 기록 id = leaf, 추가한 기록 id = "m_"+fix.id, 옮긴 기록 id = "v_"+fix.id
   (옮긴 기록이나 추가한 기록도 다시 옮기거나 취소할 수 있다) */
export function applyFixes(punches, fixes) {
  const map = new Map(punches.map(p => [p.id, p]));
  const order = [...fixes].sort((a, b) => (a.at - b.at) || String(a.id).localeCompare(String(b.id)));
  const run = f => {
    if (f.op === "add") { map.set("m_" + f.id, { id: "m_" + f.id, b: f.b, staff: f.staff, kind: f.kind, t: f.t, off: false, fix: f.id, note: f.note || "" }); return true; }
    const p = map.get(f.target);
    if (!p) return false;
    map.delete(f.target);
    if (f.op === "move") map.set("v_" + f.id, { ...p, id: "v_" + f.id, t: f.t, moved: true, from: p.from ?? p.t, fix: f.id, note: f.note || "" });
    return true;
  };
  // 같은 밀리초에 저장된 수정은 순서를 알 수 없다. 대상이 아직 없는 취소·옮김은 미뤄 두었다가 대상이 생기면 적용한다.
  const pending = [];
  for (const f of order) {
    if (!run(f)) { pending.push(f); continue; }
    for (let i = 0; i < pending.length; i++) if (run(pending[i])) { pending.splice(i, 1); i = -1; }
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

/* ---------- 짝짓기 ----------
   shift: {staff, b, date, in, out, min, st}  st: ok(정상) | open(근무 중) | noout(퇴근 누락) | noin(출근 누락)
   근무는 출근한 날짜(KST)에 붙인다. 출근 누락은 퇴근한 날짜에 붙인다. */
export function pairShifts(punches, now) {
  const by = new Map();
  for (const p of punches) { if (!by.has(p.staff)) by.set(p.staff, []); by.get(p.staff).push(p); }
  const out = [];
  const mk = (a, b, st) => ({ staff: (a || b).staff, b: (a || b).b, date: kstDate((a || b).t), in: a, out: b, min: st === "ok" ? Math.floor((b.t - a.t) / 60e3) : 0, st });
  for (const list of by.values()) {
    list.sort((x, y) => (x.t - y.t) || (x.kind === "in" ? -1 : 1));
    let open = null;
    for (const p of list) {
      if (p.kind === "in") {
        if (open) out.push(mk(open, null, "noout"));
        open = p;
      } else if (open && p.t - open.t <= PAIR_MAX_MS) {
        out.push(mk(open, p, "ok")); open = null;
      } else {
        if (open) { out.push(mk(open, null, "noout")); open = null; }
        out.push(mk(null, p, "noin"));
      }
    }
    if (open) out.push(mk(open, null, now - open.t <= PAIR_MAX_MS ? "open" : "noout"));
  }
  return out.sort((x, y) => (x.in || x.out).t - (y.in || y.out).t);
}

export const isDup = (punches, staff, kind, t) => punches.some(p => p.staff === staff && p.kind === kind && Math.abs(t - p.t) < DUP_MS);
export const working = shifts => new Map(shifts.filter(s => s.st === "open").map(s => [s.staff, s.in.t]));
