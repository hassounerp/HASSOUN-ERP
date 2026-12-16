'use strict';

const API_PREFIX = '/api/v1/';

function validateOrigin(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 512) throw new Error('invalid_' + label);
  let url;
  try { url = new URL(value); } catch (_) { throw new Error('invalid_' + label); }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('https_required');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('invalid_' + label);
  return url.origin;
}

function validateApiBaseUrl(value) {
  return validateOrigin(value, 'api_url');
}

function validateAppOrigin(value) {
  if (value === 'app://hassoun-erp') return value;
  return validateOrigin(value, 'app_origin');
}

function validateApiPath(value) {
  if (typeof value !== 'string' || value.length < API_PREFIX.length || value.length > 2048) throw new Error('invalid_api_path');
  if (!value.startsWith(API_PREFIX) || value.startsWith('//') || value.includes(String.fromCharCode(92)) || value.includes('#')) throw new Error('invalid_api_path');
  const rawPath = value.split('?')[0];
  if (/%2f|%5c|%2e/i.test(rawPath) || rawPath.split('/').some(part => part === '.' || part === '..')) throw new Error('invalid_api_path');
  let url;
  try { url = new URL(value, 'https://api-path.invalid'); } catch (_) { throw new Error('invalid_api_path'); }
  if (url.origin !== 'https://api-path.invalid' || !url.pathname.startsWith(API_PREFIX)) throw new Error('invalid_api_path');
  return url.pathname + url.search;
}

function extractSessionToken(headers, cookieName = 'hs_session') {
  if (!headers || typeof cookieName !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(cookieName)) return null;
  let cookies = [];
  try {
    if (typeof headers.getSetCookie === 'function') cookies = headers.getSetCookie();
    else {
      const value = typeof headers.get === 'function' ? headers.get('set-cookie') : headers['set-cookie'];
      if (value) cookies = [value];
    }
  } catch (_) { return null; }
  for (const cookie of cookies) {
    if (typeof cookie !== 'string') continue;
    const match = cookie.match(new RegExp('(?:^|;\\s*)' + cookieName + '=([A-Za-z0-9_-]{40,100})(?:;|$)'));
    if (match) return match[1];
  }
  return null;
}

function createApiTransport(options) {
  if (!options || typeof options.fetchImpl !== 'function') throw new Error('fetch_required');
  const baseUrl = validateApiBaseUrl(options.baseUrl);
  const appOrigin = validateAppOrigin(options.appOrigin);
  const getToken = options.getToken;
  const setToken = options.setToken;
  const clearToken = options.clearToken;
  if (typeof getToken !== 'function' || typeof setToken !== 'function' || typeof clearToken !== 'function') throw new Error('session_store_required');

  async function send(path, method, body, authenticated = true, extraHeaders = {}) {
    const route = validateApiPath(path);
    const headers = { Accept: 'application/json', Origin: appOrigin, ...extraHeaders };
    const token = authenticated ? await getToken() : null;
    if (authenticated && token) {
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
        await clearToken();
        throw new Error('invalid_stored_session');
      }
      headers.Authorization = 'Bearer ' + token;
    }
    const init = { method, headers, redirect: 'error' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await options.fetchImpl(new URL(route, baseUrl).toString(), init);
    if (response.status === 401 && authenticated) await clearToken();
    let data = null;
    if (response.status !== 204) {
      try { data = await response.json(); } catch (_) { data = null; }
    }
    if (!response.ok) {
      const error = new Error(data && typeof data.error === 'string' ? data.error : 'api_request_failed');
      error.status = response.status;
      throw error;
    }
    return { body: data, headers: response.headers };
  }

  return Object.freeze({
    async login(username, password) {
      if (typeof username !== 'string' || !username.trim() || username.length > 80 ||
          typeof password !== 'string' || !password || password.length > 200) throw new Error('invalid_credentials');
      const response = await send('/api/v1/auth/login', 'POST', { username: username.trim(), password }, false);
      const token = extractSessionToken(response && response.headers);
      if (!token) throw new Error('session_cookie_missing');
      await setToken(token);
      return response.body;
    },
    async request(path, method = 'GET', body, requestOptions = {}) {
      const verb = String(method).toUpperCase();
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(verb)) throw new Error('invalid_http_method');
      if (!requestOptions || typeof requestOptions !== 'object' || Array.isArray(requestOptions)) throw new Error('invalid_request_options');
      if (requestOptions.ifMatch !== undefined && (!Number.isSafeInteger(requestOptions.ifMatch) || requestOptions.ifMatch < 1)) throw new Error('invalid_if_match');
      const extraHeaders = requestOptions.ifMatch === undefined ? {} : { 'If-Match': String(requestOptions.ifMatch) };
      const response = await send(path, verb, body, true, extraHeaders);
      return response.body;
    },
    async logout() {
      try { const response = await send('/api/v1/auth/logout', 'POST', {}, true); return response.body; }
      finally { await clearToken(); }
    }
  });
}

module.exports = { validateApiBaseUrl, validateAppOrigin, validateApiPath, extractSessionToken, createApiTransport };
