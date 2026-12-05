# SecuFlow UX 재설계 기준 문서

- 버전: v1.0 (2026-12-04)
- 대상: 브랜치 `feat/secuflow-ux-redesign` (PR #3 기반)
- 목적: 업무 중심 IA(정보구조), 디자인 토큰, 역할별 UX, 접근성 기준을 문서화하여
  향후 화면 개발·검증의 단일 기준(Single Source of Truth)으로 활용.

---

## 1. IA (정보구조): ~20개 메뉴 → 7개 최상위 영역

업무 중심 설계 원칙: 사용자는 "기능"이 아니라 "오늘 처리할 업무"를 찾아야 한다.

| # | 최상위 메뉴 | 포함 하위 탭 (NavTab) | RBAC 노출 역할 |
|---|------------|----------------------|---------------|
| ① | 대시보드 | dashboard (통합: 위험/승인/업무/자산 KPI) | 전체 5역할 |
| ② | 조직·임직원 | organization (조직도), members (이력), offboarding (퇴사 처리)¹, assets (자산 대장·지급반납) | 전체 / offboarding: 관리자+자산담당자만 |
| ③ | 보안점검 | checklists (체크리스트), vuln (취약점), risk (위험평가), soa (SoA·법규), selfcheck (자가진단) | 전체 (selfcheck: VIEWER 제외)² |
| ④ | 신청·결재 | lifecycle (신청 이력), approvals (내 결재) | 전체 / ASSET_OWNER는 신청만 |
| ⑤ | 컴플라이언스·보고 | compliance (통제항목), ops (운영 현황), reports (보고서), stats (기간별 통계) | 관리자·자산담당자 / VIEWER는 reports만³ |
| ⑥ | 운영 증적 | print (공식 문서), audit (감사 로그) | 관리자만 |
| ⑦ | 설정 | checklistAdmin (점검 항목·스크립트), 회사 설정(모달) | OWNER / SECURITY_ADMIN |
| +  | (운영사 전용) partners (설계 파트너·C5/C9 재무) | 운영 워크스페이스만 노출, 고객사 워크스페이스에 숨김 | OWNER / SECURITY_ADMIN (operator flag) |

¹ offboarding 탭은 SUPER_ADMIN(OWNER/SECURITY_ADMIN)과 ASSET_OWNER만 표시.
   VIEWER/AUDITOR는 퇴직 통제 업무가 메뉴에 노출되지 않는다 (API는 서버 RBAC로 차단).
² selfcheck(자가진단)는 임직원 자가 업무이며, 대시보드 "오늘 처리할 업무"와 연결.
³ VIEWER는 읽기 전용 보고서만 접근 가능 — 승인·작성 탭은 노출되지 않는다.

**메뉴 숨김 ≠ 권한 차단**: 모든 API는 서버 측 RBAC(`guardTenantAction`)를 통과해야 한다.
사이드바 필터는 UX 편의일 뿐 보안 경계가 아니다 (OWASP: Insecure Direct Object Reference 방지의
전제 조건은 서버 검증).

### 퇴사(offboarding) 메뉴 배치가 ② 조직·임직원으로 이동한 근거
- 퇴사 처리는 "조직 인력 이벤트"이며, 자산 회수·계정 차단과 연동되는 업무 흐름이다.
  기존 최상위 메뉴였던 것을 조직 영역 하위로 이동해 "임직원 한 명의 생애주기"를
  하나의 메뉴 안에서 조회·처리하도록 통합.

### 파트너/운영 메뉴의 워크스페이스 격리
- `isOperatorWorkspace` 플래그(운영사 tenant)일 때만 사이드바 하단 별도 섹션으로 노출.
- 고객사(테넌트) 워크스페이스에서는 완전히 사라짐 → 운영 내부 기능의 무의식적 노출 방지.

---

## 2. 디자인 토큰 (Design Tokens)

### 색상 시스템
| 용도 | Token | 값 | 적용 예 |
|------|-------|----|---------|
| Primary (행동) | indigo-600/700 | #4F46E5 / hover dark | 액션 버튼, 활성 메뉴, AI 코파일럿 CTA |
| Sidebar (구조) | Deep Navy | slate-950 계열 bg | 좌측 사이드바 전체 (명도 대비로 정보 위계 분리) |
| Surface (배경) | #F8FAFC 계열 | slate-50/white | 본문 배경, 카드 표면 |
| Border (경계) | Light Slate | slate-200/100 | 카드 테두리, 구분선 |
| Success (정상) | Green | emerald-600/500, bg-emerald-50 | 완료 상태 배지 |
| Warning (주의) | Amber | amber-600/500, bg-amber-50 | 위험·보완 요청 배지, 기한 임박 |
| Danger (위험) | Red/Rose | rose-600/500, bg-rose-50 | 미조치 취약점, 위험 알림, 삭제 확인 |
| Neutral (중립) | Slate | slate-500~900 단계 | 보조 텍스트, 캡션 |

원칙: **색상은 항상 상태/위험도를 코딩** (문자만으로는 접근성 부족 → 배지·아이콘 병행).
어두운 사이드바 위 배지는 `text-rose-300/amber-300/emerald-300`(명도 승격)로 대비 확보.

### 레이아웃 구조
```
┌─────────────┬──────────────────────────────────────────────┐
│  Sidebar    │  Topbar (breadcrumbs + 현재 회사/접두사)       │
│  Deep Navy  │  Topbar (기간 선택 · AI 코파일럿 · 설정 · 알림)│
│  ├ 로고     │ ┌──────────────────────────────────────────┐ │
│  ├ 7개 메뉴 │ │  본문 (max-w-[1380px])                    │ │
│  ├ 하위 탭  │ │  KPI 카드 → 검색/필터 → 테이블/상세 패널   │ │
│  ├ 운영섹션 │ │                                        │ │
│  └ 계정 메뉴│ └──────────────────────────────────────────┘ │
└─────────────┴──────────────────────────────────────────────┘
```
- 사이드바: 최상위 7개 + (운영사)파트너 섹션. 각 메뉴 접기/펼치기(`expandedMenus`),
  현재 위치 강조(active 인디고 배경), 업무별 미처리 건수 배지.
- Topbar: ① 브레드크럼(회사명/메뉴 라벨 · 문서 접두사) ② 기간 선택/AI 코파일럿/
  설정(모달)/알림(드롭다운) — 아이콘 버튼은 전부 `aria-label` 보유.
- 본문: 페이지 제목·설명 → KPI 카드(클릭 시 해당 탭 이동) → 검색/필더 → 데이터 테이블·상세.
- 모바일: 사이드바는 햄버거 토글(`lg:hidden`), 테이블은 가로 스크롤.

---

## 3. 역할별 UX (RBAC → 화면 매핑)

| 역할 | 대시보드 | 조직/인사 | 자산/계정 | 보안점검 | 신청/결재 | 컴플라이언스/보고 | 증적/설정 |
|------|---------|----------|----------|---------|----------|------------------|----------|
| OWNER | 전체 + 위험/승인/업무 | org·members·offboarding·assets (작성) | 자산 CRUD + 지급반납 | 점검/취약점/위험/SoA (작성) | lifecycle + approvals(결재) | compliance·ops·reports·stats + print·audit | checklistAdmin + 회사 설정 |
| SECURITY_ADMIN | 동일 (위험/승인 중심) | org·members·offboarding, member 읽기/이력 | assets (지급반납) | 점검/취약점/위험/SoA (작성) | lifecycle + approvals(결재) | compliance·ops·reports·stats + print·audit | checklistAdmin (회사 설정 없음⁴) |
| ASSET_OWNER | 자산/위험/업무 중심 | members·assets·offboarding(본인 부서) | assets + lifecycle(신청만, 결재 탭 없음) | checklists·soa (읽기/작성 제한) | lifecycle(신청) — approvals 숨김 | reports·stats·print (읽기) | 없음 |
| VIEWER | 읽기 대시보드 | organization·members (읽기) | assets (읽기) | checklists·soa·selfcheck (읽기/자가진단만) | lifecycle (읽기) | reports, stats⁵ (읽기) | 없음 |
| AUDITOR | 읽기 대시보드 | organization·members (읽기) | assets (읽기) | checklists·soa (읽기) | lifecycle (읽기) | reports, stats⁵ + print·audit (읽기 전용 증적) | 없음 |

⁴ 회사 설정(워크스페이스/RBAC 정책)은 OWNER 전용 — `TenantSettingsModal` 진입로가 OWNER만.
⁵ stats 탭의 신규 노출은 읽기 전용 집계(기간별 통계)이며, 보고서 본문과 동일하게
   쓰기 액션이 없다.

**권한 검증 계층 (Defense in Depth)**:
1. UI: 사이드바 `roles` 필터 + 탭별 추가 규칙(`TAB_ROLES`, 예: offboarding)
2. 라우팅: 탭 전환 시 `navigate()`에서 역할 재검증 (X-Tab 직접 호출 차단)
3. API: `guardTenantAction(workspace, actor, action)` — 모든 변경 요청의 서버 측 RBAC
4. 데이터: tenant scope 쿼리 (테넌트 간 격리)

---

## 4. 접근성(A11y) 규칙 — 본 PR 적용 항목

| 대상 | 속성/패턴 |
|------|----------|
| 사이드바 하위 메뉴 컨테이너 | `role="group"` + `aria-label="{메뉴명} 하위 메뉴"` — 스크린리더가 menuitem의 그룹 소속을 인지 |
| 사이드바/헤더 아이콘 전용 버튼 | `aria-label`(메뉴 열기, 보안 알림, 조직 및 보안 정책 설정 등) + 아이콘 `aria-hidden="true"`(AccountMenuSummary) |
| 계정 메뉴 요약 버튼 | `aria-label="{이름} ({역할}) — 담당 부서, 자산"` |
| 의미 없는 구분 기호(브레드크럼 "/", "·") | `aria-hidden="true"` — 낭독 노이즈 제거 |
| 상태 배지/알림 숫자 | 시각적 색상 + 텍스트(건수·상태 라벨) 병기 — 색상 의존 금지 (WCAG 1.4.1) |
| 버튼 명명 | 동사 중심 명확한 라벨 ("AI 보안 코파일럿 열기 (Ctrl+K)", "조회 기간") |

---

## 5. 대시보드 KPI 우선순위 (업무 중심)

1. 미조치 보안 위험 (rose) — 클릭 → vuln
2. 승인 대기 업무 (indigo) — 클릭 → approvals
3. 오늘 처리할 업무 (amber, 기한 임박 우선 정렬) — 클릭 → 해당 탭
4. 입사·퇴사 진행 (slate) — 클릭 → offboarding
5. 정보자산 현황 (emerald) — 클릭 → assets
6. 취약점 조치 현황 · 컴플라이언스 진행도 (읽기 지표)

빈 데이터 = 0 또는 "미평가" 표시. **샘플/가상 수치로 실제 운영 데이터처럼 위장 금지.**

---

## 6. UX 세부 규칙 (모든 목록 화면 공통)

- 검색 + 조건별 필터 + 정렬 + 페이지네이션
- 빈 데이터 안내(빈 상태 메시지), 로딩/오류 상태, 성공·실패 토스트
- 삭제·반려 등 파괴적/불가역 액션은 사유 필수 + 확인 다이얼로그
- 데이터 테이블: 모바일에서 가로 스크롤 또는 카드형 전환
- 브레드크럼/페이지 제목으로 현재 위치 항상 명시

---

## 7. 보안 비회귀 원칙 (UI 개선 시 반드시 유지)

1. 최초 Owner 등록 경로, 2. 회원가입 권한 상승 방지, 3. 테넌트 간 격리,
4. 서버 측 RBAC, 5. 퇴직자 로그인·세션 차단, 6. 로그아웃 세션 무효화,
7. 비밀번호 재설정 절차, 8. 개인정보 노출 방지, 9. 감사 로그 무결성(체이닝),
10. API 입력 검증, 11. CSRF/인증 보호, 12. 민감정보 클라이언트 노출 금지.

UI 변경은 위 경로를 건드리지 않으며, 발견 시 UI와 별도 우선순위로 처리.
