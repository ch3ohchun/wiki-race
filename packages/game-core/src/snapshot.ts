/** Legal outgoing links for one article, as captured at match start (PRD §4.4). */
export interface ArticleLinks {
  readonly pageId: number;
  readonly linkedPageIds: readonly number[];
}

/**
 * Immutable per-match snapshot of the legal link graph. Navigation is only
 * valid against this snapshot, so mid-match article edits cannot change the
 * rules of a game already in progress.
 */
export class LinkSnapshot {
  private readonly adjacency: Map<number, ReadonlySet<number>>;

  constructor(articles: readonly ArticleLinks[]) {
    this.adjacency = new Map();
    for (const article of articles) {
      this.adjacency.set(article.pageId, new Set(article.linkedPageIds));
    }
  }

  /** True iff `toPageId` is a legal in-article link from `fromPageId`. */
  isLegalMove(fromPageId: number, toPageId: number): boolean {
    const links = this.adjacency.get(fromPageId);
    return links !== undefined && links.has(toPageId);
  }

  hasPage(pageId: number): boolean {
    return this.adjacency.has(pageId);
  }
}
