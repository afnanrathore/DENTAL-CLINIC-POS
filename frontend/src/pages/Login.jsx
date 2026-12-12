import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { getServerUrl } from '../api.js';
import { useAuth } from '../context.jsx';
import { DESK, DESK_ROLES } from '../desk.js';
import { passwordError, serverAddressError, usernameError } from '../format.js';
import { Banner, Button, Field, control } from '../ui.jsx';
import logo from '../assets/logo.png';

export default function Login() {
  const { user, login, logout, online, changeServer, health } = useAuth();
  const navigate = useNavigate();
  const [serverUrl, setServerUrl] = useState(getServerUrl);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const signInProblem = (DESK !== 'admin' && serverAddressError(serverUrl))
    || (username ? usernameError(username) : 'Enter your username')
    || (!password ? 'Enter your password' : passwordError(password))
    || '';
  useEffect(() => {
    if (DESK === 'admin') changeServer('http://127.0.0.1:5000');
  }, [changeServer]);
  if (user && DESK_ROLES.includes(user.role)) return <Navigate to="/" replace />;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    if (signInProblem) {
      setError(signInProblem);
      setBusy(false);
      return;
    }
    changeServer(serverUrl);
    try {
      const account = await login(username, password);
      if (!DESK_ROLES.includes(account.role)) {
        await logout();
        throw new Error(DESK === 'admin'
          ? 'This program is the admin desk. Dentist and reception sign in on the client program.'
          : 'This program is for the dentist and reception. Admin signs in on the server computer.');
      }
      navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_0.9fr]">
      <section className="hidden bg-branddark px-12 py-16 text-stone-100 lg:block">
        <img src={logo} alt="Clinic logo" className="h-20 w-20 rounded-2xl" />
        <p className="mt-8 text-xs uppercase tracking-[0.2em] text-brass">Offline clinic network</p>
        <h1 className="mt-4 max-w-xl font-serif text-5xl leading-tight">{DESK === 'admin' ? 'Admin desk' : DESK === 'clinic' ? 'Clinic desk' : 'Dental Clinic desk'}</h1>
        <p className="mt-6 max-w-lg text-lg text-stone-300">
          {DESK === 'admin'
            ? 'This computer runs the clinic server and the admin desk. The server starts when this program opens.'
            : DESK === 'clinic'
              ? 'Sign in as the dentist or reception. The admin desk runs on the server computer.'
              : 'Patients, the chair, the book, and the bill share one record on the admin computer. Each sign-in opens only the work that role is allowed to do.'}
        </p>
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-card p-6 shadow-card">
          <div>
            <img src={logo} alt="Clinic logo" className="mb-4 h-14 w-14 rounded-xl lg:hidden" />
            <h2 className="font-serif text-3xl text-branddark">Sign in</h2>
            <p className={`mt-1 text-sm ${online ? 'text-moss' : 'text-clay'}`}>{online ? 'Server connected' : 'Server not reachable yet'}</p>
          </div>
          {error && <Banner tone="error">{error}</Banner>}
          {DESK === 'admin' ? (
            <div className="text-sm text-ink/70">
              <p>The clinic server on this computer starts with this program.</p>
              {health?.addresses?.length > 0 && (
                <p className="mt-2">Other computers should use {health.addresses.join(' or ')}.</p>
              )}
            </div>
          ) : (
            <Field label="Server address" error={serverAddressError(serverUrl)} hint="Use the address shown on the admin sign-in screen, for example http://192.168.1.20:5000.">
              <input className={control} value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} onBlur={() => { if (!serverAddressError(serverUrl)) changeServer(serverUrl.trim()); }} />
            </Field>
          )}
          <Field label="Username" error={username ? usernameError(username) : ''}>
            <input className={control} autoComplete="username" maxLength={32} value={username} onChange={(event) => setUsername(event.target.value)} />
          </Field>
          <Field label="Password" error={password ? passwordError(password) : ''} hint="At least 8 characters, with a letter and a number.">
            <input className={control} type={showPassword ? 'text' : 'password'} autoComplete="current-password" maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} />
            <button type="button" className="mt-1 text-sm text-ink/70 underline" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide password' : 'Show password'}</button>
          </Field>
          <Button className="w-full" explain disabled={busy || Boolean(signInProblem)} title={signInProblem || ''}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        </form>
      </section>
    </div>
  );
}
