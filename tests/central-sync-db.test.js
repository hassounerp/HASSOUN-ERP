'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

test('central sync change cursors follow transaction commit order', async () => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must point to a disposable test database; production DATABASE_URL is never used by DB integration tests');
  const a = new Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : undefined });
  const b = new Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : undefined });
  const idA = randomUUID(), idB = randomUUID();
  let aOpen = false, bOpen = false;
  await Promise.all([a.connect(), b.connect()]);
  try {
    await a.query('BEGIN'); aOpen = true;
    const first = await a.query(
      "INSERT INTO hs_records(collection,record_id,payload) VALUES('clients',$1,$2::jsonb) RETURNING change_seq",
      [idA, JSON.stringify({ name: 'transaction A' })]
    );
    const seqA = BigInt(first.rows[0].change_seq);

    await b.query('BEGIN'); bOpen = true;
    let secondSettled = false;
    const secondPromise = b.query(
      "INSERT INTO hs_records(collection,record_id,payload) VALUES('clients',$1,$2::jsonb) RETURNING change_seq",
      [idB, JSON.stringify({ name: 'transaction B' })]
    ).then(result => { secondSettled = true; return result; });

    await new Promise(resolve => setTimeout(resolve, 75));
    assert.equal(secondSettled, false, 'second writer must wait for the first transaction to commit');

    await a.query('COMMIT'); aOpen = false;
    const second = await secondPromise;
    const seqB = BigInt(second.rows[0].change_seq);
    assert.ok(seqB > seqA, 'later committed transaction must receive a later sync cursor');
    await b.query('COMMIT'); bOpen = false;
  } finally {
    if (aOpen) await a.query('ROLLBACK').catch(() => {});
    if (bOpen) await b.query('ROLLBACK').catch(() => {});
    await a.query("DELETE FROM hs_records WHERE collection='clients' AND record_id = ANY($1::uuid[])", [[idA,idB]]).catch(() => {});
    await Promise.all([a.end(), b.end()]);
  }
});
