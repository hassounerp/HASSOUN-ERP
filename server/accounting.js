'use strict';

const ACCOUNT_TYPES = new Set(['asset', 'liability', 'equity', 'revenue', 'expense']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toQuantity(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 1e9 ? n : null;
}

function decimalRatio(value) {
  const raw = String(value).trim();
  if (!raw || raw.length > 128) return null;
  const match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(raw);
  if (!match) return null;
  const whole = match[1] || '0';
  const fraction = match[2] === undefined ? (match[3] || '') : match[2];
  const exponent = match[4] === undefined ? 0 : Number(match[4]);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) return null;
  const scale = fraction.length - exponent;
  if (Math.abs(scale) > 128) return null;
  let numerator = BigInt((whole + fraction).replace(/^0+(?=\d)/, ''));
  let denominator = 1n;
  if (scale > 0) denominator = 10n ** BigInt(scale);
  else if (scale < 0) numerator *= 10n ** BigInt(-scale);
  return { numerator, denominator };
}

function purchaseTotalCents(quantity, unitPriceCents) {
  const ratio = decimalRatio(quantity);
  if (!ratio || !Number.isSafeInteger(unitPriceCents) || unitPriceCents <= 0) return null;
  const product = ratio.numerator * BigInt(unitPriceCents);
  const rounded = (2n * product + ratio.denominator) / (2n * ratio.denominator);
  if (rounded <= 0n || rounded > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(rounded);
}

function toCents(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

function toBigCents(value) {
  const raw = String(value).trim();
  const match = /^(-?)(?:0|[1-9]\d{0,15})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return null;
  const unsigned = raw.replace(/^-/, '');
  const [whole, fraction = ''] = unsigned.split('.');
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  return match[1] ? -cents : cents;
}
function formatBigCents(cents) {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return (negative ? '-' : '') + (absolute / 100n).toString() + '.' + (absolute % 100n).toString().padStart(2, '0');
}

function summarizeBalanceSheet(rows, earningsValue) {
  const sections = { assets: [], liabilities: [], equity: [] };
  for (const row of rows) {
    const net = toBigCents(row.debit_net);
    if (net === null) throw new TypeError('invalid_balance_amount');
    let section, amount;
    if (row.account_type === 'asset') { section = 'assets'; amount = net; }
    else if (row.account_type === 'liability') { section = 'liabilities'; amount = -net; }
    else if (row.account_type === 'equity') { section = 'equity'; amount = -net; }
    else continue;
    sections[section].push({ ...row, balance: formatBigCents(amount) });
  }
  const sum = items => items.reduce((total, item) => total + toBigCents(item.balance), 0n);
  const totalAssets = sum(sections.assets);
  const totalLiabilities = sum(sections.liabilities);
  const equityAccounts = sum(sections.equity);
  const currentEarnings = toBigCents(earningsValue);
  if (currentEarnings === null) throw new TypeError('invalid_earnings_amount');
  const totalEquity = equityAccounts + currentEarnings;
  return {
    assets: { accounts: sections.assets, total: formatBigCents(totalAssets) },
    liabilities: { accounts: sections.liabilities, total: formatBigCents(totalLiabilities) },
    equity: { accounts: sections.equity, currentEarnings: formatBigCents(currentEarnings), total: formatBigCents(totalEquity) },
    totalLiabilitiesAndEquity: formatBigCents(totalLiabilities + totalEquity),
    balanced: totalAssets === totalLiabilities + totalEquity
  };
}

function summarizeIncomeStatement(rows) {
  if (!Array.isArray(rows)) throw new TypeError('invalid_income_statement_rows');
  let revenue = 0n;
  let expenses = 0n;
  for (const row of rows) {
    if (!row || (row.account_type !== 'revenue' && row.account_type !== 'expense')) {
      throw new TypeError('invalid_income_statement_account');
    }
    const net = toBigCents(row.net_amount);
    if (net === null) throw new TypeError('invalid_income_statement_amount');
    if (row.account_type === 'revenue') revenue += net;
    else expenses -= net;
  }
  return {
    revenue: formatBigCents(revenue),
    expenses: formatBigCents(expenses),
    netIncome: formatBigCents(revenue - expenses)
  };
}

function validDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function validateAccount(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'invalid_account' };
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(code) || name.length < 2 || name.length > 160) return { ok: false, error: 'invalid_account' };
  if (!ACCOUNT_TYPES.has(input.type)) return { ok: false, error: 'invalid_account_type' };
  const parentCode = input.parentCode === undefined || input.parentCode === null || input.parentCode === '' ? null : input.parentCode;
  if (parentCode !== null && (typeof parentCode !== 'string' || !/^[0-9A-Za-z._-]{2,30}$/.test(parentCode) || parentCode === code)) return { ok: false, error: 'invalid_parent_account' };
  return { ok: true, account: { code, name, type: input.type, parentCode } };
}

