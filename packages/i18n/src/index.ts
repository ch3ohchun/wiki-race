export const SUPPORTED_LOCALES = ["en", "zh-TW"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/**
 * UI translations. The UI locale is INDEPENDENT of the Wikipedia language a
 * player races in (that is a separate per-game parameter) — see PRD §6.1.
 */
export const resources = {
  en: {
    translation: {
      home: {
        title: "WikiRace",
        subtitle: "Reach the target article using only in-article Wikipedia links.",
        language: "Language",
        wiki: "Wikipedia",
      },
      modes: {
        daily: { title: "Daily Challenge", description: "One global start and target each day" },
        quick: { title: "Quick Match", description: "Race a random opponent in real time" },
        solo: {
          title: "Solo Challenge",
          description: "Race between two random real articles",
        },
        politics: {
          title: "All Roads Lead to Politics",
          description: "Fixed target “Politics”, free start",
        },
      },
      quick: {
        searching: "Finding an opponent…",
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
        again: "Play again",
        home: "Home",
        error: "Could not start this mode. Please try again.",
        back: "← Home",
        comingSoon: "This mode is coming soon.",
      },
    },
  },
  "zh-TW": {
    translation: {
      home: {
        title: "WikiRace",
        subtitle: "從一篇維基百科文章，只靠內部連結抵達目標。",
        language: "語言",
        wiki: "維基百科",
      },
      modes: {
        daily: { title: "每日挑戰", description: "全球共同的每日起點與終點" },
        quick: { title: "快速配對", description: "即時與隨機對手競賽" },
        solo: { title: "單人挑戰", description: "在兩篇隨機真實文章之間競賽" },
        politics: { title: "條條大路通政治", description: "固定終點「政治」，自由起點" },
      },
      quick: {
        searching: "正在尋找對手…",
        timeout: "目前還找不到對手。",
        keepWaiting: "繼續等",
        switchSolo: "改玩單人",
        you: "你",
        opponent: "對手",
        win: "你贏了！",
        lose: "你輸了",
        draw: "平手",
      },
      play: {
        loading: "正在開始你的競賽…",
        target: "目標",
        steps: "步數",
        finished: "你抵達終點了！",
        result: "{{steps}} 步 · {{time}}",
        share: "分享",
        again: "再玩一次",
        home: "回首頁",
        error: "無法開始這個模式，請再試一次。",
        back: "← 回首頁",
        comingSoon: "這個模式即將推出。",
      },
    },
  },
} as const;
