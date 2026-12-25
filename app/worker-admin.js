'use strict';
/* Office side of the craftsman phone accounts: attendance, material requests and site photos. */
(function(){
ROLES.worker='صنايعي';
modules.push(
 {id:'workerPunches',name:'حضور الصنايعية',icon:'◷',table:'حضور الصنايعية',fields:[['date','التاريخ','date',true],['craftsman','الصنايعي','lookup','craftsmen','name',true],['in','وقت الحضور','time'],['out','وقت الانصراف','time']]},
 {id:'materialRequests',name:'طلبات الخامات',icon:'📦',table:'طلبات الخامات',fields:[['date','التاريخ','date',true],['craftsman','الصنايعي','lookup','craftsmen','name',true],['project','المشروع','lookup','projects','name'],['items','الخامات المطلوبة','textarea',true],['status','الحالة','select',['جديد','موافق عليه','مرفوض','تم التسليم']],['response','الرد','text']]},
 {id:'sitePhotos',name:'صور الشغل الواردة',icon:'📷',table:'صور الشغل',fields:[],special:true}
);
CENTRAL_COLLECTIONS.push('workerPunches','materialRequests');
WR.hr.push('workerPunches','materialRequests');RR.hr.push('workerPunches','materialRequests');
WR.storekeeper.push('materialRequests');RR.storekeeper.push('materialRequests');
NAV_GROUPS.find(g=>g[0]==='hr')[2].push('workerPunches','materialRequests','sitePhotos');
const baseCanView=canViewModule;canViewModule=function(id){return id==='sitePhotos'?!!SERVER_USER:baseCanView(id)};
async function photosPage(c){
 c.innerHTML='<div class="panel" style="padding:18px"><h3>صور الشغل الواردة</h3><div id="sitePhotoGrid">جارٍ التحميل…</div></div>';
 const grid=c.querySelector('#sitePhotoGrid');
 try{
  const data=await centralRequest('/api/v1/site-photos','GET');
  grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px';
  grid.innerHTML=data.photos.length?'':'لا توجد صور مرسلة إليك.';
  for(const p of data.photos){
   const card=document.createElement('figure');card.style.margin='0';
   const src='/api/v1/site-photos/'+encodeURIComponent(p.id)+'/image';
   card.innerHTML='<a href="'+src+'" target="_blank" rel="noopener"><img loading="lazy" alt="" style="width:100%;height:190px;object-fit:cover;border-radius:10px" src="'+src+'"></a><figcaption></figcaption>';
   card.querySelector('figcaption').textContent=[p.sender,p.project,p.caption,new Date(p.created_at).toLocaleString('ar-EG')].filter(Boolean).join(' · ');
   grid.appendChild(card);
  }
 }catch(e){grid.textContent=window.HassounWebMode?'تعذر تحميل الصور.':'عرض الصور متاح حاليًا من رابط البرنامج في المتصفح.'}
}
const baseRender=render;render=function(){baseRender();if(SES&&active==='sitePhotos')photosPage(document.getElementById('content'))};
})();
