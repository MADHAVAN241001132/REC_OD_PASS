import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  GraduationCap,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import {
  FeatureCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';

export function AcademicManagementHub() {
  const readinessQuery = useQuery({
    queryKey: ['academic-readiness'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('validate_academic_data_readiness');
      if (error) throw error;
      return (data as Record<string, number>) ?? {};
    },
  });

  const r = readinessQuery.data ?? {};

  return (
    <AppShell
      title="Academic Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic Management' },
      ]}
    >
      <div className="space-y-6">
        <ResponsiveCardGrid variant="metrics">
          <StatCard
            label="Classes Missing Timetable"
            value={r.classes_without_timetable ?? 0}
            icon={CalendarClock}
            accentTone={(r.classes_without_timetable ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Periods Missing Faculty"
            value={r.periods_without_faculty ?? 0}
            icon={UserCheck}
            accentTone={(r.periods_without_faculty ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Unassigned Students"
            value={r.students_without_class ?? 0}
            icon={GraduationCap}
            accentTone={(r.students_without_class ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Departments Missing Authorities"
            value={(r.departments_without_dept_head ?? 0) + (r.departments_without_hod ?? 0)}
            icon={CheckCircle2}
            accentTone={
              (r.departments_without_dept_head ?? 0) + (r.departments_without_hod ?? 0) > 0
                ? 'gold'
                : 'green'
            }
          />
        </ResponsiveCardGrid>

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Department Management"
            description="Configure REC departments, codes, Dept Heads and HODs."
            icon={Building2}
            to="/admin/academic/departments"
          />
          <FeatureCard
            title="Academic Years & Semesters"
            description="Manage current term, start/end dates and historical archives."
            icon={Calendar}
            to="/admin/academic/periods"
          />
          <FeatureCard
            title="Class & Section Management"
            description="Configure sections (A–E+) and assign Class Admins."
            icon={Users}
            to="/admin/academic/classes"
          />
          <FeatureCard
            title="Faculty Management"
            description="Manage faculty staff IDs, designations and assignments."
            icon={UserCheck}
            to="/admin/academic/faculty"
          />
          <FeatureCard
            title="Student Management"
            description="Manage roll numbers, class enrollments and transfers."
            icon={GraduationCap}
            to="/admin/academic/students"
          />
          <FeatureCard
            title="Subjects & Mappings"
            description="Core/elective/lab subjects, faculty and student enrollments."
            icon={BookOpen}
            to="/admin/academic/subjects"
          />
          <FeatureCard
            title="Timetable Engine"
            description="Centralized Mon–Sat timetables, conflict detection & holidays."
            icon={CalendarClock}
            to="/admin/academic/timetable"
            primaryEmphasis
          />
          <FeatureCard
            title="Bulk Excel & CSV Import"
            description="Download templates and validate/commit academic datasets."
            icon={Upload}
            to="/admin/academic/import"
          />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}
