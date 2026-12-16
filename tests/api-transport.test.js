'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateApiBaseUrl, validateAppOrigin, validateApiPath, extractSessionToken, createApiTransport } = require('../api-transport');

test('API base URL requires HTTPS except explicit loopback development hosts', () => {
  assert.equal(validateApiBaseUrl('https://erp.example.com/'), 'https://erp.example.com');
  assert.equal(validateApiBaseUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(validateApiBaseUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  for (const value of ['http://erp.example.com', 'file:///tmp/api', 'https://user:pass@erp.example.com', 'https://erp.example.com/api', 'https://erp.example.com/?x=1', 'https://erp.example.com/#x']) {
    assert.throws(() => validateApiBaseUrl(value), undefined, value);
  }
});

test('configured application origin is a strict origin, not a URL with path or credentials', () => {
  assert.equal(validateAppOrigin('https://desktop.example.com'), 'https://desktop.example.com');
  assert.equal(validateAppOrigin('app://hassoun-erp'), 'app://hassoun-erp');
  assert.throws(() => validateAppOrigin('app://another-app'));
  assert.throws(() => validateAppOrigin('https://desktop.example.com/path'));
  assert.throws(() => validateAppOrigin('http://desktop.example.com'));
});

test('API paths cannot escape the versioned API namespace or change host', () => {
  assert.equal(validateApiPath('/api/v1/records/clients?after=0&limit=200'), '/api/v1/records/clients?after=0&limit=200');
  for (const value of ['https://evil.example/api/v1/auth/me', '//evil.example/api/v1/auth/me', '/api/v1/../admin', '/api/v1/%2e%2e/admin', '/api/v1/a%2fb', '/api/v1/a\\\\b', '/api/v1/auth/me#x', '/other/path']) {
    assert.throws(() => validateApiPath(value), undefined, value);
  }
});

test('session cookie parser accepts only a well-formed opaque token', () => {
  const token = 'A'.repeat(43);
  assert.equal(extractSessionToken({ getSetCookie: () => ['hs_session=' + token + '; Path=/api; HttpOnly'] }), token);
  assert.equal(extractSessionToken({ get: () => 'other=x, hs_session=' + token + '; HttpOnly' }), null);
  assert.equal(extractSessionToken({ get: () => 'hs_session=short; HttpOnly' }), null);
});

test('API transport stores the session outside the renderer and clears it on 401/logout', async () => {
  const token = 'B'.repeat(43);
  let saved = null;
  let cleared = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/login')) return {
      ok: true, status: 200,
      headers: { getSetCookie: () => ['hs_session=' + token + '; Path=/api; HttpOnly'] },
      json: async () => ({ user: { username: 'owner' } })
    };
    if (url.endsWith('/auth/me')) return { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) };
    return { ok: true, status: 204, json: async () => null };
  };
  const api = createApiTransport({
    baseUrl: 'https://api.example.com',
    appOrigin: 'https://desktop.example.com',
    fetchImpl,
    getToken: async () => saved,
    setToken: async value => { saved = value; },
    clearToken: async () => { saved = null; cleared++; }
  });
  const login = await api.login(' owner ', 'long-password');
  assert.equal(login.user.username, 'owner');
  assert.equal(saved, token);
  assert.equal(calls[0].init.headers.Origin, 'https://desktop.example.com');
  assert.equal(calls[0].init.redirect, 'error');
  await assert.rejects(api.request('/api/v1/auth/me'), /unauthorized/);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer ' + token);
  assert.equal(saved, null);
  assert.equal(cleared, 1);
  await api.logout();
  assert.equal(saved, null);
  assert.equal(cleared, 2);
});

test('API transport rejects unsafe methods and paths before making a request', async () => {
  let count = 0;
  const api = createApiTransport({
    baseUrl: 'https://api.example.com', appOrigin: 'https://desktop.example.com',
    fetchImpl: async () => { count++; return { ok: true, status: 204 }; },
    getToken: async () => 'C'.repeat(43), setToken: async () => {}, clearToken: async () => {}
  });
  await assert.rejects(api.request('/api/v1/auth/me', 'PUT'), /invalid_http_method/);
  await assert.rejects(api.request('/api/v1/../../secret'), /invalid_api_path/);
  assert.equal(count, 0);
});


test('API transport forwards a validated If-Match version for optimistic concurrency', async () => {
  const calls = [];
  const api = createApiTransport({
    baseUrl: 'https://api.example.com', appOrigin: 'https://desktop.example.com',
    fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, headers: {}, json: async () => ({ record: { version: 3 } }) }; },
    getToken: async () => 'D'.repeat(43), setToken: async () => {}, clearToken: async () => {}
  });
  await api.request('/api/v1/records/clients', 'POST', { id: '00000000-0000-4000-8000-000000000001', data: { name: 'Test' } }, { ifMatch: 2 });
  assert.equal(calls[0].init.headers['If-Match'], '2');
  await assert.rejects(api.request('/api/v1/records/clients', 'POST', {}, { ifMatch: 0 }), /invalid_if_match/);
  await assert.rejects(api.request('/api/v1/records/clients', 'POST', {}, { ifMatch: '2' }), /invalid_if_match/);
  assert.equal(calls.length, 1, 'invalid versions must be rejected before network access');
});
