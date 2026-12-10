/**
 * Donor data-layer calls that BioHarness answers (not upstream code).
 *
 * Step 2 of the roadmap maps only start-up and sign-in. Everything not listed here is refused
 * by `gate.ts` as not provided, so no donor feature appears to work without a real backend.
 */
import type { TStartupConfig } from 'librechat-data-provider';
import type { HostRoute } from './gate';
import { HostHttpError, hostFetch } from './gate';
import { currentUser, resumeSession, signIn } from './session';

/** Static start-up facts: one Web account, no registration, social sign-in or donor services. */
const startupConfig: TStartupConfig = {
  appTitle: 'BioHarness',
  serverDomain: window.location.origin,
  emailLoginEnabled: true,
  registrationEnabled: false,
  socialLoginEnabled: false,
  passwordResetEnabled: false,
  passkeyLoginEnabled: false,
  discordLoginEnabled: false,
  facebookLoginEnabled: false,
  githubLoginEnabled: false,
  googleLoginEnabled: false,
  openidLoginEnabled: false,
  appleLoginEnabled: false,
  samlLoginEnabled: false,
  openidLabel: '',
  openidImageUrl: '',
  openidAutoRedirect: false,
  samlLabel: '',
  samlImageUrl: '',
  emailEnabled: false,
  allowEmailChange: false,
  allowAccountDeletion: false,
  showBirthdayIcon: false,
  helpAndFaqURL: '/',
  sharedLinksEnabled: false,
  publicSharedLinksEnabled: false,
  customFooter:
    'BioHarness Research Workspace | Interface adapted from [LibreChat v0.8.9](https://github.com/LibreChat-AI/LibreChat) (MIT)',
  /** Donor features that need LibreChat services stay switched off by the donor's own flags. */
  interface: {
    analyticsConsent: false,
    temporaryChat: false,
    parameters: false,
    presets: false,
    bookmarks: false,
    multiConvo: false,
    prompts: false,
    agents: false,
    memories: false,
    runCode: false,
    webSearch: false,
    fileSearch: false,
    fileCitations: false,
    skills: false,
    marketplace: { use: false },
    feedback: false,
    buildInfo: false,
    mascot: false,
  } as TStartupConfig['interface'],
};

const loginFields = (body: unknown): { username: string; password: string } => {
  // The donor POST calls its local username field "email". It is not an email.
  const input = (body ?? {}) as { email?: unknown; password?: unknown };
  return {
    username: typeof input.email === 'string' ? input.email : '',
    password: typeof input.password === 'string' ? input.password : '',
  };
};

export const hostRoutes: HostRoute[] = [
  { method: 'GET', path: /^\/api\/config$/, handle: async () => startupConfig },
  { method: 'POST', path: /^\/api\/auth\/login$/, handle: ({ body }) => {
    const { username, password } = loginFields(body);
    return signIn(username, password);
  } },
  { method: 'POST', path: /^\/api\/auth\/refresh$/, handle: () => resumeSession() },
  { method: 'GET', path: /^\/api\/user$/, handle: () => currentUser() },
  {
    method: 'GET',
    path: /^\/health$/,
    handle: async () => {
      const response = await hostFetch('/api/health');
      if (!response.ok) {
        throw new HostHttpError(response.status, null);
      }
      return 'OK';
    },
  },
];
