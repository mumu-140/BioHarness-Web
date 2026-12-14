/**
 * Same-origin HTTP boundary for BioHarness-Web BFF calls.
 * Never forwards browser requests to external hosts or donor endpoints.
 */

export class HostHttpError extends Error {
  constructor(
    readonly status: number,
    readonly data: unknown,
  ) {
    super(`BioHarness host answered HTTP ${status}`);
    this.name = 'HostHttpError';
  }
}

export async function hostFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) {
    throw new HostHttpError(403, { code: 'CROSS_ORIGIN_FORBIDDEN' });
  }
  return window.fetch(url.pathname + url.search, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
}

export async function hostGetJson<T>(path: string): Promise<T> {
  const response = await hostFetch(path, { method: 'GET' });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new HostHttpError(response.status, payload);
  }
  return (await response.json()) as T;
}
