// 실제 진단 모듈: 업로드된 설정 텍스트/JSON을 정적 분석해 보안 규칙 위반을 찾는다
// 기존 서버·스토어·프런트엔드 파일을 수정하지 않고 이 파일만으로 기능을 제공한다

// 심각도는 프로젝트의 위험 산식과 동일하게 상/중/하 체계를 사용
export type DiagnosticSeverity = '상' | '중' | '하';

// 업로드 화면의 진단 카테고리와 1:1로 대응하는 도메인
export type DiagnosticDomain = '서버/OS' | '네트워크/방화벽' | '클라우드/SaaS' | '웹/DB';

// 규칙 한 건의 판정 결과: 진단 카드와 감사 로그가 그대로 소비할 수 있는 형태
export interface DiagnosticFinding {
  ruleId: string; // 규칙 식별자(예: SSH-001)
  title: string; // 한국어 규칙 제목
  severity: DiagnosticSeverity; // 위반 시 심각도
  evidence: string; // 실제 설정에서 발견한 근거 문자열
  remediation: string; // 실무에서 바로 적용할 조치 권고
  passed: boolean; // true=양호, false=취약
}

// 분석 중 공유하는 컨텍스트: 원문 대신 상한 이내의 텍스트만 들고 다닌다
interface AnalysisContext {
  text: string; // 200KB 이내로 잘린 분석 대상 텍스트
  lines: string[]; // 줄 단위 판정에 사용할 배열
  domain: DiagnosticDomain; // 사용자가 선택한 진단 도메인
  originalLength: number; // 원본 길이(입력 제한 위반 증거용)
  oversized: boolean; // 입력 200KB 초과 여부
  jsonLooksLike: boolean; // JSON 형식({ 또는 [ 시작)으로 보이는지 여부
  jsonValid: boolean; // JSON.parse 성공 여부
  parsed: unknown; // 파싱에 성공한 JSON 값
}

// 규칙의 내부 표현: 도메인과 포맷 시그니처로 적용 범위를 결정
interface DiagnosticRule {
  id: string; // 규칙 ID
  title: string; // 규칙 제목
  severity: DiagnosticSeverity; // 위반 심각도
  domains: DiagnosticDomain[]; // 기본 적용 도메인(빈 배열=내용 감지 전용)
  signature: (ctx: AnalysisContext) => boolean; // 설정 포맷이 이 규칙과 관련 있다는 신호
  check: (ctx: AnalysisContext) => CheckResult; // 실제 판정 로직
}

// 규칙 판정 결과에서 ID·제목·심각도는 규칙 정의에서 채우므로 나머지만 받는다
type CheckResult = Omit<DiagnosticFinding, 'ruleId' | 'title' | 'severity'>;

// 입력 상한: 200KB(204,800자)를 넘으면 잘라내고 별도 규칙으로 위반을 남긴다
const MAX_INPUT_CHARS = 200 * 1024;

// JSON 재귀 탐색 깊이 상한: 악의적으로 깊은 중첩 입력에서도 스택 오버플로를 막는다
const MAX_JSON_DEPTH = 100;

// 근거 문자열이 화면을 깨뜨리지 않도록 한 줄 최대 길이를 제한
const MAX_EVIDENCE_LENGTH = 160;

