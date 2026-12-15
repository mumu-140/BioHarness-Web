/**
 * Real BioHarness session authentication against FastAPI /api/session and /api/meta.
 * Credentials are sent over same-origin POST and exchanged for an HttpOnly cookie.
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { HostHttpError, hostFetch } from './http';

export interface ServiceMeta {
  service: string;
  account_username?: string;
  workspaces: string[];
  tools?: {
    core?: { command?: string; found?: boolean };
    'project-governance'?: { command?: string; found?: boolean };
  };
  runtime?: {
    enabled: boolean;
    model: string | null;
    module_tool_servers: string[];
  };
}

export interface AuthUser {
  id: string;
  username: string;
  service: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  meta: ServiceMeta | null;
  loading: boolean;
  error: string | null;
  signIn: (username: string, password: string) => Promise<void>;
  refresh: () => Promise<void>;
  clearLocalSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export async function readServiceMeta(): Promise<ServiceMeta> {
  const response = await hostFetch('/api/meta', { method: 'GET' });
  if (!response.ok) {
    throw new HostHttpError(response.status, await response.json().catch(() => null));
  }
  return (await response.json()) as ServiceMeta;
}

export async function postSessionLogin(username: string, password: string): Promise<void> {
  const response = await hostFetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) {
    throw new HostHttpError(response.status, await response.json().catch(() => null));
  }
}

function toAuthUser(meta: ServiceMeta): AuthUser {
  const username = meta.account_username || meta.service || 'researcher';
  return {
    id: `service:${meta.service}`,
    username,
    service: meta.service,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [meta, setMeta] = useState<ServiceMeta | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const nextMeta = await readServiceMeta();
      setMeta(nextMeta);
      setUser(toAuthUser(nextMeta));
    } catch (err) {
      setMeta(null);
      setUser(null);
      if (!(err instanceof HostHttpError && err.status === 401)) {
        setError(err instanceof Error ? err.message : '无法连接 BioHarness 服务');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback(async (username: string, password: string) => {
    setError(null);
    await postSessionLogin(username, password);
    const nextMeta = await readServiceMeta();
    setMeta(nextMeta);
    setUser(toAuthUser(nextMeta));
  }, []);

  const clearLocalSession = useCallback(() => {
    setMeta(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, meta, loading, error, signIn, refresh, clearLocalSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
