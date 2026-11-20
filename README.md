# WikiRace

Multilingual Wikipedia link-navigation race. Players start on one Wikipedia article and race to a target article using only in-article links.

Built on Cloudflare (Workers, Durable Objects, D1, KV, R2, Queues) with a React + TypeScript frontend.

## Monorepo layout

| Path | Package | Purpose |
|---|---|---|
| `apps/web` | `@wikirace/web` | React + Vite frontend (PWA) |
| `apps/api` | `@wikirace/api` | Cloudflare Worker API + Durable Objects |
| `packages/game-core` | `@wikirace/game-core` | Pure game rules (navigation, scoring, outcome) |
| `packages/protocol` | `@wikirace/protocol` | WebSocket message types + validation |
| `packages/ui` | `@wikirace/ui` | Shared UI components |
| `packages/i18n` | `@wikirace/i18n` | Translations (zh-TW, en) |
| `packages/wikipedia` | `@wikirace/wikipedia` | Article fetch, sanitize, link extraction |
| `tests` | — | Integration & end-to-end tests |
| `docs` | — | PRD (`plsn.md`), architecture, ops |

## Prerequisites

- **Node 22** (pinned via `.node-version`; required by wrangler ≥4.165 — the global default may differ, so use `fnm use` or `fnm exec --using=22`).
- **pnpm** (via `corepack enable`).

## Getting started

```bash
corepack enable
pnpm install
pnpm ci    # typecheck + lint + test + build
```

## Development plan

Execution is driven by `plan.md` (loop-executable task list derived from the PRD in `docs/plsn.md`).
