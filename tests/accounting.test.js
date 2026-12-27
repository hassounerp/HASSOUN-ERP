'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents, toBigCents, formatBigCents, summarizeBalanceSheet, summarizeIncomeStatement, validDate, validateAccount, validateAccountUpdate, validatePeriod, validateJournal, validateJournalSource, buildClientReceiptJournal, buildClientCertificateJournal, buildSubcontractCertificateJournal, buildExpenseJournal, buildSupplierPaymentJournal, buildSubcontractorPaymentJournal, buildPurchaseJournal, buildTransferJournal, buildChequeSettlementJournal, buildReturnedChequeReversalJournal } = require('../server/accounting');

test('money is parsed exactly into integer minor units', () => {
  assert.equal(toCents('125.50'), 12550);
  assert.equal(toCents(0.1), 10);
  assert.equal(toCents('0'), 0);
  assert.equal(toCents('1.234'), null);
  assert.equal(toCents('-1.00'), null);
  assert.equal(toCents('1e3'), null);
  assert.equal(toCents('90071992547410.00'), null);
});

test('report money arithmetic preserves large signed amounts exactly', () => {
  assert.equal(formatBigCents(toBigCents('1234567890123456.78')), '1234567890123456.78');
  assert.equal(formatBigCents(toBigCents('-987654321.09')), '-987654321.09');
  assert.equal(formatBigCents(toBigCents('0.01') + toBigCents('0.02')), '0.03');
  assert.equal(toBigCents('1.234'), null);
});

test('income statement applies normal debit and credit balances with exact signed arithmetic', () => {
  const report = summarizeIncomeStatement([
    { code: '4000', account_type: 'revenue', net_amount: '1250.75' },
    { code: '4100', account_type: 'revenue', net_amount: '-50.25' },
    { code: '5000', account_type: 'expense', net_amount: '-400.10' },
    { code: '6000', account_type: 'expense', net_amount: '-100.00' },
    { code: '6010', account_type: 'expense', net_amount: '20.05' }
  ]);
  assert.deepEqual(report, {
    revenue: '1200.50',
    expenses: '480.05',
    netIncome: '720.45'
  });
});

test('income statement rejects malformed amounts and unexpected account classes', () => {
  assert.throws(() => summarizeIncomeStatement([{ account_type: 'revenue', net_amount: '1.001' }]), /invalid_income_statement_amount/);
  assert.throws(() => summarizeIncomeStatement([{ account_type: 'asset', net_amount: '10.00' }]), /invalid_income_statement_account/);
  assert.throws(() => summarizeIncomeStatement(null), /invalid_income_statement_rows/);
});

test('balance sheet includes accumulated earnings and balances exactly', () => {
  const report = summarizeBalanceSheet([
    { code: '1000', name: 'Cash', account_type: 'asset', debit_net: '150.25' },
    { code: '2000', name: 'Payables', account_type: 'liability', debit_net: '-40.10' },
    { code: '3000', name: 'Capital', account_type: 'equity', debit_net: '-100.00' },
    { code: '4000', name: 'Revenue', account_type: 'revenue', debit_net: '-20.15' }
  ], '10.15');
  assert.equal(report.assets.total, '150.25');
  assert.equal(report.liabilities.total, '40.10');
  assert.equal(report.equity.total, '110.15');
  assert.equal(report.totalLiabilitiesAndEquity, '150.25');
  assert.equal(report.balanced, true);
});

test('balance sheet identifies out-of-balance books and rejects malformed amounts', () => {
  const report = summarizeBalanceSheet([{ account_type: 'asset', debit_net: '10.00' }], '0.00');
  assert.equal(report.balanced, false);
  assert.throws(() => summarizeBalanceSheet([{ account_type: 'asset', debit_net: 'bad' }], '0.00'), /invalid_balance_amount/);
});

