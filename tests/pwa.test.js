'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..','app');const html=fs.readFileSync(path.join(root,'index.html'),'utf8');const bridge=fs.readFileSync(path.join(root,'web-bridge.js'),'utf8');const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest'),'utf8'));
test('PWA manifest and mobile entry point are configured',()=>{assert.match(html,/rel="manifest" href="manifest\.webmanifest"/);assert.match(html,/script src="web-bridge\.js"/);assert.equal(manifest.display,'standalone');assert.equal(manifest.lang,'ar');assert.ok(manifest.icons.some(icon=>icon.src==='./assets/icon-256.png'));});
test('browser bridge uses same-origin cookie sessions and disables local-only login',()=>{assert.match(bridge,/credentials:\s*'same-origin'/);assert.match(bridge,/api\/v1\/auth\/login/);assert.match(html,/window\.HassounWebMode===true/);assert.match(html,/let SERVER_USER=null;let AUTH_MODE='server'/);assert.match(html,/showLogin=async function\(msg\)/);assert.doesNotMatch(html,/if\(activeAdmin&&!webOnly\)/);assert.doesNotMatch(html,/else if\(!webOnly\)/);});
test('service worker never caches API responses or non-GET requests',()=>{assert.match(sw,/request\.method!=='GET'/);assert.match(sw,/url\.pathname\.includes\('\/api\/'\)/);assert.match(sw,/STATIC=/);});
test('web server serves PWA files from the same origin',()=>{const server=fs.readFileSync(path.join(__dirname,'..','server','server.js'),'utf8');assert.match(server,/express\.static\(webRoot/);assert.match(server,/app\.get\('\/'/);assert.match(server,/RENDER_EXTERNAL_URL/);});

test('dashboard workforce and finance KPIs interpolate live record counts',()=>{
 assert.ok(html.includes("<strong>${craftsmen.length.toLocaleString('ar-EG')}</strong>"));
 assert.ok(html.includes("<small>${labor.length.toLocaleString('ar-EG')} سجل تشغيل عمالة</small>"));
 assert.ok(html.includes("<strong>${financeActivity.toLocaleString('ar-EG')}</strong>"));
 assert.ok(html.includes("<strong>${project.length.toLocaleString('ar-EG')}</strong>"));
 assert.ok(html.includes("<small>${open.toLocaleString('ar-EG')} مشروع قيد التنفيذ</small>"));
 assert.ok(html.includes("<small>${clientPayments.length.toLocaleString('ar-EG')} تحصيل · ${expenses.length.toLocaleString('ar-EG')} مصروف</small>"));
});
test('mobile app navigation keeps the correct primary tab selected for nested ERP sections',()=>{
 assert.match(html,/matches:\['projects','projectItems','projectCosts','projectPayments','progressPayments'\]/);
 assert.match(html,/matches:\['items','warehouses','stockMoves','inventoryMoves','equipment','equipmentMoves','issues'\]/);
 assert.match(html,/const primary=tabs\.find\(tab=>tab\.id!=='more'&&tab\.matches\.includes\(current\)\)/);
 assert.match(html,/aria-expanded/);
 assert.match(html,/sideObserver\.observe\(side/);
 assert.match(html,/side\.addEventListener\('click'/);
 assert.match(html,/window\.matchMedia\('\(max-width: 760px\)'\)/);
});
test('mobile web layout keeps navigation off-canvas and exposes a menu control',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(html,/class="btn secondary mobilemenu" onclick="toggleSide\(\)"/);
 assert.match(identity,/@media\s*\(max-width:\s*1100px\)/);
 assert.match(identity,/\.side\.open\s*\{\s*right:\s*0!important/);
 assert.match(identity,/\.side\s*\{[^}]*right:\s*-290px!important/s);
});

test('record screens have the HTML escaping helper they call',()=>{assert.match(html,/^function esc\(v\)\{/m);assert.match(html,/if\(AUTH_MODE==='server'\)return;const u=me\(\)/);});

test('animated startup splash is present, accessible and has a bounded fail-safe',()=>{
 const splash=fs.readFileSync(path.join(root,'splash.html'),'utf8');
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(html,/id="hsStartupSplash"/);
 assert.match(html,/installHassounStartupSplash/);
 assert.match(html,/15000/);
 assert.match(html,/role="status"/);
 assert.match(identity,/\.hs-startup\.is-hidden/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(splash,/@keyframes progress/);
 assert.match(splash,/assets\/mark\.png/);
});

test('refined page motion is subtle and respects reduced-motion preferences',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/@keyframes hsContentEnter/);
 assert.match(identity,/#content>\.cards>\.stat/);
 assert.match(identity,/@media\(prefers-reduced-motion:no-preference\)/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(identity,/\.stat:hover\{transform:translateY\(-2px\)/);
});

test('3D operations command center is part of the live dashboard and respects reduced motion',()=>{
 assert.match(html,/class="hs-command"/);
 assert.match(html,/class="hs-isometric"/);
 assert.match(html,/class="hs-warehouse"/);
 assert.match(html,/class="hs-truck"/);
 assert.match(html,/class="hs-forklift"/);
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/@keyframes hsWarehouseFloat/);
 assert.match(identity,/@keyframes hsPaperFloat/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)\{\.hs-orbit-b/);
});

test('operations dashboard exposes live inventory and fleet shortcuts from real collections',()=>{
 assert.match(html,/let inventory=rows\('items'\),purchases=rows\('purchases'\),issues=rows\('issues'\),equipment=rows\('equipment'\)/);
 assert.match(html,/warehouseCount/);
 assert.match(html,/serviceCount/);
 assert.match(html,/onclick="go\('items'\)"/);
 assert.match(html,/onclick="go\('issues'\)"/);
 assert.match(html,/onclick="go\('equipment'\)"/);
 assert.match(html,/onclick="go\('equipmentMoves'\)"/);
 assert.match(html,/حركة المعدات والصيانة/);
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/\.hs-deck-grid/);
 assert.match(identity,/\.hs-deck-card:hover/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)\{\.hs-deck-card/);
});

test('static assets refresh from network first and retain an offline cache fallback',()=>{
 assert.match(sw,/hassoun-erp-static-v11-4-\d+/);
 assert.match(sw,/fetch\(request\)\.then\(response=>\{/);
 assert.match(sw,/\.catch\(\(\)=>caches\.match\(request\)\)/);
 assert.match(sw,/url\.pathname\.includes\('\/api\/'\)/);
});


test('unified design stylesheet is included in the offline install cache',()=>{
 assert.match(sw,/hassoun-erp-static-v11-4-26/);
 assert.match(sw,/\.\/hassoun-design-system\.css/);
});

test('unified design layer provides safe-area support and accessible mobile connection status',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-design-system.css'),'utf8');
 assert.match(identity,/safe-area-inset-top/);
 assert.match(identity,/safe-area-inset-bottom/);
 assert.match(identity,/\.hs-connection\[data-state="online"\]/);
 assert.match(identity,/\.hs-connection\[data-state="offline"\]/);
 assert.match(identity,/\.hs-connection\[data-state="checking"\]/);
 assert.match(identity,/min-width:\s*44px/);
 assert.match(identity,/orientation:\s*landscape/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)/);
});

test('device-adaptive workspace keeps desktop navigation on tablets and computers while retaining phone drawer mode',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/@media\s*\(min-width:\s*761px\)/);
 assert.match(identity,/grid-template-columns:clamp\(220px,20vw,264px\)/);
 assert.match(identity,/@media\s*\(min-width:\s*761px\)\s*and\s*\(max-width:\s*1100px\)/);
 assert.match(identity,/@media\s*\(max-width:\s*760px\)/);
 assert.match(identity,/min-height:44px/);
 assert.match(identity,/font-size:16px!important/);
});

test('phone mode provides a native-style bottom navigation while desktop keeps its sidebar',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(html,/installMobileAppNavigation/);
 assert.match(html,/hsMobileTabs/);
 assert.match(html,/id:'dashboard',label:'الرئيسية'/);
 assert.match(html,/id:'projects',label:'المشروعات'/);
 assert.match(html,/id:'items',label:'المخازن'/);
 assert.match(html,/id:'expenses',label:'المصروفات'/);
 assert.match(html,/id:'more',label:'المزيد'/);
 assert.match(identity,/\.hs-mobile-tabs/);
 assert.match(identity,/safe-area-inset-bottom/);
 assert.match(identity,/@media\(min-width:\s*761px\)/);
});

test('data tables remain navigable on phones with a frozen first column and sticky desktop headers',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/\.tablewrap thead th\{z-index:3/);
 assert.match(identity,/@media\(min-width:1101px\)/);
 assert.match(identity,/\.tablewrap th:first-child,\.tablewrap td:first-child/);
 assert.match(identity,/position:sticky;right:0/);
 assert.match(identity,/overscroll-behavior-x:contain/);
});

test('record forms use a safe-area-aware mobile bottom sheet with reachable save actions',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/\.overlay\{\s*align-items:flex-end!important/);
 assert.match(identity,/max-height:calc\(100dvh - var\(--hs-safe-top,0px\)\)/);
 assert.match(identity,/\.overlay>\.modal>form>\.modalfoot/);
 assert.match(identity,/overflow-y:auto!important;-webkit-overflow-scrolling:touch/);
 assert.match(identity,/min-height:46px/);
});

