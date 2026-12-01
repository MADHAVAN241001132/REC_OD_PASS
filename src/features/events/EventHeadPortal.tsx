import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  ApprovalRequestCard,
  CardSkeleton,
  EmptyStateCard,
  EventCard,
  FeatureCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TimePicker12h } from '@/components/shared/TimePicker12h';
import {
  createSignedProofUrl,
  fetchDepartments,
  fetchOdApplications,
  fetchStudentsList,
} from '@/services/passproofService';
import type { OdApplication } from '@/types/domain';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, getISTParts } from '@/lib/utils';

export function EventHeadDashboard() {
  const { user } = useAuth();
  const eventsQuery = useQuery({
    queryKey: ['eh-events', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .eq('event_head_id', user!.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const odsQuery = useQuery({
    queryKey: ['eh-ods'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const events = eventsQuery.data ?? [];
  const eventOds = (odsQuery.data ?? []).filter((o) => o.od_type === 'event');

  return (
    <AppShell title="Event Head Dashboard">
      <div className="space-y-6">
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="My Events" value={events.length} icon={Sparkles} />
          <StatCard
            label="Participant ODs Pending"
            value={
              eventOds.filter(
                (o) => o.status === 'pending_department' || o.status === 'department_approved',
              ).length
            }
            icon={ClipboardList}
            accentTone="gold"
          />
          <StatCard
            label="Approved Participants"
            value={eventOds.filter((o) => o.status === 'hod_approved').length}
            icon={CheckCircle2}
            accentTone="green"
          />
          <StatCard
            label="Rejected Participants"
            value={eventOds.filter((o) => o.status === 'rejected').length}
            icon={XCircle}
            accentTone="red"
          />
        </ResponsiveCardGrid>

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Create Event"
            description="Schedule an institutional event and define OD date/time."
            icon={FilePlus2}
            to="/event-head/create"
            primaryEmphasis
          />
          <FeatureCard
            title="My Events"
            description="Manage events, add participating students and submit ODs."
            icon={Sparkles}
            to="/event-head/events"
            count={events.length}
            countLabel="events"
          />
          <FeatureCard
            title="Retrospective OD Verification"
            description="Verify student attendance for post-event Retrospective OD claims."
            icon={CheckCircle2}
            to="/event-head/retrospective"
            count={(odsQuery.data ?? []).filter((o) => o.status === 'pending_event_head').length}
            countLabel="pending"
          />
          <FeatureCard
            title="Approval Tracking"
            description="Per-student AHOD & HOD approval status."
            icon={ClipboardList}
            to="/event-head/tracking"
            count={eventOds.length}
            countLabel="participants"
          />
          <FeatureCard
            title="Notifications"
            description="Participant approval and rejection updates."
            icon={Bell}
            to="/notifications"
          />
          <FeatureCard title="My Profile" description="Account and security settings." icon={User} to="/profile" />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function CreateEventPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { dateStr: todayIST } = getISTParts();

  const [eventName, setEventName] = useState('');
  const [eventType, setEventType] = useState('symposium');
  const [venue, setVenue] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('16:00');
  const [departmentId, setDepartmentId] = useState('');
  const [saving, setSaving] = useState(false);

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      const { data: ay } = await supabase
        .from('academic_years')
        .select('id')
        .eq('is_current', true)
        .limit(1)
        .maybeSingle();

      if (!ay?.id) throw new Error('No current academic year configured.');

      const { data: created, error } = await supabase
        .from('events')
        .insert({
          event_name: eventName.trim(),
          event_type: eventType,
          venue: venue.trim(),
          description: description.trim(),
          start_date: startDate,
          end_date: endDate,
          start_time: startTime,
          end_time: endTime,
          event_head_id: user.id,
          department_id: departmentId,
          academic_year_id: ay.id,
          status: 'draft',
        })
        .select('id')
        .single();

      if (error || !created) throw error ?? new Error('Failed to create event');
      toast.success('Event created. Add participating students and submit.');
      await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
      navigate(`/event-head/events/${created.id}`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell
      title="Create Event"
      breadcrumbs={[{ label: 'Event Head', to: '/event-head/dashboard' }, { label: 'Create Event' }]}
    >
      <form onSubmit={handleSubmit} className="max-w-2xl mx-auto rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
        <div className="space-y-1">
          <Label htmlFor="ev-name">Event Name</Label>
          <Input id="ev-name" required value={eventName} onChange={(e) => setEventName(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="ev-type">Event Type</Label>
            <select
              id="ev-type"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
            >
              <option value="symposium">Symposium</option>
              <option value="hackathon">Hackathon</option>
              <option value="workshop">Workshop</option>
              <option value="sports">Sports</option>
              <option value="cultural">Cultural</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-dept">Host Department</Label>
            <select
              id="ev-dept"
              required
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
            >
              <option value="">Select Department</option>
              {(deptsQuery.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ev-venue">Venue</Label>
          <Input id="ev-venue" required value={venue} onChange={(e) => setVenue(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label>Start Date</Label>
            <Input type="date" min={todayIST} value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label>End Date</Label>
            <Input type="date" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TimePicker12h id="ev-st" label="Start Time" value={startTime} onChange={setStartTime} />
          <TimePicker12h id="ev-et" label="End Time" value={endTime} onChange={setEndTime} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ev-desc">Description &amp; Instructions</Label>
          <textarea
            id="ev-desc"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low p-3 text-sm"
          />
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={saving}>
          {saving ? 'Creating...' : 'Create Event & Manage Participants'}
        </Button>
      </form>
    </AppShell>
  );
}

export function MyEventsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const eventsQuery = useQuery({
    queryKey: ['eh-events', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .eq('event_head_id', user!.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <AppShell
      title="My Events"
      breadcrumbs={[{ label: 'Event Head', to: '/event-head/dashboard' }, { label: 'My Events' }]}
    >
      {eventsQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : (eventsQuery.data ?? []).length === 0 ? (
        <EmptyStateCard
          title="No events created yet"
          description="Create an event to add participating students and submit per-student OD requests."
          actionLabel="Create Event"
          onAction={() => navigate('/event-head/create')}
        />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(eventsQuery.data ?? []).map((ev) => (
            <EventCard
              key={ev.id}
              event={ev}
              onManage={() => navigate(`/event-head/events/${ev.id}`)}
            />
          ))}
        </ResponsiveCardGrid>
      )}
    </AppShell>
  );
}

export function ManageEventParticipantsPage() {
  const { eventId } = useParams();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const eventQuery = useQuery({
    queryKey: ['event-detail', eventId],
    enabled: Boolean(eventId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.from('events').select('*').eq('id', eventId!).single();
      if (error) throw error;
      return data;
    },
  });

  const participantsQuery = useQuery({
    queryKey: ['event-participants', eventId],
    enabled: Boolean(eventId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_participants')
        .select('*, students(id, full_name, roll_no, departments(name))')
        .eq('event_id', eventId!);
      if (error) throw error;
      return data ?? [];
    },
  });

  const studentsQuery = useQuery({
    queryKey: ['all-students-picker'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchStudentsList(),
  });

  const existingIds = new Set((participantsQuery.data ?? []).map((p) => p.student_id));
  const candidateStudents = (studentsQuery.data ?? [])
    .filter((s) => !existingIds.has(s.id))
    .filter((s) => {
      const q = search.trim().toLowerCase();
      return !q || s.roll_no.toLowerCase().includes(q) || s.full_name.toLowerCase().includes(q);
    })
    .slice(0, 15);

  const handleAddStudent = async (studentId: string) => {
    try {
      const { error } = await supabase.from('event_participants').insert({
        event_id: eventId!,
        student_id: studentId,
        status: 'draft',
      });
      if (error) throw error;
      toast.success('Student added to event roster.');
      await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleRemove = async (id: string) => {
    try {
      const { error } = await supabase.from('event_participants').delete().eq('id', id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleSubmitEventOds = async () => {
    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('submit_event_od', { p_event_id: eventId! });
      if (error) throw error;
      toast.success(`Submitted individual OD requests for ${data} participating student(s).`);
      await queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
      await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const ev = eventQuery.data;

  return (
    <AppShell
      title={ev ? `Manage: ${ev.event_name}` : 'Manage Event Participants'}
      breadcrumbs={[
        { label: 'Event Head', to: '/event-head/dashboard' },
        { label: 'My Events', to: '/event-head/events' },
        { label: 'Participants' },
      ]}
    >
      <div className="space-y-6">
        {ev && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <Badge variant="lavender">{ev.status.toUpperCase()}</Badge>
              <h2 className="text-base font-bold text-primary mt-1">{ev.event_name}</h2>
              <p className="text-xs text-text-muted">
                <Calendar className="h-3.5 w-3.5 inline mr-1" />
                {ev.start_date} – {ev.end_date} • {ev.venue}
              </p>
            </div>
            {(ev.status === 'draft' || ev.status === 'rejected') && (
              <Button onClick={handleSubmitEventOds} disabled={submitting}>
                <Send className="h-4 w-4" />
                {submitting ? 'Submitting...' : 'Submit Event OD Applications'}
              </Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Add Participants */}
          <section className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
            <h3 className="text-sm font-bold text-primary flex items-center gap-2">
              <Users className="h-4 w-4" />
              Add Participating Students
            </h3>
            <Input
              placeholder="Search student by Roll No or Name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="divide-y divide-surface-container max-h-80 overflow-y-auto">
              {candidateStudents.map((st) => (
                <div key={st.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-text-primary">{st.full_name}</p>
                    <p className="text-text-muted">
                      {st.roll_no} • {st.department_name}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void handleAddStudent(st.id)}>
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </div>
              ))}
            </div>
          </section>

          {/* Current Roster */}
          <section className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
            <h3 className="text-sm font-bold text-primary">
              Event Roster ({(participantsQuery.data ?? []).length})
            </h3>
            {(participantsQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-text-muted">No students added yet.</p>
            ) : (
              <div className="divide-y divide-surface-container max-h-80 overflow-y-auto">
                {(participantsQuery.data ?? []).map((p) => {
                  const st = p.students as {
                    full_name?: string;
                    roll_no?: string;
                    departments?: { name?: string };
                  } | null;
                  return (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold text-text-primary">
                          {st?.full_name} ({st?.roll_no})
                        </p>
                        <p className="text-text-muted">{st?.departments?.name}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="lavender">{p.status}</Badge>
                        {p.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => void handleRemove(p.id)}
                            className="p-1.5 text-status-rejected hover:bg-[#FFEBEE] rounded"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}

export function EventTrackingPage() {
  const odsQuery = useQuery({
    queryKey: ['eh-tracking'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const eventOds = (odsQuery.data ?? []).filter((o) => o.od_type === 'event');

  return (
    <AppShell
      title="Event OD Approval Tracking"
      breadcrumbs={[{ label: 'Event Head', to: '/event-head/dashboard' }, { label: 'Tracking' }]}
    >
      {odsQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : eventOds.length === 0 ? (
        <EmptyStateCard title="No submitted event ODs" description="Submit an event roster to track per-student approvals." />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {eventOds.map((od) => (
            <ODApplicationCard key={od.id} od={od} />
          ))}
        </ResponsiveCardGrid>
      )}
    </AppShell>
  );
}

export function EventHeadRetrospectivePage() {
  const queryClient = useQueryClient();
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const odsQuery = useQuery({
    queryKey: ['eh-retrospective-ods'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications({ statuses: ['pending_event_head'] }),
  });

  const handleViewProof = async (od: OdApplication) => {
    const proof = od.attachments?.find((a) => a.attachment_kind === 'supporting_proof' && a.is_current);
    if (!proof) {
      toast.error('No supporting proof attached.');
      return;
    }
    try {
      const url = await createSignedProofUrl(proof.bucket_id, proof.storage_path);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleVerify = async (od: OdApplication) => {
    setBusyId(od.id);
    try {
      const { error } = await supabase.rpc('event_head_verify_retrospective_od', {
        p_od_record_id: od.id,
        p_decision: 'approve',
        p_remarks: 'Student attendance verified by Event Head',
      });
      if (error) throw error;
      toast.success('Attendance verified and forwarded to AHOD.');
      await queryClient.invalidateQueries({ queryKey: ['eh-retrospective-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget || rejectReason.trim().length < 3) {
      toast.error('Enter a rejection reason.');
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      const { error } = await supabase.rpc('event_head_verify_retrospective_od', {
        p_od_record_id: rejectTarget.id,
        p_decision: 'reject',
        p_remarks: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success('Retrospective OD rejected.');
      setRejectTarget(null);
      setRejectReason('');
      await queryClient.invalidateQueries({ queryKey: ['eh-retrospective-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell
      title="Event Head — Retrospective Attendance Verification"
      breadcrumbs={[
        { label: 'Event Head', to: '/event-head/dashboard' },
        { label: 'Retrospective Verification' },
      ]}
    >
      <div className="space-y-4">
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : (odsQuery.data ?? []).length === 0 ? (
          <EmptyStateCard
            title="No pending Retrospective ODs"
            description="All post-event attendance claims have been verified."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {(odsQuery.data ?? []).map((od) => (
              <ApprovalRequestCard
                key={od.id}
                od={od}
                mode="event_head"
                busy={busyId === od.id}
                onViewProof={() => handleViewProof(od)}
                onApprove={() => handleVerify(od)}
                onReject={() => setRejectTarget(od)}
              />
            ))}
          </ResponsiveCardGrid>
        )}

        <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reject Retrospective Attendance Claim</DialogTitle>
              <DialogDescription>
                Provide a reason for rejecting {rejectTarget?.student_name}&apos;s attendance claim.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="eh-reject-reason">Rejection Reason</Label>
              <textarea
                id="eh-reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-surface-container-low p-3 text-sm"
                placeholder="Reason for rejecting attendance claim..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleReject} disabled={busyId !== null}>
                Confirm Rejection
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
