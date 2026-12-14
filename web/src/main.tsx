import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { AuthProvider, initTheme } from './lib/auth';
import AdminLayout from './components/AdminLayout';
import LoginPage from './pages/admin/Login';
import Dashboard from './pages/admin/Dashboard';
import LiveSessions from './pages/admin/LiveSessions';
import History from './pages/admin/History';
import Users from './pages/admin/Users';
import Health from './pages/admin/Health';
import Audit from './pages/admin/Audit';
import Settings from './pages/admin/Settings';
import SharePage from './pages/Share';
import ViewPage from './pages/View';
import ObsPage from './pages/Obs';

const path = window.location.pathname;
// Guest, viewer and OBS pages keep their own fixed look; only the admin app follows the theme.
if (!path.startsWith('/share') && !path.startsWith('/view') && !path.startsWith('/obs')) initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/share/:id" element={<SharePage />} />
        <Route path="/view/:id" element={<ViewPage />} />
        <Route path="/obs/:id" element={<ObsPage />} />
        <Route path="/login" element={<AuthProvider><LoginPage /></AuthProvider>} />
        <Route path="/admin" element={<AuthProvider><AdminLayout /></AuthProvider>}>
          <Route index element={<Dashboard />} />
          <Route path="live" element={<LiveSessions />} />
          <Route path="history" element={<History />} />
          <Route path="users" element={<Users />} />
          <Route path="health" element={<Health />} />
          <Route path="audit" element={<Audit />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<div className="p-10 text-center text-slate-500">Page not found</div>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
