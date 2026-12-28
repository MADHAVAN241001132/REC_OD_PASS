import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Download,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { ReasonInputModal } from '@/components/shared/ThemedModals';
import { useAuth } from '@/contexts/AuthContext';
import { setGlobalLoader } from '@/components/shared/RecLoader';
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
} from '@/services/passproofService';
import {
  getAuthorityCardInfo,
  isApprovedByAuthority,
  isRejectedByAuthority,
} from '@/utils/authorityRecords';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { FileUploadCard } from '@/components/shared/FileUploadCard';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { RevokeOdDialog } from '@/components/shared/RevokeOdDialog';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import { exportEventRosterExcel, exportEventRosterPdf } from '@/utils/eventRosterExport';
import type { OdApplication } from '@/types/domain';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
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
    <AppShell title="Event Head Dashboard" hideAutoHeader>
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
  const { eventId: editEventId } = useParams();
  const isEditing = Boolean(editEventId);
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
  const [existingPosterPath, setExistingPosterPath] = useState<string | null>(null);
  const [removeExistingPoster, setRemoveExistingPoster] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [publishNow, setPublishNow] = useState(true);
  const [departmentId, setDepartmentId] = useState('');
  const [saving, setSaving] = useState(false);

  const editEventQuery = useQuery({
    queryKey: ['edit-event-detail', editEventId],
    enabled: Boolean(editEventId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.from('events').select('*').eq('id', editEventId!).single();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    const ev = editEventQuery.data;
    if (!ev) return;
    setEventName(ev.event_name || '');
    setEventType(ev.category || ev.event_type || 'Technical Symposium');
    setClubName(ev.club_name || '');
    setOrganizer(ev.organizer || 'Rajalakshmi Engineering College');
    setVenue(ev.venue || '');
    setDescription(ev.description || '');
    setStartDate(ev.start_date || todayIST);
    setEndDate(ev.end_date || todayIST);
    setStartTime((ev.start_time || '09:00').slice(0, 5));
    setEndTime((ev.end_time || '16:00').slice(0, 5));
    setRegDeadlineDate(ev.registration_deadline_date || ev.start_date || todayIST);
    setRegDeadlineTime((ev.registration_deadline_time || '17:00').slice(0, 5));
    setMaxCapacity(ev.max_capacity ? String(ev.max_capacity) : '');
    setInstructions(ev.additional_instructions || '');
    setDepartmentId(ev.department_id || '');
    setExistingPosterPath(ev.poster_path || null);
    setPublishNow(ev.status !== 'draft');
  }, [editEventQuery.data, todayIST]);

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const itDept = (deptsQuery.data ?? []).find((d) => d.code === 'IT');
  useEffect(() => {
    if (!departmentId && itDept?.id) setDepartmentId(itDept.id);
  }, [departmentId, itDept?.id]);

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
    if (!user || saving) return;
    if (endDate < startDate || (endDate === startDate && endTime <= startTime)) {
      toast.error('Event end date/time must be after start date/time.');
      return;
    }
    if (regDeadlineDate > endDate) {
      toast.error('Registration deadline must be on or before the event end date.');
      return;
    }
    setSaving(true);
    try {
      let posterPath: string | null | undefined = undefined;
      if (posterFile) {
        const ext = posterFile.name.split('.').pop()?.toLowerCase() || 'png';
        const storagePath = `posters/${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from('event-posters')
          .upload(storagePath, posterFile, { upsert: true });
        if (uploadErr) throw uploadErr;
        posterPath = storagePath;
      } else if (removeExistingPoster) {
        posterPath = null;
      }

      if (isEditing && editEventId) {
        const payload: Record<string, unknown> = {
          event_name: eventName.trim(),
          category: eventType,
          club_name: clubName.trim(),
          organizer: organizer.trim(),
          venue: venue.trim(),
          description: description.trim(),
          start_date: startDate,
          end_date: endDate,
          start_time: startTime,
          end_time: endTime,
          registration_deadline_date: regDeadlineDate,
          registration_deadline_time: regDeadlineTime,
          max_capacity: maxCapacity ? Number(maxCapacity) : '',
          additional_instructions: instructions.trim(),
          publish_now: publishNow,
        };
        if (posterPath !== undefined) payload.poster_path = posterPath;

        const { error } = await supabase.rpc('event_head_update_event', {
          p_event_id: editEventId,
          p_payload: payload,
        });
        if (error) throw error;
        toast.success('Event updated successfully.');
        await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
        await queryClient.invalidateQueries({ queryKey: ['event-detail', editEventId] });
        navigate(`/event-head/events/${editEventId}`);
        return;
      }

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
          category: eventType,
          club_name: clubName.trim() || null,
          poster_path: posterPath ?? null,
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
          department_id: departmentId || itDept?.id,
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
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-container-low p-4">
          <div className="space-y-1">
            <Label htmlFor="ev-club">Club / Association Name (Optional)</Label>
            <Input
              id="ev-club"
              placeholder="e.g., IEEE Student Branch, Coding Club"
              value={clubName}
              onChange={(e) => setClubName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Event Poster (Optional)</Label>
            <FileUploadCard
              label={posterFile ? 'Selected Event Poster' : existingPosterPath && !removeExistingPoster ? 'Existing Poster Attached (Upload to Replace)' : 'Drag & drop or select event poster'}
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              maxSizeBytes={10 * 1024 * 1024}
              file={posterFile}
              onFileSelect={(f) => {
                setPosterFile(f);
                if (f) setRemoveExistingPoster(false);
              }}
              helperText="PNG, JPG, or WEBP up to 10 MB"
            />
            {existingPosterPath && !posterFile && !removeExistingPoster && (
              <div className="flex items-center justify-between rounded-lg bg-white border border-border-subtle px-3 py-2 text-xs">
                <span className="truncate font-medium text-text-primary">Existing poster saved</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-status-rejected h-7"
                  onClick={() => setRemoveExistingPoster(true)}
                >
                  Remove Existing Poster
                </Button>
              </div>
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
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setPreviewOpen(true)}>
            <Eye className="h-4 w-4" />
            Preview Event
          </Button>
          <Button type="submit" size="lg" className="flex-1" disabled={saving}>
            {saving ? 'Saving...' : isEditing ? 'Save Event Changes' : publishNow ? 'Publish Event & Open Registration' : 'Save Draft Event'}
          </Button>
        </div>
      </form>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{eventName || 'Event Preview'}</DialogTitle>
            <DialogDescription>{eventType} {clubName ? `• ${clubName}` : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            <p><strong>Organizer:</strong> {organizer}</p>
            <p><strong>Venue:</strong> {venue || 'TBD'}</p>
            <p><strong>Schedule:</strong> {startDate} to {endDate} ({startTime} – {endTime})</p>
            <p><strong>Registration Deadline:</strong> {regDeadlineDate} {regDeadlineTime}</p>
            <p><strong>Max Capacity:</strong> {maxCapacity || 'Unlimited'}</p>
            {instructions && <p><strong>Instructions:</strong> {instructions}</p>}
            {description && <p className="text-text-muted whitespace-pre-wrap pt-1">{description}</p>}
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export function MyEventsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFacultyPortal = location.pathname.startsWith('/faculty');
  const eventsBase = isFacultyPortal ? '/faculty/events' : '/event-head/events';
  const createPath = isFacultyPortal ? '/faculty/events/create' : '/event-head/create';
  const trackingPath = isFacultyPortal ? '/faculty/events/tracking' : '/event-head/tracking';
  const portalDash = isFacultyPortal ? '/faculty/dashboard' : '/event-head/dashboard';
  const portalLabel = isFacultyPortal ? 'Faculty' : 'Event Head';
  const [lifecycleTab, setLifecycleTab] = useState<'all' | 'draft' | 'upcoming' | 'ongoing' | 'completed' | 'cancelled'>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'upcoming' | 'name'>('newest');
  const { dateStr: todayIST } = getISTParts();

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

  const getLifecycle = (ev: { status?: string; start_date: string; end_date: string }) => {
    if (ev.status === 'draft') return 'draft';
    if (ev.status === 'cancelled') return 'cancelled';
    if (ev.end_date < todayIST) return 'completed';
    if (ev.start_date <= todayIST && ev.end_date >= todayIST) return 'ongoing';
    return 'upcoming';
  };

  const allEvents = eventsQuery.data ?? [];
  const counts = useMemo(() => {
    const c = { all: allEvents.length, draft: 0, upcoming: 0, ongoing: 0, completed: 0, cancelled: 0 };
    for (const ev of allEvents) c[getLifecycle(ev)]++;
    return c;
  }, [allEvents, todayIST]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEvents
      .filter((ev) => {
        if (lifecycleTab !== 'all' && getLifecycle(ev) !== lifecycleTab) return false;
        if (!q) return true;
        return (
          ev.event_name.toLowerCase().includes(q) ||
          (ev.club_name ?? '').toLowerCase().includes(q) ||
          (ev.organizer ?? '').toLowerCase().includes(q) ||
          (ev.venue ?? '').toLowerCase().includes(q) ||
          (ev.category ?? ev.event_type ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.event_name.localeCompare(b.event_name);
        if (sortBy === 'upcoming') return a.start_date.localeCompare(b.start_date);
        return (b.created_at ?? '').localeCompare(a.created_at ?? '');
      });
  }, [allEvents, lifecycleTab, search, sortBy, todayIST]);

  return (
    <AppShell
      title="My Events"
      breadcrumbs={[{ label: portalLabel, to: portalDash }, { label: 'My Events' }]}
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-border/70 bg-white p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'upcoming', 'ongoing', 'completed', 'draft', 'cancelled'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setLifecycleTab(t)}
                className={`rounded-full px-3 py-1 text-xs font-bold transition ${lifecycleTab === t ? 'bg-primary text-white' : 'bg-surface-subtle text-text-muted'
                  }`}
              >
                {t.toUpperCase()} ({counts[t]})
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events by name, club, organizer, venue..."
              className="sm:col-span-2"
            />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'newest' | 'upcoming' | 'name')}
              className="rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="newest">Sort: Newest Created</option>
              <option value="upcoming">Sort: Upcoming Date</option>
              <option value="name">Sort: Event Name A–Z</option>
            </select>
          </div>
        </div>

        {eventsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filteredEvents.length === 0 ? (
          <EmptyStateCard
            title="No matching events"
            description="Create an event or clear filters to view your events."
            actionLabel="Create Event"
            onAction={() => navigate(createPath)}
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filteredEvents.map((ev) => (
              <EventCard
                key={ev.id}
                event={{
                  ...ev,
                  organizer: ev.creator_name
                    ? `Created by: ${ev.creator_name}${ev.creator_designation ? ` (${ev.creator_designation})` : ''}`
                    : ev.organizer,
                }}
                onManage={() => navigate(`${eventsBase}/${ev.id}`)}
                actions={
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`${eventsBase}/${ev.id}/edit`)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit Event
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(trackingPath)}
                    >
                      Track OD
                    </Button>
                  </div>
                }
              />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function ManageEventParticipantsPage() {
  const { eventId } = useParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [participantFilter, setParticipantFilter] = useState<'all' | 'active' | 'withdrawn' | 'self' | 'assigned' | 'cancelled'>('all');
  const [selectedToAdd, setSelectedToAdd] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');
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
    queryKey: ['event-eligible-students', eventId],
    enabled: Boolean(eventId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_event_eligible_students', {
        p_event_id: eventId!,
      });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        full_name: string;
        roll_no: string;
        register_no: string;
        year_of_study: number;
        section: string;
        department_id: string;
        department_name: string;
        semester_number: number | null;
        semester_label: string | null;
        academic_year_label: string | null;
      }>;
    },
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
    .filter((p) => {
      const q = rosterSearch.trim().toLowerCase();
      if (!q) return true;
      const st = p.students as { full_name?: string; roll_no?: string } | null;
      return (
        (st?.full_name ?? '').toLowerCase().includes(q) ||
        (st?.roll_no ?? '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const sa = a.students as { roll_no?: string; full_name?: string } | null;
      const sb = b.students as { roll_no?: string; full_name?: string } | null;
      return compareStudentAttendanceOrder(
        { roll_no: sa?.roll_no, full_name: sa?.full_name },
        { roll_no: sb?.roll_no, full_name: sb?.full_name },
      );
    });
  const availableYears = Array.from(new Set((studentsQuery.data ?? []).map((s) => s.year_of_study).filter(Boolean))).sort((a, b) => a - b);
  const availableSemesters = Array.from(new Set((studentsQuery.data ?? []).map((s) => s.semester_number).filter((v): v is number => v !== null))).sort((a, b) => a - b);
  const availableSections = Array.from(new Set((studentsQuery.data ?? []).map((s) => s.section).filter(Boolean))).sort();

  const allFilteredCandidates = (studentsQuery.data ?? [])
    .filter((s) => !existingIds.has(s.id))
    .filter((s) => (!yearFilter || String(s.year_of_study) === yearFilter))
    .filter((s) => (!semesterFilter || String(s.semester_number ?? '') === semesterFilter))
    .filter((s) => (!sectionFilter || s.section === sectionFilter))
    .filter((s) => {
      const q = search.trim().toLowerCase();
      return (
        !q ||
        s.roll_no.toLowerCase().includes(q) ||
        (s.register_no ?? '').toLowerCase().includes(q) ||
        s.full_name.toLowerCase().includes(q)
      );
    })
    .sort(compareStudentAttendanceOrder);
  const candidateStudents = allFilteredCandidates.slice(0, 60);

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
  const isFacRoute = window.location.pathname.startsWith('/faculty');

  return (
    <AppShell
      title={ev ? `Manage: ${ev.event_name}` : 'Manage Event Participants'}
      breadcrumbs={[
        { label: isFacRoute ? 'Faculty' : 'Event Head', to: isFacRoute ? '/faculty/dashboard' : '/event-head/dashboard' },
        { label: 'My Events', to: isFacRoute ? '/faculty/events' : '/event-head/events' },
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
                      setGlobalLoader(true, 'Submitting Event OD to AHOD...', 'Validating active participants and routing to AHOD');
                      try {
                        const { data, error } = await supabase.rpc('submit_event_od_participants', {
                          p_event_id: ev.id,
                        });
                        if (error) throw error;
                        const res = data as { participant_count?: number; submitted?: number };
                        const count = res?.participant_count ?? res?.submitted ?? 0;
                        toast.success(
                          `Event OD submitted to AHOD for review (${count} participant${count === 1 ? '' : 's'}).`,
                        );
                        await queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
                        await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
                        await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
                      } catch (err) {
                        toast.error(extractErrorMessage(err));
                      } finally {
                        setGlobalLoader(false);
                        setSubmitting(false);
                      }
                    }}
                  >
                    <Send className="h-4 w-4" />
                    {submitting ? 'Submitting...' : 'Submit Event OD to AHOD'}
                  </Button>
                )}
              {ev.status === 'pending_ahod' && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={submitting}
                  onClick={() => setRevokeModalOpen(true)}
                >
                  Withdraw OD Submission
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setExportModalOpen(true)}
              >
                <Download className="h-3.5 w-3.5" />
                Export Participants ({filteredRoster.length})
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
              placeholder="Search student by Name, Register No, or Roll No..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2 text-xs"
              >
                <option value="">All Years</option>
                {availableYears.map((y) => (
                  <option key={y} value={String(y)}>
                    Year {y}
                  </option>
                ))}
              </select>
              <select
                value={semesterFilter}
                onChange={(e) => setSemesterFilter(e.target.value)}
                className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2 text-xs"
              >
                <option value="">All Semesters</option>
                {availableSemesters.map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Sem {sem}
                  </option>
                ))}
              </select>
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2 text-xs"
              >
                <option value="">All Sections</option>
                {availableSections.map((sec) => (
                  <option key={sec} value={sec}>
                    Sec {sec}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
              <span>
                Showing {candidateStudents.length} of {allFilteredCandidates.length} eligible student(s)
              </span>
              <div className="flex items-center gap-2">
                {allFilteredCandidates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      for (const st of allFilteredCandidates) next[st.id] = true;
                      setSelectedToAdd(next);
                    }}
                    className="font-bold text-[#681B91] hover:underline"
                  >
                    Select All Filtered ({allFilteredCandidates.length})
                  </button>
                )}
                {Object.values(selectedToAdd).some(Boolean) && (
                  <button
                    type="button"
                    onClick={() => setSelectedToAdd({})}
                    className="font-semibold text-text-muted hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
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
                        {st.register_no} • Sec {st.section} • Year {st.year_of_study}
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
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${participantFilter === k
                    ? 'bg-[#681B91] text-white'
                    : 'bg-surface-container-low text-text-muted hover:bg-[#F3E8FA]'
                    }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <Input
              placeholder="Search roster by name or register number..."
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
              className="h-9 text-xs"
            />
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

        <ReasonInputModal
          open={revokeModalOpen}
          onOpenChange={setRevokeModalOpen}
          title="Withdraw Event OD Submission"
          description="Withdraw eligible participant OD applications while pending AHOD review."
          contextLabel="Event Head Withdrawal"
          confirmLabel="Confirm Withdrawal"
          onSubmit={async (reason) => {
            if (!ev) return;
            const { error } = await supabase.rpc('event_head_revoke_submission', {
              p_event_id: ev.id,
              p_reason: reason,
            });
            if (error) throw error;
            toast.success('Submission withdrawn and returned to editable state.');
            await queryClient.invalidateQueries({ queryKey: ['event-detail', eventId] });
            await queryClient.invalidateQueries({ queryKey: ['event-participants', eventId] });
          }}
        />

        <Dialog open={exportModalOpen} onOpenChange={setExportModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Export Event Participants</DialogTitle>
              <DialogDescription>
                {ev?.event_name} — {filteredRoster.length} matching participant(s) in attendance order.
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={filteredRoster.length === 0}
                onClick={() => {
                  if (!ev) return;
                  const rows = filteredRoster.map((p, idx) => {
                    const st = p.students as { full_name?: string; roll_no?: string } | null;
                    return {
                      sno: idx + 1,
                      rollNo: st?.roll_no ?? '-',
                      registerNo: st?.roll_no ?? '-',
                      studentName: st?.full_name ?? '-',
                      year: 'III Year',
                      semester: 'Sem 5',
                      classSection: 'IT',
                      registrationMethod: p.registration_source === 'event_head_added' ? 'Event Head Assigned' : 'Self Registered',
                      registrationStatus: p.registration_status ?? 'registered',
                      registeredAt: p.registered_at ? new Date(p.registered_at).toLocaleString('en-IN') : '-',
                      odStatus: (p.status ?? 'registered').replace(/_/g, ' ').toUpperCase(),
                      approvalInfo: ev.status.replace(/_/g, ' ').toUpperCase(),
                    };
                  });
                  void exportEventRosterPdf({
                    event: ev,
                    eventHeadName: user?.full_name || 'Event Head',
                    appliedFilters: `Filter: ${participantFilter}${rosterSearch ? `, Search: ${rosterSearch}` : ''}`,
                    rows,
                  });
                  setExportModalOpen(false);
                }}
              >
                <FileText className="h-4 w-4" />
                PDF
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={filteredRoster.length === 0}
                onClick={() => {
                  if (!ev) return;
                  const rows = filteredRoster.map((p, idx) => {
                    const st = p.students as { full_name?: string; roll_no?: string } | null;
                    return {
                      sno: idx + 1,
                      rollNo: st?.roll_no ?? '-',
                      registerNo: st?.roll_no ?? '-',
                      studentName: st?.full_name ?? '-',
                      year: 'III Year',
                      semester: 'Sem 5',
                      classSection: 'IT',
                      registrationMethod: p.registration_source === 'event_head_added' ? 'Event Head Assigned' : 'Self Registered',
                      registrationStatus: p.registration_status ?? 'registered',
                      registeredAt: p.registered_at ? new Date(p.registered_at).toLocaleString('en-IN') : '-',
                      odStatus: (p.status ?? 'registered').replace(/_/g, ' ').toUpperCase(),
                      approvalInfo: ev.status.replace(/_/g, ' ').toUpperCase(),
                    };
                  });
                  void exportEventRosterExcel({
                    event: ev,
                    eventHeadName: user?.full_name || 'Event Head',
                    appliedFilters: `Filter: ${participantFilter}${rosterSearch ? `, Search: ${rosterSearch}` : ''}`,
                    rows,
                    approvalHistoryRows: rows.map((r) => ({
                      rollNo: r.rollNo,
                      studentName: r.studentName,
                      attempt: 'Latest',
                      action: r.odStatus,
                      actor: user?.full_name || 'Event Head',
                      role: 'Event Head',
                      timestamp: r.registeredAt,
                      remarks: r.approvalInfo,
                    })),
                  });
                  setExportModalOpen(false);
                }}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Excel
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={filteredRoster.length === 0}
                onClick={() => {
                  if (!ev) return;
                  exportRecordsToCsv(
                    `event_participants_${ev.event_name.replace(/\s+/g, '_')}.csv`,
                    filteredRoster.map((p) => {
                      const st = p.students as { roll_no?: string; full_name?: string } | null;
                      return {
                        roll_no: st?.roll_no ?? '',
                        student_name: st?.full_name ?? '',
                        registration_source: p.registration_source ?? 'self',
                        registration_status: p.registration_status ?? 'registered',
                        od_status: p.status ?? '',
                      };
                    }),
                  );
                  setExportModalOpen(false);
                }}
              >
                <Download className="h-4 w-4" />
                CSV
              </Button>
            </div>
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
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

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

  const groupedEvents = useMemo(() => {
    const map = new Map<
      string,
      {
        eventId: string;
        eventName: string;
        allAttempts: OdApplication[];
        latestByStudent: OdApplication[];
        withdrawnAttempts: number;
      }
    >();
    for (const od of filtered) {
      const key = od.event_id || od.event_or_activity_name;
      const g = map.get(key) ?? {
        eventId: key,
        eventName: od.event_or_activity_name,
        allAttempts: [],
        latestByStudent: [],
        withdrawnAttempts: 0,
      };
      g.allAttempts.push(od);
      map.set(key, g);
    }
    return Array.from(map.values()).map((g) => {
      const byStu = new Map<string, OdApplication>();
      let withdrawnCount = 0;
      const sorted = [...g.allAttempts].sort((a, b) =>
        (b.created_at ?? '').localeCompare(a.created_at ?? ''),
      );
      for (const od of sorted) {
        if (od.status === 'cancelled') withdrawnCount++;
        const existing = byStu.get(od.student_id);
        if (!existing || (existing.status === 'cancelled' && od.status !== 'cancelled')) {
          byStu.set(od.student_id, od);
        }
      }
      return {
        ...g,
        latestByStudent: Array.from(byStu.values()).sort((a, b) =>
          compareStudentAttendanceOrder(
            { roll_no: a.roll_no, full_name: a.student_name },
            { roll_no: b.roll_no, full_name: b.student_name },
          ),
        ),
        withdrawnAttempts: withdrawnCount,
      };
    });
  }, [filtered]);

  const isFacTrackRoute = window.location.pathname.startsWith('/faculty');

  return (
    <AppShell
      title="Event OD Approval Tracking"
      breadcrumbs={[
        { label: isFacTrackRoute ? 'Faculty' : 'Event Head', to: isFacTrackRoute ? '/faculty/dashboard' : '/event-head/dashboard' },
        { label: 'Tracking' },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          showStatus
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : groupedEvents.length === 0 ? (
          <EmptyStateCard title="No submitted event ODs" description="Submit an event roster to track per-event and per-student approvals." />
        ) : (
          <div className="space-y-4">
            {groupedEvents.map((g) => {
              const items = g.latestByStudent;
              const pendingAhod = items.filter((i) => i.status === 'pending_ahod').length;
              const pendingHod = items.filter((i) => i.status === 'pending_hod').length;
              const approved = items.filter((i) => i.status === 'hod_approved').length;
              const rejected = items.filter((i) => i.status === 'rejected').length;
              const revoked = items.filter((i) => i.status === 'revoked' || i.status === 'cancelled').length;
              const pct = items.length > 0 ? Math.round((approved / items.length) * 100) : 0;
              const expanded = expandedEventId === g.eventId;

              return (
                <div key={g.eventId} className="rounded-2xl border border-[#E7B4FF] bg-white p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-extrabold text-primary">{g.eventName}</h3>
                      <p className="text-xs text-text-muted">
                        {items.length} Unique Participant(s) • {pct}% Finally Approved
                        {g.withdrawnAttempts > 0 ? ` • ${g.withdrawnAttempts} Historical Withdrawn Attempt(s)` : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setExpandedEventId(expanded ? null : g.eventId)}
                    >
                      {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      {expanded ? 'Hide Participants' : `View Participants (${items.length})`}
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-container-low p-3 text-[11px] font-bold">
                    <Badge variant="approved">1. Event Head Submitted ({items.length})</Badge>
                    <span>→</span>
                    <Badge variant={pendingAhod === 0 && items.length > 0 ? 'approved' : pendingHod + approved > 0 ? 'gold' : 'pending'}>
                      2. AHOD {pendingAhod === 0 && items.length > 0 ? 'Approved' : pendingHod + approved > 0 ? `Partial (${pendingHod + approved}/${items.length})` : `Pending (${pendingAhod})`}
                    </Badge>
                    <span>→</span>
                    <Badge variant={approved === items.length && items.length > 0 ? 'approved' : approved > 0 ? 'gold' : 'pending'}>
                      3. HOD {approved === items.length && items.length > 0 ? 'Signed' : approved > 0 ? `Partial (${approved}/${items.length})` : `Pending (${pendingHod})`}
                    </Badge>
                    <span>→</span>
                    <Badge variant={approved > 0 ? 'approved' : 'muted'}>
                      4. Digital Passes ({approved})
                    </Badge>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                    <div className="rounded-lg bg-amber-50 p-2 border border-amber-200">
                      <span className="text-[10px] text-amber-800 block">Pending AHOD</span>
                      <span className="font-extrabold text-amber-900">{pendingAhod}</span>
                    </div>
                    <div className="rounded-lg bg-purple-50 p-2 border border-purple-200">
                      <span className="text-[10px] text-purple-800 block">Pending HOD</span>
                      <span className="font-extrabold text-purple-900">{pendingHod}</span>
                    </div>
                    <div className="rounded-lg bg-emerald-50 p-2 border border-emerald-200">
                      <span className="text-[10px] text-emerald-800 block">Approved</span>
                      <span className="font-extrabold text-emerald-900">{approved}</span>
                    </div>
                    <div className="rounded-lg bg-red-50 p-2 border border-red-200">
                      <span className="text-[10px] text-red-800 block">Rejected</span>
                      <span className="font-extrabold text-red-900">{rejected}</span>
                    </div>
                    <div className="rounded-lg bg-slate-100 p-2 border border-slate-200">
                      <span className="text-[10px] text-slate-700 block">Withdrawn / Revoked</span>
                      <span className="font-extrabold text-slate-900">{revoked}</span>
                    </div>
                  </div>

                  {expanded && (
                    <ResponsiveCardGrid variant="detail" className="pt-2">
                      {items.map((od) => (
                        <ODApplicationCard
                          key={od.id}
                          od={od}
                          actions={
                            od.status === 'pending_ahod' ? (
                              <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                                <XCircle className="mr-1 h-3.5 w-3.5" />
                                Withdraw Submission
                              </Button>
                            ) : undefined
                          }
                        />
                      ))}
                    </ResponsiveCardGrid>
                  )}
                </div>
              );
            })}
          </div>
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
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['eh-records', mode],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const scoped = useMemo(() => {
    const list = odsQuery.data ?? [];
    if (mode === 'approved') {
      return list.filter((o) => isApprovedByAuthority(o, user?.id, 'event_head'));
    }
    if (mode === 'rejected') {
      return list.filter((o) => isRejectedByAuthority(o, user?.id, 'event_head'));
    }
    return list.filter((o) => o.od_type === 'event' && o.status === 'revoked');
  }, [odsQuery.data, mode, user?.id]);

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
            {filtered.map((od) => {
              const summary =
                mode === 'approved' || mode === 'rejected'
                  ? getAuthorityCardInfo(od, user?.id, 'event_head', mode)
                  : null;
              return (
                <ODApplicationCard
                  key={od.id}
                  od={od}
                  authoritySummary={summary}
                  actions={
                    summary?.canWithdraw ? (
                      <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                        <XCircle className="mr-1 h-3.5 w-3.5" />
                        Withdraw My Approval
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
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
