'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Electron IPC handlers enforce the trusted renderer boundary', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const registrations = source.match(/ipcMain\.(?:handle|on)\(/g) || [];
  const guards = source.match(/trustedRenderer\(e\)/g) || [];
  assert.equal(registrations.length, 15, 'all IPC entry points should be enumerated');
  assert.equal(guards.length, registrations.length, 'every IPC entry point must validate its sender');
  assert.match(source, /event\.sender === win\.webContents/);
  assert.match(source, /event\.senderFrame\.url === expectedUrl/);
  for (const channel of ['hs-api-config-get', 'hs-api-config-set', 'hs-api-login', 'hs-api-request', 'hs-api-logout']) {
    assert.ok(source.includes("ipcMain.handle('" + channel + "'"), channel);
  }
  assert.ok(source.includes('safeStorage.encryptString(token)'));
  assert.ok(source.includes('safeStorage.decryptString(fs.readFileSync(apiTokenFile()))'));
  assert.match(source, /require\('electron-updater'\)/);
  assert.match(source, /autoUpdater\.autoDownload = false/);
  assert.match(source, /PORTABLE_EXECUTABLE_DIR/);
  assert.match(source, /فحص تحديثات البرنامج/);
  assert.match(source, /quitAndInstall\(false, true\)/);
  assert.match(source, /البرنامج محدث بالفعل، لا توجد إصدارات أحدث/);
  assert.match(source, /بيانات البرنامج ونسخه الاحتياطية/);
  const updaterPkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(updaterPkg.dependencies['electron-updater'], 'packaged app must include the updater runtime');
});


test('Windows application package includes every required root storage module', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const included = new Set(pkg.build && pkg.build.files || []);
  for (const file of ['main.js', 'preload.js', 'backupcrypt.js', 'sqlstore.js']) {
    assert.ok(included.has(file), `packaged application must include ${file}`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', file)), `required root module must exist: ${file}`);
  }
});


test('central login is explicit, restores the server session and never silently falls back to local auth', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert.match(html, /apiLogin\(\{username,password\}\)/);
  assert.match(html, /apiRequest\(\{path:'\/api\/v1\/auth\/me',method:'GET'\}\)/);
  assert.match(html, /localStorage\.setItem\('hs_auth_mode','server'\)/);
  assert.match(html, /localStorage\.removeItem\('hs_auth_mode'\)/);
  assert.match(html, /تعذر الاتصال بالخادم المركزي/);
  assert.match(html, /دخول إلى حساب الشركة/);
  assert.match(html, /if\(SERVER_USER\).*id==='users'/s);
});

test('server configuration is exposed in settings without claiming sync is active', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert.ok(html.includes('apiServerUrl'));
  assert.ok(html.includes('configureApiServer'));
  assert.ok(html.includes('apiConfigSet(value'));
  assert.match(html, /لم يتم الاتصال أو مزامنة البيانات بعد/);
});
