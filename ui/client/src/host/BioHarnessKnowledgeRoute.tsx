/** Knowledge landing view. Hub read-only tool discovery is authoritative here.
 * Actual search/read actions belong to Modules/Runner; don't synthesize hits.
 */
import React, { memo, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpenText, Database, FileSearch, Layers3, RefreshCw, ShieldCheck } from 'lucide-react';
import { useBioHarnessWorkspace } from './workspace';
import { fetchHubCatalogue, knowledgeTool, toolSummaries } from './resourcePanel';

const TYPES = [
  { name: '文献与资料', description: 'Knowledge 提供授权文献的发现、检索与已登记版本阅读。', icon: BookOpenText, tools: ['knowledge_discover', 'knowledge_search', 'knowledge_read'] },
  { name: '研究记忆', description: 'Memory 管理研究过程中可复用的事实、经验和检索记录。', icon: Database, tools: ['memory_recall', 'memory_status'] },
  { name: '证据与来源', description: '科研引用需要原文证据；模块检索结果不能自动视为实验事实。', icon: ShieldCheck, tools: [] },
] as const;

const BioHarnessKnowledgeRoute = memo(function BioHarnessKnowledgeRoute() {
  const { workspace } = useBioHarnessWorkspace();
  const catalogue = useQuery({
    queryKey: ['bh', 'hub', 'catalogue', workspace],
    queryFn: () => fetchHubCatalogue(workspace!),
    enabled: Boolean(workspace),
    retry: false,
    staleTime: 30_000,
  });
  const tools = useMemo(() => toolSummaries(catalogue.data?.data.pages), [catalogue.data]);
  const knowledge = tools.filter((item) => knowledgeTool(item.name));
  const published = new Set(tools.map((item) => item.name));

  return (
    <main className="bg-surface-canvas text-text-primary h-full overflow-y-auto" data-testid="bh-knowledge-page">
      <div className="mx-auto max-w-5xl space-y-8 px-6 py-9 md:px-10 md:py-12">
        <header>
          <p className="text-text-tertiary text-[11px] font-semibold tracking-[0.2em]">BIOHARNESS / LIBRARY</p>
          <div className="mt-4 flex items-center gap-3">
            <span className="bg-surface-primary border-border-light flex h-12 w-12 items-center justify-center rounded-2xl border">
              <BookOpenText className="text-text-secondary h-6 w-6" strokeWidth={1.6} />
            </span>
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">知识库</h1>
              <p className="text-text-secondary mt-1 text-sm">文献、研究记忆与证据的统一入口</p>
            </div>
          </div>
          <p className="text-text-secondary mt-6 max-w-2xl text-sm leading-relaxed">
            知识的存储与检索属于 Modules。这里显示当前工作区公开的知识能力；文献导入、检索与阅读只有经 owner 接口连接后才可用，不创建并行知识数据库。
          </p>
        </header>

        <div className="grid gap-4 md:grid-cols-3" data-testid="bh-knowledge-sections">
          {TYPES.map(({ name, description, icon: Icon, tools: declared }) => {
            const discovered = declared.filter((tool) => published.has(tool));
            return (
              <section key={name} className="bg-surface-primary border-border-light flex min-h-48 flex-col rounded-2xl border p-5">
                <Icon className="text-text-secondary h-5 w-5" strokeWidth={1.7} />
                <h2 className="text-text-primary mt-5 text-sm font-semibold">{name}</h2>
                <p className="text-text-secondary mt-2 flex-1 text-xs leading-relaxed">{description}</p>
                <div className="text-text-tertiary mt-5 border-t border-border-light pt-3 text-[11px]">
                  {declared.length === 0 ? '随证据来源展示' :
                    catalogue.isError ? 'Hub 未接入，状态未知' :
                    catalogue.isLoading ? '正在核对模块目录…' :
                    `公开目录：${discovered.length}/${declared.length} 种能力`}
                </div>
              </section>
            );
          })}
        </div>

        <section className="bg-surface-primary border-border-light rounded-2xl border p-5" data-testid="bh-knowledge-owner">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Layers3 className="text-text-secondary h-4 w-4" />
              <h2 className="text-text-primary text-sm font-semibold">Modules 能力接线</h2>
            </div>
            <button type="button" aria-label="刷新知识模块目录" onClick={() => void catalogue.refetch()}
              className="text-text-secondary hover:bg-surface-hover flex items-center gap-2 rounded-lg border border-border-light px-3 py-2 text-xs">
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </button>
          </div>
          <div className="mt-4">
            {!workspace && <p className="text-text-tertiary text-xs">尚未选择工作区。</p>}
            {catalogue.isLoading && <p role="status" className="text-text-tertiary text-xs">正在读取 Modules Hub…</p>}
            {catalogue.isError && (
              <p role="status" className="text-text-secondary text-xs leading-relaxed">
                此工作区尚未接入可读取的 Hub 目录，不能展示检索结果。可用功能需由 Modules owner 安装、绑定并通过身份校验后开放。
              </p>
            )}
            {catalogue.data && knowledge.length === 0 && (
              <p className="text-text-tertiary text-xs">公开目录尚无 Knowledge / Memory 工具。</p>
            )}
            {knowledge.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-2">
                {knowledge.map((tool) => (
                  <li key={tool.name} className="border-border-light flex items-start gap-2.5 rounded-xl border p-3">
                    <FileSearch className="text-text-tertiary mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-text-primary break-all font-mono text-xs font-medium">{tool.name}</p>
                      <p className="text-text-tertiary mt-1 line-clamp-2 text-[11px]">{tool.description || '公开目录未提供描述'}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        <p className="text-text-tertiary text-xs leading-relaxed">
          <span className="font-semibold">当前限制：</span>
          此页不是可执行的知识检索器。正式检索、引用核验与知识写入仍需 Modules / Runner 的已授权接口；不把目录存在等同于可调用或已使用。
        </p>
      </div>
    </main>
  );
});

export default BioHarnessKnowledgeRoute;
