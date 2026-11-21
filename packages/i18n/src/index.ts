export const SUPPORTED_LOCALES = ["en", "zh-TW", "zh-CN"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/**
 * One language choice drives both the UI locale and the Wikipedia content
 * language — English players see English Wikipedia, 繁體 players see Traditional
 * Chinese Wikipedia, 简体 players see Simplified. No second picker.
 */
export const WIKI_LANGUAGE_FOR_LOCALE: Record<string, string> = {
  en: "en",
  "zh-TW": "zh-tw",
  "zh-CN": "zh-cn",
};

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
        nameLabel: "Your name",
        howtoTitle: "How to play",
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
      },
      attribution: { prefix: "Content from Wikipedia:" },
      disclaimer:
        "WikiRace is an unofficial fan project, not affiliated with or endorsed by the Wikimedia Foundation. Article text and images are from Wikipedia, licensed under CC BY-SA 4.0.",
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
    },
  },
  "zh-TW": {
    translation: {
      home: {
        title: "WikiRace",
        subtitle: "從一篇維基百科文章，只靠內部連結抵達目標。",
        language: "語言",
        nameLabel: "你的名稱",
        howtoTitle: "怎麼玩",
        howto:
          "你會從一篇維基百科文章開始，只用文章內的連結抵達目標條目，用最少的點擊完成。",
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
        download: "下載",
        again: "再玩一次",
        home: "回首頁",
        error: "無法開始這個模式，請再試一次。",
        back: "← 回首頁",
        comingSoon: "這個模式即將推出。",
        path: "你的路徑",
        best: "你的最佳",
        newBest: "個人新紀錄！",
        beatPlayers: "步數贏過 {{pct}}% 的玩家",
        giveUp: "放棄",
        giveUpConfirm: "確定放棄？",
        gaveUpTitle: "你放棄了這一局 · 目標是「{{target}}」",
        ghost: "你的最佳",
        ghostAhead: "你領先了",
        ghostBehind: "加油追上！",
      },
      attribution: { prefix: "內容取自維基百科：" },
      disclaimer:
        "WikiRace 是非官方的愛好者專案，與維基媒體基金會無關聯，亦未獲其背書。文章文字與圖片取自維基百科，採 CC BY-SA 4.0 授權。",
      titles: {
        "0": "一眼看穿的先知",
        "1": "不走彎路的謀略家",
        "2": "運籌帷幄的軍師",
        "3": "步步為營的智者",
        "4": "穩紮穩打的旅人",
        "5": "百折不撓的探索者",
        "6": "翻山越嶺的行者",
        "7": "一往直前的勇者",
        "8": "永不放棄的鬥士",
        "9": "走遍天涯的流浪者",
      },
    },
  },
  "zh-CN": {
    translation: {
      home: {
        title: "WikiRace",
        subtitle: "从一篇维基百科文章，只靠内部链接抵达目标。",
        language: "语言",
        nameLabel: "你的名称",
        howtoTitle: "怎么玩",
        howto: "你会从一篇维基百科文章开始，只用文章内的链接抵达目标条目，用最少的点击完成。",
      },
      modes: {
        daily: { title: "每日挑战", description: "全球共同的每日起点与终点" },
        quick: { title: "快速配对", description: "即时与随机对手竞赛" },
        solo: { title: "单人挑战", description: "在两篇随机真实文章之间竞赛" },
        politics: { title: "条条大路通政治", description: "固定终点「政治」，自由起点" },
      },
      quick: {
        searching: "正在寻找对手…",
        timeout: "目前还找不到对手。",
        keepWaiting: "继续等",
        switchSolo: "改玩单人",
        you: "你",
        opponent: "对手",
        win: "你赢了！",
        lose: "你输了",
        draw: "平手",
      },
      play: {
        loading: "正在开始你的比赛…",
        target: "目标",
        steps: "步数",
        finished: "你抵达终点了！",
        result: "{{steps}} 步 · {{time}}",
        share: "分享",
        download: "下载",
        again: "再玩一次",
        home: "回首页",
        error: "无法开始这个模式，请再试一次。",
        back: "← 回首页",
        comingSoon: "这个模式即将推出。",
        path: "你的路径",
        best: "你的最佳",
        newBest: "个人新纪录！",
        beatPlayers: "步数赢过 {{pct}}% 的玩家",
        giveUp: "放弃",
        giveUpConfirm: "确定放弃？",
        gaveUpTitle: "你放弃了这一局 · 目标是「{{target}}」",
        ghost: "你的最佳",
        ghostAhead: "你领先了",
        ghostBehind: "加油追上！",
      },
      attribution: { prefix: "内容取自维基百科：" },
      disclaimer:
        "WikiRace 是非官方的爱好者项目，与维基媒体基金会无关联，亦未获其背书。文章文字与图片取自维基百科，采 CC BY-SA 4.0 授权。",
      titles: {
        "0": "一眼看穿的先知",
        "1": "不走弯路的谋略家",
        "2": "运筹帷幄的军师",
        "3": "步步为营的智者",
        "4": "稳扎稳打的旅人",
        "5": "百折不挠的探索者",
        "6": "翻山越岭的行者",
        "7": "一往直前的勇者",
        "8": "永不放弃的斗士",
        "9": "走遍天涯的流浪者",
      },
    },
  },
} as const;
