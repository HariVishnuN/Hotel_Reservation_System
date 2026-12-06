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

const DEFAULT_TIMEOUT_MS = 55000;

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyFetchError(err, didTimeout) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineErr = new Error('Your browser appears to be offline. Reconnect to the internet and try again.');
    offlineErr.code = 'BROWSER_OFFLINE';
    offlineErr.isNetwork = true;
    return offlineErr;
  }
  if (didTimeout || err?.name === 'AbortError') {
    const timeoutErr = new Error(
      'Server wake-up timed out after 55s. Cloud instances can take ~50s to cold-start — please retry in a moment.'
    );
    timeoutErr.code = 'GATEWAY_TIMEOUT';
    timeoutErr.isNetwork = true;
    return timeoutErr;
  }
  const reachErr = new Error(
    'Unable to reach the AetherStay Cloud API server (connection refused, sleeping instance, or CORS preflight blocked).'
  );
  reachErr.code = 'GATEWAY_UNREACHABLE';
  reachErr.isNetwork = true;
  return reachErr;
}

export async function apiRequest(
  path,
  { method = 'GET', body, token, headers: extraHeaders = {}, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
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

    const controller = new AbortController();
    let didTimeout = false;
    const timeoutHandle = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, Math.max(5000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));

    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, {
        method: upperMethod,
        headers,
        signal: controller.signal,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      clearTimeout(timeoutHandle);
      if (attempt < maxAttempts && !didTimeout && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        await waitMs(450);
        continue;
      }
      throw classifyFetchError(err, didTimeout);
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (isSafeRead && attempt < maxAttempts && [502, 503, 504].includes(response.status)) {
      await waitMs(450);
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
  const controller = new AbortController();
  let didTimeout = false;
  const timeoutHandle = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, DEFAULT_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      signal: controller.signal
    });
  } catch (err) {
    throw classifyFetchError(err, didTimeout);
  } finally {
    clearTimeout(timeoutHandle);
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json() : null;
    const normalized = extractErrorMessage(data, response.status);
    throw new Error(normalized.message || 'Unable to export report.');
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
