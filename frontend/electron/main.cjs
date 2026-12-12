const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

function deskKind() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'desk.json'), 'utf8')).desk;
  } catch {
    return 'all';
  }
}

function dataRoot() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.join(app.getPath('appData'), 'Dental Clinic POS Admin');
  return path.dirname(process.execPath);
}

function prepareFreshClientProfile() {
  if (deskKind() !== 'clinic') return;
  const base = path.join(os.tmpdir(), 'dental-clinic-pos-client');
  let dir = base;
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {
    dir = path.join(os.tmpdir(), `dental-clinic-pos-client-${Date.now()}`);
  }
  if (dir === base && fs.existsSync(base)) {
    dir = path.join(os.tmpdir(), `dental-clinic-pos-client-${Date.now()}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
}

prepareFreshClientProfile();

let serverProcess = null;
let serverStartedHere = false;

function healthCheck() {
  return new Promise((resolve) => {
    const request = http.get('http://127.0.0.1:5000/api/health', (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.setTimeout(1500, () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

function waitForHealth(timeoutMs = 25000) {
  const started = Date.now();
  return new Promise((resolve) => {
    const attempt = async () => {
      if (await healthCheck()) resolve(true);
      else if (Date.now() - started > timeoutMs) resolve(false);
      else setTimeout(attempt, 400);
    };
    attempt();
  });
}

function stopServer() {
  if (!serverStartedHere || !serverProcess || serverProcess.killed) return;
  const pid = serverProcess.pid;
  serverStartedHere = false;
  try {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } catch {
    try { serverProcess.kill(); } catch { /* the process has already exited */ }
  }
}

async function startBundledServer() {
  if (deskKind() !== 'admin' || !app.isPackaged) return;
  if (await healthCheck()) return;
  const serverExe = path.join(process.resourcesPath, 'server', 'Dental-Clinic-POS-Server.exe');
  const root = dataRoot();
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'backups'), { recursive: true });
  const log = fs.createWriteStream(path.join(root, 'server.log'), { flags: 'a' });
  serverProcess = spawn(serverExe, [], {
    cwd: root,
    windowsHide: true,
    env: {
      ...process.env,
      PORT: '5000',
      SQLITE_PATH: path.join(root, 'data', 'clinic.sqlite'),
      BACKUPS_DIR: path.join(root, 'backups'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess.stdout?.pipe(log);
  serverProcess.stderr?.pipe(log);
  serverStartedHere = true;
  serverProcess.on('exit', () => {
    serverStartedHere = false;
  });
  await waitForHealth();
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    icon: path.join(__dirname, 'logo.png'),
    title: deskKind() === 'admin' ? 'Dental Clinic POS Admin' : 'Dental Clinic POS',
    backgroundColor: '#f3efe6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) window.loadURL(devUrl);
  else window.loadFile(path.join(__dirname, '../dist/index.html'));
}

function asBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes);
  if (Array.isArray(bytes)) return Buffer.from(bytes);
  if (bytes && typeof bytes === 'object' && Object.keys(bytes).every((key) => /^\d+$/.test(key))) {
    const values = Object.keys(bytes).sort((a, b) => Number(a) - Number(b)).map((key) => bytes[key]);
    return Buffer.from(values);
  }
  throw new Error('The file could not be prepared');
}

ipcMain.handle('save-file', async (event, bytes, filename) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const picked = await dialog.showSaveDialog(owner, { defaultPath: String(filename || 'download') });
  if (picked.canceled || !picked.filePath) return false;
  await fs.promises.writeFile(picked.filePath, asBuffer(bytes));
  return true;
});

ipcMain.handle('print-pdf', async (_event, bytes) => {
  const dir = path.join(app.getPath('temp'), `dental-print-${Date.now()}`);
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'document.pdf');
  await fs.promises.writeFile(file, asBuffer(bytes));
  const printWindow = new BrowserWindow({
    width: 920,
    height: 820,
    title: 'Print',
    autoHideMenuBar: true,
    backgroundColor: '#525659',
    webPreferences: { plugins: true },
  });
  printWindow.on('closed', () => {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  await printWindow.loadURL(`${pathToFileURL(file).href}#zoom=page-width`);
  await new Promise((resolve) => setTimeout(resolve, 700));
  if (!printWindow.isDestroyed()) {
    printWindow.show();
    printWindow.focus();
    printWindow.webContents.print({ silent: false, printBackground: true });
  }
});

app.whenReady().then(async () => {
  await startBundledServer();
  createWindow();
});
app.on('before-quit', stopServer);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
