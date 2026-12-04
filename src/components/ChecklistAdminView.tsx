import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Code2,
  Layers,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  UserMinus,
  X,
} from 'lucide-react';
import type {
  AssetCategory,
  CiaGrade,
  Member,
  OffboardingTemplateItem,
  ScanRule,
  ScanScriptLanguage,
  SelfCheckQuestion,
  SoAControl,
  TaskType,
  VulnDomain,
  WorkspaceSnapshot,
} from '../shared/types';
import { StatusBadge } from './StatusBadge';

export type AdminCatalogTab = 'RULES' | 'SELFCHECK' | 'OFFBOARDING' | 'SOA';

interface ChecklistAdminViewProps {
  workspace: WorkspaceSnapshot;
  currentMember: Member;
  initialTab?: AdminCatalogTab;
  onCreateScanRule: (payload: {
    codePrefix: string;
    domain: VulnDomain;
    categories: AssetCategory[];
    title: string;
    guide: string;
    severity: CiaGrade;
    scriptLanguage: ScanScriptLanguage;
    scriptBody: string;
    enabled?: boolean;
  }) => Promise<void>;
  onUpdateScanRule: (
    id: string,
    payload: Partial<{
      codePrefix: string;
      domain: VulnDomain;
      categories: AssetCategory[];
      title: string;
      guide: string;
      severity: CiaGrade;
      scriptLanguage: ScanScriptLanguage;
      scriptBody: string;
      enabled: boolean;
    }>
  ) => Promise<void>;
  onDeleteScanRule: (id: string) => Promise<void>;
  onCreateSelfCheck: (payload: {
    domain: string;
    question: string;
    mappedControlCodes: string[];
  }) => Promise<void>;
  onUpdateSelfCheck: (
    id: string,
    payload: Partial<{
      domain: string;
      question: string;
      mappedControlCodes: string[];
    }>
  ) => Promise<void>;
  onDeleteSelfCheck: (id: string) => Promise<void>;
  onCreateTemplate: (payload: {
    type: TaskType;
    title: string;
    description?: string;
    enabled?: boolean;
  }) => Promise<void>;
  onUpdateTemplate: (
    id: string,
    payload: Partial<{
      type: TaskType;
      title: string;
      description: string;
      enabled: boolean;
    }>
  ) => Promise<void>;
  onDeleteTemplate: (id: string) => Promise<void>;
  onCreateSoa: (payload: {
    code: string;
    domain: string;
    title: string;
    applicable: '적용' | '미적용';
    statement: string;
    evidence?: string;
  }) => Promise<void>;
  onUpdateSoa: (
    code: string,
    payload: {
      domain?: string;
      title?: string;
      applicable?: '적용' | '미적용';
      statement?: string;
      evidence?: string;
    }
  ) => Promise<void>;
  onDeleteSoa: (code: string) => Promise<void>;
}

const ASSET_CATEGORIES: AssetCategory[] = [
  '하드웨어',
  '클라우드/SaaS',
  '소프트웨어',
  '네트워크/보안',
  '문서/데이터',
];

const VULN_DOMAINS: VulnDomain[] = [
  '서버/OS',
  '네트워크/방화벽',
  '클라우드/SaaS',
  '웹/DB',
];

const SCRIPT_LANGUAGES: ScanScriptLanguage[] = ['Bash', 'PowerShell', 'Python', 'CLI / API'];

const TASK_TYPE_LABELS: Record<TaskType, string> = {
  ACCOUNT_REVOKE: '계정·권한 회수',
  ASSET_RETURN: '정보자산 반납',
  HANDOVER: '업무 인수인계',
  NDA_SIGN: '보안서약 체결',
};

const SOA_DOMAINS = [
  '1. 관리체계 수립 및 운영',
  '2. 보호대책 요구사항',
  '3. 개인정보 처리단계별 요구사항',
];

