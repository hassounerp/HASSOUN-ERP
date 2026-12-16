#!/usr/bin/env python3
"""HASSOUN UI regression suite (needs: pip install playwright && playwright install chromium).
Usage: python tests/ui/run_all.py [path/to/app/index.html]"""
import sys, os, hashlib, json
from playwright.sync_api import sync_playwright
APP = 'file://' + os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'app', 'index.html'))
PW = 'Hassan@521363'
salt = bytes(range(16)); H = hashlib.pbkdf2_hmac('sha256', PW.encode(), salt, 150000, 32).hex()
SEED = "if(!localStorage.getItem('hs_users'))localStorage.setItem('hs_users',JSON.stringify([{u:'Hassan',s:'%s',h:'%s',role:'admin',on:true}]));" % (salt.hex(), H)
res = []; errs = []
def ok(n, c): res.append((n, bool(c)))

def page(b, seed=True, dialogs=True):
    pg = b.new_context().new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)[:160])); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text[:160]))
    if dialogs: pg.on('dialog', lambda d: d.accept())
    if seed: pg.add_init_script(SEED)
    pg.goto(APP); return pg
def login(pg, u='Hassan', p=PW):
    pg.fill('#lu', u); pg.fill('#lp', p); pg.click('#lb'); pg.wait_for_timeout(900)

