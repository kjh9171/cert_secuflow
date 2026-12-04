# SecuFlow — 통합 정보자산 및 퇴직자 보안 통제 플랫폼

`step_1_media_1.md` 명세서 기반 B2B 보안 거버넌스 SaaS.
정보자산(CIA·리스크/DoA), 섀도우 IT, 취약점 진단, 퇴직자 보안 통제(DDay 체크리스트),
ISMS-P SoA 자가진단 연동, AI 운영 트리아지·코파일럿을 하나의 워크스페이스에 통합합니다.

- 배포: https://certsecuflow.vercel.app/
- 저장소: https://github.com/kjh9171/cert_secuflow

---

## 1. 아키텍처

```mermaid
flowchart LR
  B[브라우저 React SPA] -->|정적 자산| V[Vercel Edge / dist]
  B -->|/api/* JSON| F[Vercel Function<br/>api/[...path].ts]
  F --> E[Express createApiApp<br/>server.ts]
  E --> S[server/store.ts<br/>인메모리 db + 해시체인]
  S -->|DATABASE_URL| P[(Neon Postgres<br/>secuflow_state JSONB 1행)]
  E -->|AI API| A[server/ai.ts<br/>Gemini 4.5 Hydrogen]
  E -->|감사 로그| S
```

### 요청 흐름
1. SPA가 `POST /api/auth/session`으로 멤버 ID를 제출 → HMAC-SHA256 서명 토큰(12h) 발급.
2. 이후 모든 `/api/*` 요청은 `Authorization: Bearer <token>`과 함께 Vercel Function으로 전달.
3. Function이 `createApiApp()`(Express)을 1회 생성·재사용하며, `requireAuth` + `canPerform(role, action)`으로 인가.
4. 핸들러가 `db`(단일 메모리 객체)를 변경하고 `appendAuditRow()` + `saveDatabase()` 호출.
5. 응답 직전 `flushDatabaseSync()`가 대기 중인 Neon 쓰기를 커밋 → 다음 콜드스타트가 최신 상태를 복원.

### 계층별 책임
| 계층 | 파일 | 책임 |
|---|---|---|
| 진입점(로컬) | `server.ts` (`startServer`) | Express 앱 + Vite 개발 미들웨어를 단일 포트로 구동 |
| 진입점(Vercel) | `api/[...path].ts` | Express 앱을 서버리스 핸들러로 변환, 응답 후 DB flush |
| API | `server.ts` (`createApiApp`) | 전 엔드포인트, 입력 검증, RBAC 가드, 감사 로그 기록 |
| 도메인/상태 | `server/store.ts` | 시드 데이터, RBAC 매트릭스, SHA-256 해시체인, Neon/로컬 영속화 |
| 계산 | `src/shared/risk.ts` | 리스크 스코어(CIA×위협×취약성), 자가진단 집계, D-Day 계산 |
| 타입 | `src/shared/types.ts` | 전 도메인 타입 단일 소스 |
| AI | `server/ai.ts` | 트리아지·코파일럿·경영 보고서·법규 진단 (Gemini) |
| 화면 | `src/App.tsx`, `src/components/*` | 14개 뷰, 역할 기반 렌더링, API 클라이언트 호출 |

### 파일 구조
```
cert_secuflow/
├── api/[...path].ts          # Vercel 서버리스 진입점 (Express 위임 + DB flush)
├── vercel.json               # 빌드/아웃풋, /api rewrite
├── server.ts                 # Express 앱·전 API 라우트·로컬 개발 서버
├── server/
│   ├── store.ts              # 시드·RBAC·해시체인·영속화 위임
│   ├── ai.ts                 # Gemini 4.5 Hydrogen 어댑터
│   ├── auth.ts               # scrypt 비밀번호·로그인 시도 제한
│   ├── session-secret.ts     # 서명 키 fail-closed 검증
│   └── state-sync.ts         # Neon 버전 기반 낙관적 잠금
├── src/
│   ├── App.tsx               # 로그인 → 뷰 라우팅, RBAC 렌더
│   ├── main.tsx / index.css  # 엔트리, Tailwind 토큰
│   ├── shared/               # types.ts, risk.ts
│   ├── lib/api.ts            # fetch 래퍼 (Bearer 토큰 주입)
│   └── components/           # Dashboard, Assets, Offboarding, Vuln, Soa,
│                             # SelfCheck, ShadowIt, Audit, Compliance,
│                             # OpsCenter, PartnerGtm, PeriodStats, ... 
├── tests/core.test.ts        # 보안 통제 회귀 테스트 12건
├── .github/workflows/ci.yml  # lint → test → build CI
├── data/secuflow-db.json     # 로컬 폴백 DB (자동 생성, git 무시)
├── .env.example              # 환경변수 템플릿
├── step_1_media_1.md         # 원본 명세서
└── package.json              # 스크립트·의존성
```

