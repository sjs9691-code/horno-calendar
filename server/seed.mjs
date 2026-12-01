// 최초 1회: 서버 비밀값과 접속 코드를 만들어 config.json으로 저장한다.
// 사용: node seed.mjs <출력 경로>   → 그다음 `netlify blobs:set horno27 config --input <출력 경로>`
// 코드는 화면에만 한 번 출력된다. 저장소에 커밋하지 말 것.
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) { console.error("usage: node seed.mjs <config.json path>"); process.exit(1); }
const BIDS = ["mapo", "hapjeong", "mokdong", "sinyongsan", "seoulstation", "seongsu", "magok"];
const NAMES = ["마포본점", "합정점", "목동점", "신용산점", "서울역점", "성수점", "마곡점"];
const secret = randomBytes(32).toString("hex");
const hash = code => createHmac("sha256", secret).update("code:" + code).digest("hex");
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const adminCode = Array.from({ length: 10 }, () => ALPHA[randomInt(ALPHA.length)]).join("");
// 점장 코드: 헷갈리는 글자(0/o, 1/l/i) 뺀 소문자+숫자 8자 (약 1조 가지) — 무차별 대입에 충분히 버팀
const LOW = "abcdefghjkmnpqrstuvwxyz23456789";
const used = new Set();
const pin = () => { let c; do { c = Array.from({ length: 8 }, () => LOW[randomInt(LOW.length)]).join(""); } while (used.has(c)); used.add(c); return c; };
const codes = { admin: { h: hash(adminCode), v: 1 } };
const plain = [["관리자", adminCode]];
BIDS.forEach((b, i) => { const c = pin(); codes[b] = { h: hash(c), v: 1 }; plain.push([NAMES[i] + " 점장", c]); });
writeFileSync(out, JSON.stringify({ secret, codes }), "utf8");
for (const [k, v] of plain) console.log(k + "\t" + v);
