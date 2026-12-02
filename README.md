# ☕ 커피챗 with 민석 & 현우

SNUSV 세미운영진 박민석, 박현우에게 커피챗을 신청하는 웹사이트입니다.
[doonghwi/coffeechat](https://github.com/doonghwi/coffeechat) 을 포크해 백엔드를 Vercel 로 옮겼습니다.

- 신청자는 **이름만** 입력하고 들어갑니다.
- 관리자는 입장 화면에서 **관리자** 탭을 누르고 박현우 또는 박민석을 고른 뒤 비밀번호를 입력합니다.
- 관리자는 **＋ 가능한 시간 추가** 에서 날짜와 시작·종료 시각만 골라 올리거나, 주간 시간표를 드래그해 올립니다.
  휴대폰에서는 시작 칸과 끝 칸을 차례로 누릅니다.
- 잘못 올린 시간은 시간표의 초록 칸을 누르거나 「내가 올린 시간」의 ✕ 로 지웁니다. 지워도 이미 들어온 신청은 남습니다.
- 신청 취소 기능은 없습니다. 운영 문서는 Supabase의 `cc_doc` 테이블에서 `coffeechat/production/doc.json` 키로 찾습니다. 수동 정정 시에는 `cc_read`로 읽은 문서의 `rev`를 1 올리고, 함께 받은 행 버전으로 `cc_cas`를 호출합니다. 결과가 `false`면 최신 문서를 다시 읽어 수정합니다. 앱 밖에서 고친 내용은 기존 화면 캐시가 만료된 뒤 보일 수 있습니다.
- 신청자는 달력에서 날짜를 고릅니다. 가능한 날에는 누가 가능한지 색 점(주황 박현우, 파랑 박민석)이 찍힙니다.
  날짜를 누르면 그날의 「박현우 / 박민석 / 두 분 함께 가능한 시간」이 나오고, 하나를 골라 시작·종료 시각(기본 1시간, 최대 2시간)을 정합니다.
  신청된 시간은 신청 화면을 보고 있으면 1분 안에, 그냥 켜 둔 화면이면 20분 안에 빠집니다. 그 전이라도 같은 시간은 한 명만 들어갈 수 있습니다.
- 만나는 방식은 식사 · 커피 · 줌 · 기타 넷이고, 장소는 고르지 않습니다. 하고 싶은 말은 메시지에 적습니다.

## Vercel 배포

1. 작업 브랜치를 포크의 `main` 에 합치고 GitHub 에 push 합니다.
2. [vercel.com/new](https://vercel.com/new) 에서 이 저장소를 Import 합니다. 빌드 설정은 `vercel.json` 에 들어 있어 건드리지 않아도 됩니다.
3. Vercel 프로젝트의 **Settings → Environment Variables**에서 아래 Supabase 변수 세 개를 Production과 Preview에 설정합니다. 기존 Supabase Free 프로젝트에 테이블과 RPC가 준비되어 있으며, 정의는 [supabase/schema.sql](supabase/schema.sql)에 있습니다.
4. 보존할 기존 일정이 있으면 전환 중 쓰기를 잠시 중단합니다. 환경별로 마지막 문서 원문(`rev` 포함)이 Supabase의 같은 키에 있는지 확인합니다. 행이 비어 있으면 `cc_cas`에 `p_version: null`로 원문을 넣고 `cc_read`로 결과를 확인합니다. 그런 뒤 **Redeploy** 하고 신청을 다시 엽니다.
5. 관리자로 로그인해 시간을 올린 뒤 링크를 공유합니다.

저장소를 연결하지 않고 배포하면 신청을 받지 않고 "연결 준비 중" 안내를 보여 줍니다.

### 환경 변수

| 이름 | 필수 | 설명 |
|---|---|---|
| `SUPABASE_URL` | Vercel 필수 | Supabase 프로젝트 URL. 예: `https://<project-ref>.supabase.co` |
| `SUPABASE_KEY` | Vercel 필수 | 서버가 RPC의 `apikey` 헤더로 보내는 프로젝트 publishable 키 또는 기존 anon 키 |
| `COFFEECHAT_DB_SECRET` | Vercel 필수 | `cc_secret`의 `id = 1` 행에 등록된 비밀값. Vercel 서버 환경 변수로만 설정합니다 |
| `ADMIN_PASSWORD` | 아니요 | 관리자 비밀번호. 없으면 `0000` 입니다. `SESSION_SECRET` 이 없으면 이 값이 로그인 쿠키 서명이라, 비밀번호를 바꾸면 기존 로그인이 풀립니다 |
| `SESSION_SECRET` | 아니요 | 관리자 쿠키 서명 키. 없으면 `ADMIN_PASSWORD` 를 씁니다 |

## 소개 문구 고치기

`public/index.html` 의 `id="about"` 구역에 있는 `<p>` 를 고치면 됩니다.

## 로컬 실행과 테스트

Node 24에서 `npm install`로 의존성을 설치합니다. 로컬 서버는 Supabase 변수 세 개가 모두 설정되면 `coffeechat/local/doc.json`을 사용합니다(`VERCEL_ENV`를 지정하면 해당 환경 키를 사용). 설정을 생략하면 메모리에 저장하므로 서버를 재시작할 때 일정이 초기화됩니다.

```bash
npm run dev   # http://localhost:3000
npm test
```

## 구조

```
public/             정적 화면 (입장, 달력 신청, 관리자)
api/schedule.js     공개 일정. 빈 시간만 내보낸다
api/bookings.js     신청 접수
api/admin/*         관리자 로그인, 대시보드, 시간 올리기·지우기 (신청 취소는 없음)
lib/schedule.js     일정 규칙 (순수 함수)
lib/store.js        Supabase RPC로 환경별 문서를 읽고 행 버전이 일치할 때만 갱신한다
lib/doc-cache.js    60분 로컬 캐시와 Vercel Runtime Cache로 반복 조회를 줄인다
lib/http.js         응답, 서명된 관리자 쿠키
supabase/schema.sql 테이블, 권한, 읽기·조건부 쓰기 RPC의 참조 정의
```
