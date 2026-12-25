'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');


test('web login offers first-admin bootstrap only when the central database is empty', () => {
  assert.match(html, /api\/v1\/setup\/status/);
  assert.match(html, /needsInitialAdmin!==true/);
  assert.match(html, /api\/v1\/setup\/bootstrap/);
  assert.match(html, /x-bootstrap-token/);
  assert.match(html, /bootstrapPass/);
  assert.match(html, /password\.length<16/);
});

test('central administrator can open server-backed user management', () => {
  assert.match(html, /if\(active==='users'\)\{/);
  assert.match(html, /if\(AUTH_MODE==='server'\)centralUsersPage/);
  assert.match(html, /centralRequest\('\/api\/v1\/users','GET'\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/users','POST'/);
  assert.match(html, /centralRequest\('\/api\/v1\/users\/'\+encodeURIComponent\(id\),'PATCH'/);
  assert.match(html, /\/password','POST'/);
  assert.match(html, /\(u\.role==='admin'\|\|u\.can_manage_users===true\)&&act==='r'/);
});

test('new release does not expose the legacy local user store as a company login', () => {
  assert.match(html, /let SERVER_USER=null;let AUTH_MODE='server'/);
  assert.doesNotMatch(html, /else usersPage\(document\.getElementById\('content'\)\)/);
  assert.doesNotMatch(html, /521363/);
});

test('central permission matrix is stored on the server and drives central UI access', () => {
  assert.match(html, /function centralPermissionModal\(id\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/users\/'\+encodeURIComponent\(id\),'PATCH',\{permissions:next\}\)/);
  assert.match(html, /const p=user\.permissions&&user\.permissions\[collection\]/);
  assert.match(html, /centralPermissionModal\(/);
});

test('central backup and restore UI use protected server endpoints', () => {
  assert.match(html, /centralRequest\('\/api\/v1\/admin\/backup','GET'\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/admin\/restore','POST',backup\)/);
  assert.match(html, /file\.size>9\*1024\*1024/);
  assert.match(html, /restore_requires_empty_database/);
});

test('central audit screen reads the server audit API for administrators', () => {
  assert.match(html, /async function centralAuditPage\(c\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/audit','GET'\)/);
  assert.match(html, /if\(active==='audit'\)\{if\(AUTH_MODE==='server'\)centralAuditPage/);
});

test('central accounting UI uses PostgreSQL ledger and report APIs', () => {
  assert.match(html, /modules\.push\(\{id:'ledger'/);
  assert.match(html, /async function centralAccountingPage\(c\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/accounting\/journals','POST'/);
  assert.match(html, /centralRequest\('\/api\/v1\/accounting\/periods','POST'/);
  assert.match(html, /reports\/trial-balance/);
  assert.match(html, /reports\/balance-sheet/);
  assert.match(html, /reports\/income-statement/);
  assert.match(html, /reports\/general-ledger/);
});

test('central navigation hides unassigned departments and blocks direct navigation', () => {
  assert.match(html, /function canViewModule\(id\)/);
  assert.match(html, /button=>\{if\(!canViewModule\(button\.dataset\.id\)\)button\.remove\(\)\}/);
  assert.match(html, /if\(AUTH_MODE==='server'&&SERVER_USER&&!canViewModule\(id\)\)/);
  assert.match(html, /const collection=id==='ledger'\?'accounts':id/);
  assert.match(html, /const identity=await centralRequest\('\/api\/v1\/auth\/me','GET'\)/);
});

test('central company settings are initialized before brand helpers run', () => {
  const declaration = html.indexOf('let centralCompanySettings={};');
  const brandHelper = html.indexOf('const co=()=>');
  assert.ok(declaration >= 0 && declaration < brandHelper);
});

test('legacy local user-page enhancer is guarded when central mode has no usersPage', () => {
  assert.ok(html.indexOf("if(typeof usersPage==='function'){") < html.indexOf('const _v102UsersPage=usersPage;'));
});

test('company identity and logo settings are shared through the central server', () => {
  assert.match(html, /async function centralSettingsPage\(c\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/company-settings','GET'\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/company-settings','PUT',settings\)/);
  assert.match(html, /loadCentralCompanySettings\(\)/);
  assert.match(html, /if\(active==='settings'\)\{if\(AUTH_MODE==='server'\)centralSettingsPage/);
});

test('server session recovery never leaves the web content area blank', () => {
  assert.match(html, /جارٍ الاتصال ببيانات الشركة/);
  assert.match(html, /startupWatchdog=setTimeout/);
  assert.match(html, /15000/);
  assert.match(html, /انتهت مهلة الاتصال ببيانات الشركة/);
  assert.match(html, /startupExpired/);
  assert.match(html, /clearTimeout\(startupWatchdog\)/);
});

test('professional central user administration script is loaded before worker enhancements', () => {
  const pro = html.indexOf('<script src="user-admin-pro.js"></script>');
  const worker = html.indexOf('<script src="worker-admin.js"></script>');
  assert.ok(pro >= 0, 'professional user administration script must be loaded');
  assert.ok(worker > pro, 'user administration must initialize before worker page enhancements');
  assert.match(html, /user-admin-pro\.js/);
});

const userAdminPro = fs.readFileSync(path.join(__dirname, '..', 'app', 'user-admin-pro.js'), 'utf8');

test('professional user creation wizard is wired to the central users API', () => {
  assert.match(userAdminPro, /window\.centralAddUser=openWizard/);
  assert.match(userAdminPro, /window\.centralUsersPage=renderUsers/);
  assert.match(userAdminPro, /centralRequest\('\/api\/v1\/users','POST'/);
  assert.match(userAdminPro, /st\.password\.length<12/);
  assert.match(userAdminPro, /st\.password!==st\.confirm/);
});

test('professional user creation enforces worker-to-craftsman identity binding', () => {
  assert.match(userAdminPro, /st\.role==='worker'&&!st\.craftsmanId/);
  assert.match(userAdminPro, /craftsmanId:st\.craftsmanId\|\|undefined/);
  assert.match(userAdminPro, /permissions:st\.role==='worker'\?\{\}:st\.permissions/);
  assert.match(userAdminPro, /اختر الصنايعي المرتبط بالحساب/);
});

test('delegated user creation UI never offers administrator role', () => {
  assert.match(userAdminPro, /admin\(\)\?\['worker','accountant','storekeeper','hr','viewer'\]/);
  assert.match(userAdminPro, /role!==SERVER_USER\.role/);
  assert.match(userAdminPro, /role!=='admin'/);
});
