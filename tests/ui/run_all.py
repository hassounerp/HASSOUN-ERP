#!/usr/bin/env python3
"""Browser walkthrough against the real server and a migrated, disposable PostgreSQL database.
Needs DATABASE_URL (or TEST_DATABASE_URL), node, and: pip install playwright && playwright install chromium"""
import os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
URL = os.environ.get('TEST_DATABASE_URL') or os.environ.get('DATABASE_URL')
if not URL:
    sys.exit('TEST_DATABASE_URL must point to a disposable test database')
PORT = os.environ.get('UI_PORT', '3999')
BASE = 'http://localhost:' + PORT
TAG = format(int(time.time()), 'x')
BOSS, WORKER, NAME, PASSWORD = 'boss-ui-' + TAG, 'worker-ui-' + TAG, 'صنايعي اختبار ' + TAG, 'test-password-123'
ENV = dict(os.environ, DATABASE_URL=URL, PORT=PORT)
SEED = """const {Pool}=require('pg'),c=require('crypto');const p=new Pool({connectionString:process.env.DATABASE_URL,ssl:false});const s=c.randomBytes(16);
p.query("INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin')",[process.argv[1],s,c.scryptSync(process.argv[2],s,64)]).then(()=>p.end())"""
errors, results = [], []
def ok(name, condition): results.append((name, bool(condition)))
def watch(page, label): page.on('pageerror', lambda e: errors.append(label + ': ' + str(e)[:300]))
def login(page, user):
    page.goto(BASE)
    page.fill('#centralLoginForm input[autocomplete=username]', user)
    page.fill('#centralLoginForm input[type=password]', PASSWORD)
    page.click('#serverLoginBtn')

subprocess.run(['node', '-e', SEED, BOSS, PASSWORD], cwd=ROOT, env=ENV, check=True)
server = subprocess.Popen(['node', 'server/server.js'], cwd=ROOT, env=ENV)
try:
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE, timeout=1); break
        except Exception: time.sleep(0.2)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        office = browser.new_page(viewport={'width': 1280, 'height': 850}); watch(office, 'office')
        login(office, BOSS); office.wait_for_timeout(3000)
        office.evaluate("go('craftsmen')"); office.evaluate("openModal('craftsmen')")
        office.fill('#recordForm [name=name]', NAME); office.click('#recordForm [type=submit]'); office.wait_for_timeout(1500)
        office.evaluate("go('users')"); office.wait_for_timeout(1500); office.click('#hsuaAdd')
        office.fill('#fn', NAME); office.fill('#un', WORKER); office.fill('#pw', PASSWORD); office.fill('#cf', PASSWORD); office.click('#next')
        office.click('[data-role=worker]'); office.select_option('#cw', label=NAME); office.click('#next'); office.click('#next'); office.wait_for_timeout(1500)

        phone = browser.new_context(viewport={'width': 390, 'height': 780}, is_mobile=True, has_touch=True).new_page(); watch(phone, 'phone')
        login(phone, WORKER); phone.wait_for_url('**/worker.html'); phone.click('[data-punch=in]'); phone.wait_for_selector('[data-punch=out]')
        ok('worker can check in', True)
        phone.click('[data-tab=requests]'); phone.fill('#items', 'اسمنت ' + TAG); phone.click('#request button'); phone.wait_for_timeout(1500)
        phone.click('[data-tab=photos]'); phone.set_input_files('#file', os.path.join(ROOT, 'app', 'assets', 'bg.jpg'))
        phone.wait_for_selector('#preview:visible'); phone.fill('#caption', 'photo ' + TAG); phone.click('#photoForm button'); phone.wait_for_timeout(1500)
        ok('phone screen does not scroll sideways', not phone.evaluate('document.documentElement.scrollWidth>innerWidth'))
        phone.goto(BASE); phone.wait_for_url('**/worker.html'); ok('reopening the app keeps the worker signed in', True)

        office.reload(); office.wait_for_timeout(3000)
        for module, text in [('workerPunches', NAME), ('materialRequests', 'اسمنت ' + TAG), ('sitePhotos', 'photo ' + TAG)]:
            office.evaluate("go('%s')" % module); office.wait_for_timeout(1200)
            ok('office sees ' + module, text in office.inner_text('#content'))
        browser.close()
finally:
    server.terminate()

for name, passed in results: print(('PASS ' if passed else 'FAIL ') + name)
for error in errors: print('PAGE ERROR ' + error)
sys.exit(0 if results and all(r for _, r in results) and not errors else 1)
