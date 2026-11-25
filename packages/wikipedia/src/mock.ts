import {
  type FetchLike,
  type RestPageResponse,
  type WikiHttpResponse,
  WikipediaClient,
  normalizeTitle,
} from "./client";
import { hrefToTitle } from "./links";

export interface MockPage {
  id: number;
  revisionId: number;
  title: string;
  html?: string;
  /** If set, this page is a redirect to the given canonical title. */
  redirectTo?: string;
  /** Its namespace (default 0, an article): e.g. 2 for a user page, 118 for a draft. */
  ns?: number;
  /** A disambiguation page (never offered as a title suggestion). */
  disambiguation?: boolean;
}

/**
 * A small offline Wikipedia fixture graph used by ALL tests and load tooling.
 * Never hits the network (PRD §10.4). Mutate/extend per test as needed.
 */
export const DEFAULT_FIXTURES: MockPage[] = [
  {
    id: 100,
    revisionId: 1001,
    title: "Philosophy",
    html: `<section>
      <p><a href="./Science" rel="mw:WikiLink">Science</a> and
         <a href="/wiki/Logic">Logic</a> are fields of study.</p>
      <p>See also <a href="https://example.com/ext" rel="mw:ExtLink">an external site</a>
         and <a href="./Category:Thought">a category</a>.</p>
      <p>Jump to <a href="#history">history</a>, or read
         <a href="./Science">Science</a> again.</p>
    </section>`,
  },
  {
    id: 200,
    revisionId: 2002,
    title: "Science",
    html: `<p>The study of the natural world. Rooted in
      <a href="./Philosophy">Philosophy</a>.</p>`,
  },
  {
    id: 300,
    revisionId: 3003,
    title: "Logic",
    html: `<p>The study of valid reasoning.</p>`,
  },
  {
    id: 210,
    revisionId: 2100,
    title: "Old Science",
    redirectTo: "Science",
  },
  {
    id: 900,
    revisionId: 9009,
    title: "Xss Test",
    html: `<div>
      <script>alert('xss')</script>
      <p onclick="steal()">Hello <a href="javascript:evil()">bad link</a></p>
      <iframe src="https://evil.example"></iframe>
      <img src="x" onerror="hack()">
      <a href="./Science">safe link</a>
      <style>body{display:none}</style>
    </div>`,
  },
];

function lookupKey(title: string): string {
  return normalizeTitle(title).toLowerCase();
}

function parseTitleFromUrl(url: string): string {
  const match = url.match(/\/page\/([^/]+)\/with_html/);
  if (!match) return "";
  const raw = match[1]!;
  try {
    return normalizeTitle(decodeURIComponent(raw));
  } catch {
    return normalizeTitle(raw);
  }
}

/**
 * The `prop=links` list the real API would return for a fixture's HTML: every
 * wikilink, namespaced when its title has a prefix, and always existing (the
 * fixtures don't model red links — a test that needs them builds its own).
 */
function mockLinkInfo(html: string): Array<{ ns: number; title: string; exists: boolean }> {
  const seen = new Set<string>();
  const out: Array<{ ns: number; title: string; exists: boolean }> = [];
  for (const m of html.matchAll(/href="([^"]*)"/g)) {
    const title = hrefToTitle(m[1]!);
    if (title === null || seen.has(title)) continue;
    seen.add(title);
    out.push({ ns: title.includes(":") ? 14 : 0, title, exists: true });
  }
  return out;
}

function httpResponse(status: number, data: unknown): WikiHttpResponse {
  const body = JSON.stringify(data);
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => data,
    text: async () => body,
  };
}

