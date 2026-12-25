'use strict';
(function(){
const $=s=>document.querySelector(s), view=$('#view');
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>Number(v||0).toLocaleString('ar-EG',{maximumFractionDigits:2})+' ج.م';
const ERRORS={network_error:'لا يوجد اتصال بالإنترنت. حاول مرة أخرى.',invalid_credentials:'اسم المستخدم أو كلمة المرور غير صحيحة.',
 already_checked_in:'تم تسجيل حضورك اليوم بالفعل.',no_open_check_in:'لا يوجد حضور مفتوح لتسجيل الانصراف.',worker_not_linked:'حسابك غير مربوط باسم صنايعي. راجع المدير.',
 items_required:'اكتب الخامات المطلوبة.',image_too_large:'الصورة كبيرة جدًا.',invalid_image:'ملف الصورة غير صالح.',daily_limit:'وصلت للحد اليومي.',origin_not_allowed:'رابط البرنامج غير مضبوط على الخادم.'};
let data=null, tab='home', photo='';
let toastTimer;
function toast(m){const t=$('#toast');t.textContent=m;t.className='show';clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.className='',3500)}
async function api(path,method,body){
 const r=await window.hsFS.apiRequest({path:'/api/v1/'+path,method:method||'GET',body});
 if(r&&r.ok)return r.data;
 if(r&&r.status===401){showLogin();}
 const e=new Error(ERRORS[r&&r.error]||(r&&r.status===429?'محاولات كثيرة؛ انتظر قليلًا.':'تعذر تنفيذ العملية.'));e.code=r&&r.error;e.status=r&&r.status;throw e;
}
function chrome(on){$('#tabs').hidden=!on;$('#refresh').hidden=!on}
function showLogin(){
 localStorage.removeItem('hs_server_username');
 data=null;chrome(false);$('#logout').hidden=true;$('#who').textContent='HASSOUN ERP';$('#sub').textContent='دخول الصنايعية';
 view.innerHTML='<form class="card" id="login"><h2>تسجيل الدخول</h2><label for="u">اسم المستخدم</label><input id="u" autocomplete="username" autocapitalize="none" required><label for="p">كلمة المرور</label><input id="p" type="password" autocomplete="current-password" required><button class="primary">دخول</button></form>';
 $('#login').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;
  const r=await window.hsFS.apiLogin({username:$('#u').value.trim(),password:$('#p').value});
  if(r.ok){if(r.user&&r.user.role!=='worker'){location.replace('index.html');return}await load()}
  else{b.disabled=false;toast(ERRORS[r.error]||(r.status===429?'محاولات كثيرة؛ انتظر ١٥ دقيقة.':'تعذر الدخول.'))}};
}
async function load(){
 try{const me=await api('auth/me');localStorage.setItem('hs_server_username',me.user.username);data=await api('worker/home');chrome(true);$('#logout').hidden=false;$('#who').textContent=data.craftsman.name;$('#sub').textContent=[data.craftsman.trade,data.company].filter(Boolean).join(' · ');render()}
 catch(e){if(e.status===401)return;chrome(false);$('#logout').hidden=e.status===undefined;view.innerHTML='<div class="card center"><p>'+esc(e.message)+'</p><button class="primary" id="retry">إعادة المحاولة</button></div>';$('#retry').onclick=start}
}
const list=(rows,fn,empty)=>rows.length?rows.map(fn).join(''):'<p class="muted">'+empty+'</p>';
const row=(title,small,side)=>'<div class="row"><div><b>'+esc(title)+'</b><small>'+esc(small)+'</small></div>'+(side?'<span class="tag">'+esc(side)+'</span>':'')+'</div>';
const projectSelect=()=>'<label for="project">المشروع</label><select id="project"><option value="">بدون تحديد</option>'+data.projects.map(p=>'<option>'+esc(p)+'</option>').join('')+'</select>';
const screens={
 home(){
  const open=data.punches.find(p=>p.in&&!p.out), today=data.punches.find(p=>p.date===data.today);
  const button=open?'<button class="big out" data-punch="out">تسجيل انصراف</button><p class="muted center">حضرت الساعة '+esc(open.in)+'</p>'
   :today?'<div class="card center"><h2>انتهى يومك ✅</h2><p>من '+esc(today.in)+' إلى '+esc(today.out)+'</p></div>'
   :'<button class="big" data-punch="in">تسجيل حضور</button><p class="muted center">'+esc(data.today)+'</p>';
  return button+'<div class="card"><h2>آخر الأيام</h2>'+list(data.punches,p=>row(p.date,'حضور '+(p.in||'—')+' · انصراف '+(p.out||'—')),'لا يوجد تسجيل بعد.')+'</div>';
 },
 pay(){
  const p=data.pay, owes=p.balance<0;
  return '<div class="stats"><div class="card"><small>إجمالي أجرك</small><b>'+money(p.earned)+'</b></div><div class="card"><small>قبضت</small><b>'+money(p.paid)+'</b></div></div>'
   +'<div class="card center"><small>'+(owes?'عليك سلف':'باقي لك')+'</small><h2 style="font-size:30px;color:var('+(owes?'--red':'--green')+')">'+money(Math.abs(p.balance))+'</h2></div>'
   +'<div class="card"><h2>التفاصيل</h2>'+list(p.rows,r=>row(r.date+(r.project?' · '+r.project:''),r.days+' يوم · مستحق '+money(r.due),r.paid?'قبضت '+money(r.paid):''),'لم يسجل المكتب أي أجر بعد.')+'</div>';
 },
 tasks(){return '<div class="card"><h2>مهامي</h2>'+list(data.tasks,t=>row(t.task,[t.project,t.due&&'ينتهي '+t.due,t.notes].filter(Boolean).join(' · '),t.status),'لا توجد مهام باسمك.')+'</div>'},
 requests(){return '<form class="card" id="request"><h2>طلب خامات</h2>'+projectSelect()+'<label for="items">الخامات والكميات</label><textarea id="items" maxlength="1000" required placeholder="مثال: ٥ شكاير أسمنت"></textarea><button class="primary">إرسال الطلب</button></form>'
  +'<div class="card"><h2>طلباتي</h2>'+list(data.requests,r=>row(r.items,[r.date,r.project,r.response&&'الرد: '+r.response].filter(Boolean).join(' · '),r.status),'لا توجد طلبات.')+'</div>'},
 photos(){photo='';return '<form class="card" id="photoForm"><h2>صوّر الشغل وابعته</h2><label for="file">الصورة</label><input id="file" type="file" accept="image/*" required><img id="preview" class="preview" alt="" hidden>'
  +'<label for="to">إلى</label><select id="to"><option value="">المدير</option>'+data.recipients.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.name+(r.title?' — '+r.title:''))+'</option>').join('')+'</select>'
  +projectSelect()+'<label for="caption">ملاحظة</label><input id="caption" maxlength="500"><button class="primary">إرسال الصورة</button></form>'}
};
function render(){view.innerHTML=screens[tab]();document.querySelectorAll('#tabs button').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab))}
// Shrink on the phone so uploads are quick on mobile data and the free database lasts.
function shrink(file){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();
 img.onload=()=>{URL.revokeObjectURL(url);let max=1600,q=.75,out='';do{const k=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);out=c.toDataURL('image/jpeg',q);max*=.8;q-=.07}while(out.length>800000&&max>500);resolve(out)};
 img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error(ERRORS.invalid_image))};img.src=url})}
