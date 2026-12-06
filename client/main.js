const { app, BrowserWindow, ipcMain, shell, nativeTheme } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const { startDoomServer } = require('./doomserver');

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 980, height: 660, minWidth: 900, minHeight: 520,
    frame: false, transparent: false, backgroundColor: '#2cc3c8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.setMenuBarVisibility(false);
  const ses = win.webContents.session; // allow the microphone (for calls) and nothing else
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  ses.setPermissionCheckHandler((_wc, perm) => perm === 'media');
  const ext = (u) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); };
  win.webContents.setWindowOpenHandler(({ url }) => { ext(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); ext(url); });
  win.on('closed', () => { if (doomWin && !doomWin.isDestroyed()) doomWin.close(); });
  win.loadFile('index.html');
}

ipcMain.handle('config', () => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); }
  catch { return { serverUrl: 'ws://localhost:8080' }; }
});
ipcMain.on('win', (_e, what) => {
  if (!win) return;
  if (what === 'min') win.minimize();
  else if (what === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (what === 'close') win.close();
  else if (what === 'flash') { if (!win.isFocused()) win.flashFrame(true); }
});
ipcMain.on('shake', () => {
  if (!win || win.isMaximized()) return;
  const [x, y] = win.getPosition();
  const offs = [[-12, 4], [12, -4], [-10, -3], [10, 3], [-7, 2], [7, -2], [-3, 1], [0, 0]];
  let i = 0;
  const t = setInterval(() => {
    if (!win || i >= offs.length) { clearInterval(t); if (win) win.setPosition(x, y); return; }
    win.setPosition(x + offs[i][0], y + offs[i][1]); i++;
  }, 45);
});

nativeTheme.themeSource = 'light';
ipcMain.on('native-theme', (_e, t) => { nativeTheme.themeSource = t === 'dark' ? 'dark' : 'light'; });
ipcMain.handle('tracks', () => {
  // every audio file in the music folder next to the app files
  try {
    return fs.readdirSync(path.join(__dirname, 'music')).filter((f) => /\.(mp3|ogg|wav|m4a|flac|opus)$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch { return []; }
});
// Doom opens in its own window and is served from the app's own doom folder on this computer only
let doomWin = null, doomSrv = null;
ipcMain.on('open-doom', async () => {
  try {
    if (doomWin && !doomWin.isDestroyed()) { doomWin.focus(); return; }
    if (!doomSrv) doomSrv = await startDoomServer(path.join(__dirname, 'doom'), 38655);
    doomWin = new BrowserWindow({ width: 1024, height: 720, title: 'Doom', autoHideMenuBar: true, backgroundColor: '#000', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    doomWin.setMenuBarVisibility(false);
    doomWin.webContents.session.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    doomWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    doomWin.webContents.on('will-navigate', (e) => e.preventDefault());
    doomWin.on('closed', () => { doomWin = null; });
    doomWin.loadURL('http://127.0.0.1:' + doomSrv.port + '/');
  } catch (err) { console.error('Doom failed to start:', err); }
});
ipcMain.handle('version', () => app.getVersion());
ipcMain.on('install-update', () => autoUpdater.quitAndInstall());

function say(text) { if (win && !win.isDestroyed()) win.webContents.send('update-status', text); }

function setupUpdates() {
  autoUpdater.autoDownload = true;
  autoUpdater.on('checking-for-update', () => say('Checking for updates...'));
  autoUpdater.on('update-available', (i) => say('Update ' + i.version + ' found, downloading...'));
  autoUpdater.on('update-not-available', () => say('You are up to date.'));
  autoUpdater.on('download-progress', (p) => say('Downloading update: ' + Math.round(p.percent) + '%'));
  autoUpdater.on('update-downloaded', (info) => { say('Update ' + info.version + ' ready.'); if (win) win.webContents.send('update-ready', info.version); });
  autoUpdater.on('error', (e) => say('Update problem: ' + String((e && e.message) || e).split('\n')[0].slice(0, 160)));
  const check = () => autoUpdater.checkForUpdates().catch((e) => say('Update problem: ' + String((e && e.message) || e).split('\n')[0].slice(0, 160)));
  ipcMain.on('check-update', () => { if (app.isPackaged) check(); else say('Updates only work in the installed app.'); });
  setTimeout(check, 4000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

app.whenReady().then(() => { createWindow(); setupUpdates(); });
app.on('window-all-closed', () => app.quit());
