# 오르노 출퇴근 기록 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 매장 기기에서 이름 누르고 사진 찍어 출퇴근을 남기고, 본사가 전 지점 근태를 확인·수정·내려받는 기능을 오르노 툴에 추가한다.

**Architecture:**
- 순수 계산(`att-core.mjs`)과 서버 입출력(`att.mjs`)을 분리한다.
- 저장은 Netlify Blobs `horno-att` 스토어다. 기록은 내용을 키에 담은 불변 키로 남기고, 수정은 별도 `fx` 기록으로 덧씌운다.
- 화면은 GitHub Pages 정적 페이지 두 개(`kiosk/`, `attendance/`)이고, 기존 캘린더 코드와 분리한다.

**Tech Stack:** Node 24 / Netlify Functions v2 / @netlify/blobs 8.2 / vanilla JS / `node:test`

**Spec:** `docs/superpowers/specs/2026-12-04-attendance-design.md`

## Global Constraints
- 시간대는 한국 시각 UTC+9로 고정한다(서머타임 없음). 날짜 문자열은 `YYYY-MM-DD`.
- 기록 키 형식:
  - 출퇴근: `p/<YYYY-MM-DD>/<b>/<t36>_<staffId>_<in|out>_<l|f>_<q6>`
  - 사진: `ph/…`(끝부분 같음)
  - 수정: `fx/<YYYY-MM>/<b>/<id>`
- 지점 id: mapo, hapjeong, mokdong, sinyongsan, seoulstation, seongsu, magok
- 근무 짝짓기 상한 16시간. 중복 찍기 3분. 기기 바로 취소 2분. 연결 코드 10분. 관리자 토큰 7일. 코드 틀림 15분에 10회. 사진 200KB 이하이고 JPEG. 사진 보관 90일.
- CORS는 `https://sjs9691-code.github.io`만 허용한다.
- 출퇴근 API는 캘린더의 `config.open`(열린 모드)을 보지 않는다.
- 사용자에게 보이는 글은 전부 한국어 존댓말로 짧게 쓴다.
- 기존 `api.mjs`·`app.js`·`styles.css`는 수정하지 않는다. `index.html`은 메뉴 링크 한 줄만 추가한다.
- 매장 기기 화면은 오래된 안드로이드 기기를 고려해 popover, `color-mix`, `:has`를 쓰지 않는다.

## Review Focus

| # | 상황 | 기대 동작 | 테스트 위치 |
|---|---|---|---|
| 1 | 인터넷이 끊긴 채 찍고 나중에 재전송, 응답이 유실돼 같은 요청이 두 번 감 | 기록은 1건만 남는다 | Task 2 `punch 재전송` |
| 2 | 밤 11시 출근 → 다음 날 새벽 퇴근, 월말이 끼는 경우 포함 | 한 근무로 짝지어지고 출근일에 붙는다 | Task 1 `자정 넘김`, Task 2 `month 다음 달 1일` |
| 3 | 직원이 다른 이름을 눌러 찍고 바로 "잘못 찍었어요" | 그 기록이 빠지고 상태가 원래대로 돌아간다. 다른 기기나 2분 뒤에는 거절 | Task 2 `undo` |
| 4 | 관리자가 퇴근 누락에 퇴근 시각을 넣거나 시각을 옮김 | 누락이 사라지고 근무시간이 계산되며 이력이 남는다 | Task 1 `fix 반영`, Task 2 `fix` |
| 5 | 본사에서 연결을 끊은 기기, 퇴사 처리된 직원 | 기기는 401을 받고 연결 화면으로 돌아간다. 퇴사자는 찍을 수 없다 | Task 2 `dev.off`, `퇴사자` |

---

### Task 1: 계산 모듈 `att-core.mjs`

**Files:**
- Create: `server/netlify/lib/att-core.mjs`
- Test: `server/test/att-core.test.mjs`

