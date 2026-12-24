'use strict';
(function installBrowserBridge(root) {
  if (!root || root.hsFS) return;
  root.HassounWebMode = true;
  const base = () => root.location.origin;
  function validPath(path) { return typeof path === 'string' && path.startsWith('/api/v1/') && !path.startsWith('//') && !path.includes('\\'); }
  async function request(path, method = 'GET', body, ifMatch) {
    if (!validPath(path)) return { ok: false, status: 400, error: 'invalid_api_path' };
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (Number.isSafeInteger(ifMatch) && ifMatch > 0) headers['If-Match'] = String(ifMatch);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 12000) : null;
    try {
      const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller ? controller.signal : undefined });
      let data = null;
      if (response.status !== 204) { try { data = await response.json(); } catch (_) {} }
      return { ok: response.ok, status: response.status, data, error: data && data.error };
    } catch (_) { return { ok: false, status: 0, error: 'network_error' }; }
    finally { if (timeout) clearTimeout(timeout); }
  }
  root.hsFS = Object.freeze({
    apiConfigGet: async () => ({ ok: true, configured: true, baseUrl: base() }),
    apiConfigSet: async value => { try { const url = new URL(value || base(), base()); return url.origin === base() && (url.protocol === 'https:' || url.hostname === 'localhost') ? { ok: true, baseUrl: base() } : { ok: false, error: 'invalid_api_url' }; } catch (_) { return { ok: false, error: 'invalid_api_url' }; } },
    apiLogin: async credentials => { const result = await request('/api/v1/auth/login', 'POST', credentials); return result.ok ? { ok: true, user: result.data && result.data.user } : { ok: false, error: result.status === 401 ? 'invalid_credentials' : (result.error || 'central_connection_failed'), status: result.status }; },
    apiRequest: async options => { if (!options || typeof options !== 'object') return { ok: false, status: 400, error: 'invalid_request' }; return request(options.path, options.method || 'GET', options.body, options.ifMatch); },
    apiLogout: async () => { const result = await request('/api/v1/auth/logout', 'POST', {}); return { ok: result.ok, status: result.status }; },
    backup: async () => ({ ok: false, error: 'desktop_only' }), backupSync: () => false,
    latest: async () => null, openFolder: async () => false, loadSync: () => null, persistSync: () => false,
    encStatus: async () => ({ available: false }), setEncPass: async () => ({ ok: false, error: 'desktop_only' }), latestInfo: async () => null, restoreEnc: async () => ({ ok: false, error: 'desktop_only' })
  });
  if (root.location.protocol === 'https:' && 'serviceWorker' in navigator) root.addEventListener('load', () => navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(error => console.warn('PWA worker registration failed', error)));
})(typeof window !== 'undefined' ? window : null);
