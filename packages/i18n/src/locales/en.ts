/** English. The shape every other locale must match (see `Translation`). */
export const en = {
  home: {
    title: "WikiRace",
    subtitle: "Reach the target article using only in-article Wikipedia links.",
    language: "Language",
    nameLabel: "Your name",
    howtoTitle: "How to play",
    licenses: "Open-source licenses",
    howto:
      "You start on one Wikipedia article. Reach the target article using only links inside the article — in as few clicks as possible.",
  },
  modes: {
    daily: { title: "Daily Challenge", description: "One global start and target each day" },
    quick: { title: "Quick Match", description: "Race a random opponent in real time" },
    solo: {
      title: "Solo Challenge",
      description: "Race between two random real articles",
    },
    politics: {
      title: "All Currents Lead to State",
      description: "Fixed target “Politics”, free start",
    },
  },
  quick: {
    searching: "Finding an opponent…",
    found: "Opponent found!",
    timeout: "No opponent found yet.",
    keepWaiting: "Keep waiting",
    switchSolo: "Play solo instead",
    you: "You",
    opponent: "Opponent",
    win: "You won!",
    lose: "You lost",
    draw: "Draw",
  },
  play: {
    loading: "Starting your race…",
    target: "Target",
    steps: "Steps",
    finished: "You reached the target!",
    result: "{{steps}} steps · {{time}}",
    share: "Share",
    download: "Download",
    again: "Play again",
    home: "Home",
    error: "Could not start this mode. Please try again.",
    back: "← Home",
    comingSoon: "This mode is coming soon.",
    path: "Your path",
    best: "Your best",
    newBest: "New personal best!",
    beatPlayers: "Beat {{pct}}% of players by steps",
    giveUp: "Give up",
    giveUpConfirm: "Confirm?",
    gaveUpTitle: "You gave up — the target was «{{target}}»",
    ghost: "Your best",
    ghostAhead: "You're ahead",
    ghostBehind: "Catch up!",
    timeLeft: "{{time}} left",
    timeUpTitle: "Time's up — the target was «{{target}}»",
    timeUpDetail: "A game lasts at most {{minutes}} minutes, then it ends on its own.",
    // Why a click didn't move you (shown briefly under the header).
    nav: {
      missing: "That article doesn't exist on Wikipedia. Try another link.",
      notAllowed: "That link can't be followed from this page. Try another one.",
      busy: "Wikipedia didn't answer in time. Please click again.",
      offline: "Couldn't reach the server. Check your connection and click again.",
      failed: "That move didn't go through. Please click again.",
      resynced: "Your screen was a page behind, so you're now where the game has you.",
    },
    // Why a link in the article isn't clickable.
    link: {
      missing: "This article doesn't exist on Wikipedia yet, so you can't go there.",
      external: "Links outside Wikipedia don't count: only blue article links do.",
      notArticle: "Only blue article links count (not files, categories or help pages).",
    },
  },
  // Words printed on the share card. Placeholders use single braces ({pct}, {n}):
  // the card fills them in, not i18next. The steps unit follows Intl.PluralRules:
  // stepUnit for "one", stepsUnitFew / stepsUnitMany where a language has those
  // forms (Russian), stepsUnit otherwise.
  card: {
    start: "Start",
    target: "Target",
    time: "Time",
    stepUnit: "step",
    stepsUnit: "steps",
    stepsUnitFew: "steps",
    stepsUnitMany: "steps",
    beatPlayers: "Beat {pct}% of players by steps",
    skipped: "{n} more stops",
    hiddenStops: "Hidden stops: {n} (no spoilers)",
    notReached: "Not reached",
  },
  attribution: {
    prefix: "Content from Wikipedia:",
    modified: "modified for the game",
    images: "Images from Wikimedia Commons: tap one to see its author and license.",
  },
  disclaimer:
    "WikiRace is an unofficial fan project, not affiliated with or endorsed by the Wikimedia Foundation. Article text is from Wikipedia under CC BY-SA 4.0; images are from Wikimedia Commons, each under its own license.",
  titles: {
    "0": "The Oracle Who Sees the Path",
    "1": "The Strategist Who Takes No Detours",
    "2": "The Mastermind",
    "3": "The Careful Sage",
    "4": "The Steady Traveler",
    "5": "The Relentless Explorer",
    "6": "The Trailblazer",
    "7": "The Fearless Charger",
    "8": "The Unyielding Fighter",
    "9": "The Wanderer of a Thousand Pages",
  },
};

/** The translation shape: every locale has exactly these keys, all strings. */
export type Translation = typeof en;
