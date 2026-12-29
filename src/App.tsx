import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/contexts/AuthContext';
import { RealtimeSyncProvider } from '@/contexts/RealtimeSyncContext';
import { ProtectedRoute } from '@/routes/ProtectedRoute';
import { PdfExportStudioModal } from '@/components/shared/PdfExportStudioModal';
import { GlobalLoaderOverlay } from '@/components/shared/RecLoader';

import { LoginPage } from '@/features/authentication/LoginPage';
import { RoleSelectionPage } from '@/features/authentication/RoleSelectionPage';
import { ForgotPasswordPage } from '@/features/authentication/ForgotPasswordPage';
import { ResetPasswordPage } from '@/features/authentication/ResetPasswordPage';
import { ChangePasswordPage } from '@/features/authentication/ChangePasswordPage';
import { ProfilePage } from '@/features/authentication/ProfilePage';

import { AdminDashboard } from '@/features/admin/AdminDashboard';
import { UserManagementPage } from '@/features/admin/UserManagementPage';
import { RoleAssignmentsPage } from '@/features/admin/RoleAssignmentsPage';
import { NotificationLogsPage } from '@/features/admin/NotificationLogsPage';
import { PasswordResetRequestsPage } from '@/features/admin/PasswordResetRequestsPage';
import {
  AdminEventsPage,
  AdminOdRecordsPage,
  AuditLogsPage,
  SystemSettingsPage,
} from '@/features/admin/AdminSubPages';

import { AcademicManagementHub } from '@/features/academic-management/AcademicManagementHub';
import {
  AcademicPeriodsPage,
  ClassesPage,
  DepartmentsPage,
  FacultyManagementPage,
  StudentManagementPage,
  SubjectsAndMappingsPage,
} from '@/features/academic-management/AcademicEntityPages';
import { BulkImportPage } from '@/features/academic-management/BulkImportPage';
import { TimetableManagementPage } from '@/features/timetable/TimetableManagementPage';

import { StudentDashboard } from '@/features/student/StudentDashboard';
import { ApplyOdPage } from '@/features/student/ApplyOdPage';
import { AppShell } from '@/layouts/AppShell';
import { StudentEventsPage } from '@/features/student/StudentEventsPage';
import { StudentCertificatesPage } from '@/features/certificates/StudentCertificatesPage';
import { CertificateViewerRoute } from '@/features/certificates/CertificateViewerRoute';
import { FacultyCertificatesPage } from '@/features/certificates/FacultyCertificatesPage';
import { FacultyEnrolledStudentsPage } from '@/features/faculty/FacultyEnrolledStudentsPage';
import {
  StudentPassesPage,
  StudentRecordsPage,
  StudentTimetablePage,
} from '@/features/student/StudentRecordsAndPasses';

import {
  AhodDashboard,
  AhodListPage,
  AhodStudentsPage,
} from '@/features/ahod/AhodPortal';

import {
  HodApprovedAndRevokedPage,
  HodDashboard,
  HodPendingApprovalsPage,
} from '@/features/hod/HodPortal';
import { HodSignaturePage } from '@/features/hod/HodSignaturePage';
import {
  HodAnalyticsPage,
  HodReportsPage,
} from '@/features/reports/HodAnalyticsAndReports';
import { RoleReportsPage } from '@/features/reports/RoleReportsPage';

import {
  EventHeadDashboard,
  EventHeadRecordsPage,
  EventHeadRetrospectivePage,
  EventTrackingPage,
  ManageEventParticipantsPage,
  MyEventsPage,
} from '@/features/events/EventHeadPortal';
import { CreateEventWizard } from '@/features/events/CreateEventWizard';
import { EventWiseApprovalCenter } from '@/features/events/EventWiseApprovalCenter';

import {
  ClassInchargeAnalyticsPage,
  ClassInchargeDashboard,
  ClassInchargePendingPage,
  ClassInchargeRecordsPage,
  ClassInchargeStudentsPage,
} from '@/features/class-incharge/ClassInchargePortal';

