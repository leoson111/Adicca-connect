import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import AdminPage from './pages/Admin';
import SharePage from './pages/Share';
import ViewPage from './pages/View';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/share/:id" element={<SharePage />} />
        <Route path="/view/:id" element={<ViewPage />} />
        <Route path="*" element={<div className="p-10 text-center text-slate-500">Page not found</div>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
