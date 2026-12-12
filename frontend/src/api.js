export const CLIENT_VERSION = '1.0.0';

const SERVER_KEY = 'dental.serverUrl';
const TOKEN_KEY = 'dental.token';
const USER_KEY = 'dental.user';
const EXPIRES_KEY = 'dental.expiresAt';

export function getServerUrl() {
  return localStorage.getItem(SERVER_KEY) || 'http://127.0.0.1:5000';
}

export function setServerUrl(url) {
  localStorage.setItem(SERVER_KEY, String(url || '').trim().replace(/\/$/, ''));
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function savedUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
}

export function sessionExpiresAt() {
  return localStorage.getItem(EXPIRES_KEY);
}

export function setSession(token, user, expiresAt) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  if (expiresAt) localStorage.setItem(EXPIRES_KEY, expiresAt);
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(EXPIRES_KEY);
}

export async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body = options.body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${getServerUrl()}${path}`, { method: options.method || 'GET', headers, body });
  } catch {
    const error = new Error('Cannot reach the clinic server. Check the server address and the network.');
    error.offline = true;
    throw error;
  }
  if (options.blob) {
    if (!response.ok) throw new Error(await errorText(response));
    return response.blob();
  }
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (response.status === 401 && !path.startsWith('/api/auth/login')) {
    clearSession();
    if (!window.location.hash.startsWith('#/login')) window.location.hash = '#/login';
  }
  if (!response.ok) {
    const error = new Error(data?.error || 'Request failed');
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

async function errorText(response) {
  const text = await response.text();
  try {
    return JSON.parse(text).error || 'Download failed';
  } catch {
    return 'Download failed';
  }
}

export async function download(path, filename) {
  const blob = await api(path, { blob: true });
  if (window.dentalDesktop?.saveFile) {
    return window.dentalDesktop.saveFile(new Uint8Array(await blob.arrayBuffer()), filename);
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export async function openPdf(path) {
  const blob = await api(path, { blob: true });
  if (window.dentalDesktop?.printPdf) {
    await window.dentalDesktop.printPdf(new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  const url = URL.createObjectURL(blob);
  const popup = window.open('', 'dental-print', 'popup,width=920,height=820');
  const host = popup && !popup.closed ? popup : window;
  const frame = host.document.createElement('iframe');
  frame.title = 'Print';
  frame.src = `${url}#zoom=page-width`;
  if (host === window) {
    frame.style.cssText = 'position:fixed;inset:0;z-index:80;width:100%;height:100%;border:0;background:#fff';
    const close = host.document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.style.cssText = 'position:fixed;top:10px;left:10px;z-index:81;padding:6px 12px;border:0;border-radius:6px;background:#0e5e5b;color:#fff;cursor:pointer';
    close.onclick = () => {
      frame.remove();
      close.remove();
      URL.revokeObjectURL(url);
    };
    host.document.body.appendChild(close);
  } else {
    host.document.title = 'Print';
    host.document.body.style.margin = '0';
    frame.style.cssText = 'border:0;width:100vw;height:100vh';
  }
  frame.onload = () => {
    host.focus();
    try { host.print(); } catch { /* the document stays open so Print can be used from the viewer */ }
  };
  host.document.body.appendChild(frame);
}
