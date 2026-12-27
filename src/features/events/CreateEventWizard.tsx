import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Image as ImageIcon,
  Save,
  Send,
  Sparkles,
  Users,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { FileUploadCard } from '@/components/shared/FileUploadCard';
import { ConfirmationModal } from '@/components/shared/ThemedModals';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAcademicYears, fetchClasses, fetchDepartments, fetchSemesters } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { cn, extractErrorMessage, formatDateReadable, formatTime12h, getISTParts } from '@/lib/utils';

const EVENT_CATEGORIES = [
  'Symposium',
  'Workshop',
  'Seminar',
  'Conference',
  'Hackathon',
  'Technical Event',
  'Cultural Event',
  'Guest Lecture',
  'Competition',
  'Other',
];

const STEPS = [
  { id: 1, title: 'Event Details', subtitle: 'Name, category, venue & schedule', icon: Sparkles },
  { id: 2, title: 'Student Joining Details', subtitle: 'Eligibility, mode, deadlines & capacity', icon: Users },
  { id: 3, title: 'Poster & Documents', subtitle: 'Optional poster & supporting PDF', icon: ImageIcon },
  { id: 4, title: 'Review & Publish', subtitle: 'Verify workflow & publish event', icon: ClipboardCheck },
] as const;

type RegistrationMode = 'self_only' | 'assigned_only' | 'both';

