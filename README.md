# SecuFlow — 통합 정보자산 및 퇴직자 보안 통제 플랫폼

`step_1_media_1.md` 명세서 기반의 B2B 보안 거버넌스 SaaS입니다.
정보자산(CIA 등급·리스크 스코어), 섀도우 IT, 취약점 진단, 퇴직자 보안 통제(DDay 체크리스트),
ISMS-P SoA 자가진단 연동, AI 운영 트리아지/코파일럿을 하나의 워크스페이스로 통합합니다.

## 기술 스택
- **백엔드**: Node.js + Express (TypeScript), HMAC-SHA256 세션, SHA-256 해시체인 감사 로그
- **프론트**: React 19 + Vite 8 + Tailwind CSS 4 (단일 포트 통합 구동)
- **AI**: Google Gemini 4.5 Hydrogen (`@google/genai`, `GEMINI_API_KEY` 필요)
- **영속화**: JSON 파일 (`server/data/db.json`, 자동 생성·git 무시)

## 실행 방법
```bash
npm install
PORT=3001 npm run dev   # 기본 3000, 다른 앱이 점유 중이면 PORT 변경
```
- 브라우저: http://localhost:3001 — 로그인 화면에서 **멤버(역할) 선택** 후 진입
- `GEMINI_API_KEY` 미등록 시 AI 기능은 503 안내로 폴백, 코어 비즈니스 규칙(DDay·리스크·SoA 반영)은 키 없이 정상 동작

## 데모 계정 (시드 멤버 7명)
| ID | 이름 | 부서/직무 | RBAC 역할 |
|----|------|-----------|-----------|
| MEM-01 | 김종환 | 경영지원부 / 대표이사 | OWNER (전권한) |
| MEM-02 | 이서연 | IT운영부 / 인프라 매니저 | ASSET_OWNER |
| MEM-03 | 최민식 | IT운영부 / 개발 리드 | ASSET_OWNER |
| MEM-04 | 정하은 | 경영지원부 / 총무 담당 | VIEWER (읽기전용) |
| MEM-05 | 강태오 | IT운영부 / 시큐리티 엔지니어 | SECURITY_ADMIN |
| MEM-06 | 한지원 | IT운영부 / QA 엔지니어 | ASSET_OWNER |
| MEM-07 | 박준호 | 경영지원부 / 감사 담당 | AUDITOR (감사전용) |

**RBAC 매트릭스** (`server/store.ts` `canPerformed` 강제):
- **OWNER**: 전원한 + SoA 커스텀, 감사 로그 재계산, 회원 관리
- **SECURITY_ADMIN**: 자산/취약점/퇴직자 리드, SoA 관리
- **ASSET_OWNER**: 책임 자산 CRUD, 취약점 등록·해소 (자기 자산만)
- **VIEWER**: 읽기전용, 자가진단 응답 제출 가능
- **AUDITOR**: 읽기전용 + 감사 로그/문서 내보내기

## 명세 → 구현 매핑
| # | 요구사항 | 구현 위치 |
|---|----------|-----------|
| A5 | 퇴직자 보안 통제 센터 (DDay 체크리스트, 지연 경고, 승인 흐름) | `OffboardingView`, `POST /api/offboardings` (DDay-7/3/1 임계값, 지연 자동 알림) |
| A6 | 통합 정보자산 총대장 (CIA 등급, 리스크 스코어, DoA 임계 초과) | `AssetsView`, `calculateAssetRisk` (`src/shared/risk.ts`) |
| A7 | 자가진단 체크리스트 → ISMS-P SoA 자동 반영 (YES/PARTIAL/NO) | `SelfCheckView`, `POST /api/selfcheck` → `/api/selfcheck/apply` |
| A8 | 취약점 진단 (스캔 룰, DoA 연계) | `VulnView`, `/api/vulnerabilities` (스캔 룰 CRUD, 리스크 자동 반영) |
| A9 | 섀도우 IT 탐지/관리 | `ShadowItView`, `/api/shadow-it` (미인가 자산 → 통제 흐름) |
| A10 | 기간 통계·기말 보고서 (분기/반기, 무결성 감사 로그) | `PeriodStatsView`, `/api/periods` (통계 잠금, SHA-256 prev-hash) |
| A11 | 법규 준수 (개인정보보호법, AI기본법 매핑) | `ComplianceView`, `/api/compliance` (SoA 코드 매핑, 준수/보완 상태) |
| A12/A18 | 운영 리포트 통합 + AI 트리아지 (카테고리, 우선순위) | `OpsCenterView`, `/api/ai/triage-ops` (`gemini-4-hydrogen`) |
| A13 | 파트너 GTM (디자인 파트너, 프라이싱) | `PartnerGtmView`, `/api/partners` (WTP 인터뷰, 가격 캘리브레이션) |
| A14 | 문서 발간 (증명용 스냅샷 + SHA-256) | `POST /api/documents/:type/issue` (ASSET/OFFBOARDING/RISK/SOA/EXEC_REPORT) |
| A15/A20 | RBAC 5등급 + 감사 로그 무결성 (해시체인 재계산) | `canPerformed`, `GET /api/audit/verify` (OWNER 전용) |
| A16/A17 | D-Day 기반 통제 알림 + ISMS-P SoA 커스텀 (도메인별 컨트롤) | `OffboardingView`, `SoaView`, `/api/admin/soa` (상태 자동 갱신) |
| A19 | AI 코파일럿 (질문→답변, 법규 근거 인용) | `OpsCenterView`, `/api/ai/copilot` |

