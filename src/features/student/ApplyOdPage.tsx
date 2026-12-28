import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, CheckCircle2, Eye, FilePlus2, User } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TimePicker12h } from '@/components/shared/TimePicker12h';
import { FileUploadCard } from '@/components/shared/FileUploadCard';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useStudentOdEligibility } from '@/hooks/useStudentOdEligibility';
import { OdEligibilityRestrictionModal } from '@/components/shared/OdEligibilityRestrictionModal';
import { MAX_PROOF_SIZE_BYTES } from '@/lib/constants';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  extractErrorMessage,
  formatDateReadable,
  formatTime12h,
  getISTParts,
} from '@/lib/utils';

export function ApplyOdPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('editId');
  const queryClient = useQueryClient();
  const { dateStr: todayIST, timeStr: timeNowISTFull } = getISTParts();
  const nowHHMM = timeNowISTFull.slice(0, 5);

  const [applicationCategory, setApplicationCategory] = useState<'advance' | 'retrospective'>('advance');
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [eventName, setEventName] = useState('');
  const [eventCategory, setEventCategory] = useState('Symposium');
  const [customCategory, setCustomCategory] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [venue, setVenue] = useState('');
  const [remarks, setRemarks] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [reason, setReason] = useState('');
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('17:00');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editLoaded, setEditLoaded] = useState(false);

  const editOdQuery = useQuery({
    queryKey: ['edit-od-record', editId],
    enabled: Boolean(editId && user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_records')
        .select('*')
        .eq('id', editId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    const rec = editOdQuery.data;
    if (!rec || editLoaded) return;
    setApplicationCategory(rec.application_category === 'retrospective' ? 'retrospective' : 'advance');
    setMode(rec.start_date !== rec.end_date ? 'multi' : 'single');
    setEventName(rec.event_or_activity_name || '');
    setEventCategory(rec.event_category || 'Symposium');
    setOrganizer(rec.organizer || '');
    setVenue(rec.venue || '');
    setReason(rec.reason || '');
    setStartDate(rec.start_date || todayIST);
    setEndDate(rec.end_date || todayIST);
    setStartTime((rec.start_time || '08:00:00').slice(0, 5));
    setEndTime((rec.end_time || '17:00:00').slice(0, 5));
    setEditLoaded(true);
  }, [editOdQuery.data, editLoaded, todayIST]);

  const previewUrl = useMemo(() => (proofFile ? URL.createObjectURL(proofFile) : null), [proofFile]);
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const categoriesQuery = useQuery({
    queryKey: ['od-categories-active'],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_categories')
        .select('id, name')
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .order('name', { ascending: true });
      if (error) return [];
      return data ?? [];
    },
  });

  const eventsQuery = useQuery({
    queryKey: ['student-available-events'],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('id, event_name, event_date, venue')
        .order('event_date', { ascending: false })
        .limit(40);
      if (error) return [];
      return data ?? [];
    },
  });

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, departments(name), classes(display_name), academic_years(label)')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (mode === 'single') {
      setEndDate(startDate);
    }
  }, [mode, startDate]);

  const eligibilityQuery = useStudentOdEligibility();
  const [eligModalOpen, setEligModalOpen] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (eligibilityQuery.data && !eligibilityQuery.data.eligible) {
      setEligModalOpen(true);
      return;
    }
    if (endDate < startDate) {
      toast.error('End date cannot precede start date.');
      return;
    }
    if (endTime <= startTime) {
      toast.error('End time must be after start time.');
      return;
    }
    if (applicationCategory === 'advance') {
      if (startDate < todayIST) {
        toast.error('Advance OD start date must be today or a future date.');
        return;
      }
      if (startDate === todayIST && endTime <= nowHHMM) {
        toast.error(
          'Cannot submit Advance OD for an activity that has already ended today. Use Retrospective OD instead.',
        );
        return;
      }
    }
    if (applicationCategory === 'retrospective') {
      if (endDate > todayIST || startDate > todayIST) {
        toast.error('Retrospective OD dates must be today or in the past.');
        return;
      }
      if (endDate === todayIST && endTime > nowHHMM) {
        toast.error('Retrospective OD event end time cannot be in the future.');
        return;
      }
    }
    if (eventCategory === 'Other' && !customCategory.trim()) {
      toast.error('Please enter your custom OD category.');
      return;
    }
    if (!proofFile) {
      toast.error('Supporting proof document (PDF/JPG/PNG) is required.');
      return;
    }
    const resolvedCategory =
      eventCategory === 'Other' ? customCategory.trim() : eventCategory.trim();

    setSubmitting(true);
    try {
      const ext = proofFile.name.split('.').pop()?.toLowerCase() ?? 'pdf';
      const storagePath = `${user.id}/${Date.now()}_${crypto.randomUUID()}.${ext}`;

      const { error: uploadErr } = await supabase.storage
        .from('od-proofs')
        .upload(storagePath, proofFile, {
          contentType: proofFile.type,
          upsert: false,
        });
      if (uploadErr) throw uploadErr;

      if (editId) {
        const { error: editErr } = await supabase.rpc('student_edit_od_record', {
          p_od_record_id: editId,
          p_event_name: eventName.trim(),
          p_event_category: resolvedCategory || null,
          p_organizer: organizer.trim() || null,
          p_venue: venue.trim() || null,
          p_reason: reason.trim(),
          p_start_date: startDate,
          p_end_date: endDate,
          p_start_time: startTime,
          p_end_time: endTime,
          p_application_category: applicationCategory,
        });
        if (editErr) throw editErr;
        toast.success('OD application updated successfully.');
      } else if (applicationCategory === 'advance') {
        const { error: rpcErr } = await supabase.rpc('submit_advance_od', {
          p_event_or_activity_name: eventName.trim(),
          p_event_category: resolvedCategory || null,
          p_organizer: organizer.trim() || null,
          p_venue: venue.trim() || null,
          p_reason: reason.trim(),
          p_start_date: startDate,
          p_end_date: endDate,
          p_start_time: startTime,
          p_end_time: endTime,
          p_remarks: remarks.trim() || null,
          p_attachment_bucket: 'od-proofs',
          p_attachment_path: storagePath,
          p_attachment_name: proofFile.name,
          p_attachment_mime: proofFile.type || 'application/pdf',
          p_attachment_size: proofFile.size,
        });
        if (rpcErr) throw rpcErr;
        toast.success('Advance OD submitted for Class Incharge review.');
      } else {
        const { error: rpcErr } = await supabase.rpc('submit_retrospective_od', {
          p_event_or_activity_name: eventName.trim(),
          p_event_category: resolvedCategory || null,
          p_organizer: organizer.trim() || null,
          p_venue: venue.trim() || null,
          p_reason: reason.trim(),
          p_start_date: startDate,
          p_end_date: endDate,
          p_start_time: startTime,
          p_end_time: endTime,
          p_event_id: selectedEventId || null,
          p_remarks: remarks.trim() || null,
          p_attachment_bucket: 'od-proofs',
          p_attachment_path: storagePath,
          p_attachment_name: proofFile.name,
          p_attachment_mime: proofFile.type || 'application/pdf',
          p_attachment_size: proofFile.size,
        });
        if (rpcErr) throw rpcErr;
        toast.success('Retrospective OD submitted for Event Head attendance verification.');
      }

      await queryClient.invalidateQueries({ queryKey: ['student-ods'] });
      navigate('/student/records');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const st = studentQuery.data;

  return (
    <AppShell
      title={editId ? 'Edit OD Application' : 'Apply for Individual OD'}
      hideAutoHeader
      breadcrumbs={[
        { label: 'Student', to: '/student/dashboard' },
        { label: editId ? 'Edit OD' : 'Apply for OD' },
      ]}
    >
      <div className="max-w-3xl mx-auto space-y-4">
        <PageHeaderBanner
          title={editId ? 'Edit Individual OD Application' : 'Apply for Individual OD'}
          description="Submit an Advance or Retrospective On-Duty application with supporting proof and timings."
          roleLabel="Student OD Portal"
          icon={FilePlus2}
          variant="compact"
        />

        {eligibilityQuery.data && !eligibilityQuery.data.eligible && (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-extrabold">OD Application Restricted</p>
              <p className="text-xs mt-0.5">{eligibilityQuery.data.message}</p>
            </div>
            <Button type="button" size="sm" variant="destructive" onClick={() => setEligModalOpen(true)}>
              View Details
            </Button>
          </div>
        )}

        {eligibilityQuery.data && (
          <OdEligibilityRestrictionModal
            open={eligModalOpen}
            onOpenChange={setEligModalOpen}
            eligibility={eligibilityQuery.data}
          />
        )}
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Choice Cards: Advance OD vs Retrospective OD */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setApplicationCategory('advance');
              if (startDate < todayIST) {
                setStartDate(todayIST);
                setEndDate(todayIST);
              }
            }}
            className={`text-left rounded-xl border p-4 transition-all ${
              applicationCategory === 'advance'
                ? 'border-[#681B91] bg-[#F3E8FA]/60 ring-2 ring-[#681B91]/20'
                : 'border-border-subtle bg-surface-white hover:border-[#681B91]/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-primary">Advance OD Application</span>
              <span className="rounded-full bg-[#681B91] text-white px-2.5 py-0.5 text-[10px] font-bold">
                Upcoming
              </span>
            </div>
            <p className="mt-1.5 text-xs text-text-muted">
              For upcoming events/activities. Routed through Class Incharge → Mentor → AHOD → HOD Digital Signature.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setApplicationCategory('retrospective');
              if (startDate > todayIST || endDate > todayIST) {
                setStartDate(todayIST);
                setEndDate(todayIST);
              }
            }}
            className={`text-left rounded-xl border p-4 transition-all ${
              applicationCategory === 'retrospective'
                ? 'border-[#E9B949] bg-[#FFF8E1]/80 ring-2 ring-[#E9B949]/30'
                : 'border-border-subtle bg-surface-white hover:border-[#E9B949]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-primary">Retrospective OD Application</span>
              <span className="rounded-full bg-[#E9B949] text-[#252525] px-2.5 py-0.5 text-[10px] font-bold">
                Post-Attendance
              </span>
            </div>
            <p className="mt-1.5 text-xs text-text-muted">
              For already attended events. Routed through Event Head Attendance Verification → AHOD → HOD Digital Signature.
            </p>
          </button>
        </section>

        {/* Card 1: Student Information */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-primary">
            <User className="h-4 w-4" />
            <span>Student Information</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-text-muted block">Name</span>
              <span className="font-bold">{st?.full_name || user?.full_name}</span>
            </div>
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-text-muted block">Roll Number</span>
              <span className="font-inter font-bold">{st?.roll_no || '-'}</span>
            </div>
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-text-muted block">Department</span>
              <span className="font-semibold">
                {(st?.departments as { name?: string } | null)?.name || '-'}
              </span>
            </div>
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-text-muted block">Class</span>
              <span className="font-semibold">
                {(st?.classes as { display_name?: string } | null)?.display_name || '-'}
              </span>
            </div>
          </div>
        </section>

        {/* Card 2: Event / Activity Information */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-primary">
            <FilePlus2 className="h-4 w-4" />
            <span>Event &amp; Reason Details</span>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="od-event-name">Event or Activity Name</Label>
            <Input
              id="od-event-name"
              required
              placeholder="e.g. Shaastra Technical Symposium, IIT Madras"
              value={eventName}
              onChange={(e) => setEventName(e.target.value)}
            />
          </div>
          {applicationCategory === 'retrospective' && (
            <div className="space-y-1.5">
              <Label htmlFor="od-linked-event">Institutional Event (Optional)</Label>
              <select
                id="od-linked-event"
                value={selectedEventId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedEventId(id);
                  const found = (eventsQuery.data ?? []).find((ev) => ev.id === id);
                  if (found) {
                    setEventName(found.event_name);
                    if (found.venue) setVenue(found.venue);
                  }
                }}
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                <option value="">Select Institutional Event or enter manually above</option>
                {(eventsQuery.data ?? []).map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.event_name} ({ev.event_date})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="od-category">Category *</Label>
              <select
                id="od-category"
                value={eventCategory}
                onChange={(e) => setEventCategory(e.target.value)}
                className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                {(categoriesQuery.data && categoriesQuery.data.length > 0
                  ? categoriesQuery.data.map((c) => c.name)
                  : [
                      'Symposium',
                      'Hackathon',
                      'Workshop',
                      'Conference',
                      'Paper Presentation',
                      'Sports',
                      'Cultural',
                      'NSS / NCC',
                      'Internship / Industrial Visit',
                      'Other',
                    ]
                ).map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                {categoriesQuery.data &&
                  categoriesQuery.data.length > 0 &&
                  !categoriesQuery.data.some((c) => c.name.toLowerCase() === 'other') && (
                    <option value="Other">Other</option>
                  )}
              </select>
              {eventCategory === 'Other' && (
                <Input
                  id="od-category-custom"
                  placeholder="Enter custom category..."
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  className="mt-1.5"
                  required
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="od-organizer">Organizer</Label>
              <Input
                id="od-organizer"
                placeholder="e.g. IEEE / IIT Madras"
                value={organizer}
                onChange={(e) => setOrganizer(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="od-venue">Venue</Label>
              <Input
                id="od-venue"
                placeholder="e.g. REC Auditorium"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="od-remarks">Additional Remarks (Optional)</Label>
            <Input
              id="od-remarks"
              placeholder="Optional note for reviewers"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="od-reason">OD Reason</Label>
            <textarea
              id="od-reason"
              required
              rows={3}
              placeholder="Describe your participation, role, or academic duty..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low p-3 text-sm focus:bg-surface-white focus:border-primary-container focus:outline-none"
            />
          </div>
        </section>

        {/* Card 3: OD Date & Custom AM/PM Time */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-primary">
              <Calendar className="h-4 w-4" />
              <span>OD Date &amp; Daily Time Window (IST)</span>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-container-low p-1">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                  mode === 'single' ? 'bg-primary-container text-white' : 'text-text-muted'
                }`}
              >
                Single-Day
              </button>
              <button
                type="button"
                onClick={() => setMode('multi')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                  mode === 'multi' ? 'bg-primary-container text-white' : 'text-text-muted'
                }`}
              >
                Multi-Day
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="od-start-date">Start Date</Label>
              <Input
                id="od-start-date"
                type="date"
                min={applicationCategory === 'advance' ? todayIST : undefined}
                max={applicationCategory === 'retrospective' ? todayIST : undefined}
                value={startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartDate(next);
                  if (mode === 'single' || endDate < next) {
                    setEndDate(next);
                  }
                }}
                required
              />
              <p className="text-[11px] text-text-muted">
                Selected: {formatDateReadable(startDate)}
                {applicationCategory === 'retrospective'
                  ? ' (Historical dates enabled)'
                  : ' (Upcoming dates)'}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="od-end-date">End Date</Label>
              <Input
                id="od-end-date"
                type="date"
                min={startDate}
                max={applicationCategory === 'retrospective' ? todayIST : undefined}
                value={mode === 'single' ? startDate : endDate}
                disabled={mode === 'single'}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
              <p className="text-[11px] text-text-muted">
                Selected: {formatDateReadable(mode === 'single' ? startDate : endDate)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TimePicker12h
              id="od-start-time"
              label="Daily Start Time"
              value={startTime}
              onChange={setStartTime}
            />
            <TimePicker12h
              id="od-end-time"
              label="Daily End Time"
              value={endTime}
              onChange={setEndTime}
            />
          </div>
        </section>

        {/* Card 4: Supporting Proof */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-primary">Supporting Proof Document</h3>
            {proofFile && previewUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPreviewOpen(true)}
              >
                <Eye className="h-3.5 w-3.5" />
                Preview Document
              </Button>
            )}
          </div>
          <FileUploadCard
            label="Upload Invitation, Bonafide, or Registration Proof"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            maxSizeBytes={MAX_PROOF_SIZE_BYTES}
            file={proofFile}
            onFileSelect={setProofFile}
            helperText="Private encrypted storage • PDF, JPG, PNG up to 5 MB"
          />
          {proofFile && previewUrl && (
            <ProofDocumentViewer
              open={previewOpen}
              onOpenChange={setPreviewOpen}
              url={previewUrl}
              file={proofFile}
              fileName={proofFile.name}
              mimeType={proofFile.type}
            />
          )}
        </section>

        {/* Card 5: Summary & Submit */}
        <section className="rounded-xl border border-primary-container/30 bg-rec-lavender/40 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-primary">
            <CheckCircle2 className="h-4 w-4" />
            <span>Application Summary</span>
          </div>
          <p className="text-xs text-on-surface-variant">
            {mode === 'single'
              ? `Single-day OD on ${formatDateReadable(startDate)}`
              : `Multi-day OD from ${formatDateReadable(startDate)} to ${formatDateReadable(endDate)} (daily window applied independently to each date)`}{' '}
            between <strong>{formatTime12h(startTime)}</strong> and{' '}
            <strong>{formatTime12h(endTime)} IST</strong>.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Button type="submit" size="lg" disabled={submitting} className="flex-1 sm:flex-none">
              {submitting ? 'Saving...' : editId ? 'Save Updated OD' : 'Submit OD Application'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => navigate('/student/dashboard')}
            >
              Cancel
            </Button>
          </div>
        </section>
      </form>
      </div>
    </AppShell>
  );
}
