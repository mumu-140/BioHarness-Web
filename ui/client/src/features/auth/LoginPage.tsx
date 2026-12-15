import React, { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Lock, Moon, Sun } from 'lucide-react';
import { Button, Input, Spinner } from '~/components/ui/primitives';
import { useAuth } from '~/lib/auth';
import { HostHttpError } from '~/lib/http';
import { useTheme } from '~/lib/theme';

export default function LoginPage() {
  const { user, loading, signIn } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--bh-bg-app)] text-[var(--bh-text-secondary)]">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  if (user) {
    const from = (location.state as { from?: string } | null)?.from || '/p';
    return <Navigate to={from} replace />;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await signIn(username.trim(), password);
      const from = (location.state as { from?: string } | null)?.from || '/p';
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof HostHttpError) {
        const detail = err.data as { detail?: { message?: string } } | null;
        setErrorMessage(
          detail?.detail?.message ||
            (err.status === 429 ? '登录尝试过于频繁，请稍后再试。' : '用户名或密码无效。'),
        );
      } else {
        setErrorMessage('无法连接 BioHarness 服务，请检查网络或服务状态。');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="bh-login-page"
      className="flex h-screen w-screen flex-col items-center justify-center bg-[var(--bh-bg-app)] px-4"
    >
      <div className="fixed right-4 top-4">
        <Button variant="outline" size="sm" onClick={toggleTheme}>
          {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {isDark ? '浅色模式' : '深色模式'}
        </Button>
      </div>

      <div className="w-full max-w-[380px] rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-panel)] p-6">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="grid h-7 w-7 place-items-center rounded-[6px] bg-[var(--bh-accent)] text-[14px] font-bold text-white">
            B
          </div>
          <div>
            <h1 className="text-[15.5px] font-semibold leading-tight text-[var(--bh-text-primary)]">
              BioHarness 科研工作台
            </h1>
            <p className="text-[12.5px] text-[var(--bh-text-muted)]">
              本地科研可视化与轻量 BFF 控制台
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" data-testid="bh-login-form">
          <div className="space-y-1">
            <label htmlFor="bh-login-username" className="block text-[12.5px] font-medium text-[var(--bh-text-secondary)]">
              用户名
            </label>
            <Input
              id="bh-login-username"
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="输入科研工作台账号"
              required
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="bh-login-password" className="block text-[12.5px] font-medium text-[var(--bh-text-secondary)]">
              密码
            </label>
            <Input
              id="bh-login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入账号密码"
              required
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              data-testid="bh-login-error"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--bh-red-soft)] bg-[var(--bh-red-soft)] px-3 py-2 text-[12.5px] text-[var(--bh-red)]"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={submitting}
            data-testid="bh-login-submit"
          >
            {submitting ? <Spinner className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {submitting ? '正在验证…' : '登录工作台'}
          </Button>
        </form>

        <p className="mt-4 text-[12px] leading-relaxed text-[var(--bh-text-muted)]">
          普通浏览器会话仅使用 HttpOnly Cookie 认证，不接受私密服务令牌，不授予宿主机管理写权限（D-9）。
        </p>
      </div>
    </div>
  );
}