export function ChecklistAdminView({
  workspace,
  currentMember,
  initialTab = 'RULES',
  onCreateScanRule,
  onUpdateScanRule,
  onDeleteScanRule,
  onCreateSelfCheck,
  onUpdateSelfCheck,
  onDeleteSelfCheck,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onCreateSoa,
  onUpdateSoa,
  onDeleteSoa,
}: ChecklistAdminViewProps) {
  const isAdmin =
    currentMember.rbacRole === 'OWNER' || currentMember.rbacRole === 'SECURITY_ADMIN';

  const [tab, setTab] = useState<AdminCatalogTab>(initialTab);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTab(initialTab);
    setConfirmDeleteKey(null);
  }, [initialTab]);

  // --- Scan Rules state ---
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleDomainFilter, setRuleDomainFilter] = useState<string>('ALL');
  const [expandedRuleIds, setExpandedRuleIds] = useState<Record<string, boolean>>({});
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleCodePrefix, setRuleCodePrefix] = useState('SRV');
  const [ruleDomain, setRuleDomain] = useState<VulnDomain>('서버/OS');
  const [ruleCategories, setRuleCategories] = useState<AssetCategory[]>(['하드웨어']);
  const [ruleSeverity, setRuleSeverity] = useState<CiaGrade>('상');
  const [ruleLanguage, setRuleLanguage] = useState<ScanScriptLanguage>('Bash');
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleGuide, setRuleGuide] = useState('');
  const [ruleScriptBody, setRuleScriptBody] = useState('');
  const [ruleEnabled, setRuleEnabled] = useState(true);

  // --- Self-Check Questions state ---
  const [scFormOpen, setScFormOpen] = useState(false);
  const [editingScId, setEditingScId] = useState<string | null>(null);
  const [scDomain, setScDomain] = useState('관리체계 기반');
  const [scQuestion, setScQuestion] = useState('');
  const [scMappedCodes, setScMappedCodes] = useState<string[]>([]);

  // --- Offboarding Templates state ---
  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplType, setTplType] = useState<TaskType>('ACCOUNT_REVOKE');
  const [tplTitle, setTplTitle] = useState('');
  const [tplDescription, setTplDescription] = useState('');
  const [tplEnabled, setTplEnabled] = useState(true);

  // --- SoA Controls state ---
  const [soaFormOpen, setSoaFormOpen] = useState(false);
  const [editingSoaCode, setEditingSoaCode] = useState<string | null>(null);
  const [soaCode, setSoaCode] = useState('');
  const [soaDomain, setSoaDomain] = useState(SOA_DOMAINS[0]);
  const [soaTitle, setSoaTitle] = useState('');
  const [soaApplicable, setSoaApplicable] = useState<'적용' | '미적용'>('적용');
  const [soaStatement, setSoaStatement] = useState('');
  const [soaEvidence, setSoaEvidence] = useState('');

  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return workspace.scanRules.filter((r) => {
      const matchDom = ruleDomainFilter === 'ALL' || r.domain === ruleDomainFilter;
      const matchQ =
        !q ||
        r.id.toLowerCase().includes(q) ||
        r.codePrefix.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.scriptBody.toLowerCase().includes(q);
      return matchDom && matchQ;
    });
  }, [workspace.scanRules, ruleSearch, ruleDomainFilter]);

  const selfCheckDomains = useMemo(
    () => Array.from(new Set(workspace.selfCheckQuestions.map((q) => q.domain))),
    [workspace.selfCheckQuestions]
  );

  // --- Scan Rule handlers ---
  const openCreateRuleForm = () => {
    setEditingRuleId(null);
    setRuleCodePrefix('SRV');
    setRuleDomain('서버/OS');
    setRuleCategories(['하드웨어']);
    setRuleSeverity('상');
    setRuleLanguage('Bash');
    setRuleTitle('');
    setRuleGuide('');
    setRuleScriptBody('#!/usr/bin/env bash\nset -euo pipefail\n# 점검 명령을 입력하세요\n');
    setRuleEnabled(true);
    setRuleFormOpen(true);
  };

  const openEditRuleForm = (rule: ScanRule) => {
    setEditingRuleId(rule.id);
    setRuleCodePrefix(rule.codePrefix);
    setRuleDomain(rule.domain);
    setRuleCategories([...rule.categories]);
    setRuleSeverity(rule.severity);
    setRuleLanguage(rule.scriptLanguage);
    setRuleTitle(rule.title);
    setRuleGuide(rule.guide);
    setRuleScriptBody(rule.scriptBody);
    setRuleEnabled(rule.enabled);
    setRuleFormOpen(true);
  };

  const toggleRuleCategory = (cat: AssetCategory) => {
    setRuleCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || ruleCategories.length === 0) return;
    setSaving(true);
    try {
      const payload = {
        codePrefix: ruleCodePrefix.trim().toUpperCase(),
        domain: ruleDomain,
        categories: ruleCategories,
        title: ruleTitle.trim(),
        guide: ruleGuide.trim(),
        severity: ruleSeverity,
        scriptLanguage: ruleLanguage,
        scriptBody: ruleScriptBody.trim(),
        enabled: ruleEnabled,
      };
      if (editingRuleId) {
        await onUpdateScanRule(editingRuleId, payload);
      } else {
        await onCreateScanRule(payload);
      }
      setRuleFormOpen(false);
      setEditingRuleId(null);
    } finally {
      setSaving(false);
    }
  };

  // --- Self-Check handlers ---
  const openCreateScForm = () => {
    setEditingScId(null);
    setScDomain(selfCheckDomains[0] ?? '관리체계 기반');
    setScQuestion('');
    setScMappedCodes([]);
    setScFormOpen(true);
  };

  const openEditScForm = (q: SelfCheckQuestion) => {
    setEditingScId(q.id);
    setScDomain(q.domain);
    setScQuestion(q.question);
    setScMappedCodes([...q.mappedControlCodes]);
    setScFormOpen(true);
  };

  const toggleScControlCode = (code: string) => {
    setScMappedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleSaveSelfCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !scDomain.trim() || !scQuestion.trim()) return;
    setSaving(true);
    try {
      const payload = {
        domain: scDomain.trim(),
        question: scQuestion.trim(),
        mappedControlCodes: scMappedCodes,
      };
      if (editingScId) {
        await onUpdateSelfCheck(editingScId, payload);
      } else {
        await onCreateSelfCheck(payload);
      }
      setScFormOpen(false);
      setEditingScId(null);
    } finally {
      setSaving(false);
    }
  };

  // --- Offboarding Template handlers ---
  const openCreateTplForm = () => {
    setEditingTplId(null);
    setTplType('ACCOUNT_REVOKE');
    setTplTitle('');
    setTplDescription('');
    setTplEnabled(true);
    setTplFormOpen(true);
  };

  const openEditTplForm = (tpl: OffboardingTemplateItem) => {
    setEditingTplId(tpl.id);
    setTplType(tpl.type);
    setTplTitle(tpl.title);
    setTplDescription(tpl.description);
    setTplEnabled(tpl.enabled);
    setTplFormOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !tplTitle.trim()) return;
    setSaving(true);
    try {
      const payload = {
        type: tplType,
        title: tplTitle.trim(),
        description: tplDescription.trim(),
        enabled: tplEnabled,
      };
      if (editingTplId) {
        await onUpdateTemplate(editingTplId, payload);
      } else {
        await onCreateTemplate(payload);
      }
      setTplFormOpen(false);
      setEditingTplId(null);
    } finally {
      setSaving(false);
    }
  };

  // --- SoA Control handlers ---
  const openCreateSoaForm = () => {
    setEditingSoaCode(null);
    setSoaCode('');
    setSoaDomain(SOA_DOMAINS[1]);
    setSoaTitle('');
    setSoaApplicable('적용');
    setSoaStatement('');
    setSoaEvidence('');
    setSoaFormOpen(true);
  };

  const openEditSoaForm = (ctrl: SoAControl) => {
    setEditingSoaCode(ctrl.code);
    setSoaCode(ctrl.code);
    setSoaDomain(ctrl.domain);
    setSoaTitle(ctrl.title);
    setSoaApplicable(ctrl.applicable);
    setSoaStatement(ctrl.statement);
    setSoaEvidence(ctrl.evidence);
    setSoaFormOpen(true);
  };

  const handleSaveSoa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !soaTitle.trim() || !soaStatement.trim()) return;
    setSaving(true);
    try {
      if (editingSoaCode) {
        await onUpdateSoa(editingSoaCode, {
          domain: soaDomain.trim(),
          title: soaTitle.trim(),
          applicable: soaApplicable,
          statement: soaStatement.trim(),
          evidence: soaEvidence.trim(),
        });
      } else {
        if (!soaCode.trim()) return;
        await onCreateSoa({
          code: soaCode.trim(),
          domain: soaDomain.trim(),
          title: soaTitle.trim(),
          applicable: soaApplicable,
          statement: soaStatement.trim(),
          evidence: soaEvidence.trim() || '증적 등록 대기',
        });
      }
      setSoaFormOpen(false);
      setEditingSoaCode(null);
    } finally {
      setSaving(false);
    }
  };

  const enabledRulesCount = workspace.scanRules.filter((r) => r.enabled).length;
  const enabledTemplatesCount = workspace.offboardingTemplates.filter((t) => t.enabled).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            점검항목 · 점검 스크립트 · 체크리스트 관리
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            기술 취약점 스캔 스크립트, ISMS-P 자가진단 문항, 퇴직 체크리스트 기본 템플릿, SoA 통제항목 기준을 통합 관리합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums text-xs text-slate-600">
          <span>
            활성 스캔 스크립트 <strong className="text-slate-900">{enabledRulesCount}</strong>/
            {workspace.scanRules.length}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            자가진단 <strong className="text-slate-900">{workspace.selfCheckQuestions.length}</strong>문항
          </span>
          <span aria-hidden="true">·</span>
          <span>
            퇴직 템플릿 <strong className="text-slate-900">{enabledTemplatesCount}</strong>건
          </span>
          <span aria-hidden="true">·</span>
          <span>
            SoA 통제 <strong className="text-slate-900">{workspace.soaControls.length}</strong>개
          </span>
        </div>
      </div>

      {/* RBAC Guard Notice */}
      {!isAdmin && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-2.5 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>읽기 전용 모드 ({currentMember.rbacRole}):</strong> 점검 스크립트 및 표준 체크리스트의 추가·수정·삭제는{' '}
            <strong>OWNER</strong> 또는 <strong>SECURITY_ADMIN</strong> 권한 관리자만 수행할 수 있습니다. (좌측 하단 세션 전환 메뉴에서 관리자 계정으로 전환 가능)
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            {
              key: 'RULES',
              label: `점검 스크립트 · 진단 규칙 (${workspace.scanRules.length})`,
              icon: Terminal,
            },
            {
              key: 'SELFCHECK',
              label: `자가진단 체크리스트 (${workspace.selfCheckQuestions.length})`,
              icon: ClipboardList,
            },
            {
              key: 'OFFBOARDING',
              label: `퇴직 기본 체크리스트 (${workspace.offboardingTemplates.length})`,
              icon: UserMinus,
            },
            {
              key: 'SOA',
              label: `ISMS-P 통제항목 마스터 (${workspace.soaControls.length})`,
              icon: Layers,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setTab(item.key);
                setConfirmDeleteKey(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                tab === item.key
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SCAN RULES & SCRIPTS */}
      {tab === 'RULES' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-1 flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="규칙 ID, 접두사(SRV), 점검명, 스크립트 내용 검색..."
                  className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
                />
              </div>
              <select
                value={ruleDomainFilter}
                onChange={(e) => setRuleDomainFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
              >
                <option value="ALL">전체 진단 영역</option>
                {VULN_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openCreateRuleForm}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                새 점검 규칙·스크립트 추가
              </button>
            )}
          </div>

          {/* Scan Rule Form */}
          {ruleFormOpen && isAdmin && (
            <form
              onSubmit={(e) => void handleSaveRule(e)}
              className="bg-white rounded-xl p-5 border border-indigo-200 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Code2 className="w-4 h-4 text-indigo-600" />
                  <span>
                    {editingRuleId
                      ? `점검 규칙 · 스크립트 수정 (${editingRuleId})`
                      : '신규 점검 규칙 · 스크립트 등록'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRuleFormOpen(false);
                    setEditingRuleId(null);
                  }}
                  aria-label="닫기"
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    코드 접두사 (영문 대문자) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={ruleCodePrefix}
                    onChange={(e) => setRuleCodePrefix(e.target.value.toUpperCase())}
                    placeholder="SRV, NET, CLD, DB"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    진단 영역 *
                  </label>
                  <select
                    value={ruleDomain}
                    onChange={(e) => setRuleDomain(e.target.value as VulnDomain)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    {VULN_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    심각도 *
                  </label>
                  <select
                    value={ruleSeverity}
                    onChange={(e) => setRuleSeverity(e.target.value as CiaGrade)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="상">상 (긴급)</option>
                    <option value="중">중 (보통)</option>
                    <option value="하">하 (경미)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    스크립트 언어 *
                  </label>
                  <select
                    value={ruleLanguage}
                    onChange={(e) => setRuleLanguage(e.target.value as ScanScriptLanguage)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    {SCRIPT_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  자동 스캔 대상 자산 분류 (1개 이상 선택) *
                </label>
                <div className="flex flex-wrap gap-3">
                  {ASSET_CATEGORIES.map((cat) => (
                    <label
                      key={cat}
                      className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={ruleCategories.includes(cat)}
                        onChange={() => toggleRuleCategory(cat)}
                        className="rounded text-indigo-600"
                      />
                      <span>{cat}</span>
                    </label>
                  ))}
                </div>
                {ruleCategories.length === 0 && (
                  <p className="text-[11px] text-rose-600 mt-1">
                    최소 1개 이상의 대상 자산 분류를 선택해야 합니다.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    점검 항목명 *
                  </label>
                  <input
                    type="text"
                    required
                    value={ruleTitle}
                    onChange={(e) => setRuleTitle(e.target.value)}
                    placeholder="예: SSH root 원격 접속 제한 및 패스워드 인증 비활성화"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    KISA 기준 권고 조치 가이드 *
                  </label>
                  <input
                    type="text"
                    required
                    value={ruleGuide}
                    onChange={(e) => setRuleGuide(e.target.value)}
                    placeholder="예: PermitRootLogin no 설정 및 SSH 키 인증 강제"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  점검 실행 스크립트 본문 ({ruleLanguage}) *
                </label>
                <textarea
                  required
                  rows={5}
                  value={ruleScriptBody}
                  onChange={(e) => setRuleScriptBody(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-950 text-emerald-300 font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ruleEnabled}
                    onChange={(e) => setRuleEnabled(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span>저장 즉시 자산 취약점 자동 스캔에 활성화</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRuleFormOpen(false);
                      setEditingRuleId(null);
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    disabled={saving || ruleCategories.length === 0}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {saving ? '저장 중...' : editingRuleId ? '규칙·스크립트 수정' : '규칙·스크립트 등록'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Rules List */}
          <div className="space-y-3">
            {filteredRules.map((rule) => {
              const isExpanded = Boolean(expandedRuleIds[rule.id]);
              const deleteKey = `rule:${rule.id}`;
              const sevTone =
                rule.severity === '상' ? 'danger' : rule.severity === '중' ? 'warning' : 'success';

              return (
                <div
                  key={rule.id}
                  className={`bg-white rounded-xl border p-5 space-y-3 ${
                    rule.enabled ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-85'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                        <span className="font-mono font-bold text-indigo-700">{rule.id}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-slate-700">
                          [{rule.codePrefix}]
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-600 font-medium">{rule.domain}</span>
                        <span aria-hidden="true">·</span>
                        <StatusBadge label={`심각도 ${rule.severity}`} tone={sevTone} showIcon={false} />
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700 font-semibold">
                          {rule.scriptLanguage}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            rule.enabled ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {rule.enabled ? '스캔 활성' : '비활성'}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-slate-900">{rule.title}</h3>
                      <p className="text-xs text-slate-600">{rule.guide}</p>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        대상 분류: <span className="text-slate-700">{rule.categories.join(', ')}</span> · 최종 수정:{' '}
                        <span>{rule.updatedAt.slice(0, 10)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedRuleIds((prev) => ({ ...prev, [rule.id]: !prev[rule.id] }))
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Terminal className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{isExpanded ? '스크립트 접기' : '스크립트 보기'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateScanRule(rule.id, { enabled: !rule.enabled })
                            }
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                              rule.enabled
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {rule.enabled ? '비활성화' : '활성화'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditRuleForm(rule)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            수정
                          </button>
                          {confirmDeleteKey === deleteKey ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  void onDeleteScanRule(rule.id);
                                  setConfirmDeleteKey(null);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap"
                              >
                                삭제 확인
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 whitespace-nowrap"
                              >
                                취소
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(deleteKey)}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                            >
                              <Trash2 className="w-3 h-3" />
                              삭제
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <pre className="p-3.5 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[11px] leading-relaxed overflow-x-auto border border-slate-800">
                      <code>{rule.scriptBody}</code>
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: SELF-CHECK QUESTIONS */}
      {tab === 'SELFCHECK' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              ISMS-P 사전 자가진단 문항과 SoA 통제항목 자동 매핑 기준을 추가·수정·삭제합니다.
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openCreateScForm}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                새 자가진단 항목 추가
              </button>
            )}
          </div>

          {scFormOpen && isAdmin && (
            <form
              onSubmit={(e) => void handleSaveSelfCheck(e)}
              className="bg-white rounded-xl p-5 border border-indigo-200 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-slate-900">
                  {editingScId ? `자가진단 항목 수정 (${editingScId})` : '신규 자가진단 항목 등록'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setScFormOpen(false);
                    setEditingScId(null);
                  }}
                  aria-label="닫기"
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    진단 영역 *
                  </label>
                  <input
                    type="text"
                    required
                    list="sc-domain-options"
                    value={scDomain}
                    onChange={(e) => setScDomain(e.target.value)}
                    placeholder="예: 기술적 보호조치"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                  <datalist id="sc-domain-options">
                    {selfCheckDomains.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    점검 질문 문구 *
                  </label>
                  <input
                    type="text"
                    required
                    value={scQuestion}
                    onChange={(e) => setScQuestion(e.target.value)}
                    placeholder="예: 클라우드 관리자 콘솔 접근 시 하드웨어 MFA 또는 OTP가 필수 적용되어 있습니까?"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  연동 ISMS-P 통제항목 (SoA 반영 대상)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto p-3 rounded-lg border border-slate-200 bg-slate-50">
                  {workspace.soaControls.map((ctrl) => (
                    <label
                      key={ctrl.code}
                      className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={scMappedCodes.includes(ctrl.code)}
                        onChange={() => toggleScControlCode(ctrl.code)}
                        className="mt-0.5 rounded text-indigo-600"
                      />
                      <span className="leading-snug">
                        <span className="font-mono font-bold text-indigo-700">{ctrl.code}</span>{' '}
                        {ctrl.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setScFormOpen(false);
                    setEditingScId(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {saving ? '저장 중...' : editingScId ? '항목 수정' : '항목 등록'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {workspace.selfCheckQuestions.map((q, idx) => {
              const deleteKey = `sc:${q.id}`;
              return (
                <div
                  key={q.id}
                  className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-500 tabular-nums">
                      <span className="font-mono font-bold text-slate-800">{q.id}</span> ·{' '}
                      <span className="text-indigo-700 font-semibold">{q.domain}</span> · 연결 통제{' '}
                      <span className="font-mono">
                        {q.mappedControlCodes.length > 0 ? q.mappedControlCodes.join(', ') : '미연결'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-slate-900">
                      {idx + 1}. {q.question}
                    </p>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditScForm(q)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3" />
                        수정
                      </button>
                      {confirmDeleteKey === deleteKey ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteSelfCheck(q.id);
                              setConfirmDeleteKey(null);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold whitespace-nowrap"
                          >
                            삭제 확인
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 whitespace-nowrap"
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(deleteKey)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          삭제
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: OFFBOARDING TEMPLATES */}
      {tab === 'OFFBOARDING' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              신규 퇴직자 등록 시 보유 정보자산·섀도우 IT 항목 외에 자동으로 생성되는 공통 보안 체크리스트 표준 템플릿입니다.
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openCreateTplForm}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                새 기본 체크리스트 추가
              </button>
            )}
          </div>

          {tplFormOpen && isAdmin && (
            <form
              onSubmit={(e) => void handleSaveTemplate(e)}
              className="bg-white rounded-xl p-5 border border-indigo-200 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-slate-900">
                  {editingTplId
                    ? `퇴직 기본 체크리스트 수정 (${editingTplId})`
                    : '신규 퇴직 기본 체크리스트 등록'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTplFormOpen(false);
                    setEditingTplId(null);
                  }}
                  aria-label="닫기"
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    통제 구분 *
                  </label>
                  <select
                    value={tplType}
                    onChange={(e) => setTplType(e.target.value as TaskType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    {Object.entries(TASK_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    체크리스트 항목명 *
                  </label>
                  <input
                    type="text"
                    required
                    value={tplTitle}
                    onChange={(e) => setTplTitle(e.target.value)}
                    placeholder="예: 사내 GitHub · Jira 소스코드 저장소 및 PAT 토큰 전량 회수"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  점검 상세 안내
                </label>
                <input
                  type="text"
                  value={tplDescription}
                  onChange={(e) => setTplDescription(e.target.value)}
                  placeholder="담당자 확인 기준 및 증적 요구사항"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tplEnabled}
                    onChange={(e) => setTplEnabled(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span>신규 퇴직 등록 시 자동 포함</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTplFormOpen(false);
                      setEditingTplId(null);
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {saving ? '저장 중...' : editingTplId ? '템플릿 수정' : '템플릿 등록'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {workspace.offboardingTemplates.map((tpl) => {
              const deleteKey = `tpl:${tpl.id}`;
              return (
                <div
                  key={tpl.id}
                  className={`bg-white rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    tpl.enabled ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-85'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-500 tabular-nums">
                      <span className="font-mono font-bold text-slate-800">{tpl.id}</span> ·{' '}
                      <span className="text-indigo-700 font-semibold">
                        {TASK_TYPE_LABELS[tpl.type]}
                      </span>{' '}
                      ·{' '}
                      <span className={tpl.enabled ? 'text-emerald-700 font-semibold' : ''}>
                        {tpl.enabled ? '자동 적용 중' : '비활성'}
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <CheckSquare className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>{tpl.title}</span>
                    </div>
                    {tpl.description && (
                      <p className="text-xs text-slate-500">{tpl.description}</p>
                    )}
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateTemplate(tpl.id, { enabled: !tpl.enabled })
                        }
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                          tpl.enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {tpl.enabled ? '비활성화' : '활성화'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditTplForm(tpl)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3" />
                        수정
                      </button>
                      {confirmDeleteKey === deleteKey ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteTemplate(tpl.id);
                              setConfirmDeleteKey(null);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold whitespace-nowrap"
                          >
                            삭제 확인
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 whitespace-nowrap"
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(deleteKey)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          삭제
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: SOA CONTROLS MASTER */}
      {tab === 'SOA' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              ISMS-P 인증 기준 통제항목 마스터와 운영명세서 기본 구현 내용을 추가·수정·삭제합니다.
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openCreateSoaForm}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                새 SoA 통제항목 추가
              </button>
            )}
          </div>

          {soaFormOpen && isAdmin && (
            <form
              onSubmit={(e) => void handleSaveSoa(e)}
              className="bg-white rounded-xl p-5 border border-indigo-200 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-slate-900">
                  {editingSoaCode
                    ? `ISMS-P 통제항목 수정 (${editingSoaCode})`
                    : '신규 ISMS-P 통제항목 등록'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSoaFormOpen(false);
                    setEditingSoaCode(null);
                  }}
                  aria-label="닫기"
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    통제번호 *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingSoaCode)}
                    value={soaCode}
                    onChange={(e) => setSoaCode(e.target.value)}
                    placeholder="예: 2.10.9"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono disabled:bg-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    통제 영역 *
                  </label>
                  <input
                    type="text"
                    required
                    list="soa-domain-options"
                    value={soaDomain}
                    onChange={(e) => setSoaDomain(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                  <datalist id="soa-domain-options">
                    {SOA_DOMAINS.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    적용 여부 *
                  </label>
                  <select
                    value={soaApplicable}
                    onChange={(e) => setSoaApplicable(e.target.value as '적용' | '미적용')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="적용">적용</option>
                    <option value="미적용">미적용</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    통제항목명 *
                  </label>
                  <input
                    type="text"
                    required
                    value={soaTitle}
                    onChange={(e) => setSoaTitle(e.target.value)}
                    placeholder="예: 클라우드 보안 및 섀도우 IT 통제"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    기본 연결 증적 문서명
                  </label>
                  <input
                    type="text"
                    value={soaEvidence}
                    onChange={(e) => setSoaEvidence(e.target.value)}
                    placeholder="예: 클라우드_보안점검표_2026.pdf"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  운영명세서 현황 (구현 내용) *
                </label>
                <textarea
                  required
                  rows={2}
                  value={soaStatement}
                  onChange={(e) => setSoaStatement(e.target.value)}
                  placeholder="통제항목의 구체적인 구현 방식 및 주기 설명"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSoaFormOpen(false);
                    setEditingSoaCode(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {saving ? '저장 중...' : editingSoaCode ? '통제항목 수정' : '통제항목 등록'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                    <th className="py-3 px-4">통제번호</th>
                    <th className="py-3 px-4">영역 및 항목명</th>
                    <th className="py-3 px-3 text-center">적용</th>
                    <th className="py-3 px-4">구현 내용</th>
                    <th className="py-3 px-4">증적</th>
                    {isAdmin && <th className="py-3 px-4 text-right">관리</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {workspace.soaControls.map((ctrl) => {
                    const deleteKey = `soa:${ctrl.code}`;
                    return (
                      <tr key={ctrl.code} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-bold text-indigo-700 tabular-nums whitespace-nowrap">
                          {ctrl.code}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-[11px] text-slate-400">{ctrl.domain}</div>
                          <div className="font-semibold text-slate-900">{ctrl.title}</div>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {ctrl.applicable}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-sm">{ctrl.statement}</td>
                        <td className="py-3 px-4 text-slate-600">{ctrl.evidence}</td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditSoaForm(ctrl)}
                                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                              >
                                수정
                              </button>
                              {confirmDeleteKey === deleteKey ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void onDeleteSoa(ctrl.code);
                                      setConfirmDeleteKey(null);
                                    }}
                                    className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold"
                                  >
                                    확인
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(null)}
                                    className="px-2 py-1 rounded border border-slate-200 text-xs text-slate-600"
                                  >
                                    취소
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(deleteKey)}
                                  className="px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold"
                                >
                                  삭제
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
