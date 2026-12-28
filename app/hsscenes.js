'use strict';
/* HASSOUN section scenes: a live 3D header for every section, one object per record.
   Read-only; tapping an object shows that record and finds it in the table. */
(function(){
const K=window.HSKit;if(!K)return;
const {T,small,reduced,std,lit,glass,chrome,red,paint,box,cyl,group,person,truck,building,wheel,textures}=K;
const num=v=>Number(v)||0,ar=v=>Math.round(num(v)).toLocaleString('ar-EG');
const list=k=>(typeof rows==='function'?rows(k):[])||[];
const HIDE_KEY='hs_scene_hidden';
const stored=()=>{try{return localStorage.getItem(HIDE_KEY)==='1'}catch(_){return false}};

/* ---------- which scene each section gets ---------- */
const THEMES={
 site:['projects','projectItems','boq','quotations','changeOrders','tasks','siteDiary','projectControl','clientCertificates','subcontractCertificates','subcontracts'],
 store:['items','stock','purchases','issues','shop'],
 fleet:['equipment','equipmentMoves','maintenance'],
 crew:['craftsmen','labor','employees','attendance','payroll','workerPunches','materialRequests'],
 money:['expenses','cheques','accounts','transfers','treasury','clientPayments','supplierPayments','subPayments','ledger','profit'],
 parties:['clients','suppliers','balances','statements'],
 papers:['documents','reports','monthly','quality','safety','sitePhotos'],
 system:['users','audit','settings','health','alerts','backup']
};
const themeOf=id=>Object.keys(THEMES).find(k=>THEMES[k].includes(id))||'papers';
const TITLE_KEYS=['name','title','number','code','item','project','client','supplier','craftsman','employee','equipment','type','month','date'];
const VALUE_KEYS=['amount','total','net','value','salary','wage','dailyRate','balance','q','qty','progress','quantity','days'];
const titleOf=r=>{for(const k of TITLE_KEYS)if(r[k])return String(r[k]).slice(0,28);return 'سجل'};
function valueOf(r){
 if(num(r.qty)&&num(r.price))return num(r.qty)*num(r.price);
 for(const k of VALUE_KEYS)if(num(r[k]))return num(r[k]);
 return 0;
}
function describe(r,module){
 const fields=module&&module.fields?module.fields.map(f=>[f[0],f[1]]):[];
 const out=[];
 for(const [key,label] of fields){const v=r[key];if(v===undefined||v===null||v===''||typeof v==='object')continue;const text=String(v);if(text.startsWith('data:'))continue;out.push([label,text.slice(0,60)]);if(out.length===6)break}
 return out;
}
function collect(id){
 const module=typeof modules!=='undefined'?modules.find(m=>m.id===id):null;
 const rec=(r,extra)=>Object.assign({title:titleOf(r),value:valueOf(r),rows:describe(r,module),state:/مكتمل|منتهي|تم|محصل|مدفوع|جيدة|حاضر/.test(r.status||r.condition||'')?'ok':/صيانة|متأخر|مرفوض|خارج|غائب|مرتجع/.test(r.status||r.condition||r.type||'')?'warn':''},extra);
 // One source of truth for balances: the same function the stock table uses.
 const stock=()=>{const mins={};return Object.entries(typeof stockData==='function'?stockData():mins).map(([name,o])=>({name,min:num(o.min),q:num(o.q)}))};
 const stockCards=items=>items.map(i=>({title:String(i.name||'صنف'),value:Math.max(0,i.q),state:i.q<=i.min?'warn':'ok',rows:[['الرصيد',ar(i.q)],['الحد الأدنى',ar(i.min)]]}));
 if(id==='stock'||id==='items'||id==='shop')return stockCards(stock());
 if(id==='alerts')return [...stockCards(stock().filter(i=>i.q<=i.min)),...list('equipment').filter(e=>/صيانة|خارج/.test(e.condition||'')).map(e=>rec(e))];
 if(id==='balances'||id==='statements')return [...list('clients'),...list('suppliers')].map(r=>rec(r));
 if(id==='treasury'||id==='ledger')return list('accounts').map(r=>rec(r));
 if(id==='profit')return list('projects').map(p=>{const a=list('clientPayments').filter(x=>x.project===p.name).reduce((s,x)=>s+num(x.amount),0),b=list('expenses').filter(x=>x.project===p.name).reduce((s,x)=>s+num(x.amount),0);return {title:p.name,value:Math.abs(a-b),state:a-b<0?'warn':'ok',rows:[['التحصيلات',ar(a)],['المصروفات',ar(b)],['الفرق',ar(a-b)]]}});
 if(id==='reports'||id==='monthly'){const months={};for(const [key,field] of[['clientPayments','in'],['expenses','out']])list(key).forEach(r=>{const m=String(r.date||'').slice(0,7);if(m){months[m]=months[m]||{in:0,out:0};months[m][field]+=num(r.amount)}});return Object.keys(months).sort().slice(-12).map(m=>({title:m,value:months[m].in,state:months[m].out>months[m].in?'warn':'ok',rows:[['تحصيلات',ar(months[m].in)],['مصروفات',ar(months[m].out)]]}))}
 if(id==='health')return ['clients','projects','suppliers','items','purchases','expenses','craftsmen','employees'].map(k=>({title:(modules.find(m=>m.id===k)||{}).name||k,value:list(k).length,state:'ok',rows:[['عدد السجلات',ar(list(k).length)]]}));
 if(id==='settings'||id==='backup'||id==='users'||id==='audit')return [];
 const all=list(id);
 if(id==='projects'){const tasks=list('tasks');return all.map(r=>{const own=tasks.filter(t=>t.project===r.name),p=own.length?own.reduce((s,t)=>s+Math.min(100,num(t.progress)),0)/own.length:null;return rec(r,{progress:p===null?null:p/100,running:/جاري/.test(r.status||'')})})}
 return all.map(r=>rec(r));
}

/* ---------- one object per record ---------- */
function sheet(colour){
 const c=document.createElement('canvas');c.width=128;c.height=168;const x=c.getContext('2d');
 x.fillStyle='#f4f5f8';x.fillRect(0,0,128,168);x.fillStyle=colour;x.fillRect(0,0,128,26);x.fillStyle='#8b93a5';for(let i=0;i<8;i++)x.fillRect(14,42+i*15,i%3===2?60:100,5);
 const t=new T.CanvasTexture(c);t.encoding=T.sRGBEncoding;return t;
}
const SHEETS={};
const paper=c=>SHEETS[c]||(SHEETS[c]=new T.MeshStandardMaterial({map:sheet(c),roughness:.7,envMapIntensity:.2}));
const STATE={ok:0x2f9e6a,warn:0xd5182c,'':0x3b6fb6};
const MAKE={
 site(g,d,i,ratio,tick){const top=building(g,{height:d.progress!=null?Math.max(.12,d.progress):d.state==='ok'?1:Math.max(.15,ratio),done:d.state==='ok',running:d.running||(i===0&&d.state!=='ok'),progress:d.progress},tick);return top},
 store(g,d,i,ratio){box(g,1.9,.14,1.9,std(0x9a7446),0,0,0);const n=d.value?Math.max(1,Math.round(ratio*9)):0;
  for(let b=0;b<n;b++)box(g,.78,.55,.78,d.state==='warn'?lit(0xd5182c,.5):std([0xc99a5b,0xb98446,0xd6ab70][b%3],{roughness:.85,metalness:0}),(b%2-.5)*.84,.14+Math.floor(b/4)*.57,(Math.floor(b/2)%2-.5)*.84);
  return .2+Math.ceil(n/4)*.57},
 fleet(g,d,i,ratio,tick){const v=truck(g,d.state==='warn'?0x595e68:[0xb3121f,0xf2ae05,0xe8ebf0,0x1f5fbf][i%4],['cargo','mixer','loader'][i%3]);v.rotation.y=-Math.PI/2;
  if(d.state==='warn'){const lamp=box(g,.22,.22,.22,lit(0xff9d1f,2),0,1.9,0);tick.push(t=>lamp.visible=Math.sin(t*6+i)>0);person(g,.9,0,.8,0x2b62c4)}return 1.8},
 crew(g,d,i,ratio,tick){cyl(g,.75,.12,std(STATE[d.state],{metalness:.6}),0,0,0);const w=person(g,0,.12,0,d.state==='warn'?0x777d88:0xf0701c);w.scale.setScalar(1.7);tick.push(t=>{w.rotation.y=Math.sin(t*.8+i*1.3)*.7;w.position.y=.12+Math.abs(Math.sin(t*2+i))*.05});return 1.75},
 money(g,d,i,ratio){const n=d.value?Math.max(1,Math.round(ratio*22)):1,gold=std(d.state==='warn'?0xc62f3d:0xf0bb3d,{metalness:.95,roughness:.22,envMapIntensity:.9});
  cyl(g,.85,.1,std(0x2b2f3a,{metalness:.8}),0,0,0);for(let c=0;c<n;c++)cyl(g,.56,.13,gold,Math.sin(c*2.4)*.03,.1+c*.15,Math.cos(c*2.4)*.03);return .15+n*.15},
 parties(g,d,i,ratio,tick){const h=.3+ratio*2.6;box(g,1,h,1,std(STATE[d.state],{metalness:.7,roughness:.25,envMapIntensity:.8}),0,0,0);box(g,1.14,.08,1.14,chrome(),0,h,0);
  const w=person(g,0,h+.08,0,i%2?0x2b62c4:0xb3121f);w.scale.setScalar(1.15);tick.push(t=>w.rotation.y=Math.sin(t*.7+i)*.8);return h+1.2},
 papers(g,d,i,ratio,tick){cyl(g,.55,.14,std(0x2b2f3a,{metalness:.8}),0,0,0);cyl(g,.04,.8,chrome(),0,.14,0);const s=new T.Mesh(new T.BoxGeometry(1.25,1.65,.05),paper(d.state==='warn'?'#c62f3d':d.state==='ok'?'#2f9e6a':'#3b6fb6'));s.position.y=1.8;s.castShadow=true;s.userData.ownsGeometry=true;g.add(s);
  tick.push(t=>{s.position.y=1.8+Math.sin(t*1.2+i)*.12;s.rotation.y=Math.sin(t*.5+i*.6)*.35});return 2.7},
 system(g,d,i,ratio,tick){box(g,1.3,2.5,1,std(0x2a2e39,{metalness:.85,roughness:.3}),0,0,0);
  for(let u=0;u<7;u++){box(g,1.14,.24,.04,std(0x171a22,{metalness:.7}),0,.14+u*.33,.5);const led=box(g,.1,.07,.03,lit((u+i)%5?0x37e08a:0xff9d1f,1.8),-.4,.22+u*.33,.53);box(g,.5,.05,.03,lit(0x3aa0ff,1),.2,.23+u*.33,.53);tick.push(t=>led.visible=Math.sin(t*3+u*1.9+i*2.7)>-.6)}
  return 2.5}
};
const SPACE={site:[5.4,4.8],store:[3,3],fleet:[2.6,4],crew:[2.2,2.4],money:[2.3,2.3],parties:[2.3,2.5],papers:[2.2,2.4],system:[2.2,2.6]};

/* ---------- stage ---------- */
let stage=null;
function create(){
 const el=document.createElement('section');el.className='hsx';el.setAttribute('aria-label','مجسم القسم');
 el.innerHTML='<div class="hsx-bar"><b class="hsx-title"></b><span class="hsx-count"></span><button type="button" data-a="quality" aria-pressed="false">جودة: متوازنة</button><button type="button" data-a="rotate" aria-pressed="true">حركة تلقائية: تشغيل</button><button type="button" data-a="reset">إعادة ضبط المشهد</button><button type="button" data-a="hide"></button><button type="button" data-a="full" aria-label="تكبير المشهد">⛶</button></div><div class="hsx-view"><canvas tabindex="0" role="img" aria-label="مجسم تفاعلي ثلاثي الأبعاد لسجلات القسم"></canvas><div class="hsw-labels"></div><div class="hsw-info" hidden></div></div>';
 const view=el.querySelector('.hsx-view'),canvas=view.querySelector('canvas'),layer=view.querySelector('.hsw-labels'),card=view.querySelector('.hsw-info'),hide=el.querySelector('[data-a=hide]'),full=el.querySelector('[data-a=full]'),qualityButton=el.querySelector('[data-a=quality]'),rotateButton=el.querySelector('[data-a=rotate]'),resetButton=el.querySelector('[data-a=reset]');
 let renderer,environmentTexture=null;try{renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'})}catch(_){return null}
 renderer.outputEncoding=T.sRGBEncoding;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.85;
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
 let quality=small?'balanced':'high';
 function applyQuality(mode){
  quality=mode==='high'?'high':'balanced';
  const ratio=quality==='high'?(small?1.35:1.75):(small?0.9:1.2);
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,ratio));
  const shadow=quality==='high'?(small?1024:2048):(small?512:1024);
  sun.shadow.mapSize.setScalar(shadow);
  if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null;}
  qualityButton.textContent=quality==='high'?'جودة: فائقة':'جودة: أداء سريع';
  qualityButton.setAttribute('aria-pressed',String(quality==='high'));
  const width=view.clientWidth,height=view.clientHeight;
  if(width&&height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}
  draw(clock());
 }
 qualityButton.addEventListener('click',()=>applyQuality(quality==='high'?'balanced':'high'));
 rotateButton.addEventListener('click',()=>{autoRotate=!autoRotate;rotateButton.textContent=autoRotate?'حركة تلقائية: تشغيل':'حركة تلقائية: إيقاف';rotateButton.setAttribute('aria-pressed',String(autoRotate));draw(clock())});
 resetButton.addEventListener('click',()=>{theta=.35;zoom=1;autoRotate=true;rotateButton.textContent='حركة تلقائية: تشغيل';rotateButton.setAttribute('aria-pressed','true');info(null);draw(clock())});
 const scene=new T.Scene();scene.background=new T.Color(0x12141b);
 const pmrem=new T.PMREMGenerator(renderer);environmentTexture=pmrem.fromScene(new T.RoomEnvironment(),.04).texture;scene.environment=environmentTexture;pmrem.dispose();
 const sun=new T.DirectionalLight(0xffedd2,1.55);sun.position.set(12,22,14);sun.castShadow=true;sun.shadow.mapSize.setScalar(small?512:2048);Object.assign(sun.shadow.camera,{left:-24,right:24,top:24,bottom:-24,far:70});sun.shadow.bias=-.0004;sun.shadow.normalBias=.02;scene.add(sun);
 scene.add(new T.HemisphereLight(0xaac4ff,0x301c20,.2));
 const a=new T.PointLight(0xff2038,1.3,40);a.position.set(-14,4,9);scene.add(a);const b=new T.PointLight(0x3b9dff,1.1,40);b.position.set(14,6,-9);scene.add(b);
 const camera=new T.PerspectiveCamera(30,1,1,300),ray=new T.Raycaster(),v=new T.Vector3();
 let id='',signature='',root=null,tick=[],labels=[],size={w:12,d:8,h:3},theta=.35,zoom=1,autoRotate=true,drag=null,moved=0,visible=true,raf=0,timer=0,last=0,disposed=false;

 function info(item){
  card.hidden=!item;card.textContent='';if(!item)return;
  const add=(tag,text,cls,into)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;(into||card).appendChild(e);return e};
  const close=add('button','×','hsw-close');close.type='button';close.onclick=()=>info(null);
  add('h4',item.title);item.rows.forEach(([k,val])=>{const r=add('p','');add('span',k,'',r);add('b',val,'',r)});
  const search=document.querySelector('#content .hsx ~ * input[type=search], #content .hsx ~ * input[placeholder*="بحث"]');
  if(search){const go=add('button','اعرضه في الجدول ↓','hsw-open');go.type='button';go.onclick=()=>{leaveFull();search.value=item.title;search.dispatchEvent(new Event('input',{bubbles:true}));search.dispatchEvent(new Event('keyup',{bubbles:true}));search.scrollIntoView({behavior:'smooth',block:'center'});info(null)}}
 }
 function clear(){if(!root)return;scene.remove(root);root.traverse(o=>{if(o.geometry&&typeof o.geometry.dispose==='function')o.geometry.dispose()});root=null}
 function build(items){
  clear();root=new T.Group();tick=[];labels=[];scene.add(root);info(null);layer.textContent='';
  const theme=themeOf(id),[sx,sz]=SPACE[theme],shown=items.slice(0,theme==='site'?8:24);
  const fill=shown.length?shown:Array.from({length:theme==='system'?6:1},()=>null);
  const cols=Math.min(fill.length,theme==='site'?4:small?4:8),lines=Math.ceil(fill.length/cols),max=Math.max(1,...shown.map(x=>x.value));
  let height=2;
  fill.forEach((d,i)=>{const g=group(root,((i%cols)-(cols-1)/2)*sx,0,(Math.floor(i/cols)-(lines-1)/2)*sz);
   const item=d||{title:theme==='system'?'خادم الشركة':'لسه مفيش سجلات',value:0,state:'ok',rows:[['الحالة',theme==='system'?'متصل':'أضف أول سجل من الزر تحت']]};
   const h=MAKE[theme](g,item,i,d?item.value/max:(theme==='system'?1:.35),tick);height=Math.max(height,h);g.userData.item=item;
   if(i<(small?5:12))labels.push({pos:new T.Vector3(g.position.x,h+.35,g.position.z),item,text:d?item.title:(theme==='system'?(i?'':item.title):item.title),sub:d&&item.value?ar(item.value):''})});
  const w=Math.max(cols*sx+2.4,10),depth=lines*sz+3.6;size={w,d:depth,h:height+(theme==='site'?2.4:0)};
  box(root,w,.7,depth,std(0x343946,{metalness:.8,roughness:.32}),0,-.9,0);box(root,w+.14,.09,depth+.14,lit(0xe0132c,.9),0,-.46,0);
  box(root,w-.4,.2,depth-.4,std(0xffffff,{map:textures().plate,roughness:.55,metalness:.45}),0,-.2,0);
  const front=depth/2-1.1;box(root,w-.8,.02,1.2,std(0xffffff,{map:textures().asphalt,roughness:.9,metalness:0}),0,0,front);
  const car=theme==='money'?truck(root,0x2b3550,'cargo'):truck(root,theme==='store'&&id==='issues'?0xf2ae05:0xb3121f,theme==='site'?'mixer':'cargo'),dir=id==='issues'?-1:1;car.rotation.y=dir>0?0:Math.PI;car.scale.setScalar(.7);
  const run=Math.max(2,w-4);tick.push(t=>{const f=(t*.11)%1;car.position.set(dir*(f-.5)*run,.02,front);car.scale.setScalar(.7*Math.max(.01,Math.min(1,Math.min(f,1-f)*9)))});
  const dots=Array.from({length:6},(_,i)=>box(root,.55,.06,.12,lit(i%2?0x62d8ff:0xff3348,2),0,0,0));
  tick.push(t=>dots.forEach((dot,i)=>{const s=((t*.07+i/6)%1)*4,side=Math.floor(s),q=(s-side)*2-1,X=w/2+.09,Z=depth/2+.09;dot.position.set(...[[q*X,-.42,Z],[X,-.42,-q*Z],[-q*X,-.42,-Z],[-X,-.42,q*Z]][side]);dot.rotation.y=side%2?Math.PI/2:0}));
  labels.forEach(l=>{if(!l.text){l.el=null;return}const btn=document.createElement('button');btn.type='button';btn.className='hsw-label'+(l.item.state==='warn'?' alert':'');const s=document.createElement('span'),val=document.createElement('b');s.textContent=l.text;val.textContent=l.sub;btn.append(s,val);btn.onclick=()=>info(l.item);layer.appendChild(btn);l.el=btn});
  el.querySelector('.hsx-count').textContent=items.length?ar(items.length)+' سجل'+(items.length>shown.length?' — ظاهر منهم '+ar(shown.length):''):'';
 }
 function draw(t){
  const w=view.clientWidth,h=view.clientHeight;if(!root||!w||!h)return;
  const s=renderer.getSize(new T.Vector2());if(s.x!==w||s.y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
  const turn=theta+(autoRotate&&!reduced?Math.sin(t*.16)*.14:0),half=Math.tan(15*Math.PI/180);
  const dist=Math.max((size.w*.52)/(half*camera.aspect),(size.d*.3+size.h*.62)/half)*zoom;
  camera.position.set(Math.sin(turn)*dist*.82,dist*.55+size.h*.3,Math.cos(turn)*dist*.82);camera.lookAt(0,size.h*.3,0);
  if(!reduced)tick.forEach(f=>f(t));renderer.render(scene,camera);
  const taken=[];
  for(const l of labels){if(!l.el)continue;v.copy(l.pos).project(camera);const x=(v.x+1)/2*w,y=(1-v.y)/2*h,bw=l.el.offsetWidth,bh=l.el.offsetHeight;
   const off=v.z>1||x<0||x>w||y<bh*.6||y>h||taken.some(o=>Math.abs(o[0]-x)<(o[2]+bw)/2&&Math.abs(o[1]-y)<(o[3]+bh)/2);
   l.el.style.visibility=off?'hidden':'visible';if(!off){taken.push([x,y,bw,bh]);l.el.style.transform='translate('+(x-bw/2)+'px,'+Math.max(0,y-bh)+'px)'}}
 }
 const clock=()=>reduced?4:performance.now()/1000;
 applyQuality(quality);
 function loop(now){raf=0;if(disposed||!el.isConnected||stored())return;raf=requestAnimationFrame(loop);if(!visible||document.hidden||now-last<32||reduced&&now-last<500)return;last=now;draw(clock())}
 function refresh(force){
  if(!id||stored())return;const items=collect(id),next=id+JSON.stringify(items);if(!force&&next===signature)return;signature=next;build(items);draw(clock());
 }
 function schedule(){if(disposed||stored()||timer)return;timer=setTimeout(()=>{timer=0;if(disposed||!el.isConnected||stored())return;if(!document.hidden)refresh();schedule()},2500)}
 function leaveFull(){el.classList.remove('full');document.body.classList.remove('hsw-lock');full.textContent='⛶'}
 function apply(){const off=stored();el.classList.toggle('off',off);hide.textContent=off?'إظهار المجسم':'إخفاء';full.hidden=off;if(off){if(timer)clearTimeout(timer);timer=0;if(raf)cancelAnimationFrame(raf);raf=0}else{refresh(true);if(!raf)raf=requestAnimationFrame(loop);schedule()}}
 hide.onclick=()=>{try{localStorage.setItem(HIDE_KEY,stored()?'0':'1')}catch(_){}leaveFull();apply()};
 full.onclick=()=>{const on=el.classList.toggle('full');document.body.classList.toggle('hsw-lock',on);full.textContent=on?'✕':'⛶';draw(clock())};
 const visibilityObserver=new IntersectionObserver(e=>{visible=!!e[0]?.isIntersecting});visibilityObserver.observe(el);
 canvas.addEventListener('pointerdown',e=>{drag=[e.clientX,theta];autoRotate=false;rotateButton.textContent='حركة تلقائية: إيقاف';rotateButton.setAttribute('aria-pressed','false');moved=0;canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{if(!drag)return;moved=Math.max(moved,Math.abs(e.clientX-drag[0]));theta=drag[1]-(e.clientX-drag[0])*.006;draw(clock())});
 canvas.addEventListener('pointercancel',()=>{drag=null});
 canvas.addEventListener('pointerup',e=>{if(!drag)return;drag=null;if(moved>7)return;const r=canvas.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1),camera);
  for(const hit of ray.intersectObject(root,true))for(let o=hit.object;o;o=o.parent)if(o.userData.item)return info(o.userData.item);info(null)});
 canvas.addEventListener('wheel',e=>{if(!el.classList.contains('full')&&!e.ctrlKey)return;e.preventDefault();zoom=Math.max(.45,Math.min(2,zoom*(1+Math.sign(e.deltaY)*.1)));draw(clock())},{passive:false});
 canvas.addEventListener('keydown',e=>{const k={ArrowLeft:()=>theta-=.1,ArrowRight:()=>theta+=.1,'+':()=>zoom=Math.max(.45,zoom*.9),'-':()=>zoom=Math.min(2,zoom*1.1),Escape:leaveFull}[e.key];if(k){e.preventDefault();k();draw(clock())}});
 function dispose(){if(disposed)return;disposed=true;leaveFull();if(raf)cancelAnimationFrame(raf);raf=0;if(timer)clearTimeout(timer);timer=0;visibilityObserver.disconnect();clear();if(environmentTexture){environmentTexture.dispose();environmentTexture=null}scene.environment=null;renderer.dispose();el.remove()}
 return {el,leaveFull,dispose,show(next){if(disposed)return;if(id!==next){id=next;signature='';theta=.35;zoom=1}
   const m=typeof modules!=='undefined'?modules.find(x=>x.id===id):null;el.querySelector('.hsx-title').textContent=m?m.name:'النسخ الاحتياطي';apply()}};
}

function attach(){
 const content=document.getElementById('content');if(!content)return;
 const page=typeof active==='string'?active:'';
 if(!page||page==='dashboard'||!content.firstElementChild){
  if(stage){stage.dispose();stage=null}
  return
 }
 if(stage===false||stage&&stage.el.parentElement===content&&stage.el.dataset.page===page)return;
 if(!stage){stage=create()||false;if(!stage)return}
 stage.leaveFull();stage.el.dataset.page=page;content.insertBefore(stage.el,content.firstChild);stage.show(page);
}
let queued=false;
new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;attach()})}}).observe(document.body,{childList:true,subtree:true});
attach();
})();
