import { useMemo, useState } from 'react';
import { FileText, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { SoAControl, SoaStatus, WorkspaceSnapshot } from '../shared/types';

interface SoaViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin: boolean;
  onCreateControl: (payload: {
    code: string;
    domain: string;
    title: string;
    applicable: '적용' | '미적용';
    statement: string;
    evidence?: string;
  }) => Promise<void>;
  onUpdateControl: (
    code: string,
    payload: {
      status?: SoaStatus;
      evidence?: string;
      domain?: string;
      title?: string;
      applicable?: '적용' | '미적용';
      statement?: string;
    }
  ) => Promise<void>;
  onDeleteControl: (code: string) => Promise<void>;
  onPrintSoa: () => void;
}

const BASE_DOMAINS = [
  '1. 관리체계 수립 및 운영',
  '2. 보호대책 요구사항',
  '3. 개인정보 처리단계별 요구사항',
];

export function SoaView({
  workspace,
  isAdmin,
  onCreateControl,
  onUpdateControl,
  onDeleteControl,
  onPrintSoa,
}: SoaViewProps) {
  const [domainFilter, setDomainFilter] = useState('ALL');
  const [editingEvidenceCode, setEditingEvidenceCode] = useState<string | null>(null);
  const [evidenceDraft, setEvidenceDraft] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formDomain, setFormDomain] = useState(BASE_DOMAINS[1]);
  const [formTitle, setFormTitle] = useState('');
  const [formApplicable, setFormApplicable] = useState<'적용' | '미적용'>('적용');
  const [formStatement, setFormStatement] = useState('');
  const [formEvidence, setFormEvidence] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);

  const domains = useMemo(() => {
    const dynamic = workspace.soaControls.map((c) => c.domain);
    return ['ALL', ...Array.from(new Set([...BASE_DOMAINS, ...dynamic]))];
  }, [workspace.soaControls]);

  const stats = useMemo(() => {
    const done = workspace.soaControls.filter((c) => c.status === '이행완료').length;
    const partial = workspace.soaControls.filter((c) => c.status === '부분이행').length;
    const none = workspace.soaControls.filter((c) => c.status === '미이행').length;
    const total = workspace.soaControls.length || 1;
    const pct = ((done / total) * 100).toFixed(1);
    return { done, partial, none, total: workspace.soaControls.length, pct };
  }, [workspace.soaControls]);

  const filtered = useMemo(() => {
    return workspace.soaControls.filter(
      (c) => domainFilter === 'ALL' || c.domain === domainFilter
    );
  }, [workspace.soaControls, domainFilter]);

  const saveEvidence = async (code: string) => {
    if (!evidenceDraft.trim()) {
      setEditingEvidenceCode(null);
      return;
    }
    await onUpdateControl(code, { evidence: evidenceDraft.trim() });
    setEditingEvidenceCode(null);
  };

  const openCreateForm = () => {
    setEditingCode(null);
    setFormCode('');
    setFormDomain(BASE_DOMAINS[1]);
    setFormTitle('');
    setFormApplicable('적용');
    setFormStatement('');
    setFormEvidence('');
    setFormOpen(true);
  };

  const openEditForm = (ctrl: SoAControl) => {
    setEditingCode(ctrl.code);
    setFormCode(ctrl.code);
    setFormDomain(ctrl.domain);
    setFormTitle(ctrl.title);
    setFormApplicable(ctrl.applicable);
    setFormStatement(ctrl.statement);
    setFormEvidence(ctrl.evidence);
    setFormOpen(true);
  };

  const handleSaveControl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !formTitle.trim() || !formStatement.trim()) return;
    setSaving(true);
    try {
      if (editingCode) {
        await onUpdateControl(editingCode, {
          domain: formDomain.trim(),
          title: formTitle.trim(),
          applicable: formApplicable,
          statement: formStatement.trim(),
          evidence: formEvidence.trim(),
        });
      } else {
        if (!formCode.trim()) return;
        await onCreateControl({
          code: formCode.trim(),
          domain: formDomain.trim(),
          title: formTitle.trim(),
          applicable: formApplicable,
          statement: formStatement.trim(),
          evidence: formEvidence.trim() || '증적 등록 대기',
        });
      }
      setFormOpen(false);
      setEditingCode(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            ISMS-P 갭분석 및 운영명세서 (SoA)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            통제항목별 적용 여부, 이행 수준, 증적 문서를 관리하고 인증 심사 제출용 운영명세서를 생성합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={openCreateForm}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              통제항목 추가
            </button>
          )}
          <button
            type="button"
            onClick={onPrintSoa}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileText className="w-4 h-4" />
            운영명세서(SoA) 공식 출력
          </button>
        </div>
      </div>

      {formOpen && isAdmin && (
        <form
          onSubmit={(e) => void handleSaveControl(e)}
          className="bg-white rounded-xl p-5 border border-indigo-200 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <span className="text-sm font-bold text-slate-900">
              {editingCode ? `통제항목 수정 (${editingCode})` : '신규 ISMS-P 통제항목 추가'}
            </span>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingCode(null);
              }}
              aria-label="닫기"
              className="text-slate-400 hover:text-slate-700 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">통제번호 *</label>
              <input
                type="text"
                required
                disabled={Boolean(editingCode)}
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                placeholder="예: 2.10.9"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono disabled:bg-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">통제 영역 *</label>
              <input
                type="text"
                required
                list="soa-view-domain-options"
                value={formDomain}
                onChange={(e) => setFormDomain(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
              <datalist id="soa-view-domain-options">
                {BASE_DOMAINS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">적용 여부 *</label>
              <select
                value={formApplicable}
                onChange={(e) => setFormApplicable(e.target.value as '적용' | '미적용')}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="적용">적용</option>
                <option value="미적용">미적용</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">통제항목명 *</label>
              <input
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="통제항목명"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">연결 증적 문서</label>
              <input
                type="text"
                value={formEvidence}
                onChange={(e) => setFormEvidence(e.target.value)}
                placeholder="증적 파일명"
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
              value={formStatement}
              onChange={(e) => setFormStatement(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingCode(null);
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
              {saving ? '저장 중...' : editingCode ? '통제항목 수정' : '통제항목 등록'}
            </button>
          </div>
        </form>
      )}

      {/* Gap Analysis Progress */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
        <div className="md:col-span-2 space-y-2">
          <div className="flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-slate-800">
              전체 ISMS-P 통제항목 이행률 (갭분석)
            </span>
            <span className="font-bold text-indigo-600">
              {stats.pct}% ({stats.done}/{stats.total} 항목 완료)
            </span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-600 rounded-full transition-all duration-300"
              style={{ width: `${stats.pct}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500">
            미이행·부분이행 항목은 인증 심사 전 보완 조치 및 증적 등록이 필요합니다.
          </p>
        </div>

        <div className="flex items-center justify-around md:col-span-2 border-t md:border-t-0 md:border-l border-slate-100 pt-3 md:pt-0 tabular-nums">
          <div className="text-center">
            <div className="text-lg font-bold text-emerald-700">{stats.done}건</div>
            <div className="text-[11px] text-slate-500">이행완료</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-amber-700">{stats.partial}건</div>
            <div className="text-[11px] text-slate-500">부분이행 (Gap)</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-rose-600">{stats.none}건</div>
            <div className="text-[11px] text-slate-500">미이행 (보완필요)</div>
          </div>
        </div>
      </div>

      {/* Domain Filter Segmented Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        {domains.map((dom) => (
          <button
            key={dom}
            type="button"
            onClick={() => setDomainFilter(dom)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              domainFilter === dom
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {dom === 'ALL' ? '전체 영역' : dom}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-3 px-4">통제번호</th>
                <th className="py-3 px-4">영역 및 통제항목</th>
                <th className="py-3 px-3 text-center">적용</th>
                <th className="py-3 px-3">갭분석 이행수준</th>
                <th className="py-3 px-4">운영명세서 현황 (구현 내용)</th>
                <th className="py-3 px-4">연결 증적 (클릭하여 수정)</th>
                {isAdmin && <th className="py-3 px-4 text-right">관리</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((c) => {
                const statusStyle =
                  c.status === '이행완료'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700 font-semibold'
                    : c.status === '부분이행'
                      ? 'border-amber-300 bg-amber-50 text-amber-800 font-semibold'
                      : 'border-rose-300 bg-rose-50 text-rose-700 font-semibold';

                return (
                  <tr key={c.code} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-indigo-700 tabular-nums whitespace-nowrap">
                      {c.code}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-[11px] text-slate-400">{c.domain}</div>
                      <div className="font-semibold text-slate-900 mt-0.5">{c.title}</div>
                    </td>
                    <td className="py-3 px-3 text-center text-slate-700 whitespace-nowrap">
                      {c.applicable}
                    </td>
                    <td className="py-3 px-3">
                      <select
                        aria-label={`${c.code} 이행수준`}
                        value={c.status}
                        onChange={(e) =>
                          void onUpdateControl(c.code, {
                            status: e.target.value as SoaStatus,
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${statusStyle}`}
                      >
                        <option value="이행완료">이행완료</option>
                        <option value="부분이행">부분이행 (Gap)</option>
                        <option value="미이행">미이행</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-slate-700 max-w-sm">{c.statement}</td>
                    <td className="py-3 px-4">
                      {editingEvidenceCode === c.code ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={evidenceDraft}
                            onChange={(e) => setEvidenceDraft(e.target.value)}
                            className="px-2 py-1 rounded border border-indigo-300 text-xs w-44"
                          />
                          <button
                            type="button"
                            onClick={() => void saveEvidence(c.code)}
                            className="px-2 py-1 rounded bg-indigo-600 text-white text-[11px] font-semibold"
                          >
                            저장
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEvidenceCode(c.code);
                            setEvidenceDraft(c.evidence);
                          }}
                          className="inline-flex items-center gap-1.5 text-left text-xs text-slate-700 hover:text-indigo-700"
                        >
                          <Paperclip className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span className="underline decoration-slate-300 underline-offset-2">
                            {c.evidence}
                          </span>
                        </button>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditForm(c)}
                            title="통제항목 수정"
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteCode === c.code ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  void onDeleteControl(c.code);
                                  setConfirmDeleteCode(null);
                                }}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                              >
                                확인
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCode(null)}
                                className="px-2 py-1 rounded border border-slate-200 text-[11px] text-slate-600"
                              >
                                취소
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCode(c.code)}
                              title="통제항목 삭제"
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
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
