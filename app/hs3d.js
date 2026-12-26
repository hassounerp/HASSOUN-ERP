'use strict';
/* HASSOUN live 3D site: tower crane, building, warehouse and fleet, rendered with three.js.
   Decorative only: if WebGL is unavailable the existing artwork stays in place. */
(function(){
if(!window.THREE)return;
const T=window.THREE, reduced=matchMedia('(prefers-reduced-motion: reduce)'), small=matchMedia('(max-width:800px)').matches;

function buildWorld(){
 const scene=new T.Scene(), tick=[];
 const mats={};
 const mat=(c,o)=>{const k=c+JSON.stringify(o||{});return mats[k]||(mats[k]=new T.MeshStandardMaterial(Object.assign({color:c,roughness:.6,metalness:.25},o||{})))};
 const glow=(c,i)=>mat(c,{emissive:c,emissiveIntensity:i||1.4});
 const geo=new T.BoxGeometry(1,1,1);
 function box(parent,w,h,d,m,x,y,z){const b=new T.Mesh(geo,m);b.scale.set(w,h,d);b.position.set(x,y+h/2,z);b.castShadow=b.receiveShadow=true;parent.add(b);return b}
 function cyl(parent,r,h,m,x,y,z,seg){const c=new T.Mesh(new T.CylinderGeometry(r,r,h,seg||16),m);c.position.set(x,y+h/2,z);c.castShadow=true;parent.add(c);return c}
 const group=(x,y,z,p)=>{const g=new T.Group();g.position.set(x||0,y||0,z||0);(p||scene).add(g);return g};
 function slab(size,depth,radius,m,y){
  const s=new T.Shape(),h=size/2,r=radius;
  s.moveTo(-h+r,-h);s.lineTo(h-r,-h);s.lineTo(h,-h+r);s.lineTo(h,h-r);s.lineTo(h-r,h);s.lineTo(-h+r,h);s.lineTo(-h,h-r);s.lineTo(-h,-h+r);s.closePath();
  const mesh=new T.Mesh(new T.ExtrudeGeometry(s,{depth,bevelEnabled:false}),m);mesh.rotation.x=-Math.PI/2;mesh.position.y=y;mesh.receiveShadow=true;scene.add(mesh);return mesh;
 }
 // platform with glowing red rim
 slab(23,.7,3,mat(0x23262e,{metalness:.6,roughness:.4}),-1.35);
 slab(23.2,.14,3.02,glow(0xe80f28,.75),-.66);
 slab(22,.52,2.8,mat(0x4a5160),-.52);
 // roads
 const road=mat(0x262a33,{roughness:.9}),line=glow(0xd9dde5,.35);
 box(scene,20,.04,2.6,road,0,0,6.6);box(scene,2.6,.04,13,road,8,0,-1);
 for(let x=-9;x<10;x+=1.6)box(scene,.7,.02,.09,line,x,.04,6.6);
 for(let z=-7;z<5;z+=1.6)box(scene,.09,.02,.7,line,8,.04,z);

 // building under construction
 const site=group(-1.2,0,-3.4),concrete=mat(0xb9bcc2,{roughness:.85,metalness:.05});
 for(let f=0;f<6;f++){
  const y=f*1.15;
  box(site,5.2,.17,4.2,concrete,0,y,0);
  for(const x of[-2.35,-.8,.8,2.35])for(const z of[-1.85,0,1.85])box(site,.17,1,.17,concrete,x,y+.17,z);
  if(f<3){box(site,5,.9,.05,mat(0x6fb6e8,{transparent:true,opacity:.32,metalness:.8,roughness:.1}),0,y+.2,2.02)}
  if(f<2)box(site,.08,.9,3.8,mat(0x8b5a44),-2.45,y+.2,0);
 }
 for(const x of[-2.35,-.8,.8,2.35])for(const z of[-1.85,1.85])box(site,.05,.8,.05,mat(0x9a5130),x,6.92,z);
 const scaffold=mat(0xd59b36,{metalness:.5});
 for(let z=-2;z<=2.1;z+=1)box(site,.05,6.9,.05,scaffold,2.95,0,z);
 for(let y=1.15;y<7;y+=1.15){box(site,.5,.05,4.1,mat(0x6b5637),2.8,y,0);box(site,.04,.04,4.1,scaffold,3,y+.55,0)}

 function worker(x,y,z,parent){const g=group(x,y,z,parent);box(g,.2,.3,.13,mat(0x26364f),0,0,0);box(g,.27,.34,.17,mat(0xf26a1b),0,.3,0);box(g,.15,.15,.15,mat(0xc99273),0,.66,0);cyl(g,.13,.08,mat(0xffc928),0,.81,0,10);return g}
 [[-1.6,6.92,.8],[.4,6.92,-.9],[1.7,6.92,1.1]].forEach((p,i)=>{const w=worker(p[0],p[1],p[2],site);tick.push(t=>{w.position.x=p[0]+Math.sin(t*.5+i*2)*.45;w.rotation.y=Math.sin(t*.5+i*2)})});

 // tower crane
 const yellow=mat(0xf2b705,{metalness:.45,roughness:.4}),crane=group(-6.2,0,-4.6);
 box(crane,1.7,.35,1.7,mat(0x555a63),0,0,0);
 for(const x of[-.32,.32])for(const z of[-.32,.32])box(crane,.11,10,.11,yellow,x,.35,z);
 for(let y=.4;y<10;y+=.7)for(const s of[-1,1]){const a=box(crane,.93,.06,.06,yellow,0,y+.28,s*.32);a.rotation.z=.75*s;const b=box(crane,.06,.06,.93,yellow,s*.32,y+.28,0);b.rotation.x=.75*s}
 const top=group(0,10.35,0,crane);
 box(top,.9,.8,.9,mat(0x2b2f37),0,0,0);box(top,.55,.45,.06,glow(0x8fd3ff,.7),0,.2,.48);
 box(top,9.2,.12,.12,yellow,4.6,.8,.25);box(top,9.2,.12,.12,yellow,4.6,.8,-.25);box(top,9.2,.12,.12,yellow,4.6,1.35,0);
 for(let x=.7;x<9;x+=.8){const d=box(top,.06,.72,.06,yellow,x,.82,0);d.rotation.z=x%1.6<.8?.55:-.55}
 box(top,3,.12,.6,yellow,-1.8,.8,0);box(top,1,.7,.8,mat(0x70757e),-2.9,.2,0);box(top,.12,2,.12,yellow,0,.8,0);
 const beacon=box(top,.18,.18,.18,glow(0xff2a2a,2),0,2.85,0);
 const trolley=group(5,.65,0,top);box(trolley,.5,.18,.6,mat(0x33373f),0,0,0);
 const cable=box(trolley,.035,1,.035,mat(0x111317),0,0,0),load=group(0,-4,0,trolley);
 box(load,1.9,.2,.35,mat(0xc7283a,{metalness:.7}),0,0,0);box(load,1.9,.2,.35,mat(0xc7283a,{metalness:.7}),0,.22,.05);
 tick.push(t=>{top.rotation.y=-.35+Math.sin(t*.22)*.75;trolley.position.x=5.4+Math.sin(t*.37)*2.4;const len=3+Math.sin(t*.55)*1.1;cable.scale.y=len;cable.position.y=-len/2;load.position.y=-len-.4;load.rotation.y=Math.sin(t*.8)*.25;beacon.visible=Math.sin(t*4)>0});

 // open warehouse with shelving
 const wh=group(3.7,0,1.3),steel=mat(0x8b919c,{metalness:.8,roughness:.35});
 box(wh,5.6,.1,4.6,mat(0x5a5f69),0,0,0);box(wh,5.6,2.6,.12,mat(0xcfd3da),0,.1,-2.3);box(wh,.12,2.6,4.6,mat(0xaab0ba),2.8,.1,0);
 for(const x of[-2.75,0,2.75]){box(wh,.13,2.7,.13,steel,x,0,2.25);box(wh,.13,.13,4.6,steel,x,2.7,0);
  for(const s of[-1,1]){const r=box(wh,.1,.1,2.45,mat(0xc7283a),x,3.05,s*1.12);r.rotation.x=s*.32}}
 box(wh,5.6,.14,.14,steel,0,2.6,2.25);box(wh,5.6,.14,.14,steel,0,3.4,0);
 const cartons=[0xc99553,0xb57f40,0xd9ab6b];let n=0;
 for(const z of[-1.7,-.2]){for(let y=.35;y<2.2;y+=.75){box(wh,4.4,.07,.75,mat(0xd97b22),-.2,y,z);for(let x=-2.1;x<1.9;x+=.72){if(++n%5)box(wh,.55,.45,.55,mat(cartons[n%3]),x,y+.07,z)}}
  for(let x=-2.4;x<=2.1;x+=1.5)box(wh,.08,2.3,.08,mat(0x2c5fae),x,.1,z+.36)}
 box(wh,2,.3,.06,glow(0xff1f35,1.1),-1.2,2.75,2.32);

 // materials yard
 for(let i=0;i<4;i++)for(let j=0;j<4-i;j++){const p=cyl(scene,.2,2.6,steel,0,0,0,14);p.rotation.z=Math.PI/2;p.position.set(-6.6,.22+i*.34,1.2+j*.41+i*.2)}
 for(let i=0;i<3;i++)box(scene,1.1,.45,.8,mat(0x9aa0a8),-4.5,i*.48,2.6-i*.02);
 for(const [x,z,r] of[[-7.3,3.4,.9],[-4.9,.2,.7]]){const sand=new T.Mesh(new T.ConeGeometry(r,r,20),mat(0xc9a368,{roughness:1}));sand.position.set(x,r/2,z);sand.castShadow=true;scene.add(sand)}
 const silo=group(5.6,0,-5.6);cyl(silo,1,3.6,mat(0xd6dae1,{metalness:.7}),0,1,0,24);const cone=cyl(silo,1,.1,steel,0,4.6,0,24);cone.scale.y=4;
 for(const x of[-.6,.6])for(const z of[-.6,.6])box(silo,.12,1,.12,steel,x,0,z);
 for(const [x,z] of[[-9.4,-8],[-3,-8.6],[2,-8.6],[9.7,4],[-9.7,4.6]]){box(scene,.12,2.2,.12,steel,x,0,z);box(scene,.45,.12,.25,glow(0xfff2c4,2),x,2.2,z)}

 function wheels(g,xs,w){const out=[];for(const x of xs)for(const z of[-w,w]){const c=cyl(g,.3,.22,mat(0x0c0d10,{roughness:.9}),0,0,0,18);c.rotation.x=Math.PI/2;c.position.set(x,.3,z);out.push(c)}return out}
 function truck(colour,kind){
  const g=group();box(g,2.8,.2,.95,mat(0x1c1f25),0,.35,0);box(g,.85,.95,1.05,mat(colour,{metalness:.55,roughness:.3}),1.05,.5,0);
  box(g,.06,.38,.85,glow(0x8fd3ff,.45),1.49,.95,0);box(g,.06,.12,.2,glow(0xfff2c4,2.4),1.5,.6,.34);box(g,.06,.12,.2,glow(0xfff2c4,2.4),1.5,.6,-.34);
  if(kind==='mixer'){const d=new T.Mesh(new T.CylinderGeometry(.38,.62,1.6,14),mat(0xe3e6eb,{metalness:.5}));d.rotation.z=Math.PI/2+.18;d.position.set(-.35,1.12,0);d.castShadow=true;g.add(d);
   const stripe=box(d,1.02,.12,1.02,mat(0xc7283a),0,-.06,0);tick.push(t=>{d.rotation.x=t*1.4;stripe.visible=true})}
  else{box(g,1.75,.72,1.05,mat(kind==='box'?0xe8eaee:0x565b64),-.4,.56,0);if(kind!=='box')for(let x=-1;x<.3;x+=.4)box(g,.34,.3,.8,mat(0xc99553),x,1.2,0)}
  wheels(g,[1,-.35,-1.05],.52);return g;
 }
 // traffic loops
 const a=truck(0xc7283a,'box'),b=truck(0xf2b705,'mixer'),c=truck(0xe8eaee,'cargo');
 tick.push(t=>{a.position.set(((t*1.7+4)%20)-10,0,7.2);b.position.set(10-((t*1.35+11)%20),0,6);b.rotation.y=Math.PI;
  c.position.set(8,0,5-((t*1.1)%12));c.rotation.y=Math.PI/2;
  for(const v of[a,b])v.scale.setScalar(Math.max(.01,Math.min(1,(10.2-Math.abs(v.position.x))*.8)));c.scale.setScalar(Math.max(.01,Math.min(1,Math.min(c.position.z+7.2,5.2-c.position.z))))});
 const lift=group(0,0,3.9);box(lift,1,.55,.75,mat(0xf2b705),0,.22,0);box(lift,.08,.8,.65,mat(0x222),-.35,.77,0);box(lift,.65,.07,.75,mat(0x222),-.05,1.55,0);box(lift,.08,1.6,.08,steel,.6,.15,.25);box(lift,.08,1.6,.08,steel,.6,.15,-.25);
 const forks=group(.62,.35,0,lift);box(forks,.75,.07,.6,steel,.3,0,0);box(forks,.6,.5,.55,mat(0xc99553),.35,.07,0);wheels(lift,[.35,-.35],.38);
 tick.push(t=>{lift.position.x=1+Math.sin(t*.45)*3.2;lift.rotation.y=Math.cos(t*.45)>0?0:Math.PI;forks.position.y=.3+Math.max(0,Math.sin(t*.9))*.5});

 // excavator digging in the yard
 const dig=group(-7.8,0,-.6);dig.rotation.y=-.25;const orange=mat(0xf29a05,{metalness:.45,roughness:.4}),dark=mat(0x15161a,{roughness:.9});
 for(const z of[-.45,.45])box(dig,1.7,.36,.3,dark,0,0,z);
 const cab=group(0,.38,0,dig);box(cab,1.2,.45,1,orange,-.1,0,0);box(cab,.55,.6,.45,orange,.05,.45,.25);box(cab,.04,.4,.34,glow(0x8fd3ff,.5),.34,.55,.25);box(cab,.35,.5,.9,mat(0x33363d),-.75,0,0);
 const boom=group(.35,.35,-.22,cab);box(boom,1.7,.2,.2,orange,.85,-.1,0);
 const stick=group(1.7,0,0,boom);box(stick,1.3,.15,.16,orange,.65,-.08,0);
 const bucket=group(1.3,0,0,stick);box(bucket,.45,.32,.5,mat(0x5d626b,{metalness:.8}),.1,-.3,0);
 tick.push(t=>{const k=Math.sin(t*.9);boom.rotation.z=.55+k*.22;stick.rotation.z=-1.25-k*.3;bucket.rotation.z=-.4-Math.max(0,-k)*.8;cab.rotation.y=Math.sin(t*.3)*.5});

 // floating holographic panels (charts, documents, security)
 function holo(x,y,z,draw){
  const cv=document.createElement('canvas');cv.width=256;cv.height=180;const c=cv.getContext('2d');
  c.fillStyle='rgba(18,24,38,.78)';c.fillRect(0,0,256,180);c.strokeStyle='#ff3348';c.lineWidth=6;c.strokeRect(3,3,250,174);c.lineCap=c.lineJoin='round';draw(c);
  const tex=new T.CanvasTexture(cv);tex.encoding=T.sRGBEncoding;
  const m=new T.Sprite(new T.SpriteMaterial({map:tex,transparent:true}));m.scale.set(2.7,1.9,1);m.position.set(x,y,z);scene.add(m);
  const beam=new T.Mesh(new T.CylinderGeometry(.02,.02,y-.9,6),new T.MeshBasicMaterial({color:0xff3348,transparent:true,opacity:.45}));beam.position.set(x,(y-.9)/2,z);scene.add(beam);
  tick.push(t=>{m.position.y=y+Math.sin(t*1.1+x)*.22});
 }
 holo(8.6,6.2,-6.4,c=>{[50,82,66,118,140].forEach((h,i)=>{c.fillStyle=i===4?'#ff3348':'#6fd6ff';c.fillRect(30+i*42,160-h,26,h)})});
 holo(9.4,4.4,3.4,c=>{c.strokeStyle='#e8ecf4';c.lineWidth=8;c.strokeRect(70,28,110,130);for(let i=0;i<4;i++){c.beginPath();c.moveTo(90,58+i*26);c.lineTo(i===3?130:160,58+i*26);c.stroke()}});
 holo(-9.6,6,4.2,c=>{c.strokeStyle='#5ee6a0';c.lineWidth=12;c.beginPath();c.moveTo(128,28);c.lineTo(190,52);c.quadraticCurveTo(186,128,128,158);c.quadraticCurveTo(70,128,66,52);c.closePath();c.stroke();c.beginPath();c.moveTo(98,90);c.lineTo(120,114);c.lineTo(162,68);c.stroke()});

 // rising sparks
 const count=small?60:140,pos=new Float32Array(count*3);for(let i=0;i<count;i++){pos[i*3]=((i*7.31)%24)-12;pos[i*3+1]=(i*2.17)%12;pos[i*3+2]=((i*4.93)%24)-12}
 const sparks=new T.BufferGeometry();sparks.setAttribute('position',new T.BufferAttribute(pos,3));
 scene.add(new T.Points(sparks,new T.PointsMaterial({color:0xff6b78,size:.09,transparent:true,opacity:.75})));
 let before=0;tick.push(t=>{const step=Math.min(.1,Math.max(0,t-before))*.55;before=t;for(let i=0;i<count;i++){pos[i*3+1]+=step;if(pos[i*3+1]>12)pos[i*3+1]=0}sparks.attributes.position.needsUpdate=true});

 // live data pulses running around the rim
 const dots=[];for(let i=0;i<10;i++){const d=box(scene,.5,.07,.12,glow(i%3?0xff3348:0x6fe3ff,2.6),0,0,0);dots.push(d)}
 const half=11.75;
 tick.push(t=>dots.forEach((d,i)=>{const s=((t*.045+i/dots.length)%1)*4,k=Math.floor(s),f=(s-k)*2-1,e=half-Math.max(0,Math.abs(f)-.74)*11;
  const p=[[f*half,e],[e,-f*half],[-f*half,-e],[-e,f*half]][k];d.position.set(p[0],-.56,p[1]);d.rotation.y=k%2?Math.PI/2:0}));

 scene.add(new T.HemisphereLight(0xbfd2ff,0x2a1418,.85));
 const sun=new T.DirectionalLight(0xffffff,1.5);sun.position.set(9,18,11);sun.castShadow=!small;
 sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-16,right:16,top:16,bottom:-16});sun.shadow.bias=-.0006;scene.add(sun);
 const red=new T.PointLight(0xff1f35,30,30);red.position.set(-9,3,8);scene.add(red);
 const blue=new T.PointLight(0x3aa0ff,22,28);blue.position.set(10,5,-7);scene.add(blue);
 return {scene,update:t=>tick.forEach(f=>f(t))};
}

