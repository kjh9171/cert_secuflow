import { useEffect, useState } from 'react';
import { Building2, Server, Sparkles, UserPlus, X } from 'lucide-react';
import type { AssetCategory, CiaGrade, WorkspaceSnapshot } from '../shared/types';

interface NewOffboardingModalProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  defaultMemberId?: string | null;
  onClose: () => void;
  onSubmit: (memberId: string, resignationDate: string) => Promise<void>;
}

export function NewOffboardingModal({
  open,
  workspace,
  defaultMemberId,
  onClose,
  onSubmit,
}: NewOffboardingModalProps) {
  const activeMembers = workspace.members.filter(
    (m) => m.status === '재직중' && m.rbacRole !== 'OWNER' && m.rbacRole !== 'AUDITOR'
  );
  const [memberId, setMemberId] = useState(activeMembers[0]?.id ?? '');
  const [resignationDate, setResignationDate] = useState('2026-12-10');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (defaultMemberId && activeMembers.some((m) => m.id === defaultMemberId)) {
      setMemberId(defaultMemberId);
    } else if (activeMembers.length > 0 && !activeMembers.some((m) => m.id === memberId)) {
      setMemberId(activeMembers[0].id);
    }
  }, [open, defaultMemberId, activeMembers, memberId]);

  if (!open) return null;

  const selectedMember = workspace.members.find((m) => m.id === memberId);
  const ownedAssets = workspace.assets.filter(
    (a) => a.ownerId === memberId && a.status !== '폐기'
  );
  const ownedShadows = workspace.shadowIts.filter(
    (s) => s.userId === memberId && s.status !== '차단완료' && !s.linkedAssetId
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberId || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(memberId, resignationDate);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-600" />
            <h3 className="text-base font-bold text-slate-900">
              신규 퇴직자 등록 (자산 · 섀도우 IT 자동연동)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="text-slate-400 hover:text-slate-600 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          {activeMembers.length === 0 ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              현재 퇴직 등록할 수 있는 재직 중 일반 임직원이 없습니다. 조직·멤버 허브에서 임직원을 먼저 추가해 주세요.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  퇴직 대상 임직원 선택 *
                </label>
                <select
                  value={memberId}
                  onChange={(e) => setMemberId(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs bg-white"
                >
                  {activeMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.dept} · {m.roleTitle})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  퇴직 예정일 (회수 마감일) *
                </label>
                <input
                  type="date"
                  value={resignationDate}
                  onChange={(e) => setResignationDate(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                {ownedAssets.length > 0 || ownedShadows.length > 0 ? (
                  <>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900 tabular-nums">
                      <Sparkles className="w-4 h-4 text-indigo-600" />
                      <span>
                        보유 자산 {ownedAssets.length}건 · 섀도우 IT {ownedShadows.length}건 자동 연동 감지
                      </span>
                    </div>
                    <p className="text-[11px] text-indigo-800 leading-relaxed">
                      <strong>{selectedMember?.name}</strong>님에게 연결된 아래 항목이 퇴직 체크리스트에 자동 등록됩니다.
                    </p>
                    <ul className="space-y-1 pt-1">
                      {ownedAssets.map((a) => (
                        <li
                          key={a.id}
                          className="text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-indigo-200 flex items-center justify-between"
                        >
                          <span className="font-semibold text-slate-800">
                            <span className="font-mono">{a.id}</span> · {a.name}
                          </span>
                          <span className="text-indigo-700 font-semibold">반납대기 전환</span>
                        </li>
                      ))}
                      {ownedShadows.map((s) => (
                        <li
                          key={s.id}
                          className="text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-rose-200 flex items-center justify-between"
                        >
                          <span className="font-semibold text-slate-800">
                            <span className="font-mono">{s.id}</span> · {s.appName}
                          </span>
                          <span className="text-rose-700 font-semibold">섀도우 IT 해지</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <div className="text-xs font-semibold text-slate-800">
                      할당된 정보자산 및 섀도우 IT 0건
                    </div>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      직접 할당된 자산이 없어 활성화된 기본 퇴직 체크리스트 템플릿{' '}
                      <strong>
                        {workspace.offboardingTemplates.filter((t) => t.enabled).length}건
                      </strong>
                      이 자동 생성됩니다.
                    </p>
                  </>
                )}
              </div>
            </>
          )}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              취소
            </button>
            {activeMembers.length > 0 && (
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {submitting ? '등록 중...' : '퇴직 프로세스 시작 및 자산 잠금'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

interface NewAssetModalProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  onClose: () => void;
  onSubmit: (payload: {
    category: AssetCategory;
    cia: CiaGrade;
    name: string;
    serial: string;
    location: string;
    ownerId: string | null;
  }) => Promise<void>;
}

export function NewAssetModal({
  open,
  workspace,
  onClose,
  onSubmit,
}: NewAssetModalProps) {
  const [category, setCategory] = useState<AssetCategory>('하드웨어');
  const [cia, setCia] = useState<CiaGrade>('중');
  const [name, setName] = useState('');
  const [serial, setSerial] = useState('');
  const [location, setLocation] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const activeMembers = workspace.members.filter((m) => m.status === '재직중');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit({
        category,
        cia,
        name,
        serial,
        location,
        ownerId: ownerId || null,
      });
      setName('');
      setSerial('');
      setLocation('');
      setOwnerId('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-indigo-600" />
            <h3 className="text-base font-bold text-slate-900">새 정보자산 등록</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="text-slate-400 hover:text-slate-600 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                자산 분류 *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AssetCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="하드웨어">하드웨어</option>
                <option value="클라우드/SaaS">클라우드/SaaS</option>
                <option value="소프트웨어">소프트웨어</option>
                <option value="네트워크/보안">네트워크/보안</option>
                <option value="문서/데이터">문서/데이터</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                보안중요도 (CIA) *
              </label>
              <select
                value={cia}
                onChange={(e) => setCia(e.target.value as CiaGrade)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="상">상 (핵심 자산)</option>
                <option value="중">중 (일반 자산)</option>
                <option value="하">하 (공용 자산)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              자산명 / 모델명 *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 개발용 MacBook Pro 16 / AWS Production IAM"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                시리얼 / 식별코드 *
              </label>
              <input
                type="text"
                required
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                placeholder="예: HW-2026-009"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                설치 장소 / 관리 부서 *
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="예: 본사 4층 / IT팀"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              자산 책임자 (사용자 지정)
            </label>
            <select
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="">-- 책임자 미지정 --</option>
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.dept})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              책임자를 지정하면 해당 임직원 퇴직 시 회수 체크리스트와 자동 연동됩니다.
            </p>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              {submitting ? '등록 중...' : '자산 대장에 등록'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface TenantSettingsModalProps {
  open: boolean;
  workspace: WorkspaceSnapshot;
  onClose: () => void;
  onSubmit: (payload: {
    name: string;
    docPrefix: string;
    allowOwnerSelfApprove: boolean;
  }) => Promise<void>;
}

export function TenantSettingsModal({
  open,
  workspace,
  onClose,
  onSubmit,
}: TenantSettingsModalProps) {
  const [name, setName] = useState(workspace.tenant.name);
  const [docPrefix, setDocPrefix] = useState(workspace.tenant.docPrefix);
  const [allowSelf, setAllowSelf] = useState(workspace.tenant.allowOwnerSelfApprove);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(workspace.tenant.name);
      setDocPrefix(workspace.tenant.docPrefix);
      setAllowSelf(workspace.tenant.allowOwnerSelfApprove);
    }
  }, [open, workspace.tenant]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ name, docPrefix, allowOwnerSelfApprove: allowSelf });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-xl max-w-md w-full border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-600" />
            <h3 className="text-base font-bold text-slate-900">조직 및 보안 정책 설정</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="text-slate-400 hover:text-slate-600 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              회사 / 테넌트명 *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              문서·자산번호 접두사 (영문 대문자 1~6자) *
            </label>
            <input
              type="text"
              required
              maxLength={6}
              value={docPrefix}
              onChange={(e) => setDocPrefix(e.target.value.toUpperCase())}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
            />
          </div>
          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={!allowSelf}
              onChange={(e) => setAllowSelf(!e.target.checked)}
              className="mt-0.5 rounded text-indigo-600"
            />
            <div className="text-xs">
              <div className="font-semibold text-slate-800">
                퇴직 승인 직무 분리(BR-13) 엄격 적용
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                활성화 시 퇴직 건을 등록한 본인 계정은 최종 승인을 수행할 수 없습니다.
              </div>
            </div>
          </label>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
            >
              {saving ? '저장 중...' : '설정 저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
