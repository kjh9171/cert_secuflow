# 조직·임직원 보안관리 기능 구현 로드맵

## 목적
SecuFlow의 기존 Member, Asset, Offboarding, AuditLog 도메인을 재사용해 조직 인력의 입사·재직·이동·퇴사와 계정·자산 회수, 신청·결재 및 보고를 하나의 통제 흐름으로 연결한다.

## 현재 코드 재사용 현황
- `Member`: 이름, 이메일, 부서, 직무, RBAC, 재직상태를 보유한다.
- `Asset.ownerId`: 임직원과 정보자산 책임자 관계를 표현한다.
- `Offboarding` / `OffboardingTask`: 퇴직 처리, 계정 회수, 자산 반납, 인수인계, NDA 체크리스트를 이미 지원한다.
- `AuditLogEntry`: 상태 변경의 행위자·시각·해시체인을 기록한다.
- `WorkspaceSnapshot`: 프런트엔드에 필요한 워크스페이스 단위 데이터를 제공한다.

## 메뉴 구조 목표
1. **경영·보안 대시보드**: KPI, 미결 업무, 승인 대기, 퇴직 D-Day, 위험 알림
2. **조직·임직원**: 조직도/부서, 임직원 목록, 입사·재직·이동·퇴사, 계정 현황
3. **정보자산·IT**: 자산 대장, 사용자 할당, 계정·권한, SaaS/섀도우 IT
4. **보안업무·신청·결재**: 접근권한 신청, 자산 지급·반납, 예외 승인, 결재함, 보고
5. **보안점검·위험관리**: 취약점, 위험평가, 자체점검, 점검 템플릿
6. **컴플라이언스·감사**: 법규, SoA, 증적, 감사 로그, 공식 문서
7. **시스템 관리**: 사용자·역할, 조직 설정, 템플릿, 연동 및 시스템 설정

## 입사·재직·퇴사 프로세스
### 입사
- 인사 담당자가 임직원 기본정보와 입사일을 등록한다.
- 기본 체크리스트 인스턴스를 생성한다: 계정 발급, MFA 등록, 보안교육, 서약서, 장비 지급, 자산 책임자 지정.
- 관리자/보안 담당자/자산 담당자별 작업을 분배한다.
- 모든 작업은 담당자, 기한, 상태, 증적, 완료 시각을 보유한다.

### 재직 중
- 부서·직무·직책 변경 이벤트를 기록한다.
- 권한 신청은 사유·기간·대상 시스템·요청 권한·데이터 등급을 포함한다.
- 승인 완료 전에는 실제 권한을 부여하지 않는다.
- 정기 권한 재검토와 장기 미사용 계정 확인을 지원한다.

### 퇴사
- 퇴사 등록 시 기존 Offboarding과 Asset.ownerId 연결을 재사용한다.
- 체크리스트 완료율과 미완료 항목을 대시보드에 표시한다.
- 퇴직일에 계정·세션·토큰 회수 여부를 확인한다.
- 자산 반납, 인수인계, NDA, 저장매체/자료 반출 확인을 기록한다.
- 필수 통제 미완료 시 최종 승인 불가, 예외는 사유·만료일·승인자를 요구한다.

## 공통 신청·결재 데이터 모델(다음 구현 단계)
- `ApprovalRequest`: id, tenantId, type, requesterId, subjectType, subjectId, title, reason, payload, status, createdAt, updatedAt
- `ApprovalStep`: id, requestId, sequence, approverId/role, decision, comment, decidedAt
- `ApprovalEvent`: id, requestId, actorId, eventType, detail, createdAt
- 상태: DRAFT → SUBMITTED → IN_REVIEW → APPROVED / REJECTED / CANCELLED
- 자기승인 금지, 요청자와 실행자 분리, 순차/병렬 결재 정책, 반려 후 재상신, 취소 정책을 서버에서 강제한다.

## 데이터 모델 확장 제안
- `Department`: id, tenantId, name, parentId, managerId, costCenter, status
- `EmployeeProfile`: memberId, employeeNo, employmentType, hireDate, expectedExitDate, title, managerId, location
- `EmployeeEvent`: id, memberId, eventType, effectiveAt, before, after, reason, actorId
- `EmployeeAccount`: id, memberId, provider, username, status, provisionedAt, revokedAt, lastReviewedAt
- `ChecklistTemplate` / `ChecklistTemplateItem` / `ChecklistInstance` / `ChecklistTask`
- `ApprovalRequest` / `ApprovalStep` / `ApprovalEvent`
- `EvidenceFile`: id, tenantId, objectKey, checksum, mimeType, size, uploadedBy, createdAt

## 보안 요구사항
- 공개 회원가입은 기본 최소권한(VIEWER)으로 생성한다. 최초 Owner는 환경변수 `OWNER_BOOTSTRAP_TOKEN`(32자 이상)과 멤버 0명 조건을 동시에 만족할 때만 생성하며, 이후 특권 역할은 인증된 Owner 작업으로만 부여한다.
- 퇴직완료 계정은 로그인과 세션 재발급을 차단한다. 기존 세션도 사용자 상태 재검증으로 차단한다.
- API 응답에 passwordHash 등 인증 비밀값을 포함하지 않는다.
- 자기승인 금지, 승인과 실제 권한/자산 변경 분리, 모든 상태 변경 감사 로그 기록.
- tenant_id 격리, RBAC + 자원 범위 기반 ABAC, 민감정보 최소수집·마스킹, 파일 업로드 검증.
- 삭제 대신 비활성/보존 정책을 우선 적용해 인사·감사 추적성을 보장한다.

## 구현 단계 및 완료 기준
1. **P0 인증·권한 안전성**: 공개 가입 권한 상승 차단, 퇴직완료 로그인 차단, API 응답 비밀값 제거, 회귀 테스트.
2. **P1 조직·인사 마스터**: 부서/직원 프로필/인사 이벤트, 검색·필터·상세 화면.
3. **P2 입사·이동 체크리스트**: 템플릿, 담당자 배정, 기한, 증적, 진행률.
4. **P3 공통 결재**: 결재 요청/단계/이력, 자기승인 방지, 결재함.
5. **P4 자산·계정 수명주기**: 지급/회수, 접근권한 만료, 퇴사 자동 연계.
6. **P5 보고·증적**: 미완료 통제, SLA, 부서별 현황, PDF/CSV, 감사 추적.

## 현재 적용 범위
이 브랜치의 첫 변경은 P0 보안 안전성 및 본 로드맵 문서 추가에 한정한다. P1~P5는 기존 JSONB 단일 문서 저장 구조, 현재 API 패턴, UI 상태 관리의 회귀 위험을 평가한 뒤 별도 단계로 구현한다. 운영 DB 마이그레이션과 배포는 이 브랜치에서 수행하지 않는다.
