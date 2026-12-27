import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

type ReviewerAlertRole = 'class_incharge' | 'mentor' | 'ahod' | 'hod';

interface UrgentAlertRow {
  stage: string;
  role_key: string;
  today_date: string;
  tomorrow_date: string;
  today_count: number;
  tomorrow_count: number;
  overdue_count: number;
  total_urgent_count: number;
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
    refetchInterval: 30_000,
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
  if (!alert || alert.total_urgent_count <= 0) return null;

  return (
    <div className="rounded-2xl border-2 border-[#E9B949] bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0058] p-4 sm:p-5 text-white shadow-lg">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E9B949] text-[#3B0058]">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-[#E9B949] text-[#3B0058] hover:bg-[#E9B949] font-extrabold text-[10px]">
                HIGH PRIORITY • URGENT APPROVAL
              </Badge>
              <span className="text-[11px] font-semibold text-[#F7DC88] inline-flex items-center gap-1">
                <CalendarClock className="h-3.5 w-3.5" />
                {cfg.stageLabel}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              Urgent OD Approval Required
            </h3>
            <p className="text-xs sm:text-sm text-white/85">
              You have pending OD applications requiring attention before tomorrow&apos;s events.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/25 border border-red-300/40 px-2.5 py-1 text-xs font-bold text-white">
                OD Today
                <span className="rounded bg-red-500 px-1.5 py-0.5 text-[11px] font-extrabold">{alert.today_count}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/25 border border-amber-300/40 px-2.5 py-1 text-xs font-bold text-white">
                OD Tomorrow
                <span className="rounded bg-amber-400 text-[#3B0058] px-1.5 py-0.5 text-[11px] font-extrabold">{alert.tomorrow_count}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 border border-white/25 px-2.5 py-1 text-xs font-bold text-white">
                Overdue
                <span className="rounded bg-rose-700 px-1.5 py-0.5 text-[11px] font-extrabold">{alert.overdue_count}</span>
              </span>
            </div>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => navigate(cfg.queuePath)}
          className="bg-[#E9B949] text-[#3B0058] hover:bg-[#f2cb68] font-bold shrink-0 self-start lg:self-center"
        >
          View Urgent OD Requests
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