## Vercel 배포
- `vercel.json` + `api/[...path].ts`로 `/api/*` 요청을 Express 라우트가 처리합니다 (`npm run build` → `dist`).
- **SESSION_SECRET 필수**: Vercel 대시보드 → Settings → Environment Variables에 긴 랜덤 문자열 등록. 미등록 시 모든 인스턴스가 데모용 고정 키를 사용하므로 토큰 위조 위험이 있습니다.
- **영속 스토리지 (Neon Postgres)**: Vercel 환경변수 `DATABASE_URL`에 Neon 연결 문자열을 등록하면 `server/store.ts`가 `secuflow_state` 테이블(JSONB 1행)에 전체 상태를 자동 저장·복원합니다. 미설정 시 `/tmp`에 저장되어 콜드스타트마다 초기화됩니다. 연결 문자열은 코드·README에 포함하지 말고 환경변수로만 관리하세요.
- Git main 브랜치 푸시 시 자동 배포됩니다.

## 보안 설계 (OWASP Top 10 대응)
- **인증**: HMAC-SHA256 서명 세션 토큰 (12h TTL), `timingSafeEqual`으로 타이밍 공격 방지
- **인가**: 전 API 엔드포인트에 `requireAuth` + RBAC 가드 (부정경로 403/미인증 401 검증됨)
- **입력**: 전 바디 필드 타입/공백 검사, JSON 1MB limit
- **감사 무결성**: SHA-256 해시체인 감사 로그, 재계산 API로 변조 감지
- **멀티테넌시**: 단일 테넌트 시드, `TenantConfig` 구조로 확장 준비 (tenantId·docPrefix 필드)

## 주요 API
| 메서드 | 경로 | 권한 | 설명 |
|--------|------|------|------|
| POST | `/api/auth/session` | — | 멤버 ID로 세션 토큰 발급 (HMAC 서명) |
| GET | `/api/workspace` | requireAuth | 전체 상태 스냅샷 (멤버·자산·취약점·퇴직자·SoA·감사) |
| POST/GET/PATCH | `/api/assets` | ASSET_OWNER+ | 자산 CRUD (CIA 등급, 리스크 자동 계산) |
| POST/GET/PATCH | `/api/offboardings` | SECURITY_ADMIN+ | 퇴직자 등록·DDay 체크리스트·승인 흐름 |
| PUT/POST | `/api/selfcheck` · `/api/selfcheck/apply` | VIEWER+ / SECURITY_ADMIN+ | 자가진단 응답 제출 → SoA 자동 반영 |
| POST/GET/PATCH | `/api/vulnerabilities` · `/api/shadow-it` · `/api/compliance` · `/api/partners` | 역할별 | 취약점/섀도우IT/법규/GTM 관리 |
| POST | `/api/documents/:type/issue` | OWNER/SECURITY_ADMIN/AUDITOR | 문서 스냅샷 발행 (SHA-256, docNo 자동 할당) |
| POST/GET | `/api/sprint/verify-core` · `/api/audit/verify` | OWNER (audit) / requireAuth (sprint) | A5-A7 스프린트 검증, 감사 로그 해시체인 재계산 |
| POST | `/api/ai/{copilot,triage-ops,generate-report,compliance-review}` | requireAuth | Gemini 4.5 Hydrogen 경유 (GEMINI_API_KEY 필요) |

## 프로젝트 구조
```
cert_secuflow/
├── server.ts               # Express + Vite 통합 서버, 전 API 라우트 (RBAC 가드)
├── server/
│   ├── store.ts            # RBAC 매트릭스, 감사 로그 해시체인, 영속화 (db.json)
│   ├── ai.ts               # Gemini 4.5 Hydrogen 클라이언트 (triptage·코파일럿·보고서)
│   └── data/db.json        # 런타임 영속화 (자동 생성, .gitignore 대상)
├── src/
│   ├── App.tsx             # 로그인(멤버 선택) → 14개 뷰 라우팅, RBAC 기반 렌더
│   ├── shared/types.ts     # 전 도메인 타입 (Member, Asset, Offboarding, SoaControl...)
│   ├── shared/risk.ts      # 리스크 스코어/DoA 계산 유틸
│   ├── lib/api.ts          # 프론트 API 클라이언트 (fetch 래퍼, Bearer 토큰 주입)
│   └── components/         # 14개 뷰 (Dashboard, Assets, ShadowIt, Vuln, SelfCheck,
│                           #   Soa, Offboarding, PeriodStats, Compliance, OpsCenter,
│                           #   AuditAndMembers, PartnerGtm, RiskView, ChecklistAdmin) + UI 컴포넌트
└── step_1_media_1.md       # 원본 명세 (B2B 보안 거버넌스 SaaS)
```

## 데이터 영속화
- `server/data/db.json`: 전 상태 JSON 파일 (자동 생성, `.gitignore` 대상)
- 감사 로그/자산/퇴직자/SoA 전체를 `GET /api/workspace`로 조회

## 참고
- 원본 명세: `step_1_media_1.md`
- 구현 기준: `secuflow—-통합-정보자산-및-퇴직자-보안-통제-플랫폼.zip` (레포에 동봉)
