export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      method, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });
  } catch {
    throw new ApiError(navigator.onLine
      ? 'The connection failed. Try again, or reload if your Access session expired.'
      : 'You’re offline. Reconnect and try again.', 0);
  }
  if (response.status === 204) return;
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new ApiError(result?.error ?? 'Momentum couldn’t read the server response. Try again.',
      response.ok ? 0 : response.status);
  }
  return result;
}