export function CreateEventWizard() {
  const { eventId: editEventId } = useParams();
  const isEditing = Boolean(editEventId);
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isFacultyPortal = location.pathname.startsWith('/faculty');
  const eventsBase = isFacultyPortal ? '/faculty/events' : '/event-head/events';
  const portalDash = isFacultyPortal ? '/faculty/dashboard' : '/event-head/dashboard';
  const portalLabel = isFacultyPortal ? 'Faculty' : 'Event Head';
  const queryClient = useQueryClient();
  const { dateStr: todayIST } = getISTParts();

  const [step, setStep] = useState(1);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);

  // Step 1: Event Details
  const [eventName, setEventName] = useState('');
  const [eventType, setEventType] = useState('Workshop');
  const [clubName, setClubName] = useState('');
  const [organizer, setOrganizer] = useState('Rajalakshmi Engineering College');
  const [venue, setVenue] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('17:00');

  // Step 2: Student Joining Details
  const [regMode, setRegMode] = useState<RegistrationMode>('both');
  const [regOpenDate, setRegOpenDate] = useState(todayIST);
  const [regOpenTime, setRegOpenTime] = useState('08:00');
  const [regDeadlineDate, setRegDeadlineDate] = useState(todayIST);
  const [regDeadlineTime, setRegDeadlineTime] = useState('17:00');
  const [capacityLimited, setCapacityLimited] = useState(false);
  const [maxCapacity, setMaxCapacity] = useState('100');
  const [eligibleYears, setEligibleYears] = useState<number[]>([]);
  const [eligibleSemesters, setEligibleSemesters] = useState<number[]>([]);
  const [eligibleSections, setEligibleSections] = useState<string[]>([]);
  const [instructions, setInstructions] = useState('');

  // Step 3: Poster & Supporting Doc
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [supportingFile, setSupportingFile] = useState<File | null>(null);
  const [existingPosterPath, setExistingPosterPath] = useState<string | null>(null);
  const [existingSupportingPath, setExistingSupportingPath] = useState<string | null>(null);
  const [removeExistingPoster, setRemoveExistingPoster] = useState(false);
  const [removeExistingSupporting, setRemoveExistingSupporting] = useState(false);

  const [saving, setSaving] = useState(false);

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const yearsQuery = useQuery({ queryKey: ['academic-years'], enabled: isSupabaseConfigured, queryFn: fetchAcademicYears });
  const semsQuery = useQuery({ queryKey: ['semesters'], enabled: isSupabaseConfigured, queryFn: () => fetchSemesters() });
  const classesQuery = useQuery({ queryKey: ['classes'], enabled: isSupabaseConfigured, queryFn: fetchClasses });

  const itDept = (deptsQuery.data ?? []).find((d) => d.code === 'IT');
  const currentAy = (yearsQuery.data ?? []).find((y) => y.is_current) ?? (yearsQuery.data ?? [])[0];
  const itSections = useMemo(() => {
    const secs = new Set<string>();
    for (const c of classesQuery.data ?? []) {
      if (!itDept || c.department_id === itDept.id) {
        if (c.section) secs.add(c.section.toUpperCase());
      }
    }
    return Array.from(secs).sort();
  }, [classesQuery.data, itDept]);

  const availableSemesters = useMemo(() => {
    const nums = new Set<number>();
    for (const s of semsQuery.data ?? []) {
      if (s.semester_number) nums.add(s.semester_number);
    }
    return Array.from(nums).sort((a, b) => a - b);
  }, [semsQuery.data]);

  const editEventQuery = useQuery({
    queryKey: ['edit-event-detail', editEventId],
    enabled: Boolean(editEventId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.from('events').select('*').eq('id', editEventId!).single();
      if (error) throw error;
      return data as Record<string, unknown>;
    },
  });

  useEffect(() => {
    const ev = editEventQuery.data;
    if (!ev) return;
    setEventName(String(ev.event_name ?? ''));
    setEventType(String(ev.category ?? ev.event_type ?? 'Workshop'));
    setClubName(String(ev.club_name ?? ''));
    setOrganizer(String(ev.organizer ?? 'Rajalakshmi Engineering College'));
    setVenue(String(ev.venue ?? ''));
    setDescription(String(ev.description ?? ''));
    setStartDate(String(ev.start_date ?? todayIST));
    setEndDate(String(ev.end_date ?? todayIST));
    setStartTime(String(ev.start_time ?? '08:00').slice(0, 5));
    setEndTime(String(ev.end_time ?? '17:00').slice(0, 5));
    setRegMode((ev.registration_mode as RegistrationMode) || 'both');
    setRegOpenDate(String(ev.registration_open_date ?? ev.start_date ?? todayIST));
    setRegOpenTime(String(ev.registration_open_time ?? '08:00').slice(0, 5));
    setRegDeadlineDate(String(ev.registration_deadline_date ?? ev.start_date ?? todayIST));
    setRegDeadlineTime(String(ev.registration_deadline_time ?? '17:00').slice(0, 5));
    if (ev.max_capacity) {
      setCapacityLimited(true);
      setMaxCapacity(String(ev.max_capacity));
    }
    setEligibleYears(Array.isArray(ev.eligible_years) ? (ev.eligible_years as number[]) : []);
    setEligibleSemesters(Array.isArray(ev.eligible_semesters) ? (ev.eligible_semesters as number[]) : []);
    setEligibleSections(Array.isArray(ev.eligible_sections) ? (ev.eligible_sections as string[]) : []);
    setInstructions(String(ev.additional_instructions ?? ev.instructions ?? ''));
    setExistingPosterPath((ev.poster_path as string | null) ?? null);
    setExistingSupportingPath((ev.supporting_doc_path as string | null) ?? null);
  }, [editEventQuery.data, todayIST]);

  const validateStep = (targetStep: number): boolean => {
    if (targetStep === 1) {
      if (eventName.trim().length < 3) {
        toast.error('Event Name must be at least 3 characters.');
        return false;
      }
      if (!venue.trim()) {
        toast.error('Event Venue is required.');
        return false;
      }
      if (endDate < startDate || (endDate === startDate && endTime <= startTime)) {
        toast.error('Event end date/time must be after start date/time.');
        return false;
      }
    }
    if (targetStep === 2) {
      if (regDeadlineDate > endDate) {
        toast.error('Registration deadline cannot be after the event end date.');
        return false;
      }
      if (capacityLimited && (!maxCapacity || Number(maxCapacity) < 1)) {
        toast.error('Enter a valid maximum participant capacity (minimum 1).');
        return false;
      }
    }
    return true;
  };

  const handlePersist = async (publishNow: boolean) => {
    if (!user || saving) return;
    if (!validateStep(1) || !validateStep(2)) return;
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

      let supportingPath: string | null | undefined = undefined;
      if (supportingFile) {
        const ext = supportingFile.name.split('.').pop()?.toLowerCase() || 'pdf';
        const storagePath = `docs/${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from('event-posters')
          .upload(storagePath, supportingFile, { upsert: true });
        if (uploadErr) throw uploadErr;
        supportingPath = storagePath;
      } else if (removeExistingSupporting) {
        supportingPath = null;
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
          registration_mode: regMode,
          registration_open_date: regOpenDate || null,
          registration_open_time: regOpenTime || '08:00',
          registration_deadline_date: regDeadlineDate,
          registration_deadline_time: regDeadlineTime,
          max_capacity: capacityLimited && maxCapacity ? Number(maxCapacity) : '',
          eligible_years: eligibleYears,
          eligible_semesters: eligibleSemesters,
          eligible_sections: eligibleSections,
          additional_instructions: instructions.trim(),
          publish_now: publishNow,
        };
        if (posterPath !== undefined) payload.poster_path = posterPath;
        if (supportingPath !== undefined) payload.supporting_doc_path = supportingPath;

        const { error } = await supabase.rpc('event_head_update_event', {
          p_event_id: editEventId,
          p_payload: payload,
        });
        if (error) throw error;
        toast.success('Event updated successfully.');
        await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
        await queryClient.invalidateQueries({ queryKey: ['event-detail', editEventId] });
        navigate(`${eventsBase}/${editEventId}`);
        return;
      }

      if (!currentAy?.id) throw new Error('No active academic year configured.');
      if (!itDept?.id) throw new Error('Information Technology department record not found.');

      const { data: created, error } = await supabase
        .from('events')
        .insert({
          event_name: eventName.trim(),
          event_type: eventType,
          category: eventType,
          club_name: clubName.trim() || null,
          poster_path: posterPath ?? null,
          supporting_doc_path: supportingPath ?? null,
          organizer: organizer.trim() || 'Rajalakshmi Engineering College',
          venue: venue.trim(),
          description: description.trim(),
          start_date: startDate,
          end_date: endDate,
          start_time: startTime,
          end_time: endTime,
          registration_mode: regMode,
          registration_open_date: regOpenDate || null,
          registration_open_time: regOpenTime || '08:00',
          registration_deadline_date: regDeadlineDate,
          registration_deadline_time: regDeadlineTime,
          max_capacity: capacityLimited && maxCapacity ? Number(maxCapacity) : null,
          eligible_departments: [itDept.id],
          eligible_years: eligibleYears.length > 0 ? eligibleYears : null,
          eligible_semesters: eligibleSemesters.length > 0 ? eligibleSemesters : null,
          eligible_sections: eligibleSections.length > 0 ? eligibleSections : null,
          additional_instructions: instructions.trim() || null,
          event_head_id: user.id,
          department_id: itDept.id,
          academic_year_id: currentAy.id,
          status: publishNow ? 'registration_open' : 'draft',
        })
        .select('id')
        .single();

      if (error || !created) throw error ?? new Error('Failed to create event.');
      toast.success(publishNow ? 'Event published for eligible students!' : 'Event saved as draft.');
      await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
      navigate(`${eventsBase}/${created.id}`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
      setPublishConfirmOpen(false);
    }
  };

  const toggleYear = (y: number) =>
    setEligibleYears((prev) => (prev.includes(y) ? prev.filter((x) => x !== y) : [...prev, y].sort()));
  const toggleSem = (s: number) =>
    setEligibleSemesters((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s].sort()));
  const toggleSec = (sec: string) =>
    setEligibleSections((prev) => (prev.includes(sec) ? prev.filter((x) => x !== sec) : [...prev, sec].sort()));

  return (
    <AppShell
      title={isEditing ? 'Edit Institutional Event' : 'Create Institutional Event'}
      breadcrumbs={[
        { label: portalLabel, to: portalDash },
        { label: 'My Events', to: eventsBase },
        { label: isEditing ? 'Edit Event' : 'Create Event' },
      ]}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start pb-20 lg:pb-4">
        {/* Left Step Navigation Panel */}
        <aside className="lg:col-span-3 rounded-2xl border border-[#E7B4FF] bg-white p-4 shadow-sm space-y-2">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary px-1">
            Event Setup Steps
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-1 gap-2">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const active = step === s.id;
              const done = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (s.id <= step || validateStep(step)) setStep(s.id);
                  }}
                  className={cn(
                    'w-full text-left rounded-xl p-2.5 border transition flex items-start gap-2.5',
                    active
                      ? 'bg-gradient-to-r from-[#4C0070] to-[#681B91] text-white border-[#E9B949]/60 shadow-sm'
                      : done
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-surface-container-low border-transparent hover:border-border-subtle',
                  )}
                >
                  <div
                    className={cn(
                      'h-7 w-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-extrabold',
                      active ? 'bg-white/15 text-[#F9D67A]' : done ? 'bg-emerald-600 text-white' : 'bg-white text-primary',
                    )}
                  >
                    {done ? <CheckCircle2 className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs font-bold leading-tight">{s.title}</span>
                    <span className={cn('text-[10px] block truncate', active ? 'text-white/80' : 'text-text-muted')}>
                      {s.subtitle}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Step Form Area */}
        <section className="lg:col-span-9 rounded-2xl border border-border-subtle bg-white p-5 sm:p-6 shadow-rec-card space-y-5">
          {step === 1 && (
            <div className="space-y-5">
              <div className="border-b border-border-subtle pb-3">
                <h3 className="text-base font-extrabold text-primary">Step 1 — Event Details</h3>
                <p className="text-xs text-text-muted">Core event identity, host department, venue, and full schedule.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="wiz-name">Event Name *</Label>
                  <Input
                    id="wiz-name"
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    placeholder="e.g., Applied Machine Learning With Python"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wiz-cat">Event Category *</Label>
                  <select
                    id="wiz-cat"
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                    className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                  >
                    {EVENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Host Department</Label>
                  <Input value={itDept ? `${itDept.name} (${itDept.code})` : 'Information Technology (IT)'} readOnly className="bg-surface-container-low" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wiz-club">Club / Association (Optional)</Label>
                  <Input
                    id="wiz-club"
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                    placeholder="e.g., IEEE Student Branch"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wiz-org">Organizer</Label>
                  <Input
                    id="wiz-org"
                    value={organizer}
                    onChange={(e) => setOrganizer(e.target.value)}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="wiz-venue">Event Venue *</Label>
                  <Input
                    id="wiz-venue"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    placeholder="e.g., REC Auditorium / KFL02"
                    required
                  />
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 sm:p-4 space-y-3 overflow-hidden">
                <p className="text-xs font-bold text-primary flex items-center gap-1.5">
                  <Calendar className="h-4 w-4" />
                  Event Schedule (Single or Multi-Day)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="space-y-1 min-w-0">
                    <Label>Start Date *</Label>
                    <Input type="date" className="w-full max-w-full min-w-0 h-11" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label>End Date *</Label>
                    <Input type="date" className="w-full max-w-full min-w-0 h-11" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label>Start Time *</Label>
                    <Input type="time" className="w-full max-w-full min-w-0 h-11" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label>End Time *</Label>
                    <Input type="time" className="w-full max-w-full min-w-0 h-11" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="wiz-desc">Event Description</Label>
                <textarea
                  id="wiz-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe event objectives, speakers, and OD eligibility scope..."
                  className="w-full rounded-xl border border-[#E0E0E0] bg-surface-container-low p-3 text-sm"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div className="border-b border-border-subtle pb-3">
                <h3 className="text-base font-extrabold text-primary">Step 2 — Student Joining Details</h3>
                <p className="text-xs text-text-muted">Configure student eligibility, registration mode, deadlines, and capacity.</p>
              </div>

              {/* Registration Mode Cards */}
              <div className="space-y-2">
                <Label>Registration Method</Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {([
                    { id: 'self_only', title: 'Student Self Registration', desc: 'Eligible students register themselves before the deadline.' },
                    { id: 'assigned_only', title: 'Event Head Assigned', desc: 'Only Event Head can assign participants directly.' },
                    { id: 'both', title: 'Both Registration Methods', desc: 'Allow self-registration and Event Head assignment.' },
                  ] as const).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setRegMode(m.id)}
                      className={cn(
                        'text-left rounded-xl border p-3.5 transition space-y-1',
                        regMode === m.id
                          ? 'border-primary bg-primary-50/70 ring-2 ring-primary/30'
                          : 'border-border-subtle bg-surface-container-low hover:border-primary/40',
                      )}
                    >
                      <span className="text-xs font-extrabold text-primary block">{m.title}</span>
                      <span className="text-[11px] text-text-muted block">{m.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Academic Eligibility */}
              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-4 space-y-3 text-xs">
                <p className="font-bold text-primary">Eligible IT Cohorts (leave empty for All IT Students)</p>
                <div className="space-y-2">
                  <span className="font-semibold block text-text-muted">Years of Study</span>
                  <div className="flex flex-wrap gap-2">
                    {[1, 2, 3, 4].map((y) => (
                      <button
                        key={y}
                        type="button"
                        onClick={() => toggleYear(y)}
                        className={cn(
                          'rounded-full px-3 py-1 font-bold border',
                          eligibleYears.includes(y) ? 'bg-primary text-white border-primary' : 'bg-white border-border-subtle',
                        )}
                      >
                        Year {y}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <span className="font-semibold block text-text-muted">Semesters</span>
                  <div className="flex flex-wrap gap-2">
                    {(availableSemesters.length > 0 ? availableSemesters : [1, 2, 3, 4, 5, 6, 7, 8]).map((sem) => (
                      <button
                        key={sem}
                        type="button"
                        onClick={() => toggleSem(sem)}
                        className={cn(
                          'rounded-full px-3 py-1 font-bold border',
                          eligibleSemesters.includes(sem) ? 'bg-primary text-white border-primary' : 'bg-white border-border-subtle',
                        )}
                      >
                        Sem {sem}
                      </button>
                    ))}
                  </div>
                </div>
                {itSections.length > 0 && (
                  <div className="space-y-2">
                    <span className="font-semibold block text-text-muted">Sections</span>
                    <div className="flex flex-wrap gap-2">
                      {itSections.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => toggleSec(sec)}
                          className={cn(
                            'rounded-full px-3 py-1 font-bold border',
                            eligibleSections.includes(sec) ? 'bg-primary text-white border-primary' : 'bg-white border-border-subtle',
                          )}
                        >
                          Sec {sec}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Deadlines & Capacity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1 min-w-0">
                  <Label>Reg. Open Date</Label>
                  <Input type="date" className="w-full max-w-full min-w-0 h-11" value={regOpenDate} onChange={(e) => setRegOpenDate(e.target.value)} />
                </div>
                <div className="space-y-1 min-w-0">
                  <Label>Reg. Open Time</Label>
                  <Input type="time" className="w-full max-w-full min-w-0 h-11" value={regOpenTime} onChange={(e) => setRegOpenTime(e.target.value)} />
                </div>
                <div className="space-y-1 min-w-0">
                  <Label>Reg. Deadline Date *</Label>
                  <Input type="date" className="w-full max-w-full min-w-0 h-11" value={regDeadlineDate} max={endDate} onChange={(e) => setRegDeadlineDate(e.target.value)} />
                </div>
                <div className="space-y-1 min-w-0">
                  <Label>Reg. Deadline Time *</Label>
                  <Input type="time" className="w-full max-w-full min-w-0 h-11" value={regDeadlineTime} onChange={(e) => setRegDeadlineTime(e.target.value)} />
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-4 text-xs font-bold">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="radio" checked={!capacityLimited} onChange={() => setCapacityLimited(false)} />
                    Unlimited Participants
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="radio" checked={capacityLimited} onChange={() => setCapacityLimited(true)} />
                    Limited Capacity
                  </label>
                </div>
                {capacityLimited && (
                  <div className="max-w-xs">
                    <Label>Maximum Participant Count</Label>
                    <Input
                      type="number"
                      min={1}
                      value={maxCapacity}
                      onChange={(e) => setMaxCapacity(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <Label>Joining &amp; Participation Instructions (Optional)</Label>
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Reporting time, dress code, laptop requirements, eligibility notes..."
                  className="w-full rounded-xl border border-[#E0E0E0] bg-surface-container-low p-3 text-sm"
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="border-b border-border-subtle pb-3">
                <h3 className="text-base font-extrabold text-primary">Step 3 — Poster &amp; Supporting Documents</h3>
                <p className="text-xs text-text-muted">Upload an optional event poster and optional supporting circular/PDF.</p>
              </div>

              <div className="space-y-2">
                <Label>Event Poster (Optional)</Label>
                <FileUploadCard
                  label={posterFile ? 'Selected Event Poster' : existingPosterPath && !removeExistingPoster ? 'Existing Poster Saved (Upload to Replace)' : 'Drag & drop or browse event poster'}
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  maxSizeBytes={10 * 1024 * 1024}
                  file={posterFile}
                  onFileSelect={(f) => {
                    setPosterFile(f);
                    if (f) setRemoveExistingPoster(false);
                  }}
                  helperText="PNG, JPG, WEBP up to 10 MB"
                />
                {existingPosterPath && !posterFile && !removeExistingPoster && (
                  <div className="flex items-center justify-between rounded-lg bg-surface-container-low px-3 py-2 text-xs">
                    <span>Existing poster preserved</span>
                    <Button type="button" size="sm" variant="ghost" className="text-status-rejected" onClick={() => setRemoveExistingPoster(true)}>
                      Remove Existing Poster
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label>Supporting Document / Circular (Optional)</Label>
                <FileUploadCard
                  label={supportingFile ? 'Selected Document' : existingSupportingPath && !removeExistingSupporting ? 'Existing Document Saved (Upload to Replace)' : 'Drag & drop or browse PDF / Image'}
                  accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                  maxSizeBytes={10 * 1024 * 1024}
                  file={supportingFile}
                  onFileSelect={(f) => {
                    setSupportingFile(f);
                    if (f) setRemoveExistingSupporting(false);
                  }}
                  helperText="PDF, PNG, JPG up to 10 MB"
                />
                {existingSupportingPath && !supportingFile && !removeExistingSupporting && (
                  <div className="flex items-center justify-between rounded-lg bg-surface-container-low px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-1.5"><FileText className="h-3.5 w-3.5" /> Existing document preserved</span>
                    <Button type="button" size="sm" variant="ghost" className="text-status-rejected" onClick={() => setRemoveExistingSupporting(true)}>
                      Remove Existing Document
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="border-b border-border-subtle pb-3">
                <h3 className="text-base font-extrabold text-primary">Step 4 — Review &amp; Publish</h3>
                <p className="text-xs text-text-muted">Verify all event details and approval routing before saving or publishing.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-primary">Event Information</span>
                    <button type="button" onClick={() => setStep(1)} className="text-primary underline font-semibold">Edit</button>
                  </div>
                  <p><strong>Name:</strong> {eventName}</p>
                  <p><strong>Category:</strong> {eventType}{clubName ? ` • ${clubName}` : ''}</p>
                  <p><strong>Venue:</strong> {venue}</p>
                  <p><strong>Schedule:</strong> {formatDateReadable(startDate)}{endDate !== startDate ? ` – ${formatDateReadable(endDate)}` : ''} • {formatTime12h(startTime)} – {formatTime12h(endTime)}</p>
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-primary">Student Joining Details</span>
                    <button type="button" onClick={() => setStep(2)} className="text-primary underline font-semibold">Edit</button>
                  </div>
                  <p><strong>Mode:</strong> {regMode.replace('_', ' ').toUpperCase()}</p>
                  <p><strong>Deadline:</strong> {formatDateReadable(regDeadlineDate)} {formatTime12h(regDeadlineTime)}</p>
                  <p><strong>Capacity:</strong> {capacityLimited ? `${maxCapacity} participants` : 'Unlimited'}</p>
                  <p><strong>Eligibility:</strong> {eligibleYears.length ? `Years ${eligibleYears.join(', ')}` : 'All IT Years'}{eligibleSections.length ? ` • Sec ${eligibleSections.join(', ')}` : ''}</p>
                </div>
              </div>

              <div className="rounded-xl border border-[#E7B4FF] bg-[#FBF7FE] p-4 space-y-2 text-xs">
                <span className="font-extrabold text-primary block">Mandatory Event OD Approval Workflow</span>
                <div className="flex flex-wrap items-center gap-2 font-bold text-[#681B91]">
                  <Badge variant="lavender">
                    {isFacultyPortal ? 'Faculty Submission' : 'Event Head Submission'}
                  </Badge>
                  <span>→</span>
                  <Badge variant="lavender">AHOD Approval</Badge>
                  <span>→</span>
                  <Badge variant="lavender">HOD Final Signature</Badge>
                  <span>→</span>
                  <Badge variant="approved">Individual Digital OD Passes</Badge>
                </div>
                <p className="text-[11px] text-text-muted">Class Incharge and Mentor are excluded from Organizer-created Event OD approvals.</p>
              </div>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border-subtle">
            <div className="flex gap-2">
              {step > 1 && (
                <Button type="button" variant="outline" onClick={() => setStep((s) => s - 1)} disabled={saving}>
                  <ArrowLeft className="h-4 w-4" />
                  Previous
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => navigate('/event-head/events')} disabled={saving}>
                Cancel
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void handlePersist(false)} disabled={saving}>
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save as Draft'}
              </Button>
              {step < 4 ? (
                <Button
                  type="button"
                  onClick={() => {
                    if (validateStep(step)) setStep((s) => s + 1);
                  }}
                >
                  Continue
                  <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button type="button" onClick={() => setPublishConfirmOpen(true)} disabled={saving}>
                  <Send className="h-4 w-4" />
                  {isEditing ? 'Save & Publish' : 'Publish Event'}
                </Button>
              )}
            </div>
          </div>
        </section>
      </div>

      <ConfirmationModal
        open={publishConfirmOpen}
        onOpenChange={setPublishConfirmOpen}
        title={isEditing ? 'Confirm Event Update' : 'Publish Event for Registration'}
        description={`Publish "${eventName}" (${formatDateReadable(startDate)}${endDate !== startDate ? ` – ${formatDateReadable(endDate)}` : ''}) for eligible IT students?`}
        confirmLabel={isEditing ? 'Confirm Update' : 'Confirm & Publish'}
        busy={saving}
        onConfirm={() => handlePersist(true)}
      />
    </AppShell>
  );
}