test('dates reject impossible calendar values', () => {
  assert.equal(validDate('2026-12-16'), true);
  assert.equal(validDate('2026-02-29'), false);
  assert.equal(validDate('2026-13-01'), false);
  assert.equal(validDate('16-12-2026'), false);
});

test('chart of accounts validation is strict', () => {
  assert.equal(validateAccount({ code: '1000', name: 'Cash', type: 'asset' }).ok, true);
  assert.equal(validateAccount({ code: '1000', name: 'Cash', type: 'asset', parentCode: '1000' }).error, 'invalid_parent_account');
  assert.equal(validateAccount({ code: '1000', name: 'Cash', type: 'unknown' }).ok, false);
  assert.equal(validateAccount({ code: '1', name: 'Cash', type: 'asset' }).ok, false);
});

test('financial periods require valid non-reversed dates', () => {
  assert.equal(validatePeriod({ name: 'FY 2026', startDate: '2026-01-01', endDate: '2026-12-31' }).ok, true);
  assert.equal(validatePeriod({ name: 'FY 2026', startDate: '2026-12-31', endDate: '2026-01-01' }).ok, false);
});

test('journal entries require at least two lines and exact debit-credit equality', () => {
  const balanced = { date: '2026-12-16', description: 'Client receipt', lines: [
    { accountCode: '1000', debit: '100.25', credit: '0' },
    { accountCode: '1100', debit: '0', credit: '100.25' }
  ] };
  const result = validateJournal(balanced);
  assert.equal(result.ok, true);
  assert.equal(result.journal.totalCents, 10025);
  assert.equal(validateJournal({ ...balanced, lines: [{ accountCode: '1000', debit: '10', credit: '0' }] }).ok, false);
  assert.equal(validateJournal({ ...balanced, lines: [
    { accountCode: '1000', debit: '10.01', credit: '0' },
    { accountCode: '1100', debit: '0', credit: '10.00' }
  ] }).error, 'journal_not_balanced');
  assert.equal(validateJournal({ ...balanced, lines: [
    { accountCode: '1000', debit: '10', credit: '10' },
    { accountCode: '1100', debit: '0', credit: '0' }
  ] }).error, 'invalid_journal_amount');
  assert.equal(validateJournal({ ...balanced, date: '2026-02-30' }).ok, false);
  assert.equal(validateJournal({ ...balanced, lines: [{ accountCode: '1000', debit: '10', credit: '0', memo: { unexpected: true } }, { accountCode: '1100', debit: '0', credit: '10' }] }).error, 'invalid_journal_line');
});

test('chart account updates validate partial fields without allowing code or type changes', () => {
  const current = { code: '1000', name: 'Cash', account_type: 'asset', parent_code: null, is_active: true };
  assert.deepEqual(validateAccountUpdate({ name: 'Main cash' }, current), { ok: true, account: { code: '1000', name: 'Main cash', parentCode: null, isActive: true } });
  assert.equal(validateAccountUpdate({ parentCode: '1000' }, current).error, 'invalid_parent_account');
  assert.equal(validateAccountUpdate({ isActive: 'false' }, current).error, 'invalid_account_active');
  assert.equal(validateAccountUpdate({}, current).error, 'empty_account_update');
  assert.equal(validateAccountUpdate({ name: 'x' }, current).ok, false);
});

test('journal source identity accepts every supported business module and UUID pair', () => {
  const recordId = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(validateJournalSource({}), { ok: true, source: null });
  for (const sourceModule of [
    'client_payments', 'expenses', 'purchases', 'supplier_payments',
    'sub_payments', 'transfers', 'cheques', 'client_certificates',
    'subcontract_certificates'
  ]) {
    assert.deepEqual(validateJournalSource({ sourceModule, sourceRecordId: recordId }), {
      ok: true, source: { module: sourceModule, recordId }
    });
  }
  assert.equal(validateJournalSource({ sourceModule: 'client_payments' }).ok, false);
  assert.equal(validateJournalSource({ sourceModule: 'users', sourceRecordId: recordId }).ok, false);
  assert.equal(validateJournalSource({ sourceModule: 'expenses', sourceRecordId: 'not-a-uuid' }).ok, false);
});

