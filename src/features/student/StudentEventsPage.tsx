import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, CheckCircle2, Clock, Image as ImageIcon, Lock, MapPin, Sparkles, Users } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useAuth } from '@/contexts/AuthContext';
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
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable, formatTime12h } from '@/lib/utils';

export function StudentEventsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [eventSearch, setEventSearch] = useState('');
  const [eventStatusFilter, setEventStatusFilter] = useState('');
  const [eventSort, setEventSort] = useState<'upcoming' | 'newest' | 'name'>('upcoming');
  const [posterModal, setPosterModal] = useState<{ title: string; url: string } | null>(null);

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id, department_id, year_of_study')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const eventsQuery = useQuery({
    queryKey: ['student-published-events'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*, event_participants(id, student_id, registration_status, registration_source, status)')
        .neq('status', 'draft')
        .order('start_date', { ascending: true });
      if (error) throw error;
      const list = data ?? [];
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
      return list.map((ev) => ({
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

  const handleRegister = async (eventId: string) => {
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

  const myStudentId = studentQuery.data?.id;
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
          <ResponsiveCardGrid variant="detail">
            {filteredEvents.map((ev) => {
              const participants = (
                ev.event_participants as Array<{
                  student_id: string;
                  registration_status: string;
                  registration_source?: string | null;
                  status: string;
                }> | null
              ) ?? [];
              const activeRegs = participants.filter((p) => p.registration_status === 'registered');
              const myReg = activeRegs.find((p) => p.student_id === myStudentId);
              const addedByEventHead = myReg?.registration_source === 'event_head_added';
              const isOpen = ev.status === 'published' || ev.status === 'registration_open';
              const capReached =
                typeof ev.max_capacity === 'number' && activeRegs.length >= ev.max_capacity;

              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-border-subtle bg-surface-white overflow-hidden shadow-rec-card flex flex-col justify-between"
                >
                  {/* Event Poster Thumbnail */}
                  {ev.poster_signed_url ? (
                    <button
                      type="button"
                      onClick={() => setPosterModal({ title: ev.event_name, url: ev.poster_signed_url! })}
                      className="group relative w-full bg-[#FBF7FE] border-b border-border-subtle overflow-hidden focus:outline-none"
                      aria-label={`View full poster for ${ev.event_name}`}
                    >
                      <img
                        src={ev.poster_signed_url}
                        alt={`${ev.event_name} poster`}
                        className="w-full h-44 object-contain mx-auto transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                      <span className="absolute bottom-2 right-2 rounded-full bg-[#4C0070]/85 px-2.5 py-0.5 text-[10px] font-bold text-white">
                        Tap to zoom
                      </span>
                    </button>
                  ) : (
                    <div className="h-1.5 bg-gradient-to-r from-[#681B91] via-[#E9B949] to-[#4C0070]" />
                  )}

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="lavender">
                            {ev.category || ev.event_type || 'Event'}
                          </Badge>
                          {ev.club_name && <Badge variant="gold">{ev.club_name}</Badge>}
                        </div>
                        <h3 className="mt-1.5 text-base font-extrabold text-primary">
                          {ev.event_name}
                        </h3>
                        {ev.organizer && (
                          <p className="text-xs text-text-muted">Organizer: {ev.organizer}</p>
                        )}
                      </div>
                      <Badge variant={isOpen ? 'approved' : 'muted'}>
                        {String(ev.status).replace(/_/g, ' ').toUpperCase()}
                      </Badge>
                    </div>

                    {ev.description && (
                      <p className="text-xs text-on-surface-variant line-clamp-2">
                        {ev.description}
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-primary-container shrink-0" />
                        {formatDateReadable(ev.start_date)}
                        {ev.end_date !== ev.start_date ? ` – ${formatDateReadable(ev.end_date)}` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-primary-container shrink-0" />
                        {formatTime12h(ev.start_time)} – {formatTime12h(ev.end_time)}
                      </span>
                      {ev.venue && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-primary-container shrink-0" />
                          {ev.venue}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-primary-container shrink-0" />
                        {activeRegs.length}
                        {ev.max_capacity ? ` / ${ev.max_capacity} slots` : ' registered (Unlimited)'}
                      </span>
                    </div>

                    {ev.registration_deadline_date && (
                      <p className="text-[11px] font-semibold text-[#B78103]">
                        Registration Deadline: {formatDateReadable(ev.registration_deadline_date)}{' '}
                        {ev.registration_deadline_time ? formatTime12h(ev.registration_deadline_time) : ''}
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
                    {ev.poster_path && !ev.poster_signed_url && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleOpenPoster(ev.event_name, ev.poster_path)}
                      >
                        <ImageIcon className="mr-1 h-3.5 w-3.5" />
                        View Poster
                      </Button>
                    )}
                    {myReg ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1E7E34]">
                          <CheckCircle2 className="h-4 w-4" />
                          Registered ({myReg.status})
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
                              onClick={() => void handleWithdraw(ev.id)}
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
                        onClick={() => void handleRegister(ev.id)}
                      >
                        <Sparkles className="h-4 w-4" />
                        {capReached
                          ? 'Capacity Reached'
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
          </ResponsiveCardGrid>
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
