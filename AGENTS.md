# AGENTS.md

## Commands

- 타입 검사: `npm run lint` → `tsc --noEmit` (ESLint 아님)
- 테스트: `npm test` → `tsx --test tests/*.test.ts`
- 빌드: `npm run build` → `vite build` (~699 kB / gzip ~165 kB, chunk 분할 경고는 기록된 P2 과제)
- 서버: `npm run dev` → `tsx server.ts`

## Tests — 필수 사전 세팅 (모듈 동적 import 전에 적용)

- `SECUFLOW_DATA_DIR`(임시 dir), `SESSION_SECRET`(32자 이상), `OWNER_BOOTSTRAP_TOKEN`(32자 이상), `VERCEL=1`(서버 자동 기동 차단)을 각 테스트 파일 최상단에서 세팅 후 `server.ts`를 동적 import 한다.
- 패턴을 어기면 테스트 격리(tmpData, 세션 시크릿, 부트스트랩 토큰)가 깨질 수 있음.

## Verified runtime/security policy (server.ts)

- 공개 가입 기본 차단: `ALLOW_PUBLIC_SIGNUP !== 'true'` → `403 SIGNUP_DISABLED`.
- 최초 OWNER는 멤버 0명 + 유효한 `OWNER_BOOTSTRAP_TOKEN`(32자+) + 등록 코드 조합일 때만 생성. 사용 후 토큰 제거·회전 필요.
- 로그아웃 / 비밀번호 재설정 / 관리자 재발급 / 일괄 재발급 시 멤버 `tokenVersion` 증가 → 기존 Bearer 토큰 즉시 401 (`SESSION_REVOKED`).
- 임시 비밀번호(`mustChangePassword`) 로그인 후 허용 경로는 `/api/auth/password`, `/api/auth/logout`, `/api/workspace`뿐 (그 외 403 `PASSWORD_CHANGE_REQUIRED`).
- Vercel/운영(`NODE_ENV=production`)에서 `DATABASE_URL`·`SECUFLOW_DATA_DIR` 없으면 서버 기동 거부(휘발 저장 금지).

## Structure notes (verified)

- 진입점: `server.ts`(Express API + 로컬 dev + Vercel 서버리스), `src/`(React SPA), `server/`(auth/store/ai/notify 등), `src/shared/types.ts`(공용 타입).
- 멀티테넌트: 활성 테넌트 전환 시 전용 상태 파일 저장, 세션 토큰 `tenantId` 바인딩(레거시 토큰은 시드 tenant `secuflow`에서만 유효).
