'use strict';

/* Accounting-grade supplier ledger view backed by posted journal lines. */
let lastSupplierLedgerReport = null;

function supplierLedgerHtml(report) {
  const suppliers = Array.isArray(report.suppliers) ? report.suppliers : [];
  const control = report.control || {};
  const reconciliation = report.reconciliation || {};
  const details = suppliers.flatMap(s => (Array.isArray(s.transactions) ? s.transactions : []).map(t => ({ ...t, supplier: s.supplier, supplierId: s.supplier_id, supplierKey: s.supplier_key })));
  const rows = suppliers.map(s => `<tr><td>${esc(s.supplier || 'مورد غير معروف')}</td><td>${s.supplier_id ? 'مرتبط بمعرّف ثابت' : 'سجل قديم غير مربوط'}</td><td>${esc(s.supplier_id || s.supplier_key || '')}</td><td>${money(s.opening_balance)}</td><td>${money(s.period_purchases)}</td><td>${money(s.period_payments)}</td><td><b>${money(s.closing_balance)}</b></td></tr>`).join('');
  const movements = details.map(t => `<tr><td>${esc(fmt(t.date))}</td><td>${esc(t.supplier || '')}</td><td>${esc(t.journalNo || '')}</td><td>${esc(t.source === 'supplier_payments' ? 'دفعة مورد' : 'فاتورة شراء')}</td><td>${esc(t.invoice || t.reference || '')}</td><td>${money(t.debit)}</td><td>${money(t.credit)}</td><td>${money(t.balanceEffect)}</td></tr>`).join('');
  const status = reconciliation.reconciled ? 'متطابق' : 'يوجد فرق يحتاج مراجعة';
  return head('التقرير المحاسبي للموردين', `الفترة: ${esc(report.from)} إلى ${esc(report.to)} — حساب الدائنين 2000`) +
    `<div class="cards"><div class="stat"><div class="stathead"><span>رصيد حساب 2000</span></div><div class="num">${money(control.closing_balance)}</div></div><div class="stat"><div class="stathead"><span>الرصيد المنسوب للموردين</span></div><div class="num">${money(reconciliation.attributedClosingBalance)}</div></div><div class="stat"><div class="stathead"><span>فرق غير موزع</span></div><div class="num">${money(reconciliation.unallocatedControlBalance)}</div></div></div>
    <div class="hint" style="margin:12px 0">حالة المطابقة: <b>${status}</b>. الحركات القديمة التي لا تحمل معرّف مورد مستقل تظهر منفصلة ولا تُدمج بالأسماء المتشابهة.</div>
    <h3>ملخص الموردين</h3><table><thead><tr><th>المورد</th><th>حالة الربط</th><th>معرّف المورد / مرجع السجل</th><th>رصيد أول المدة</th><th>مشتريات الفترة</th><th>مدفوعات الفترة</th><th>الرصيد الختامي</th></tr></thead><tbody>${rows || '<tr><td colspan="7">لا توجد حركات موردين مرحّلة على حساب 2000</td></tr>'}</tbody></table>
    <h3 style="margin-top:20px">تفاصيل الحركات المحاسبية</h3><table><thead><tr><th>التاريخ</th><th>المورد</th><th>رقم القيد</th><th>المصدر</th><th>الفاتورة / المرجع</th><th>مدين</th><th>دائن</th><th>أثر الحركة على الرصيد</th></tr></thead><tbody>${movements || '<tr><td colspan="8">لا توجد تفاصيل حركات</td></tr>'}</tbody></table>
    <div class="sum">رصيد افتتاحي لحساب 2000: ${money(control.opening_balance)}<br>حركة الفترة على حساب 2000: ${money(control.period_movement)}<br>الرصيد الختامي لحساب 2000: ${money(control.closing_balance)}</div>` + sigs(['المحاسب','المدير']);
}

async function showSupplierLedgerReport() {
  if (AUTH_MODE !== 'server') return toast('التقرير المحاسبي يتطلب الاتصال بخادم الشركة');
  const from = document.getElementById('st_f')?.value || '1900-01-01';
  const to = document.getElementById('st_to')?.value || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return toast('راجع تاريخ بداية ونهاية التقرير');
  try {
    const report = await centralRequest('/api/v1/accounting/reports/supplier-ledger?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to), 'GET');
    if (!report || !Array.isArray(report.suppliers) || !report.control || !report.reconciliation) throw new Error('invalid_supplier_report');
    lastSupplierLedgerReport = report;
    showDoc(supplierLedgerHtml(report));
  } catch (error) {
    toast(error && error.status === 403 ? 'ليس لديك صلاحية قراءة التقارير المحاسبية' : 'تعذر تحميل تقرير الموردين من دفتر الأستاذ');
  }
}

function exportSupplierLedgerCSV() {
  const report = lastSupplierLedgerReport;
  if (!report) return toast('اعرض التقرير أولاً');
  const lines = [['التاريخ','المورد','معرّف المورد','مرجع مجموعة السجل','رقم القيد','المصدر','الفاتورة / المرجع','مدين','دائن','أثر الحركة']];
  for (const supplier of report.suppliers || []) {
    for (const t of supplier.transactions || []) lines.push([
      t.date || '', supplier.supplier || '', supplier.supplier_id || 'قديم غير مربوط', supplier.supplier_key || '',
      t.journalNo || '', t.source || '', t.invoice || t.reference || '',
      t.debit || '0.00', t.credit || '0.00', t.balanceEffect || '0.00'
    ]);
  }
  const csv = lines.map(row => row.map(csvCell).join(',')).join('\r\n');
  download(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), 'HASSOUN_Supplier_Ledger_' + report.from + '_' + report.to + '.csv');
}

const originalSupplierStatementsPage = statementsPage;
statementsPage = function(container) {
  originalSupplierStatementsPage(container);
  if (AUTH_MODE === 'server') {
    const welcome = container.querySelector('.welcome');
    if (welcome) {
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
      actions.innerHTML = '<button class="btn" type="button" id="supplierLedgerReportBtn">التقرير المحاسبي للموردين</button><button class="btn secondary" type="button" id="supplierLedgerCsvBtn">تصدير آخر تقرير CSV</button>';
      welcome.appendChild(actions);
      actions.querySelector('#supplierLedgerReportBtn').addEventListener('click', showSupplierLedgerReport);
      actions.querySelector('#supplierLedgerCsvBtn').addEventListener('click', exportSupplierLedgerCSV);
    }
  }
};

if (typeof SES !== 'undefined' && SES && active === 'statements') statementsPage(document.getElementById('content'));
