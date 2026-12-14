# BioHarness Research Workspace — Frontend (`ui/`)

Lightweight Vite 8 + React 18 + Radix/Shadcn + Tailwind v4 application shell per owner ruling **D-10** (2026-12-14) in [the active visualization rebuild roadmap](../docs/plans/2026-12-10-web-visualization-rebuild.md).

## Architecture

- **Application shell:** single `ui/client/` Vite app outputting `ui/client/dist` for `BIOHARNESS_WEB_STATIC_DIR`. No LibreChat monorepo packages, no donor backend/runtime, no Recoil/Jotai/Ariakit/HeadlessUI.
- **Visual system:** StyleKit Notion Light (`#f7f6f3` / `#ffffff` / `#37352f`) and Linear Dark (`#0a0a0b` / `#111113` / `#f4f4f5`) native CSS tokens (`ui/client/src/styles/tokens.css`), restrained `6px–8px` radii, accessible contrast, and `prefers-reduced-motion` support.
- **Retained verified scientific components:** `@xyflow/react` + `@dagrejs/dagre`, `ag-grid-community` + `ag-grid-react`, self-hosted Mozilla `PDF.js v6.5.438` (`client/public/pdfjs/`), read-only `Monaco`, `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `DOMPurify`, and `react-resizable-panels`.

## Build and check

```bash
cd ui
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
```

Serve `ui/client/dist` with the BioHarness FastAPI backend via `BIOHARNESS_WEB_STATIC_DIR`.
