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
        solo: {
          title: "Solo Challenge",
          description: "Race between two random real articles",
        },
        politics: {
          title: "All Roads Lead to Politics",
          description: "Fixed target “Politics”, free start",
        },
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
        solo: { title: "單人挑戰", description: "在兩篇隨機真實文章之間競賽" },
        politics: { title: "條條大路通政治", description: "固定終點「政治」，自由起點" },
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
