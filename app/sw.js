'use strict';
const CACHE='hassoun-erp-static-v11-4-26';
const STATIC=['./','./index.html','./central-sync.js','./user-admin-pro.js','./web-bridge.js','./hs3d.js','./hs3d.css','./assets/scene-login.webp','./shop.js','./hsworld.js','./hsscenes.js','./vendor/three.min.js','./vendor/RoomEnvironment.js','./worker.html','./worker.js','./worker.css','./worker-admin.js','./pro-theme.css','./hassoun-identity.css','./hassoun-design-system.css','./manifest.webmanifest','./assets/mark.png','./assets/wordmark.png','./assets/icon-256.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(STATIC)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('hassoun-erp-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.includes('/api/'))return;
 if(request.mode==='navigate'){
  event.respondWith(fetch(request).then(response=>{
   if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}
   return response;
  }).catch(()=>caches.match(request).then(hit=>hit||caches.match('./index.html')));
  return;
 }
 if(/\.(?:js|css|png|webp|svg|webmanifest|woff2?)$/i.test(url.pathname)){
  // Network-first keeps deployed code and styles fresh while retaining offline fallback.
  event.respondWith(fetch(request).then(response=>{
   if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}
   return response;
  }).catch(()=>caches.match(request)));
 }
});
