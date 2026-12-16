'use strict';

const ACCOUNT_TYPES = new Set(['asset', 'liability', 'equity', 'revenue', 'expense']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

module.exports = { ACCOUNT_TYPES, toCents, toBigCents, formatBigCents, validDate, validateAccount, validatePeriod, validateJournal };
