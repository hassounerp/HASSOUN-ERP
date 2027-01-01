'use strict';

/* Central record synchronization primitives.
 * The renderer must load the initial snapshot before enabling writes.
 * Server versions are retained per record and sent through If-Match.
 */
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HassounCentralSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  class SyncError extends Error {
    constructor(code, status, details) {
      super(code);
      this.name = 'SyncError';
      this.code = code;
      this.status = status || 0;
      this.details = details || null;
    }
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function createCentralSync(options) {
    if (!options || typeof options.request !== 'function') throw new TypeError('request_required');
    const collections = Array.from(new Set(options.collections || []));
    if (!collections.length || collections.some(x => typeof x !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(x))) {
      throw new TypeError('valid_collections_required');
    }
    const pageSize = Number.isInteger(options.pageSize) && options.pageSize > 0 && options.pageSize <= 250 ? options.pageSize : 250;
    const makeId = options.makeId || (() => {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
      throw new SyncError('secure_uuid_unavailable');
    });
    const records = new Map(collections.map(name => [name, new Map()]));
    // Keep deletion version watermarks separately: removing a row from the visible
    // cache must not let an older, delayed page resurrect that record.
    const tombstones = new Map(collections.map(name => [name, new Map()]));
    const cursors = new Map(collections.map(name => [name, 0]));
    const inflightPulls = new Map();

    function collectionMap(name) {
      const map = records.get(name);
      if (!map) throw new SyncError('unknown_collection', 404);
      return map;
    }

    function validateRemoteRecord(item) {
      if (!isObject(item) || typeof item.id !== 'string' || !Number.isInteger(item.version) || item.version < 1 ||
          !Number.isSafeInteger(item.cursor) || item.cursor < 0 || !isObject(item.data)) {
        throw new SyncError('invalid_server_record');
      }
    }

    function applyRemote(name, item) {
      validateRemoteRecord(item);
      const map = collectionMap(name);
      const deleted = tombstones.get(name);
      // Compare against both visible records and deletion watermarks. A tombstone
      // is intentionally retained so delayed older pages cannot resurrect a row.
      const current = map.get(item.id);
      const deletedVersion = deleted.get(item.id)?.version || 0;
      const knownVersion = Math.max(current?.version || 0, deletedVersion);
      if (item.version <= knownVersion) return;
      if (item.deletedAt) {
        map.delete(item.id);
        deleted.set(item.id, {
          version: item.version,
          cursor: item.cursor,
          updatedAt: item.updatedAt || null
        });
      } else {
        deleted.delete(item.id);
        map.set(item.id, {
          id: item.id,
          data: item.data,
          version: item.version,
          cursor: item.cursor,
          updatedAt: item.updatedAt || null
        });
      }
    }

    async function pullCollection(name) {
      collectionMap(name);
      if (inflightPulls.has(name)) return inflightPulls.get(name);
      const task = (async () => {
        let cursor = cursors.get(name) || 0;
        let pages = 0;
        while (true) {
          if (++pages > 100000) throw new SyncError('sync_page_limit_exceeded');
          const path = '/api/v1/records/' + encodeURIComponent(name) +
            '?after=' + encodeURIComponent(String(cursor)) + '&limit=' + pageSize;
          const response = await options.request(path, 'GET');
          if (!isObject(response) || !Array.isArray(response.records) ||
              !Number.isSafeInteger(response.nextCursor) || response.nextCursor < cursor) {
            throw new SyncError('invalid_sync_page');
          }
          const next = response.nextCursor;
          if (response.records.length && next <= cursor) throw new SyncError('sync_cursor_did_not_advance');
          // Every returned change must belong to the requested cursor window.
          // Reject out-of-window rows before mutating the cache or advancing the cursor.
          for (const item of response.records) {
            validateRemoteRecord(item);
            if (item.cursor <= cursor || item.cursor > next) throw new SyncError('invalid_sync_page_cursor');
          }
          for (const item of response.records) applyRemote(name, item);
          cursor = next;
          cursors.set(name, cursor);
          if (response.records.length < pageSize) break;
        }
        return cursor;
      })();
      inflightPulls.set(name, task);
      try {
        return await task;
      } finally {
        if (inflightPulls.get(name) === task) inflightPulls.delete(name);
      }
    }

    async function pullAll() {
      await Promise.all(collections.map(name => pullCollection(name)));
      return snapshot();
    }

    function snapshot() {
      const out = {};
      for (const name of collections) {
        out[name] = Array.from(records.get(name).values()).map(row => ({
          ...row.data,
          _syncId: row.id
        }));
      }
      return out;
    }

    function metadata(name, id) {
      const row = collectionMap(name).get(id);
      return row ? { version: row.version, cursor: row.cursor } : null;
    }

    async function create(name, data) {
      collectionMap(name);
      if (!isObject(data)) throw new SyncError('invalid_record');
      const id = makeId();
      if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        throw new SyncError('invalid_generated_uuid');
      }
      const response = await options.request('/api/v1/records/' + encodeURIComponent(name), 'POST', { id, data });
      if (!isObject(response) || !isObject(response.record) || response.record.id !== id) throw new SyncError('invalid_create_response');
      const row = response.record;
      applyRemote(name, { ...row, cursor: Number.isSafeInteger(row.cursor) ? row.cursor : (cursors.get(name) || 0), deletedAt: row.deletedAt || null });
      return { id, record: row };
    }

    async function update(name, id, data) {
      const current = collectionMap(name).get(id);
      if (!current) throw new SyncError('record_not_found', 404);
      if (!isObject(data)) throw new SyncError('invalid_record');
      try {
        const response = await options.request('/api/v1/records/' + encodeURIComponent(name), 'POST',
          { id, data }, { ifMatch: current.version });
        if (!isObject(response) || !isObject(response.record) || response.record.id !== id) throw new SyncError('invalid_update_response');
        const row = response.record;
        applyRemote(name, { ...row, cursor: Number.isSafeInteger(row.cursor) ? row.cursor : current.cursor, deletedAt: row.deletedAt || null });
        return { id, record: row };
      } catch (error) {
        if (error && (error.status === 409 || error.code === 'version_conflict')) {
          throw new SyncError('version_conflict', 409, { id, collection: name, currentVersion: error.details?.currentVersion });
        }
        throw error;
      }
    }

    async function remove(name, id) {
      const current = collectionMap(name).get(id);
      if (!current) throw new SyncError('record_not_found', 404);
      try {
        await options.request('/api/v1/records/' + encodeURIComponent(name) + '/' + encodeURIComponent(id),
          'DELETE', undefined, { ifMatch: current.version });
        collectionMap(name).delete(id);
        // The server increments the version when it soft-deletes a record.
        // Mirror that version locally so delayed pre-delete pages cannot revive it.
        tombstones.get(name).set(id, {
          version: current.version + 1,
          cursor: current.cursor,
          updatedAt: current.updatedAt || null
        });
        return { id, deleted: true };
      } catch (error) {
        if (error && (error.status === 409 || error.code === 'version_conflict')) {
          throw new SyncError('version_conflict', 409, { id, collection: name });
        }
        throw error;
      }
    }

    return Object.freeze({
      collections: Object.freeze(collections.slice()),
      pullCollection,
      pullAll,
      snapshot,
      metadata,
      create,
      update,
      remove,
      getCursor: name => {
        if (!cursors.has(name)) throw new SyncError('unknown_collection', 404);
        return cursors.get(name);
      }
    });
  }

  return { SyncError, createCentralSync };
});


// Load the upgraded user administration after the main renderer has defined its handlers.
if (typeof window !== 'undefined' && window.document) {
  window.addEventListener('DOMContentLoaded', function loadHassounUserAdminPro() {
    var script = window.document.createElement('script');
    script.src = 'user-admin-pro.js?v=8';
    script.defer = true;
    window.document.head.appendChild(script);
  }, { once: true });
}
