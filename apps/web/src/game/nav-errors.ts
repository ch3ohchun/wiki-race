/**
 * The i18n key that tells the player why the server rejected their move, by the
 * server's error code (see RoomDO.handleNavigate).
 */
export function navErrorKey(code: string | undefined): string {
  switch (code) {
    case "UNRESOLVED_LINK":
      return "play.nav.missing";
    case "NAV_ILLEGAL":
    case "NAV_ILLEGAL_LINK":
      return "play.nav.notAllowed";
    // A redirect back to the page the player is on (another name for it, or a section).
    case "NAV_SAME_PAGE":
      return "play.nav.samePage";
    case "UPSTREAM_ERROR":
      return "play.nav.busy";
    default:
      return "play.nav.failed";
  }
}