---

## 2. 프레임워크·기술 스택

| 구분 | 기술 | 버전/용도 |
|---|---|---|
| 런타임 | Node.js | 20.19+ / 22.12+ 권장 (Vite 8 요구). 현재 운영 환경 Node 26 |
| 백엔드 | Express | 4.21 — REST API, JSON 1MB 제한 |
| 프론트 | React + Vite | React 19, Vite 8, TypeScript 7 |
| 스타일 | Tailwind CSS | 4.x (`@tailwindcss/vite`), Lucide 아이콘, Motion |
| 인증 | HMAC-SHA256 세션 | 자체 서명 토큰(12h TTL), `timingSafeEqual` |
| DB | Neon Postgres | `@neondatabase/serverless` (HTTP 쿼리, 커넥션 불필요) |
| AI | Google Gemini | `@google/genai`, 모델 `gemini-4-hydrogen` |
| 서버리스 | Vercel Functions | `@vercel/node`, `vercel.json` rewrite |
| 툴링 | tsx, npm | dev 실행 및 타입 체크(`npm run lint`) |

### npm 스크립트
| 명령 | 동작 |
|---|---|
| `npm run dev` | `tsx server.ts` — Express + Vite 개발 서버 통합 구동 |
| `npm run build` | `vite build` → `dist/` (Vercel 빌드 명령과 동일) |
| `npm run lint` | `tsc --noEmit` — 타입 검사 (배포 전 필수) |
| `npm test` | `tsx --test tests/*.test.ts` — 핵심 보안 통제 12건 회귀 테스트 |
| `npm run preview` | `vite preview` — 빌드 결과 미리보기 |
| `npm run clean` | 빌드 산출물 정리 |

---

## 3. 환경 설정

### 3.1 환경변수 목록
| 변수 | 필수 | 설명 | 기본값 |
|---|:-:|---|---|
| `DATABASE_URL` | 필수 | Neon Postgres 연결 문자열. 없으면 서버 기동/요청이 실패(휘발성 저장 금지) | — |
| `SESSION_SECRET` | 필수 | 세션 HMAC 서명 키(32자 이상). 없거나 공개 데모 값이면 기동 거부(fail-closed) | — |
| `OWNER_BOOTSTRAP_TOKEN` | 최초 Owner 생성 시 선택 | 32자 이상 일회성 초기 관리자 등록 코드. 최초 멤버가 0명일 때만 Owner 생성에 사용 | — |
| `GEMINI_API_KEY` | AI 기능만 | Gemini API 키 | 미설정 시 AI 엔드포인트 503 |
| `PORT` | 선택 | 로컬 서버 포트 | `3000` |
| `DISABLE_HMR` | 선택 | `true`면 Vite HMR/감시 비활성 | `false` |
| `APP_URL` | 선택 | externally hosted URL 표기용 | — |

> 비밀값은 절대 코드·README·커밋에 넣지 말고 `.env`(git 무시) 또는 Vercel Environment Variables에만 등록합니다. `.env.example`에 형식만 있습니다.

### 3.2 로컬 개발
```bash
npm install
cp .env.example .env      # 필요한 값만 채움 (DATABASE_URL 등)
npm run lint              # 타입 검사
PORT=3001 npm run dev     # http://localhost:3001
```
- 로그인은 **이메일 + 비밀번호**로만 가능합니다(자동 Owner 로그인 제거). 실제 계정은 **회원가입**(`/api/auth/signup` 또는 로그인 화면의 회원가입)으로 생성하며, 로그인 후 `/api/auth/password`로 변경하세요(새 비밀번호 12자 이상).
- 공개 회원가입은 기본 `VIEWER` 권한입니다. 최초 Owner를 만들려면 Vercel 환경변수 `OWNER_BOOTSTRAP_TOKEN`에 32자 이상 임의 값을 설정하고, 최초 가입 화면에 같은 값을 입력하세요. 최초 멤버 생성 후 해당 환경변수를 제거하거나 회전하세요. 이후 특권 역할은 인증된 Owner가 임직원 관리 화면에서 부여합니다.
- "운영자 전환"은 개발 빌드에서만 노출되며 Vercel 프로덕션에서는 비활성입니다.
- `DATABASE_URL`을 설정하면 로컬도 Neon 상태를 그대로 사용하므로 **운영 데이터와 공유**됩니다. 실험 시에는 미설정 상태에서 로컬 DB를 쓰세요.
- `PORT` 기본값 3000이 다른 앱(Docker 등)과 충돌하면 `PORT=3001`로 지정합니다.

