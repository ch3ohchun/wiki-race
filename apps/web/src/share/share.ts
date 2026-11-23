export interface ShareContent {
  title: string;
  text: string;
  url: string;
}

interface ShareNavigator {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
}

/**
 * Share a challenge. Uses the Web Share API when available; otherwise (or if the
 * user cancels) falls back to copying the text + link to the clipboard (PRD §5.2).
 * "unavailable": neither worked (no clipboard, or it refused), so nothing was
 * copied and the caller should show the link to copy by hand.
 */
export async function shareChallenge(
  content: ShareContent,
  nav: ShareNavigator = navigator,
): Promise<"shared" | "copied" | "unavailable"> {
  if (typeof nav.share === "function") {
    try {
      await nav.share({ title: content.title, text: content.text, url: content.url });
      return "shared";
    } catch {
      // user cancelled or share failed → fall back to copy
    }
  }
  if (!nav.clipboard?.writeText) return "unavailable";
  try {
    await nav.clipboard.writeText(`${content.text} ${content.url}`);
    return "copied";
  } catch {
    return "unavailable";
  }
}

/** Append anonymized campaign/referral params (no user-identifying data). */
export function withReferral(url: string, source: string): string {
  const u = new URL(url);
  u.searchParams.set("utm_source", source);
  u.searchParams.set("utm_medium", "share");
  u.searchParams.set("utm_campaign", "daily");
  return u.toString();
}

/** Trigger a browser download of a data: URL (e.g. a generated PNG card). */
export function downloadDataUrl(dataUrl: string, filename: string, doc: Document = document): void {
  const anchor = doc.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename;
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