**Interfaces:**
- 상수: `BR`, `BIDS`, `KST`, `PAIR_MAX_MS`(16h), `DUP_MS`(3m)
- 날짜: `kstDate(ms)→"YYYY-MM-DD"`, `kstHM(ms)→"HH:MM"`, `kstMonth(ms)`, `addDays(date,n)`, `monthDays(month)→[date]`, `prevMonth(month)`, `nextMonth(month)`
- 키
  - `leafOf({t,staff,kind,off,q})→string`
  - `parseLeaf(leaf)→{t,staff,kind,off,q,leaf}|null`
  - `punchKey(b,leaf)→"p/<date>/<b>/<leaf>"`
  - `photoKey(b,leaf)`
  - `parseKey(key)→{b,date,leaf,...parseLeaf}|null`
- `applyFixes(punches, fixes)→effective[]`
  - punch 모양: `{id, b, staff, kind, t, off, ph?, fix?, note?, moved?, from?}`
  - id 규칙: 실제 기록은 leaf, 추가는 `m_<fxid>`, 옮김은 `v_<fxid>`
  - `fixes`를 `at` 순서로 적용한다. `void`는 id 삭제, `add`는 새 punch, `move`는 원래 punch를 지우고 새 시각으로 다시 넣으며 사진·직원·종류는 유지한다.
- `pairShifts(effective, now)→shift[]`
  - shift 모양: `{staff, b, date, in, out, min, st}`, `st ∈ ok|open|noout|noin`
- `isDup(effective, staff, kind, t)→bool`
- `working(shifts)→Map(staff→since)`

- [ ] 실패하는 테스트를 쓴다. 다룰 경우:
  - KST 경계: UTC 14:59 / 15:00
  - leaf 왕복(만들고 다시 읽기)
  - 정상 짝짓기
  - 퇴근 누락: 출근이 두 번 연속
  - 출근 누락: 퇴근만 있음
  - 16시간 초과
  - 자정 넘김: 23:00 출근 → 다음 날 03:00 퇴근이면 date는 출근일, 근무 240분
  - 열린 근무: 16시간 이내면 open, 넘으면 noout
  - fix: void, add, move(사진 유지, moved 표시), move 뒤 그 id를 다시 void
  - isDup: 2분 → true, 4분 → false, 다른 종류면 false
- [ ] `cd ~/horno-calendar-api && node --test test/att-core.test.mjs`를 실행해 실패하는지 확인한다.
- [ ] 구현한다.
- [ ] 테스트가 통과하는지 확인하고 커밋한다.

### Task 2: API `att.mjs`

**Files:**
- Create: `server/netlify/functions/att.mjs`
- Test: `server/test/att.test.mjs`, `server/test/memstore.mjs`

**Interfaces:**
- `export async function handle(req, ctx, stores)` — `stores = {att, cal}`. 둘 다 `get(key,{type})`, `set`, `setJSON`, `delete`, `list({prefix})`를 가진다.
- `export default (req, ctx) => handle(req, ctx, {att: getStore({name:"horno-att",consistency:"strong"}), cal: getStore({name:"horno27",consistency:"strong"})})`
- `export const config = { path: "/att" }`
- 요청 형식: `{a: "<action>", ...}`. 매장 기기와 관리자는 `Authorization: Bearer`로 인증한다.
- 동작:

| 구분 | 동작 |
|---|---|
| 매장 기기 | `pair {code,label}` · `roster` · `punch {staff,kind,photo,q,dt?}` · `undo {leaf}` |
| 관리자 | `login {code}` · `today {date?}` · `month {b,month}` · `issues {month}` · `photo {key}` · `staff.save {id?,b,name,on}` · `staff.add {b,names}` · `pair.new {b}` · `devices` · `dev.off {id}` · `fix {op,b,target?,staff?,kind?,t?,note?}` |

- 응답 모양:
  - roster: `{b, branch, staff:[{id,name,since}], now}`
  - punch: `{ok, name, kind, t, leaf, min?, roster}`
  - month: `{b, month, staff:[{id,name,on}], shifts:[shift(+in/out 정보)], fixes}`
  - today: `{date, now, branches:[{b, branch, staff, shifts, devices:[{id,label,seen}]}], issues: n}`
  - issues: `{month, items:[{b,branch,staff,name,date,st,shift}]}`

