'use strict';
/* المحل: بيع (نقدي/آجل/تحويل)، استلام بضاعة، وتحصيل آجل العملاء. */
(function(){
const PAY=['نقدي','آجل','تحويل'];
const num=v=>Number(v)||0,h=s=>esc(s==null?'':String(s));
const egp=v=>num(v).toLocaleString('ar-EG',{maximumFractionDigits:2})+' ج.م';
const today=()=>ymd(new Date());
const newId=()=>crypto.randomUUID();
const live=r=>r.status!=='ملغاة';
const space=s=>String(s||'').replace(/\s+/g,' ').trim();
const boss=()=>{const u=me();return !!u&&['admin','accountant'].includes(u.role)};

modules.push({id:'shop',name:'المحل — بيع واستلام',icon:'🏪',special:true});
CENTRAL_COLLECTIONS.push('shopSales','shopReceipts');
for(const role of['accountant','storekeeper']){WR[role].push('shopSales','shopReceipts');RR[role].push('shopSales','shopReceipts')}
NAV_GROUPS.find(g=>g[0]==='stock')[2].unshift('shop');
const _can=canViewModule;canViewModule=id=>id==='shop'?can('shopSales','r')&&can('items','r'):_can(id);

/* ---------- stock and customer balances ---------- */
function stockList(){
 const balance={};
 const key=(item,w)=>space(item)+'\u0000'+(space(w)||'غير محدد');
 rows('items').forEach(i=>balance[key(i.name,i.warehouse)]={item:space(i.name),warehouse:space(i.warehouse)||'غير محدد',unit:i.unit||'',price:num(i.price),q:num(i.openingQty)});
 rows('purchases').forEach(r=>{const o=balance[key(r.item,r.warehouse)];if(o)o.q+=num(r.qty)});
 rows('issues').forEach(r=>{const o=balance[key(r.item,r.warehouse)];if(o)o.q+=['مرتجع','تسوية إضافة'].includes(r.type)?num(r.qty):-num(r.qty)});
 return Object.values(balance);
}
const stockLabel=o=>o.item+(o.warehouse!=='غير محدد'?' — '+o.warehouse:'');
function customers(){
 const all={};const get=n=>all[n]=all[n]||{name:n,sold:0,paid:0};
 rows('shopSales').filter(live).forEach(s=>{if(s.client){const c=get(s.client);c.sold+=num(s.total);c.paid+=num(s.paid)}});
 rows('shopReceipts').filter(live).forEach(r=>get(r.client).paid+=num(r.amount));
 return Object.values(all).map(c=>Object.assign(c,{balance:Math.round((c.sold-c.paid)*100)/100})).sort((a,b)=>b.balance-a.balance);
}

/* ---------- money: shop cash shows in treasury, customer debt in balances ---------- */
function cashEvents(){
 return [...rows('shopSales').filter(live).filter(s=>num(s.paid)).map(s=>({account:s.account||ACC_UN,d:s.date,t:'مبيعات المحل — فاتورة '+s.number,v:num(s.paid)})),
  ...rows('shopReceipts').filter(live).map(r=>({account:r.account||ACC_UN,d:r.date,t:'تحصيل آجل — '+r.client,v:num(r.amount)}))];
}
const _accBalances=accBalances;accBalances=function(){
 const list=_accBalances(),by=Object.fromEntries(list.map(a=>[a.n,a]));
 cashEvents().forEach(e=>{let a=by[e.account];if(!a){a=by[e.account]={n:e.account,open:0,inn:0,out:0,tin:0,tout:0,type:'',bal:0};list.push(a)}a.inn+=e.v;a.bal+=e.v});
 return list;
};
const _accEvents=accEvents;accEvents=function(name){return [..._accEvents(name),...cashEvents().filter(e=>e.account===name).map(e=>({d:e.d,t:e.t,dr:e.v,cr:0}))]};
BAL.push(['shop','عملاء المحل — آجل عليهم','المبيعات','المسدد']);
STT.shop='كشف حساب عميل المحل';
const _names=names;names=function(t){return t==='shop'?customers().map(c=>c.name):_names(t)};
const _ledger=ledger;ledger=function(t,n,from,to){
 if(t!=='shop')return _ledger(t,n,from,to);
 const ev=[...rows('shopSales').filter(live).filter(s=>s.client===n).map(s=>({d:s.date,t:'فاتورة '+s.number+' — '+s.payment,dr:num(s.total),cr:num(s.paid)})),
  ...rows('shopReceipts').filter(live).filter(r=>r.client===n).map(r=>({d:r.date,t:'إيصال تحصيل '+r.number,dr:0,cr:num(r.amount)}))];
 return ev.filter(x=>(!from||x.d>=from)&&(!to||x.d<=to)).sort((a,b)=>a.d.localeCompare(b.d));
};

/* ---------- screen ---------- */
const state={tab:'sale',cart:[],saleId:newId(),receiptId:newId(),receiveId:newId(),busy:false};
const ERRORS={insufficient_stock:'الكمية أكبر من المتاح في المخزن',unknown_item:'الصنف غير مسجل',credit_sale_requires_client:'البيع الآجل لازم يكون باسم عميل',
 credit_paid_must_be_less_than_total:'المدفوع في الآجل لازم يكون أقل من الإجمالي',amount_exceeds_balance:'المبلغ أكبر من اللي على العميل',forbidden:'ليس لديك صلاحية',
 cancel_reason_required:'اكتب سبب الإلغاء',invalid_line:'راجع الكمية والسعر',invalid_total:'إجمالي الفاتورة لازم يكون أكبر من صفر',supplier_name_already_exists:'المورد مسجل بالفعل'};
const $=id=>document.getElementById(id);
const val=id=>($(id)?.value||'').trim();

async function send(path,body,ok){
 if(state.busy)return false;
 if(!navigator.onLine){toast('لا يوجد اتصال — العملية لم تُحفظ');return false}
 state.busy=true;document.querySelectorAll('.shop [data-save]').forEach(b=>b.disabled=true);
 try{await centralRequest(path,'POST',body);toast(ok);await refreshCentralData();return true}
 catch(e){const code=e&&(e.code||e.message);toast(ERRORS[code]||'لم يتم الحفظ، راجع الاتصال وحاول تاني');return false}
 finally{state.busy=false;document.querySelectorAll('.shop [data-save]').forEach(b=>b.disabled=false);update()}
}
const accounts=id=>can('accounts','r')&&rows('accounts').length?`<div class="field"><label>الخزينة / البنك</label><select id="${id}"><option value="">غير محدد</option>${rows('accounts').map(a=>`<option>${h(a.name)}</option>`).join('')}</select></div>`:'';

function panes(){return {
sale:`<div class="shop-form">
 <div class="field wide"><label>الصنف</label><input id="s_item" list="s_items" placeholder="اكتب اسم الصنف" autocomplete="off"><datalist id="s_items"></datalist><small id="s_stock" class="muted"></small></div>
 <div class="field"><label>الكمية</label><input id="s_qty" type="number" min="0" step="any" inputmode="decimal"></div>
 <div class="field"><label>سعر الوحدة</label><input id="s_price" type="number" min="0" step="any" inputmode="decimal"></div>
 <button type="button" class="btn secondary" data-a="add">＋ أضف للفاتورة</button></div>
 <div id="s_cart"></div>
 <div class="shop-form">
 <div class="field"><label>طريقة الدفع</label><select id="s_payment">${PAY.map(p=>`<option>${p}</option>`).join('')}</select></div>
 <div class="field"><label>اسم العميل</label><input id="s_client" list="s_clients" autocomplete="off" placeholder="إجباري في الآجل"><datalist id="s_clients"></datalist></div>
 <div class="field" id="s_paidBox" hidden><label>المدفوع الآن</label><input id="s_paid" type="number" min="0" step="any" inputmode="decimal" value="0"></div>
 ${accounts('s_account')}
 <div class="field wide"><label>ملاحظات</label><input id="s_notes"></div></div>
 <button type="button" class="btn shop-save" data-a="sell" data-save>✔ تسجيل البيع</button>`,
receive:`<div class="shop-form">
 <div class="field wide"><label>الصنف</label><input id="r_item" list="r_items" autocomplete="off"><datalist id="r_items"></datalist><small class="muted">صنف جديد؟ سجله الأول من «الأصناف والمخازن».</small></div>
 <div class="field"><label>الكمية</label><input id="r_qty" type="number" min="0" step="any" inputmode="decimal"></div>
 <div class="field"><label>سعر الشراء للوحدة</label><input id="r_price" type="number" min="0" step="any" inputmode="decimal"></div>
 <div class="field"><label>المورد</label><input id="r_supplier" list="r_suppliers" autocomplete="off"><datalist id="r_suppliers"></datalist></div>
 <div class="field"><label>الدفع</label><select id="r_payment">${PAY.map(p=>`<option>${p}</option>`).join('')}</select></div>
 ${accounts('r_account')}</div>
 <button type="button" class="btn shop-save" data-a="receive" data-save>✔ تسجيل الاستلام</button>`,
debts:`<div class="shop-form">
 <div class="field"><label>العميل</label><input id="c_client" list="c_clients" autocomplete="off"><datalist id="c_clients"></datalist><small id="c_owed" class="muted"></small></div>
 <div class="field"><label>المبلغ المحصل</label><input id="c_amount" type="number" min="0" step="any" inputmode="decimal"></div>
 <div class="field"><label>الطريقة</label><select id="c_method"><option>نقدي</option><option>تحويل</option></select></div>
 ${accounts('c_account')}</div>
 <button type="button" class="btn shop-save" data-a="collect" data-save>✔ تسجيل التحصيل</button><div id="c_list"></div>`,
history:`<div class="shop-form"><div class="field"><label>التاريخ</label><input id="h_date" type="date" value="${today()}"></div><div class="field wide"><label>بحث في الفواتير والتحصيلات</label><input id="h_search" type="search" placeholder="رقم المستند أو اسم العميل أو طريقة الدفع" autocomplete="off"></div></div><div id="h_list"></div>`
}}

// Refreshes only the data parts, so a background sync never wipes what is being typed.
function update(){
 const root=document.querySelector('#content .shop');if(!root)return;
 const stock=stockList(),options=(id,values)=>{const el=$(id);if(el)el.innerHTML=values.map(v=>`<option value="${h(v)}"></option>`).join('')};
 options('s_items',stock.map(stockLabel));options('r_items',stock.map(stockLabel));
 options('s_clients',customers().map(c=>c.name));options('c_clients',customers().filter(c=>c.balance>0).map(c=>c.name));
 options('r_suppliers',can('suppliers','r')?rows('suppliers').map(s=>s.name):[]);
 const sales=rows('shopSales').filter(s=>live(s)&&s.date===today()),cash=cashEvents().filter(e=>e.d===today()).reduce((a,e)=>a+e.v,0);
 $('sh_stats').innerHTML=[['مبيعات النهارده',egp(sales.reduce((a,s)=>a+num(s.total),0))],['عدد الفواتير',sales.length.toLocaleString('ar-EG')],['فلوس دخلت النهارده',egp(cash)],['آجل عند العملاء',egp(customers().reduce((a,c)=>a+Math.max(0,c.balance),0))]].map(([k,v])=>`<div class="stat"><div class="stathead"><span>${k}</span></div><div class="num">${v}</div></div>`).join('');
 const cart=$('s_cart');
 if(cart){const total=state.cart.reduce((a,l)=>a+l.qty*l.price,0);
  cart.innerHTML=state.cart.length?`<div class="tablewrap"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th></th></tr></thead><tbody>${state.cart.map((l,i)=>`<tr><td>${h(stockLabel(l))}</td><td>${l.qty}</td><td>${egp(l.price)}</td><td>${egp(l.qty*l.price)}</td><td><button type="button" class="btn danger small" data-a="remove" data-i="${i}">حذف</button></td></tr>`).join('')}</tbody></table></div><div class="shop-total">الإجمالي: <b>${egp(total)}</b></div>`:'<div class="empty"><b>الفاتورة فاضية</b>اختار صنف واكتب الكمية والسعر</div>';
  $('s_paidBox').hidden=$('s_payment').value!=='آجل';showStock()}
 const owed=$('c_list');
 if(owed){const list=customers().filter(c=>c.balance>0);
  owed.innerHTML=list.length?`<div class="tablewrap"><table><thead><tr><th>العميل</th><th>المبيعات</th><th>المسدد</th><th>الباقي</th><th></th></tr></thead><tbody>${list.map(c=>`<tr><td>${h(c.name)}</td><td>${egp(c.sold)}</td><td>${egp(c.paid)}</td><td><b>${egp(c.balance)}</b></td><td><button type="button" class="btn secondary small" data-a="pick" data-n="${h(c.name)}">تحصيل</button> <button type="button" class="btn secondary small" data-a="statement" data-n="${h(c.name)}">كشف حساب</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty"><b>مفيش آجل على حد</b></div>';showOwed()}
 const hist=$('h_list');
 if(hist){const day=val('h_date'),query=space(val('h_search')).toLocaleLowerCase('ar'),match=r=>!day||r.date===day;
  const docs=[...rows('shopSales').filter(match).map(r=>({kind:'sales',r,label:'فاتورة '+r.number,who:r.client||'عميل نقدي',amount:r.total,paid:r.paid,how:r.payment})),...rows('shopReceipts').filter(match).map(r=>({kind:'receipts',r,label:'تحصيل '+r.number,who:r.client,amount:r.amount,paid:r.amount,how:r.method}))].filter(d=>!query||[d.label,d.who,d.how,d.r.number].some(v=>String(v||'').toLocaleLowerCase('ar').includes(query))).reverse();
  hist.innerHTML=docs.length?`<div class="tablewrap"><table><thead><tr><th>المستند</th><th>العميل</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الدفع</th><th>الحالة</th><th></th></tr></thead><tbody>${docs.map(d=>`<tr><td>${h(d.label)}</td><td>${h(d.who)}</td><td>${egp(d.amount)}</td><td>${egp(d.paid)}</td><td>${egp(d.kind==='sales'?Math.max(0,num(d.amount)-num(d.paid)):0)}</td><td>${h(d.how)}</td><td>${live(d.r)?'<span class="tag">سليمة</span>':'<span class="tag red" title="'+h(d.r.cancelReason)+'">ملغاة</span>'}</td><td><button type="button" class="btn secondary small" data-a="${d.kind==='sales'?'print':'printReceipt'}" data-n="${h(d.r.number)}">طباعة</button> ${live(d.r)&&boss()?`<button type="button" class="btn danger small" data-a="cancel" data-k="${d.kind}" data-n="${h(d.r.number)}">إلغاء</button>`:''}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty"><b>مفيش حركة مطابقة</b>جرّب تغيير التاريخ أو كلمة البحث.</div>'}
}
const findStock=text=>stockList().find(o=>stockLabel(o)===space(text))||stockList().find(o=>o.item===space(text));
function showStock(){const o=findStock(val('s_item')),el=$('s_stock');if(!el)return;const inCart=o?state.cart.filter(l=>l.item===o.item&&l.warehouse===o.warehouse).reduce((a,l)=>a+l.qty,0):0;el.textContent=o?'المتاح: '+(o.q-inCart)+' '+o.unit:''}
function showOwed(){const el=$('c_owed');if(!el)return;const c=customers().find(c=>c.name===space(val('c_client')));el.textContent=c?'عليه: '+egp(c.balance):''}

function printSale(n){
 const s=rows('shopSales').find(x=>String(x.number)===String(n));if(!s)return;
 showDoc(head('فاتورة مبيعات رقم '+s.number+(live(s)?'':' — ملغاة'),s.date)+`<p>العميل: ${h(s.client||'عميل نقدي')} — الدفع: ${h(s.payment)} — البائع: ${h(s.seller)}</p><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${s.lines.map(l=>`<tr><td>${h(l.item)}</td><td>${l.qty}</td><td>${egp(l.price)}</td><td>${egp(l.total)}</td></tr>`).join('')}</tbody></table><p><b>الإجمالي: ${egp(s.total)} — المدفوع: ${egp(s.paid)} — الباقي: ${egp(s.total-s.paid)}</b></p>`+sigs(['البائع','المستلم']));
}
function printReceipt(n){
 const r=rows('shopReceipts').find(x=>String(x.number)===String(n));if(!r)return;
 showDoc(head('إيصال تحصيل رقم '+r.number+(live(r)?'':' — ملغى'),r.date)+`<p>استلمنا من: ${h(r.client)}</p><p>طريقة التحصيل: ${h(r.method)} — الخزينة / البنك: ${h(r.account||'غير محدد')}</p><h2>المبلغ المحصل: ${egp(r.amount)}</h2><p>المستلم: ${h(r.receiver||'')}</p><p>ملاحظات: ${h(r.notes||'—')}</p>`+sigs(['المستلم','العميل']));
}

async function act(button){
 const a=button.dataset.a;
 if(a==='tab'){state.tab=button.dataset.t;draw($('content'));return}
 if(a==='add'){
  const o=findStock(val('s_item')),qty=Number(val('s_qty')),price=Number(val('s_price'));
  if(!o)return toast('اختار صنف مسجل من القائمة');
  if(!(qty>0))return toast('اكتب الكمية');
  if(val('s_price')===''||!(price>=0))return toast('اكتب السعر');
  const taken=state.cart.filter(l=>l.item===o.item&&l.warehouse===o.warehouse).reduce((s,l)=>s+l.qty,0);
  if(qty+taken>o.q)return toast('المتاح '+Math.max(0,o.q-taken)+' فقط');
  state.cart.push({item:o.item,warehouse:o.warehouse,qty,price});state.saleId=newId();
  $('s_item').value=$('s_qty').value=$('s_price').value='';update();$('s_item').focus();return;
 }
 if(a==='remove'){state.cart.splice(Number(button.dataset.i),1);state.saleId=newId();update();return}
 if(a==='sell'){
  if(!state.cart.length)return toast('الفاتورة فاضية');
  const payment=val('s_payment'),client=space(val('s_client'));
  if(payment==='آجل'&&!client)return toast(ERRORS.credit_sale_requires_client);
  const ok=await send('/api/v1/shop/sales',{id:state.saleId,date:today(),client,payment,paid:payment==='آجل'?val('s_paid')||'0':undefined,account:val('s_account'),notes:val('s_notes'),lines:state.cart},'✔ تم تسجيل البيع');
  if(ok){state.cart=[];state.saleId=newId();draw($('content'))}return;
 }
 if(a==='receive'){
  const o=findStock(val('r_item')),qty=Number(val('r_qty')),price=Number(val('r_price')),supplier=space(val('r_supplier'));
  if(!o)return toast('اختار صنف مسجل من القائمة');
  if(!(qty>0)||val('r_price')===''||!(price>=0))return toast('اكتب الكمية وسعر الشراء');
  if(!supplier)return toast('اكتب اسم المورد');
  if(!can('purchases','w'))return toast(ERRORS.forbidden);
  if(can('suppliers','r')&&!rows('suppliers').some(s=>space(s.name)===supplier)){
   if(!can('suppliers','w'))return toast('المورد غير مسجل');
   if(!confirm('«'+supplier+'» مورد جديد. أسجله؟'))return;
   if(!await send('/api/v1/records/suppliers',{id:newId(),data:{name:supplier}},'تم تسجيل المورد'))return;
  }
  const ok=await send('/api/v1/records/purchases',{id:state.receiveId,data:{date:today(),item:o.item,warehouse:o.warehouse,qty,price,supplier,payment:val('r_payment'),account:val('r_account')}},'✔ تم استلام البضاعة');
  if(ok){state.receiveId=newId();draw($('content'))}return;
 }
 if(a==='collect'){
  const client=space(val('c_client')),amount=val('c_amount');
  if(!client||!(Number(amount)>0))return toast('اختار العميل واكتب المبلغ');
  const ok=await send('/api/v1/shop/receipts',{id:state.receiptId,date:today(),client,amount,method:val('c_method'),account:val('c_account')},'✔ تم تسجيل التحصيل');
  if(ok){state.receiptId=newId();draw($('content'))}return;
 }
 if(a==='pick'){$('c_client').value=button.dataset.n;showOwed();$('c_amount').focus();return}
 if(a==='statement'){showDoc(stmtHTML('shop',button.dataset.n,'',''));return}
 if(a==='print'){printSale(button.dataset.n);return}
 if(a==='printReceipt'){printReceipt(button.dataset.n);return}
 if(a==='cancel'){
  const kind=button.dataset.k,doc=rows(kind==='sales'?'shopSales':'shopReceipts').find(x=>String(x.number)===button.dataset.n);
  const reason=doc&&prompt('سبب الإلغاء؟');if(!reason)return;
  await send('/api/v1/shop/'+kind+'/'+doc.id+'/cancel',{reason},'تم الإلغاء');
 }
}

function draw(c){
 const title={sale:'🧾 بيع',receive:'📦 استلام بضاعة',debts:'💰 آجل العملاء',history:'📋 الفواتير'};
 const scene=c.querySelector(':scope>.hsx');
 const keep={client:val('s_client'),payment:val('s_payment')};
 c.innerHTML=`<div class="shop"><div class="welcome"><div><h2>المحل</h2><p>كل بيع بيخصم من المخزن ويتسجل في الحسابات في نفس اللحظة</p></div></div><div class="cards" id="sh_stats"></div><div class="shop-tabs">${Object.entries(title).map(([k,v])=>`<button type="button" data-a="tab" data-t="${k}" class="${k===state.tab?'on':''}">${v}</button>`).join('')}</div><div class="panel shop-pane">${panes()[state.tab]}</div></div>`;
 if(scene)c.prepend(scene);
 if(state.cart.length&&$('s_client')){$('s_client').value=keep.client;$('s_payment').value=keep.payment||PAY[0]}
 const root=c.querySelector('.shop');
 root.addEventListener('click',e=>{const b=e.target.closest('button[data-a]');if(b)act(b)});
 root.addEventListener('input',e=>{if(e.target.id==='s_item'){const o=findStock(e.target.value);if(o&&o.price&&!val('s_price'))$('s_price').value=o.price;showStock()}if(e.target.id==='c_client')showOwed();if(e.target.id==='h_search')update()});
 root.addEventListener('change',e=>{if(e.target.id==='s_payment')$('s_paidBox').hidden=e.target.value!=='آجل';if(e.target.id==='h_date')update()});
 update();
}
const _render=render;render=function(){
 if(active!=='shop'||!SES||!canViewModule('shop'))return _render();
 document.getElementById('pageTitle').textContent='المحل';
 const c=document.getElementById('content');
 if(c.querySelector('.shop'))update();else draw(c);
};
})();
