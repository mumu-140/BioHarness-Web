import React from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Spinner } from '~/components/ui/primitives';
import LoginPage from '~/features/auth/LoginPage';
import { useAuth } from '~/lib/auth';
import AppShell from './AppShell';

function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--bh-bg-app)] text-[var(--bh-text-secondary)]">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  return <Outlet />;
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      { index: true, element: <Navigate to="/p" replace /> },
      { path: '/p', element: <AppShell initialMode="canvas" /> },
      { path: '/p/:pid', element: <AppShell initialMode="canvas" /> },
      { path: '/c', element: <AppShell initialMode="chat" /> },
      { path: '/c/:conversationId', element: <AppShell initialMode="chat" /> },
      { path: '/settings', element: <AppShell initialMode="settings" /> },
      { path: '*', element: <Navigate to="/p" replace /> },
    ],
  },
]);
