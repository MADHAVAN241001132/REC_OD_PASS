import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  LifeBuoy,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { StatCard, CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import {
  downloadPrivateSupportFile,
  type SupportTicketRow,
} from '@/features/support/HelpSupportPage';

const STATUS_TABS = [
  'all',
  'open',
  'under_review',
  'in_progress',
  'awaiting_user_response',
  'resolved',
  'closed',
  'reopened',
  'rejected',
  'urgent',
] as const;

export function AdminSupportPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>('all');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [selected, setSelected] = useState<SupportTicketRow | null>(null);
  const [nextStatus, setNextStatus] = useState('');
  const [nextPriority, setNextPriority] = useState('');
  const [statusNotes, setStatusNotes] = useState('');
  const [replyText, setReplyText] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [busy, setBusy] = useState(false);

  const ticketsQuery = useQuery({
    queryKey: ['admin-support-tickets'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('support_tickets')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as SupportTicketRow[];
    },
  });

  const detailQuery = useQuery({
    queryKey: ['admin-support-detail', selected?.id],
    enabled: Boolean(selected?.id),
    queryFn: async () => {
      const tid = selected!.id;
      const [msgs, atts, notes, hist] = await Promise.all([
        supabase.from('support_messages').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
        supabase.from('support_attachments').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
        supabase.from('support_internal_notes').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
        supabase.from('support_status_history').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
      ]);
      return {
        messages: msgs.data ?? [],
        attachments: atts.data ?? [],
        internalNotes: notes.data ?? [],
        history: hist.data ?? [],
      };
    },
  });

  const tickets = ticketsQuery.data ?? [];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (tab === 'urgent' && t.priority !== 'urgent') return false;
      if (tab !== 'all' && tab !== 'urgent' && t.status !== tab) return false;
      if (roleFilter !== 'all' && t.requester_role !== roleFilter) return false;
      if (!q) return true;
      return (
        t.ticket_no.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.requester_name.toLowerCase().includes(q) ||
        (t.requester_identifier ?? '').toLowerCase().includes(q)
      );
    });
  }, [tickets, tab, roleFilter, search]);

  const stats = useMemo(() => {
    const pending = tickets.filter((t) =>
      ['open', 'under_review', 'in_progress', 'awaiting_user_response', 'reopened'].includes(t.status),
    ).length;
    const resolved = tickets.filter((t) => ['resolved', 'closed'].includes(t.status)).length;
    const urgent = tickets.filter((t) => t.priority === 'urgent' && t.status !== 'closed').length;
    const rate = tickets.length > 0 ? Math.round((resolved / tickets.length) * 100) : 0;
    return { total: tickets.length, pending, resolved, urgent, rate };
  }, [tickets]);

  if (!user) return null;

  const openTicket = (t: SupportTicketRow) => {
    setSelected(t);
    setNextStatus(t.status);
    setNextPriority(t.priority);
    setStatusNotes('');
  };

  const handleUpdateTicket = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('admin_update_support_ticket', {
        p_ticket_id: selected.id,
        p_status: nextStatus,
        p_priority: nextPriority,
        p_notes: statusNotes.trim() || null,
      });
      if (error) throw error;
      toast.success('Ticket updated.');
      await queryClient.invalidateQueries({ queryKey: ['admin-support-tickets'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-support-detail', selected.id] });
      setSelected((prev: SupportTicketRow | null) =>
        prev ? { ...prev, status: nextStatus, priority: nextPriority } : null,
      );
      setStatusNotes('');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSendReply = async () => {
    if (!selected || replyText.trim().length < 2) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('reply_support_ticket', {
        p_ticket_id: selected.id,
        p_active_role: 'admin',
        p_message: replyText.trim(),
      });
      if (error) throw error;
      setReplyText('');
      toast.success('Reply sent to requester.');
      await queryClient.invalidateQueries({ queryKey: ['admin-support-detail', selected.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddInternalNote = async () => {
    if (!selected || internalNote.trim().length < 2) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('support_internal_notes').insert({
        ticket_id: selected.id,
        admin_id: user.id,
        admin_name: user.full_name,
        note: internalNote.trim(),
      });
      if (error) throw error;
      setInternalNote('');
      toast.success('Private admin note saved.');
      await queryClient.invalidateQueries({ queryKey: ['admin-support-detail', selected.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell title="Support Management" hideAutoHeader>
      <div className="space-y-5">
        <PageHeaderBanner
          title="IT Department Support Management Centre"
          description="Process user support tickets, review private attachments, communicate with requesters, and track resolution analytics."
          roleLabel="Admin Support Centre"
          icon={LifeBuoy}
          actions={
            <Button
              type="button"
              variant="outline"
              className="bg-white/10 text-white border-[#E9B949]/50 hover:bg-white/20"
              onClick={() =>
                exportRecordsToCsv(
                  'rec_support_tickets',
                  filtered.map((t) => ({
                    TicketNo: t.ticket_no,
                    Requester: t.requester_name,
                    Role: t.requester_role,
                    ID: t.requester_identifier ?? '',
                    Category: t.category,
                    Priority: t.priority,
                    Status: t.status,
                    Subject: t.subject,
                    CreatedAt: formatDateTimeIST(t.created_at),
                  })),
                )
              }
            >
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
          }
        />

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard label="Total Tickets" value={stats.total} icon={LifeBuoy} />
          <StatCard label="Pending Queue" value={stats.pending} icon={Clock} />
          <StatCard label="Urgent Active" value={stats.urgent} icon={AlertTriangle} />
          <StatCard label="Resolution Rate" value={`${stats.rate}%`} icon={CheckCircle2} />
        </div>

        <div className="rounded-2xl border border-border/70 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_TABS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                  tab === t
                    ? 'bg-primary text-white'
                    : 'bg-surface-subtle text-text-muted hover:bg-primary-50'
                }`}
              >
                {t.replace(/_/g, ' ').toUpperCase()}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Ticket ID, subject, name, Register No, Staff ID..."
              className="sm:col-span-2"
            />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-xl border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="all">All Roles</option>
              <option value="student">Student</option>
              <option value="faculty">Faculty</option>
              <option value="class_incharge">Class Incharge</option>
              <option value="mentor">Mentor</option>
              <option value="ahod">AHOD</option>
              <option value="hod">HOD</option>
              <option value="event_head">Event Head</option>
            </select>
          </div>
        </div>

        {ticketsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No matching support tickets"
            description="Adjust the status tab or search filters to view tickets."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
            {filtered.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-border/70 bg-white p-4 shadow-sm space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-mono font-bold text-primary">{t.ticket_no}</span>
                    <h3 className="text-sm font-bold text-text-primary">{t.subject}</h3>
                  </div>
                  <Badge variant={t.priority === 'urgent' ? 'rejected' : 'lavender'}>
                    {t.priority.toUpperCase()}
                  </Badge>
                </div>
                <p className="text-xs text-text-muted">
                  <span className="font-semibold text-text-primary">{t.requester_name}</span> •{' '}
                  {t.requester_role.replace(/_/g, ' ').toUpperCase()}{' '}
                  {t.requester_identifier ? `(${t.requester_identifier})` : ''}
                </p>
                <p className="text-xs text-text-muted line-clamp-2">{t.description}</p>
                <div className="flex items-center justify-between pt-2 border-t border-border/50 text-[11px]">
                  <span className="font-semibold text-primary">
                    {t.status.replace(/_/g, ' ').toUpperCase()}
                  </span>
                  <Button type="button" size="sm" onClick={() => openTicket(t)}>
                    <MessageSquare className="h-3.5 w-3.5" />
                    Manage
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.ticket_no} — {selected.subject}
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-surface-subtle p-3 text-xs">
                  <div>
                    <span className="text-text-muted block">Requester</span>
                    <span className="font-bold">{selected.requester_name}</span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Role / ID</span>
                    <span className="font-bold">
                      {selected.requester_role} • {selected.requester_identifier || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Category</span>
                    <span className="font-bold">{selected.category}</span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Submitted</span>
                    <span className="font-bold">{formatDateTimeIST(selected.created_at)}</span>
                  </div>
                </div>

                {/* Status & Priority Control */}
                <div className="rounded-xl border border-border p-3 space-y-2.5 bg-white">
                  <p className="text-xs font-bold">Update Status & Priority</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value)}
                      className="rounded-xl border border-border px-3 py-2 text-xs font-semibold"
                    >
                      <option value="open">Open</option>
                      <option value="under_review">Under Review</option>
                      <option value="in_progress">In Progress</option>
                      <option value="awaiting_user_response">Awaiting User Response</option>
                      <option value="resolved">Resolved (Requires Resolution Notes)</option>
                      <option value="closed">Closed</option>
                      <option value="rejected">Rejected (Requires Reason)</option>
                    </select>
                    <select
                      value={nextPriority}
                      onChange={(e) => setNextPriority(e.target.value)}
                      className="rounded-xl border border-border px-3 py-2 text-xs font-semibold"
                    >
                      <option value="low">Low</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <Input
                    value={statusNotes}
                    onChange={(e) => setStatusNotes(e.target.value)}
                    placeholder="Status notes / resolution description / rejection reason..."
                  />
                  <Button type="button" size="sm" disabled={busy} onClick={handleUpdateTicket}>
                    Save Status Update
                  </Button>
                </div>

                {/* Attachments */}
                {(detailQuery.data?.attachments ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {(detailQuery.data?.attachments ?? []).map((a: Record<string, unknown>) => (
                      <Button
                        key={String(a.id)}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          downloadPrivateSupportFile(String(a.file_path), String(a.file_name))
                        }
                      >
                        <Paperclip className="h-3.5 w-3.5" />
                        {String(a.file_name)}
                      </Button>
                    ))}
                  </div>
                )}

                {/* Conversation */}
                <div className="space-y-2 max-h-60 overflow-y-auto rounded-xl border border-border/60 bg-surface-subtle p-3">
                  {(detailQuery.data?.messages ?? []).map((m: Record<string, unknown>) => (
                    <div key={String(m.id)} className="rounded-xl bg-white p-2.5 border border-border/60 text-xs">
                      <div className="flex justify-between text-[10px] font-bold text-text-muted mb-1">
                        <span>
                          {String(m.sender_name)} ({String(m.sender_role).toUpperCase()})
                        </span>
                        <span>{formatDateTimeIST(String(m.created_at))}</span>
                      </div>
                      <p className="whitespace-pre-wrap">{String(m.message)}</p>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <Input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Reply to requester..."
                  />
                  <Button type="button" size="sm" disabled={busy} onClick={handleSendReply}>
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </Button>
                </div>

                {/* Private Admin Notes */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                  <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5" />
                    Private Admin Notes (Never visible to requester)
                  </p>
                  {(detailQuery.data?.internalNotes ?? []).map((n: Record<string, unknown>) => (
                    <div key={String(n.id)} className="text-xs text-amber-950 bg-white/80 rounded-lg p-2">
                      <span className="font-bold">{String(n.admin_name)}:</span> {String(n.note)}
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <Input
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="Add internal note..."
                    />
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={handleAddInternalNote}>
                      Save Note
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
