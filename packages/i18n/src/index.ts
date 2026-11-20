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
      },
      modes: {
        daily: { title: "Daily Challenge", description: "One global start and target each day" },
        friend: {
          title: "Friend Battle",
          description: "Create a private room and race a friend across devices",
        },
        quick: { title: "Quick Match", description: "Instantly matched with an opponent" },
        solo: { title: "Solo Challenge", description: "Pick your own puzzle; record your best path" },
        politics: {
          title: "All Roads Lead to Politics",
          description: "Fixed target “Politics”, free start",
        },
      },
    },
  },
  "zh-TW": {
    translation: {
      home: {
        title: "WikiRace",
        subtitle: "從一篇維基百科文章，只靠內部連結抵達目標。",
        language: "語言",
      },
      modes: {
        daily: { title: "每日挑戰", description: "全球共同的每日起點與終點" },
        friend: { title: "好友對戰", description: "建立私人房間，與朋友跨裝置競賽" },
        quick: { title: "快速配對", description: "即時配對一位對手" },
        solo: { title: "單人挑戰", description: "自選題目，記錄最佳路徑" },
        politics: { title: "條條大路通政治", description: "固定終點「政治」，自由起點" },
      },
    },
  },
} as const;
