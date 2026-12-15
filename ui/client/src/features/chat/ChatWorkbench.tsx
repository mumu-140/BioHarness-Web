import React from 'react';
import { Bot, Brain, Cpu, Paperclip, RefreshCw, Search, Sparkles } from 'lucide-react';
import { Badge, Button, Spinner } from '~/components/ui/primitives';
import type { CellManifest } from '~/lib/projects';
import type { OwnerHealthState, RunnerInfoData } from '~/lib/resourcePanel';

export default function ChatWorkbench({
  projectName,
  cell,
  runnerState = 'unconfigured',
  runnerInfo = null,
  onRefreshRunner,
  onOpenSettings,
  onSwitchCanvas,
}: {
  projectName: string | null;
  cell: CellManifest | null;
  runnerState?: OwnerHealthState;
  runnerInfo?: RunnerInfoData | null;
  onRefreshRunner?: () => void;
  onOpenSettings: () => void;
  onSwitchCanvas: () => void;
}) {
  const routes = runnerInfo?.routes ?? [];
  const enabledCaps = Object.entries(runnerInfo?.capabilities ?? {})
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);

  return (
    <section
      data-testid="bh-chat-workbench"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bh-bg-panel)]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-[var(--bh-border)] px-5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold text-[var(--bh-text-primary)]">
              {cell ? cell.name : '科研对话工作台'}
            </h2>
            {runnerState === 'connected' ? (
              <Badge tone="accent">Receptor 已连接</Badge>
            ) : runnerState === 'loading' ? (
              <Badge tone="blue">正在探测 Receptor</Badge>
            ) : runnerState === 'degraded' ? (
              <Badge tone="amber">Receptor 暂不可达</Badge>
            ) : (
              <Badge tone="muted">Receptor 未配置 / 未启动</Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-[12.5px] text-[var(--bh-text-secondary)]">
            {projectName
              ? `${projectName}${cell?.intent?.question ? ` · ${cell.intent.question}` : ''}`
              : '未绑定具体科研项目（可在左侧选择项目或进入研究画布）'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" variant="outline" onClick={onSwitchCanvas}>
            查看研究画布
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            配置中心
          </Button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col justify-center gap-4 overflow-y-auto px-6 py-8">
        <div className="rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--bh-text-primary)]">
              {runnerState === 'loading' ? (
                <Spinner className="h-4 w-4 text-[var(--bh-accent)]" />
              ) : (
                <Sparkles className="h-4 w-4 text-[var(--bh-accent)]" />
              )}
              <span>
                {runnerState === 'connected'
                  ? `已连接 BioHarness Receptor${runnerInfo?.version ? ` v${runnerInfo.version}` : ''}`
                  : runnerState === 'degraded'
                    ? '对话执行器（Receptor）探活异常'
                    : '对话执行器（Receptor）尚未配置或未启动'}
              </span>
            </div>
            {onRefreshRunner && (
              <Button
                size="sm"
                variant="outline"
                onClick={onRefreshRunner}
                data-testid="bh-chat-runner-refresh"
              >
                <RefreshCw className="h-3.5 w-3.5" /> 重新检测
              </Button>
            )}
          </div>

          {runnerState === 'connected' ? (
            <div data-testid="bh-chat-runner-connected" className="mt-3 space-y-3">
              <p className="text-[13px] leading-relaxed text-[var(--bh-text-secondary)]">
                Receptor 已通过独立只读通道完成探活（Web 仍不内置模型循环或第二账本）。交互式对话发送与 SSE 事件流将在后续会话通道开放，当前展示实时路由与能力摘要。
              </p>
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-[var(--bh-text-secondary)]">
                  可用模型路由（{routes.length}）
                </div>
                {routes.length === 0 ? (
                  <p className="text-[12px] text-[var(--bh-text-muted)]">
                    Receptor 当前未声明可用 chat 路由。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {routes.map((route, idx) => (
                      <Badge key={`${route.name ?? idx}`} tone="blue">
                        {route.name || '未命名路由'}
                        {route.model ? ` · ${route.model}` : ''}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              {enabledCaps.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {enabledCaps.map((cap) => (
                    <Badge key={cap} tone="muted">
                      {cap}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div data-testid="bh-chat-workbench-runner-unavailable">
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--bh-text-secondary)]">
                {runnerState === 'degraded'
                  ? '无法访问已配置的本地 Receptor 端点，请检查服务运行状态后重新检测。Web 不在本地伪造对话或运行模型循环。'
                  : 'Web 仅作可视化与极薄 BFF，模型循环、工具调度与会话账本归独立 Receptor 所有。待部署侧配置并启动 Receptor 后，此处将自动识别可用路由并承接科研对话流。'}
              </p>
            </div>
          )}

          {cell && (
            <div className="mt-3 rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-panel)] p-3 text-[13px]">
              <div className="font-semibold text-[var(--bh-text-primary)]">
                当前选中分支：{cell.name}
              </div>
              <div className="mt-1 text-[var(--bh-text-secondary)]">
                {cell.intent?.question || '尚未记录科学问题；可在右侧「研究实况」查看完整交接与记录。'}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--bh-border)] px-6 py-3.5">
        <div className="mx-auto max-w-[820px] rounded-[8px] border border-[var(--bh-border-strong)] bg-[var(--bh-bg-elevated)] p-3">
          <textarea
            disabled
            rows={2}
            aria-label="科研指令输入框（交互会话通道待开放）"
            placeholder={
              runnerState === 'connected'
                ? 'Receptor 已在线，交互式发送与 SSE 对话流将在后续版本开放…'
                : '配置并启动 BioHarness Receptor 后可在此发起科研对话与 @引用分支…'
            }
            className="w-full resize-none bg-transparent text-[13.5px] text-[var(--bh-text-muted)] outline-none disabled:cursor-not-allowed"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bh-border)] pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" disabled>
                <Cpu className="h-3.5 w-3.5" /> 模型路由
                {routes.length > 0 ? `（${routes.length}）` : ''}
              </Button>
              <Button size="sm" variant="outline" disabled>
                <Brain className="h-3.5 w-3.5" /> 思考强度
              </Button>
              <Button size="sm" variant="outline" disabled>
                <Search className="h-3.5 w-3.5" /> 搜索范围
              </Button>
              <Button size="sm" variant="outline" disabled>
                <Bot className="h-3.5 w-3.5" /> Subagent 协作
              </Button>
              <Button size="sm" variant="outline" disabled>
                <Paperclip className="h-3.5 w-3.5" /> 文件挂载
              </Button>
            </div>
            <Button size="sm" variant="primary" disabled>
              {runnerState === 'connected' ? '会话发送待开放' : '等待 Receptor 启动'}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
