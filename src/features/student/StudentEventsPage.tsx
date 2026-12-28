import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, CheckCircle2, Clock, Image as ImageIcon, Lock, MapPin, Sparkles, Users } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useStudentOdEligibility } from '@/hooks/useStudentOdEligibility';
import { OdEligibilityRestrictionModal } from '@/components/shared/OdEligibilityRestrictionModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
} from '@/components/shared/cards';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable, formatTime12h } from '@/lib/utils';

export function StudentEventsPage() {
  const queryClient = useQueryClient();
  const [eventSearch, setEventSearch] = useState('');
  const [eventStatusFilter, setEventStatusFilter] = useState('');
  const [eventSort, setEventSort] = useState<'upcoming' | 'newest' | 'name'>('upcoming');
  const [posterModal, setPosterModal] = useState<{ title: string; url: string } | null>(null);
  const [expandedDesc, setExpandedDesc] = useState<Record<string, boolean>>({});

  const eventsQuery = useQuery({
    queryKey: ['student-published-events'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_student_events_with_counts');
      if (error) throw error;
      const list = (data ?? []) as Array<Record<string, unknown>>;
      const posterEntries = await Promise.all(
        list
          .filter((ev) => Boolean(ev.poster_path))
          .map(async (ev) => {
            const { data: signed } = await supabase.storage
              .from('event-posters')
              .createSignedUrl(ev.poster_path as string, 1800)
              .catch(() => ({ data: null }));
            return [ev.id as string, signed?.signedUrl ?? null] as const;
          }),
      );
      const posterMap = new Map(posterEntries);
      return list.map((ev): Record<string, unknown> & { poster_signed_url: string | null } => ({
        ...ev,
        poster_signed_url: posterMap.get(ev.id as string) ?? null,
      }));
    },
  });

  const handleOpenPoster = async (eventName: string, posterPath: string) => {
    try {
      const { data, error } = await supabase.storage
        .from('event-posters')
        .createSignedUrl(posterPath, 300);
      if (error || !data?.signedUrl) throw error ?? new Error('Unable to load poster');
      setPosterModal({ title: eventName, url: data.signedUrl });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to load event poster.'));
    }
  };

  const eligibilityQuery = useStudentOdEligibility();
  const [eligModalOpen, setEligModalOpen] = useState(false);

  const handleRegister = async (eventId: string) => {
    if (eligibilityQuery.data && !eligibilityQuery.data.eligible) {
      setEligModalOpen(true);
      return;
    }
    try {
      const { error } = await supabase.rpc('student_register_for_event', {
        p_event_id: eventId,
      });
      if (error) throw error;
      toast.success('Successfully registered for event.');
      await queryClient.invalidateQueries({ queryKey: ['student-published-events'] });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to register for this event.'));
    }
  };

  const handleWithdraw = async (eventId: string) => {
    try {
      const { error } = await supabase.rpc('student_withdraw_from_event', {
        p_event_id: eventId,
      });
      if (error) throw error;
      toast.success('Registration withdrawn.');
      await queryClient.invalidateQueries({ queryKey: ['student-published-events'] });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to withdraw registration.'));
    }
  };

  const filteredEvents = (eventsQuery.data ?? [])
    .filter((ev) => {
      if (eventStatusFilter && ev.status !== eventStatusFilter) return false;
      const q = eventSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        String(ev.event_name ?? '').toLowerCase().includes(q) ||
        String(ev.club_name ?? '').toLowerCase().includes(q) ||
        String(ev.organizer ?? '').toLowerCase().includes(q) ||
        String(ev.venue ?? '').toLowerCase().includes(q) ||
        String(ev.category ?? ev.event_type ?? '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (eventSort === 'name') return String(a.event_name).localeCompare(String(b.event_name));
      if (eventSort === 'newest') return String(b.created_at).localeCompare(String(a.created_at));
      return String(a.start_date).localeCompare(String(b.start_date));
    });

  return (
    <AppShell
      title="Available Institutional Events"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Student', to: '/student/dashboard' },
        { label: 'Available Events' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Available Institutional Events"
          description="Browse upcoming workshops, symposiums, and department events and register for OD-eligible participation."
          roleLabel="Student Events"
          icon={Sparkles}
        />
        <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <input
            type="search"
            value={eventSearch}
            onChange={(e) => setEventSearch(e.target.value)}
            placeholder="Search events, clubs, organizers, venues..."
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-3 text-xs"
          />
          <select
            value={eventStatusFilter}
            onChange={(e) => setEventStatusFilter(e.target.value)}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-3 text-xs"
          >
            <option value="">All Event Statuses</option>
            <option value="registration_open">Registration Open</option>
            <option value="published">Published</option>
            <option value="registration_closed">Registration Closed</option>
          </select>
          <select
            value={eventSort}
            onChange={(e) => setEventSort(e.target.value as 'upcoming' | 'newest' | 'name')}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-3 text-xs"
          >
            <option value="upcoming">Sort: Upcoming Date</option>
            <option value="newest">Sort: Newest First</option>
            <option value="name">Sort: Event Name (A–Z)</option>
          </select>
        </div>

        {eventsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : eventsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(eventsQuery.error)}
            onRetry={() => eventsQuery.refetch()}
          />
        ) : filteredEvents.length === 0 ? (
          <EmptyStateCard
            title="No matching published events"
            description="Events published by Event Heads will appear here for registration."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
            {filteredEvents.map((ev) => {
              const e = ev as Record<string, unknown>;
              const evId = String(e.id);
              const activeCount = Number(e.active_registered_count ?? 0);
              const otherCount = Number(e.other_registered_count ?? 0);
              const maxCap = typeof e.max_capacity === 'number' ? e.max_capacity : null;
              const remainingSlots =
                maxCap !== null ? Math.max(0, Number(e.remaining_slots ?? maxCap - activeCount)) : null;
              const myRegStatus = (e.my_registration_status as string | null) ?? null;
              const myRegSource = (e.my_registration_source as string | null) ?? null;
              const isRegistered = myRegStatus === 'registered';
              const addedByEventHead = isRegistered && myRegSource === 'event_head_added';
              const isOpen = e.status === 'published' || e.status === 'registration_open';
              const capReached = maxCap !== null && activeCount >= maxCap;
              const progressPct = maxCap && maxCap > 0 ? Math.min(100, Math.round((activeCount / maxCap) * 100)) : 0;
              const descText = String(e.description ?? '').trim();
              const isDescExpanded = Boolean(expandedDesc[evId]);

              return (
                <div
                  key={evId}
                  className="h-full rounded-2xl border border-border-subtle bg-surface-white overflow-hidden shadow-rec-card flex flex-col"
                >
                  {/* 1. Event Poster */}
                  {e.poster_signed_url ? (
                    <button
                      type="button"
                      onClick={() => setPosterModal({ title: String(e.event_name), url: String(e.poster_signed_url) })}
                      className="group relative w-full h-44 bg-[#FBF7FE] border-b border-border-subtle overflow-hidden focus:outline-none shrink-0"
                      aria-label={`View full poster for ${String(e.event_name)}`}
                    >
                      <img
                        src={String(e.poster_signed_url)}
                        alt={`${String(e.event_name)} poster`}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                      <span className="absolute bottom-2 right-2 rounded-full bg-[#4C0070]/85 px-2.5 py-0.5 text-[10px] font-bold text-white">
                        Tap to zoom
                      </span>
                    </button>
                  ) : (
                    <div className="h-2 bg-gradient-to-r from-[#681B91] via-[#E9B949] to-[#4C0070] shrink-0" />
                  )}

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3 min-w-0">
                    <div className="space-y-2.5 min-w-0">
                      {/* 2. Category, Club & Status Badges */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <Badge variant="lavender">
                            {String(e.category || e.event_type || 'Event')}
                          </Badge>
                          {Boolean(e.club_name) && <Badge variant="gold">{String(e.club_name)}</Badge>}
                        </div>
                        <Badge variant={isOpen ? 'approved' : 'muted'} className="shrink-0">
                          {String(e.status).replace(/_/g, ' ').toUpperCase()}
                        </Badge>
                      </div>

                      {/* 3. Event Title, 4. Created by, 5. Organizer */}
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-base font-extrabold text-primary leading-snug break-words">
                          {String(e.event_name)}
                        </h3>
                        <p className="text-xs font-semibold text-[#681B91] break-words">
                          Created by: {String(e.event_head_name || 'Faculty Organizer')}
                        </p>
                        {Boolean(e.organizer) && (
                          <p className="text-xs text-text-muted break-words">
                            Organizer: {String(e.organizer)}
                          </p>
                        )}
                      </div>

                      {/* 6. Event Description */}
                      {descText && (
                        <div className="space-y-1">
                          <p className={`text-xs text-on-surface-variant leading-relaxed ${isDescExpanded ? '' : 'line-clamp-2'}`}>
                            {descText}
                          </p>
                          {descText.length > 90 && (
                            <button
                              type="button"
                              onClick={() => setExpandedDesc((prev) => ({ ...prev, [evId]: !prev[evId] }))}
                              className="text-[11px] font-bold text-[#681B91] hover:underline"
                            >
                              {isDescExpanded ? 'Show less' : 'Read more'}
                            </button>
                          )}
                        </div>
                      )}

                      {/* 7. Event Information */}
                      <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-surface-container-low p-3 text-xs text-text-primary">
                        <span className="inline-flex items-center gap-2">
                          <Calendar className="h-3.5 w-3.5 text-primary-container shrink-0" />
                          <span>
                            {formatDateReadable(String(e.start_date))}
                            {e.end_date !== e.start_date ? ` – ${formatDateReadable(String(e.end_date))}` : ''}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <Clock className="h-3.5 w-3.5 text-primary-container shrink-0" />
                          <span>
                            {formatTime12h(String(e.start_time))} – {formatTime12h(String(e.end_time))}
                          </span>
                        </span>
                        {Boolean(e.venue) && (
                          <span className="inline-flex items-center gap-2">
                            <MapPin className="h-3.5 w-3.5 text-primary-container shrink-0" />
                            <span className="break-words">{String(e.venue)}</span>
                          </span>
                        )}
                      </div>

                      {/* 8. Registration Statistics */}
                      <div className="rounded-xl border border-primary/15 bg-[#FBF7FE] p-3 space-y-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-text-secondary inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-primary shrink-0" />
                            Capacity: <strong>{maxCap !== null ? maxCap : 'Unlimited'}</strong> • Registered: <strong>{activeCount}</strong>
                          </span>
                          <span className="font-bold text-primary">
                            {maxCap !== null
                              ? capReached
                                ? 'Registration Full'
                                : `Available Slots: ${remainingSlots}`
                              : 'Open Capacity'}
                          </span>
                        </div>
                        {maxCap !== null && (
                          <div className="h-1.5 w-full rounded-full bg-primary/15 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#681B91] to-[#E9B949] transition-all duration-300"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        )}
                        {isRegistered && (
                          <p className="text-[11px] text-primary font-semibold">
                            Other Registered Students: {otherCount}
                          </p>
                        )}
                      </div>

                      {/* 9. Registration Deadline */}
                      {Boolean(e.registration_deadline_date) && (
                        <p className="text-[11px] font-semibold text-[#B78103]">
                          Registration Deadline: {formatDateReadable(String(e.registration_deadline_date))}{' '}
                          {e.registration_deadline_time ? formatTime12h(String(e.registration_deadline_time)) : ''}
                        </p>
                      )}
                      {addedByEventHead && (
                        <div className="rounded-lg border border-[#FFE082] bg-[#FFF8E1] p-2.5 text-[11px] font-semibold text-[#795900] flex items-start gap-2">
                          <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>
                            You have been registered for this event by the Event Head. Your attendance is mandatory.
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-surface-container flex flex-wrap items-center justify-between gap-2">
                      {Boolean(e.poster_path) && !e.poster_signed_url && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleOpenPoster(String(e.event_name), String(e.poster_path))}
                        >
                          <ImageIcon className="mr-1 h-3.5 w-3.5" />
                          View Poster
                        </Button>
                      )}
                      {isRegistered ? (
                        <>
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1E7E34]">
                            <CheckCircle2 className="h-4 w-4" />
                            You are registered
                          </span>
                          {addedByEventHead ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF8E1] px-2.5 py-1 text-[11px] font-semibold text-[#795900]">
                              <Lock className="h-3 w-3" />
                              Added by Event Head — withdrawal restricted
                            </span>
                          ) : (
                            isOpen && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleWithdraw(String(e.id))}
                              >
                                Withdraw
                              </Button>
                            )
                          )}
                        </>
                      ) : (
                        <Button
                          size="sm"
                          className="flex-1"
                          disabled={!isOpen || capReached}
                          onClick={() => void handleRegister(String(e.id))}
                        >
                          <Sparkles className="h-4 w-4" />
                          {capReached
                            ? 'Registration Full'
                            : isOpen
                              ? 'Register for Event'
                              : 'Registration Closed'}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {eligibilityQuery.data && (
          <OdEligibilityRestrictionModal
            open={eligModalOpen}
            onOpenChange={setEligModalOpen}
            eligibility={eligibilityQuery.data}
          />
        )}

        <Dialog open={Boolean(posterModal)} onOpenChange={(o) => !o && setPosterModal(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{posterModal?.title} — Event Poster</DialogTitle>
            </DialogHeader>
            {posterModal && (
              <img
                src={posterModal.url}
                alt={posterModal.title}
                className="w-full max-h-[70vh] rounded-lg object-contain bg-surface-container-low"
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