### 3.3 Vercel 운영 환경
- GitHub `main` 푸시 시 자동 배포 (`vercel.json`의 `buildCommand: npm run build`, `outputDirectory: dist`).
- Vercel 대시보드 → Settings → Environment Variables에 `DATABASE_URL`, `SESSION_SECRET` 등록(Production/Preview/Development).
- 환경변수 변경 후에는 **재배포**가 필요합니다(빌드 시점 주입).
- `api/[...path].ts`가 `/api/*`를 Express로 라우팅합니다. 감사 체인 검증 `GET /api/audit/verify`는 인증된 모든 역할이 호출할 수 있습니다.

### 3.4 데이터베이스 스키마
Neon에 단 한 테이블만 생성됩니다(최초 실행 시 자동):
```sql
CREATE TABLE IF NOT EXISTS secuflow_state (
  id         TEXT PRIMARY KEY,          -- 'default'
  data       JSONB NOT NULL,            -- PersistedDatabase 전체 스냅샷
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```
- 애플리케이션은 매 변경마다 이 행을 upsert하고, 부팅 시 이 행을 읽어 메모리 `db`에 덮어씁니다.
- 동시 쓰기는 last-write-wins입니다. 동시성이 중요한 경우 도메인별 테이블 분리 또는 트랜잭션 단위 갱신이 필요합니다.

---

## 4. 실제 계정 및 권한

- **회원가입**: 로그인 화면 → "회원가입" 또는 `POST /api/auth/signup`. 이름/이메일/비밀번호(12자 이상)/부서/권한 등급으로 가입하며, 가입 즉시 로그인 세션이 발급됩니다. 동일 이메일 중복은 `409 DUPLICATE_EMAIL`로 차단됩니다.
- **임직원 등록(관리자)**: Owner/SECURITY_ADMIN은 `POST /api/members`(임직원 등록, 초기 비밀번호 12자 이상 필수), `PUT /api/members/:id`(수정), `DELETE /api/members/:id`(삭제)로 멤버를 관리합니다. 관리자는 등록 시 초기 비밀번호를 지정합니다.

`server/store.ts`의 `canPerform(role, action)`이 서버에서 최종 판정합니다(화면 숨김은 보조 수단).

| 역할 | 권한 범위 |
|---|---|
| OWNER | 전체 권한 + 회원/권한 관리, SoA 커스텀, 감사 체인 재계산, 테넌트 설정 |
| SECURITY_ADMIN | 자산·취약점·퇴직·SoA·위험설정 관리 |
| ASSET_OWNER | 본인 책임 자산 CRUD, 본인 자산 취약점·체크리스트 변경 |
| VIEWER | 읽기 전용 + 자가진단 응답 제출 |
| AUDITOR | 읽기 전용 + 감사 로그/문서 내보내기 |

---

## 5. 유지보수 가이드

### 5.1 일상 점검
| 주기 | 작업 | 방법 |
|---|---|---|
| 일 | 감사 체인 무결성 확인 | 감사 로그 화면 또는 관리자로 `GET /api/audit/verify` → `ok: true` |
| 주 | 미완료 퇴직·DoA 초과 자산 확인 | 대시보드 KPI 클릭 → 해당 목록에서 조치 |
| 월 | 자가진단 → SoA 반영 상태 확인 | 자가진단 화면에서 `POST /api/selfcheck/apply` 결과 확인 |
| 분기 | 백업 복구 훈련 | 아래 5.4 참고 |
| 분기 | 위험 산식 파라미터 검토 | `PUT /api/risks/config` (DoA, 기본위협, 고취약점 기준) |

