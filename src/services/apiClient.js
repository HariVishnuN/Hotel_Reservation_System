const rawApiBase = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const API_BASE = rawApiBase.endsWith('/api') ? rawApiBase.slice(0, -4) : rawApiBase;

function getStoredToken() {
  return localStorage.getItem('aetherstay_token') || '';
}

export function getApiBaseUrl() {
  return API_BASE || '/api (local proxy)';
}

export function extractErrorMessage(data, fallbackStatus) {
  if (data?.error && typeof data.error === 'object') {
    return {
      code: data.error.code || 'API_ERROR',
      message: data.error.message || `Request failed with status ${fallbackStatus}`,
      details: data.error.details || null
    };
  }
  if (typeof data?.error === 'string') {
    return {
      code: data.code || 'API_ERROR',
      message: data.error,
      details: data.details || null
    };
  }
  return {
    code: data?.code || 'API_ERROR',
    message: `Request failed with status ${fallbackStatus}`,
    details: data?.details || null
  };
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiRequest(path, { method = 'GET', body, token, headers: extraHeaders = {} } = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isSafeRead = upperMethod === 'GET' || upperMethod === 'HEAD';
  const maxAttempts = isSafeRead ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const headers = { ...extraHeaders };
    const authToken = token ?? getStoredToken();
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, {
        method: upperMethod,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch {
      if (attempt < maxAttempts) {
        await waitMs(350);
        continue;
      }
      const netErr = new Error('Network unavailable. Check your connection and retry.');
      netErr.code = 'NETWORK_ERROR';
      netErr.isNetwork = true;
      throw netErr;
    }

    if (isSafeRead && attempt < maxAttempts && [502, 503, 504].includes(response.status)) {
      await waitMs(350);
      continue;
    }

    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json() : await response.text();

    if (!response.ok) {
      const normalized = extractErrorMessage(data, response.status);
      if (
        response.status === 401 &&
        !path.startsWith('/api/auth/login') &&
        !path.startsWith('/api/auth/signup') &&
        typeof window !== 'undefined'
      ) {
        window.dispatchEvent(new CustomEvent('aetherstay:unauthorized', { detail: normalized }));
      }
      const error = new Error(normalized.message);
      error.status = response.status;
      error.code = normalized.code;
      error.details = normalized.details;
      throw error;
    }

    return data;
  }
}

export async function downloadReportFile(path, filename) {
  const authToken = getStoredToken();
  const response = await fetch(`${API_BASE}${path}`, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {}
  });
  if (!response.ok) {
    throw new Error('Unable to export report.');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
