const { app, BrowserWindow, Menu, ipcMain, shell, dialog, safeStorage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const bc = require('./backupcrypt');
const sqlstore = require('./sqlstore');

const lock = app.requestSingleInstanceLock();
if (!lock) { app.quit(); }

const backupDir = () => {
  const d = path.join(app.getPath('documents'), 'HASSOUN_Backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

function writeBackup(text) {
  try {
    if (typeof text !== 'string' || text.length < 5 || text.length > 200 * 1024 * 1024) return false;
    const dir = backupDir();
    const day = new Date().toISOString().slice(0, 10);
    const bpw = getBackupPass();
    if (bpw) return bc.writeEncrypted(dir, text, bpw, day, 30); // encryption on: never write plaintext
    fs.writeFileSync(path.join(dir, 'latest.json'), text, 'utf8');
    fs.writeFileSync(path.join(dir, 'hassoun_' + day + '.json'), text, 'utf8');
    const old = fs.readdirSync(dir).filter(f => /^hassoun_\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    while (old.length > 30) fs.unlinkSync(path.join(dir, old.shift()));
    return true;
  } catch (e) { return false; }
}

// Durable local snapshot store. The renderer keeps its legacy keys for compatibility;
// this store is an additional recovery layer, not a destructive migration.
function storeFile() {
  const dir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'hassoun-store.json');
}
function readStore() {
  try {
    const file = storeFile();
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (_) { raw = fs.readFileSync(file + '.old', 'utf8'); }
    const envelope = JSON.parse(raw);
    if (!envelope || envelope.format !== 1 || typeof envelope.payload !== 'string') return null;
    const digest = crypto.createHash('sha256').update(envelope.payload, 'utf8').digest('hex');
    if (digest !== envelope.sha256) return null;
    JSON.parse(envelope.payload); // reject malformed payloads
    return envelope.payload;
  } catch (_) { return null; }
}
function writeStore(payload) {
  try {
    if (typeof payload !== 'string' || payload.length < 2 || payload.length > 200 * 1024 * 1024) return false;
    JSON.parse(payload);
    const file = storeFile(), tmp = file + '.tmp', old = file + '.old';
    const envelope = JSON.stringify({ format: 1, savedAt: new Date().toISOString(), sha256: crypto.createHash('sha256').update(payload, 'utf8').digest('hex'), payload });
    fs.writeFileSync(tmp, envelope, { encoding: 'utf8', flag: 'w' });
    // Keep one recoverable generation while replacing the current snapshot (Windows-safe).
    if (fs.existsSync(file)) {
      try { if (fs.existsSync(old)) fs.unlinkSync(old); } catch (_) {}
      fs.renameSync(file, old);
    }
    try { fs.renameSync(tmp, file); }
    catch (e) { if (!fs.existsSync(file) && fs.existsSync(old)) fs.renameSync(old, file); throw e; }
    try { if (fs.existsSync(old)) fs.unlinkSync(old); } catch (_) {}
    return true;
  } catch (_) { return false; }
}
ipcMain.on('hs-store-load-sync', e => { if (!trustedRenderer(e)) { e.returnValue = null; return; } e.returnValue = readStore() || (sql ? sql.load() : null); });
ipcMain.on('hs-store-save-sync', (e, payload) => { if (!trustedRenderer(e)) { e.returnValue = false; return; } const ok = writeStore(payload); if (ok && sql) { try { sql.save(payload); } catch (_) {} } e.returnValue = ok; });

ipcMain.handle('hs-backup', (e, text) => trustedRenderer(e) ? writeBackup(text) : false);
ipcMain.on('hs-backup-sync', (e, text) => { e.returnValue = trustedRenderer(e) ? writeBackup(text) : false; });
ipcMain.handle('hs-latest', e => {
  if (!trustedRenderer(e)) return null;
  const bpw = getBackupPass();
  if (bpw && fs.existsSync(path.join(backupDir(), 'latest.hbk'))) { try { return bc.readLatest(backupDir(), bpw); } catch (e) { return null; } }
  try { return fs.readFileSync(path.join(backupDir(), 'latest.json'), 'utf8'); } catch (e) { return null; }
});

// ---- Encrypted backups (password kept only in the OS-protected store: DPAPI on Windows) ----
function passFile() { const d = path.join(app.getPath('userData'), 'data'); fs.mkdirSync(d, { recursive: true }); return path.join(d, 'backup-pass.bin'); }
function getBackupPass() {
  try { if (!safeStorage.isEncryptionAvailable()) return null; return safeStorage.decryptString(fs.readFileSync(passFile())); } catch (_) { return null; }
}
ipcMain.handle('hs-enc-status', e => trustedRenderer(e) ? ({ available: safeStorage.isEncryptionAvailable(), on: !!getBackupPass() }) : ({ available: false, on: false }));
ipcMain.handle('hs-latest-info', e => trustedRenderer(e) ? Object.assign(bc.latestInfo(backupDir()), { hasPass: !!getBackupPass() }) : null);
ipcMain.handle('hs-restore-enc', (e, pw) => { if (!trustedRenderer(e)) return null; try { return bc.readLatest(backupDir(), String(pw)); } catch (_) { return null; } });
ipcMain.handle('hs-enc-set', (e, pw) => {
  if (!trustedRenderer(e)) return { ok: false, error: 'untrusted_sender' };
  try {
    if (typeof pw !== 'string' || pw.length < 10) return { ok: false, error: 'weak-password' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'secure-storage-unavailable' };
    const dir = backupDir(), old = getBackupPass();
    if (old) { bc.rekeyDir(dir, old, pw); fs.writeFileSync(passFile(), safeStorage.encryptString(pw)); }
    else { fs.writeFileSync(passFile(), safeStorage.encryptString(pw)); bc.convertDir(dir, pw); }
    return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

// ---- Experimental SQLite mirror (off unless the ENABLE_SQLITE flag file exists) ----
let sql = null;
const dataDir = () => path.join(app.getPath('userData'), 'data');
async function initSql() {
  try {
    if (!fs.existsSync(path.join(dataDir(), 'ENABLE_SQLITE'))) return;
    const s = sqlstore.createStore(dataDir(), await sqlstore.sqlJsAdapter());
    s.open();
    const j = readStore();
    if (j) s.migrateFromJson(j);
    sql = s;
  } catch (e) {
    sql = null;
    try { fs.mkdirSync(dataDir(), { recursive: true }); fs.appendFileSync(path.join(dataDir(), 'sqlite-errors.log'), new Date().toISOString() + ' init failed: ' + (e && e.message) + '\n'); } catch (_) {}
  }
}
function toggleSqlite() {
  const f = path.join(dataDir(), 'ENABLE_SQLITE');
  fs.mkdirSync(dataDir(), { recursive: true });
  const on = fs.existsSync(f);
  if (on) fs.unlinkSync(f); else fs.writeFileSync(f, 'on');
  dialog.showMessageBox({ message: on ? 'تم تعطيل قاعدة SQLite التجريبية. أعد تشغيل البرنامج.' : 'تم تفعيل قاعدة SQLite التجريبية كنسخة إضافية. أعد تشغيل البرنامج. التخزين الأساسي لم يتغير.' });
}
function checkSqlite() {
  let msg;
  if (!sql) msg = 'قاعدة SQLite غير مفعّلة أو لم تعمل. راجع sqlite-errors.log في مجلد البيانات.';
  else { const s = sql.status(); msg = 'لقطات محفوظة: ' + s.snapshots + '\nسلامة القاعدة: ' + s.integrity + '\nآخر لقطة سليمة: ' + (s.latestValid ? 'نعم' : 'لا'); }
  dialog.showMessageBox({ message: msg });
}
ipcMain.handle('hs-open-folder', e => trustedRenderer(e) ? shell.openPath(backupDir()) : 'untrusted_sender');

let win, splash = null, splashT0 = Date.now();

// IPC is accepted only from the one trusted application window and its exact local document.
function trustedRenderer(event) {
  try {
    const expectedUrl = pathToFileURL(path.join(__dirname, 'app', 'index.html')).href;
    return !!win && !win.isDestroyed() && event.sender === win.webContents &&
      !!event.senderFrame && event.senderFrame.url === expectedUrl;
  } catch (_) { return false; }
}
function createSplash() {
  try {
    splash = new BrowserWindow({
      width: 640, height: 360, frame: false, resizable: false, movable: false, show: false, alwaysOnTop: true,
      skipTaskbar: true, center: true, backgroundColor: '#121212',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    splash.loadFile(path.join(__dirname, 'app', 'splash.html'), { query: { v: app.getVersion() } });
    splash.once('ready-to-show', () => { if (splash && !splash.isDestroyed()) splash.show(); });
    setTimeout(closeSplash, 20000); // failsafe: never leave the splash on screen
    splashT0 = Date.now();
  } catch (e) { splash = null; }
}
function closeSplash() { try { if (splash && !splash.isDestroyed()) splash.close(); } catch (e) {} splash = null; }
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 650,
    show: false, backgroundColor: '#0d1729', title: 'HASSOUN ERP',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.maximize();
  win.once('ready-to-show', () => {
    const wait = Math.max(0, 1800 - (Date.now() - splashT0));
    setTimeout(() => { win.show(); closeSplash(); }, wait);
  });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
}

const menu = Menu.buildFromTemplate([
  { label: 'ملف', submenu: [
    { label: 'فتح مجلد النسخ الاحتياطية', click: () => shell.openPath(backupDir()) },
    { label: 'قاعدة SQLite التجريبية: تفعيل / تعطيل', click: toggleSqlite },
    { label: 'فحص قاعدة SQLite', click: checkSqlite },
    { label: 'طباعة', accelerator: 'CmdOrCtrl+P', click: () => win && win.webContents.print() },
    { type: 'separator' }, { role: 'quit', label: 'خروج' } ] },
  { label: 'عرض', submenu: [
    { role: 'reload', label: 'إعادة تحميل' }, { role: 'togglefullscreen', label: 'ملء الشاشة' },
    { role: 'zoomIn', label: 'تكبير' }, { role: 'zoomOut', label: 'تصغير' }, { role: 'resetZoom', label: 'الحجم الأصلي' } ] }
]);

app.on('web-contents-created', (_e, c) => { c.on('will-attach-webview', ev => ev.preventDefault()); });
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  createSplash(); await initSql(); Menu.setApplicationMenu(menu); createWindow();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
