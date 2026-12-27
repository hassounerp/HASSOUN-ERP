'use strict';
/* HASSOUN live company world: a real-time 3D city built from the records the signed-in
   user can read. It only reads data; the demo mode is in memory and never saved. */
(function(){
if(!window.THREE)return;
const T=window.THREE,small=matchMedia('(max-width:800px)').matches,reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const num=v=>Number(v)||0,ar=v=>Math.round(v).toLocaleString('ar-EG'),egp=v=>ar(v)+' ج.م';
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const KEYS=['projects','tasks','items','purchases','issues','equipment','craftsmen','workerPunches','attendance','labor','clientPayments','expenses','materialRequests','maintenance'];
let demo=false;
const DEMO={projects:[{name:'برج النخيل',status:'جاري'},{name:'فيلا المعادي',status:'مكتمل'},{name:'مول الشروق',status:'جاري'},{name:'مخازن العبور',status:'جديد'}],
 tasks:[{project:'برج النخيل',progress:65},{project:'مول الشروق',progress:30}],
 items:[{name:'أسمنت',min:20},{name:'حديد',min:10},{name:'طوب',min:100},{name:'رمل',min:5},{name:'سيراميك',min:30},{name:'دهان',min:8}],
 purchases:[{item:'أسمنت',qty:90},{item:'حديد',qty:7},{item:'طوب',qty:500},{item:'رمل',qty:40},{item:'سيراميك',qty:25},{item:'دهان',qty:30}],
 equipment:[{name:'لودر',condition:'جيدة'},{name:'خلاطة',condition:'تحتاج صيانة'},{name:'ونش',condition:'جيدة'},{name:'نقل ثقيل',condition:'جيدة'},{name:'مولد',condition:'خارج الخدمة'}],
 craftsmen:Array.from({length:9},(_,i)=>({name:'صنايعي '+(i+1)})),
 workerPunches:Array.from({length:6},(_,i)=>({craftsman:'صنايعي '+(i+1),date:today(),in:'08:00'})),
 clientPayments:[{project:'برج النخيل',amount:450000},{project:'مول الشروق',amount:230000},{project:'فيلا المعادي',amount:180000}],
 expenses:[{project:'برج النخيل',amount:210000},{project:'مول الشروق',amount:95000}]};
const list=k=>(demo?DEMO[k]:(typeof rows==='function'?rows(k):[]))||[];
const sum=(k,f)=>list(k).reduce((s,r)=>s+num(r[f||'amount']),0);

/* ---------- data model ---------- */
function model(){
 const tasks=list('tasks');
 const projects=list('projects').map(p=>{
  const own=tasks.filter(t=>t.project===p.name),known=own.length?own.reduce((s,t)=>s+Math.min(100,num(t.progress)),0)/own.length:null;
  const done=/مكتمل|منتهي|تم/.test(p.status||''),running=/جاري/.test(p.status||'');
  return {name:p.name||'مشروع',status:p.status||'—',done,running,progress:known,
   height:done?1:known!==null?Math.max(.12,known/100):running?.5:.18,
   paid:list('clientPayments').filter(x=>x.project===p.name).reduce((s,x)=>s+num(x.amount),0),
   spent:list('expenses').filter(x=>x.project===p.name).reduce((s,x)=>s+num(x.amount),0)};
 }).sort((a,b)=>(b.running-a.running));
 const stock=typeof stockData==='function'&&!demo?Object.fromEntries(Object.entries(stockData()).map(([name,o])=>[name,{name,min:num(o.min),q:num(o.q)}])):{};
 if(demo){list('items').forEach(i=>stock[i.name]={name:i.name,min:num(i.min),q:0});list('purchases').forEach(r=>{stock[r.item].q+=num(r.qty)})}
 const items=Object.values(stock),low=items.filter(i=>i.q<=i.min);
 const equipment=list('equipment').map(e=>({name:e.name||'معدة',condition:e.condition||'—',repair:/صيانة/.test(e.condition||''),off:/خارج/.test(e.condition||'')}));
 const now=today(),present=new Set();
 list('workerPunches').forEach(p=>{if(p.date===now&&!p.out)present.add(p.craftsman)});
 list('labor').forEach(p=>{if(p.date===now)present.add(p.craftsman)});
 return {projects,items,low,equipment,present:[...present],craftsmen:list('craftsmen').length,
  income:sum('clientPayments'),spent:sum('expenses'),requests:list('materialRequests').filter(r=>!/تم|مرفوض|منفذ/.test(r.status||'')).length,
  empty:!projects.length&&!items.length&&!equipment.length&&!list('craftsmen').length&&!list('clientPayments').length};
}

/* ---------- materials and textures ---------- */
function noise(base,speck,size,repeat,draw){
 const c=document.createElement('canvas');c.width=c.height=size;const x=c.getContext('2d');x.fillStyle=base;x.fillRect(0,0,size,size);
 let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
 for(let i=0;i<size*14;i++){x.fillStyle=rnd()>.5?'rgba(255,255,255,'+speck*rnd()+')':'rgba(0,0,0,'+speck*2*rnd()+')';x.fillRect(rnd()*size,rnd()*size,1+rnd()*2,1+rnd()*2)}
 if(draw)draw(x,size);
 const t=new T.CanvasTexture(c);t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(repeat,repeat);t.encoding=T.sRGBEncoding;t.anisotropy=4;return t;
}
const cache={};
const std=(color,o)=>{const k=color+'|'+(o?Object.entries(o).map(([a,b])=>a+':'+(b&&b.uuid||b)).join():'');return cache[k]||(cache[k]=new T.MeshStandardMaterial(Object.assign({color,roughness:.6,metalness:.15,envMapIntensity:.35},o)))};
const lit=(c,i)=>std(c,{emissive:c,emissiveIntensity:i||1});
let TEX;
function textures(){
 return TEX||(TEX={concrete:noise('#c4c3bf',.12,256,1),asphalt:noise('#3b3e45',.16,256,6),soil:noise('#8d7454',.2,256,3),
  metal:noise('#c9ced6',.05,256,2,(x,s)=>{for(let i=0;i<s;i+=14){x.fillStyle='rgba(0,0,0,.25)';x.fillRect(i,0,4,s);x.fillStyle='rgba(255,255,255,.35)';x.fillRect(i+4,0,3,s)}}),
  plate:noise('#2b2f39',.06,256,8,(x,s)=>{x.strokeStyle='rgba(130,170,220,.16)';x.lineWidth=2;x.strokeRect(0,0,s,s)})});
}
const BOX=new T.BoxGeometry(1,1,1),CYL=new T.CylinderGeometry(1,1,1,20);
function box(p,w,h,d,m,x,y,z){const b=new T.Mesh(BOX,m);b.scale.set(w,h,d);b.position.set(x||0,(y||0)+h/2,z||0);b.castShadow=b.receiveShadow=true;p.add(b);return b}
function cyl(p,r,h,m,x,y,z){const b=new T.Mesh(CYL,m);b.scale.set(r,h,r);b.position.set(x||0,(y||0)+h/2,z||0);b.castShadow=b.receiveShadow=true;p.add(b);return b}
function group(p,x,y,z){const g=new T.Group();g.position.set(x||0,y||0,z||0);p.add(g);return g}
const glass=()=>std(0x7fb4d8,{metalness:.95,roughness:.05,envMapIntensity:1.6});
const chrome=()=>std(0xaeb4bf,{metalness:.9,roughness:.28});
const rubber=()=>std(0x121317,{roughness:.95});
const red=()=>std(0xb3121f,{metalness:.55,roughness:.28});
const paint=c=>std(c,{metalness:.5,roughness:.3});

function person(p,x,y,z,vest){
 const g=group(p,x,y,z);
 for(const s of[-.07,.07])cyl(g,.05,.32,std(0x2a3a58),s,0,0);
 cyl(g,.14,.34,std(vest||0xf0701c,{roughness:.5}),0,.32,0);
 for(const s of[-.19,.19])cyl(g,.04,.3,std(vest||0xf0701c),s,.34,0);
 const head=new T.Mesh(new T.SphereGeometry(.11,14,10),std(0xc99273));head.position.y=.77;head.castShadow=true;g.add(head);
 const hat=new T.Mesh(new T.SphereGeometry(.13,14,8,0,Math.PI*2,0,Math.PI/2),paint(0xffc31f));hat.position.y=.8;g.add(hat);
 return g;
}
function wheel(g,x,z,r){const w=group(g,x,r,z);const tyre=cyl(w,r,.24,rubber(),0,0,0);tyre.position.y=0;tyre.rotation.x=Math.PI/2;const hub=cyl(w,r*.5,.26,chrome(),0,0,0);hub.position.y=0;hub.rotation.x=Math.PI/2;return w}
function truck(p,colour,kind){
 const g=group(p);box(g,2.9,.18,.9,std(0x1a1c22),0,.38,0);
 box(g,.9,.62,1.08,paint(colour),1.02,.52,0);box(g,.72,.48,1.04,paint(colour),.94,1.14,0);box(g,.05,.34,.9,glass(),1.31,1.2,0);
 for(const s of[-.53,.53]){box(g,.45,.3,.02,glass(),.98,1.22,s);box(g,.05,.12,.18,lit(0xfff2c4,1.6),1.48,.64,s*.66);box(g,.04,.1,.14,lit(0xff2030,1.2),-1.46,.5,s*.66)}
 box(g,.08,.2,1.1,chrome(),1.49,.4,0);
 if(kind==='mixer'){const d=group(g,-.42,1.14,0);d.rotation.z=.2;const a=new T.Mesh(new T.CylinderGeometry(.34,.62,1.05,18),paint(0xe4e7ec));a.rotation.z=Math.PI/2;a.position.x=.36;const b=new T.Mesh(new T.CylinderGeometry(.62,.44,.75,18),paint(0xe4e7ec));b.rotation.z=Math.PI/2;b.position.x=-.53;const s=new T.Mesh(new T.CylinderGeometry(.635,.635,.18,18),red());s.rotation.z=Math.PI/2;s.position.x=-.15;a.castShadow=b.castShadow=true;d.add(a,b,s)}
 else if(kind==='loader'){box(g,.9,.45,.9,paint(colour),-.6,.55,0);const arm=group(g,.2,.75,0);for(const s of[-.6,.6])box(arm,1.7,.12,.12,paint(colour),.75,0,s);box(arm,.45,.55,1.45,chrome(),1.75,-.35,0)}
 else{box(g,1.75,.8,1.08,std(0xdfe3e9,{map:textures().metal,metalness:.6,roughness:.4}),-.42,.58,0);box(g,1.77,.1,1.1,red(),-.42,.72,0)}
 for(const x of[1.02,-.5,-1.08])for(const z of[-.54,.54])wheel(g,x,z,.3);
 return g;
}
function crane(p,h,tick){
 const y=paint(0xf2ae05),g=group(p);box(g,1.1,.25,1.1,std(0x70757e,{map:textures().concrete}),0,0,0);
 for(const x of[-.22,.22])for(const z of[-.22,.22])box(g,.07,h,.07,y,x,.2,z);
 for(let v=.3;v<h;v+=.55)for(const s of[-1,1]){box(g,.62,.035,.035,y,0,v+.2,s*.22).rotation.z=.72*s;box(g,.035,.035,.62,y,s*.22,v+.2,0).rotation.x=.72*s}
 const top=group(g,0,h+.2,0);box(top,.55,.5,.55,std(0x2b2f37),0,0,0);box(top,.36,.3,.04,glass(),0,.1,.29);
 for(const z of[-.14,.14])box(top,4.6,.07,.07,y,2.3,.5,z);box(top,4.6,.07,.07,y,2.3,.86,0);
 for(let x=.4;x<4.5;x+=.45)box(top,.035,.42,.035,y,x,.5,0).rotation.z=x%.9<.45?.55:-.55;
 box(top,1.6,.07,.34,y,-.95,.5,0);box(top,.55,.4,.45,std(0x8a9099,{map:textures().concrete}),-1.55,.14,0);
 const beacon=box(top,.12,.12,.12,lit(0xff2020,2),0,1.05,0),trolley=group(top,2.6,.4,0);
 const rope=cyl(trolley,.015,1,std(0x0c0d10),0,0,0),hook=group(trolley);box(hook,.9,.14,.22,red(),0,0,0);
 tick.push(t=>{top.rotation.y=Math.sin(t*.25+p.position.x)*1.1;trolley.position.x=2.6+Math.sin(t*.4)*1.4;const l=1.6+Math.sin(t*.6+p.position.x)*.8;rope.scale.y=l;rope.position.y=-l/2;hook.position.y=-l-.14;beacon.visible=Math.sin(t*4)>0});
}
function building(p,pr,tick){
 const floors=Math.max(1,Math.round(pr.height*8)),concrete=std(0xd8d6d0,{map:textures().concrete,roughness:.85,metalness:0});
 box(p,3.5,.14,3.3,std(0xffffff,{map:textures().soil,roughness:1}),0,0,0);
 for(let f=0;f<floors;f++){
  const y=.14+f*.62,closed=pr.done||f<floors-2;
  box(p,2.2,.09,2,concrete,0,y,0);
  for(const x of[-1,0,1])for(const z of[-.9,.9])box(p,.11,.53,.11,concrete,x,y+.09,z);
  if(closed){box(p,1.96,.46,1.76,glass(),0,y+.11,0);for(const x of[-.66,0,.66])box(p,.025,.48,1.8,chrome(),x,y+.1,0);if(f%3===1)box(p,.55,.3,.02,lit(0xffd58a,.9),-.33,y+.18,.89)}
 }
 const top=.14+floors*.62;
 box(p,2.2,.09,2,concrete,0,top,0);
 if(pr.done){box(p,.7,.3,.6,std(0x9aa0a8),-.5,top+.09,-.4);box(p,2.24,.07,.08,lit(0x35d07f,1.4),0,top+.09,1)}
 else{for(const x of[-1,0,1])for(const z of[-.9,.9])for(const d of[-.04,.04])cyl(p,.012,.34,std(0x8a4b30),x+d,top+.09,z);
  const steel=std(0xc98b2c,{metalness:.6});for(let z=-1;z<=1;z+=.5)box(p,.035,top,.035,steel,1.34,0,z);for(let y=.62;y<top;y+=.62){box(p,.3,.03,2.04,std(0x75603f),1.24,y,0)}
  const w=person(p,-.5,top+.09,.3);w.scale.setScalar(.62);tick.push(t=>{w.position.x=Math.sin(t*.6+p.position.x)*.7})}
 if(pr.running){const c=group(p,-1.55,0,-1.35);crane(c,top+2.4,tick)}
 return top;
}

/* ---------- the world ---------- */
const DISTRICTS={projects:{name:'المشروعات',go:'projects',at:[0,-6],r:23},stock:{name:'المخزن',go:'stock',at:[10,6],r:17},fleet:{name:'المعدات',go:'equipment',at:[-10,6],r:17},
 workers:{name:'العمالة',go:'craftsmen',at:[-13,-5],r:15},money:{name:'الخزينة',go:'treasury',at:[0,7],r:15}};
function build(m,tick){
 const root=new T.Group(),tx=textures(),labels=[];
 const label=(id,pos,title,value,alert,info)=>labels.push({id,pos:new T.Vector3(...pos),title,value,alert,info});
 const pickable=(g,info)=>{g.userData.pick=info;return g};
 // base platform
 box(root,35,1,28,std(0x3a3f4b,{metalness:.8,roughness:.32}),0,-1.3,0);
 box(root,35.2,.12,28.2,lit(0xe0132c,.9),0,-.62,0);
 box(root,34,.34,27,std(0xffffff,{map:tx.plate,roughness:.55,metalness:.45}),0,-.34,0);
 const road=std(0xffffff,{map:tx.asphalt,roughness:.92,metalness:0}),mark=lit(0xe8e8ea,.3);
 box(root,33,.04,2.4,road,0,0,.7);box(root,33,.04,2.2,road,0,0,12);
 for(let x=-15.5;x<16;x+=1.5){box(root,.7,.02,.07,mark,x,.04,.7);box(root,.7,.02,.07,mark,x,.04,12)}
 // street lamps and trees
 for(let x=-15;x<=15;x+=7.5){cyl(root,.05,1.8,chrome(),x,0,2.2);box(root,.34,.08,.2,lit(0xfff0c8,1.8),x,1.8,2.1)}
 for(const [x,z] of[[-16,-12],[-16,-9],[16,-12],[16,-9],[16,-2],[-16,10],[16,10],[5,10.2],[-5,10.2],[-16,-2]]){cyl(root,.09,.55,std(0x5a3d28),x,0,z);for(let i=0;i<3;i++){const s=new T.Mesh(new T.IcosahedronGeometry(.55-i*.12,1),std(0x2f6b45,{roughness:.9,flatShading:true}));s.position.set(x,.8+i*.34,z);s.castShadow=true;root.add(s)}}

 // projects: one building per project
 const shown=m.projects.slice(0,8),cols=Math.min(4,Math.max(1,shown.length));
 shown.forEach((pr,i)=>{
  const row=Math.floor(i/4),inRow=row?shown.length-4:cols,x=((i%4)-(inRow-1)/2)*6,z=shown.length>4?(row?-3.2:-9.2):-6;
  const g=pickable(group(root,x,0,z),{d:'projects',title:pr.name,rows:[['الحالة',pr.status],['نسبة التنفيذ',pr.progress===null?'غير مسجلة':ar(pr.progress)+'٪'],['التحصيلات',egp(pr.paid)],['المصروفات',egp(pr.spent)]],at:[x,z]});
  const top=building(g,pr,tick);
  label('projects',[x,top+1,z],pr.name,pr.progress===null?pr.status:ar(pr.progress)+'٪',false,g.userData.pick);
 });
 if(!shown.length){const g=pickable(group(root,0,0,-6),{d:'projects',title:'المشروعات',rows:[['العدد','٠']],at:[0,-6]});box(g,4,.14,3.4,std(0xffffff,{map:tx.soil}),0,0,0);label('projects',[0,1.6,-6],'أرض فاضية','أضف أول مشروع',false,g.userData.pick)}

 // warehouse: cartons follow the number of items, low items glow red
 const wInfo={d:'stock',title:'المخزن',rows:[['عدد الأصناف',ar(m.items.length)],['أصناف وصلت للحد الأدنى',ar(m.low.length)],...m.low.slice(0,3).map(i=>['ناقص: '+i.name,ar(i.q)])],at:[10,6]};
 const w=pickable(group(root,10,0,6),wInfo),steel=chrome(),wall=std(0xe6e9ee,{map:tx.metal,metalness:.55,roughness:.42});
 box(w,8,.16,6,std(0xffffff,{map:tx.concrete,roughness:.8}),0,0,0);box(w,8,3,.16,wall,0,.16,-3);box(w,.16,3,6,wall,4,.16,0);box(w,.16,1,6,wall,-4,.16,0);
 for(const x of[-4,-1.33,1.33,4]){box(w,.14,3.1,.14,red(),x,0,3);box(w,.12,.12,6,steel,x,3.1,0);for(const s of[-1,1])box(w,.09,.09,3.2,steel,x,3.55,s*1.45).rotation.x=s*.3}
 box(w,8.1,.16,.16,steel,0,3.05,3);box(w,8.1,.14,.14,steel,0,4,0);
 const cartons=[0xc99a5b,0xb98446,0xd6ab70],count=Math.min(84,m.items.length?Math.max(6,m.items.length*4):0),lowShare=m.items.length?m.low.length/m.items.length:0;
 for(const z of[-2.2,-.7,.8]){for(let lv=0;lv<3;lv++)box(w,6.4,.07,.8,paint(0xd9731f),-.4,.55+lv*.75,z);for(let x=-3.55;x<3;x+=1.28)box(w,.08,2.3,.08,paint(0x24579e),x,.16,z+.38)}
 for(let i=0;i<count;i++){const col=i%8,lv=Math.floor(i/8)%3,row=Math.floor(i/24)%3,isLow=i<Math.ceil(count*lowShare);
  box(w,.6,.46,.6,isLow?lit(0xd5182c,.55):std(cartons[i%3],{roughness:.85,metalness:0}),-3.15+col*.79,.62+lv*.75,[.8,-.7,-2.2][row])}
 const lift=group(w,0,0,2.25);box(lift,.9,.5,.65,paint(0xf2ae05),0,.22,0);for(const z of[-.25,.25])box(lift,.07,1.5,.07,chrome(),.52,.15,z);box(lift,.6,.06,.65,std(0x222),-.1,1.35,0);
 const forks=group(lift,.55,.25,0);box(forks,.7,.06,.5,chrome(),.3,0,0);box(forks,.55,.45,.48,std(0xc99a5b),.34,.06,0);for(const x of[-.3,.3])for(const z of[-.34,.34])wheel(lift,x,z,.19);
 tick.push(t=>{lift.position.x=Math.sin(t*.45)*2.6;lift.rotation.y=Math.cos(t*.45)>0?0:Math.PI;forks.position.y=.2+Math.max(0,Math.sin(t*.9))*.8});
 label('stock',[10,5,6],'المخزن',ar(m.items.length)+' صنف'+(m.low.length?'، منهم '+ar(m.low.length)+' ناقص':''),m.low.length>0,wInfo);

 // fleet yard: one vehicle per asset, placed by condition
 const fInfo={d:'fleet',title:'المعدات والأصول',rows:[['الإجمالي',ar(m.equipment.length)],['تحتاج صيانة',ar(m.equipment.filter(e=>e.repair).length)],['خارج الخدمة',ar(m.equipment.filter(e=>e.off).length)]],at:[-10,6]};
 const f=pickable(group(root,-10,0,6),fInfo);box(f,10,.1,7,std(0xffffff,{map:tx.asphalt,roughness:.9}),0,0,0);
 for(let x=-5;x<=5;x+=.7){box(f,.05,.55,.05,chrome(),x,0,-3.5)}box(f,10,.05,.05,chrome(),0,.5,-3.5);
 m.equipment.slice(0,8).forEach((e,i)=>{
  const x=-3.6+(i%4)*2.4,z=i<4?-1.7:1.7,g=pickable(group(f,x,.1,z),{d:'fleet',title:e.name,rows:[['الحالة',e.condition]],at:[-10+x,6+z]});
  const v=truck(g,e.off?0x595e68:[0xb3121f,0xf2ae05,0xe8ebf0,0x1f5fbf][i%4],['cargo','mixer','loader','cargo'][i%4]);v.rotation.y=-Math.PI/2;v.scale.setScalar(.92);
  box(g,1.7,.02,3,e.repair?lit(0xff3040,.45):e.off?std(0x444a55):std(0x2d6b4c,{emissive:0x0d3a24}),0,-.05,0);
  if(e.repair){const lamp=box(g,.2,.2,.2,lit(0xff9d1f,2),0,1.9,0);tick.push(t=>lamp.visible=Math.sin(t*6)>0);person(g,.85,0,1.1,0x2b62c4).scale.setScalar(.9)}
 });
 label('fleet',[-10,3,6],'المعدات',ar(m.equipment.length)+' معدة'+(m.equipment.some(e=>e.repair)?'، منها '+ar(m.equipment.filter(e=>e.repair).length)+' صيانة':''),m.equipment.some(e=>e.repair),fInfo);

 // workers: who is on site today
 const kInfo={d:'workers',title:'العمالة',rows:[['حاضرين النهارده',ar(m.present.length)],['إجمالي الصنايعية',ar(m.craftsmen)],['طلبات خامات مفتوحة',ar(m.requests)],...m.present.slice(0,4).map(n=>['حاضر',n])],at:[-13,-5]};
 const k=pickable(group(root,-13.3,0,-5),kInfo);box(k,3.4,1.5,2.2,std(0xf1f3f6,{map:tx.metal,roughness:.5}),0,0,-1.6);box(k,3.6,.14,2.4,red(),0,1.5,-1.6);box(k,.6,1,.04,std(0x2a2f3a),-.8,0,-.48);box(k,.9,.55,.04,glass(),.7,.55,-.48);
 m.present.slice(0,14).forEach((n,i)=>{const x=-1.4+(i%5)*.7,z=.2+Math.floor(i/5)*.9,g=person(k,x,0,z);tick.push(t=>{g.rotation.y=Math.sin(t*.8+i*1.7)*.8;g.position.y=Math.abs(Math.sin(t*2.2+i))*.03})});
 label('workers',[-13.3,3,-6],'العمالة',ar(m.present.length)+' حاضر من '+ar(m.craftsmen),false,kInfo);

 // treasury: coin stacks compare money in and money out
 const tInfo={d:'money',title:'الخزينة',rows:[['تحصيلات العملاء',egp(m.income)],['المصروفات',egp(m.spent)],['الفرق',egp(m.income-m.spent)]],at:[0,7]};
 const s=pickable(group(root,0,0,7),tInfo);box(s,7,.24,4.4,std(0xffffff,{map:tx.concrete}),0,0,0);
 box(s,2,1.9,1.5,std(0x596070,{metalness:.9,roughness:.25}),0,.24,-.8);box(s,1.6,1.5,.08,chrome(),0,.44,0);
 const dial=group(s,0,1.2,.1);const ring=new T.Mesh(new T.TorusGeometry(.34,.06,10,32),red());dial.add(ring);for(let a=0;a<3;a++){const b=box(dial,.62,.05,.05,chrome(),0,0,0);b.position.y=0;b.rotation.z=a*Math.PI/3}tick.push(t=>dial.rotation.z=t*.5);
 const max=Math.max(m.income,m.spent,1);
 [[m.income,-2.3,0xf0bb3d],[m.spent,2.3,0xc62f3d]].forEach(([v,x,c])=>{if(!v)return;const n=Math.max(1,Math.round(v/max*14));for(let stack=0;stack<3;stack++)for(let i=0;i<Math.max(1,n-stack*3);i++)cyl(s,.3,.1,std(c,{metalness:.95,roughness:.22}),x+(stack-1)*.45,.24+i*.115,stack%2*.55)});
 label('money',[0,3.6,6.5],'الخزينة','داخل '+egp(m.income),m.spent>m.income,tInfo);

 // live traffic and data pulses
 const a=truck(root,0xb3121f,'cargo'),b=truck(root,0xf2ae05,'mixer'),c=truck(root,0xe8ebf0,'cargo');
 const fade=v=>v.scale.setScalar(Math.max(.01,Math.min(1,(16-Math.abs(v.position.x))*.7)));
 tick.push(t=>{a.position.set((t*2.1+5)%32-16,.02,1.3);b.position.set(16-(t*1.7+19)%32,.02,.1);b.rotation.y=Math.PI;c.position.set((t*1.5+22)%32-16,.02,12.3);[a,b,c].forEach(fade)});
 const dots=Array.from({length:14},(_,i)=>box(root,.7,.08,.14,lit(i%3?0xff3348:0x62d8ff,2),0,0,0));
 tick.push(t=>dots.forEach((d,i)=>{const s=((t*.04+i/14)%1)*4,side=Math.floor(s),q=(s-side)*2-1,X=17.62,Z=14.12;
  d.position.set(...[[q*X,-.56,Z],[X,-.56,-q*Z],[-q*X,-.56,-Z],[-X,-.56,q*Z]][side]);d.rotation.y=side%2?Math.PI/2:0}));
 return {root,labels};
}

/* ---------- stage, camera and interaction ---------- */
let world=null;
function create(){
 const el=document.createElement('section');el.className='hsw';el.setAttribute('aria-label','مجسم الشركة الحي');
 el.innerHTML='<div class="hsw-view"><div class="hsw-labels"></div><div class="hsw-top"><span class="hsw-live">● مباشر من بياناتك</span><button type="button" data-a="demo">عرض تجريبي</button><button type="button" data-a="reset" aria-label="إعادة زاوية الكاميرا">↺ إعادة المشهد</button><button type="button" data-a="quality" aria-pressed="true">جودة: فائقة</button><button type="button" data-a="full">⛶ تكبير</button></div><div class="hsw-info" hidden></div><div class="hsw-hint" aria-hidden="true">اسحب للدوران · عجلة الماوس للتقريب · الأسهم للتحريك</div></div><div class="hsw-chips"></div>';
 const view=el.querySelector('.hsw-view'),layer=el.querySelector('.hsw-labels'),card=el.querySelector('.hsw-info'),chips=el.querySelector('.hsw-chips');
 let renderer;try{renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'})}catch(_){return null}
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,small?1.35:1.75));renderer.outputEncoding=T.sRGBEncoding;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.82;
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;view.prepend(renderer.domElement);
 const scene=new T.Scene();scene.background=new T.Color(0x12141b);scene.fog=new T.Fog(0x12141b,75,150);
 const pmrem=new T.PMREMGenerator(renderer);scene.environment=pmrem.fromScene(new T.RoomEnvironment(),.04).texture;pmrem.dispose();
 const floor=new T.Mesh(new T.PlaneGeometry(300,300),new T.MeshStandardMaterial({color:0x14161e,roughness:.35,metalness:.6,envMapIntensity:.25}));floor.rotation.x=-Math.PI/2;floor.position.y=-1.32;floor.receiveShadow=true;scene.add(floor);
 const grid=new T.GridHelper(160,40,0x262c3c,0x1d212e);grid.position.y=-1.3;scene.add(grid);
 const sun=new T.DirectionalLight(0xffedd2,1.55);sun.position.set(16,28,18);sun.castShadow=true;sun.shadow.mapSize.setScalar(small?1024:2048);Object.assign(sun.shadow.camera,{left:-24,right:24,top:24,bottom:-24,far:90});sun.shadow.bias=-.0004;sun.shadow.normalBias=.02;scene.add(sun);
 const qualityButton=el.querySelector('[data-a=quality]');
 function applyQuality(mode){
  quality=mode==='high'?'high':'balanced';
  const ratio=quality==='high'?(small?1.35:1.75):(small?1:1.25);
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,ratio));
  sun.shadow.mapSize.setScalar(quality==='high'?(small?1024:2048):(small?512:1024));
  if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null;}
  qualityButton.textContent=quality==='high'?'جودة: فائقة':'جودة: أداء سريع';
  qualityButton.setAttribute('aria-pressed',String(quality==='high'));
  const width=view.clientWidth,height=view.clientHeight;
  if(width&&height){renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();}
  draw(clock());
 }
 qualityButton.addEventListener('click',()=>applyQuality(quality==='high'?'balanced':'high'));
 scene.add(new T.HemisphereLight(0xaac4ff,0x301c20,.12));
 const rim=new T.PointLight(0xff2038,1.4,45);rim.position.set(-18,5,15);scene.add(rim);const cool=new T.PointLight(0x3b9dff,1.2,45);cool.position.set(18,7,-14);scene.add(cool);
 const camera=new T.PerspectiveCamera(small?40:30,1,1,400);
 const home=()=>small?{x:0,z:1,r:54,theta:1.3,phi:.78}:{x:0,z:1,r:50,theta:.45,phi:.88};
 const cam=home(),want=home();
 let parts=null,tick=[],signature='',focus=null,idle=0,quality='high';

 function info(data){
  card.hidden=!data;card.textContent='';if(!data)return;
  const add=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;card.appendChild(e);return e};
  const close=add('button','×','hsw-close');close.type='button';close.onclick=()=>fly(null);
  add('h4',data.title);data.rows.forEach(([a,b])=>{const r=add('p','');const s=document.createElement('span'),v=document.createElement('b');s.textContent=a;v.textContent=b;r.append(s,v)});
  if(!demo){const open=add('button','فتح '+DISTRICTS[data.d].name+' ←','hsw-open');open.type='button';open.onclick=()=>{view.classList.remove('full');document.body.classList.remove('hsw-lock');go(DISTRICTS[data.d].go)}}
 }
 function fly(id,data){
  focus=id;idle=performance.now();
  if(!id){Object.assign(want,home());info(null)}
  else{const d=DISTRICTS[id],at=data&&data.at||d.at;Object.assign(want,{x:at[0],z:at[1],r:(data&&data.at&&data.title!==d.name?13:d.r)*(small?1.25:1),phi:.95});info(data||parts.labels.find(l=>l.id===id)?.info)}
  chips.querySelectorAll('button').forEach(b=>b.classList.toggle('on',(b.dataset.d||null)===id));
 }
 [['','الكل'],...Object.entries(DISTRICTS).map(([k,v])=>[k,v.name])].forEach(([id,name])=>{const b=document.createElement('button');b.type='button';b.textContent=name;if(id)b.dataset.d=id;else b.className='on';b.onclick=()=>fly(id||null,id==='projects'?{d:'projects',title:'المشروعات',rows:[['العدد',ar(list('projects').length)],['جاري التنفيذ',ar(list('projects').filter(p=>p.status==='جاري').length)]]}:undefined);chips.appendChild(b)});

 function refresh(force){
  const next=(demo?'demo':'')+JSON.stringify(KEYS.map(list));
  if(!force&&next===signature)return;signature=next;
  if(parts){scene.remove(parts.root);parts.root.traverse(o=>{if(o.isMesh&&o.geometry!==BOX&&o.geometry!==CYL)o.geometry.dispose()})}
  const m=model();tick=[];parts=build(m,tick);scene.add(parts.root);
  layer.textContent='';parts.labels.forEach(l=>{const b=document.createElement('button');b.type='button';b.className='hsw-label'+(l.alert?' alert':'');const s=document.createElement('span'),v=document.createElement('b');s.textContent=l.title;v.textContent=l.value;b.append(s,v);b.onclick=()=>fly(l.id,l.info);l.el=b;layer.appendChild(b)});
  el.querySelector('.hsw-live').textContent=demo?'● بيانات تجريبية للعرض فقط':m.empty?'● لسه مفيش بيانات — جرّب العرض التجريبي':'● مباشر من بياناتك';
  el.classList.toggle('demo',demo);info(null);if(focus)fly(focus);draw(clock());
 }
 el.querySelector('[data-a=demo]').onclick=e=>{demo=!demo;e.target.textContent=demo?'رجوع لبياناتي':'عرض تجريبي';fly(null);refresh(true)};
 el.querySelector('[data-a=full]').onclick=e=>{const on=view.classList.toggle('full');document.body.classList.toggle('hsw-lock',on);e.target.textContent=on?'✕ تصغير':'⛶ تكبير'};
 el.querySelector('[data-a=reset]').onclick=()=>{fly(null);canvas.focus()};

 // rotate, zoom and tap
 const pointers=new Map();let moved=0,pinch=0;const canvas=renderer.domElement,ray=new T.Raycaster();canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','مجسم تفاعلي ثلاثي الأبعاد للشركة. استخدم الأسهم لتحريك الكاميرا ومفتاح الصفحة الرئيسية لإعادة المشهد.');
 canvas.addEventListener('keydown',e=>{const step=e.shiftKey ? 0.18 : 0.07;let handled=true;switch(e.key){case'ArrowLeft':want.theta-=step;break;case'ArrowRight':want.theta+=step;break;case'ArrowUp':want.phi=Math.max(.35,want.phi-step);break;case'ArrowDown':want.phi=Math.min(1.3,want.phi+step);break;case'+':case'=':want.r=Math.max(10,want.r*.9);break;case'-':want.r=Math.min(100,want.r*1.1);break;case'Home':fly(null);break;default:handled=false}if(handled){e.preventDefault();idle=performance.now();draw(clock())}});
 canvas.addEventListener('pointerdown',e=>{pointers.set(e.pointerId,[e.clientX,e.clientY]);moved=0;pinch=0;canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{const p=pointers.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];pointers.set(e.pointerId,[e.clientX,e.clientY]);moved+=Math.abs(dx)+Math.abs(dy);idle=performance.now();
  if(pointers.size===2){const [a,b]=[...pointers.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)want.r=Math.max(10,Math.min(100,want.r*pinch/d));pinch=d}
  else{want.theta-=dx*.006;want.phi=Math.max(.35,Math.min(1.3,want.phi-dy*.004))}if(reduced)draw(clock())});
 const up=e=>{if(!pointers.delete(e.pointerId))return;if(e.type==='pointerup'&&moved<8)pick(e)};
 canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);
 canvas.addEventListener('wheel',e=>{if(!view.classList.contains('full')&&!e.ctrlKey)return;e.preventDefault();want.r=Math.max(10,Math.min(100,want.r*(1+Math.sign(e.deltaY)*.1)));idle=performance.now()},{passive:false});
 function pick(e){
  const r=canvas.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1),camera);
  for(const hit of ray.intersectObject(parts.root,true)){for(let o=hit.object;o;o=o.parent)if(o.userData.pick)return fly(o.userData.pick.d,o.userData.pick)}
  fly(null);
 }

 const clock=()=>reduced?4:performance.now()/1000,v=new T.Vector3();
 function draw(t){
  if(!parts)return;const w=view.clientWidth,h=view.clientHeight;if(!w||!h)return;
  const size=renderer.getSize(new T.Vector2());if(size.x!==w||size.y!==h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
  const k=reduced?1:.09;for(const p of['theta','phi','x','z','r'])cam[p]+=(want[p]-cam[p])*k;
  const sway=focus||reduced||performance.now()-idle<6000?0:Math.sin(t*.1)*.18,theta=cam.theta+sway,dist=cam.r*Math.max(1,.95/camera.aspect);
  scene.fog.near=dist+18;scene.fog.far=dist+110;
  camera.position.set(cam.x+dist*Math.sin(cam.phi)*Math.sin(theta),dist*Math.cos(cam.phi),cam.z+dist*Math.sin(cam.phi)*Math.cos(theta));
  camera.lookAt(cam.x,.5,cam.z);
  tick.forEach(f=>f(t));renderer.render(scene,camera);
  const taken=[];
  for(const l of parts.labels){v.copy(l.pos).project(camera);const x=(v.x+1)/2*w,y=(1-v.y)/2*h,bw=l.el.offsetWidth,bh=l.el.offsetHeight;
   const hidden=v.z>1||x<0||x>w||y<0||y>h||(focus&&l.id!==focus)||taken.some(o=>Math.abs(o[0]-x)<(o[2]+bw)/2&&Math.abs(o[1]-y)<(o[3]+bh)/2);
   l.el.style.visibility=hidden?'hidden':'visible';if(!hidden){taken.push([x,y,bw,bh]);l.el.style.transform='translate('+(x-bw/2)+'px,'+(y-bh)+'px)'}}
 }
 let last=0,visible=true,rafId=0,refreshTimer=0;new IntersectionObserver(e=>{visible=e[0].isIntersecting}).observe(el);
 function loop(now){rafId=0;if(!el.isConnected)return;rafId=requestAnimationFrame(loop);if(!visible||document.hidden||now-last<32||reduced&&now-last<500)return;last=now;draw(clock())}
 function scheduleRefresh(){if(refreshTimer||!el.isConnected)return;refreshTimer=setTimeout(()=>{refreshTimer=0;if(!el.isConnected)return;if(!document.hidden&&!demo)refresh();scheduleRefresh()},2500)}
 function start(){if(!rafId&&el.isConnected)rafId=requestAnimationFrame(loop);scheduleRefresh()}
 return {el,refresh,draw:()=>draw(clock()),start};
}

function attach(){
 const content=document.getElementById('content');if(!content)return;
 const hero=content.querySelector('.hs-command');
 if(!hero){if(world&&!world.el.isConnected)document.body.classList.remove('hsw-lock');return}
 if(world===false||world&&world.el.isConnected)return;
 if(!world){world=create()||false;if(!world)return}
 content.insertBefore(world.el,hero);hero.classList.add('has-world');world.start();world.refresh();world.draw();
}
// Shared builders for the per-section scenes (hsscenes.js).
window.HSKit={T,small,reduced,std,lit,glass,chrome,rubber,red,paint,box,cyl,group,person,truck,building,wheel,textures};
let queued=false;
new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;attach()})}}).observe(document.body,{childList:true,subtree:true});
attach();
})();
