import React from 'react';
import { Bot, Brain, Cpu, Paperclip, Search, Sparkles } from 'lucide-react';
import { Badge, Button } from '~/components/ui/primitives';
import type { CellManifest } from '~/lib/projects';

export default function ChatWorkbench({
  projectName,
  cell,
  onOpenSettings,
  onSwitchCanvas,
}: {
  projectName: string | null;
  cell: CellManifest | null;
  onOpenSettings: () => void;
  onSwitchCanvas: () => void;
}) {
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
            <Badge tone="muted">W6 Runner 接线前只读骨架</Badge>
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
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--bh-text-primary)]">
            <Sparkles className="h-4 w-4 text-[var(--bh-accent)]" />
            <span>对话流与模型运行环将在切片 4（W6）接通独立 Runner</span>
          </div>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--bh-text-secondary)]">
            按架构边界，Web 不内置模型请求循环、工具调度或第二套会话账本。待独立 Runner / Receptor
            定案并接线后，此处将实时承接主分支会话与 <code className="text-[12.5px]">@引用分支</code>{' '}
            的只读上下文、SSE 事件流、思考过程、多源搜索与 Subagent 委派进度。
          </p>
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
            aria-label="科研指令输入框（等待 Runner 接线）"
            placeholder="独立 Runner（W6）接入后可在此输入科研指令、@引用其他分支或挂载文件…"
            className="w-full resize-none bg-transparent text-[13.5px] text-[var(--bh-text-muted)] outline-none disabled:cursor-not-allowed"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bh-border)] pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" disabled>
                <Cpu className="h-3.5 w-3.5" /> 模型路由（W5/W6）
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
              等待 Runner 接线
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