### 5.2 기능 추가 시 체크리스트
1. **타입**: `src/shared/types.ts`에 도메인 타입/유니온 추가.
2. **API**: `server.ts`의 `createApiApp()`에 라우트 추가 → `requireAuth` + `canPerform(...)` 가드 필수.
3. **감사**: 모든 상태 변경은 `appendAuditRow(db, actor.id, ...)` 호출 → `saveDatabase(db)` 호출.
4. **클라이언트**: `src/lib/api.ts`에 fetch 래퍼 추가 → `src/App.tsx`/components에 화면 연결.
5. **검증**: `npm run lint` → `npm run build` → 로컬 스모크 테스트 → 커밋/푸시(Vercel 자동 배포).

### 5.3 자주 바꾸는 설정
| 대상 | 경로/화면 | 비고 |
|---|---|---|
| 위험 산식(DoA 등) | `PUT /api/risks/config` | `tenant.doaThreshold` / `defaultThreat` / `highVulnCount` |
| 진단 규칙(KISA 기준) | `ChecklistAdminView` 또는 `/api/admin/scan-rules` | 규칙 버전·스크립트 관리 |
| 자가진단 문항·SoA 매핑 | `ChecklistAdminView` 또는 `/api/admin/selfcheck-questions` | `mappedControlCodes`로 실제 SoA 반영 |
| 퇴직 체크리스트 템플릿 | `/api/admin/offboarding-templates` | 신규 퇴직 건에 자동 포함 |
| 테넌트 정보(회사명/접두사) | `PUT /api/tenant` | 문서번호 접두사에 반영 |
| 법규 의무 항목 | `/api/compliance` | 개인정보보호법·정보통신망법·AI기본법 |

### 5.4 백업 / 복구 (Neon)
```bash
# 백업: 전체 상태 JSON export
psql "$DATABASE_URL" -c "COPY (SELECT data FROM secuflow_state WHERE id='default') TO STDOUT" > secuflow-backup.json

# 복구: 동일 행에 덮어쓰기 (서버리스 인스턴스는 다음 콜드스타트에 반영)
psql "$DATABASE_URL" -c "UPDATE secuflow_state SET data='$(cat secuflow-backup.json)'::jsonb, updated_at=now() WHERE id='default'"
```
- 백업 파일에는 임직원 개인정보가 포함되므로 암호화 보관하고 접근 권한을 제한합니다.

### 5.5 비밀값 회전
| 값 | 절차 | 영향 |
|---|---|---|
| `SESSION_SECRET` | 새 랜덤 값 생성 → Vercel env 갱신 → 재배포 | 기존 세션 전부 무효(재로그인 필요) |
| `DATABASE_URL` | Neon 콘솔에서 비밀번호 회전 → Vercel env 갱신 → 재배포 | 다운타임 없음(다음 요청부터 새 연결) |
| `GEMINI_API_KEY` | Google AI Studio에서 키 재발급 → Vercel env 갱신 → 재배포 | AI 기능만 일시 중단 |

### 5.6 트러블슈팅
| 증상 | 원인 | 조치 |
|---|---|---|
| "워크스페이스 연결 오류" | `/api/*`가 404 (정적-only 배포) | `vercel.json` rewrite와 `api/[...path].ts` 존재 확인 후 재배포 |
| 401 `INVALID_TOKEN` | 12h 토큰 만료 또는 인스턴스 간 `SESSION_SECRET` 불일치 | 재로그인, Vercel env의 동일 키 확인 |
| 데이터가 초기화됨 | `DATABASE_URL` 미설정/Neon 연결 실패 | env 확인, `server/store.ts` 콘솔의 `Postgres hydrate failed` 로그 확인 |
| AI 기능 503 | `GEMINI_API_KEY` 미등록 | Vercel env 등록 후 재배포 |
| `EADDRINUSE :3000` | 다른 앱이 포트 점유 | `PORT=3001 npm run dev` |
| 빌드 시 `__dirname` 경고 | Vite config loader 경고 | 동작에 영향 없음( conditionally 무시 가능) |

---