function validatePeriod(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'invalid_period' };
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 100 || !validDate(input.startDate) || !validDate(input.endDate) || input.startDate > input.endDate) {
    return { ok: false, error: 'invalid_period' };
  }
  return { ok: true, period: { name, startDate: input.startDate, endDate: input.endDate } };
}

function validateJournal(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'invalid_journal' };
  const date = input.date;
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (!validDate(date) || description.length < 2 || description.length > 500 || !Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 200) {
    return { ok: false, error: 'invalid_journal' };
  }
  let debit = 0, credit = 0;
  const lines = [];
  for (const line of input.lines) {
    if (!line || typeof line !== 'object' || Array.isArray(line) || typeof line.accountCode !== 'string' || !/^[0-9A-Za-z._-]{2,30}$/.test(line.accountCode)) {
      return { ok: false, error: 'invalid_journal_line' };
    }
    const dr = toCents(line.debit);
    const cr = toCents(line.credit);
    if (dr === null || cr === null || (dr > 0) === (cr > 0)) return { ok: false, error: 'invalid_journal_amount' };
    debit += dr;
    credit += cr;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) return { ok: false, error: 'journal_amount_overflow' };
    if (line.memo !== undefined && typeof line.memo !== 'string') return { ok: false, error: 'invalid_journal_line' };
    const memo = line.memo === undefined ? '' : line.memo.trim();
    if (memo.length > 250) return { ok: false, error: 'invalid_journal_line' };
    lines.push({ accountCode: line.accountCode, debitCents: dr, creditCents: cr, memo });
  }
  if (debit !== credit || debit <= 0) return { ok: false, error: 'journal_not_balanced', debitCents: debit, creditCents: credit };
  return { ok: true, journal: { date, description, reference: typeof input.reference === 'string' ? input.reference.trim().slice(0, 100) : '', lines, totalCents: debit } };
}

const JOURNAL_SOURCE_MODULES = new Set([
  'client_payments','expenses','purchases','supplier_payments','sub_payments','transfers','cheques',
  'client_certificates','subcontract_certificates'
]);
function validateJournalSource(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'invalid_journal_source' };
  const hasModule = Object.prototype.hasOwnProperty.call(input, 'sourceModule');
  const hasId = Object.prototype.hasOwnProperty.call(input, 'sourceRecordId');
  if (!hasModule && !hasId) return { ok: true, source: null };
  if (!hasModule || !hasId || !JOURNAL_SOURCE_MODULES.has(input.sourceModule) ||
      typeof input.sourceRecordId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.sourceRecordId)) {
    return { ok: false, error: 'invalid_journal_source' };
  }
  return { ok: true, source: { module: input.sourceModule, recordId: input.sourceRecordId } };
}

function buildClientReceiptJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_client_receipt' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_client_receipt_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_client_receipt_date' };
  const cashAccountCode = typeof record.account === 'string' ? record.account.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(cashAccountCode) || cashAccountCode === '1100') {
    return { ok: false, error: 'invalid_client_receipt_cash_account' };
  }
  const project = typeof record.project === 'string' ? record.project.trim() : '';
  const description = ('تحصيل من العميل' + (project ? ' - ' + project : '')).slice(0, 500);
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  return {
    ok: true,
    journal: {
      date: record.date,
      description,
      reference: '',
      lines: [
        { accountCode: cashAccountCode, debit: amount, credit: '0' },
        { accountCode: '1100', debit: '0', credit: amount }
      ]
    }
  };
}

function buildTransferJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_transfer' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_transfer_date' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_transfer_amount' };
  const fromAccount = typeof record.fromAccount === 'string' ? record.fromAccount.trim() : '';
  const toAccount = typeof record.toAccount === 'string' ? record.toAccount.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(fromAccount) || !/^[0-9A-Za-z._-]{2,30}$/.test(toAccount) || fromAccount === toAccount) return { ok: false, error: 'invalid_transfer_accounts' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  const notes = typeof record.notes === 'string' ? record.notes.trim() : '';
  return { ok: true, journal: { date: record.date, description: ('تحويل بين حسابات الخزينة والبنوك' + (notes ? ' - ' + notes : '')).slice(0, 500), reference: '', lines: [
    { accountCode: toAccount, debit: amount, credit: '0' },
    { accountCode: fromAccount, debit: '0', credit: amount }
  ] } };
}

function buildPurchaseJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_purchase' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_purchase_date' };
  const qty = toQuantity(record.qty), priceCents = toCents(record.price);
  if (qty === null || priceCents === null || priceCents <= 0) return { ok: false, error: 'invalid_purchase_amount' };
  const totalCents = purchaseTotalCents(record.qty, priceCents);
  if (totalCents === null) return { ok: false, error: 'invalid_purchase_amount' };
  const debitAccountCode = typeof record.purchaseAccount === 'string' ? record.purchaseAccount.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(debitAccountCode)) return { ok: false, error: 'invalid_purchase_debit_account' };
  const payment = typeof record.payment === 'string' ? record.payment.trim() : '';
  let creditAccountCode;
  if (payment === 'آجل') creditAccountCode = '2000';
  else if (payment === 'نقدي' || payment === 'تحويل') {
    creditAccountCode = typeof record.account === 'string' ? record.account.trim() : '';
    if (!/^[0-9A-Za-z._-]{2,30}$/.test(creditAccountCode)) return { ok: false, error: 'invalid_purchase_cash_account' };
  } else return { ok: false, error: 'invalid_purchase_payment_method' };
  if (debitAccountCode === creditAccountCode) return { ok: false, error: 'invalid_purchase_accounts' };
  const item = typeof record.item === 'string' ? record.item.trim() : '';
  if (!item || item.length > 160) return { ok: false, error: 'invalid_purchase_item' };
  const supplier = typeof record.supplier === 'string' ? record.supplier.trim() : '';
  if (!supplier || supplier.length > 160) return { ok: false, error: 'invalid_purchase_supplier' };
  const invoice = typeof record.invoice === 'string' ? record.invoice.trim() : '';
  const amount = String(Math.floor(totalCents / 100)) + '.' + String(totalCents % 100).padStart(2, '0');
  return { ok: true, journal: { date: record.date, description: ('فاتورة مشتريات - ' + supplier + ' - ' + item + (invoice ? ' - ' + invoice : '')).slice(0, 500), reference: invoice.slice(0, 100), lines: [
    { accountCode: debitAccountCode, debit: amount, credit: '0' },
    { accountCode: creditAccountCode, debit: '0', credit: amount }
  ] } };
}


function buildClientCertificateJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_client_certificate' };
  if (record.status !== 'معتمد') return { ok: false, error: 'client_certificate_not_approved' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_client_certificate_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_client_certificate_date' };
  const receivable = typeof record.receivableAccount === 'string' && record.receivableAccount.trim() ? record.receivableAccount.trim() : '1100';
  const revenue = typeof record.revenueAccount === 'string' && record.revenueAccount.trim() ? record.revenueAccount.trim() : '4000';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(receivable) || !/^[0-9A-Za-z._-]{2,30}$/.test(revenue) || receivable === revenue) return { ok: false, error: 'invalid_client_certificate_accounts' };
  const client = typeof record.client === 'string' ? record.client.trim() : '';
  const project = typeof record.project === 'string' ? record.project.trim() : '';
  const number = typeof record.certificateNo === 'string' ? record.certificateNo.trim() : '';
  if (!client || client.length > 160 || !project || project.length > 160 || !number || number.length > 80) return { ok: false, error: 'invalid_client_certificate_identity' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  return { ok: true, expectedTypes: { debit: 'asset', credit: 'revenue' }, journal: { date: record.date, description: ('إثبات مستخلص عميل رقم ' + number + ' - ' + client + ' - ' + project).slice(0, 500), reference: number, lines: [{ accountCode: receivable, debit: amount, credit: '0' }, { accountCode: revenue, debit: '0', credit: amount }] } };
}
function buildSubcontractCertificateJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_subcontract_certificate' };
  if (record.status !== 'معتمد') return { ok: false, error: 'subcontract_certificate_not_approved' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_subcontract_certificate_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_subcontract_certificate_date' };
  const cost = typeof record.costAccount === 'string' && record.costAccount.trim() ? record.costAccount.trim() : '5000';
  const liability = typeof record.liabilityAccount === 'string' && record.liabilityAccount.trim() ? record.liabilityAccount.trim() : '2100';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(cost) || !/^[0-9A-Za-z._-]{2,30}$/.test(liability) || cost === liability) return { ok: false, error: 'invalid_subcontract_certificate_accounts' };
  const contractor = typeof record.contractor === 'string' ? record.contractor.trim() : '';
  const project = typeof record.project === 'string' ? record.project.trim() : '';
  const number = typeof record.certificateNo === 'string' ? record.certificateNo.trim() : '';
  if (!contractor || contractor.length > 160 || !project || project.length > 160 || !number || number.length > 80) return { ok: false, error: 'invalid_subcontract_certificate_identity' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  return { ok: true, expectedTypes: { debit: 'expense', credit: 'liability' }, journal: { date: record.date, description: ('إثبات مستخلص مقاول باطن رقم ' + number + ' - ' + contractor + ' - ' + project).slice(0, 500), reference: number, lines: [{ accountCode: cost, debit: amount, credit: '0' }, { accountCode: liability, debit: '0', credit: amount }] } };
}

function buildSubcontractorPaymentJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_subcontractor_payment' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_subcontractor_payment_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_subcontractor_payment_date' };
  const liabilityAccountCode = typeof record.liabilityAccount === 'string' ? record.liabilityAccount.trim() : '';
  const cashAccountCode = typeof record.account === 'string' ? record.account.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(liabilityAccountCode) ||
      !/^[0-9A-Za-z._-]{2,30}$/.test(cashAccountCode) || liabilityAccountCode === cashAccountCode) {
    return { ok: false, error: 'invalid_subcontractor_payment_accounts' };
  }
  const contractor = typeof record.contractor === 'string' ? record.contractor.trim() : '';
  if (!contractor || contractor.length > 160) return { ok: false, error: 'invalid_subcontractor_payment_contractor' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  const project = typeof record.project === 'string' ? record.project.trim() : '';
  const description = ('سداد مستحقات مقاول باطن - ' + contractor + (project ? ' - ' + project : '')).slice(0, 500);
  return { ok: true, journal: { date: record.date, description, reference: '', lines: [
    { accountCode: liabilityAccountCode, debit: amount, credit: '0' },
    { accountCode: cashAccountCode, debit: '0', credit: amount }
  ] } };
}

function buildSupplierPaymentJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_supplier_payment' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_supplier_payment_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_supplier_payment_date' };
  const cashAccountCode = typeof record.account === 'string' ? record.account.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(cashAccountCode) || cashAccountCode === '2000') {
    return { ok: false, error: 'invalid_supplier_payment_cash_account' };
  }
  const supplier = typeof record.supplier === 'string' ? record.supplier.trim() : '';
  if (!supplier || supplier.length > 160) return { ok: false, error: 'invalid_supplier_payment_supplier' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  const invoice = typeof record.invoice === 'string' ? record.invoice.trim() : '';
  const description = ('سداد مستحقات مورد - ' + supplier + (invoice ? ' - فاتورة ' + invoice : '')).slice(0, 500);
  return { ok: true, journal: { date: record.date, description, reference: invoice.slice(0, 100), lines: [
    { accountCode: '2000', debit: amount, credit: '0' },
    { accountCode: cashAccountCode, debit: '0', credit: amount }
  ] } };
}

function buildExpenseJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_expense' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_expense_amount' };
  if (!validDate(record.date)) return { ok: false, error: 'invalid_expense_date' };
  const expenseAccountCode = typeof record.expenseAccount === 'string' ? record.expenseAccount.trim() : '';
  const cashAccountCode = typeof record.account === 'string' ? record.account.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(expenseAccountCode) ||
      !/^[0-9A-Za-z._-]{2,30}$/.test(cashAccountCode) || expenseAccountCode === cashAccountCode) {
    return { ok: false, error: 'invalid_expense_accounts' };
  }
  const category = typeof record.category === 'string' ? record.category.trim() : '';
  const description = ('مصروف' + (category ? ' - ' + category : '')).slice(0, 500);
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  return { ok: true, journal: { date: record.date, description, reference: '', lines: [
    { accountCode: expenseAccountCode, debit: amount, credit: '0' },
    { accountCode: cashAccountCode, debit: '0', credit: amount }
  ] } };
}

function buildChequeSettlementJournal(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_cheque' };
  if (record.status !== 'تم الصرف') return { ok: false, error: 'cheque_not_settled' };
  if (record.direction !== 'وارد' && record.direction !== 'صادر') return { ok: false, error: 'invalid_cheque_direction' };
  const amountCents = toCents(record.amount);
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_cheque_amount' };
  if (!validDate(record.settlementDate)) return { ok: false, error: 'invalid_cheque_settlement_date' };
  const bankAccount = typeof record.bankAccount === 'string' ? record.bankAccount.trim() : '';
  const counterAccount = typeof record.counterAccount === 'string' ? record.counterAccount.trim() : '';
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(bankAccount) || !/^[0-9A-Za-z._-]{2,30}$/.test(counterAccount) || bankAccount === counterAccount) {
    return { ok: false, error: 'invalid_cheque_accounts' };
  }
  const number = typeof record.number === 'string' ? record.number.trim() : '';
  const party = typeof record.party === 'string' ? record.party.trim() : '';
  if (!number || number.length > 80 || !party || party.length > 160) return { ok: false, error: 'invalid_cheque_identity' };
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  const bank = record.bank ? String(record.bank).trim().slice(0, 120) : '';
  const description = (record.direction === 'وارد' ? 'تحصيل شيك وارد' : 'صرف شيك صادر') + ' رقم ' + number + ' - ' + party + (bank ? ' - ' + bank : '');
  const lines = record.direction === 'وارد'
    ? [{ accountCode: bankAccount, debit: amount, credit: '0' }, { accountCode: counterAccount, debit: '0', credit: amount }]
    : [{ accountCode: counterAccount, debit: amount, credit: '0' }, { accountCode: bankAccount, debit: '0', credit: amount }];
  return { ok: true, journal: { date: record.settlementDate, description: description.slice(0, 500), reference: number.slice(0, 100), lines }, expectedTypes: record.direction === 'وارد' ? { debit: 'asset', credit: 'asset' } : { debit: 'liability', credit: 'asset' } };
}