/** Build a `FetchLike` backed by in-memory fixtures. */
export function createMockFetch(pages: MockPage[] = DEFAULT_FIXTURES): FetchLike {
  const byTitle = new Map<string, MockPage>();
  const byId = new Map<number, MockPage>();
  for (const page of pages) {
    byTitle.set(lookupKey(page.title), page);
    byId.set(page.id, page);
  }

  return async (url: string): Promise<WikiHttpResponse> => {
    // Action API `parse` (variant-converted article by page id).
    if (/[?&]action=parse\b/.test(url)) {
      const pid = url.match(/[?&]pageid=(\d+)/);
      let page = pid ? byId.get(Number(pid[1])) : undefined;
      if (page?.redirectTo) page = byTitle.get(lookupKey(page.redirectTo)) ?? page;
      if (!page) return httpResponse(200, { error: { code: "nosuchpageid" } });
      return httpResponse(200, {
        parse: {
          title: page.title,
          pageid: page.id,
          revid: page.revisionId,
          displaytitle: page.title,
          text: page.html ?? "",
          links: mockLinkInfo(page.html ?? ""),
        },
      });
    }

    // Title search (Action API generator=prefixsearch / generator=search): titles
    // that start with the query, or (full text) contain it; redirects followed.
    const searchMatch = url.match(/[?&](gpssearch|gsrsearch)=([^&]*)/);
    if (searchMatch) {
      const query = lookupKey(decodeURIComponent(searchMatch[2]!));
      const prefix = searchMatch[1] === "gpssearch";
      const hits = pages.filter((p) => {
        const key = lookupKey(p.title);
        return (p.ns ?? 0) === 0 && (prefix ? key.startsWith(query) : key.includes(query));
      });
      const redirects: Array<{ from: string; to: string; index: number }> = [];
      const found = new Map<number, { page: MockPage; index: number }>();
      hits.forEach((hit, i) => {
        const target = hit.redirectTo !== undefined ? byTitle.get(lookupKey(hit.redirectTo)) : hit;
        if (target === undefined) return;
        if (hit.redirectTo !== undefined) redirects.push({ from: hit.title, to: target.title, index: i + 1 });
        if (!found.has(target.id)) found.set(target.id, { page: target, index: i + 1 });
      });
      const out = [...found.values()].map(({ page: p, index }) => ({
        pageid: p.id,
        ns: p.ns ?? 0,
        title: p.title,
        index,
        ...(p.disambiguation === true ? { pageprops: { disambiguation: "" } } : {}),
      }));
      return httpResponse(200, out.length === 0 ? { batchcomplete: true } : { query: { pages: out, redirects } });
    }

    // Title → page id resolution (Action API query).
    const resolveMatch = url.match(/\/w\/api\.php\?.*[?&]titles=([^&]+)/);
    if (resolveMatch) {
      const titles = decodeURIComponent(resolveMatch[1]!)
        .split("|")
        .map((t) => t.replace(/_/g, " "));
      const pages = titles.map((title) => {
        const found = byTitle.get(lookupKey(title));
        return found ? { pageid: found.id, title: found.title } : { title, missing: true };
      });
      return httpResponse(200, { query: { pages } });
    }

    // Page id → title resolution (Action API query).
    const idsMatch = url.match(/\/w\/api\.php\?.*[?&]pageids=([^&]+)/);
    if (idsMatch) {
      const ids = decodeURIComponent(idsMatch[1]!).split("|").map(Number);
      const pages = ids.map((id) => {
        const found = byId.get(id);
        return found ? { pageid: found.id, ns: found.ns ?? 0, title: found.title } : { pageid: id, missing: true };
      });
      return httpResponse(200, { query: { pages } });
    }

    const idMatch = url.match(/\/page\/by-id\/(\d+)\/with_html/);
    const page = idMatch
      ? byId.get(Number(idMatch[1]))
      : byTitle.get(lookupKey(parseTitleFromUrl(url)));
    if (!page) return httpResponse(404, { message: "Page not found" });

    const payload: RestPageResponse = page.redirectTo
      ? {
          id: page.id,
          title: page.title,
          latest: { id: page.revisionId },
          html: "",
          redirect_target: page.redirectTo,
        }
      : {
          id: page.id,
          title: page.title,
          latest: { id: page.revisionId },
          html: page.html ?? "",
        };
    return httpResponse(200, payload);
  };
}

/** Convenience: a `WikipediaClient` wired to the fixture graph. */
export function createMockClient(
  language = "en",
  pages: MockPage[] = DEFAULT_FIXTURES,
): WikipediaClient {
  return new WikipediaClient({ language, fetch: createMockFetch(pages) });
}
