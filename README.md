<div align="center">

# 🛡️ SecuFlow

**업무 중심 통합 보안 운영 플랫폼**

정보자산 · 조직·임직원 · 보안점검 · 신청·결재 · 컴플라이언스를 하나의 워크스페이스에서
**"오늘 처리할 업무"** 중심으로 운영합니다.

[라이브 데모](https://certsecuflow.vercel.app/) · [소스](https://github.com/kjh9171/cert_secuflow)

`React 19` · `TypeScript` · `Express` · `Vercel Functions` · `Neon Postgres` · `Gemini AI`

</div>

---

## ✨ 핵심 원칙

- **기능 나열이 아니라 업무 흐름**으로 설계 — 사용자가 다음에 할 일을 바로 찾는다
- **역할별 경험 분리** — 관리자·자산담당자·감사자·읽기전용이 각자의 메뉴만 본다
- **진행·기한·담당자 추적** — 모든 중요 업무에 상태·이력·소요시간을 기록
- **실제 실행한 것만 완료로** — 미평가·미점검 상태를 허위로 표시하지 않는다
- **서버 측 RBAC** — 메뉴 숨김은 보조 수단일 뿐, 모든 API에서 인가를 재검증한다

---

## 🧭 업무 중심 메뉴 구조 (7개 영역)

기존 20여 개 기능 탭을 **업무 단위 7개 메뉴**로 통합했습니다. 사이드바는 아코디언으로
선택한 영역의 하위 업무만 펼치고, 미처리 건수를 배지로 표시합니다.

| # | 메뉴 | 하위 업무 (탭) | 접근 가능 역할 |
|:-:|------|----------------|----------------|
| ① | **홈** | 통합 대시보드 | 전체 역할 |
| ② | **조직·임직원** | 조직도·부서, 임직원 목록·이력, 퇴직자 관리·체크리스트¹ | 전체 역할² |
| ③ | **자산·계정** | 정보자산 대장, 섀도우 IT 통제, 자산·계정 생명주기 | OWNER · SECURITY_ADMIN · ASSET_OWNER |
| ④ | **보안점검** | 보안 체크리스트(템플릿 관리 포함), 취약점 진단, 위험분석(Risk), 갭분석 & 운영명세서(SoA), 자가진단 | OWNER · SECURITY_ADMIN |
| ⑤ | **신청·결재** | 신청·결재함 (미리보기/승인자 처리) | OWNER · SECURITY_ADMIN · ASSET_OWNER · VIEWER³ |
| ⑥ | **컴플라이언스·보고** | 법규, 운영현황 보고 센터, 보고·감사 증적, 기간별 통계, 인쇄·공식 결재 양식, 감사 로그(무결성 체인) | OWNER · SECURITY_ADMIN · AUDITOR |
| ⑦ | **설정** | 점검항목·스크립트 관리, 회사 설정(워크스페이스·RBAC) | OWNER · SECURITY_ADMIN |

> ¹ `퇴직자 관리` 탭은 **OWNER·SECURITY_ADMIN·ASSET_OWNER**에만 노출됩니다(VIEWER/AUDITOR는 조직도·임직원만).
> ² 메뉴 자체는 전체 역할에 노출되나, 탭 단위 권한은 위각주와 동일하게 서버에서 재검증합니다.
> ³ 승인자(결재) 탭은 **OWNER·SECURITY_ADMIN**만 — VIEWER는 신청 내역/보완 요청만 확인.
> 운영사(파일럿) 전용 메뉴 `설계 파트너·C5/C9 재무`는 운영사 워크스페이스에서만 보입니다.

---

## 👥 역할별 UX (Role-based Experience)

| 역할 | 홈 | 조직·임직원 | 자산·계정 | 보안점검 | 신청·결재 | 컴플라이언스·보고 | 설정 |
|------|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **OWNER** | ✅ | ✅(전체) | ✅ | ✅ | ✅ 본인+승인자 | ✅ | ✅ |
| **SECURITY_ADMIN** | ✅ | ✅(전체) | ✅ | ✅ | ✅ 본인+승인자 | ✅ | ✅ |
| **ASSET_OWNER** | ✅ | ✅(본인) | ✅(본인 자산) | — | ✅ 본인만 | — | — |
| **VIEWER** | ✅(허용 범위) | ✅(읽기) | — | — | ✅ 신청 내역만 | — | — |
| **AUDITOR** | ✅(허용 범위) | ✅(읽기) | — | — | — | ✅ 읽기전용+증적 | — |

- 모든 화면은 **검색·필터·정렬·페이지네이션**을 제공하고, 빈 데이터/로딩/오류 상태를 명시합니다.
- 모바일에서는 사이드바가 드로우어로 전환되고, 데이터 테이블이 가로 스크롤/카드형으로 표시됩니다.
- 화면 숨김은 편의일 뿐, 실제 인가는 `server/store.ts`의 `canPerform(role, action)`이 서버에서 최종 판정합니다.
- 신청·결재는 역할별 3단계로 분리됩니다: **기안**(신청 작성·내 신청) → **결재**(지정 승인자만 승인·반려·보완) → **실행**(Owner·보안관리자, 신청자 본인 제외). 승인 완료 건만 실행 대기함에 나타납니다.

---

## 🎨 디자인 시스템

현대적 B2B SaaS 톤을 통일된 토큰으로 적용합니다.

| 요소 | 값/규칙 |
|------|---------|
| Primary 액션 | Indigo 600 (`#4F46E5`) — "승인·생성·확인" 등 긍정적 액션만 |
| Sidebar | Deep Navy (`#0F172A`) — 상시 좌측, 선택 영역만 아코디언 펼침 |
| Background / Surface | `#F8FAFC` / White — 넓은 여백, 높은 가독성 |
| Border | Light Slate (`#E2E8F0`) — 1px, 절제된 구분 |
| 성공 / 경고 / 위험 | Green · Amber(문자 `#92400E`) · Rose — 상태별 색상 일관 |
| 타이포 | Inter + Pretendard(외부 CDN) — KPI 숫자는 `tabular-nums` |
| 접근성 | `<button aria-expanded>` 아코디언, `role="group"` 하위 메뉴, 명확한 버튼 라벨 |

> **주의**: Pretendard/Google Fonts는 외부 CDN 사용. 폐쇄망 배포 시 `index.html`의 폰트 링크를
> 제거하거나 로컬 번들로 대체해야 합니다.

---

## 🏗 아키텍처

```mermaid
flowchart LR
  B[브라우저 React SPA] -->|정적 자산| V[Vercel Edge / dist]
  B -->|/api/* JSON| F["Vercel Function api/[...path].ts"]
  F --> E["Express createApiApp (server.ts + server/routes)"]
  E --> S[server/store.ts 인메모리 db]
  S --> H[server/audit.ts SHA-256 해시체인]
  S -->|DATABASE_URL| P[(Neon Postgres secuflow_state JSONB 1행)]
  E -->|AI API| A[server/ai.ts Gemini]
```

**요청 흐름**: SPA가 `POST /api/auth/session`으로 이메일+비밀번호를 제출 → jose JWT(HS256, 12h) 발급(레거시 HMAC 토큰은 전환 기간 호환)
→ 이후 모든 `/api/*` 요청은 `Authorization: Bearer <token>`으로 Vercel Function 전달
→ `createApiApp()`(Express)이 `requireAuth` + `canPerform(role, action)`으로 인가
→ 핸들러가 `db`(단일 메모리 객체) 변경 후 `appendAuditRow()` + `saveDatabase()`
→ 응답 직전 `flushDatabaseSync()`가 대기 중인 Neon 쓰기를 커밋.

| 계층 | 파일 | 책임 |
|------|------|------|
| 진입점(로컬) | `server.ts` (`startServer`) | Express + Vite 개발 미들웨어를 단일 포트로 구동 |
| 진입점(Vercel) | `api/[...path].ts` | Express 앱을 서버리스 핸들러로 변환, 응답 후 DB flush |
| API | `server.ts` + `server/routes/*` | 부트스트랩·공통 미들웨어·라우터 마운트, 도메인별 16개 라우터에 엔드포인트 분리 |
| 도메인/상태 | `server/store.ts` | 영속화·테넌트 레지스트리·워크스페이스 스냅샷·RBAC 매트릭스 (시드: `server/seed.ts`, 해시체인: `server/audit.ts`) |
| 계산 | `src/shared/risk.ts` | 리스크 스코어(CIA×위협×취약성), 자가진단 집계, D-Day 계산 |
| 타입 | `src/shared/types.ts` | 전 도메인 타입 단일 소스 |
| AI | `server/ai.ts` | 트리아지·코파일럿·경영 보고서·법규 진단 (Gemini) |
| 알림 | `server/telegram.ts` | 비밀번호·계정 찾기 요청을 관리자 텔레그램으로 발송(미설정 시 노오프) |
| 화면 | `src/App.tsx`, `src/components/*`, `src/hooks/*` | 7개 메뉴 라우팅, 역할 기반 렌더링, 사이드바 아코디언 (지연 로딩 화면 청크) |

---

## 🧰 기술 스택 & 명령어

| 구분 | 기술 | 용도 |
|------|------|------|
| 프론트 | React 19 · Vite 8 · TypeScript 7 | SPA, `@tailwindcss/vite`, Lucide 아이콘, Motion |
| 백엔드 | Express 4.21 | REST API, JSON 1MB 제한 |
| 인증 | jose JWT(HS256) + bcryptjs | 자체 서명 토큰(12h TTL), `timingSafeEqual`; 레거시 scrypt 해시·HMAC 토큰은 전환 기간 호환 |
| DB | Neon Postgres | `@neondatabase/serverless`(HTTP 쿼리, 커넥션 불필요) |
| AI | Google Gemini | `@google/genai`, 모델 `gemini-4-hydrogen` |
| 서버리스 | Vercel Functions | `@vercel/node`, `vercel.json` rewrite |

| 명령 | 동작 |
|------|------|
| `npm run dev` | `tsx scripts/dev.ts` — Express + Vite 개발 서버 통합 구동 (`.env.local` → `.env`) |
| `npm run build` | `vite build` → `dist/` (Vercel은 `prisma generate && npm run build`로 빌드) |
| `npm run lint` | `tsc --noEmit` — 타입 검사 (배포 전 필수) |
| `npm test` | `tsx --test tests/*.test.ts` — 핵심 보안 통제를 포함한 전체 회귀 테스트(77건, DB 미설정 시 2건 skip) |
| `npm run preview` | `vite preview` — 빌드 결과 미리보기 |
| `npm run db:generate` / `db:migrate` / `db:migrate:deploy` | Prisma Client 생성 / 개발 마이그레이션 / 배포 마이그레이션 |
| `npm run data:cleanup-demo -- --apply` | 운영 상태의 데모 데이터 정리(기본은 미리보기, `--apply`는 백업 후 반영) |

---

## ⚙️ 환경 설정

### 환경변수
| 변수 | 필수 | 설명 | 기본값 |
|------|:-:|------|--------|
| `DATABASE_URL` | 필수 | Neon Postgres 연결 문자열. 없으면 서버 기동/요청이 실패(휘발성 저장 금지) | — |
| `SESSION_SECRET` | 필수 | 세션 HMAC 서명 키(32자 이상). 없거나 공개 데모 값이면 기동 거부(fail-closed) | — |
| `OWNER_BOOTSTRAP_TOKEN` | 최초 워크스페이스 관리자 생성 시 | 빈 워크스페이스의 첫 가입을 OWNER로 만들 때 필요한 일회성 등록 코드(32자 이상). 생성 후 제거·회전 | — |
| `PLATFORM_ADMIN_EMAIL` | 최초 플랫폼 관리자 생성 시 선택 | 관리자 저장소가 비어 있을 때 1회 생성할 SUPER_ADMIN 이메일 | — |
| `PLATFORM_ADMIN_PASSWORD` | 최초 플랫폼 관리자 생성 시 선택 | 위 계정의 초기 비밀번호(12자 이상). 생성 후 반드시 변경 | — |
| `PLATFORM_ADMIN_NAME` | 선택 | 최초 플랫폼 관리자 표시 이름 | `플랫폼 관리자` |
| `PLATFORM_ADMIN_ALLOWED_IPS` | 선택 | 플랫폼 관리자 콘솔(`/api/platform-admin`) 허용 IP 목록(쉼표 구분, `192.168.0.` 접두어 가능). 미설정 시 제한 없음 | — |
| `SEED_DEMO_DATA` | 선택 | `false`면 새 워크스페이스를 데모 콘텐츠 없이 생성. 운영(`NODE_ENV=production`)은 항상 데모 없이 시작 | — |
| `GEMINI_API_KEY` | AI 기능만 | Gemini API 키. 미설정 시 AI 엔드포인트 503 | — |
| `RESEND_API_KEY` | 셀프서비스 재설정 메일 | Resend API 키. `MAIL_FROM`과 함께 설정 시 재설정 코드를 사용자 이메일로 발송 | — |
| `MAIL_FROM` | 셀프서비스 재설정 메일 | 발신자 주소(예: `SecuFlow <no-reply@domain.com>`) | — |
| `TELEGRAM_BOT_TOKEN` | 비밀번호·계정 찾기 알림 | BotFather에서 발급한 봇 토큰. 미설정 시 알림 미발송(로그만 기록) | — |
| `TELEGRAM_ADMIN_CHAT_ID` | 비밀번호·계정 찾기 알림 | 알림을 받을 관리자 채팅 ID. 미설정 시 알림 미발송 | — |
| `PORT` | 선택 | 로컬 서버 포트 | `3000` |
| `DISABLE_HMR` | 선택 | `true`면 Vite HMR/감시 비활성 | `false` |
| `APP_URL` | 선택 | externally hosted URL 표기용 | — |

> 비밀값은 절대 코드·README·커밋에 넣지 말고 `.env`(git 무시) 또는 Vercel Environment Variables에만 등록합니다.

### 로컬 개발
```bash
npm install            # postinstall이 prisma generate까지 실행
cp .env.example .env      # 필요한 값만 채움 (DATABASE_URL 등)
npm run lint              # 타입 검사
PORT=3001 npm run dev     # http://localhost:3001
```
- `npm run dev`는 `.env.local` → `.env` 순서로 환경변수를 읽습니다(이미 설정된 값 우선).
  테스트와 운영(Vercel)은 `.env` 파일을 읽지 않습니다.
- 로그인은 **이메일 + 비밀번호**로만 가능하며, 로그인 후 `/api/auth/password`로 비밀번호를 변경하세요(12자 이상).
- 공개 회원가입은 **기본 허용**이며 가입 권한은 `VIEWER`입니다(`ALLOW_PUBLIC_SIGNUP=false`로 차단 가능). 임직원은 Owner가
  `조직·임직원 > 임직원 등록`에서 초기 비밀번호를 발급하고, 해당 사용자는 첫 로그인 시 내설정에서 비밀번호를 변경해야 합니다.
- **빈 워크스페이스의 첫 계정**은 `OWNER_BOOTSTRAP_TOKEN`(32자 이상)을 환경변수로 설정한 뒤,
  회원가입 화면의 `최초 관리자 등록 코드`에 같은 값을 입력해야 OWNER로 생성됩니다.
  생성 후에는 해당 환경변수를 제거하거나 회전하세요.
- **플랫폼 관리자**는 고객 워크스페이스 관리자와 별개입니다. 분리된 관리자 저장소
  (`PlatformAdmin`)에서 관리하며, 화면 하단의 `플랫폼 관리자 콘솔`(또는 `#platform-admin`)에서 로그인합니다.
  보안상 콘솔 링크는 화면에 노출하지 않으며, `#platform-admin`을 아는 사용자만 접근할 수 있습니다.
  추가로 `PLATFORM_ADMIN_ALLOWED_IPS`를 설정하면 지정한 IP에서만 관리자 API가 허용됩니다(그 외 404).
- 최초 SUPER_ADMIN은 `PLATFORM_ADMIN_EMAIL` + `PLATFORM_ADMIN_PASSWORD`(12자 이상)를 설정하고 서버를
  기동하면 1회 생성됩니다. 생성 후 두 환경변수를 제거하고 콘솔에서 비밀번호를 변경하세요.
- 이후 관리자 추가·수정·비활성화·삭제는 SUPER_ADMIN이 콘솔에서 수행하며, 마지막 활성 SUPER_ADMIN은
  강등·삭제할 수 없습니다.
- 공개 가입은 기본 허용이며 가입 권한은 `VIEWER`, IP당 1시간 5회로 제한됩니다(인스턴스 단위 완화책).
  공개 가입자는 같은 워크스페이스 데이터를 열람할 수 있으므로, 고객 데이터가 있는 배포에서는
  `ALLOW_PUBLIC_SIGNUP=false`로 차단하고 관리자에게 계정 발급을 요청하는 흐름을 권장합니다.

### 배포 (Vercel)
- GitHub `main` 푸시 시 자동 배포 (`buildCommand: prisma generate && npm run build`, `outputDirectory: dist`).
- Vercel 대시보드 → Settings → Environment Variables에 `DATABASE_URL`, `SESSION_SECRET` 등록.
- **운영에서는 `DATABASE_URL`이 없으면 서버가 기동을 거부**합니다(휘발 저장 `/tmp` 허용 안 함).
- Prisma 스키마 변경 배포: `npm run db:migrate:deploy` (마이그레이션이 DB에 적용되지 않으면 인증 API가 실패).
- 최초 플랫폼 관리자는 `PLATFORM_ADMIN_EMAIL`/`PLATFORM_ADMIN_PASSWORD`로 1회 생성한 뒤
  **두 값을 제거**하고 콘솔에서 비밀번호를 변경하세요. 가입 경로로는 관리자가 생성되지 않습니다.
- `ALLOW_PUBLIC_SIGNUP=false`를 설정하면 공개 가입이 차단됩니다(기본은 허용).

### 데이터베이스 스키마
- 인증·플랫폼 관리자·CRM 데이터: `prisma/schema.prisma`가 단일 소스이며 `prisma/migrations/`로 관리됩니다(`prisma migrate deploy`).
- 업무 상태(자산·결재·체크리스트 등)는 Neon의 JSONB 한 행으로 저장됩니다(최초 실행 시 자동):
```sql
CREATE TABLE IF NOT EXISTS secuflow_state (
  id         TEXT PRIMARY KEY,          -- 'default'
  data       JSONB NOT NULL,            -- PersistedDatabase 전체 스냅샷
  version    BIGINT NOT NULL DEFAULT 0, -- 낙관적 잠금용 버전
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## 🔑 비밀번호·계정 찾기 (관리자 텔레그램 알림)

로그인 화면의 **비밀번호 찾기** / **계정 찾기**는 요청 내용을 관리자에게 텔레그램으로 전달하는 방식으로 동작합니다.

| 단계 | 사용자 | 관리자(텔레그램) |
|:-:|------|------|
| 1 | 가입 이메일 입력 | `🔐 비밀번호 재설정 요청` / `🔎 계정 조회 요청` 알림 수신(성명·부서·권한 등급·계정 상태) |
| 2 | "요청 접수 완료" 안내 확인 | 본인 확인 후 초기 비밀번호를 재설정하고 사용자에게 수동 전달 |
| 3 | 전달받은 임시 비밀번호로 로그인 | — |
| 4 | 사이드바 하단 이름 → **내설정 · 비밀번호 변경**에서 12자 이상 새 비밀번호로 교체(완료 전까지 다른 기능 차단) | — |

- 계정의 존재 여부와 상세 정보(성명·부서·RBAC 등급·상태)는 미인증 사용자에게 **반환하지 않습니다**.
  두 API 모두 존재 여부와 무관하게 동일한 "접수 완료" 메시지를 반환해 계정 열거(Information Disclosure)를 차단합니다.
- 텔레그램 봇 토큰/채팅 ID가 설정되지 않으면 알림은 발송되지 않고 경고 로그만 남습니다. 요청 처리 자체는 정상적으로 완료됩니다.
- 기존 개발용 재설정 토큰 흐름(`POST /api/auth/forgot-password` → `/api/auth/reset-password`)은 유지됩니다.
- 비밀번호 변경은 기존 `POST /api/auth/password`를 재사용하며, 현재 비밀번호 검증과 12자 이상 정책을 그대로 적용합니다.
- **강제 변경**: 관리자가 비밀번호를 재설정하거나 재설정 토큰을 사용하면 멤버에 `mustChangePassword` 플래그가
  설정됩니다. 해당 상태에서는 `requireAuth`가 워크스페이스 조회·비밀번호 변경·로그아웃 외 API를
  `403 PASSWORD_CHANGE_REQUIRED`로 차단하고, 화면에서는 변경 모달을 닫을 수 없게 띄웁니다.
  변경 성공 시 플래그가 해제됩니다(신규 회원가입·관리자 초기 계정 발급은 기존 동작 유지).

---

## 🔐 보안 설계 (OWASP 대응)

- **인증**: 이메일+bcrypt 비밀번호 검증(레거시 scrypt 호환) 후 jose JWT(HS256, 12h) 발급, `timingSafeEqual`,
  15분 내 5회 실패 시 로그인 잠금. 비밀번호 해시는 API 응답에 포함되지 않음.
- **계정 복구**: 비밀번호·계정 찾기는 요청 사실과 계정 상세만 관리자 텔레그램으로 전달하고,
  미인증 요청자에게는 항상 동일한 접수 메시지를 반환(계정 존재/정보 열거 차단). 토큰 원문은
  로그에 남기지 않으며(앞 6자만 마스킹), 복구 후 로그인한 사용자는 내설정에서 비밀번호를 교체.
  재설정 자격증명은 `mustChangePassword` 플래그로 표시되어 서버가 다른 API 접근을 차단한다.
- **인가**: 전 API에 `requireAuth` + RBAC 가드, 퇴직 최종 승인은 서버가 재검증(미완료 422, 직무분리 403).
- **서명 키**: `SESSION_SECRET`이 없거나 공개된 예시 값이면 서버가 기동되지 않음(fail-closed).
- **상태 정합성**: 요청마다 최신 상태 재로드 + 버전 기반 낙관적 잠금, 저장 실패 시 성공 응답하지 않음(409/500).
- **웹 방어**: HSTS, `nosniff`, `X-Frame-Options`, CSP 등 Vercel 보안 헤더, AI API 호출 레이트리밋(20회/분).
- **입력**: 바디 필드 타입/공백 검증, JSON 1MB 제한.
- **감사 무결성**: SHA-256 해시체인(`prevHash` 포함), 인증 사용자용 재계산 API(`GET /api/audit/verify`).
- **문서**: 발행 시점 스냅샷 + SHA-256 해시로 사후 변조 탐지. 기안자 서명 → 지정 승인자 서명(승인 일자 기록) 워크플로를 거쳐 공식 발행본이 되며, 결재란에 서명·일자가 인쇄된다.
- **멀티테넌시**: 테넌트별 전용 상태 파일·레지스트리, 세션 토큰 `tenantId` 바인딩, Prisma `Organization.tenantId` 격리.

---

## 🗺 명세 → 구현 매핑

| # | 요구사항 | 구현 위치 |
|:-:|----------|-----------|
| A5 | 퇴직자 보안 통제 센터(DDay 체크리스트·지연 경고·승인) | `OffboardingView`, `POST /api/offboardings` |
| A6 | 정보자산 총대장(CIA·리스크·DoA 초과) | `AssetsView`, `src/shared/risk.ts` |
| A7 | 자가진단 → ISMS-P SoA 자동 반영 | `SelfCheckView`, `POST /api/selfcheck` → `/api/selfcheck/apply` |
| A8 | 취약점 진단(스캔 룰·DoA 연계) | `VulnView`, `/api/vulnerabilities`, `/api/admin/scan-rules` |
| A9 | 섀도우 IT 탐지·관리 | `ShadowItView`, `/api/shadow-it` |
| A10 | 기간 통계·기말 보고서 | `PeriodStatsView`, `/api/workspace` 스냅샷 |
| A11 | 법규 준수(개인정보보호법·AI기본법) | `ComplianceView`, `/api/compliance` |
| A12/A18 | 운영 리포트 + AI 트리아지 | `OpsCenterView`, `/api/ai/triage-ops` |
| A13 | 파트너 GTM·프라이싱 | `PartnerGtmView`, `/api/partners` (운영사 전용) |
| A14 | 문서 발간(스냅샷 + SHA-256) | `POST /api/documents/:type/issue` |
| A15/A20 | RBAC 5등급 + 감사 체인 검증 | `canPerform`, `GET /api/audit/verify` |
| A16/A17 | D-Day 알림 + SoA 커스텀 | `OffboardingView`, `SoaView`, `/api/admin/soa` |
| A19 | AI 코파일럿 | `/api/ai/copilot` |

---

## ✅ 테스트 & 완료 기준

- `npm run lint` · `npm test`(77건, DB 미설정 시 2건 skip) · `npm run build` 모두 성공
- 7개 메뉴 이동·역할별 접근권한·모바일/데스크톱 표시 정상 동작
- 실제 사용자 관점 시나리오 검증: 최초 관리자 가입 → 회사 설정 → 부서·임직원 등록 →
  정보자산 등록 → 입사자 체크리스트 → 접근권한 신청·승인 → 퇴사자 계정·자산 회수 →
  취약점 등록·조치 → ISMS-P 증적 관리 → 감사 보고서 생성

## 📚 문서 지도

현행 문서만 최종본으로 관리합니다. 시점성 평가 보고서·설계 프롬프트는 정리되었으며 이력은 git에서 확인할 수 있습니다.

| 문서 | 성격 |
|------|------|
| `README.md` | 서비스 개요·아키텍처·운영 가이드 |
| `AGENTS.md` | 개발 에이전트용 명령·정책·구조 노트 |
| `docs/UX-DESIGN-SPEC.md` | 화면 IA·디자인 토큰·역할별 UX 기준 |
| `docs/feature-mapping-table.md` | 요구사항(P0~P5) → 코드 매핑 |
| `docs/privacy.md` · `docs/terms.md` · `docs/dpa.md` | 개인정보 처리방침·이용약관·DPA 초안 (법무 검토 필요) |
| `docs/incident-response.md` · `docs/status-page.md` | 보안사고 대응 절차·상태 페이지 운영안 |

---

## 📌 알려진 제한 (다음 스프린트)
- **진단의 실효성**: 스캔은 활성 규칙 카탈로그에서 미등록 항목을 생성하는 수준입니다. "실제 점검"을 주장하려면 설정 파일 업로드 분석 또는 클라우드 읽기 전용 커넥터가 필요합니다.
- **웹폰트 CDN**: 폐쇄망에서는 외부 폰트 링크를 제거하거나 로컬 번들로 대체해야 합니다.
- **상태 저장 구조**: 전체 상태를 JSONB 1행으로 저장하므로 데이터가 커지면 읽기/쓰기 비용과 충돌 가능성이 증가합니다. 도메인별 테이블 분리 필요.

---

<div align="center">
  <sub>원본 명세: `internal-docs/`(로컬 보관, 공개 제외) · 주요 API 목록은 `server/routes/`의 라우터 등록부 기준</sub>
</div>
