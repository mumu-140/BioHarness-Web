/**
 * Full-width 8-tab Settings Center (Slice 1 foundation + live W1 read-only projections).
 * Strictly honors D-9 (ordinary browser sessions never see host paths or secrets)
 * and W5 boundaries (admin mutations will bind to loopback local-operator channel in Slice 3).
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Shield } from 'lucide-react';
import { Badge, Spinner } from '~/components/ui/primitives';
import { cn } from '~/lib/cn';
import {
  fetchHubCoreConfig,
  fetchHubStatus,
  fetchUiPreferences,
  projectUiPreferencesSafe,
  sanitizeBrowserDisplayData,
} from '~/lib/resourcePanel';

type SettingsTabId =
  | 'models'
  | 'modules'
  | 'projects'
  | 'core'
  | 'skills'
  | 'workflows'
  | 'tools'
  | 'knowledge';

const NAV_GROUPS: { group: string; items: { id: SettingsTabId; label: string }[] }[] = [
  {
    group: '核心运行底座',
    items: [
      { id: 'models', label: '模型与 API 路由' },
      { id: 'modules', label: '科研模块（公/私）' },
      { id: 'projects', label: '项目与扫描根' },
      { id: 'core', label: 'Core 与系统诊断' },
    ],
  },
  {
    group: '扩展能力配置（待后端开放）',
    items: [
      { id: 'skills', label: 'Skills 技能' },
      { id: 'workflows', label: 'Workflow 工作流' },
      { id: 'tools', label: '工具（MCP / CLI）' },
      { id: 'knowledge', label: '知识库与记忆' },
    ],
  },
];

export default function SettingsCenter({ workspaceName }: { workspaceName: string | null }) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('models');

  const prefsQuery = useQuery({
    queryKey: ['bh-ui-preferences'],
    queryFn: fetchUiPreferences,
    enabled: activeTab === 'projects',
  });

  const hubStatusQuery = useQuery({
    queryKey: ['bh-hub-status', workspaceName],
    queryFn: () => fetchHubStatus(workspaceName!),
    enabled: Boolean(workspaceName) && (activeTab === 'modules' || activeTab === 'tools'),
  });

  const coreConfigQuery = useQuery({
    queryKey: ['bh-hub-core-config', workspaceName],
    queryFn: () => fetchHubCoreConfig(workspaceName!),
    enabled: Boolean(workspaceName) && activeTab === 'core',
  });

  const safeHubStatus = useMemo(
    () => sanitizeBrowserDisplayData(hubStatusQuery.data?.data ?? {}),
    [hubStatusQuery.data],
  );

  const safeUiPreferences = useMemo(
    () => sanitizeBrowserDisplayData(projectUiPreferencesSafe(prefsQuery.data)),
    [prefsQuery.data],
  );

  const safeCoreConfig = useMemo(
    () => sanitizeBrowserDisplayData(coreConfigQuery.data ?? {}),
    [coreConfigQuery.data],
  );

  return (
    <div
      data-testid="bh-settings-center"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bh-bg-app)] md:grid md:grid-cols-[240px_1fr]"
    >
      <nav
        aria-label="设置中心导航"
        className="shrink-0 border-b border-[var(--bh-border)] bg-[var(--bh-bg-app)] px-3 py-2.5 md:overflow-y-auto md:border-b-0 md:border-r md:p-3"
      >
        <div className="flex flex-wrap gap-1.5 md:block md:space-y-4">
          {NAV_GROUPS.map((grp) => (
            <div key={grp.group} className="contents md:block">
              <div className="hidden px-2.5 pb-1.5 text-[11.5px] font-semibold text-[var(--bh-text-muted)] md:block">
                {grp.group}
              </div>
              <div className="contents md:block md:space-y-0.5">
                {grp.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`bh-settings-tab-${item.id}`}
                    onClick={() => setActiveTab(item.id)}
                    className={cn(
                      'inline-flex items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[12px] transition-colors duration-150 md:flex md:w-full md:py-2 md:text-[13.5px]',
                      activeTab === item.id
                        ? 'bg-[var(--bh-bg-active)] font-semibold text-[var(--bh-text-primary)]'
                        : 'text-[var(--bh-text-secondary)] hover:bg-[var(--bh-bg-hover)] hover:text-[var(--bh-text-primary)]',
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </nav>

      <section className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--bh-bg-panel)] px-4 py-4 md:px-7 md:py-6">
        <div className="mx-auto w-full max-w-[940px] space-y-5">
          <div
            data-testid="bh-operator-gate-banner"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] px-3.5 py-3 text-[13px] md:px-4"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Shield className="h-4 w-4 shrink-0 text-[var(--bh-accent)]" />
              <span className="font-semibold">普通科研会话（只读 · D-9 脱敏）</span>
              <span className="text-[var(--bh-text-secondary)]">
                写操作将在切片 3 绑定本地管理员通道（Loopback Operator）与 owner 公开 CLI。
              </span>
            </div>
            <Badge tone="muted">Read-Only</Badge>
          </div>

          {activeTab === 'models' && (
            <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold">模型与 API 路由（bioharness-model-api）</h2>
                <Badge tone="amber">W5 写路径待接入</Badge>
              </div>
              <p className="break-words text-[13px] leading-relaxed text-[var(--bh-text-secondary)]">
                将对接 <code>bioharness-model-api</code> 的多 API 路由表（支持模型拉取 <code>models.list()</code>、
                场景主模型槽位与可排序候选 Fallback 链、<code>model-route-check</code> 连通校验及 <code>stdin</code> 密钥录入）。
                界面绝不回显明文密钥，也不替代 owner 校验配置。
              </p>
            </div>
          )}

          {activeTab === 'modules' && (
            <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold">科研模块（公共 / 私人）</h2>
                <Badge tone="muted">W1 只读状态</Badge>
              </div>
              <p className="break-words text-[13px] text-[var(--bh-text-secondary)]">
                管理写操作（安装、启停、继承/覆盖配置、解绑、卸载）将在切片 3 单次直通 <code>bh-mod</code> CLI，不保留第二套队列。
              </p>
              {!workspaceName ? (
                <p className="text-[12.5px] text-[var(--bh-text-muted)]">未配置工作区名称。</p>
              ) : hubStatusQuery.isLoading ? (
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--bh-text-muted)]">
                  <Spinner className="h-3.5 w-3.5" /> 正在读取 Hub 状态…
                </div>
              ) : hubStatusQuery.isError ? (
                <p className="rounded-[6px] bg-[var(--bh-amber-soft)] p-3 text-[12.5px] text-[var(--bh-amber)]">
                  Modules Hub 状态接口当前不可用（已诚实保留未连接状态）。
                </p>
              ) : (
                <pre
                  data-testid="bh-settings-hub-status"
                  className="max-h-72 max-w-full overflow-auto rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-3 text-[12px]"
                >
                  {JSON.stringify(safeHubStatus, null, 2)}
                </pre>
              )}
            </div>
          )}

          {activeTab === 'projects' && (
            <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold">项目与扫描根目录</h2>
                <Badge tone="accent">已接通 /api/ui-preferences · D-9 脱敏</Badge>
              </div>
              <p className="break-words text-[13px] text-[var(--bh-text-secondary)]">
                普通浏览器会话按 D-9 边界仅展示扫描根目录数量与配置状态，绝不回显宿主机绝对路径。
              </p>
              {prefsQuery.isLoading ? (
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--bh-text-muted)]">
                  <Spinner className="h-3.5 w-3.5" /> 正在读取 Web UI 偏好…
                </div>
              ) : prefsQuery.isError ? (
                <p className="rounded-[6px] bg-[var(--bh-amber-soft)] p-3 text-[12.5px] text-[var(--bh-amber)]">
                  无法读取 <code>/api/ui-preferences</code>。
                </p>
              ) : (
                <pre
                  data-testid="bh-settings-ui-preferences"
                  className="max-h-64 max-w-full overflow-auto rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-3 text-[12px]"
                >
                  {JSON.stringify(safeUiPreferences, null, 2)}
                </pre>
              )}
            </div>
          )}

          {activeTab === 'core' && (
            <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold">Core 与系统诊断（只读）</h2>
                <Badge tone="muted">D-9 安全投影</Badge>
              </div>
              <p className="break-words text-[13px] text-[var(--bh-text-secondary)]">
                在 G31 / G33 开放正式配置写接口前，此处仅展示经 D-9 脱敏的安全元数据摘要与完整内容哈希。
              </p>
              {!workspaceName ? (
                <p className="text-[12.5px] text-[var(--bh-text-muted)]">未配置工作区名称。</p>
              ) : coreConfigQuery.isLoading ? (
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--bh-text-muted)]">
                  <Spinner className="h-3.5 w-3.5" /> 正在读取 Core 配置投影…
                </div>
              ) : coreConfigQuery.isError ? (
                <p className="rounded-[6px] bg-[var(--bh-amber-soft)] p-3 text-[12.5px] text-[var(--bh-amber)]">
                  Core 配置只读投影当前不可用。
                </p>
              ) : (
                <pre
                  data-testid="bh-settings-core-config"
                  className="max-h-72 max-w-full overflow-auto rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-3 text-[12px]"
                >
                  {JSON.stringify(safeCoreConfig, null, 2)}
                </pre>
              )}
            </div>
          )}

          {(activeTab === 'skills' ||
            activeTab === 'workflows' ||
            activeTab === 'tools' ||
            activeTab === 'knowledge') && (
            <div className="space-y-3 rounded-[8px] border border-[var(--bh-border)] p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold">
                  {activeTab === 'skills'
                    ? 'Skills 技能配置'
                    : activeTab === 'workflows'
                      ? 'Workflow 固定工作流'
                      : activeTab === 'tools'
                        ? '工具（MCP / CLI）配置'
                        : '知识库与研究记忆配置'}
                </h2>
                <Badge tone="amber">前端预置 · 待后端接口开放</Badge>
              </div>
              <p className="break-words text-[13px] leading-relaxed text-[var(--bh-text-secondary)]">
                已按全量定稿规格预留独立配置页签。待后端对应只读/写接口就绪后直接绑定，不在前端伪造已生效开关状态。
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