test('client receipt posting requires a positive amount, valid date, and explicit cash/bank account', () => {
  const receipt = buildClientReceiptJournal({ date: '2026-12-16', amount: 125.5, account: '1000', project: 'Project A' });
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.journal.lines, [
    { accountCode: '1000', debit: '125.50', credit: '0' },
    { accountCode: '1100', debit: '0', credit: '125.50' }
  ]);
  assert.equal(receipt.journal.date, '2026-12-16');
  assert.equal(buildClientReceiptJournal({ date: '2026-12-16', amount: 0, account: '1000' }).error, 'invalid_client_receipt_amount');
  assert.equal(buildClientReceiptJournal({ date: '2026-02-30', amount: 10, account: '1000' }).error, 'invalid_client_receipt_date');
  assert.equal(buildClientReceiptJournal({ date: '2026-12-16', amount: 10, account: '1100' }).error, 'invalid_client_receipt_cash_account');
  assert.equal(buildClientReceiptJournal({ date: '2026-12-16', amount: 10 }).error, 'invalid_client_receipt_cash_account');
});

test('expense posting requires explicit expense and cash/bank accounts and balances the journal', () => {
  const result = buildExpenseJournal({ date: '2026-12-16', amount: '250.75', expenseAccount: '6000', account: '1000', category: 'إيجار' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.journal.lines, [
    { accountCode: '6000', debit: '250.75', credit: '0' },
    { accountCode: '1000', debit: '0', credit: '250.75' }
  ]);
  assert.equal(buildExpenseJournal({ date: '2026-12-16', amount: 0, expenseAccount: '6000', account: '1000' }).error, 'invalid_expense_amount');
  assert.equal(buildExpenseJournal({ date: '2026-02-30', amount: 10, expenseAccount: '6000', account: '1000' }).error, 'invalid_expense_date');
  assert.equal(buildExpenseJournal({ date: '2026-12-16', amount: 10, expenseAccount: '6000', account: '6000' }).error, 'invalid_expense_accounts');
});

test('supplier payment debits supplier liabilities and credits an explicit active cash/bank account code', () => {
  const result = buildSupplierPaymentJournal({ date: '2026-12-16', amount: '700.25', supplier: 'مؤسسة النور', invoice: 'INV-22', account: '1010' });
  assert.equal(result.ok, true);
  assert.equal(result.journal.description, 'سداد مستحقات مورد - مؤسسة النور - فاتورة INV-22');
  assert.deepEqual(result.journal.lines, [
    { accountCode: '2000', debit: '700.25', credit: '0' },
    { accountCode: '1010', debit: '0', credit: '700.25' }
  ]);
  assert.equal(buildSupplierPaymentJournal({ date: '2026-12-16', amount: 0, supplier: 'مورد', account: '1000' }).error, 'invalid_supplier_payment_amount');
  assert.equal(buildSupplierPaymentJournal({ date: '2026-02-30', amount: 10, supplier: 'مورد', account: '1000' }).error, 'invalid_supplier_payment_date');
  assert.equal(buildSupplierPaymentJournal({ date: '2026-12-16', amount: 10, supplier: 'مورد', account: '2000' }).error, 'invalid_supplier_payment_cash_account');
  assert.equal(buildSupplierPaymentJournal({ date: '2026-12-16', amount: 10, supplier: '', account: '1000' }).error, 'invalid_supplier_payment_supplier');
});

test('subcontractor payment requires explicit liability and cash/bank accounts', () => {
  const result = buildSubcontractorPaymentJournal({ date: '2026-12-16', amount: '900.50', contractor: 'مقاولات الشرق', project: 'مبنى الإدارة', liabilityAccount: '2100', account: '1010' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.journal.lines, [
    { accountCode: '2100', debit: '900.50', credit: '0' },
    { accountCode: '1010', debit: '0', credit: '900.50' }
  ]);
  assert.equal(buildSubcontractorPaymentJournal({ date: '2026-12-16', amount: 0, contractor: 'مقاول', liabilityAccount: '2100', account: '1000' }).error, 'invalid_subcontractor_payment_amount');
  assert.equal(buildSubcontractorPaymentJournal({ date: '2026-02-30', amount: 10, contractor: 'مقاول', liabilityAccount: '2100', account: '1000' }).error, 'invalid_subcontractor_payment_date');
  assert.equal(buildSubcontractorPaymentJournal({ date: '2026-12-16', amount: 10, contractor: 'مقاول', liabilityAccount: '2100', account: '2100' }).error, 'invalid_subcontractor_payment_accounts');
  assert.equal(buildSubcontractorPaymentJournal({ date: '2026-12-16', amount: 10, contractor: '', liabilityAccount: '2100', account: '1000' }).error, 'invalid_subcontractor_payment_contractor');
});

test('purchase totals use exact decimal quantity multiplication and half-up cent rounding', () => {
  const result = buildPurchaseJournal({
    date: '2026-12-16', supplier: 'Supplier', item: 'Material',
    qty: '1.005', price: '1.00', payment: 'نقدي',
    purchaseAccount: '1200', account: '1000'
  });
  assert.equal(result.ok, true);
  assert.equal(result.journal.lines[0].debit, '1.01');
});

test('purchase journal maps cash and credit purchases to the selected debit account', () => {
  const cash = buildPurchaseJournal({ date: '2026-12-16', supplier: 'مورد الحديد', invoice: 'P-44', item: 'حديد تسليح', qty: 10, price: '125.50', payment: 'نقدي', purchaseAccount: '1200', account: '1000' });
  assert.equal(cash.ok, true);
  assert.deepEqual(cash.journal.lines, [
    { accountCode: '1200', debit: '1255.00', credit: '0' },
    { accountCode: '1000', debit: '0', credit: '1255.00' }
  ]);
  const credit = buildPurchaseJournal({ date: '2026-12-16', supplier: 'مورد الحديد', item: 'حديد', qty: 2, price: '100', payment: 'آجل', purchaseAccount: '1200' });
  assert.equal(credit.ok, true);
  assert.equal(credit.journal.lines[1].accountCode, '2000');
  assert.equal(buildPurchaseJournal({ date: '2026-12-16', supplier: 'مورد', item: 'صنف', qty: 0, price: 10, payment: 'آجل', purchaseAccount: '1200' }).error, 'invalid_purchase_amount');
  assert.equal(buildPurchaseJournal({ date: '2026-12-16', supplier: 'مورد', item: 'صنف', qty: 1, price: 10, payment: 'نقدي', purchaseAccount: '1200' }).error, 'invalid_purchase_cash_account');
  assert.equal(buildPurchaseJournal({ date: '2026-12-16', supplier: 'مورد', item: 'صنف', qty: 1, price: 10, payment: 'آجل', purchaseAccount: '' }).error, 'invalid_purchase_debit_account');
});

test('treasury transfer debits destination and credits source without changing total cash', () => {
  const result = buildTransferJournal({ date: '2026-12-16', amount: '250.75', fromAccount: '1000', toAccount: '1010', notes: 'إيداع بالبنك' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.journal.lines, [
    { accountCode: '1010', debit: '250.75', credit: '0' },
    { accountCode: '1000', debit: '0', credit: '250.75' }
  ]);
  assert.equal(buildTransferJournal({ date: '2026-12-16', amount: 0, fromAccount: '1000', toAccount: '1010' }).error, 'invalid_transfer_amount');
  assert.equal(buildTransferJournal({ date: '2026-02-30', amount: 10, fromAccount: '1000', toAccount: '1010' }).error, 'invalid_transfer_date');
  assert.equal(buildTransferJournal({ date: '2026-12-16', amount: 10, fromAccount: '1000', toAccount: '1000' }).error, 'invalid_transfer_accounts');
});

test('incoming cheque settlement debits bank and credits selected receivable asset', () => {
  const result = buildChequeSettlementJournal({ direction: 'وارد', status: 'تم الصرف', number: 'CH-100', party: 'عميل', amount: '1500.25', settlementDate: '2026-12-16', bankAccount: '1010', counterAccount: '1100' });
  assert.equal(result.ok, true);
  assert.equal(result.journal.date, '2026-12-16');
  assert.deepEqual(result.journal.lines, [
    { accountCode: '1010', debit: '1500.25', credit: '0' },
    { accountCode: '1100', debit: '0', credit: '1500.25' }
  ]);
  assert.deepEqual(result.expectedTypes, { debit: 'asset', credit: 'asset' });
});
test('outgoing cheque settlement debits selected payable and credits bank', () => {
  const result = buildChequeSettlementJournal({ direction: 'صادر', status: 'تم الصرف', number: 'CH-101', party: 'مورد', amount: '800', settlementDate: '2026-12-16', bankAccount: '1010', counterAccount: '2000' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.journal.lines, [
    { accountCode: '2000', debit: '800.00', credit: '0' },
    { accountCode: '1010', debit: '0', credit: '800.00' }
  ]);
  assert.deepEqual(result.expectedTypes, { debit: 'liability', credit: 'asset' });
});
test('cheque settlement rejects un-settled, invalid amount/date, missing party, and same accounts', () => {
  const base = { direction: 'وارد', status: 'مستحق', number: 'CH-1', party: 'عميل', amount: 10, settlementDate: '2026-12-16', bankAccount: '1010', counterAccount: '1100' };
  assert.equal(buildChequeSettlementJournal(base).error, 'cheque_not_settled');
  assert.equal(buildChequeSettlementJournal({ ...base, status: 'تم الصرف', amount: 0 }).error, 'invalid_cheque_amount');
  assert.equal(buildChequeSettlementJournal({ ...base, status: 'تم الصرف', settlementDate: '2026-02-30' }).error, 'invalid_cheque_settlement_date');
  assert.equal(buildChequeSettlementJournal({ ...base, status: 'تم الصرف', party: '' }).error, 'invalid_cheque_identity');
  assert.equal(buildChequeSettlementJournal({ ...base, status: 'تم الصرف', counterAccount: '1010' }).error, 'invalid_cheque_accounts');
});

test('returned incoming cheque builds an exact reversal of the original settlement', () => {
  const result = buildReturnedChequeReversalJournal(
    { status: 'مرتد', number: 'CH-200', returnDate: '2026-12-16' },
    [
      { account_code: '1010', debit: '1500.25', credit: '0.00', memo: 'تحصيل شيك' },
      { account_code: '1100', debit: '0.00', credit: '1500.25', memo: 'تحصيل شيك' }
    ]
  );
  assert.equal(result.ok, true);
  assert.equal(result.journal.date, '2026-12-16');
  assert.deepEqual(result.journal.lines, [
    { accountCode: '1010', debitCents: 0, creditCents: 150025, memo: 'عكس: تحصيل شيك' },
    { accountCode: '1100', debitCents: 150025, creditCents: 0, memo: 'عكس: تحصيل شيك' }
  ]);
});
test('returned outgoing cheque builds an exact reversal of the original payment', () => {
  const result = buildReturnedChequeReversalJournal(
    { status: 'مرتد', number: 'CH-201', returnDate: '2026-12-16' },
    [
      { account_code: '2000', debit: '800.00', credit: '0.00', memo: 'صرف شيك' },
      { account_code: '1010', debit: '0.00', credit: '800.00', memo: 'صرف شيك' }
    ]
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.journal.lines, [
    { accountCode: '2000', debitCents: 0, creditCents: 80000, memo: 'عكس: صرف شيك' },
    { accountCode: '1010', debitCents: 80000, creditCents: 0, memo: 'عكس: صرف شيك' }
  ]);
});
test('returned cheque reversal rejects invalid status/date and malformed original journal', () => {
  const record = { status: 'مستحق', number: 'CH-202', returnDate: '2026-12-16' };
  const lines = [
    { account_code: '1010', debit: '100.00', credit: '0.00' },
    { account_code: '1100', debit: '0.00', credit: '100.00' }
  ];
  assert.equal(buildReturnedChequeReversalJournal(record, lines).error, 'cheque_not_returned');
  assert.equal(buildReturnedChequeReversalJournal({ ...record, status: 'مرتد', returnDate: '2026-02-30' }, lines).error, 'invalid_cheque_return_date');
  assert.equal(buildReturnedChequeReversalJournal({ ...record, status: 'مرتد' }, []).error, 'cheque_settlement_journal_missing');
  assert.equal(buildReturnedChequeReversalJournal({ ...record, status: 'مرتد' }, [{ account_code: '1010', debit: '10', credit: '10' }, lines[1]]).error, 'invalid_cheque_original_line');
});

test('approved client certificate posts receivable against project revenue', () => {
  const r=buildClientCertificateJournal({status:'معتمد',date:'2026-12-16',amount:'12500.75',client:'العميل',project:'مشروع أ',certificateNo:'IPC-01',receivableAccount:'1100',revenueAccount:'4000'});
  assert.equal(r.ok,true); assert.deepEqual(r.expectedTypes,{debit:'asset',credit:'revenue'});
  assert.deepEqual(r.journal.lines,[{accountCode:'1100',debit:'12500.75',credit:'0'},{accountCode:'4000',debit:'0',credit:'12500.75'}]);
  assert.equal(buildClientCertificateJournal({status:'مسودة',date:'2026-12-16',amount:100,client:'عميل',project:'مشروع',certificateNo:'1'}).error,'client_certificate_not_approved');
  assert.equal(buildClientCertificateJournal({status:'معتمد',date:'2026-12-16',amount:0,client:'عميل',project:'مشروع',certificateNo:'1'}).error,'invalid_client_certificate_amount');
});
test('approved subcontract certificate posts project cost against contractor liability', () => {
  const r=buildSubcontractCertificateJournal({status:'معتمد',date:'2026-12-16',amount:'8400',contractor:'مقاول الباطن',project:'مشروع ب',certificateNo:'SC-07',costAccount:'5000',liabilityAccount:'2100'});
  assert.equal(r.ok,true); assert.deepEqual(r.expectedTypes,{debit:'expense',credit:'liability'});
  assert.deepEqual(r.journal.lines,[{accountCode:'5000',debit:'8400.00',credit:'0'},{accountCode:'2100',debit:'0',credit:'8400.00'}]);
  assert.equal(buildSubcontractCertificateJournal({status:'غير معتمد',date:'2026-12-16',amount:100,contractor:'مقاول',project:'مشروع',certificateNo:'1'}).error,'subcontract_certificate_not_approved');
  assert.equal(buildSubcontractCertificateJournal({status:'معتمد',date:'2026-12-16',amount:100,contractor:'',project:'مشروع',certificateNo:'1'}).error,'invalid_subcontract_certificate_identity');
});

test('purchase journal rejects coercible nonnumeric quantity values', () => {
  const base = { date: '2026-12-16', supplier: 'مورد', item: 'صنف', price: 10, payment: 'آجل', purchaseAccount: '1200' };
  for (const qty of [true, false, [], [2], '   ', '1e3']) {
    assert.equal(buildPurchaseJournal({ ...base, qty }).error, 'invalid_purchase_amount', String(qty));
  }
  assert.equal(buildPurchaseJournal({ ...base, qty: ' 1.25 ' }).ok, true);
  assert.equal(buildPurchaseJournal({ ...base, qty: 1e-7 }).error, 'invalid_purchase_amount');
});
