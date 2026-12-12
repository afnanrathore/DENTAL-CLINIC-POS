import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { CLIENT_VERSION } from './api.js';
import { useEffect, useState } from 'react';
import { useAuth } from './context.jsx';
import { DESK } from './desk.js';
import logo from './assets/logo.png';
import { hasUnsaved, subscribeUnsaved } from './unsaved.js';
import { Banner, ConfirmModal } from './ui.jsx';

const NAV = [
  ['/', 'Dashboard', ['admin', 'dentist', 'receptionist']],
  ['/patients', 'Patients', ['admin', 'dentist', 'receptionist']],
  ['/appointments', 'Appointments', ['admin', 'dentist', 'receptionist']],
  ['/prescriptions', 'Prescriptions', ['admin', 'dentist', 'receptionist']],
  ['/billing', 'Billing', ['admin', 'receptionist']],
  ['/inventory', 'Inventory', ['admin', 'receptionist']],
  ['/reports', 'Reports', ['admin', 'receptionist']],
  ['/settings', 'Clinic', ['admin', 'dentist', 'receptionist']],
  ['/audit', 'Audit', ['admin']],
  ['/backups', 'Backups', ['admin']],
];

export default function Shell() {
  const { user, clinic, online, health, outdated, expiresAt, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(Date.now());
  const [signOut, setSignOut] = useState(false);
  const [pending, setPending] = useState('');
  const [unsaved, setUnsavedFlag] = useState(hasUnsaved());
  useEffect(() => subscribeUnsaved(setUnsavedFlag), []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    function warn(event) {
      if (!hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  function leave(event, to) {
    if (!hasUnsaved() || location.pathname === to) return;
    event.preventDefault();
    setPending(to);
  }
  const minutesLeft = expiresAt ? Math.ceil((new Date(expiresAt).getTime() - now) / 60000) : null;
  return (
    <div className="min-h-screen">
      <aside className="flex flex-col bg-branddark text-stone-100 lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:w-60">
        <div className="flex shrink-0 items-center gap-3 px-4 py-5">
          <img src={logo} alt="Clinic logo" className="h-11 w-11 rounded-lg object-cover" />
          <div>
            <p className="font-serif text-lg leading-tight">{clinic?.name || 'Dental Clinic'}</p>
            <p className="text-xs uppercase tracking-wider text-stone-300">{DESK === 'admin' ? 'Admin desk' : DESK === 'clinic' ? 'Clinic desk' : 'Point of sale'}</p>
          </div>
        </div>
        <nav className="flex shrink-0 gap-1 overflow-x-auto px-2 pb-3 lg:block lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overflow-x-hidden">
          {NAV.filter((item) => item[2].includes(user.role)).map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={(event) => leave(event, to)}
              className={({ isActive }) => `block whitespace-nowrap rounded-md px-3 py-2 text-sm ${isActive ? 'bg-white/15 text-white' : 'text-stone-300 hover:bg-white/10'}`}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="shrink-0 border-t border-white/10 px-4 py-4 text-sm">
          <p className="font-semibold">{user.fullName}</p>
          <p className="capitalize text-stone-300">{user.role}</p>
          <p className={`mt-2 text-xs ${online ? 'text-emerald-300' : 'text-amber-300'}`}>
            {online ? 'Server connected' : 'Server unavailable'}
            {health?.version ? ` · v${health.version}` : ''}
          </p>
          <p className="mt-1 text-xs text-stone-400">Client {CLIENT_VERSION}{window.dentalDesktop ? ' · Windows desktop' : ''}</p>
          <div className="mt-3 flex gap-3 text-xs">
            <NavLink to="/account" className="underline" onClick={(event) => leave(event, '/account')}>Account</NavLink>
            <button type="button" className="underline" onClick={() => setSignOut(true)}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-5 lg:ml-60 lg:px-8">
        <div className="mb-4 space-y-2">
          {!online && <Banner tone="warn">The clinic server is unreachable. Unsaved form entries stay on this screen. Nothing has been saved.</Banner>}
          {minutesLeft != null && minutesLeft <= 30 && minutesLeft > 0 && <Banner tone="warn">This sign-in ends in {minutesLeft} minute{minutesLeft === 1 ? '' : 's'}. Save your work, then sign in again.</Banner>}
          {outdated && <Banner tone="error">This client is older than the server requires. Install the matching desktop update before continuing clinical work.</Banner>}
        </div>
        <Outlet />
      </main>
      {signOut && (
        <ConfirmModal title="Sign out" confirmLabel="Sign out" onClose={() => setSignOut(false)} onConfirm={() => { setSignOut(false); logout(); }}>
          {unsaved ? 'This page has entries that are not saved. Sign out anyway?' : 'Sign out of the clinic desk?'}
        </ConfirmModal>
      )}
      {pending && (
        <ConfirmModal title="Discard these changes?" confirmLabel="Discard" danger onClose={() => setPending('')} onConfirm={() => { const next = pending; setPending(''); navigate(next); }}>
          This page has entries that are not saved.
        </ConfirmModal>
      )}
    </div>
  );
}