const locate=()=>new Promise(done=>{if(!navigator.geolocation)return done(null);navigator.geolocation.getCurrentPosition(p=>done({lat:p.coords.latitude,lng:p.coords.longitude}),()=>done(null),{timeout:6000,maximumAge:60000})});
async function send(button,path,body,message){
 button.disabled=true;
 try{await api(path,'POST',body);toast(message);await load()}
 catch(e){toast(e.message);button.disabled=false}
}
view.addEventListener('click',async e=>{const b=e.target.closest('[data-punch]');if(!b)return;b.disabled=true;await send(b,'worker/punch',{type:b.dataset.punch,location:await locate()},b.dataset.punch==='in'?'تم تسجيل الحضور ✅':'تم تسجيل الانصراف ✅')});
view.addEventListener('change',async e=>{if(e.target.id!=='file'||!e.target.files[0])return;try{photo=await shrink(e.target.files[0]);const p=$('#preview');p.src=photo;p.hidden=false}catch(err){photo='';toast(err.message)}});
view.addEventListener('submit',e=>{
 if(e.target.id==='request'){e.preventDefault();send(e.target.querySelector('button'),'worker/material-requests',{project:$('#project').value,items:$('#items').value},'تم إرسال الطلب ✅')}
 if(e.target.id==='photoForm'){e.preventDefault();if(!photo)return toast('اختر صورة أولًا.');send(e.target.querySelector('button'),'worker/photos',{image:photo,recipientId:$('#to').value||null,project:$('#project').value,caption:$('#caption').value},'تم إرسال الصورة ✅')}
});
$('#tabs').onclick=e=>{const b=e.target.closest('button');if(b){tab=b.dataset.tab;render();scrollTo(0,0)}};
$('#refresh').onclick=load;
$('#logout').onclick=async()=>{await window.hsFS.apiLogout();showLogin()};
async function start(){
 if(!window.hsFS){view.textContent='افتح البرنامج من رابط الشركة على الموبايل.';return}
 const r=await window.hsFS.apiRequest({path:'/api/v1/auth/me',method:'GET'});
 if(r.ok&&r.data.user.role==='worker')return load();
 if(r.ok)return location.replace('index.html');
 showLogin();
}
start();
})();
