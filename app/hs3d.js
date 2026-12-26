'use strict';
/* HASSOUN living artwork: the isometric renders tilt in 3D under the pointer, with light
   running through the neon rims and cables. Decorative only. */
(function(){
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const RED='255,50,72',ICE='190,225,255';
const SCENES={
 login:{src:'assets/scene-login.webp',w:1179,h:1059,
  paths:[[RED,[[170,578],[167,632],[185,648],[505,832],[535,843],[620,843],[648,832],[985,640],[998,622],[998,585]],3],
   [RED,[[975,555],[1030,550],[1070,500],[1110,465],[1179,456]],1],
   [ICE,[[840,795],[905,828],[960,815],[1085,730],[1095,540],[1130,510],[1179,507]],1],
   [RED,[[865,778],[930,822],[1000,808],[1090,735],[1110,590],[1140,556],[1179,555]],1],
   [ICE,[[0,730],[80,775],[180,820],[230,818],[300,775]],1],
   [RED,[[5,765],[60,800],[190,855],[250,850],[328,795]],1]],
  blinks:[[RED,608,125],[RED,455,275],[ICE,677,328],[RED,795,285]]},
 site:{src:'assets/scene-site.webp',w:810,h:861,
  paths:[[RED,[[40,590],[45,625],[60,640],[390,800],[430,815],[455,815],[480,805],[780,625],[795,605]],3],
   [ICE,[[62,135],[132,152]],1],[ICE,[[195,497],[95,420]],1],[ICE,[[662,287],[738,240]],1]],
  blinks:[[RED,236,57],[RED,470,35],[ICE,222,716],[ICE,652,716],[ICE,752,506],[ICE,96,508]]}
};

function point(points,f){
 const lengths=points.slice(1).map((p,i)=>Math.hypot(p[0]-points[i][0],p[1]-points[i][1]));
 let d=f*lengths.reduce((a,b)=>a+b,0);
 for(let i=0;i<lengths.length;i++){
  if(d<=lengths[i]){const k=d/lengths[i];return[points[i][0]+(points[i+1][0]-points[i][0])*k,points[i][1]+(points[i+1][1]-points[i][1])*k]}
  d-=lengths[i];
 }
 return points[points.length-1];
}
function glow(c,colour,x,y,r,a){
 const g=c.createRadialGradient(x,y,0,x,y,r);
 g.addColorStop(0,'rgba(255,255,255,'+a+')');g.addColorStop(.25,'rgba('+colour+','+a*.8+')');g.addColorStop(1,'rgba('+colour+',0)');
 c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);
}

function mount(host,scene){
 const stage=document.createElement('div'),float=document.createElement('div'),img=new Image(),canvas=document.createElement('canvas');
 stage.className='hs3d-stage';float.className='hs3d-float';img.alt='';canvas.width=scene.w;canvas.height=scene.h;
 img.onerror=()=>{host.dispatchEvent(new CustomEvent('hs3d-failed',{bubbles:true}))};
 img.src=scene.src;float.append(img,canvas);stage.appendChild(float);host.appendChild(stage);
 host.setAttribute('aria-hidden','true');
 function fit(){const s=Math.min(host.clientWidth/scene.w,host.clientHeight/scene.h);stage.style.width=scene.w*s+'px';stage.style.height=scene.h*s+'px'}
 let visible=true,last=0;
 const ro=new ResizeObserver(fit),io=new IntersectionObserver(e=>{visible=e[0].isIntersecting});ro.observe(host);io.observe(host);fit();
 const tilt=(x,y)=>{if(!reduced.matches)stage.style.transform='perspective(1100px) rotateY('+x*9+'deg) rotateX('+-y*7+'deg)'};
 host.addEventListener('pointermove',e=>{const r=host.getBoundingClientRect();tilt((e.clientX-r.left)/r.width-.5,(e.clientY-r.top)/r.height-.5)});
 for(const n of['pointerleave','pointerup','pointercancel'])host.addEventListener(n,()=>tilt(0,0));
 const c=canvas.getContext('2d');
 function draw(t){
  c.clearRect(0,0,scene.w,scene.h);c.globalCompositeOperation='lighter';
  scene.paths.forEach(([colour,points,count],i)=>{
   for(let n=0;n<count;n++){const head=(t*(count>1?.11:.28)+n/count+i*.17)%1;
    for(let k=0;k<14;k++){const f=head-k*.006;if(f<0)break;const[x,y]=point(points,f);glow(c,colour,x,y,k?11:20,(1-k/14)*(k?.45:1))}}
  });
  scene.blinks.forEach(([colour,x,y],i)=>{const a=Math.max(0,Math.sin(t*2.4+i*1.7));if(a)glow(c,colour,x,y,30,a*.9)});
  for(let i=0;i<46;i++){const x=(i*173.3)%scene.w,y=scene.h-((i*97.7+t*(12+i%5*7))%scene.h);glow(c,i%3?RED:ICE,x+Math.sin(t+i)*9,y,5,.35+(i%4)*.1)}
 }
 function loop(now){
  if(!host.isConnected){ro.disconnect();io.disconnect();return}
  requestAnimationFrame(loop);
  if(!visible||document.hidden||reduced.matches||now-last<32)return;
  last=now;draw(now/1000);
 }
 requestAnimationFrame(loop);
}

function host(parent,before){const d=document.createElement('div');d.className='hs3d';parent.insertBefore(d,before||null);return d}
function attach(){
 const login=document.getElementById('loginBox');
 if(login&&!login.querySelector('.hs3d')&&!login.dataset.no3d){login.classList.add('has3d');mount(host(login,login.firstChild),SCENES.login)}
 const art=document.querySelector('#content .hs-isometric');
 if(art&&!art.dataset.has3d){art.dataset.has3d='1';art.classList.add('is-3d');mount(host(art),SCENES.site)}
}
// A missing picture brings the original artwork back instead of leaving a hole.
document.addEventListener('hs3d-failed',e=>{
 const login=e.target.closest('#loginBox'),art=e.target.closest('.hs-isometric');
 if(login){login.dataset.no3d='1';login.classList.remove('has3d')}
 if(art)art.classList.remove('is-3d');
 e.target.remove();
});
let queued=false;
new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;attach()})}}).observe(document.body,{childList:true,subtree:true});
attach();
})();
