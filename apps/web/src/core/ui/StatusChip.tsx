import { CheckCircle2, Clock, RefreshCw, AlertTriangle, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type StatusKind = 'online' | 'offline' | 'syncing' | 'pending' | 'synced' | 'needs_review';

const STYLE_MAP: Record<StatusKind, string> = {
  online: 'bg-triage-green-bg text-triage-green border-triage-green/30',
  offline: 'bg-triage-yellow-bg text-triage-yellow border-triage-yellow/30',
  syncing: 'bg-paper text-info border-info/30',
  pending: 'bg-triage-yellow-bg text-triage-yellow border-triage-yellow/30',
  synced: 'bg-triage-green-bg text-triage-green border-triage-green/30',
  needs_review: 'bg-triage-red-bg text-triage-red border-triage-red/30',
};

const ICON_MAP = {
  online: Wifi,
  offline: WifiOff,
  syncing: RefreshCw,
  pending: Clock,
  synced: CheckCircle2,
  needs_review: AlertTriangle,
} as const;

export function StatusChip({ status, label }: { status: StatusKind; label?: string }) {
  const { t } = useTranslation('common');
  const Icon = ICON_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-chip border px-3 py-1 text-sm font-medium ${STYLE_MAP[status]}`}
      data-testid={`status-chip-${status}`}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{label ?? t(`status.${status}`)}</span>
    </span>
  );
}
