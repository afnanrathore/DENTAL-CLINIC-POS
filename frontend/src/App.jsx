import { Navigate, Route, Routes } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuth } from './context.jsx';
import { DESK_ROLES } from './desk.js';
import Account from './pages/Account.jsx';
import Appointments from './pages/Appointments.jsx';
import Audit from './pages/Audit.jsx';
import Backups from './pages/Backups.jsx';
import Billing from './pages/Billing.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Inventory from './pages/Inventory.jsx';
import Login from './pages/Login.jsx';
import PatientFile from './pages/PatientFile.jsx';
import Patients from './pages/Patients.jsx';
import Prescriptions from './pages/Prescriptions.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';
import Shell from './Shell.jsx';

function Private({ children }) {
  const { user, ready, logout } = useAuth();
  useEffect(() => {
    if (user && !DESK_ROLES.includes(user.role)) logout();
  }, [user, logout]);
  if (!ready) return <div className="p-8 text-sm">Opening the clinic desk…</div>;
  if (!user || !DESK_ROLES.includes(user.role)) return <Navigate to="/login" replace />;
  return children;
}

function Role({ roles, children }) {
  const { user } = useAuth();
  if (!roles.includes(user.role)) {
    return <p className="p-6 text-sm">Your role does not include this screen.</p>;
  }
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Private><Shell /></Private>}>
        <Route index element={<Dashboard />} />
        <Route path="patients" element={<Patients />} />
        <Route path="patients/:id" element={<PatientFile />} />
        <Route path="appointments" element={<Appointments />} />
        <Route path="prescriptions" element={<Prescriptions />} />
        <Route path="billing" element={<Role roles={['admin', 'receptionist']}><Billing /></Role>} />
        <Route path="billing/:id" element={<Role roles={['admin', 'receptionist']}><Billing /></Role>} />
        <Route path="inventory" element={<Role roles={['admin', 'receptionist']}><Inventory /></Role>} />
        <Route path="reports" element={<Role roles={['admin', 'receptionist']}><Reports /></Role>} />
        <Route path="settings" element={<Settings />} />
        <Route path="audit" element={<Role roles={['admin']}><Audit /></Role>} />
        <Route path="backups" element={<Role roles={['admin']}><Backups /></Role>} />
        <Route path="account" element={<Account />} />
      </Route>
    </Routes>
  );
}
