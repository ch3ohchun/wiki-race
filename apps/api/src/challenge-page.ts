export interface ChallengePageData {
  title: string;
  description: string;
  imageUrl: string;
  canonicalUrl: string;
  appUrl: string;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);
}

/**
 * Server-rendered public challenge page with Open Graph / Twitter Card meta so
 * social crawlers (which don't run JS) see the preview (PRD §5.2).
 */
export function renderChallengePage(data: ChallengePageData): string {
  const title = esc(data.title);
  const description = esc(data.description);
  const image = esc(data.imageUrl);
  const url = esc(data.canonicalUrl);
  const app = esc(data.appUrl);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${image}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${image}">
</head>
<body>
<main>
<h1>${title}</h1>
<p>${description}</p>
<a href="${app}">Play WikiRace</a>
</main>
</body>
</html>`;
}