- [ ] 메모리 저장소와 통합 테스트를 쓴다. 다룰 흐름:
  - 로그인: 틀림 → 맞음. 11번째 틀리면 429
  - `pair.new` → `pair`: 코드는 한 번만 쓸 수 있고, 만료되면 거절
  - `staff.add` → `roster`
  - `punch`: 정상 / 3분 안 중복 409 / 같은 q 재전송이면 1건만 / 사진 형식 오류 400 / 퇴사자 거절
  - 퇴근하면 `min` 반환
  - `undo`: 같은 기기 2분 안 → 성공. 다른 기기 → 403
  - `month`: 다음 달 1일 새벽 퇴근까지 짝지음
  - `fix` add/move/void 반영
  - `issues`, `photo`
  - `dev.off` 뒤 그 기기 요청 → 401
  - 관리자 코드 버전이 바뀌면 토큰 무효
  - CORS 헤더
- [ ] 테스트가 실패하는지 확인 → 구현 → 통과 확인 → 커밋한다.

### Task 3: 정리 예약 함수 `att-clean.mjs`
**Files:** Create `server/netlify/functions/att-clean.mjs`, Test 추가 `server/test/att.test.mjs`
- `export async function clean(store, now)`: 다음을 지운다.
  - `ph/<d>/` (d는 91~120일 전)
  - 만료된 `pair/`
  - 하루 지난 `throttle/`
- `export const config = { schedule: "0 18 * * *" }`
- [ ] 테스트(오래된 사진만 지워지는지) → 구현 → 통과 → 커밋한다.

### Task 4: 서버 배포와 실서버 점검
- [ ] `server/netlify/{functions,lib}`를 `~/horno-calendar-api`로 복사하고 `netlify deploy --prod --dir public --functions netlify/functions --skip-functions-cache`로 배포한다.
- [ ] curl로 확인한다.
  - OPTIONS·CORS
  - 관리자 로그인(코드는 `접속코드_관리용.txt`)
  - `pair.new` → `pair` → `staff.add`(테스트 직원) → `punch` → `today`
- [ ] 끝나면 테스트 직원은 퇴사 처리한다. 테스트 키는 `netlify blobs:delete horno-att <key>`로 지운다.

### Task 5: 매장 기기 화면 `kiosk/`
**Files:** Create `kiosk/index.html`, `kiosk/kiosk.js`, `kiosk/kiosk.css`, `kiosk/manifest.webmanifest`
- 화면 흐름은 설계 문서 "매장 기기 화면"과 "편의 기능"을 따른다: 연결 → 명단(2구역) → 확인 → 촬영(3·2·1, 어두우면 1회 재촬영) → 완료(5초, 잘못 찍었어요).
- 그 밖에 오프라인 큐, Wake Lock, 지점 이름 3초 누르기 메뉴, 401 처리, 연결 직후 카메라 권한 확인.
- [ ] 브라우저 확인: getUserMedia를 캔버스 스트림으로 대체해서 전체 흐름을 돈다. 휴대폰 390×844와 태블릿 1024×768 두 크기로 본다.
- [ ] 커밋한다.

### Task 6: 본사 관리 화면 `attendance/`
**Files:** Create `attendance/index.html`, `attendance/att.js`, `attendance/att.css`; Modify `index.html`(메뉴 링크 한 줄)
- 로그인, 탭 5개(오늘·월별·확인할 것·직원·기기), 하루 상세(사진·시각 고치기·취소·기록 추가·이력), 엑셀 내려받기, 연결 코드 창(카운트다운·문구 복사).
- [ ] 브라우저 확인: 실서버 테스트 데이터로 탭마다 확인하고, 라이트·다크 모드와 모바일 크기도 본다.
- [ ] 커밋하고 push(GitHub Pages 배포)한 뒤 실주소에서 확인한다.

### Task 7: 문서 PDF와 메모리
- [ ] `오르노캘린더\` 아래(저장소 밖)에 PDF 3개를 만든다: 출퇴근_사진촬영_동의서.pdf, 출퇴근_매장부착_안내문.pdf, 출퇴근_기기연결_안내.pdf
- [ ] README 출퇴근 섹션을 추가하고, 프로젝트 메모리를 갱신한다.
