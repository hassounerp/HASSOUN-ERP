'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCentralSync, SyncError } = require('../app/central-sync');

const id1 = '11111111-1111-4111-8111-111111111111';
const id2 = '22222222-2222-4222-8222-222222222222';

test('pulls paginated collections and advances per-collection cursors', async () => {
  const calls = [];
  const sync = createCentralSync({
    collections: ['clients', 'projects'], pageSize: 2,
    request: async (path) => {
      calls.push(path);
      if (path.startsWith('/api/v1/records/clients?after=0')) return {
        records: [
          { id: id1, data: { name: 'A' }, version: 1, cursor: 1 },
          { id: id2, data: { name: 'B' }, version: 2, cursor: 2 }
        ], nextCursor: 2
      };
      if (path.startsWith('/api/v1/records/clients?after=2')) return {
        records: [{ id: '33333333-3333-4333-8333-333333333333', data: { name: 'C' }, version: 1, cursor: 3 }], nextCursor: 3
      };
      return { records: [], nextCursor: 0 };
    }
  });
  const snapshot = await sync.pullAll();
  assert.equal(snapshot.clients.length, 3);
  assert.equal(snapshot.projects.length, 0);
  assert.equal(sync.getCursor('clients'), 3);
  assert.equal(calls.length, 3);
});

test('applies server tombstones without exposing deleted rows', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => ({ records: [
      { id: id1, data: { name: 'A' }, version: 1, cursor: 1 },
      { id: id1, data: {}, version: 2, cursor: 2, deletedAt: '2026-01-01T00:00:00Z' }
    ], nextCursor: 2 })
  });
  await sync.pullCollection('clients');
  assert.deepEqual(sync.snapshot().clients, []);
});

test('rejects a create response for a different record ID without caching it', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    makeId: () => id1,
    request: async () => ({
      record: { id: id2, data: { name: 'Wrong record' }, version: 1, cursor: 1 }
    })
  });

  await assert.rejects(sync.create('clients', { name: 'Expected record' }), error =>
    error instanceof SyncError && error.code === 'invalid_create_response');
  assert.deepEqual(sync.snapshot().clients, []);
});

test('rejects an update response for a different record ID without changing the cache', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method, body) => {
      if (method === 'GET') return {
        records: [{ id: id1, data: { name: 'Original' }, version: 2, cursor: 4 }],
        nextCursor: 4
      };
      return {
        record: { id: id2, data: body.data, version: 3, cursor: 5 }
      };
    }
  });

  await sync.pullCollection('clients');
  await assert.rejects(sync.update('clients', id1, { name: 'Changed' }), error =>
    error instanceof SyncError && error.code === 'invalid_update_response');
  assert.deepEqual(sync.snapshot().clients, [{ name: 'Original', _syncId: id1 }]);
  assert.deepEqual(sync.metadata('clients', id1), { version: 2, cursor: 4 });
});

test('creates UUID-backed records and tracks the server version', async () => {
  let sent;
  const sync = createCentralSync({
    collections: ['clients'], makeId: () => id1,
    request: async (path, method, body) => {
      sent = { path, method, body };
      return { record: { id: body.id, data: body.data, version: 1 } };
    }
  });
  const result = await sync.create('clients', { name: 'A' });
  assert.equal(sent.method, 'POST');
  assert.equal(sent.body.id, id1);
  assert.equal(result.id, id1);
  assert.equal(sync.metadata('clients', id1).version, 1);
  assert.equal(sync.snapshot().clients[0]._syncId, id1);
});

test('updates with If-Match and replaces cached version', async () => {
  let requestOptions;
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method, body, opts) => {
      if (method === 'GET') return {
        records: [{ id: id1, data: { name: 'A' }, version: 4, cursor: 8 }],
        nextCursor: 8
      };
      requestOptions = opts;
      return { record: { id: id1, data: body.data, version: 5 } };
    }
  });
  await sync.pullCollection('clients');
  await sync.update('clients', id1, { name: 'B' });
  assert.deepEqual(requestOptions, { ifMatch: 4 });
  assert.equal(sync.metadata('clients', id1).version, 5);
  assert.equal(sync.snapshot().clients[0].name, 'B');
});

