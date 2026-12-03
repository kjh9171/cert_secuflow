import { useState } from 'react';
import { ArrowRight, Bot, Send, Sparkles, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import type { AiCopilotAction, AiCopilotResponse, WorkspaceSnapshot } from '../shared/types';
import type { NavTab } from './DashboardView';

interface AiCopilotDrawerProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onAskCopilot: (
    question: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>
  ) => Promise<AiCopilotResponse>;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: AiCopilotAction[];
  lawNotes?: string[];
  error?: boolean;
}

const PRESET_PROMPTS = [
  '오늘 가장 시급한 보안·법적 리스크 3가지를 우선순위별로 정리해줘',
  '퇴직 진행자 계정의 AWS·섀도우 IT 위험과 법적 책임을 분석해줘',
  '개인정보보호법·정보통신망법·AI 기본법 기준 현재 미준수 갭이 뭐야?',
  'CISO·경영진 보고용 이번 주 보안 운영현황 브리핑 초안을 써줘',
];

export function AiCopilotDrawer({
  open,
  workspace,
  onClose,
  onNavigate,
  onAskCopilot,
}: AiCopilotDrawerProps) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  if (!open) return null;

  const openVulns = workspace.vulnerabilities.filter(
    (v) => v.status !== '조치완료' && v.status !== '예외승인'
  ).length;
  const lawGaps = workspace.complianceItems.filter(
    (c) => c.status === '미준수' || c.status === '보완필요'
  ).length;

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setInput('');
    setLoading(true);

    try {
      const historyPayload = nextTurns.map((t) => ({
        role: t.role,
        content: t.content,
      }));
      const res = await onAskCopilot(trimmed, historyPayload);
      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.answer,
          actions: res.recommendedActions,
          lawNotes: res.referencedLawNotes,
        },
      ]);
    } catch (err) {
      const message =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'AI 코파일럿 응답 요청에 실패했습니다.';
      setTurns((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: message,
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-slate-900/50">
      <div
        onClick={onClose}
        className="flex-1"
        aria-hidden="true"
      />
      <aside className="w-full max-w-lg bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold">SecuFlow AI 보안·법무 코파일럿</h2>
              <p className="text-[11px] text-slate-300 tabular-nums">
                미조치 취약점 {openVulns}건 · 법규 보완 {lawGaps}건 · 운영현황{' '}
                {workspace.opsReports.length}건 실시간 참조
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="코파일럿 닫기"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50">
          {turns.length === 0 && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl p-4 border border-slate-200 text-xs text-slate-700 leading-relaxed space-y-1.5">
                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-indigo-600" />
                  워크스페이스 실시간 연동 AI 어시스턴트
                </div>
                <p>
                  자산·퇴직자 통제·섀도우 IT·취약점·개인정보보호법·정보통신망법·AI 기본법 현황을 한 번에 조회하고 보고서 초안이나 법적 대응 방안을 즉시 받아보실 수 있습니다.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-500">
                  추천 질문 (클릭하여 즉시 실행)
                </div>
                {PRESET_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void submitQuestion(p)}
                    className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs font-medium text-slate-800 transition-colors"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((t) => (
            <div
              key={t.id}
              className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                  t.role === 'user'
                    ? 'bg-indigo-600 text-white'
                    : t.error
                      ? 'bg-rose-50 border border-rose-200 text-rose-800'
                      : 'bg-white border border-slate-200 text-slate-800'
                }`}
              >
                {t.content}

                {t.lawNotes && t.lawNotes.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-800">참조 법령·통제: </span>
                    {t.lawNotes.join(' · ')}
                  </div>
                )}

                {t.actions && t.actions.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap gap-1.5">
                    {t.actions.map((act, idx) => (
                      <button
                        key={`${idx}-${act.tab}`}
                        type="button"
                        onClick={() => {
                          onNavigate(act.tab as NavTab);
                          onClose();
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <span>{act.label}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}

                {t.role === 'assistant' && !t.error && (
                  <div className="mt-2 pt-1.5 border-t border-slate-100 text-[10px] text-slate-400">
                    AI 생성 분석 초안 (AI 기본법 투명성 표시 · 최종 판단은 담당자 확인 필요)
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 text-xs text-slate-500 inline-block">
              워크스페이스 현황 및 한국 보안 법령을 대조 분석하고 있습니다...
            </div>
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(input);
          }}
          className="p-4 border-t border-slate-200 bg-white flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="보안 현황, 24h/72h 신고 기준, AI 기본법, 보고서 초안을 질문하세요..."
            className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="질문 전송"
            className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </aside>
    </div>
  );
}