// 주석 처리된 지시문은 실제 적용 설정이 아니므로 활성 줄만 모은다
function activeLines(ctx: AnalysisContext): string[] {
  return ctx.lines.filter((line) => !/^\s*#/.test(line)); // '#'로 시작하는 줄은 설정 반영 대상에서 제외
}

// 지시문 이름 뒤의 첫 토큰을 값으로 읽어 근거 줄과 함께 반환한다
function readDirective(ctx: AnalysisContext, name: string): { value: string; line: string } | null {
  const pattern = new RegExp(`^\\s*${name}\\s+([^\\s#]+)`, 'i'); // 지시문명·값만 추출하고 주문 뒤 주석은 무시
  for (const line of activeLines(ctx)) {
    // 활성 줄만 순회해 주석 속 유사 문자열을 오탐하지 않는다
    const match = pattern.exec(line); // 줄开头(첫 단어)에서 지시문을 찾는다
    if (match) return { value: match[1], line: line.trim() }; // 값과 원문 줄을 근거로 반환
  }
  return null; // 해당 지시문이 없으면 null
}

// 정규식에 일치한 첫 줄을 근거 문자열로 반환(없으면 안내 문구)
function firstMatchLine(ctx: AnalysisContext, pattern: RegExp): string {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`; // 여러 줄에서 첫 일치를 찾기 위해 g 부여
  const match = new RegExp(pattern.source, flags).exec(ctx.text); // 원문에서 패턴 검색
  const evidence = match ? match[0].trim() : ''; // 앞뒤 공백 제거
  return evidence ? evidence.slice(0, MAX_EVIDENCE_LENGTH) : '지정 패턴 미탐지'; // 과도하게 긴 근거는 잘라 표시
}

// JSON 파싱은 항상 try/catch로 감싸고 실패해도 예외를 밖으로 던지지 않는다
function parseJsonSafe(text: string): { looksLike: boolean; ok: boolean; value: unknown } {
  const trimmed = text.trim(); // 앞뒤 공백은 JSON 판정에 방해되므로 제거
  const looksLike = /^[\[{]/.test(trimmed); // 객체/배열로 시작할 때만 JSON으로 간주
  if (!looksLike) return { looksLike: false, ok: false, value: undefined }; // 일반 설정 텍스트는 파싱 생략
  try {
    return { looksLike: true, ok: true, value: JSON.parse(trimmed) as unknown }; // 성공 시 값 보관
  } catch {
    return { looksLike: true, ok: false, value: undefined }; // 잘못된 JSON도 결과에 담아 판정 지속
  }
}

// JSON 트리를 순회하며 특정 키의 문자열 값을 모은다(배열·중첩 객체 포함)
function collectKeyStrings(value: unknown, currentKey: string, targets: Set<string>, found: string[], depth: number): void {
  if (depth > MAX_JSON_DEPTH) return; // 비정상 깊이의 입력은 여기서 탐색 중단
  if (Array.isArray(value)) {
    // 배열은 같은 키를 유지한 채 원소를 재귀 탐색
    for (const item of value) collectKeyStrings(item, currentKey, targets, found, depth + 1);
    return;
  }
  if (value !== null && typeof value === 'object') {
    // 객체는 키를 갱신하며 재귀 탐색
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectKeyStrings(child, key, targets, found, depth + 1);
    }
    return;
  }
  if (typeof value === 'string' && targets.has(currentKey.toLowerCase())) found.push(value); // 대상 키의 문자열만 수집
}

// 정책에서 Action/Resource 와일드카드(*) 값을 찾는다
function findWildcardValue(ctx: AnalysisContext, key: 'Action' | 'Resource'): string | null {
  const found: string[] = []; // 파싱된 JSON에서 수집한 값 보관
  if (ctx.jsonValid) collectKeyStrings(ctx.parsed, '', new Set([key.toLowerCase()]), found, 0); // 유효 JSON이면 트리 순회
  const fromJson = found.find((value) => value.trim() === '*' || value.trim() === '*:*'); // 완전 와일드카드만 위반
  if (fromJson) return fromJson; // JSON 근거를 우선 사용
  const fallback = new RegExp(`"${key}"\\s*:\\s*(\\[[^\\]]*\\]|"[^"]*")`, 'i').exec(ctx.text); // 파싱 실패 시 텍스트 폴백
  if (fallback && (fallback[1].includes('"*"') || fallback[1].includes('"*:*"'))) {
    // 배열 리터럴 안의 "*"도 와일드카드로 간주
    return fallback[1].trim().slice(0, MAX_EVIDENCE_LENGTH);
  }
  return null; // 와일드카드가 없으면 양호
}