test('reports version conflicts without overwriting the cached record', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method, body, opts) => {
      if (method === 'GET') return { records: [{ id: id1, data: { name: 'A' }, version: 2, cursor: 4 }], nextCursor: 4 };
      const error = new Error('version_conflict');
      error.status = 409;
      throw error;
    }
  });
  await sync.pullCollection('clients');
  await assert.rejects(sync.update('clients', id1, { name: 'B' }), e =>
    e instanceof SyncError && e.code === 'version_conflict' && e.status === 409);
  assert.equal(sync.snapshot().clients[0].name, 'A');
});

test('deletes using the current version and removes the row from cache', async () => {
  let requestOptions;
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method, body, opts) => {
      if (method === 'GET') return { records: [{ id: id1, data: { name: 'A' }, version: 3, cursor: 9 }], nextCursor: 9 };
      requestOptions = opts;
      return null;
    }
  });
  await sync.pullCollection('clients');
  await sync.remove('clients', id1);
  assert.deepEqual(requestOptions, { ifMatch: 3 });
  assert.deepEqual(sync.snapshot().clients, []);
});

test('delete watermark uses the incremented server version', async () => {
  let phase = 0;
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method) => {
      if (method === 'GET') {
        phase++;
        if (phase === 1) return {
          records: [{ id: id1, data: { name: 'Before delete' }, version: 6, cursor: 12 }],
          nextCursor: 12
        };
        // A delayed pre-delete update must not supersede the server's delete version 7.
        return {
          records: [{ id: id1, data: { name: 'Delayed update' }, version: 7, cursor: 13 }],
          nextCursor: 13
        };
      }
      if (method === 'DELETE') return null;
      throw new Error('unexpected_request');
    }
  });

  await sync.pullCollection('clients');
  await sync.remove('clients', id1);
  await sync.pullCollection('clients');
  assert.deepEqual(sync.snapshot().clients, []);
});

test('reports delete version conflicts without removing the cached record', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method) => {
      if (method === 'GET') return {
        records: [{ id: id1, data: { name: 'Protected client' }, version: 6, cursor: 12 }],
        nextCursor: 12
      };
      const error = new Error('version_conflict');
      error.status = 409;
      throw error;
    }
  });

  await sync.pullCollection('clients');
  await assert.rejects(sync.remove('clients', id1), error =>
    error instanceof SyncError && error.code === 'version_conflict' && error.status === 409);
  assert.deepEqual(sync.snapshot().clients, [
    { name: 'Protected client', _syncId: id1 }
  ]);
  assert.deepEqual(sync.metadata('clients', id1), { version: 6, cursor: 12 });
});

test('does not partially apply a page containing a malformed record', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => ({
      records: [
        { id: id1, data: { name: 'Valid first row' }, version: 1, cursor: 1 },
        { id: id2, data: null, version: 1, cursor: 2 }
      ],
      nextCursor: 2
    })
  });

  await assert.rejects(sync.pullCollection('clients'), error => error.code === 'invalid_server_record');
  assert.deepEqual(sync.snapshot().clients, []);
  assert.equal(sync.getCursor('clients'), 0);
});

test('rejects records outside the requested cursor window without applying the page', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => ({
      records: [
        { id: id1, data: { name: 'Valid row' }, version: 1, cursor: 4 },
        { id: id2, data: { name: 'Out of window' }, version: 1, cursor: 11 }
      ],
      nextCursor: 10
    })
  });

  await assert.rejects(sync.pullCollection('clients'), error =>
    error instanceof SyncError && error.code === 'invalid_sync_page_cursor');
  assert.deepEqual(sync.snapshot().clients, []);
  assert.equal(sync.getCursor('clients'), 0);
});

test('rejects malformed pages and cursor regressions', async () => {
  const sync = createCentralSync({ collections: ['clients'], request: async () => ({ records: [], nextCursor: -1 }) });
  await assert.rejects(sync.pullCollection('clients'), e => e.code === 'invalid_sync_page');
});


