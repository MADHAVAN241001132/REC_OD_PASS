import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  Image as ImageIcon,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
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
  fetchDepartments,
  fetchOdApplications,
  fetchStudentsList,
} from '@/services/passproofService';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { RevokeOdDialog } from '@/components/shared/RevokeOdDialog';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import type { OdApplication } from '@/types/domain';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { compareStudentAttendanceOrder, extractErrorMessage, getISTParts } from '@/lib/utils';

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
        <PageHeaderBanner
          title="Event Management Centre"
          description="Create events, manage participants, and coordinate group & retrospective OD approvals."
          roleLabel="Event Head Portal"
          icon={Sparkles}
          variant="dashboard"
          metrics={[{ label: 'Active Events', value: events.length }]}
        />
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
            pendingCount={(odsQuery.data ?? []).filter((o) => o.status === 'pending_event_head').length}
            primaryEmphasis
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
            title="Approved Event ODs"
            description="View HOD-approved event passes and revoke if needed."
            icon={ShieldCheck}
            to="/event-head/approved"
            count={eventOds.filter((o) => o.status === 'hod_approved').length}
            countLabel="approved"
          />
          <FeatureCard
            title="Revoked Event Passes"
            description="Review revoked event passes and reasons."
            icon={ShieldAlert}
            to="/event-head/revoked"
            count={eventOds.filter((o) => o.status === 'revoked').length}
            countLabel="revoked"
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
  const [eventType, setEventType] = useState('Technical Symposium');
  const [clubName, setClubName] = useState('');
  const [organizer, setOrganizer] = useState('Rajalakshmi Engineering College');
  const [venue, setVenue] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('16:00');
  const [regDeadlineDate, setRegDeadlineDate] = useState(todayIST);
  const [regDeadlineTime, setRegDeadlineTime] = useState('17:00');
  const [maxCapacity, setMaxCapacity] = useState('');
  const [instructions, setInstructions] = useState('');
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterPreview, setPosterPreview] = useState<string | null>(null);
  const [publishNow, setPublishNow] = useState(true);
  const [departmentId, setDepartmentId] = useState('');
  const [saving, setSaving] = useState(false);

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const categoriesQuery = useQuery({
    queryKey: ['od-categories-active'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data } = await supabase
        .from('od_categories')
        .select('name')
        .eq('is_active', true)
        .order('display_order');
      return data ?? [];
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (endDate < startDate) {
      toast.error('Event end date cannot precede start date.');
      return;
    }
    if (regDeadlineDate > endDate) {
      toast.error('Registration deadline must be on or before the event end date.');
      return;
    }
    setSaving(true);
    try {
      const { data: ay } = await supabase
        .from('academic_years')
        .select('id')
        .eq('is_current', true)
        .limit(1)
        .maybeSingle();

      if (!ay?.id) throw new Error('No current academic year configured.');

      let posterPath: string | null = null;
      if (posterFile) {
        const ext = posterFile.name.split('.').pop()?.toLowerCase() || 'png';
        const storagePath = `posters/${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from('event-posters')
          .upload(storagePath, posterFile, { upsert: true });
        if (uploadErr) throw uploadErr;
        posterPath = storagePath;
      }

      const { data: created, error } = await supabase
        .from('events')
        .insert({
          event_name: eventName.trim(),
          event_type: eventType,
          category: eventType,
          club_name: clubName.trim() || null,
          poster_path: posterPath,
          organizer: organizer.trim(),
          venue: venue.trim(),
          description: description.trim(),
          start_date: startDate,
          end_date: endDate,
          start_time: startTime,
          end_time: endTime,
          registration_deadline_date: regDeadlineDate,
          registration_deadline_time: regDeadlineTime,
          max_capacity: maxCapacity ? Number(maxCapacity) : null,
          additional_instructions: instructions.trim() || null,
          event_head_id: user.id,
          department_id: departmentId,
          academic_year_id: ay.id,
          status: publishNow ? 'registration_open' : 'draft',
        })
        .select('id')
        .single();

      if (error || !created) throw error ?? new Error('Failed to create event');
      toast.success(
        publishNow
          ? 'Event published for student registration.'
          : 'Event saved as draft.',
      );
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
            required
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low p-3 text-sm"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label htmlFor="ev-cat">Event Category</Label>
            <select
              id="ev-cat"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
            >
              {(categoriesQuery.data && categoriesQuery.data.length > 0
                ? categoriesQuery.data.map((c) => c.name)
                : ['Technical Symposium', 'Hackathon', 'Workshop', 'Seminar', 'Conference', 'Other']
              ).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-org">Organizer</Label>
            <Input
              id="ev-org"
              required
              value={organizer}
              onChange={(e) => setOrganizer(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-cap">Max Capacity (Optional)</Label>
            <Input
              id="ev-cap"
              type="number"
              min={1}
              placeholder="Unlimited"
              value={maxCapacity}
              onChange={(e) => setMaxCapacity(e.target.value)}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="ev-reg-date">Registration Deadline Date</Label>
            <Input
              id="ev-reg-date"
              type="date"
              required
              value={regDeadlineDate}
              onChange={(e) => setRegDeadlineDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-reg-time">Registration Deadline Time</Label>
            <Input
              id="ev-reg-time"
              type="time"
              required
              value={regDeadlineTime}
              onChange={(e) => setRegDeadlineTime(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ev-inst">Additional Instructions (Optional)</Label>
          <Input
            id="ev-inst"
            placeholder="Dress code, reporting time, laptop requirement..."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-border-subtle bg-surface-container-low p-3.5">
          <div className="space-y-1">
            <Label htmlFor="ev-club">Club / Association Name (Optional)</Label>
            <Input
              id="ev-club"
              placeholder="e.g., IEEE Student Branch, Coding Club"
              value={clubName}
              onChange={(e) => setClubName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-poster">Event Poster (Optional)</Label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-white px-3 py-2 text-xs font-semibold text-primary hover:bg-[#F3E8FA]">
                <Upload className="h-3.5 w-3.5" />
                <span>{posterFile ? 'Replace Poster' : 'Upload Poster'}</span>
                <input
                  id="ev-poster"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setPosterFile(f);
                    if (f) {
                      const reader = new FileReader();
                      reader.onload = () => setPosterPreview(String(reader.result || ''));
                      reader.readAsDataURL(f);
                    } else {
                      setPosterPreview(null);
                    }
                  }}
                />
              </label>
              {posterFile && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPosterFile(null);
                    setPosterPreview(null);
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
            {posterPreview && (
              <img
                src={posterPreview}
                alt="Event poster preview"
                className="mt-2 h-24 w-auto rounded-lg border border-border-subtle object-cover"
              />
            )}
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-xs font-bold text-primary cursor-pointer">
          <input
            type="checkbox"
            checked={publishNow}
            onChange={(e) => setPublishNow(e.target.checked)}
            className="h-4 w-4 accent-[#681B91]"
          />
          <span>Publish immediately for student registration</span>
        </label>
        <Button type="submit" size="lg" className="w-full" disabled={saving}>
          {saving ? 'Saving...' : publishNow ? 'Publish Event & Open Registration' : 'Save Draft Event'}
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
  const [participantFilter, setParticipantFilter] = useState<'all' | 'active' | 'withdrawn' | 'self' | 'assigned' | 'cancelled'>('all');
  const [selectedToAdd, setSelectedToAdd] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [conflictDialog, setConflictDialog] = useState<{
    addedCount: number;
    conflicts: Array<{ student_id: string; student_name?: string; roll_no?: string; conflict_reason?: string }>;
  } | null>(null);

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

  const existingIds = new Set(
    (participantsQuery.data ?? [])
      .filter((p) => (p.registration_status ?? 'registered') === 'registered')
      .map((p) => p.student_id),
  );
  const filteredRoster = (participantsQuery.data ?? [])
    .filter((p) => {
      const regStatus = p.registration_status ?? 'registered';
      if (participantFilter === 'active') return regStatus === 'registered';
      if (participantFilter === 'withdrawn') return regStatus === 'withdrawn';
      if (participantFilter === 'cancelled') return regStatus === 'cancelled';
      if (participantFilter === 'self') return p.registration_source !== 'event_head_added';
      if (participantFilter === 'assigned') return p.registration_source === 'event_head_added';
      return true;
    })
    .sort((a, b) => {
      const sa = a.students as { roll_no?: string } | null;
      const sb = b.students as { roll_no?: string } | null;
      return compareStudentAttendanceOrder({ roll_no: sa?.roll_no }, { roll_no: sb?.roll_no });
    });
  const candidateStudents = (studentsQuery.data ?? [])
    .filter((s) => !existingIds.has(s.id))
    .filter((s) => {
      const q = search.trim().toLowerCase();
      return !q || s.roll_no.toLowerCase().includes(q) || s.full_name.toLowerCase().includes(q);
    })
    .sort(compareStudentAttendanceOrder)
    .slice(0, 25);

  const handleAddStudents = async (studentIds: string[]) => {
    if (studentIds.length === 0) return;
    setAdding(true);
    try {
      const { data, error } = await supabase.rpc('event_head_add_participants', {
        p_event_id: eventId!,
        p_student_ids: studentIds,
      });
      if (error) throw error;
      const res = (data ?? {}) as {
        added_count?: number;
        conflicts?: Array<{ student_id: string; student_name?: string; roll_no?: string; conflict_reason?: string }>;
      };
      const addedCount = res.added_count ?? 0;
      const conflicts = res.conflicts ?? [];
      if (addedCount > 0) {
        toast.success(`${addedCount} student(s) added to event roster.`);
      }
      if (conflicts.length > 0) {
        setConflictDialog({ addedCount, conflicts });
      }
      setSelectedToAdd({});
      await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (id: string) => {
    try {
      const { error } = await supabase.rpc('event_head_remove_participant', {
        p_participant_id: id,
      });
      if (error) throw error;
      toast.success('Participant removed.');
      await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleOpenPoster = async (posterPath: string) => {
    try {
      const { data, error } = await supabase.storage
        .from('event-posters')
        .createSignedUrl(posterPath, 300);
      if (error || !data?.signedUrl) throw error ?? new Error('Unable to load poster');
      setPosterUrl(data.signedUrl);
    } catch (err) {
      toast.error(extractErrorMessage(err));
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
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="lavender">{ev.status.toUpperCase()}</Badge>
                {ev.club_name && <Badge variant="gold">{ev.club_name}</Badge>}
              </div>
              <h2 className="text-base font-bold text-primary mt-1">{ev.event_name}</h2>
              <p className="text-xs text-text-muted">
                <Calendar className="h-3.5 w-3.5 inline mr-1" />
                {ev.start_date} – {ev.end_date} • {ev.venue}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {ev.poster_path && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleOpenPoster(ev.poster_path)}
                >
                  <ImageIcon className="mr-1 h-3.5 w-3.5" />
                  View Poster
                </Button>
              )}
              {ev.status === 'draft' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const { error } = await supabase
                      .from('events')
                      .update({ status: 'registration_open' })
                      .eq('id', ev.id);
                    if (error) toast.error(extractErrorMessage(error));
                    else {
                      toast.success('Event published for student registration.');
                      void queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
                    }
                  }}
                >
                  Publish Event
                </Button>
              )}
              {['registration_open', 'registration_closed', 'submission_revoked', 'published', 'draft'].includes(
                ev.status,
              ) && (
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={async () => {
                      setSubmitting(true);
                      try {
                        const { data, error } = await supabase.rpc('event_head_submit_consolidated_od', {
                          p_event_id: ev.id,
                        });
                        if (error) throw error;
                        const res = data as { participant_count?: number };
                        toast.success(
                          `Consolidated Event OD submitted to HOD (${res?.participant_count ?? 0} participants).`,
                        );
                        await queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
                        await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
                      } catch (err) {
                        toast.error(extractErrorMessage(err));
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                  >
                    <Send className="h-4 w-4" />
                    {submitting ? 'Submitting...' : 'Submit Consolidated Event OD to HOD'}
                  </Button>
                )}
              {ev.status === 'pending_hod' && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={submitting}
                  onClick={async () => {
                    const reason = window.prompt(
                      'Enter mandatory revocation reason (min 5 characters):',
                    );
                    if (!reason || reason.trim().length < 5) {
                      toast.error('Revocation cancelled: reason must be at least 5 characters.');
                      return;
                    }
                    setSubmitting(true);
                    try {
                      const { error } = await supabase.rpc('event_head_revoke_submission', {
                        p_event_id: ev.id,
                        p_reason: reason.trim(),
                      });
                      if (error) throw error;
                      toast.success('Submission revoked and returned to editable state.');
                      await queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
                    } catch (err) {
                      toast.error(extractErrorMessage(err));
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                >
                  Revoke OD Submission
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  exportRecordsToCsv(
                    `event_participants_${ev.event_name.replace(/\s+/g, '_')}.csv`,
                    (participantsQuery.data ?? []).map((p) => {
                      const st = p.students as { roll_no?: string; full_name?: string } | null;
                      return {
                        roll_no: st?.roll_no ?? '',
                        student_name: st?.full_name ?? '',
                        registration_status: p.registration_status ?? 'registered',
                        od_status: p.status ?? '',
                      };
                    }),
                  )
                }
              >
                Export Participants CSV
              </Button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Add Participants */}
          <section className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-primary flex items-center gap-2">
                <Users className="h-4 w-4" />
                Add Participating Students
              </h3>
              {Object.values(selectedToAdd).filter(Boolean).length > 0 && (
                <Button
                  size="sm"
                  disabled={adding}
                  onClick={() =>
                    void handleAddStudents(
                      Object.entries(selectedToAdd)
                        .filter(([, v]) => v)
                        .map(([id]) => id),
                    )
                  }
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add Selected ({Object.values(selectedToAdd).filter(Boolean).length})
                </Button>
              )}
            </div>
            <Input
              placeholder="Search student by Roll No or Name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="divide-y divide-surface-container max-h-80 overflow-y-auto">
              {candidateStudents.map((st) => (
                <div key={st.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedToAdd[st.id])}
                      onChange={(e) =>
                        setSelectedToAdd((prev) => ({ ...prev, [st.id]: e.target.checked }))
                      }
                      className="h-4 w-4 accent-[#681B91]"
                    />
                    <div className="min-w-0">
                      <p className="font-bold text-text-primary truncate">{st.full_name}</p>
                      <p className="text-text-muted truncate">
                        {st.roll_no} • {st.department_name}
                      </p>
                    </div>
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={adding}
                    onClick={() => void handleAddStudents([st.id])}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </div>
              ))}
            </div>
          </section>

          {/* Current Roster */}
          <section className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-primary">
                Event Roster &amp; History ({filteredRoster.length} / {(participantsQuery.data ?? []).length})
              </h3>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['active', 'Active'],
                  ['self', 'Self Registered'],
                  ['assigned', 'Event Head Assigned'],
                  ['withdrawn', 'Withdrawn'],
                  ['cancelled', 'Cancelled'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setParticipantFilter(k)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    participantFilter === k
                      ? 'bg-[#681B91] text-white'
                      : 'bg-surface-container-low text-text-muted hover:bg-[#F3E8FA]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {filteredRoster.length === 0 ? (
              <p className="text-xs text-text-muted">No participants match this filter.</p>
            ) : (
              <div className="divide-y divide-surface-container max-h-80 overflow-y-auto">
                {filteredRoster.map((p) => {
                  const st = p.students as {
                    full_name?: string;
                    roll_no?: string;
                    departments?: { name?: string };
                  } | null;
                  const regStatus = p.registration_status ?? 'registered';
                  const sourceLabel =
                    p.registration_source === 'event_head_added'
                      ? 'Event Head Assigned'
                      : 'Self Registered';
                  return (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-text-primary">
                          {st?.full_name} ({st?.roll_no})
                        </p>
                        <p className="text-text-muted">{st?.departments?.name}</p>
                        <p className="text-[10px] text-text-muted">
                          {p.registered_at ? `Registered: ${new Date(p.registered_at).toLocaleString('en-IN')}` : ''}
                          {p.withdrawn_at ? ` • Withdrawn: ${new Date(p.withdrawn_at).toLocaleString('en-IN')}` : ''}
                          {p.cancelled_at ? ` • Cancelled: ${new Date(p.cancelled_at).toLocaleString('en-IN')}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <Badge variant={p.registration_source === 'event_head_added' ? 'gold' : 'muted'}>
                          {sourceLabel}
                        </Badge>
                        <Badge
                          variant={
                            regStatus === 'registered'
                              ? 'approved'
                              : regStatus === 'withdrawn' || regStatus === 'cancelled'
                                ? 'rejected'
                                : 'lavender'
                          }
                        >
                          {regStatus}
                        </Badge>
                        {regStatus === 'registered' && (
                          <button
                            type="button"
                            onClick={() => void handleRemove(p.id)}
                            title="Cancel registration"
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

        <Dialog open={Boolean(posterUrl)} onOpenChange={(o) => !o && setPosterUrl(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{ev?.event_name} — Event Poster</DialogTitle>
            </DialogHeader>
            {posterUrl && (
              <img
                src={posterUrl}
                alt={ev?.event_name || 'Event poster'}
                className="w-full max-h-[70vh] rounded-lg object-contain bg-surface-container-low"
              />
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(conflictDialog)} onOpenChange={(o) => !o && setConflictDialog(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-[#B78103]">
                <AlertTriangle className="h-5 w-5" />
                Schedule Conflict Detected
              </DialogTitle>
              <DialogDescription>
                {conflictDialog?.addedCount ?? 0} eligible student(s) were added.{' '}
                {conflictDialog?.conflicts.length ?? 0} student(s) could not be added due to overlapping OD/event schedules:
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {(conflictDialog?.conflicts ?? []).map((c, idx) => (
                <div
                  key={`${c.student_id}-${idx}`}
                  className="rounded-lg border border-[#FFE082] bg-[#FFF8E1] p-2.5 text-xs"
                >
                  <p className="font-bold text-text-primary">
                    {c.student_name || 'Student'} {c.roll_no ? `(${c.roll_no})` : ''}
                  </p>
                  <p className="text-[#795900]">
                    {c.conflict_reason || 'Overlapping event or approved OD schedule'}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <Button onClick={() => setConflictDialog(null)}>Understood</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

export function EventTrackingPage() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['eh-tracking'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const eventOds = useMemo(
    () => (odsQuery.data ?? []).filter((o) => o.od_type === 'event'),
    [odsQuery.data],
  );
  const filtered = useMemo(() => applyOdFilters(eventOds, filters), [eventOds, filters]);

  return (
    <AppShell
      title="Event OD Approval Tracking"
      breadcrumbs={[{ label: 'Event Head', to: '/event-head/dashboard' }, { label: 'Tracking' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment
          showStatus
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard title="No submitted event ODs" description="Submit an event roster to track per-student approvals." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard
                key={od.id}
                od={od}
                actions={
                  od.status === 'hod_approved' ? (
                    <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Revoke Pass
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ResponsiveCardGrid>
        )}

        <RevokeOdDialog
          od={revokeTarget}
          actingRole="event_head"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['eh-tracking'] });
            await queryClient.invalidateQueries({ queryKey: ['eh-ods'] });
          }}
        />
      </div>
    </AppShell>
  );
}

export function EventHeadRecordsPage({
  mode,
}: {
  mode: 'approved' | 'rejected' | 'revoked';
}) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['eh-records', mode],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const scoped = useMemo(() => {
    const eventOds = (odsQuery.data ?? []).filter((o) => o.od_type === 'event');
    if (mode === 'approved') return eventOds.filter((o) => o.status === 'hod_approved');
    if (mode === 'rejected') return eventOds.filter((o) => o.status === 'rejected');
    return eventOds.filter((o) => o.status === 'revoked');
  }, [odsQuery.data, mode]);

  const filtered = useMemo(() => applyOdFilters(scoped, filters), [scoped, filters]);
  const title =
    mode === 'approved'
      ? 'Approved Event ODs'
      : mode === 'rejected'
        ? 'Rejected Event ODs'
        : 'Revoked Event Passes';

  return (
    <AppShell
      title={title}
      breadcrumbs={[{ label: 'Event Head', to: '/event-head/dashboard' }, { label: title }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard title={`No ${mode} event records`} description="No event OD records match your filters." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard
                key={od.id}
                od={od}
                actions={
                  mode === 'approved' && od.status === 'hod_approved' ? (
                    <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Revoke Pass
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ResponsiveCardGrid>
        )}

        <RevokeOdDialog
          od={revokeTarget}
          actingRole="event_head"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['eh-records'] });
            await queryClient.invalidateQueries({ queryKey: ['eh-ods'] });
          }}
        />
      </div>
    </AppShell>
  );
}

export function EventHeadRetrospectivePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const prb = useProofReviewAndBulk(user?.id, 'event_head');

  const odsQuery = useQuery({
    queryKey: ['eh-retrospective-ods'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications({ statuses: ['pending_event_head'] }),
  });

  const pendingList = useMemo(() => odsQuery.data ?? [], [odsQuery.data]);
  const reviewedMap = useMemo(
    () => Object.fromEntries(pendingList.map((o) => [o.id, prb.isProofViewed(o)])),
    [pendingList, prb],
  );
  const filteredList = useMemo(
    () => applyOdFilters(pendingList, filters, reviewedMap),
    [pendingList, filters, reviewedMap],
  );
  const selectedList = filteredList.filter((o) => prb.selectedIds[o.id]);

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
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
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredList.length}
          showDepartment
          showProofStatus
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filteredList.length === 0 ? (
          <EmptyStateCard
            title="No pending Retrospective ODs"
            description="No post-event attendance claims match your current filters."
          />
        ) : (
          <>
            <BulkApprovalBar
              selectedCount={selectedList.length}
              filteredCount={filteredList.length}
              eligibleSelectedCount={selectedList.filter((o) => prb.isProofViewed(o)).length}
              eligibleFilteredCount={filteredList.filter((o) => prb.isProofViewed(o)).length}
              allPageSelected={filteredList.length > 0 && filteredList.every((o) => prb.selectedIds[o.id])}
              onSelectAllPage={(c) => prb.selectAllPage(filteredList, c)}
              onSelectAllFiltered={() => prb.selectAllFiltered(filteredList)}
              onClearSelection={prb.clearSelection}
              candidates={filteredList}
              isProofViewed={prb.isProofViewed}
              isEventHead
              busy={prb.bulkBusy}
              actionLabel="Verify Attendance"
              onApproveSelected={async () => {
                const res = await prb.runBulkApprove(selectedList, 'Attendance verified in bulk by Event Head');
                await queryClient.invalidateQueries({ queryKey: ['eh-retrospective-ods'] });
                return res;
              }}
              onApproveAllFiltered={async () => {
                const res = await prb.runBulkApprove(filteredList, 'Attendance verified in bulk by Event Head');
                await queryClient.invalidateQueries({ queryKey: ['eh-retrospective-ods'] });
                return res;
              }}
              onIntelligentApprove={async (ids, opts) => {
                const res = await prb.runIntelligentBulkApprove(ids, opts);
                await queryClient.invalidateQueries({ queryKey: ['eh-retrospective-ods'] });
                return res;
              }}
            />
            <ResponsiveCardGrid variant="detail">
              {filteredList.map((od) => (
                <ApprovalRequestCard
                  key={od.id}
                  od={od}
                  mode="event_head"
                  proofViewed={prb.isProofViewed(od)}
                  selectable
                  selected={Boolean(prb.selectedIds[od.id])}
                  onSelectChange={(c) => prb.toggleSelect(od.id, c)}
                  busy={busyId === od.id || prb.bulkBusy}
                  onViewProof={() => handleViewProof(od)}
                  onApprove={() => handleVerify(od)}
                  onReject={() => setRejectTarget(od)}
                />
              ))}
            </ResponsiveCardGrid>
          </>
        )}

        <ProofDocumentViewer
          open={prb.viewerState.open}
          onOpenChange={prb.setViewerOpen}
          fileName={prb.viewerState.fileName}
          mimeType={prb.viewerState.mimeType}
          url={prb.viewerState.url}
          onViewed={() => void prb.handleViewerViewed()}
        />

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