function buildReturnedChequeReversalJournal(record, originalLines) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_cheque' };
  if (record.status !== 'مرتد') return { ok: false, error: 'cheque_not_returned' };
  if (!validDate(record.returnDate)) return { ok: false, error: 'invalid_cheque_return_date' };
  const number = typeof record.number === 'string' ? record.number.trim() : '';
  if (!number || number.length > 80) return { ok: false, error: 'invalid_cheque_identity' };
  if (!Array.isArray(originalLines) || originalLines.length < 2 || originalLines.length > 200) return { ok: false, error: 'cheque_settlement_journal_missing' };
  const lines = [];
  for (const line of originalLines) {
    if (!line || typeof line.account_code !== 'string') return { ok: false, error: 'invalid_cheque_original_line' };
    const debit = toCents(line.debit);
    const credit = toCents(line.credit);
    if (debit === null || credit === null || (debit > 0) === (credit > 0)) return { ok: false, error: 'invalid_cheque_original_line' };
    lines.push({ accountCode: line.account_code, debit: credit === 0 ? '0' : String(Math.floor(credit / 100)) + '.' + String(credit % 100).padStart(2, '0'), credit: debit === 0 ? '0' : String(Math.floor(debit / 100)) + '.' + String(debit % 100).padStart(2, '0'), memo: ('عكس: ' + String(line.memo || '')).slice(0, 250) });
  }
  const journal = { date: record.returnDate, description: ('عكس قيد شيك مرتد رقم ' + number).slice(0, 500), reference: ('REV-' + number).slice(0, 100), lines };
  const checked = validateJournal(journal);
  if (!checked.ok) return { ok: false, error: checked.error };
  return { ok: true, journal: checked.journal };
}

function validateAccountUpdate(input, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !current || typeof current.code !== 'string') return { ok: false, error: 'invalid_account_update' };
  const hasName = Object.prototype.hasOwnProperty.call(input, 'name');
  const hasParent = Object.prototype.hasOwnProperty.call(input, 'parentCode');
  const hasActive = Object.prototype.hasOwnProperty.call(input, 'isActive');
  if (!hasName && !hasParent && !hasActive) return { ok: false, error: 'empty_account_update' };
  const name = hasName ? (typeof input.name === 'string' ? input.name.trim() : '') : current.name;
  if (name.length < 2 || name.length > 160) return { ok: false, error: 'invalid_account' };
  const parentCode = hasParent ? (input.parentCode === null || input.parentCode === '' ? null : input.parentCode) : (current.parent_code || null);
  if (parentCode !== null && (typeof parentCode !== 'string' || !/^[0-9A-Za-z._-]{2,30}$/.test(parentCode) || parentCode === current.code)) return { ok: false, error: 'invalid_parent_account' };
  if (hasActive && typeof input.isActive !== 'boolean') return { ok: false, error: 'invalid_account_active' };
  return { ok: true, account: { code: current.code, name, parentCode, isActive: hasActive ? input.isActive : current.is_active } };
}

module.exports = { ACCOUNT_TYPES, JOURNAL_SOURCE_MODULES, toCents, toBigCents, formatBigCents, validDate, validateAccount, validateAccountUpdate, validatePeriod, validateJournal, validateJournalSource, buildClientReceiptJournal, buildClientCertificateJournal, buildSubcontractCertificateJournal, buildExpenseJournal, buildSupplierPaymentJournal, buildSubcontractorPaymentJournal, buildPurchaseJournal, buildTransferJournal, buildChequeSettlementJournal, buildReturnedChequeReversalJournal, summarizeBalanceSheet, summarizeIncomeStatement };
