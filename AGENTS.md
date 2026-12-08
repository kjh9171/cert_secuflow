# AGENTS.md

## Commands

- 타입 검사: `npm run lint` → `tsc --noEmit` (ESLint 아님)
- 전체 테스트: `npm test` → `tsx --test tests/*.test.ts`
- 단일 테스트: `npx tsx --test tests/core.test.ts`
- 빌드: `npm run build` → `vite build` (메인 번들 ~315 kB / gzip ~94 kB; 인증 후 화면은 `React.lazy`로 분할됨)
- `prisma generate`는 `npm install`(postinstall)과 Vercel 빌드(`vercel.json` buildCommand)에서 자동 실행된다. Prisma Client가 스키마와 어긋나면 로그인 API가 503 `AUTH_SERVICE_UNAVAILABLE`로 실패한다.
- 서버: `npm run dev` → `tsx scripts/dev.ts` (기본 포트 3000, `PORT`로 변경)
- `npm run dev`는 `scripts/dev.ts`가 `.env.local` → `.env` 순서로 로드한다(이미 설정된 환경변수 우선, Vite와 동일한 우선순위). 테스트와 운영(`api/[...path].ts`)은 로드하지 않는다.
- `SESSION_SECRET`(32자 이상, 공개 데모 값 금지)이 없으면 서버는 기동을 거부한다(fail-closed).

## Tests — 모듈 동적 import 전에 세팅

- 각 테스트 파일 최상단에서 `SECUFLOW_DATA_DIR`(임시 dir), `SESSION_SECRET`(32자 이상), 필요 시 `VERCEL=1`(서버 자동 기동 차단)을 세팅한 뒤 `server.ts`를 동적 import 한다. `store.ts`가 import 시점에 DATA_DIR을 확정하므로 순서를 지켜야 한다.
- OWNER 계정이 필요하면 `tests/owner-seed.ts`의 `seedOwner(tmpData)`로 상태 파일에 직접 기록하고 `/api/auth/session`으로 로그인한다. 가입 API는 OWNER를 만들 수 없고 항상 VIEWER다.
- `tests/core.test.ts`의 소스 가드 테스트는 `server.ts` 원문 대신 `readServerSource()`로 **`server.ts` + `server/routes/*.ts` 전체**를 검사한다. 라우터로 코드를 옮겨도 가드가 유지된다.
- `tests/prisma-repositories.test.ts`는 `TEST_DATABASE_URL`이 없으면 skip 된다. 마이그레이션이 적용된 PostgreSQL로 실행: `TEST_DATABASE_URL=postgresql://... npx tsx --test tests/prisma-repositories.test.ts`.
- 공개 가입은 기본 허용이다. 차단 동작을 검증하는 테스트는 `ALLOW_PUBLIC_SIGNUP='false'`를 세팅한다.
- 주의: `@prisma/client`는 import 시 `.env`를 자동 로드한다. 각 테스트 파일은 `process.env.DATABASE_URL = ''`(및 `PLATFORM_ADMIN_*`, `OWNER_BOOTSTRAP_TOKEN`을 빈 값으로) 설정해 원격 DB·운영 비밀값에 접속하지 않도록 차단한다. `delete`는 dotenv가 다시 채우므로 반드시 빈 문자열로 설정한다.

## Verified runtime/security policy (server.ts)

- 가입 정책: 빈 워크스페이스의 첫 계정은 `OWNER_BOOTSTRAP_TOKEN`(32자 이상, 요청 body `bootstrapToken`)이 일치할 때만 `OWNER` 생성(`403 OWNER_BOOTSTRAP_REQUIRED`). 이후 가입은 기본 허용(항상 `VIEWER`)이며, `ALLOW_PUBLIC_SIGNUP=false`면 `403 SIGNUP_DISABLED`. 공개 가입자는 같은 워크스페이스 데이터를 열람자로 볼 수 있으므로 고객 데이터가 있는 배포에서는 차단을 검토한다.
- 플랫폼 관리자(OWNER)는 이용자와 분리된 `PlatformAdmin` 저장소의 관리자 콘솔(`#platform-admin`)에서만 관리한다. 최초 SUPER_ADMIN은 `PLATFORM_ADMIN_EMAIL`/`PLATFORM_ADMIN_PASSWORD`(12자 이상)로 1회 생성 후 환경변수를 제거한다.
- 로그아웃 / 비밀번호 재설정 / 관리자 재발급 / 일괄 재발급 시 멤버 `tokenVersion` 증가 → 기존 Bearer 토큰 즉시 401 (`SESSION_REVOKED`).
- 임시 비밀번호(`mustChangePassword`) 로그인 후 허용 경로는 `/api/auth/password`, `/api/auth/logout`, `/api/workspace`뿐 (그 외 403 `PASSWORD_CHANGE_REQUIRED`).
- Vercel/운영(`NODE_ENV=production`)에서 `DATABASE_URL`·`SECUFLOW_DATA_DIR` 없으면 서버 기동 거부(휘발 저장 금지).
- 인증: jose JWT(HS256) + bcryptjs. 플랫폼 관리자 토큰은 `scope: platform-admin` 클레임으로 분리되어 이용자 API에서 401, 반대도 401. 레거시 scrypt 해시와 2-part HMAC 토큰 검증은 전환 기간 호환용이므로 임의로 제거하지 말 것.

