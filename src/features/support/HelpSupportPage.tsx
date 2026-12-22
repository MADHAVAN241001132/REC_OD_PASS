import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Eye,
  FileUp,
  LifeBuoy,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { StatCard, EmptyStateCard, CardSkeleton } from '@/components/shared/cards';
import { ReasonInputModal, ConfirmationModal } from '@/components/shared/ThemedModals';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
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
import { ROLE_LABELS } from '@/lib/constants';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

const CATEGORIES = [
  'OD Application',
  'Approval Workflow',
  'Digital OD Pass',
  'Academic Timetable',
  'Event Management',
  'Profile & Account',
  'Login & Authentication',
  'Technical Issue',
  'Reports & Exports',
  'Feature Request',
  'General Query',
];

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

const STATUS_STYLE: Record<string, string> = {
  open: 'bg-blue-50 text-blue-700 border-blue-200',
  under_review: 'bg-purple-50 text-purple-700 border-purple-200',
  in_progress: 'bg-amber-50 text-amber-800 border-amber-200',
  awaiting_user_response: 'bg-orange-50 text-orange-800 border-orange-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  closed: 'bg-slate-100 text-slate-700 border-slate-200',
  reopened: 'bg-rose-50 text-rose-700 border-rose-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
};

export interface SupportTicketRow {
  id: string;
  ticket_no: string;
  requester_id: string;
  requester_role: string;
  requester_name: string;
  requester_identifier: string | null;
  requester_email: string | null;
  category: string;
  priority: string;
  subject: string;
  description: string;
  related_od_id: string | null;
  related_event_id: string | null;
  status: string;
  resolution_notes: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function uploadSupportAttachments(userId: string, files: File[]) {
  const uploaded: Array<{ file_name: string; file_path: string; file_size: number; mime_type: string }> = [];
  for (const file of files) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
    const { error } = await supabase.storage.from('support-attachments').upload(path, file);
    if (error) throw error;
    uploaded.push({
      file_name: file.name,
      file_path: path,
      file_size: file.size,
      mime_type: file.type || 'application/octet-stream',
    });
  }
  return uploaded;
}

export async function createPrivateSupportSignedUrl(filePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('support-attachments')
    .createSignedUrl(filePath, 180);
  if (error || !data?.signedUrl) {
    throw error || new Error('Unable to generate secure attachment URL.');
  }
  return data.signedUrl;
}

export async function downloadPrivateSupportFile(filePath: string, fileName: string) {
  const signedUrl = await createPrivateSupportSignedUrl(filePath);
  const a = document.createElement('a');
  a.href = signedUrl;
  a.download = fileName;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
}

