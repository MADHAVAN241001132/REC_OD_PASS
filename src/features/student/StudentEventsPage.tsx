import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, CheckCircle2, Clock, MapPin, Sparkles, Users } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
        .select('*, event_participants(id, student_id, registration_status, status)')
        .neq('status', 'draft')
        .order('start_date', { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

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

  return (
    <AppShell
      title="Available Institutional Events"
      breadcrumbs={[
        { label: 'Student', to: '/student/dashboard' },
        { label: 'Available Events' },
      ]}
    >
      <div className="space-y-4">
        {eventsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : eventsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(eventsQuery.error)}
            onRetry={() => eventsQuery.refetch()}
          />
        ) : (eventsQuery.data ?? []).length === 0 ? (
          <EmptyStateCard
            title="No published events available"
            description="Events published by Event Heads will appear here for registration."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {(eventsQuery.data ?? []).map((ev) => {
              const participants = (
                ev.event_participants as Array<{
                  student_id: string;
                  registration_status: string;
                  status: string;
                }> | null
              ) ?? [];
              const activeRegs = participants.filter((p) => p.registration_status === 'registered');
              const myReg = activeRegs.find((p) => p.student_id === myStudentId);
              const isOpen = ev.status === 'published' || ev.status === 'registration_open';
              const capReached =
                typeof ev.max_capacity === 'number' && activeRegs.length >= ev.max_capacity;

              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Badge variant="lavender">
                          {ev.category || ev.event_type || 'Event'}
                        </Badge>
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
                  </div>

                  <div className="pt-2 border-t border-surface-container flex items-center justify-between gap-2">
                    {myReg ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1E7E34]">
                          <CheckCircle2 className="h-4 w-4" />
                          Registered ({myReg.status})
                        </span>
                        {isOpen && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleWithdraw(ev.id)}
                          >
                            Withdraw
                          </Button>
                        )}
                      </>
                    ) : (
                      <Button
                        size="sm"
                        className="w-full"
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
              );
            })}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}