// 규칙 목록: 도메인 기본 적용 + 내용 시그니처 감지를 함께 사용한다
const RULES: DiagnosticRule[] = [
  // 입력 크기 규칙은 도메인과 무관하게 200KB 초과일 때만 실행된다
  {
    id: 'CFG-001',
    title: '설정 파일 입력 크기 초과',
    severity: '중',
    domains: [], // 내용 감지 전용 규칙
    signature: (ctx) => ctx.oversized, // 상한 초과 여부가 유일한 실행 조건
    check: (ctx) => ({
      passed: false, // 초과 상태는 무조건 위반으로 기록
      evidence: `원본 ${ctx.originalLength}자 > 허용 ${MAX_INPUT_CHARS}자`, // 잘린 뒤에도 위반 근거를 남긴다
      remediation: '설정 파일을 200KB 이하로 분리하거나 불필요한 주석·로그를 제거 후 다시 업로드',
    }),
  },
  // 잘못된 JSON은 파싱 예외를 삼키고 전용 규칙으로 알린다
  {
    id: 'CFG-002',
    title: 'JSON 설정 문법 오류',
    severity: '중',
    domains: [], // JSON으로 보일 때만 실행
    signature: (ctx) => ctx.jsonLooksLike && !ctx.jsonValid, // JSON 형태인데 파싱 실패한 경우
    check: (ctx) => ({
      passed: false, // 파싱 실패는 취약 판정(설정이 적용되지 않을 수 있음)
      evidence: firstMatchLine(ctx, /^[\[{][^\n]{0,120}/), // 첫 줄을 잘라 근거로 제시
      remediation: 'JSON 문법(따옴표·쉼표·괄호)을 수정하고 JSON 유효성 검사기를 통과시킬 것',
    }),
  },
  // SSH: root 계정 직접 로그인 허용 여부
  {
    id: 'SSH-001',
    title: 'SSH root 로그인 허용',
    severity: '상',
    domains: ['서버/OS'], // 서버 도메인에서는 기본 검사
    signature: (ctx) => /^\s*PermitRootLogin\b/im.test(ctx.text), // 다른 도메인에서도 지시문이 보이면 감지
    check: (ctx) => {
      const directive = readDirective(ctx, 'PermitRootLogin'); // 주석 아닌 활성 지시문 읽기
      const vulnerable = directive?.value.toLowerCase() === 'yes'; // yes일 때만 위반
      return {
        passed: !vulnerable, // no·prohibit-password·미설정은 양호
        evidence: directive ? directive.line : 'PermitRootLogin 지시문 미발견', // 실제 줄을 근거로 사용
        remediation: 'PermitRootLogin no로 변경하고 일반 계정 + SSH 키 + sudo를 사용',
      };
    },
  },
  // SSH: 암호 기반 인증 허용 여부(키 인증 강제 권고)
  {
    id: 'SSH-002',
    title: 'SSH 암호 인증 허용',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*PasswordAuthentication\b/im.test(ctx.text),
    check: (ctx) => {
      const directive = readDirective(ctx, 'PasswordAuthentication'); // 활성 지시문 값 확인
      const vulnerable = directive?.value.toLowerCase() === 'yes'; // yes면 무차별 대입 위험
      return {
        passed: !vulnerable,
        evidence: directive ? directive.line : 'PasswordAuthentication 지시문 미발견',
        remediation: 'PasswordAuthentication no 설정 후 공개키 인증과 MFA를 적용',
      };
    },
  },
  // SSH: 구형 SSH 프로토콜 1 사용 여부
  {
    id: 'SSH-003',
    title: '취약한 SSH 프로토콜 버전',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*Protocol\b/im.test(ctx.text),
    check: (ctx) => {
      const directive = readDirective(ctx, 'Protocol'); // Protocol 지시문 값 확인
      const versions = directive ? directive.value.split(',') : []; // '2,1' 같은 목록도 검사
      const vulnerable = versions.some((version) => version.trim() === '1'); // 프로토콜 1이 하나라도 있으면 위반
      return {
        passed: !vulnerable,
        evidence: directive ? directive.line : 'Protocol 지시문 미발견(최신 기본값은 프로토콜 2)',
        remediation: 'Protocol 2만 허용하고 최신 OpenSSH 버전으로 업데이트',
      };
    },
  },
  // SSH: 빈 암호 계정 허용 여부
  {
    id: 'SSH-004',
    title: 'SSH 빈 암호 로그인 허용',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*PermitEmptyPasswords\b/im.test(ctx.text),
    check: (ctx) => {
      const directive = readDirective(ctx, 'PermitEmptyPasswords'); // 활성 지시문 읽기
      const vulnerable = directive?.value.toLowerCase() === 'yes'; // 빈 암호 허용이면 위반
      return {
        passed: !vulnerable,
        evidence: directive ? directive.line : 'PermitEmptyPasswords 지시문 미발견',
        remediation: 'PermitEmptyPasswords no를 명시하고 계정 암호 정책을 강화',
      };
    },
  },
  // 웹 서버: ServerTokens Full / ServerSignature On 정보 노출
  {
    id: 'WEB-001',
    title: '웹 서버 버전 정보 노출',
    severity: '중',
    domains: ['네트워크/방화벽', '웹/DB'],
    signature: (ctx) => /ServerTokens|ServerSignature/i.test(ctx.text),
    check: (ctx) => {
      const tokens = readDirective(ctx, 'ServerTokens'); // ServerTokens 지시문 확인
      const signature = readDirective(ctx, 'ServerSignature'); // ServerSignature 지시문 확인
      const vulnerable = tokens?.value.toLowerCase() === 'full' || signature?.value.toLowerCase() === 'on';
      return {
        passed: !vulnerable,
        evidence: firstMatchLine(ctx, /^\s*(ServerTokens\s+\S+|ServerSignature\s+\S+)/im), // 취약 줄을 근거로 표시
        remediation: 'ServerTokens Prod, ServerSignature Off 설정으로 버전 정보 은닉',
      };
    },
  },
  // 웹 서버: TLSv1/TLSv1.1 등 구형 프로토콜 허용 여부
  {
    id: 'WEB-002',
    title: '구형 TLS 프로토콜 허용',
    severity: '상',
    domains: ['네트워크/방화벽', '웹/DB'],
    signature: (ctx) => /ssl_protocols|SSLProtocol|protocols/i.test(ctx.text),
    check: (ctx) => {
      const lines = activeLines(ctx).filter((line) => /^\s*(ssl_protocols|SSLProtocol|protocols)\s+/i.test(line)); // 프로토콜 설정 줄만 추출
      const vulnerable = lines.some((line) => /(?:^|[\s,])(TLSv1|TLSv1\.1)(?=$|[\s,;])/i.test(line)); // TLSv1.2/1.3은 오탐하지 않음
      return {
        passed: !vulnerable && lines.length > 0, // 설정 줄이 없으면 판정 근거 부족으로 미통과 처리
        evidence: vulnerable ? firstMatchLine(ctx, /^\s*(?:ssl_protocols|SSLProtocol|protocols)[^\n]*/im) : 'TLSv1/TLSv1.1 미탐지',
        remediation: 'TLSv1.2 이상만 허용(ssl_protocols TLSv1.2 TLSv1.3)하고 구형 암호 스위트 제거',
      };
    },
  },
  // 웹 서버: 핵심 보안 헤더 누락 여부
  {
    id: 'WEB-003',
    title: '보안 응답 헤더 누락',
    severity: '중',
    domains: ['네트워크/방화벽', '웹/DB'],
    signature: (ctx) => /server\s*\{|http\s*\{|<VirtualHost|listen\s+\d+/i.test(ctx.text), // 실제 서버 블록이 있을 때만 판정
    check: (ctx) => {
      const required: Array<[string, RegExp]> = [
        ['X-Frame-Options', /X-Frame-Options/i], // 클릭재킹 방지
        ['X-Content-Type-Options', /X-Content-Type-Options/i], // MIME 스니핑 방지
        ['Strict-Transport-Security', /Strict-Transport-Security/i], // HTTPS 강제
      ];
      const missing = required.filter(([, pattern]) => !pattern.test(ctx.text)).map(([name]) => name); // 누락된 헤더 수집
      return {
        passed: missing.length === 0,
        evidence: missing.length ? `누락 헤더: ${missing.join(', ')}` : '필수 보안 헤더 3종 설정 확인',
        remediation: 'add_header(또는 Header set)로 X-Frame-Options, X-Content-Type-Options, HSTS를 추가',
      };
    },
  },
  // AWS IAM: Action 전체 권한(*) 부여 여부
  {
    id: 'IAM-001',
    title: 'IAM 정책 Action 와일드카드',
    severity: '상',
    domains: ['클라우드/SaaS'],
    signature: (ctx) => /"Statement"|"Effect"\s*:|iam:|aws_iam/i.test(ctx.text),
    check: (ctx) => {
      const wildcard = findWildcardValue(ctx, 'Action'); // JSON 파싱 우선, 실패 시 텍스트 검색
      return {
        passed: !wildcard,
        evidence: wildcard ? `"Action": ${wildcard}` : 'Action 와일드카드 미탐지',
        remediation: '필요한 최소 권한 동작(예: s3:GetObject)만 명시하고 정기적으로 권한 검토',
      };
    },
  },
  // AWS IAM: Resource 전체 리소스(*) 부여 여부
  {
    id: 'IAM-002',
    title: 'IAM 정책 Resource 와일드카드',
    severity: '상',
    domains: ['클라우드/SaaS'],
    signature: (ctx) => /"Statement"|"Effect"\s*:|iam:|aws_iam/i.test(ctx.text),
    check: (ctx) => {
      const wildcard = findWildcardValue(ctx, 'Resource');
      return {
        passed: !wildcard,
        evidence: wildcard ? `"Resource": ${wildcard}` : 'Resource 와일드카드 미탐지',
        remediation: '정확한 ARN 또는 리소스 패턴으로 제한하고 계정·리전 범위를 명시',
      };
    },
  },
  // AWS IAM: MFA 강제 조건 누락 여부
  {
    id: 'IAM-003',
    title: 'IAM 계정 MFA 미설정',
    severity: '상',
    domains: ['클라우드/SaaS'],
    signature: (ctx) => /"Statement"|"UserName"|"Effect"\s*:|iam:|aws_iam|create-user/i.test(ctx.text),
    check: (ctx) => {
      const hasIamSignal = /"Statement"|"UserName"|"Effect"\s*:|iam:|aws_iam|create-user/i.test(ctx.text); // IAM 정책/사용자 신호 확인
      const hasMfa = /mfa|MultiFactorAuthPresent|mfadevice/i.test(ctx.text); // MFA 관련 설정이 존재하는지 확인
      return {
        passed: !hasIamSignal || hasMfa, // IAM 신호가 없으면 이 규칙은 양호로 처리
        evidence: hasMfa ? 'MFA 관련 설정 확인' : 'IAM 정책/사용자 정의에 MFA 강제 조건 없음',
        remediation: 'Deny 조건에 aws:MultiFactorAuthPresent=false를 추가하고 모든 사용자에게 MFA 등록을 강제',
      };
    },
  },
  // AWS IAM: 장기 AccessKey 사용·하드코딩 여부
  {
    id: 'IAM-004',
    title: 'IAM 장기 AccessKey 사용',
    severity: '상',
    domains: ['클라우드/SaaS'],
    signature: (ctx) => /AccessKey|AKIA[0-9A-Z]{16}|aws_access_key_id|CreateAccessKey/i.test(ctx.text),
    check: (ctx) => {
      const match = firstMatchLine(ctx, /AccessKey|AKIA[0-9A-Z]{16}|aws_access_key_id|CreateAccessKey/i); // 키 생성·노출 근거
      const vulnerable = match !== '지정 패턴 미탐지'; // 패턴이 발견되면 위반
      return {
        passed: !vulnerable,
        evidence: vulnerable ? match : '장기 AccessKey 사용 흔적 없음',
        remediation: '정적 키 대신 IAM Roles/OIDC를 사용하고 기존 키는 즉시 회전·폐기',
      };
    },
  },
  // Docker/compose: privileged 컨테이너 실행 여부
  {
    id: 'DKR-001',
    title: 'Docker privileged 모드 실행',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /privileged\s*[:=]\s*true|--privileged/i.test(ctx.text),
    check: (ctx) => ({
      passed: false, // 이 규칙은 위반 신호가 있을 때만 실행된다
      evidence: firstMatchLine(ctx, /privileged\s*[:=]\s*true|--privileged/i),
      remediation: 'privileged를 제거하고 필요한 linux capabilities만 최소한으로 부여',
    }),
  },
  // Docker/compose: 호스트 네트워크 공유 여부
  {
    id: 'DKR-002',
    title: 'Docker 호스트 네트워크 사용',
    severity: '중',
    domains: ['서버/OS'],
    signature: (ctx) => /network_mode\s*:\s*['"]?host|--network[=\s]+host/i.test(ctx.text),
    check: (ctx) => ({
      passed: false,
      evidence: firstMatchLine(ctx, /network_mode\s*:\s*['"]?host|--network[=\s]+host/i),
      remediation: '사용자 정의 bridge 네트워크와 명시적 포트 매핑으로 격리',
    }),
  },
  // Docker/compose: docker.sock 마운트 여부(호스트 root 권한과 동등)
  {
    id: 'DKR-003',
    title: 'Docker 소켓 볼륨 마운트',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /\/var\/run\/docker\.sock/i.test(ctx.text),
    check: (ctx) => ({
      passed: false,
      evidence: firstMatchLine(ctx, /[^\n]*\/var\/run\/docker\.sock[^\n]*/i),
      remediation: 'docker.sock 마운트를 제거하고 필요한 경우 원격 API를 TLS+RBAC으로 제한',
    }),
  },
  // Kubernetes: privileged 컨테이너 여부
  {
    id: 'K8S-001',
    title: 'Kubernetes privileged 컨테이너',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*(apiVersion|kind)\s*:/im.test(ctx.text) && /privileged\s*:\s*true/i.test(ctx.text),
    check: (ctx) => ({
      passed: false,
      evidence: firstMatchLine(ctx, /privileged\s*:\s*true/i),
      remediation: 'securityContext.privileged를 false로 두고 allowPrivilegeEscalation: false 설정',
    }),
  },
  // Kubernetes: root 사용자 실행 여부
  {
    id: 'K8S-002',
    title: 'Kubernetes root 권한 실행',
    severity: '상',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*(apiVersion|kind)\s*:/im.test(ctx.text) && /runAsRoot\s*:\s*true|runAsUser\s*:\s*0\b|runAsNonRoot\s*:\s*false/i.test(ctx.text),
    check: (ctx) => ({
      passed: false,
      evidence: firstMatchLine(ctx, /runAsRoot\s*:\s*true|runAsUser\s*:\s*0\b|runAsNonRoot\s*:\s*false/i),
      remediation: 'runAsNonRoot: true와 1000 이상의 runAsUser를 지정하고 readOnlyRootFilesystem 적용',
    }),
  },
  // Kubernetes: hostNetwork 사용 여부
  {
    id: 'K8S-003',
    title: 'Kubernetes hostNetwork 사용',
    severity: '중',
    domains: ['서버/OS'],
    signature: (ctx) => /^\s*(apiVersion|kind)\s*:/im.test(ctx.text) && /hostNetwork\s*:\s*true/i.test(ctx.text),
    check: (ctx) => ({
      passed: false,
      evidence: firstMatchLine(ctx, /hostNetwork\s*:\s*true/i),
      remediation: 'hostNetwork를 제거하고 Service/Ingress로 노출하며 NetworkPolicy로 통신 제한',
    }),
  },
  // SQL 스키마: 암호화 없는 개인정보 컬럼 탐지
  {
    id: 'DB-001',
    title: '개인정보 컬럼 암호화 누락',
    severity: '상',
    domains: ['웹/DB'],
    signature: (ctx) => /CREATE\s+TABLE|ALTER\s+TABLE|\b(VARCHAR|NVARCHAR|TEXT)\b/i.test(ctx.text),
    check: (ctx) => {
      const sensitive = /(ssn|주민등록번호|card_no|card_number|credit_card|전화번호|birth_date|email|phone|mobile|password|passwd)\b/i.exec(ctx.text); // 개인정보 성격 컬럼명
      const encrypted = /encrypt|암호화|\bAES\b|\bTDE\b|bcrypt|scrypt|hash|마스킹|masking/i.test(ctx.text); // 암호화·해시·마스킹 조치 신호
      return {
        passed: !sensitive || encrypted, // 민감 컬럼이 없거나 암호화 조치가 있으면 양호
        evidence: sensitive && !encrypted ? `암호화 조치 없는 민감 컬럼: ${sensitive[0]}` : '암호화 조치 확인 또는 민감 컬럼 미탐지',
        remediation: '주민번호·카드번호 등은 AES-256/TDE 암호화, 비밀번호는 bcrypt/argon2 해시, 조회 시 마스킹 적용',
      };
    },
  },
  // 네트워크: CORS 와일드카드 허용 여부
  {
    id: 'NET-001',
    title: 'CORS 와일드카드 허용',
    severity: '상',
    domains: ['웹/DB', '네트워크/방화벽'],
    signature: (ctx) => /access-control-allow-origin|Access-Control-Allow-Origin|\*origin|cors/i.test(ctx.text),
    check: (ctx) => {
      const wildcard = /access-control-allow-origin\s*:\s*\*|allowed-origins\s*=.*\*|origin\s*=\s*['"]\*['"]/i;
      const allowedOrigins = /allowed-origins|allowedOrigins/i;
      const hasList = allowedOrigins.test(ctx.text);
      const vulnerable = wildcard.test(ctx.text);
      return {
        passed: !vulnerable,
        evidence: vulnerable ? firstMatchLine(ctx, /access-control-allow-origin[^\n]*/i) : 'CORS 와일드카드 미탐지',
        remediation: 'allowed-origins에 특정 도메인만 지정하고 와일드카드(*) 허용을 제거',
      };
    },
  },
  // 네트워크: Rate limit 미설정 여부
  {
    id: 'NET-002',
    title: 'Rate Limit 미설정',
    severity: '중',
    domains: ['웹/DB', '네트워크/방화벽'],
    signature: (ctx) => /rate.?limit|throttle|rateLimit|quota/i.test(ctx.text),
    check: (ctx) => {
      const missing = !/rate.?limit|throttle|rateLimit|quota/i.test(ctx.text);
      return {
        passed: !missing,
        evidence: missing ? 'Rate limit 관련 설정 미탐지' : 'Rate limit 설정 확인',
        remediation: 'API 요청 Rate limit(예: 100 req/min)과 IP 기반 throttle를 설정',
      };
    },
  },
  // 네트워크: 방화벽 무방비 포트
  {
    id: 'NET-003',
    title: 'Firewall 무방비 포트',
    severity: '상',
    domains: ['네트워크/방화벽'],
    signature: (ctx) => /allow port|firewall|iptables|security.?group|port.*open/i.test(ctx.text),
    check: (ctx) => {
      const openPorts = ctx.text.match(/(allow|permit|open)[^\n]*:\s*(\d{1,5})/gi);
      const riskyPorts = ['22', '3389', '3306', '5432', '6379', '27017'];
      const vulnerablePorts = openPorts
        ? [...openPorts].map((line) => line).filter((line) => riskyPorts.some((p) => line.includes(p)))
        : [];
      const vulnerable = vulnerablePorts.length > 0;
      return {
        passed: !vulnerable,
        evidence: vulnerable ? vulnerablePorts.join(' | ').slice(0, MAX_EVIDENCE_LENGTH) : '위험 포트(22/DB 등) 허용 없음',
        remediation: '불필요한 포트 노출 차단, 필요한 경우 VPN/SSH 터널링 사용',
      };
    },
  },
];

// 업로드된 설정을 분석해 규칙별 판정 배열을 반환(어떤 입력에서도 예외를 던지지 않는다)
export function analyzeConfig(domain: DiagnosticDomain, content: string): DiagnosticFinding[] {
  try {
    const raw = typeof content === 'string' ? content : ''; // 런타임에서 문자열이 아니어도 safely 처리
    const oversized = raw.length > MAX_INPUT_CHARS; // 200KB 초과 여부 먼저 기록
    const text = oversized ? raw.slice(0, MAX_INPUT_CHARS) : raw; // 분석은 상한 이내 텍스트만 사용
    const parsedJson = parseJsonSafe(text); // JSON은 안전한 파서로 한 번만 파싱
    const ctx: AnalysisContext = {
      text, // 잘린 텍스트
      lines: text.split(/\r?\n/), // 줄 단위 판정용
      domain, // 사용자 선택 도메인
      originalLength: raw.length, // 원본 길이(증거용)
      oversized, // 입력 초과 플래그
      jsonLooksLike: parsedJson.looksLike, // JSON 형태 여부
      jsonValid: parsedJson.ok, // 파싱 성공 여부
      parsed: parsedJson.value, // 파싱 결과
    };

    const findings: DiagnosticFinding[] = []; // 결과 누적 배열
    for (const rule of RULES) {
      // 선택 도메인에 포함되거나, 내용 자체가 해당 포맷임을 감지하면 규칙을 실행
      const relevant = rule.domains.includes(ctx.domain) || rule.signature(ctx);
      if (!relevant) continue; // 관련 없는 규칙은 결과에 넣지 않아 오탐을 줄인다

      try {
        const result = rule.check(ctx); // 개별 규칙 판정(내부 정규식/JSON 접근 포함)
        findings.push({ ruleId: rule.id, title: rule.title, severity: rule.severity, ...result }); // 규칙メ타 + 판정 병합
      } catch {
        // 한 규칙이 실패해도 나머지 진단은 계속되도록 예외를 흡수
        findings.push({
          ruleId: rule.id,
          title: rule.title,
          severity: rule.severity,
          evidence: '규칙 분석 중 예외가 발생해 수동 확인이 필요합니다.', // 예외 상황도 감사 추적 가능하게 기록
          remediation: '설정 파일 형식을 확인하고 관리자에게 원본 제출을 요청',
          passed: false, // 분석 불가는 양호로 판정하지 않는다
        });
      }
    }
    return findings; // 도메인·내용 관련 규칙 결과 반환
  } catch {
    // 최상위 방어: 예상치 못한 입력에서도 빈 배열을 반환해 호출자를 보호
    return [];
  }
}