function mount(host){
 let renderer;
 try{renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'})}catch(_){return false}
 const world=buildWorld(),camera=new T.PerspectiveCamera(30,1,1,200),canvas=renderer.domElement;
 renderer.outputEncoding=T.sRGBEncoding;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,small?1.5:2));
 renderer.shadowMap.enabled=!small;renderer.shadowMap.type=T.PCFSoftShadowMap;
 canvas.setAttribute('aria-hidden','true');host.appendChild(canvas);
 let drag=0,from=null,visible=true,dead=false;
 canvas.addEventListener('pointerdown',e=>{from=e.clientX-drag*160;canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{if(from!==null){drag=(e.clientX-from)/160;draw(clock())}});
 canvas.addEventListener('pointerup',()=>{from=null});canvas.addEventListener('pointercancel',()=>{from=null});
 const started=performance.now(),clock=()=>reduced.matches?3:(performance.now()-started)/1000;
 function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();draw(clock())}
 function draw(t){
  world.update(t);
  // Fit the whole platform whatever the panel's shape.
  const dist=Math.max(54,62/camera.aspect),angle=.75+drag+(reduced.matches?0:Math.sin(t*.12)*.22);
  camera.position.set(Math.sin(angle)*dist*.82,dist*.55,Math.cos(angle)*dist*.82);camera.lookAt(0,2.2,0);
  renderer.render(world.scene,camera);
 }
 let last=0;
 function loop(now){
  if(dead)return;
  if(!host.isConnected){dead=true;ro.disconnect();io.disconnect();world.scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose()});renderer.dispose();renderer.forceContextLoss();return}
  requestAnimationFrame(loop);
  // 30fps keeps phones cool; nothing is drawn while hidden or scrolled away.
  if(!visible||document.hidden||reduced.matches||now-last<32)return;
  last=now;draw(clock());
 }
 const ro=new ResizeObserver(resize);ro.observe(host);
 const io=new IntersectionObserver(e=>{visible=e[0].isIntersecting});io.observe(host);
 resize();requestAnimationFrame(loop);
 return true;
}

function host(parent,before){const d=document.createElement('div');d.className='hs3d';parent.insertBefore(d,before||null);return d}
function attach(){
 const login=document.getElementById('loginBox');
 if(login&&!login.querySelector('.hs3d')&&!login.dataset.no3d){const h=host(login,login.firstChild);if(mount(h))login.classList.add('has3d');else{h.remove();login.dataset.no3d='1'}}
 const art=document.querySelector('#content .hs-isometric');
 if(art&&!art.dataset.has3d){art.dataset.has3d='1';const h=host(art);if(mount(h))art.classList.add('is-3d');else h.remove()}
}
let queued=false;
new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;attach()})}}).observe(document.body,{childList:true,subtree:true});
attach();
})();
