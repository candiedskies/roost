/** Same-origin JSON API client with CSRF and session handling. */
let csrfToken = '';

export function setCsrfToken(token) {
  csrfToken = String(token || '');
}

export function getCsrfToken() {
  return csrfToken;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body = undefined, csrf = true, signal = undefined } = {}) {
  const headers = { Accept: 'application/json' };
  const options = { method, credentials: 'same-origin', headers, signal };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  if (method !== 'GET' && method !== 'HEAD' && csrf && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  let response;
  try {
    response = await fetch(`/api/v1${path}`, options);
  } catch (networkError) {
    if (networkError?.name === 'AbortError') throw networkError;
    throw new ApiError('Roost could not reach the server. Check that it is running and try again.', { status: 0, code: 'network' });
  }
  let data = null;
  const text = await response.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!response.ok) {
    const message = data?.error || `Request failed (${response.status}).`;
    throw new ApiError(message, { status: response.status, code: data?.code || response.status, data });
  }
  return data;
}

export async function apiDownload(path) {
  const response = await fetch(`/api/v1${path}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!response.ok) {
    let data = null;
    try { data = await response.json(); } catch { /* ignore */ }
    throw new ApiError(data?.error || `Download failed (${response.status}).`, { status: response.status, code: data?.code });
  }
  return response.blob();
}
