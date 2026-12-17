/**
 * Restricted scientific Markdown renderer (roadmap §2.3 & AGENTS.md).
 *
 * Reuses pinned `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex`.
 * Never enables raw HTML (`rehype-raw`) or executable artifact directives:
 * model and tool outputs are untrusted content and render safely verbatim.
 */
import React, { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { cn } from '~/lib/cn';

const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function sanitizeMarkdownUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  // Allow relative fragment links only; reject javascript:, data:, file:, vbscript:, etc.
  if (trimmed.startsWith('#')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (ALLOWED_LINK_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

export interface SafeMarkdownProps {
  content: string;
  className?: string;
}

const SafeMarkdown = memo(function SafeMarkdown({ content, className }: SafeMarkdownProps) {
  return (
    <div
      className={cn(
        'bh-markdown min-w-0 break-words text-[13.5px] leading-[1.65] text-[var(--bh-text-primary)]',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={sanitizeMarkdownUrl}
        components={{
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          h1: ({ children }) => (
            <h1 className="mt-4 mb-2 text-[17px] font-semibold tracking-tight text-[var(--bh-text-primary)] first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3.5 mb-1.5 text-[15.5px] font-semibold tracking-tight text-[var(--bh-text-primary)] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 mb-1 text-[14px] font-semibold text-[var(--bh-text-primary)] first:mt-0">
              {children}
            </h3>
          ),
          ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-[var(--bh-border-strong)] pl-3 text-[var(--bh-text-secondary)]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-t border-[var(--bh-border)]" />,
          a: ({ href, children }) => {
            const safeHref = href ? sanitizeMarkdownUrl(href) : '';
            if (!safeHref) {
              return <span className="text-[var(--bh-text-secondary)] underline decoration-dotted">{children}</span>;
            }
            const external = safeHref.startsWith('http://') || safeHref.startsWith('https://');
            return (
              <a
                href={safeHref}
                target={external ? '_blank' : undefined}
                rel={external ? 'noopener noreferrer' : undefined}
                className="text-[var(--bh-blue)] underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass && /language-/.test(codeClass));
            if (isBlock) {
              return (
                <code className={cn('block text-[12.5px] leading-relaxed', codeClass)}>
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded-[4px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] px-1 py-0.5 text-[12.5px] text-[var(--bh-text-primary)]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-[6px] border border-[var(--bh-border)] bg-[var(--bh-bg-app)] p-3 text-[12.5px] leading-relaxed text-[var(--bh-text-primary)]">
              {children}
            </pre>
          ),
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-[6px] border border-[var(--bh-border)]">
              <table className="w-full border-collapse text-left text-[12.5px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[var(--bh-border)] bg-[var(--bh-bg-app)] text-[var(--bh-text-secondary)]">
              {children}
            </thead>
          ),
          th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold">{children}</th>,
          td: ({ children }) => (
            <td className="border-t border-[var(--bh-border)] px-2.5 py-1.5 align-top">{children}</td>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

export default SafeMarkdown;