export function HelpSupportPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketRow | null>(null);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [priority, setPriority] = useState('normal');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [viewerState, setViewerState] = useState<{
    open: boolean;
    fileName: string;
    mimeType?: string;
    url: string | null;
    file?: File | null;
  }>({ open: false, fileName: '', url: null, file: null });
  const [submitting, setSubmitting] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replying, setReplying] = useState(false);
  const [reopenTarget, setReopenTarget] = useState<SupportTicketRow | null>(null);
  const [confirmCloseTarget, setConfirmCloseTarget] = useState<SupportTicketRow | null>(null);

  const ticketsQuery = useQuery({
    queryKey: ['my-support-tickets', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('support_tickets')
        .select('*')
        .eq('requester_id', user!.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as SupportTicketRow[];
    },
  });

  const detailQuery = useQuery({
    queryKey: ['support-ticket-detail', selectedTicket?.id],
    enabled: Boolean(selectedTicket?.id),
    queryFn: async () => {
      const tid = selectedTicket!.id;
      const [msgs, atts, hist] = await Promise.all([
        supabase.from('support_messages').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
        supabase.from('support_attachments').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
        supabase.from('support_status_history').select('*').eq('ticket_id', tid).order('created_at', { ascending: true }),
      ]);
      if (msgs.error) throw msgs.error;
      if (atts.error) throw atts.error;
      if (hist.error) throw hist.error;
      return {
        messages: msgs.data ?? [],
        attachments: atts.data ?? [],
        history: hist.data ?? [],
      };
    },
  });

  const tickets = ticketsQuery.data ?? [];
  const stats = useMemo(() => {
    const count = (s: string) => tickets.filter((t) => t.status === s).length;
    return {
      total: tickets.length,
      open: count('open') + count('under_review') + count('reopened'),
      inProgress: count('in_progress'),
      awaiting: count('awaiting_user_response'),
      resolved: count('resolved') + count('closed'),
    };
  }, [tickets]);

  if (!user) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (subject.trim().length < 4 || description.trim().length < 10) {
      toast.error('Please provide a subject (4+ chars) and detailed description (10+ chars).');
      return;
    }
    setSubmitting(true);
    try {
      const uploaded = files.length > 0 ? await uploadSupportAttachments(user.id, files) : [];
      const { data, error } = await supabase.rpc('create_support_ticket', {
        p_active_role: user.role,
        p_category: category,
        p_priority: priority,
        p_subject: subject.trim(),
        p_description: description.trim(),
        p_attachments: uploaded,
      });
      if (error) throw error;
      toast.success(`Support ticket ${(data as { ticket_no: string }).ticket_no} created.`);
      setCategory(CATEGORIES[0]);
      setPriority('normal');
      setSubject('');
      setDescription('');
      setFiles([]);
      setViewerState({ open: false, fileName: '', url: null, file: null });
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['my-support-tickets', user.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async () => {
    if (!selectedTicket || replyText.trim().length < 2) return;
    setReplying(true);
    try {
      const uploaded =
        replyFiles.length > 0 ? await uploadSupportAttachments(user.id, replyFiles) : [];
      const { error } = await supabase.rpc('reply_support_ticket', {
        p_ticket_id: selectedTicket.id,
        p_active_role: user.role,
        p_message: replyText.trim(),
        p_attachments: uploaded,
      });
      if (error) throw error;
      setReplyText('');
      setReplyFiles([]);
      toast.success('Reply sent to Admin.');
      await queryClient.invalidateQueries({ queryKey: ['support-ticket-detail', selectedTicket.id] });
      await queryClient.invalidateQueries({ queryKey: ['my-support-tickets', user.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setReplying(false);
    }
  };

  return (
    <AppShell title="Help & Support" hideAutoHeader>
      <div className="space-y-5">
        <PageHeaderBanner
          title="Help & Support Centre"
          description="Raise queries, report technical or workflow issues, attach optional proof, and track Admin resolution."
          roleLabel={`${ROLE_LABELS[user.role]} Support`}
          icon={LifeBuoy}
          actions={
            <Button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="bg-[#E9B949] text-[#2A083C] hover:bg-[#F9D67A] font-bold"
            >
              <Plus className="h-4 w-4" />
              Raise New Ticket
            </Button>
          }
        />

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard label="Total Tickets" value={stats.total} icon={LifeBuoy} />
          <StatCard label="Open / Review" value={stats.open} icon={Clock} />
          <StatCard label="In Progress" value={stats.inProgress} icon={RefreshCw} />
          <StatCard label="Awaiting Reply" value={stats.awaiting} icon={MessageSquare} />
          <StatCard label="Resolved / Closed" value={stats.resolved} icon={CheckCircle2} />
        </div>

        {ticketsQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : tickets.length === 0 ? (
          <EmptyStateCard
            title="No support tickets yet"
            description="Need help with an OD application, timetable, or account? Raise a ticket and our Admin team will assist you."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
            {tickets.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-border/70 bg-white p-4 shadow-sm space-y-3 hover:border-primary/40 transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-mono font-bold text-primary">
                      {t.ticket_no}
                    </span>
                    <h3 className="text-sm font-bold text-text-primary mt-0.5">{t.subject}</h3>
                  </div>
                  <Badge className={STATUS_STYLE[t.status] || 'bg-slate-100 text-slate-700'}>
                    {t.status.replace(/_/g, ' ').toUpperCase()}
                  </Badge>
                </div>

                <p className="text-xs text-text-muted line-clamp-2">{t.description}</p>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
                  <span className="rounded-md bg-surface-subtle px-2 py-0.5 font-medium">
                    {t.category}
                  </span>
                  <span className="rounded-md bg-surface-subtle px-2 py-0.5 font-semibold uppercase">
                    {t.priority}
                  </span>
                  <span>{formatDateTimeIST(t.created_at)}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/50">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedTicket(t)}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    View Conversation
                  </Button>
                  {t.status === 'resolved' && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setConfirmCloseTarget(t)}
                    >
                      Confirm & Close
                    </Button>
                  )}
                  {(t.status === 'resolved' || t.status === 'closed') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-rose-700"
                      onClick={() => setReopenTarget(t)}
                    >
                      Reopen
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create Ticket Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Raise New Support Ticket</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface-subtle p-3 text-xs">
              <div>
                <span className="text-text-muted block">Requester</span>
                <span className="font-bold">{user.full_name}</span>
              </div>
              <div>
                <span className="text-text-muted block">Active Role</span>
                <span className="font-bold">{ROLE_LABELS[user.role]}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1">Query Category *</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1">Subject *</label>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Concise summary of your query or issue"
                required
              />
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1">Detailed Description *</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                required
                placeholder="Describe what happened, OD/Event reference if applicable, and expected outcome..."
                className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1">
                Optional Supporting Proof (PNG, JPG, PDF, DOCX, XLSX)
              </label>
              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border p-4 cursor-pointer hover:border-primary/50 text-center">
                <FileUp className="h-5 w-5 text-primary mb-1" />
                <span className="text-xs font-medium text-text-muted">
                  Click to attach files (optional, max 10MB each)
                </span>
                <input
                  type="file"
                  multiple
                  accept=".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []);
                    const valid = picked.filter((f) => {
                      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
                      if (!['png', 'jpg', 'jpeg', 'pdf', 'docx', 'xlsx', 'csv'].includes(ext)) {
                        toast.error(`Unsupported file type: ${f.name}`);
                        return false;
                      }
                      if (f.size > 10 * 1024 * 1024) {
                        toast.error(`${f.name} exceeds the 10 MB limit.`);
                        return false;
                      }
                      return true;
                    });
                    setFiles((prev) => [...prev, ...valid]);
                    e.target.value = '';
                  }}
                />
              </label>
              {files.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {files.map((f, idx) => (
                    <div
                      key={`${f.name}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-surface-subtle border border-border/50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold truncate block">{f.name}</span>
                        <span className="text-[10px] text-text-muted">
                          {Math.max(1, Math.round(f.size / 1024))} KB • Ready to upload
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(f.type.startsWith('image/') || f.type === 'application/pdf') && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={() =>
                              setViewerState({
                                open: true,
                                fileName: f.name,
                                mimeType: f.type,
                                url: null,
                                file: f,
                              })
                            }
                          >
                            <Eye className="h-3 w-3" />
                            Preview
                          </Button>
                        )}
                        <label className="inline-flex cursor-pointer items-center rounded-md border border-border bg-white px-2 h-7 text-[11px] font-semibold hover:bg-surface-subtle">
                          Replace
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.csv"
                            className="hidden"
                            onChange={(e) => {
                              const rep = e.target.files?.[0];
                              if (!rep) return;
                              if (rep.size > 10 * 1024 * 1024) {
                                toast.error(`${rep.name} exceeds 10 MB.`);
                                return;
                              }
                              setFiles((prev) => prev.map((item, i) => (i === idx ? rep : item)));
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-red-600 hover:text-red-800"
                          title="Remove attachment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Submitting...' : 'Submit Ticket'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Ticket Conversation Dialog */}
      <Dialog open={Boolean(selectedTicket)} onOpenChange={(o) => !o && setSelectedTicket(null)}>
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          {selectedTicket && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    {selectedTicket.ticket_no} — {selectedTicket.subject}
                  </span>
                  <Badge className={STATUS_STYLE[selectedTicket.status] || ''}>
                    {selectedTicket.status.replace(/_/g, ' ').toUpperCase()}
                  </Badge>
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                {selectedTicket.resolution_notes && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                    <span className="font-bold block">Resolution Summary:</span>
                    {selectedTicket.resolution_notes}
                  </div>
                )}

                <div className="space-y-2 max-h-72 overflow-y-auto rounded-xl border border-border/60 bg-surface-subtle p-3">
                  {(detailQuery.data?.messages ?? []).map((m: Record<string, unknown>) => (
                    <div
                      key={String(m.id)}
                      className={`rounded-xl p-3 text-xs ${
                        m.is_system_event
                          ? 'bg-amber-50 border border-amber-200 text-amber-900'
                          : m.sender_id === user.id
                            ? 'bg-primary text-white ml-6'
                            : 'bg-white border border-border mr-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1 opacity-85 text-[10px] font-bold">
                        <span>
                          {String(m.sender_name)} ({String(m.sender_role).toUpperCase()})
                        </span>
                        <span>{formatDateTimeIST(String(m.created_at))}</span>
                      </div>
                      <p className="whitespace-pre-wrap">{String(m.message)}</p>
                    </div>
                  ))}
                </div>

                {(detailQuery.data?.attachments ?? []).length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold">Supporting Documents</p>
                    <div className="space-y-1.5">
                      {(detailQuery.data?.attachments ?? []).map((a: Record<string, unknown>) => {
                        const fName = String(a.file_name);
                        const fPath = String(a.file_path);
                        const fMime = String(a.mime_type || '');
                        return (
                          <div
                            key={String(a.id)}
                            className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-surface-subtle px-3 py-2 text-xs"
                          >
                            <span className="font-semibold truncate">{fName}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={async () => {
                                  try {
                                    const signedUrl = await createPrivateSupportSignedUrl(fPath);
                                    setViewerState({
                                      open: true,
                                      fileName: fName,
                                      mimeType: fMime,
                                      url: signedUrl,
                                      file: null,
                                    });
                                  } catch (err) {
                                    toast.error(extractErrorMessage(err));
                                  }
                                }}
                              >
                                <Eye className="h-3 w-3" />
                                Preview
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => void downloadPrivateSupportFile(fPath, fName)}
                              >
                                <Paperclip className="h-3 w-3" />
                                Download
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedTicket.status !== 'closed' && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      rows={2}
                      placeholder="Write a reply to Admin..."
                      className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm"
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary cursor-pointer">
                        <Paperclip className="h-3.5 w-3.5" />
                        <span>Attach proof ({replyFiles.length})</span>
                        <input
                          type="file"
                          multiple
                          accept=".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.csv"
                          className="hidden"
                          onChange={(e) => setReplyFiles(Array.from(e.target.files ?? []))}
                        />
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        disabled={replying || replyText.trim().length < 2}
                        onClick={handleReply}
                      >
                        <Send className="h-3.5 w-3.5" />
                        {replying ? 'Sending...' : 'Send Reply'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmationModal
        open={Boolean(confirmCloseTarget)}
        onOpenChange={(o) => !o && setConfirmCloseTarget(null)}
        title="Confirm Resolution & Close Ticket"
        description={`Confirm that ${confirmCloseTarget?.ticket_no} has been resolved satisfactorily.`}
        confirmLabel="Confirm & Close"
        onConfirm={async () => {
          if (!confirmCloseTarget) return;
          const { error } = await supabase.rpc('user_confirm_or_reopen_ticket', {
            p_ticket_id: confirmCloseTarget.id,
            p_action: 'confirm_close',
          });
          if (error) throw error;
          toast.success('Ticket closed.');
          setConfirmCloseTarget(null);
          await queryClient.invalidateQueries({ queryKey: ['my-support-tickets', user.id] });
        }}
      />

      <ReasonInputModal
        open={Boolean(reopenTarget)}
        onOpenChange={(o) => !o && setReopenTarget(null)}
        title="Reopen Support Ticket"
        description={`Explain why ${reopenTarget?.ticket_no} needs further assistance.`}
        confirmLabel="Reopen Ticket"
        variant="warning"
        onSubmit={async (reason) => {
          if (!reopenTarget) return;
          const { error } = await supabase.rpc('user_confirm_or_reopen_ticket', {
            p_ticket_id: reopenTarget.id,
            p_action: 'reopen',
            p_notes: reason,
          });
          if (error) throw error;
          toast.success('Ticket reopened and Admin notified.');
          await queryClient.invalidateQueries({ queryKey: ['my-support-tickets', user.id] });
        }}
      />
      <ProofDocumentViewer
        open={viewerState.open}
        onOpenChange={(o) => setViewerState((prev) => ({ ...prev, open: o }))}
        fileName={viewerState.fileName}
        mimeType={viewerState.mimeType}
        url={viewerState.url}
        file={viewerState.file}
      />
    </AppShell>
  );
}
