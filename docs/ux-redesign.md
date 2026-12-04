# SecuFlow UX Redesign

## Product direction
SecuFlow is an operational workspace for company security operations. The primary navigation should reflect the work users perform, not the underlying feature inventory.

## Primary navigation
1. 홈 — operational overview, alerts, today's work, onboarding.
2. 조직 · 임직원 — organization, people directory, onboarding/offboarding.
3. 자산 · 계정 — asset register, lifecycle, SaaS and shadow IT.
4. 보안점검 — checklists, vulnerabilities, risk assessment, self-assessment and control criteria.
5. 신청 · 결재 — requests, approvals and decision history.
6. 컴플라이언스 · 보고 — legal requirements, SoA, operational reports, statistics, printable records and audit logs.
7. 설정 — workspace and security policy settings.

Operator-only partner operations remain available only inside the internal operator workspace.

## Navigation interaction
- Keep Home directly accessible.
- Show only the selected work area’s child links when a group is expanded.
- Show the number of child destinations in each group.
- Keep the current page visibly selected and expose it with aria-current.
- Preserve existing route/tab identifiers and view components; this is a navigation and information-architecture change, not a destructive feature removal.
- On mobile, reuse the existing off-canvas navigation and close it after selecting a destination.

## Visual system
- App canvas: cool light neutral.
- Primary navigation: deep navy with restrained indigo selection.
- Content surfaces: white cards, fine neutral borders, modest shadows.
- Typography: strong page titles, compact metadata, readable table density.
- Status colors are semantic: red for urgent risk, amber for pending action, green for completed, blue/indigo for navigation and information.
- Use consistent spacing, rounded corners and clear focus states.

## UX principles
- Lead with actionable tasks and unresolved risk.
- Do not imply that rules/catalogues are live scans unless a real scan was executed.
- Do not manufacture compliance percentages when the denominator is empty.
- Keep navigation labels in user language; move technical detail into page subtitles and help text.
- Preserve role checks in the API; hiding navigation items is not an authorization boundary.

## Implementation note
The first implementation pass groups existing tabs into six expandable work areas plus Home and Settings. It preserves the existing tab identifiers and feature views, minimizing migration risk while reducing the visible menu density.
