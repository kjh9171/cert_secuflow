import { useMemo, useState } from 'react';
import { Loader2, Pencil, Plus, Radar, Search, Terminal, Trash2, X } from 'lucide-react';
import type { CiaGrade, VulnDomain, VulnStatus, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface VulnViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin: boolean;
  onManageRules: () => void;
  onCreateVuln: (payload: {
    domain: VulnDomain;
    assetId: string;
    title: string;
    guide: string;
    severity: CiaGrade;
  }) => Promise<void>;
  onUpdateVuln: (
    vulnId: string,
    payload: {
      domain?: VulnDomain;
      assetId?: string;
      title?: string;
      guide?: string;
      severity?: CiaGrade;
    }
  ) => Promise<void>;
  onDeleteVuln: (vulnId: string) => Promise<void>;
  onUpdateStatus: (
    vulnId: string,
    status: VulnStatus,
    extra?: { evidenceNote?: string; exceptionReason?: string }
  ) => Promise<void>;
  onRunScan: (assetId: string) => Promise<void>;
}

const VULN_DOMAINS: VulnDomain[] = [
  '서버/OS',
  '네트워크/방화벽',
  '클라우드/SaaS',
  '웹/DB',
];

export function VulnView({
  workspace,
  isAdmin,
  onManageRules,
  onCreateVuln,
  onUpdateVuln,
  onDeleteVuln,
  onUpdateStatus,
  onRunScan,
}: VulnViewProps) {
  const [selectedAssetId, setSelectedAssetId] = useState(
    workspace.assets[0]?.id ?? ''
  );
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editingVulnId, setEditingVulnId] = useState<string | null>(null);
  const [formDomain, setFormDomain] = useState<VulnDomain>('서버/OS');
  const [formAssetId, setFormAssetId] = useState(workspace.assets[0]?.id ?? '');
  const [formSeverity, setFormSeverity] = useState<CiaGrade>('중');
  const [formTitle, setFormTitle] = useState('');
  const [formGuide, setFormGuide] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const total = workspace.vulnerabilities.length;
    const open = workspace.vulnerabilities.filter((v) => v.status === '미조치').length;
    const progress = workspace.vulnerabilities.filter((v) => v.status === '조치중').length;
    const closed = workspace.vulnerabilities.filter(
      (v) => v.status === '조치완료' || v.status === '예외승인'
    ).length;
    return { total, open, progress, closed };
  }, [workspace.vulnerabilities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.vulnerabilities.filter((v) => {
      const ast = workspace.assets.find((a) => a.id === v.assetId);
      const matchQ =
        !q ||
        v.id.toLowerCase().includes(q) ||
        v.title.toLowerCase().includes(q) ||
        v.assetId.toLowerCase().includes(q) ||
        (ast?.name.toLowerCase().includes(q) ?? false);
      const matchDom = domainFilter === 'ALL' || v.domain === domainFilter;
      const matchSt = statusFilter === 'ALL' || v.status === statusFilter;
      return matchQ && matchDom && matchSt;
    });
  }, [workspace.vulnerabilities, workspace.assets, search, domainFilter, statusFilter]);

  const handleScan = async () => {
    if (!selectedAssetId || scanning) return;
    setScanning(true);
    try {
      await onRunScan(selectedAssetId);
    } finally {
      setScanning(false);
    }
  };

  const openCreateForm = () => {
    setEditingVulnId(null);
    setFormDomain('서버/OS');
    setFormAssetId(selectedAssetId || workspace.assets[0]?.id || '');
    setFormSeverity('중');
    setFormTitle('');
    setFormGuide('');
    setFormOpen(true);
  };

  const openEditForm = (v: WorkspaceSnapshot['vulnerabilities'][number]) => {
    setEditingVulnId(v.id);
    setFormDomain(v.domain);
    setFormAssetId(v.assetId);
    setFormSeverity(v.severity);
    setFormTitle(v.title);
    setFormGuide(v.guide);
    setFormOpen(true);
  };

  const handleSaveVuln = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !formAssetId || !formTitle.trim() || !formGuide.trim()) return;
    setSaving(true);
    try {
      if (editingVulnId) {
        await onUpdateVuln(editingVulnId, {
          domain: formDomain,
          assetId: formAssetId,
          severity: formSeverity,
          title: formTitle.trim(),
          guide: formGuide.trim(),
        });
      } else {
        await onCreateVuln({
          domain: formDomain,
          assetId: formAssetId,
          severity: formSeverity,
          title: formTitle.trim(),
          guide: formGuide.trim(),
        });
      }
      setFormOpen(false);
      setEditingVulnId(null);
    } finally {
      setSaving(false);
    }
  };

  const sevTone = (sev: CiaGrade) =>
    sev === '상' ? 'danger' : sev === '중' ? 'warning' : 'success';

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            서버 · 네트워크 · 클라우드 취약점 진단
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            등록된 점검 스크립트·KISA 기준을 자산별로 실행하고, 조치 완료 시 위험분석 점수가 자동 재계산됩니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedAssetId}
            onChange={(e) => setSelectedAssetId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
          >
            {workspace.assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} · {a.name} ({a.category})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={scanning || !selectedAssetId}
            onClick={() => void handleScan()}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {scanning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Radar className="w-4 h-4" />
            )}
            <span>{scanning ? '스크립트 스캔중...' : 'KISA 취약점 스캔 실행'}</span>
          </button>
          <button
            type="button"
            onClick={onManageRules}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums"
          >
            <Terminal className="w-3.5 h-3.5 text-indigo-600" />
            <span>점검 스크립트·규칙 관리 ({workspace.scanRules.filter((r) => r.enabled).length})</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={openCreateForm}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>수동 점검항목 추가</span>
            </button>
          )}
        </div>
      </div>

      {formOpen && isAdmin && (
        <form
          onSubmit={(e) => void handleSaveVuln(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <span className="text-sm font-bold text-slate-900">
              {editingVulnId ? `취약점 점검항목 수정 (${editingVulnId})` : '수동 취약점 점검항목 추가'}
            </span>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingVulnId(null);
              }}
              aria-label="닫기"
              className="text-slate-400 hover:text-slate-700 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">진단 영역 *</label>
              <select
                value={formDomain}
                onChange={(e) => setFormDomain(e.target.value as VulnDomain)}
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">대상 정보자산 *</label>
              <select
                value={formAssetId}
                onChange={(e) => setFormAssetId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {workspace.assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id} · {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">심각도 *</label>
              <select
                value={formSeverity}
                onChange={(e) => setFormSeverity(e.target.value as CiaGrade)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="상">상</option>
                <option value="중">중</option>
                <option value="하">하</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">점검 항목명 *</label>
              <input
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="예: TLS 1.1 이하 레거시 암호화 프로토콜 허용"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">권고 조치 가이드 *</label>
              <input
                type="text"
                required
                value={formGuide}
                onChange={(e) => setFormGuide(e.target.value)}
                placeholder="예: 로드밸런서 SSL 정책을 TLS 1.2 이상으로 상향"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingVulnId(null);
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
              {saving ? '저장 중...' : editingVulnId ? '항목 수정' : '항목 등록'}
            </button>
          </div>
        </form>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="bg-white rounded-xl p-4 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">전체 진단 탐지 항목</div>
          <div className="text-xl font-bold text-slate-900 mt-1">{stats.total}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-rose-200">
          <div className="text-xs font-medium text-rose-700">미조치 (위험 노출)</div>
          <div className="text-xl font-bold text-rose-600 mt-1">{stats.open}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-amber-200">
          <div className="text-xs font-medium text-amber-800">조치중 (패치·설정 진행)</div>
          <div className="text-xl font-bold text-amber-700 mt-1">{stats.progress}건</div>
        </div>
        <div className="bg-white rounded-xl p-4 border border-emerald-200">
          <div className="text-xs font-medium text-emerald-700">조치완료 / 예외승인</div>
          <div className="text-xl font-bold text-emerald-700 mt-1">{stats.closed}건</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="점검코드(SRV-01), 취약점명, 대상 자산(SEC-0002) 검색..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
        >
          <option value="ALL">전체 진단 영역</option>
          <option value="서버/OS">서버/OS (Unix·Windows)</option>
          <option value="네트워크/방화벽">네트워크/방화벽</option>
          <option value="클라우드/SaaS">클라우드/SaaS</option>
          <option value="웹/DB">웹/DB 애플리케이션</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white"
        >
          <option value="ALL">전체 조치상태</option>
          <option value="미조치">미조치</option>
          <option value="조치중">조치중</option>
          <option value="조치완료">조치완료</option>
          <option value="예외승인">예외승인</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">점검코드</th>
                <th className="py-3 px-4">진단 영역</th>
                <th className="py-3 px-4">연동 대상 자산</th>
                <th className="py-3 px-4">취약점 진단 항목 및 권고 조치</th>
                <th className="py-3 px-4">심각도</th>
                <th className="py-3 px-4">조치 상태</th>
                {isAdmin && <th className="py-3 px-4 text-right">항목 관리</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-slate-500">
                    조회된 취약점 항목이 없습니다.
                  </td>
                </tr>
              ) : (
                filtered.map((v) => {
                  const ast = workspace.assets.find((a) => a.id === v.assetId);
                  const selectStyle =
                    v.status === '미조치'
                      ? 'border-rose-300 bg-rose-50 text-rose-700 font-semibold'
                      : v.status === '조치중'
                        ? 'border-amber-300 bg-amber-50 text-amber-800 font-semibold'
                        : v.status === '예외승인'
                          ? 'border-indigo-300 bg-indigo-50 text-indigo-700 font-semibold'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-700 font-semibold';

                  return (
                    <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {v.id}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {v.domain}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-bold font-mono text-indigo-700 tabular-nums">
                          {v.assetId}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ast?.name ?? '삭제된 자산'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{v.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{v.guide}</div>
                        {v.evidenceNote && (
                          <div className="text-[11px] text-emerald-700 mt-1">
                            증적: {v.evidenceNote}
                          </div>
                        )}
                        {v.status === '예외승인' && v.exceptionReason && (
                          <div className="text-[11px] text-indigo-700 mt-1 tabular-nums">
                            예외 사유: {v.exceptionReason} (만료일 {v.exceptionExpiresAt})
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge label={v.severity} tone={sevTone(v.severity)} showIcon={false} />
                      </td>
                      <td className="py-3 px-4">
                        <select
                          aria-label={`${v.id} 조치 상태`}
                          value={v.status}
                          onChange={(e) =>
                            void onUpdateStatus(v.id, e.target.value as VulnStatus)
                          }
                          className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer focus:outline-none ${selectStyle}`}
                        >
                          <option value="미조치">미조치</option>
                          <option value="조치중">조치중</option>
                          <option value="조치완료">조치완료</option>
                          <option value="예외승인">예외승인 (90일)</option>
                        </select>
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditForm(v)}
                              title="항목 수정"
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {confirmDeleteId === v.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onDeleteVuln(v.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                                >
                                  확인
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded border border-slate-200 text-[11px] text-slate-600"
                                >
                                  취소
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(v.id)}
                                title="항목 삭제"
                                className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
