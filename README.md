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
| `packages/i18n` | `@wikirace/i18n` | Translations (13 languages, see below) |
| `packages/wikipedia` | `@wikirace/wikipedia` | Article fetch, sanitize, link extraction |
| `tests` | — | Integration & end-to-end tests |
| `docs` | — | PRD (`plsn.md`), architecture, ops |

## Languages

English, 繁體中文, 简体中文, 日本語, 한국어, Español, Français, Deutsch, Português, Русский,
Italiano, Tiếng Việt and Bahasa Indonesia. One choice sets both the interface language and
the Wikipedia edition players race on. The app starts in the device's language (falling back
to English) and remembers a choice made in the language menu.

To add a language:

1. Add `packages/i18n/src/locales/<code>.ts` (typed as `Translation`, so a missing key fails
   to compile), and list the code in `SUPPORTED_LOCALES`, `LOCALE_NAMES` and
   `WIKI_LANGUAGE_FOR_LOCALE` in `packages/i18n/src/index.ts`.
2. Add the Wikipedia code to `LANGUAGES` in `apps/api/scripts/gen-lang-content.mjs` and run
   it (`node apps/api/scripts/gen-lang-content.mjs`, Node 22). It rebuilds
   `apps/api/src/content-langs.ts`: the start pool, the Daily concept titles and the
   Politics target, all from English Wikipedia's interlanguage links.
3. Add the code to `SUPPORTED_WIKI_LANGUAGES` in `apps/api/src/article-proxy.ts`.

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
