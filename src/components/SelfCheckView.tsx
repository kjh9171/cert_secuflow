import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Pencil,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react';
import { calculateSelfCheckStats } from '../shared/risk';
import type { SelfCheckAnswer, WorkspaceSnapshot } from '../shared/types';
import { StatusBadge } from './StatusBadge';

interface SelfCheckViewProps {
  workspace: WorkspaceSnapshot;
  isAdmin: boolean;
  onManageChecklist: () => void;
  onUpdateQuestion: (
    id: string,
    payload: { domain?: string; question?: string }
  ) => Promise<void>;
  onDeleteQuestion: (id: string) => Promise<void>;
  onAnswer: (questionId: string, answer: SelfCheckAnswer) => Promise<void>;
  onReset: () => Promise<void>;
  onApplyToSoa: () => Promise<void>;
}

export function SelfCheckView({
  workspace,
  isAdmin,
  onManageChecklist,
  onUpdateQuestion,
  onDeleteQuestion,
  onAnswer,
  onReset,
  onApplyToSoa,
}: SelfCheckViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftDomain, setDraftDomain] = useState('');
  const [draftQuestion, setDraftQuestion] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const stats = useMemo(
    () => calculateSelfCheckStats(workspace.selfCheckQuestions),
    [workspace.selfCheckQuestions]
  );

  const domainBreakdown = useMemo(() => {
    const domains = Array.from(
      new Set(workspace.selfCheckQuestions.map((q) => q.domain))
    );
    if (domains.length === 0) {
      return { rows: [], weakest: '등록된 항목 없음', minRate: 0 };
    }
    let weakest = domains[0];
    let minRate = 101;

    const rows = domains.map((dom) => {
      const qs = workspace.selfCheckQuestions.filter((q) => q.domain === dom);
      const pts = qs.reduce(
        (acc, q) => acc + (q.answer === 'YES' ? 2 : q.answer === 'PARTIAL' ? 1 : 0),
        0
      );
      const rate = qs.length > 0 ? Math.round((pts / (qs.length * 2)) * 100) : 0;
      if (rate < minRate) {
        minRate = rate;
        weakest = dom;
      }
      return { domain: dom, rate };
    });

    return { rows, weakest, minRate };
  }, [workspace.selfCheckQuestions]);

  const pendingMappingsCount = useMemo(() => {
    const answerToStatus = { YES: '이행완료', PARTIAL: '부분이행', NO: '미이행' } as const;
    let count = 0;
    for (const q of workspace.selfCheckQuestions) {
      const target = answerToStatus[q.answer];
      for (const code of q.mappedControlCodes) {
        const ctrl = workspace.soaControls.find((c) => c.code === code);
        if (ctrl && ctrl.status !== target) count++;
      }
    }
    return count;
  }, [workspace.selfCheckQuestions, workspace.soaControls]);

  const gradeBadge =
    stats.pct >= 80
      ? { label: '우수 (본심사 가능)', tone: 'success' as const }
      : stats.pct >= 60
        ? { label: '양호 (일부 보완권)', tone: 'info' as const }
        : { label: '취약 (체계 구축필요)', tone: 'danger' as const };

  const saveEdit = async (id: string) => {
    if (!draftDomain.trim() || !draftQuestion.trim()) return;
    await onUpdateQuestion(id, {
      domain: draftDomain.trim(),
      question: draftQuestion.trim(),
    });
    setEditingId(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            ISMS-P · 개인정보보호법 사전 자가진단 체크리스트
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            현재 보안 운영 수준을 점검하여 예상 인증 준비율과 우선 보완 영역을 산출하고 갭분석(SoA)에 즉시 반영합니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={onManageChecklist}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              점검항목 추가·관리
            </button>
          )}
          <button
            type="button"
            onClick={() => void onReset()}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            진단 응답 초기화
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Questions */}
        <div className="lg:col-span-8 space-y-3">
          {workspace.selfCheckQuestions.map((q, idx) => (
            <div
              key={q.id}
              className="bg-white rounded-xl p-5 border border-slate-200 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-500 tabular-nums">
                    <span className="font-mono font-bold text-slate-800">{q.id}</span>
                    <span>·</span>
                    <span className="text-indigo-700 font-semibold">{q.domain}</span>
                    <span>·</span>
                    <span>
                      연결 통제{' '}
                      <span className="font-mono">
                        {q.mappedControlCodes.length > 0
                          ? q.mappedControlCodes.join(', ')
                          : '미연결'}
                      </span>
                    </span>
                  </div>

                  {editingId === q.id ? (
                    <div className="pt-2 space-y-2">
                      <input
                        type="text"
                        value={draftDomain}
                        onChange={(e) => setDraftDomain(e.target.value)}
                        placeholder="진단 영역"
                        className="w-full sm:w-56 px-2.5 py-1.5 rounded-lg border border-indigo-300 text-xs"
                      />
                      <input
                        type="text"
                        value={draftQuestion}
                        onChange={(e) => setDraftQuestion(e.target.value)}
                        placeholder="점검 질문 문구"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 text-xs"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void saveEdit(q.id)}
                          className="px-3 py-1 rounded-md bg-indigo-600 text-white text-xs font-semibold"
                        >
                          저장
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1 rounded-md border border-slate-200 text-xs text-slate-600"
                        >
                          취소
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                      {idx + 1}. {q.question}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                  <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
                    {(
                      [
                        { key: 'YES', label: '예 (이행)', activeCls: 'bg-emerald-600 text-white' },
                        { key: 'PARTIAL', label: '부분이행', activeCls: 'bg-amber-500 text-white' },
                        { key: 'NO', label: '아니오', activeCls: 'bg-rose-600 text-white' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => void onAnswer(q.id, opt.key)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          q.answer === opt.key
                            ? opt.activeCls
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {isAdmin && editingId !== q.id && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(q.id);
                          setDraftDomain(q.domain);
                          setDraftQuestion(q.question);
                        }}
                        title="질문 수정"
                        className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteId === q.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteQuestion(q.id);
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
                          onClick={() => setConfirmDeleteId(q.id)}
                          title="질문 삭제"
                          className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Report Panel */}
        <div className="lg:col-span-4 bg-white rounded-xl p-6 border border-slate-200 sticky top-4 space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">실시간 자가진단 리포트</span>
            <StatusBadge label={gradeBadge.label} tone={gradeBadge.tone} />
          </div>

          <div className="p-5 rounded-xl bg-[#0F172A] text-white text-center tabular-nums">
            <div className="text-xs text-slate-300">예상 ISMS-P 인증 준비율</div>
            <div className="text-4xl font-extrabold text-indigo-400 mt-1">{stats.pct}%</div>
            <div className="text-xs text-slate-300 mt-1.5">
              총 {stats.maxCount}개 핵심 항목 중 {stats.earned} / {stats.maxCount}점 환산
            </div>
          </div>

          <div className="space-y-3 tabular-nums">
            {domainBreakdown.rows.map((d) => (
              <div key={d.domain}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-semibold text-slate-700">{d.domain}</span>
                  <span className="font-bold text-slate-900">{d.rate}%</span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      d.rate >= 80
                        ? 'bg-emerald-600'
                        : d.rate >= 50
                          ? 'bg-indigo-600'
                          : 'bg-rose-600'
                    }`}
                    style={{ width: `${d.rate}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-amber-900 tabular-nums">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                최우선 보완 영역: {domainBreakdown.weakest} ({domainBreakdown.minRate}%)
              </span>
            </div>
            <p className="text-[11px] text-amber-900 leading-relaxed">
              해당 영역의 미이행·부분이행 항목을 보완하면 인증 준비율이 크게 향상됩니다.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void onApplyToSoa()}
            className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 tabular-nums"
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>
              자가진단 결과 갭분석(SoA)에 실제 반영
              {pendingMappingsCount > 0 ? ` (${pendingMappingsCount}건 갱신)` : ''}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
