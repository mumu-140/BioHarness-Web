/**
 * Maps the donor's sign-in state onto BioHarness service authentication (not upstream code).
 *
 * BioHarness authenticates with a username/password and receives an HttpOnly,
 * expiring session cookie. The private service API token is never accepted as
 * a browser login credential in account mode. Donor auth keeps only a marker.
 */
import type { TUser } from 'librechat-data-provider';
import { HostHttpError, hostFetch } from './gate';

export const SESSION_MARKER = 'bioharness-cookie-session';

export type ServiceMeta = {
  service: string;
  account_username?: string;
  workspaces: string[];
  runtime: { enabled: boolean; model: string | null; module_tool_servers: string[] };
};

/** Reads the service identity; succeeds only with a valid session. */
export async function readMeta(): Promise<ServiceMeta> {
  const response = await hostFetch('/api/meta');
  if (!response.ok) {
    throw new HostHttpError(response.status, await response.json().catch(() => null));
  }
  return (await response.json()) as ServiceMeta;
}

/** The donor needs an account object; one local Web user is configured per service. */
const toUser = (meta: ServiceMeta): TUser => ({
  id: `service:${meta.service}`,
  username: meta.account_username || meta.service,
  email: '',
  name: meta.account_username || meta.service,
  avatar: '',
  role: 'USER',
  provider: 'bioharness',
  createdAt: '',
  updatedAt: '',
});

export async function currentUser(): Promise<TUser> {
  return toUser(await readMeta());
}

export async function signIn(username: string, password: string) {
  const response = await hostFetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) {
    throw new HostHttpError(response.status, await response.json().catch(() => null));
  }
  return { token: SESSION_MARKER, user: await currentUser() };
}

/** Answers the donor's silent refresh: a session exists exactly when the service says so. */
export async function resumeSession() {
  try {
    return { token: SESSION_MARKER, user: await currentUser() };
  } catch (error) {
    if (error instanceof HostHttpError && error.status === 401) {
      return {};
    }
    throw error;
  }
}