test('coalesces overlapping pulls for the same collection', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => {
      calls++;
      await gate;
      return { records: [{ id: id1, data: { name: 'A' }, version: 1, cursor: 1 }], nextCursor: 1 };
    }
  });
  const first = sync.pullCollection('clients');
  const second = sync.pullCollection('clients');
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(sync.snapshot().clients.length, 1);
  assert.equal(sync.getCursor('clients'), 1);
});

test('pullAll starts collection refreshes concurrently', async () => {
  const started = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const sync = createCentralSync({
    collections: ['clients', 'projects', 'suppliers'],
    request: async path => {
      started.push(path.split('?')[0]);
      if (started.length === 3) release();
      await gate;
      return { records: [], nextCursor: 0 };
    }
  });
  await sync.pullAll();
  assert.deepEqual(started.sort(), [
    '/api/v1/records/clients',
    '/api/v1/records/projects',
    '/api/v1/records/suppliers'
  ]);
});


test('ignores stale and duplicate versions so delayed pages cannot roll back records', async () => {
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => ({
      records: [
        { id: id1, data: { name: 'Newest' }, version: 3, cursor: 30 },
        { id: id1, data: { name: 'Stale' }, version: 2, cursor: 20 },
        { id: id1, data: {}, version: 1, cursor: 10, deletedAt: '2026-01-01T00:00:00Z' },
        { id: id1, data: { name: 'Duplicate version' }, version: 3, cursor: 31 }
      ],
      nextCursor: 31
    })
  });

  await sync.pullCollection('clients');
  assert.deepEqual(sync.snapshot().clients, [
    { name: 'Newest', _syncId: id1 }
  ]);
  assert.deepEqual(sync.metadata('clients', id1), { version: 3, cursor: 30 });
});

test('a deletion watermark prevents delayed older pages from resurrecting a record', async () => {
  let page = 0;
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => {
      page++;
      if (page === 1) return {
        records: [{ id: id1, data: {}, version: 8, cursor: 8, deletedAt: '2026-12-26T00:00:00Z' }],
        nextCursor: 8
      };
      return {
        records: [{ id: id1, data: { name: 'Stale resurrection' }, version: 7, cursor: 7 }],
        nextCursor: 9
      };
    }
  });

  await sync.pullCollection('clients');
  // Simulate a delayed page from an earlier cursor without resetting the watermark.
  await sync.pullCollection('clients');
  assert.deepEqual(sync.snapshot().clients, []);
});

test('a genuinely newer record version can supersede an older tombstone', async () => {
  let page = 0;
  const sync = createCentralSync({
    collections: ['clients'],
    request: async () => {
      page++;
      if (page === 1) return {
        records: [{ id: id1, data: {}, version: 8, cursor: 8, deletedAt: '2026-12-26T00:00:00Z' }],
        nextCursor: 8
      };
      return {
        records: [{ id: id1, data: { name: 'New record version' }, version: 9, cursor: 9 }],
        nextCursor: 9
      };
    }
  });

  await sync.pullCollection('clients');
  await sync.pullCollection('clients');
  assert.deepEqual(sync.snapshot().clients, [{ name: 'New record version', _syncId: id1 }]);
});

test('deleting locally blocks an in-flight stale pull from restoring the row', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const sync = createCentralSync({
    collections: ['clients'],
    request: async (path, method) => {
      if (method === 'DELETE') return null;
      calls++;
      if (calls === 1) return {
        records: [{ id: id1, data: { name: 'A' }, version: 5, cursor: 5 }],
        nextCursor: 5
      };
      await gate;
      return {
        records: [{ id: id1, data: { name: 'Delayed old copy' }, version: 5, cursor: 5 }],
        nextCursor: 6
      };
    }
  });

  await sync.pullCollection('clients');
  const delayedPull = sync.pullCollection('clients');
  await Promise.resolve();
  await sync.remove('clients', id1);
  release();
  await delayedPull;
  assert.deepEqual(sync.snapshot().clients, []);
});
