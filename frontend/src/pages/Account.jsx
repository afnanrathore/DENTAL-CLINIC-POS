import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getServerUrl } from '../api.js';
import { useAuth } from '../context.jsx';
import { api } from '../api.js';
import { passwordError, passwordMatchError, serverAddressError } from '../format.js';
import { setUnsaved } from '../unsaved.js';
import { Banner, Button, Card, Field, control } from '../ui.jsx';

export default function Account() {
  const { user, logout, changeServer, serverUrl } = useAuth();
  const navigate = useNavigate();
  const [address, setAddress] = useState(serverUrl || getServerUrl());
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const addressProblem = serverAddressError(address);
  const samePassword = form.currentPassword && form.newPassword && form.currentPassword === form.newPassword ? 'Choose a different password' : '';
  const passwordProblem = !form.currentPassword
    ? 'Enter your current password'
    : !form.newPassword
      ? 'Enter a new password'
      : passwordError(form.newPassword) || samePassword || (!form.confirm ? 'Type the new password again' : passwordMatchError(form.newPassword, form.confirm));
  const accountDirty = Boolean(form.currentPassword || form.newPassword || form.confirm || address !== (serverUrl || getServerUrl()));
  useEffect(() => {
    setUnsaved('account', accountDirty);
    return () => setUnsaved('account', false);
  }, [accountDirty]);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="font-serif text-4xl text-branddark">Account</h1>
      <Card title={user.fullName}>
        <p className="text-sm capitalize">{user.role} · {user.username}</p>
        <p className="mt-2 text-sm text-ink/70">A sign-in lasts 12 hours from the moment it is created. You will see a warning during the last 30 minutes. Changing the password ends every session for this account.</p>
      </Card>
      <Card title="Clinic server">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (addressProblem) return;
          changeServer(address.trim());
          setMessage('Server address saved on this computer.');
        }}>
          <Field label="Server address" error={addressProblem} hint="Use the address shown on the admin sign-in screen, such as http://192.168.1.20:5000.">
            <input className={control} value={address} onChange={(event) => setAddress(event.target.value)} />
          </Field>
          <Button type="submit" disabled={Boolean(addressProblem)}>Save address</Button>
        </form>
      </Card>
      <Card title="Change password">
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          setError('');
          if (passwordProblem) {
            setError(passwordProblem);
            return;
          }
          try {
            await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: form.currentPassword, newPassword: form.newPassword } });
            setUnsaved('account', false);
            await logout();
            navigate('/login');
          } catch (err) {
            setError(err.message);
          }
        }}>
          {error && <Banner tone="error">{error}</Banner>}
          {message && <Banner>{message}</Banner>}
          <Field label="Current password"><input className={control} type={showPassword ? 'text' : 'password'} required maxLength={72} value={form.currentPassword} onChange={(event) => setForm({ ...form, currentPassword: event.target.value })} /></Field>
          <Field label="New password" error={passwordError(form.newPassword) || samePassword} hint="At least 8 characters, with a letter and a number."><input className={control} type={showPassword ? 'text' : 'password'} required maxLength={72} value={form.newPassword} onChange={(event) => setForm({ ...form, newPassword: event.target.value })} /></Field>
          <Field label="Type the new password again" error={passwordMatchError(form.newPassword, form.confirm)}><input className={control} type={showPassword ? 'text' : 'password'} required maxLength={72} value={form.confirm} onChange={(event) => setForm({ ...form, confirm: event.target.value })} /></Field>
          <div className="flex flex-col items-start gap-3">
            <button type="button" className="text-sm text-ink/70 underline" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide passwords' : 'Show passwords'}</button>
            <Button type="submit" explain disabled={Boolean(passwordProblem)} title={passwordProblem || ''}>Change password and sign out</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
