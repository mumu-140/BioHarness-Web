/** Unified workspace navigation: conversations first, Projects second.
 *
 * Reuses LibreChat's existing expandable sidebar container and the Projects
 * public BFF tree. No second chat store, device registry or scientific state.
 * The legacy conversation reader is a compatibility seam until W6 Runner reads.
 */
import React, { memo, Suspense, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpenText, ChevronDown, ChevronRight, CircleHelp, FolderKanban,
  MessageCircle, MessagesSquare, Plus, Search, Sparkles,
} from 'lucide-react';
import { Skeleton } from '@librechat/client';
import { lazyWithRecovery } from '~/lib/assets/lazy';
import useDrawerViewport from '~/hooks/Nav/useDrawerViewport';
import useSidebarToggle from '~/hooks/Nav/useSidebarToggle';
import { useBioHarnessWorkspace } from './workspace';
import { bhKeys, fetchConversations } from './bioharness';
import { projectQueries, discoverProjects } from './projects';
import BioHarnessProjectSidebar from './BioHarnessProjectSidebar';

const AccountSettings = lazyWithRecovery(() => import('~/components/Nav/AccountSettings'));

function SidebarLink({
  active, icon, label, onClick, testId, count,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  testId: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={[
        'flex w-full min-w-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500',
        active ? 'bg-surface-hover text-text-primary font-medium' :
          'text-text-secondary hover:bg-surface-hover hover:text-text-primary',
      ].join(' ')}
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {typeof count === 'number' && (
        <span className="text-text-tertiary rounded-md bg-black/5 px-1.5 py-0.5 text-[10px] tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

const BioHarnessResearchSidebar = memo(function BioHarnessResearchSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const isSmallScreen = useDrawerViewport();
  const { setSidebarOpen } = useSidebarToggle();
  const { meta, service, workspace, openConversation } = useBioHarnessWorkspace();
  const [search, setSearch] = useState('');
  const [projectsOpen, setProjectsOpen] = useState(location.pathname.startsWith('/p'));
  const runtimeEnabled = meta?.runtime?.enabled === true;
  const projectQuery = useQuery({ queryKey: projectQueries.discovery, queryFn: discoverProjects });
  const chats = useQuery({
    queryKey: bhKeys.conversations(service ?? 'service', workspace ?? ''),
    queryFn: () => fetchConversations(workspace!),
    enabled: Boolean(runtimeEnabled && workspace && service),
  });

  useEffect(() => {
    if (location.pathname.startsWith('/p')) setProjectsOpen(true);
  }, [location.pathname]);

  const filtered = useMemo(
    () => (chats.data ?? [])
      .filter((conversation) =>
        (conversation.first_message ?? conversation.id).toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      .sort((a, b) => (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? '')),
    [chats.data, search],
  );

  const go = (path: string) => {
    navigate(path);
    if (isSmallScreen) setSidebarOpen(false);
  };

  const isChat = location.pathname.startsWith('/c/');
  const isKnowledge = location.pathname.startsWith('/knowledge');

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="bh-research-sidebar">
      <header className="shrink-0 px-3 pb-3 pt-4">
        <button type="button" onClick={() => go('/c/new')} className="mb-5 flex items-center gap-2.5 px-2 text-left" aria-label="BioHarness 首页">
          <span className="flex h-8 w-8 items-center justify-center rounded-[11px] bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
            <Sparkles className="h-4 w-4" strokeWidth={1.8} />
          </span>
          <span className="text-text-primary text-[15px] font-semibold tracking-[-0.025em]">BioHarness</span>
          <span className="text-text-tertiary rounded-md border border-border-light px-1.5 py-0.5 text-[10px]">Research</span>
        </button>
        <button
          type="button"
          data-testid="bh-chat-new"
          onClick={() => go('/c/new')}
          className="bg-surface-primary text-text-primary border-border-light hover:bg-surface-hover flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-[13px] font-medium shadow-sm transition-colors"
        >
          <span className="flex items-center gap-2.5"><Plus className="h-4 w-4" /> 新对话</span>
          <span className="text-text-tertiary text-[11px]">Chat</span>
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <div className="mb-4 space-y-1" aria-label="工作区导航">
          <SidebarLink active={isChat} icon={<MessageCircle className="h-[17px] w-[17px]" />} label="对话" onClick={() => go('/c/new')} testId="bh-nav-chat" />
          <SidebarLink active={isKnowledge} icon={<BookOpenText className="h-[17px] w-[17px]" />} label="知识库" onClick={() => go('/knowledge')} testId="bh-nav-knowledge" />
        </div>

        <div className="border-border-light mb-3 border-t pt-4">
          <div className="flex items-center justify-between px-2">
            <h2 className="text-text-tertiary text-[11px] font-semibold tracking-widest">最近对话</h2>
            <MessagesSquare className="text-text-tertiary h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <label className="border-border-light bg-surface-primary text-text-secondary mt-3 flex items-center gap-2 rounded-lg border px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <input
              className="text-text-primary min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-text-tertiary"
              aria-label="搜索对话"
              placeholder="搜索对话"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="mt-2 space-y-0.5" data-testid="bh-chat-history">
            {runtimeEnabled && chats.isLoading && <p role="status" className="text-text-tertiary px-3 py-2 text-xs">读取会话中…</p>}
            {runtimeEnabled && chats.isError && <p role="alert" className="text-text-tertiary px-3 py-2 text-xs">会话服务暂不可读。</p>}
            {!runtimeEnabled && (
              <p className="text-text-tertiary px-3 py-3 text-xs leading-relaxed" data-testid="bh-chat-runner-unavailable">
                Runner 尚未接入。对话记录与消息发送暂不可用。
              </p>
            )}
            {runtimeEnabled && !chats.isLoading && !chats.isError && filtered.length === 0 && (
              <p className="text-text-tertiary px-3 py-3 text-xs">{search ? '无匹配会话' : '暂无对话'}</p>
            )}
            {runtimeEnabled && filtered.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                data-testid={`bh-convo-item-${conversation.id}`}
                aria-current={location.pathname === `/c/${conversation.id}` ? 'page' : undefined}
                onClick={() => {
                  openConversation(conversation.id);
                  if (isSmallScreen) setSidebarOpen(false);
                }}
                className={[
                  'text-text-secondary hover:bg-surface-hover hover:text-text-primary flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs',
                  location.pathname === `/c/${conversation.id}` ? 'bg-surface-hover text-text-primary' : '',
                ].join(' ')}
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0 opacity-60" />
                <span className="min-w-0 flex-1 truncate">{conversation.first_message?.trim() || '未命名对话'}</span>
              </button>
            ))}
          </div>
        </div>

        <section className="border-border-light border-t pt-3" data-testid="bh-project-group">
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="bh-projects-toggle"
              aria-expanded={projectsOpen}
              onClick={() => setProjectsOpen((value) => !value)}
              className="text-text-secondary hover:bg-surface-hover flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-semibold"
            >
              <FolderKanban className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">Projects</span>
              <span className="text-text-tertiary text-[11px] tabular-nums">
                {projectQuery.data?.projects.filter((project) => project.manifest).length ?? '—'}
              </span>
              {projectsOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          </div>
          {projectsOpen && (
            <div data-testid="bh-compact-projects" className="pb-2">
              <BioHarnessProjectSidebar embedded />
              <button
                type="button"
                className="text-text-tertiary hover:text-text-primary ml-3 flex items-center gap-1 py-2 text-[11px] hover:underline"
                onClick={() => go('/p')}
              >
                查看全部层级关系 <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}
        </section>
        <div className="text-text-tertiary mt-5 flex items-center gap-2 px-2 text-[11px]">
          <CircleHelp className="h-3.5 w-3.5" />
          Chat、Project、知识库共享工作区，不混用科学证据。
        </div>
      </div>
      <footer className="border-border-light flex shrink-0 items-center justify-between border-t px-4 py-2.5">
        <span className="text-text-tertiary text-[11px]">个人工作台</span>
        <Suspense fallback={<Skeleton className="h-8 w-8 rounded-full" />}>
          <AccountSettings collapsed />
        </Suspense>
      </footer>
    </div>
  );
});

export default BioHarnessResearchSidebar;
