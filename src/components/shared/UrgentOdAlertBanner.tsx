import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatDateReadable } from '@/lib/utils';

type ReviewerAlertRole = 'class_incharge' | 'mentor' | 'ahod' | 'hod';

interface UrgentAlertRow {
  stage: string;
  role_key: string;
  target_date: string;
  pending_count: number;
  individual_count: number;
  event_od_count: number;
}

const ROLE_CONFIG: Record<
  ReviewerAlertRole,
  { stageLabel: string; queuePath: string }
> = {
  class_incharge: {
    stageLabel: 'Class Incharge Review',
    queuePath: '/class-incharge/pending',
  },
  mentor: {
    stageLabel: 'Mentor Review',
    queuePath: '/mentor/pending',
  },
  ahod: {
    stageLabel: 'AHOD Review',
    queuePath: '/ahod/pending',
  },
  hod: {
    stageLabel: 'HOD Final Signature',
    queuePath: '/hod/pending',
  },
};

export function UrgentOdAlertBanner({ role }: { role: ReviewerAlertRole }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const cfg = ROLE_CONFIG[role];

  const alertQuery = useQuery({
    queryKey: ['urgent-tomorrow-od-alert', role],
    enabled: isSupabaseConfigured,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_urgent_tomorrow_od_alerts', {
        p_role: role,
      });
      if (error) throw error;
      const rows = (data ?? []) as UrgentAlertRow[];
      return rows[0] ?? null;
    },
  });

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const ch = supabase
      .channel(`urgent-od-alert-${role}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'od_records' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['urgent-tomorrow-od-alert', role] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [role, queryClient]);

  const alert = alertQuery.data;
  if (!alert || alert.pending_count <= 0) return null;

  return (
    <div className="rounded-2xl border-2 border-[#E9B949] bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0058] p-4 sm:p-5 text-white shadow-lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E9B949] text-[#3B0058]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-[#E9B949] text-[#3B0058] hover:bg-[#E9B949] font-extrabold text-[10px]">
                HIGH PRIORITY • TOMORROW&apos;S OD
              </Badge>
              <span className="text-[11px] font-semibold text-[#F7DC88] inline-flex items-center gap-1">
                <CalendarClock className="h-3.5 w-3.5" />
                {formatDateReadable(alert.target_date)} • {cfg.stageLabel}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-extrabold text-white">
              {alert.pending_count} Urgent Pending OD Request{alert.pending_count === 1 ? '' : 's'} Scheduled for Tomorrow
            </h3>
            <p className="text-xs text-white/85">
              Please review and process pending applications before tomorrow&apos;s classes begin
              {alert.event_od_count > 0
                ? ` (${alert.individual_count} Individual, ${alert.event_od_count} Event OD).`
                : '.'}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => navigate(cfg.queuePath)}
          className="bg-[#E9B949] text-[#3B0058] hover:bg-[#f2cb68] font-bold shrink-0"
        >
          View Pending OD Requests
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