## Structure notes (verified)

- 진입점: `server.ts`(~675줄: 부트스트랩·공통 미들웨어·라우터 마운트), `api/[...path].ts`(Vercel 핸들러), `src/`(React SPA), `server/`(auth/store/ai/notify/prisma 등), `src/shared/types.ts`(공용 타입).
- `server/routes/`: 도메인별 Express 라우터 팩토리 16개(`createXxxRouter`). 대부분 `{ db, safeRequireAuth }`만 주입받고 나머지는 모듈에서 직접 import한다. 테넌트 활성화처럼 앱의 `db` 참조를 교체해야 하는 라우터는 `setActiveDb` 콜백을 추가로 받는다.
- 라우터는 **전체 경로**(`/api/auth/...`)로 등록하고 `server.ts`에서 `app.use(router)`로 마운트한다. 마운트 경로를 붙이면 `req.path`가 바뀌어 `requireAuth`의 강제 비밀번호 변경 허용 경로 판정(`/api/auth/password` 등)이 깨진다.
- 상태 저장: `SECUFLOW_DATA_DIR`(기본 `data/`, gitignore) 아래 `secuflow-db.json`, 테넌트별 `secuflow-db.<tenantId>.json` + 레지스트리 `secuflow-tenants.json`, 플랫폼 관리자는 `platform-admins.json`.
- `server/store.ts`(~650줄)는 영속화·테넌트 레지스트리·워크스페이스 스냅샷·RBAC를 담당하고, 시드 생성기는 `server/seed.ts`, 감사 해시체인은 `server/audit.ts`, HTTP 공통 응답은 `server/http.ts`에 있다. 기존 export는 호환을 위해 `store.ts`에서 재수출된다.
- `DATABASE_URL`이 있으면 인증·플랫폼 관리자·CRM 등 일부 경로만 Prisma(PostgreSQL)를 쓰고, 나머지 업무 상태는 여전히 JSON 저장소를 쓴다. 스키마 변경은 `prisma migrate dev`, 배포는 `npm run db:migrate:deploy`.
- 멀티테넌트: 활성 테넌트 전환 시 전용 상태 파일 저장, 세션 토큰 `tenantId` 바인딩(레거시 토큰은 시드 tenant `secuflow`에서만 유효). Prisma 인증 멤버는 `Organization.tenantId`로 활성 테넌트에 바인딩되며, 다른 테넌트 조직의 멤버로는 조회·로그인되지 않는다.
- 메일: `RESEND_API_KEY`+`MAIL_FROM`이 있으면 비밀번호 재설정 코드를 이메일로 발송하고, 없으면 관리자(텔레그램) 안내로 폴백한다(`server/mailer.ts`).
- 운영 데이터 정리: `npm run data:cleanup-demo [-- --apply]`. 기본은 미리보기이며 `--apply`는 원격 상태를 백업한 뒤 데모 컬렉션을 비우고 Prisma 설계 파트너도 삭제한다. 운영(`NODE_ENV=production`)은 새 테넌트를 데모 시드 없이 생성한다(`SEED_DEMO_DATA=false`로 강제 가능).
- 플랫폼 관리자 콘솔 링크는 UI에 노출하지 않는다(`#platform-admin` 직접 접근). `PLATFORM_ADMIN_ALLOWED_IPS`가 설정되면 해당 IP 외에는 관리자 API가 404로 응답한다.
- 디자인 토큰: `src/index.css`의 `@theme`(`bg-brand`, `text-ink`, `border-line`, `bg-navy` 등). 새 UI는 `bg-[#...]`/`indigo-*`/`slate-*` 원시값 대신 토큰을 사용한다.
- 프론트엔드 상태: `src/hooks/useAuthForm.ts`(로그인·가입 폼), `src/hooks/useWorkspace.ts`(워크스페이스·로딩·오류). 인증 이후 화면은 `src/components/lazy-views.ts`를 통해 지연 로드한다.
