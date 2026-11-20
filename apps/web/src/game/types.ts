/** Article payload returned by the API article proxy (GET /api/article/...). */
export interface Article {
  pageId: number;
  revisionId: number;
  language: string;
  title: string;
  /** Sanitized, XSS-safe HTML. */
  html: string;
  /** Legal main-namespace link titles (the only legal moves). */
  links: string[];
  redirectedFrom: number | null;
}
