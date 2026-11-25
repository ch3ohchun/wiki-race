/** English. The shape every other locale must match (see `Translation`). */
export const en = {
  home: {
    title: "WikiRace",
    subtitle: "Reach the target article using only in-article Wikipedia links.",
    language: "Language",
    nameLabel: "Your name",
    nameHint: "Shown next to your results on the rankings. It stays in this browser.",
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
      description: "Pick a start and a target, roll the dice, or help a boat reach port",
    },
    politics: {
      title: "All Currents Lead to State",
      description: "Fixed target “Politics”, free start",
    },
    custom: { title: "Daily Twist", description: "A shared daily start, all roads to Politics" },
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
  // The Solo page: choose a race (type it, roll the dice) or take a boat from its sea.
  solo: {
    intro: "Pick a start and a target, or roll the dice for a random race.",
    start: "Start",
    target: "Target",
    placeholder: "Type an article title",
    searching: "Searching…",
    noResults: "No article by that name.",
    searchFailed: "Search isn't working right now. Please try again later.",
    rollStart: "Roll a random start",
    rollTarget: "Roll a random target",
    rollBoth: "Roll both",
    go: "Set sail",
    preparing: "Getting a race ready…",
    chooseFromList: "Pick an article from the suggestions.",
    samePage: "The start and the target must be different articles.",
    drawFailed: "The dice didn't roll. Please try again.",
    raceNew: "Nobody has raced this one yet — you'd be the first.",
    raceTried: "{{tried}} players have set out on this race; nobody has reached the target yet.",
    raceStats: "{{tried}} players have set out on this race and {{finished}} reached the target, the best in {{best}} steps.",
    showBoard: "See the top 10",
    hideBoard: "Hide the top 10",
    // The boats: races the game puts out for everyone; each docks once enough players arrive.
    sea: {
      title: "Boats at sea",
      intro: "These boats haven't made port yet. Each one docks once {{needed}} different players reach its target — help bring them in!",
      progress: "{{docked}}/{{needed}} in port",
      tried: "{{tried}} set out",
      best: "best: {{steps}} steps",
      youDocked: "You made port",
      youTried: "You tried",
      picked: "Chosen",
      tough: "Tough one",
      empty: "No boats at sea right now.",
    },
    harbor: {
      title: "Recently docked",
      crew: "Brought in by {{names}}",
    },
  },
  play: {
    loading: "Starting your race…",
    target: "Target",
    // What the target is (its article's opening sentence), under the in-game header.
    targetAbout: "About the target",
    targetSource: "From Wikipedia:",
    steps: "Steps",
    time: "Time",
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
    beatSameStart: "Beat {{pct}}% of players from the same start",
    firstFromStart: "You're the first to set out from this start!",
    rank: "Today's rank: #{{rank}} of {{total}}",
    rankBestRun: "Your best run today is the one that's ranked",
    boardTitle: "Today's top 10",
    boardTotal: "{{total}} players",
    boardYou: "You",
    boardBestRun: "best run counts",
    attempt: "try {{n}}",
    // A Solo race's board: everyone who raced the same two pages (a challenge link's race).
    raceRank: "Rank on this race: #{{rank}} of {{total}}",
    raceRankBestRun: "Your best run of this race is the one that's ranked",
    raceBoardTitle: "Top 10 on this race",
    // Solo's result: race the same two pages again, or back to the Solo page for another.
    againSame: "Race this again",
    otherRace: "Another race",
    // A boat's race: how far it is from docking.
    boatProgress: "This boat: {{docked}}/{{needed}} players have made port.",
    boatDocked: "This boat has docked — thanks for helping bring it in!",
    // Why a race named by a link (or the Solo page) won't start.
    raceError: {
      bad: "This race won't open: its link is incomplete or wrong.",
      missing: "This race won't open: one of its pages doesn't exist on Wikipedia, or isn't an article.",
      unavailable: "Wikipedia isn't answering right now. Please try again in a moment.",
    },
    // "Challenge a friend": a link to the same race, and a line about this run to send with it.
    challenge: {
      button: "Challenge a friend",
      copied: "Challenge link copied — paste it to a friend!",
      failed: "Couldn't copy it for you. Copy this link:",
      done: "WikiRace: from «{{start}}» to «{{target}}» — my result: {{result}}. Can you beat it?",
      open: "WikiRace: from «{{start}}» to «{{target}}» — I didn't make it this time. Your turn?",
      dailyDone: "Today's WikiRace Daily Challenge: from «{{start}}» to «{{target}}» — my result: {{result}}. How about you?",
      dailyOpen: "Today's WikiRace Daily Challenge: from «{{start}}» to «{{target}}». Want to play?",
    },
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
      samePage: "That link leads back to this same article on Wikipedia (it's another name for it, or one of its sections), so it doesn't count as a move. Try another link.",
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
    attempt: "try {n}",
    notReached: "Not reached",
  },
  attribution: {
    prefix: "Content from Wikipedia:",
    modified: "modified for the game",
    images: "Images from Wikimedia Commons: tap one to see its author and license.",
  },
  // The animated how-to-play guide. Its example race (example.*) goes from a page
  // about sailing ships, via Trade, to Politics; the scene captions explain each step.
  guide: {
    open: "How to play",
    title: "How to play",
    watch: "Watch how it works",
    close: "Close",
    next: "Next",
    back: "Back",
    pause: "Pause",
    resume: "Play",
    done: "Got it, let's race!",
    page: "Page {{n}} of {{total}}",
    startTag: "Start",
    arrived: "Arrived!",
    example: {
      start: "Sailing ship",
      wind: "Wind",
      trade: "Trade",
      market: "Market",
      target: "Politics",
    },
    scene: {
      target: {
        title: "Know where you're headed",
        body:
          "Every race starts on a Wikipedia article. The article you have to reach stays at the top of the screen.",
      },
      tap: {
        title: "Tap blue links to move",
        body:
          "Only the blue links in the article work. Each tap takes you to that article and counts as one step.",
      },
      route: {
        title: "Find a way closer",
        body: "Scroll for clues and pick the link most likely to bring you closer to the target.",
      },
      win: {
        title: "Reach the target to finish",
        body: "Land on the target article and you're done. Fewer steps and less time are better.",
      },
    },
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
