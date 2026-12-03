import { AlertTriangle, CheckCircle2, Clock, Info, ShieldAlert } from 'lucide-react';

export type StatusTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';

interface StatusBadgeProps {
  label: string;
  tone: StatusTone;
  showIcon?: boolean;
}

const TONE_MAP: Record<StatusTone, string> = {
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  info: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function StatusBadge({ label, tone, showIcon = true }: StatusBadgeProps) {
  const Icon =
    tone === 'danger'
      ? AlertTriangle
      : tone === 'warning'
        ? Clock
        : tone === 'success'
          ? CheckCircle2
          : tone === 'info'
            ? Info
            : ShieldAlert;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 ${TONE_MAP[tone]}`}
    >
      {showIcon && <Icon className="w-3 h-3 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}

export interface ToastMessage {
  id: string;
  message: string;
  tone: 'success' | 'warning' | 'error' | 'info';
}