test('ERP reports print as complete pages instead of clipped scroll containers',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/@media print\{\s*\.tablewrap/);
 assert.match(identity,/overflow:visible!important;max-height:none!important/);
 assert.match(identity,/display:table-header-group!important/);
 assert.match(identity,/break-inside:avoid!important/);
});

test('keyboard focus remains clearly visible and touch controls avoid delayed taps',()=>{
 const identity=fs.readFileSync(path.join(root,'hassoun-identity.css'),'utf8');
 assert.match(identity,/:where\(button,a,\[role="button"\],input,select,textarea,\[tabindex\]\):focus-visible/);
 assert.match(identity,/touch-action:manipulation/);
 assert.match(identity,/@media\(prefers-reduced-motion:reduce\)/);
});

test('3D section scenes initialize the environment texture before first use',()=>{
 const scenes=fs.readFileSync(path.join(root,'hsscenes.js'),'utf8');
 const declaration=scenes.indexOf('let renderer,environmentTexture=null;');
 const firstUse=scenes.indexOf('environmentTexture=pmrem.fromScene');
 assert.ok(declaration>=0,'environment texture must be declared in the create scope');
 assert.ok(firstUse>declaration,'environment texture must be initialized only after its declaration');
 assert.equal((scenes.match(/\blet\s+renderer\s*,\s*environmentTexture\s*=\s*null\s*;/g)||[]).length,1,'environment texture must have one lexical declaration');
});
