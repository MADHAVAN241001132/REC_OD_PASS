import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { ROLE_HOME_ROUTES } from '@/lib/constants';
import type { AppRole } from '@/types/domain';
import { CardSkeleton } from '@/components/shared/cards';

export function ProtectedRoute({
  allowedRoles,
  allowFirstLoginPage = false,
}: {
  allowedRoles?: AppRole[];
  allowFirstLoginPage?: boolean;
}) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas-base p-6">
        <CardSkeleton count={6} />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (user.must_change_password && !allowFirstLoginPage) {
    return <Navigate to="/change-password" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={ROLE_HOME_ROUTES[user.role]} replace />;
  }

  return <Outlet />;
}