## 6. 보안 설계 (OWASP 대응)
- **인증**: 이메일+scrypt 비밀번호 검증 후 HMAC-SHA256 서명 토큰(12h) 발급, `timingSafeEqual`, 15분 내 5회 실패 시 로그인 잠금(Neon 공유). 비밀번호 해시는 API 응답에 포함되지 않음.
- **서명 키**: `SESSION_SECRET`이 없거나 공개된 예시 값이면 서버가 기동되지 않음(fail-closed).
- **상태 정합성**: 요청마다 최신 상태 재로드 + 버전 기반 낙관적 잠금, 저장 실패 시 성공 응답하지 않음(409/500).
- **웹 방어**: HSTS, `nosniff`, `X-Frame-Options`, CSP 등 Vercel 보안 헤더, AI API 호출 레이트리밋(20회/분).
- **인가**: 전 API에 `requireAuth` + RBAC 가드, 퇴직 최종 승인은 서버가 재검증(미완료 422, 직무분리 403).
- **입력**: 바디 필드 타입/공백 검증, JSON 1MB 제한.
- **감사 무결성**: SHA-256 해시체인(`prevHash` 포함), 인증 사용자용 재계산 API(`GET /api/audit/verify`).
- **문서**: 발행 시점 스냅샷 + SHA-256 해시로 사후 변조 탐지.
- **멀티테넌시**: 현재 단일 테넌트 시드, `TenantConfig`로 확장 대비.
- **구성**: JS/CSS는 빌드 번들, 비밀값은 env로 분리. 단, 웹폰트(Pretendard/Google Fonts)는 외부 CDN을 사용하므로 폐쇄망 배포 시 `index.html`의 폰트 링크 제거 또는 로컬 폰트 번들링이 필요합니다(명세 G7의 잔여 과제).

---

## 7. 명세 → 구현 매핑
| # | 요구사항 | 구현 위치 |
|---|----------|-----------|
| A5 | 퇴직자 보안 통제 센터(DDay 체크리스트·지연 경고·승인) | `OffboardingView`, `POST /api/offboardings` |
| A6 | 정보자산 총대장(CIA·리스크·DoA 초과) | `AssetsView`, `src/shared/risk.ts` |
| A7 | 자가진단 → ISMS-P SoA 자동 반영 | `SelfCheckView`, `POST /api/selfcheck` → `/api/selfcheck/apply` |
| A8 | 취약점 진단(스캔 룰·DoA 연계) | `VulnView`, `/api/vulnerabilities`, `/api/admin/scan-rules` |
| A9 | 섀도우 IT 탐지·관리 | `ShadowItView`, `/api/shadow-it` |
| A10 | 기간 통계·기말 보고서 | `PeriodStatsView`, `PUT /api/stats/period/:periodId` (통계는 `/api/workspace` 스냅샷에 포함) |
| A11 | 법규 준수(개인정보보호법·AI기본법) | `ComplianceView`, `/api/compliance` |
| A12/A18 | 운영 리포트 + AI 트리아지 | `OpsCenterView`, `/api/ai/triage-ops` |
| A13 | 파트너 GTM·프라이싱 | `PartnerGtmView`, `/api/partners` |
| A14 | 문서 발간(스냅샷 + SHA-256) | `POST /api/documents/:type/issue` |
| A15/A20 | RBAC 5등급 + 감사 체인 검증 | `canPerform`, `GET /api/audit/verify` |
| A16/A17 | D-Day 알림 + SoA 커스텀 | `OffboardingView`, `SoaView`, `/api/admin/soa` |
| A19 | AI 코파일럿 | `/api/ai/copilot` |

---

## 8. 알려진 제한 (다음 스프린트)
- **멀티테넌트 분리**: 현재 단일 워크스페이스이며 시드(데모) 데이터가 함께 보입니다. 실고객 데이터 투입 전 `tenant_id` 기반 분리와 운영사 콘솔 분리가 필요합니다.
- **진단의 실효성**: 스캔은 활성 규칙 카탈로그에서 미등록 항목을 생성하는 수준입니다. "실제 점검"을 주장하려면 설정 파일 업로드 분석 또는 클라우드 읽기 전용 커넥터가 필요합니다.
- **웹폰트 CDN**: 폐쇄망에서는 `index.html`의 외부 폰트 링크를 제거하거나 로컬 번들로 대체해야 합니다.
- **상태 저장 구조**: 전체 상태를 JSONB 1행으로 저장하므로 데이터가 커지면读写 비용과 충돌 가능성이 증가합니다. 도메인별 테이블 분리가 필요합니다.

## 9. 참고
- 원본 명세: `step_1_media_1.md`
- 구현 기준: `internal-docs/` (로컬에만 보관, 공개 저장소/배포에서 제외)
- 주요 API 목록은 코드 `server.ts`의 라우트 등록부를 기준으로 합니다.
