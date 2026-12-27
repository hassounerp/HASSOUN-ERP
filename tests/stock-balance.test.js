'use strict';
const test=require('node:test');
const assert=require('node:assert');
const fs=require('node:fs');

// The stock screen must agree with the balance the server enforces.
test('client stock balance counts opening quantity and additions like the server', () => {
  const html=fs.readFileSync('app/index.html','utf8');
  const source=html.match(/function stockData\(\)\{.*?return m\}/)[0];
  const data={
    items:[{name:'حديد',openingQty:'10',min:'2'}],
    purchases:[{item:'حديد',qty:'5'}],
    issues:[{item:'حديد',qty:'4',type:'صرف لمشروع'},{item:'حديد',qty:'1',type:'مرتجع'},{item:'حديد',qty:'3',type:'تسوية إضافة'}]
  };
  const stockData=new Function('rows','N',source+';return stockData')(name=>data[name]||[],value=>Number(value)||0);
  assert.strictEqual(stockData()['حديد'].q,15);
});
