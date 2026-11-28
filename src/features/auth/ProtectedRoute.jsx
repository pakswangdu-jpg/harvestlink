import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { ROLE_DASHBOARDS } from '../../utils/constants';

export default function ProtectedRoute({ allowedRoles, allowRejected = false }) {
  const { currentUser, loading, sessionStatus, refreshUser } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <main
        style={{
          alignItems: 'center',
          background: 'var(--page, #f7f8f5)',
          color: 'var(--ink, #182018)',
          display: 'flex',
          justifyContent: 'center',
          minHeight: '100vh',
          padding: '2rem',
        }}
      >
        Restoring your session...
      </main>
    );
  }

  if (!currentUser && sessionStatus === 'unverified_network') {
    return (
      <main
        style={{
          alignItems: 'center',
          background: 'var(--page, #f7f8f5)',
          color: 'var(--ink, #182018)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
          justifyContent: 'center',
          minHeight: '100vh',
          padding: '2rem',
          textAlign: 'center',
        }}
      >
        <p role="status" style={{ margin: 0 }}>
          Unable to verify your session right now due to a temporary connection issue.
        </p>
        <button type="button" className="btn btn-primary btn-md" onClick={() => { void refreshUser(); }}>
          Try again
        </button>
      </main>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!allowedRoles.includes(currentUser.role)) {
    return <Navigate to={currentUser.role === 'admin' ? '/' : ROLE_DASHBOARDS[currentUser.role] || '/'} replace />;
  }

  if (!allowRejected && ['farmer', 'stakeholder'].includes(currentUser.role) && currentUser.verificationStatus === 'rejected') {
    return <Navigate to="/profile" state={{ verificationRejected: true }} replace />;
  }

  return <Outlet />;
}
