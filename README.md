# 오르노 마케팅 캘린더 2027

공휴일·절기·외식 기념일·축제·외국인 연휴에 제철 식재료 56종과 오르노 메뉴 적용 아이디어를 겹친 2027년 마케팅 달력.

- 주소: https://sjs9691-code.github.io/horno-calendar/
- 연간표로 바로 열기(본사 공유용): https://sjs9691-code.github.io/horno-calendar/?view=year
- 정적 사이트(GitHub Pages). 빌드 과정 없음.
- 보기: 달력 · 목록 · 제철 메뉴 · 연간표(본사 연간계획표 양식: 신메뉴·마케팅·운영·비고 × 1~12월, A4 가로 한 장 인쇄)
- 본사 2026 연간계획표의 메뉴 출시 실적·매장 오픈일·반복 운영 항목을 2027 일정에 반영. 공개 저장소라 내부 운영 세부 항목은 넣지 않음

## 관리자·점장 (공유 기능)

로그인하지 않으면 지금처럼 달력만 보이고, 접속 코드로 로그인하면 공유 기능이 열려요.

| | 관리자 | 점장 |
| --- | --- | --- |
| 실행 일정 (체험단·릴스·샤오홍슈 등) | 등록·수정·삭제, 지점별 완료 현황 | 자기 지점 + 전 지점 일정만 보기, 완료 체크·메모 |
| 공지 | 작성·수정·삭제·고정, 지점별 읽음 확인 | 읽기 (안 읽은 공지는 배지·배너로 표시) |
| 알림 | 점장 완료 체크가 배지·배너로 옴 | 새 공지가 배지·배너로 옴 |
| 접속 코드 | 관리자·지점 코드 변경 (바꾸면 그 코드의 기존 로그인 만료) | — |

- 서버: Netlify 사이트 `horno-calendar-api` (Functions + Blobs), 코드는 `server/`. 배포: `server/`를 저장소 밖 폴더(`~/horno-calendar-api`)로 복사 → `npm install` → `netlify deploy --prod --dir public --functions netlify/functions`
- 접속 코드는 저장소에 두지 않아요. 처음 코드는 `server/seed.mjs`로 만들어 `netlify blobs:set horno27 config --input <파일>`로 넣었어요.
- 화면은 1분마다, 그리고 앱으로 돌아올 때 새 공지·체크를 받아 와요(실시간 푸시 아님).

## 출퇴근 기록 (2026-12 추가)

매장 기기에서 이름을 누르고 사진을 찍어 출퇴근을 남기고, 본사가 전 지점 근태를 확인해요. 얼굴 인식은 하지 않고 사진만 증빙으로 남겨요.

- **매장 화면:** https://sjs9691-code.github.io/horno-calendar/kiosk/
  - 본사가 발급한 6자리 연결 코드로 한 번 연결해요.
  - 흐름: 이름 → 출근/퇴근 → 3초 뒤 촬영 → 완료. 5초 안에는 "잘못 찍었어요"로 바로 취소할 수 있어요.
  - 인터넷이 끊기면 기기에 보관했다가 연결되면 보내요.
- **본사 화면:** https://sjs9691-code.github.io/horno-calendar/attendance/ (캘린더 ⋯ 메뉴에도 링크가 있어요)
  - 관리자 코드로 로그인해요. 캘린더가 열린 모드여도 여기는 로그인해야 열려요.
  - 탭: 오늘 · 월별(엑셀 내려받기) · 확인할 것(출퇴근 누락) · 직원 · 기기
- **서버:** `/att` 함수(`server/netlify/functions/att.mjs`). 계산은 `server/netlify/lib/att-core.mjs`, Blobs 스토어는 `horno-att`.
  - 매일 03:00(KST)에 `att-clean.mjs`가 90일 지난 사진을 지워요.
- **테스트:** `server/test/`
  - 배포 폴더(`~/horno-calendar-api`)에 `netlify/`와 `test/`를 복사한 뒤 `node --test test/*.test.mjs`로 돌려요.
- **설계·계획:** `docs/superpowers/specs/2026-12-04-attendance-design.md`, `docs/superpowers/plans/2026-12-04-attendance.md`

## 파일

| 파일 | 내용 |
| --- | --- |
| `data.js` | 일정·월별 메모·식재료·아이디어 데이터 (`window.DATA`). 일정 수정은 여기서만 |
| `app.js` | 화면·동작 |
| `styles.css` | 스타일 (라이트·다크·인쇄) |
| `index.html` | 뼈대 |
| `kiosk/` | 출퇴근 매장 화면 |
| `attendance/` | 출퇴근 본사 화면 |

## 일정 고치기

`data.js`의 `events` 배열에서 항목을 고치고 커밋·푸시하면 1~2분 뒤 반영돼요.

- `s` 시작일, `e` 종료일(하루짜리면 생략), `t` 제목, `c` 분류
- `c` 값: `hol` 공휴일 · `iss` 이슈&기념일 · `food` 외식·푸드데이 · `evt` 행사 · `fest` 축제·한강 · `sea` 절기·세시 · `inb` 외국인 연휴 · `act` 오르노 제안 · `menu` 시즌 메뉴 · `etc` 기타·운영
- `d` 설명, `tip` 오르노 활용, `near` 가까운 지점, `k: 1` 월 리본에 표시, `est: 1` 예상 날짜(점선)

메모·완료 체크·내 일정은 각자 브라우저(localStorage)에 저장돼요. 일정의 `s`나 `t`를 바꾸면 그 일정에 달린 메모 연결이 끊기니, 날짜·제목 수정은 꼭 필요할 때만 하세요.
