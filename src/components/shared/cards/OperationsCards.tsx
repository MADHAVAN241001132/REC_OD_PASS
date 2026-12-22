import {
  Activity,
  Bell,
  Calendar,
  Clock,
  FileSpreadsheet,
  FileText,
  MapPin,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PassValidityBadge } from '@/components/shared/StatusBadge';
import { computePassValidity } from '@/utils/passValidity';
import { formatDateReadable, formatDateTimeIST, formatTime12h, cn } from '@/lib/utils';
import type {
  AuditLogEntry,
  FacultyOdNotification,
  OdAttachment,
} from '@/types/domain';

export function EventCard({
  event,
  counts,
  onManage,
  actions,
}: {
  event: {
    id: string;
    event_name: string;
    event_type: string;
    venue: string;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
    status: string;
  };
  counts?: { total: number; pending: number; approved: number; rejected: number };
  onManage?: () => void;
  actions?: React.ReactNode;
}) {
  const friendlyStatus = event.status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Badge variant="lavender">{event.event_type.toUpperCase()}</Badge>
          <h4 className="mt-2 text-base font-bold text-text-primary break-words">{event.event_name}</h4>
          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-text-muted">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{event.venue}</span>
          </p>
        </div>
        <Badge
          variant={
            ['hod_approved', 'passes_issued', 'registration_open', 'published'].includes(event.status)
              ? 'approved'
              : ['cancelled', 'rejected'].includes(event.status)
                ? 'rejected'
                : 'pending'
          }
          className="shrink-0"
        >
          {friendlyStatus}
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
        <span className="inline-flex items-center gap-1">
          <Calendar className="h-3.5 w-3.5 text-primary-container shrink-0" />
          <span>
            {formatDateReadable(event.start_date)}
            {event.end_date !== event.start_date ? ` – ${formatDateReadable(event.end_date)}` : ''}
          </span>
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3.5 w-3.5 text-primary-container shrink-0" />
          {formatTime12h(event.start_time)} – {formatTime12h(event.end_time)}
        </span>
      </div>

      {counts && (
        <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
          <div className="rounded bg-surface-container-low p-1.5">
            <span className="font-bold block text-text-primary">{counts.total}</span>
            <span className="text-text-muted">Total</span>
          </div>
          <div className="rounded bg-[#FFF8E1] p-1.5">
            <span className="font-bold block text-[#B78103]">{counts.pending}</span>
            <span className="text-[#B78103]">Pending</span>
          </div>
          <div className="rounded bg-[#E8F5E9] p-1.5">
            <span className="font-bold block text-[#1E7E34]">{counts.approved}</span>
            <span className="text-[#1E7E34]">Approved</span>
          </div>
          <div className="rounded bg-[#FFEBEE] p-1.5">
            <span className="font-bold block text-[#D32F2F]">{counts.rejected}</span>
            <span className="text-[#D32F2F]">Rejected</span>
          </div>
        </div>
      )}

      {(onManage || actions) && (
        <div className="space-y-2 pt-1">
          {onManage && (
            <Button size="sm" onClick={onManage} className="w-full">
              <Users className="h-4 w-4" />
              Manage Event &amp; Participants
            </Button>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}

export function NotificationCard({
  item,
  onMarkViewed,
  onViewPass,
}: {
  item: FacultyOdNotification;
  onMarkViewed?: () => void;
  onViewPass?: () => void;
}) {
  const validity = computePassValidity({
    startDate: item.pass_start_date ?? item.od_date,
    endDate: item.pass_end_date ?? item.od_date,
    startTime: item.pass_start_time ?? item.overlap_start,
    endTime: item.pass_end_time ?? item.overlap_end,
    isRevoked: Boolean(item.pass_is_revoked || !item.is_valid),
  });

  return (
    <div
      className={cn(
        'rounded-xl border p-4 shadow-rec-card space-y-3',
        !item.is_viewed && item.is_valid
          ? 'border-primary-container/50 bg-rec-lavender/25'
          : 'border-border-subtle bg-surface-white',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
            <Bell className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h4 className="text-sm font-bold text-text-primary">{item.student_name}</h4>
              <Badge variant="lavender">{item.roll_no}</Badge>
              {!item.is_viewed && item.is_valid && <Badge variant="gold">New</Badge>}
            </div>
            <p className="text-xs text-text-muted">
              {item.subject_code} • {item.subject_name} ({item.class_name})
            </p>
          </div>
        </div>
        <PassValidityBadge validity={validity} />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
        <div>
          <span className="block text-[10px] uppercase text-text-muted">OD Date & Period</span>
          <span className="font-semibold text-text-primary">
            {formatDateReadable(item.od_date)} • P{item.period_number}
          </span>
        </div>
        <div>
          <span className="block text-[10px] uppercase text-text-muted">Period Window</span>
          <span className="font-semibold text-text-primary">
            {formatTime12h(item.period_start)} – {formatTime12h(item.period_end)}
          </span>
        </div>
        <div>
          <span className="block text-[10px] uppercase text-text-muted">Actual OD Overlap</span>
          <span className="font-bold text-primary-container">
            {formatTime12h(item.overlap_start)} – {formatTime12h(item.overlap_end)}
          </span>
        </div>
      </div>

      {!item.is_valid && item.invalidation_reason && (
        <div className="flex items-center gap-1.5 rounded-lg bg-[#FFEBEE] px-3 py-2 text-xs text-[#D32F2F]">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{item.invalidation_reason}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-container">
        <span className="font-inter text-xs font-semibold text-text-muted">
          Pass: {item.pass_code || 'Issued'}
        </span>
        <div className="flex items-center gap-2">
          {!item.is_viewed && onMarkViewed && (
            <Button variant="outline" size="sm" onClick={onMarkViewed}>
              Mark Viewed
            </Button>
          )}
          {onViewPass && (
            <Button size="sm" onClick={onViewPass}>
              View / Verify Pass
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function DocumentCard({
  attachment,
  onPreview,
}: {
  attachment: OdAttachment;
  onPreview?: () => void;
}) {
  const sizeKb = Math.max(1, Math.round(attachment.file_size_bytes / 1024));
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
          <FileText className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-text-primary truncate">
            {attachment.file_name}
          </h4>
          <p className="text-xs text-text-muted">
            {attachment.mime_type === 'application/pdf' ? 'PDF' : 'Image'} • {sizeKb} KB
          </p>
        </div>
      </div>
      {onPreview && (
        <Button variant="outline" size="sm" onClick={onPreview}>
          Preview
        </Button>
      )}
    </div>
  );
}

export function ReportCard({
  title,
  description,
  onExportPdf,
  onExportExcel,
  onExportCsv,
}: {
  title: string;
  description: string;
  onExportPdf?: () => void;
  onExportExcel?: () => void;
  onExportCsv?: () => void;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
          <FileSpreadsheet className="h-5 w-5" />
        </div>
        <div>
          <h4 className="text-sm font-bold text-text-primary">{title}</h4>
          <p className="mt-1 text-xs text-text-muted">{description}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {onExportPdf && (
          <Button size="sm" onClick={onExportPdf}>
            PDF
          </Button>
        )}
        {onExportExcel && (
          <Button variant="outline" size="sm" onClick={onExportExcel}>
            Excel (.xlsx)
          </Button>
        )}
        {onExportCsv && (
          <Button variant="secondary" size="sm" onClick={onExportCsv}>
            CSV
          </Button>
        )}
      </div>
    </div>
  );
}

export function ImportHistoryCard({
  item,
}: {
  item: {
    id: string;
    dataset_type: string;
    file_name: string;
    total_rows: number;
    valid_rows: number;
    invalid_rows: number;
    status: string;
    created_at: string;
  };
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Badge variant="lavender">{item.dataset_type.replace(/_/g, ' ').toUpperCase()}</Badge>
          <h4 className="mt-1.5 text-sm font-bold text-text-primary truncate">{item.file_name}</h4>
        </div>
        <Badge variant={item.invalid_rows === 0 ? 'approved' : 'pending'}>{item.status}</Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 rounded-lg bg-surface-container-low p-2 text-center text-xs">
        <div>
          <span className="font-bold block">{item.total_rows}</span>
          <span className="text-text-muted">Total</span>
        </div>
        <div>
          <span className="font-bold block text-[#1E7E34]">{item.valid_rows}</span>
          <span className="text-text-muted">Valid</span>
        </div>
        <div>
          <span className="font-bold block text-[#D32F2F]">{item.invalid_rows}</span>
          <span className="text-text-muted">Invalid</span>
        </div>
      </div>
      <p className="text-[11px] text-text-muted">{formatDateTimeIST(item.created_at)}</p>
    </div>
  );
}

export function AuditActivityCard({ entry }: { entry: AuditLogEntry }) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
        <Activity className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-sm font-bold text-text-primary">{entry.action}</span>
          <Badge variant="lavender">{entry.actor_role.toUpperCase()}</Badge>
        </div>
        <p className="text-xs text-text-muted mt-0.5">
          Entity: {entry.entity_type} {entry.reason ? `• ${entry.reason}` : ''}
        </p>
        <p className="text-[11px] text-text-muted mt-1">{formatDateTimeIST(entry.created_at)}</p>
      </div>
    </div>
  );
}