import {
  MentorDashboard,
  MentorHistoryPage,
  MentorIndividualHistoryPage,
  MentorMenteesPage,
  MentorPendingPage,
  MentorRecordsPage,
} from '@/features/mentor/MentorPortal';

import {
  FacultyClassSummaryPage,
  FacultyDashboard,
  FacultyOdNotificationsPage,
  FacultyTimetablePage,
  FacultyVerifyPassPage,
} from '@/features/faculty/FacultyPortal';

import { VerifyPassPage } from '@/features/verification/VerifyPassPage';
import { NotificationsPage } from '@/features/notifications/NotificationsPage';
import { HelpSupportPage } from '@/features/support/HelpSupportPage';
import { AdminSupportPage } from '@/features/admin/AdminSupportPage';
import { MaintenanceScreen } from '@/features/admin/MaintenanceControlCentre';
import { AdminCertificateControlCentre } from '@/features/admin/AdminCertificateControlCentre';
import { useAuth } from '@/contexts/AuthContext';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { useEffect, useState, useCallback } from 'react';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function MaintenanceGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<{
    is_enabled: boolean;
    active: boolean;
    allowed: boolean;
    is_admin: boolean;
    mode: 'immediate' | 'scheduled' | 'emergency';
    title: string;
    message: string;
    start_at: string | null;
    end_at: string | null;
    auto_deactivate: boolean;
    allowlist_count: number;
  } | null>(null);

  const checkStatus = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const { data } = await supabase.rpc('get_maintenance_status');
      if (data) setStatus(data as typeof status);
    } catch {
      // Keep operational if status check fails transiently
    }
  }, []);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus, user?.id]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const ch = supabase
      .channel('maintenance-gate-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance_settings' }, () => {
        void checkStatus();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance_allowlist' }, () => {
        void checkStatus();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [checkStatus]);

  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  const isPublicBypass = path === '/login' || path.startsWith('/verify/');

  if (status?.active && !status.allowed && !status.is_admin && !isPublicBypass && user) {
    return <MaintenanceScreen status={status} onRetry={() => void checkStatus()} />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RealtimeSyncProvider>
          <MaintenanceGate>
          <BrowserRouter>
          <Routes>
            {/* Public routes */}
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify/:token" element={<VerifyPassPage />} />

            {/* Authenticated common routes */}
            <Route element={<ProtectedRoute allowFirstLoginPage />}>
              <Route path="/change-password" element={<ChangePasswordPage />} />
            </Route>

            <Route element={<ProtectedRoute />}>
              <Route path="/select-role" element={<RoleSelectionPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/support" element={<HelpSupportPage />} />
              <Route path="/certificates/view/:submissionId" element={<CertificateViewerRoute />} />
            </Route>

            {/* Admin Portal */}
            <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
              <Route path="/admin/dashboard" element={<AdminDashboard />} />
              <Route path="/admin/users" element={<UserManagementPage />} />
              <Route path="/admin/password-resets" element={<PasswordResetRequestsPage />} />
              <Route path="/admin/assignments" element={<RoleAssignmentsPage />} />
              <Route path="/admin/academic" element={<AcademicManagementHub />} />
              <Route path="/admin/academic/departments" element={<DepartmentsPage />} />
              <Route path="/admin/academic/periods" element={<AcademicPeriodsPage />} />
              <Route path="/admin/academic/classes" element={<ClassesPage />} />
              <Route path="/admin/academic/faculty" element={<FacultyManagementPage />} />
              <Route path="/admin/academic/students" element={<StudentManagementPage />} />
              <Route path="/admin/academic/subjects" element={<SubjectsAndMappingsPage />} />
              <Route path="/admin/academic/timetable" element={<TimetableManagementPage />} />
              <Route path="/admin/academic/import" element={<BulkImportPage />} />
              <Route path="/admin/od-records" element={<AdminOdRecordsPage />} />
          <Route path="/admin/certificate-restrictions" element={<AdminCertificateControlCentre />} />
              <Route path="/admin/events" element={<AdminEventsPage />} />
              <Route path="/admin/notification-logs" element={<NotificationLogsPage />} />
              <Route path="/admin/audit-logs" element={<AuditLogsPage basePath="/admin" />} />
              <Route path="/admin/reports" element={<HodReportsPage basePath="/admin" />} />
              <Route path="/admin/support" element={<AdminSupportPage />} />
              <Route path="/admin/settings" element={<SystemSettingsPage />} />
            </Route>

            {/* Student Portal */}
            <Route element={<ProtectedRoute allowedRoles={['student']} />}>
              <Route path="/student/dashboard" element={<StudentDashboard />} />
              <Route path="/student/apply" element={<ApplyOdPage />} />
              <Route path="/student/events" element={<StudentEventsPage />} />
              <Route path="/student/records" element={<StudentRecordsPage />} />
              <Route path="/student/passes" element={<StudentPassesPage />} />
              <Route path="/student/timetable" element={<StudentTimetablePage />} />
              <Route path="/student/certificates" element={<AppShell title="My Event Certificates"><StudentCertificatesPage /></AppShell>} />
              <Route path="/student/reports" element={<RoleReportsPage role="student" basePath="/student" />} />
            </Route>

            {/* Faculty Portal */}
            <Route element={<ProtectedRoute allowedRoles={['faculty']} />}>
              <Route path="/faculty/dashboard" element={<FacultyDashboard />} />
              <Route path="/faculty/timetable/today" element={<FacultyTimetablePage mode="today" />} />
              <Route path="/faculty/timetable/weekly" element={<FacultyTimetablePage mode="weekly" />} />
              <Route path="/faculty/notifications" element={<FacultyOdNotificationsPage />} />
              <Route path="/faculty/enrolled-students" element={<FacultyEnrolledStudentsPage />} />
              <Route path="/faculty/class-summary" element={<FacultyClassSummaryPage />} />
              <Route path="/faculty/student-search" element={<Navigate to="/faculty/class-summary" replace />} />
              <Route path="/faculty/verify" element={<FacultyVerifyPassPage />} />
              <Route path="/faculty/events/create" element={<CreateEventWizard />} />
              <Route path="/faculty/events" element={<MyEventsPage />} />
              <Route path="/faculty/events/tracking" element={<EventTrackingPage />} />
              <Route path="/faculty/events/:eventId/edit" element={<CreateEventWizard />} />
              <Route path="/faculty/events/:eventId" element={<ManageEventParticipantsPage />} />
              <Route path="/faculty/reports" element={<RoleReportsPage role="faculty" basePath="/faculty" />} />
            </Route>

            {/* Class Incharge Portal */}
            <Route element={<ProtectedRoute allowedRoles={['class_incharge']} />}>
              <Route path="/class-incharge/dashboard" element={<ClassInchargeDashboard />} />
              <Route path="/class-incharge/pending" element={<ClassInchargePendingPage />} />
              <Route path="/class-incharge/approved" element={<ClassInchargeRecordsPage mode="approved" />} />
              <Route path="/class-incharge/rejected" element={<ClassInchargeRecordsPage mode="rejected" />} />
              <Route path="/class-incharge/revoked" element={<ClassInchargeRecordsPage mode="revoked" />} />
              <Route path="/class-incharge/students" element={<ClassInchargeStudentsPage />} />
              <Route path="/class-incharge/timetable" element={<Navigate to="/class-incharge/dashboard" replace />} />
              <Route path="/class-incharge/analytics" element={<ClassInchargeAnalyticsPage />} />
              <Route path="/class-incharge/reports" element={<RoleReportsPage role="class_incharge" basePath="/class-incharge" />} />
            </Route>

            {/* Mentor Portal */}
            <Route element={<ProtectedRoute allowedRoles={['mentor']} />}>
              <Route path="/mentor/dashboard" element={<MentorDashboard />} />
              <Route path="/mentor/pending" element={<MentorPendingPage />} />
              <Route path="/mentor/approved" element={<MentorRecordsPage mode="approved" />} />
              <Route path="/mentor/rejected" element={<MentorRecordsPage mode="rejected" />} />
              <Route path="/mentor/revoked" element={<MentorRecordsPage mode="revoked" />} />
              <Route path="/mentor/mentees" element={<MentorMenteesPage />} />
              <Route path="/mentor/mentees/:studentId" element={<MentorIndividualHistoryPage />} />
              <Route path="/mentor/history" element={<MentorHistoryPage />} />
              <Route path="/mentor/reports" element={<RoleReportsPage role="mentor" basePath="/mentor" />} />
            </Route>

            {/* AHOD Portal */}
            <Route element={<ProtectedRoute allowedRoles={['ahod']} />}>
              <Route path="/ahod/dashboard" element={<AhodDashboard />} />
              <Route path="/ahod/pending" element={<AhodListPage mode="pending" />} />
              <Route path="/ahod/event-ods" element={<EventWiseApprovalCenter role="ahod" />} />
              <Route path="/ahod/approved" element={<AhodListPage mode="approved" />} />
              <Route path="/ahod/rejected" element={<AhodListPage mode="rejected" />} />
              <Route path="/ahod/revoked" element={<AhodListPage mode="revoked" />} />
              <Route path="/ahod/students" element={<AhodStudentsPage />} />
              <Route path="/ahod/reports" element={<RoleReportsPage role="ahod" basePath="/ahod" />} />
            </Route>

            {/* HOD Portal */}
            <Route element={<ProtectedRoute allowedRoles={['hod']} />}>
              <Route path="/hod/dashboard" element={<HodDashboard />} />
              <Route path="/hod/pending" element={<HodPendingApprovalsPage />} />
              <Route path="/hod/event-ods" element={<EventWiseApprovalCenter role="hod" />} />
              <Route path="/hod/signature" element={<HodSignaturePage />} />
              <Route path="/hod/approved" element={<HodApprovedAndRevokedPage mode="approved" />} />
              <Route path="/hod/rejected" element={<HodApprovedAndRevokedPage mode="rejected" />} />
              <Route path="/hod/revoked" element={<HodApprovedAndRevokedPage mode="revoked" />} />
              <Route path="/hod/analytics" element={<HodAnalyticsPage basePath="/hod" />} />
              <Route path="/hod/reports" element={<HodReportsPage basePath="/hod" />} />
            </Route>

            {/* Event Head Portal */}
            <Route element={<ProtectedRoute allowedRoles={['event_head']} />}>
              <Route path="/event-head/dashboard" element={<EventHeadDashboard />} />
              <Route path="/event-head/retrospective" element={<EventHeadRetrospectivePage />} />
              <Route path="/event-head/create" element={<CreateEventWizard />} />
              <Route path="/event-head/events" element={<MyEventsPage />} />
              <Route
                path="/event-head/events/:eventId/edit"
                element={<CreateEventWizard />}
              />
              <Route
                path="/event-head/events/:eventId"
                element={<ManageEventParticipantsPage />}
              />
              <Route path="/event-head/tracking" element={<EventTrackingPage />} />
              <Route path="/event-head/certificates" element={<AppShell title="Post-Event Certificates & Drive"><FacultyCertificatesPage /></AppShell>} />
              <Route path="/event-head/approved" element={<EventHeadRecordsPage mode="approved" />} />
              <Route path="/event-head/rejected" element={<EventHeadRecordsPage mode="rejected" />} />
              <Route path="/event-head/revoked" element={<EventHeadRecordsPage mode="revoked" />} />
            </Route>

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </BrowserRouter>
        <Toaster position="top-right" richColors closeButton />
        <PdfExportStudioModal />
        <GlobalLoaderOverlay />
          </MaintenanceGate>
        </RealtimeSyncProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