with sync_playwright() as p:
    b = p.chromium.launch()
    # 1 forced change of the default admin password
    pg = page(b, seed=False); login(pg, 'Hassan', PW)
    ok('default pw -> modal shown', pg.locator('#askLayer').count() == 1)
    ok('modal cannot be cancelled', pg.locator('#askLayer [data-a=x]').count() == 0)
    pg.keyboard.press('Escape'); ok('Escape does not close it', pg.locator('#askLayer').count() == 1)
    pg.fill('#askLayer [data-k=p]', 'NewPassw0rd!'); pg.fill('#askLayer [data-k=q]', 'Different123'); pg.click('#askLayer [data-a=ok]'); pg.wait_for_timeout(300)
    ok('mismatch keeps modal', pg.locator('#askLayer').count() == 1)
    pg.fill('#askLayer [data-k=p]', 'NewPassw0rd!'); pg.fill('#askLayer [data-k=q]', 'NewPassw0rd!'); pg.click('#askLayer [data-a=ok]'); pg.wait_for_timeout(1500)
    ok('new password accepted', pg.locator('#askLayer').count() == 0)
    pg.evaluate("logout()"); login(pg, 'Hassan', PW); ok('old default password rejected', pg.locator('#loginBox').count() == 1)
    login(pg, 'Hassan', 'NewPassw0rd!'); ok('new password logs in', pg.locator('#loginBox').count() == 0)
    # 2 lockout after 5 failures
    pg = page(b)
    ok('login: glass card + logo loaded', pg.locator('.lg-card').count() == 1 and pg.evaluate("[...document.querySelectorAll('.lg-card img')].every(i=>i.naturalWidth>0)"))
    ok('login: shows app version', 'v' in pg.inner_text('.lg-title small'))
    pg.click('#lgEye'); ok('login: eye toggles password visibility', pg.evaluate("document.getElementById('lp').type") == 'text')
    ok('RTL document', pg.evaluate("document.documentElement.dir") == 'rtl')
    for _ in range(5): login(pg, 'Hassan', 'wrong')
    login(pg, 'Hassan', PW); ok('lockout blocks even the right password', pg.locator('#loginBox').count() == 1)
    # 3 main flows
    pg = page(b); login(pg)
    ok('login ok', pg.locator('#loginBox').count() == 0)
    ok('identity stylesheet loaded', pg.evaluate("[...document.styleSheets].some(s=>s.href&&s.href.includes('hassoun-identity'))"))
    ok('dark background applied (#121212)', pg.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(18, 18, 18)')
    ok('brand/header logos loaded', pg.evaluate("[...document.querySelectorAll('.brand img,.hd-mark,.hd-word')].every(i=>i.naturalWidth>0)"))
    sp = b.new_context().new_page(); sp.on('console', lambda m: m.type == 'error' and errs.append(m.text[:160])); sp.goto(APP.replace('index.html', 'splash.html') + '?v=9.9.9')
    ok('splash screen renders with version', sp.inner_text('#v') == 'v9.9.9' and sp.evaluate("[...document.images].every(i=>i.naturalWidth>0)"))
    ok('stylesheet loaded under CSP', pg.evaluate("[...document.styleSheets].some(s=>s.href&&s.href.includes('pro-theme'))"))
    mods = pg.evaluate("modules.filter(m=>m.fields&&m.fields.length).map(m=>m.id)")
    bad = []
    for mid in mods:
        pg.evaluate(f"go('{mid}')"); n0 = pg.evaluate(f"rows('{mid}').length"); pg.evaluate(f"openModal('{mid}')")
        for e in pg.evaluate("[...document.querySelectorAll('#recordForm [name]')].map(e=>({n:e.name,t:e.tagName,ty:e.type,o:e.tagName==='SELECT'?[...e.options].map(o=>o.value).filter(Boolean):null}))"):
            s = f"#recordForm [name={e['n']}]"
            if e['t'] == 'SELECT':
                if e['o']: pg.select_option(s, e['o'][0])
            elif e['ty'] == 'number': pg.fill(s, '5')
            elif e['ty'] == 'date': pg.fill(s, '2026-10-15')
            elif e['ty'] == 'month': pg.fill(s, '2026-10')
            else: pg.fill(s, 'قيمة-' + e['n'] if e['n'] in ('fromAccount', 'toAccount') else 'قيمة')
        pg.evaluate("document.getElementById('recordForm').requestSubmit()"); pg.wait_for_timeout(50)
        if pg.evaluate(f"rows('{mid}').length") != n0 + 1: bad.append(mid + ':add'); pg.evaluate("closeModal()"); continue
        pg.evaluate(f"removeRow('{mid}',{n0})")
        if pg.evaluate(f"rows('{mid}').length") != n0: bad.append(mid + ':del')
    ok('CRUD on all %d data modules' % len(mods), not bad)
    # 4 HTML injection
    P = '"><img src=x onerror=window.__x=1>'
    pg.evaluate("""(P=>{const d=db();modules.filter(m=>m.fields&&m.fields.length).forEach(m=>{const r={};m.fields.forEach(f=>{const t=f[2];r[f[0]]=t==='number'?5:t==='date'?'2026-10-15':t==='month'?'2026-10':P});d[m.id]=[r]});d.settings=Object.assign({},d.settings,{company:P,address:P});saveDB(d)})""", P)
    leak = []
    for m in pg.evaluate("modules.map(m=>m.id)"):
        pg.evaluate(f"go('{m}')"); pg.wait_for_timeout(60)
        if pg.evaluate("window.__x") or pg.locator('img[src=x]').count(): leak.append(m)
        pg.evaluate("window.__x=0")
    for m in pg.evaluate("modules.filter(m=>m.fields&&m.fields.length).map(m=>m.id)"):
        pg.evaluate(f"go('{m}')"); pg.evaluate(f"openModal('{m}',0)"); pg.wait_for_timeout(40)
        if pg.evaluate("window.__x") or pg.locator('#overlay img[src=x]').count(): leak.append('modal:' + m)
        pg.evaluate("closeModal()")
    ok('no HTML injection on any page/modal', not leak)
    # 5 CSV formula injection
    pg.evaluate("(()=>{const d=db();d.clients=[{name:'=HYPERLINK(\"http://x\")',phone:'+cmd|x',notes:'ok'},{name:'-5',phone:'5',notes:'@cmd'}];saveDB(d)})()")
    pg.evaluate("go('clients')")
    with pg.expect_download() as dl: pg.evaluate("exportCSV('clients')")
    csv = open(dl.value.path(), encoding='utf-8-sig').read()
    pg.evaluate("go('statements')"); pg.evaluate("stFill()"); pg.evaluate("showDoc(head('اختبار','x'))"); pg.wait_for_timeout(200)
    ok('printed documents use the full transparent logo', pg.evaluate("(()=>{const i=document.querySelector('#printArea .lh img');return !!i&&i.src.includes('logo-full')&&i.naturalWidth>0})()")); pg.evaluate("closeDoc()")
    pg.evaluate("showDoc(head('t','x')+'<table><tbody><tr><th>a</th><td>b</td></tr></tbody></table>')"); pg.wait_for_timeout(100)
    ok('printed table text is dark on white paper', pg.evaluate("(()=>{const c=getComputedStyle(document.querySelector('#printArea td')).color.match(/\\d+/g).map(Number);return Math.max(c[0],c[1],c[2])<90})()")); pg.evaluate("closeDoc()")
    ok('CSV: =formula neutralised', "\"'=HYPERLINK" in csv)
    ok('CSV: +text and @text neutralised (numbers like +123 stay numbers)', "\"'+cmd|x\"" in csv and "\"'@cmd\"" in csv)
    ok('CSV: plain negative number untouched', '"-5"' in csv)
    # 6 undo through sessionStorage
    pg.evaluate("(()=>{const d=db();d.clients=[{name:'A'}];saveDB(d)})()"); pg.evaluate("removeRow('clients',0)")
    ok('delete worked', pg.evaluate("rows('clients').length") == 0)
    pg.evaluate("undoLast()"); ok('undo restores', pg.evaluate("rows('clients').length") == 1)
    ok('undo snapshot not stored in localStorage', pg.evaluate("localStorage.getItem('alikhlas_prev_db')") is None)
    # 7 storage-full message
    pg.evaluate("go('clients')"); pg.evaluate("openModal('clients')"); pg.fill('#recordForm [name=name]', 'Q')
    pg.evaluate("""Object.defineProperty(window,'localStorage',{configurable:true,value:new Proxy(localStorage,{get(t,k){if(k==='setItem')return (a,b)=>{if(a==='alikhlas_web_db')throw new DOMException('q','QuotaExceededError');return t.setItem(a,b)};const v=t[k];return typeof v==='function'?v.bind(t):v}})})""")
    pg.evaluate("try{document.getElementById('recordForm').requestSubmit()}catch(e){}"); pg.wait_for_timeout(200)
    errs[:] = [e for e in errs if e != 'q']  # the simulated quota error is rethrown on purpose so the success toast never shows
    ok('quota error shows a message', 'مساحة' in (pg.evaluate("document.getElementById('toast').textContent") or ''))
    # 8 local date handling for cheques due today
    pg = page(b); login(pg)
    pg.evaluate("(()=>{const d=db();d.cheques=[{number:'7',party:'X',amount:1,due:ymd(new Date()),status:'مستحق'}];saveDB(d)})()")
    al = pg.evaluate("alertList()"); ok('cheque due today is a warning, not overdue', al and al[0][0] == 'warn')
    # 9 statements, vouchers, words, monthly
    pg.evaluate("""(()=>{const d=db();d.clients=[{name:'ع'}];d.projects=[{name:'P',client:'ع'}];d.projectItems=[{date:'2026-10-01',project:'P',description:'x',qty:10,unit:'u',cost:5,price:100}];d.clientPayments=[{date:'2026-10-05',project:'P',amount:300,method:'نقدي'}];
      d.craftsmen=[{name:'ص'}];d.labor=[{date:'2026-10-02',craftsman:'ص',project:'P',days:3,rate:200,extra:50,paid:400}];saveDB(d)})()""")
    t = lambda ty, n: pg.evaluate(f"(()=>{{const d=document.createElement('div');d.innerHTML=stmtHTML('{ty}','{n}','','');return d.textContent}})()").translate(str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789')).replace('٬', '').replace(',', '')
    ok('client balance 700', '700' in t('client', 'ع')); ok('craftsman left 250', '250' in t('craftsman', 'ص'))
    ok('tafqeet 1250', pg.evaluate("tafqeet(1250)") == 'ألف ومائتان وخمسون')
    md = pg.evaluate("monthData('2026-10')"); ok('monthly coll/labDue', md['coll'] == 300 and md['labDue'] == 650)
    # 10 viewer permissions
    pg.evaluate("(async()=>{users.push(await mkUser('v1','viewer123','viewer'));saveUsers()})()"); pg.wait_for_timeout(1500)
    pg.evaluate("logout()"); login(pg, 'v1', 'viewer123')
    pg.evaluate("openModal('clients')"); ok('viewer cannot add', pg.locator('#overlay.show').count() == 0)
    pg.evaluate("go('users')"); ok('viewer blocked from users', pg.evaluate("active") != 'users')
    b.close()
for n, c in res: print('PASS' if c else 'FAIL', n)
print('JS/CSP errors:', errs[:5])
sys.exit(0 if all(c for _, c in res) and not errs else 1)
