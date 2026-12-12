import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { CLIENT_VERSION, api, clearSession, getServerUrl, getToken, savedUser, sessionExpiresAt, setServerUrl, setSession } from './api.js';
import { versionLess } from './format.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => (getToken() ? savedUser() : null));
  const [clinic, setClinic] = useState(null);
  const [online, setOnline] = useState(true);
  const [health, setHealth] = useState(null);
  const [serverUrl, setServer] = useState(getServerUrl);
  const [ready, setReady] = useState(false);
  const [expiresAt, setExpiresAt] = useState(sessionExpiresAt);

  useEffect(() => {
    let stop = false;
    async function ping() {
      try {
        const next = await api('/api/health');
        if (!stop) {
          setOnline(true);
          setHealth(next);
        }
      } catch {
        if (!stop) setOnline(false);
      }
    }
    ping();
    const timer = setInterval(ping, 5000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [serverUrl]);

  useEffect(() => {
    if (!getToken()) {
      setReady(true);
      return;
    }
    api('/api/auth/me')
      .then((data) => {
        setUser(data.user);
        if (data.expiresAt) {
          localStorage.setItem('dental.expiresAt', data.expiresAt);
          setExpiresAt(data.expiresAt);
        }
      })
      .catch(() => setUser(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    api('/api/settings/clinic').then((data) => setClinic(data.clinic)).catch(() => {});
  }, [user]);

  const value = useMemo(() => ({
    user,
    clinic,
    setClinic,
    online,
    health,
    ready,
    expiresAt,
    serverUrl,
    outdated: Boolean(health?.minClientVersion && versionLess(CLIENT_VERSION, health.minClientVersion)),
    async login(username, password) {
      const data = await api('/api/auth/login', { method: 'POST', body: { username, password } });
      setSession(data.token, data.user, data.expiresAt);
      setExpiresAt(data.expiresAt || null);
      setUser(data.user);
      return data.user;
    },
    async logout() {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* session may already be gone */ }
      clearSession();
      setUser(null);
      setClinic(null);
      setExpiresAt(null);
    },
    changeServer(url) {
      setServerUrl(url);
      setServer(getServerUrl());
    },
  }), [user, clinic, online, health, ready, expiresAt, serverUrl]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
