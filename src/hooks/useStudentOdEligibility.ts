import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

export interface BlockingSubmission {
  id: string;
  od_record_id: string;
  od_pass_id: string | null;
  event_name: string;
  event_date: string;
  status: string;
  remarks: string | null;
  rejection_reason: string | null;
  penalty_until: string | null;
}

export interface ActiveRestriction {
  id: string;
  restriction_type: 'missing_certificate' | 'rejection_penalty' | 'admin_manual';
  reason: string;
  starts_at: string;
  ends_at: string | null;
  submission_id: string | null;
}

export interface StudentOdEligibility {
  eligible: boolean;
  reason_code: string;
  message: string;
  penalty_until: string | null;
  blocking_submissions: BlockingSubmission[];
  active_restrictions: ActiveRestriction[];
}

const DEFAULT_ELIGIBILITY: StudentOdEligibility = {
  eligible: true,
  reason_code: 'OK',
  message: 'Eligible to apply for new OD requests and events.',
  penalty_until: null,
  blocking_submissions: [],
  active_restrictions: [],
};

export function useStudentOdEligibility(studentId?: string | null) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['student-od-eligibility', user?.id, studentId ?? 'self'],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_student_od_eligibility', {
        p_student_id: studentId ?? null,
      });
      if (error) throw error;
      return (data as unknown as StudentOdEligibility) || DEFAULT_ELIGIBILITY;
    },
  });

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return;
    const ch = supabase
      .channel(`od-eligibility-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_certificate_submissions' },
        () => queryClient.invalidateQueries({ queryKey: ['student-od-eligibility'] }),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'student_od_restrictions' },
        () => queryClient.invalidateQueries({ queryKey: ['student-od-eligibility'] }),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [user?.id, queryClient]);

  return query;
}
