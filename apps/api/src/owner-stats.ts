import type { Env } from "./env";

/*
 * The owner's private player counts, at /stats/<key>: how many people played
 * and how many games, by day, mode and language. The owner's own browsers —
 * those named one of the owner's names (see ownerNames) — are counted apart,
 * so the main numbers are other people's. Besides totals, the page lists the
 * most active browsers by their public display name (never an id), so the
 * owner can spot their own devices that never got the name. A wrong key gets
 * a plain 404, so the page doesn't advertise itself. There are no accounts: a
 * player is a browser (its guest session), so one person on two devices
 * counts twice.
 */

/**
 * Committed fallback key, like the Custom Daily's (private repo; server-only,
 * never in the browser bundle). Set the STATS_KEY secret to change the link.
 */
const DEFAULT_STATS_KEY = "8a883ca929f988bf9894a3ac5bc24ee8";

export function statsKey(env: Env): string {
  return env.STATS_KEY ?? DEFAULT_STATS_KEY;
}

/** Equal-time comparison, so a wrong key can't be found out character by character. */
export function statsKeyMatches(env: Env, provided: string): boolean {
  const expected = statsKey(env);
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

/** The name the owner plays under, used when STATS_OWNER_NAMES isn't set. */
const DEFAULT_OWNER_NAMES = ["ch3ohchun"];

/**
 * ASCII-only lowercase — fold A–Z, leave everything else — to MATCH SQLite's
 * LOWER() used in `ownerIs`. JS `.toLowerCase()` folds full Unicode (É→é), which
 * SQLite does not, so a non-ASCII owner name folded in JS would never equal the
 * SQL-folded display name. Folding both the same way keeps them in agreement
 * (names differing only in a non-ASCII letter's case still can't match — an
 * inherent SQLite limit the owner avoids by configuring the exact case).
 */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** Player names whose browsers are the owner's: STATS_OWNER_NAMES, comma-separated (ASCII-case-insensitive). */
export function ownerNames(env: Env): string[] {
  const configured = (env.STATS_OWNER_NAMES ?? "")
    .split(",")
    .map((name) => asciiLower(name.trim()))
    .filter((name) => name !== "");
  return configured.length > 0 ? configured : DEFAULT_OWNER_NAMES;
}

/** Whether a (cleaned) display name is one of the owner's, by the same ASCII fold as the stats SQL. */
export function isOwnerName(env: Env, name: string): boolean {
  return ownerNames(env).includes(asciiLower(name));
}

const DAY_MS = 86_400_000;
/** Days shown in the per-day table, today included. */
const DAYS_SHOWN = 14;
/** Browsers listed as the most active. */
const ACTIVE_SHOWN = 10;

export interface Counts {
  /** Distinct browsers that played. */
  players: number;
  /** Of those, browsers that clicked at least one link (not just opened a game). */
  movers: number;
  /** Games started (each is recorded once it ends: a finish, or its time limit). */
  games: number;
  /** Games that reached the target. */
  finished: number;
}

export interface ActiveBrowser {
  /** The browser's public display name (a chosen name, or Guest####). */
  name: string;
  /** Games in the last 7 days, and how many of them finished. */
  games: number;
  finished: number;
  /** Its first and latest game ever. */
  firstAt: number;
  lastAt: number;
}

export interface OwnerStats {
  generatedAt: number;
  /** The newest game by anyone but the owner. */
  lastGameAt: number | null;
  last24h: Counts;
  last7d: Counts;
  allTime: Counts;
  /** The owner's own browsers (named one of `names`), all time; `players` counts browsers. */
  owner: Counts & { names: string[]; lastGameAt: number | null };
  /** UTC days, newest first; `newPlayers` played their first game that day. */
  days: Array<Counts & { day: string; newPlayers: number }>;
  /** The last 7 days by mode and by language, busiest first. */
  modes: Array<Counts & { mode: string }>;
  languages: Array<Counts & { language: string }>;
  /** Today's ranked finishers of the Daily and the Custom Daily, per language. */
  dailies: Array<{ kind: string; language: string; finishers: number }>;
  /** The busiest browsers of the last 7 days, the owner's left out. */
  active: ActiveBrowser[];
}

const FROM_GAMES = `FROM match_players mp
  JOIN matches m ON m.id = mp.match_id
  JOIN users u ON u.id = mp.user_id`;
const COUNTS = `COUNT(DISTINCT mp.user_id) AS players,
       COUNT(DISTINCT CASE WHEN mp.steps > 0 THEN mp.user_id END) AS movers,
       COUNT(*) AS games,
       COALESCE(SUM(CASE WHEN mp.result != 'dnf' THEN 1 ELSE 0 END), 0) AS finished`;

/** SQL: the row's player is (or isn't) the owner — their names bound as a JSON array at ?`param`. */
function ownerIs(yes: boolean, param: number): string {
  return `LOWER(u.display_name) ${yes ? "IN" : "NOT IN"} (SELECT value FROM json_each(?${param}))`;
}

/** SQL: the same counts as COUNTS, over games started since ?`param`, named with `suffix`. */
function windowCounts(param: number, suffix: string): string {
  const since = `m.started_at >= ?${param}`;
  return `COUNT(DISTINCT CASE WHEN ${since} THEN mp.user_id END) AS p${suffix},
       COUNT(DISTINCT CASE WHEN ${since} AND mp.steps > 0 THEN mp.user_id END) AS v${suffix},
       COALESCE(SUM(CASE WHEN ${since} THEN 1 ELSE 0 END), 0) AS g${suffix},
       COALESCE(SUM(CASE WHEN ${since} AND mp.result != 'dnf' THEN 1 ELSE 0 END), 0) AS f${suffix}`;
}

type CountRow = { players: number; movers: number; games: number; finished: number };

function counts(row: Partial<CountRow> | undefined): Counts {
  return {
    players: row?.players ?? 0,
    movers: row?.movers ?? 0,
    games: row?.games ?? 0,
    finished: row?.finished ?? 0,
  };
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Every count on the page, read in one round trip. */
export async function collectOwnerStats(env: Env, now = Date.now()): Promise<OwnerStats> {
  const since24h = now - DAY_MS;
  const since7d = now - 7 * DAY_MS;
  const firstDayMs = Date.parse(`${utcDay(now)}T00:00:00Z`) - (DAYS_SHOWN - 1) * DAY_MS;
  const names = ownerNames(env);
  const owners = JSON.stringify(names);
  const db = env.DB;
  const [windows, mine, days, newcomers, modes, languages, dailies, active] = await db.batch([
    db
      .prepare(
        `SELECT ${windowCounts(1, "1")}, ${windowCounts(2, "7")}, ${COUNTS}, MAX(m.started_at) AS last_at
           ${FROM_GAMES} WHERE ${ownerIs(false, 3)}`,
      )
      .bind(since24h, since7d, owners),
    db.prepare(`SELECT ${COUNTS}, MAX(m.started_at) AS last_at ${FROM_GAMES} WHERE ${ownerIs(true, 1)}`).bind(owners),
    db
      .prepare(
        `SELECT date(m.started_at / 1000, 'unixepoch') AS day, ${COUNTS}
           ${FROM_GAMES} WHERE m.started_at >= ?1 AND ${ownerIs(false, 2)} GROUP BY day`,
      )
      .bind(firstDayMs, owners),
    // A player's first game decides the day they count as new.
    db
      .prepare(
        `SELECT day, COUNT(*) AS n FROM (
           SELECT date(MIN(m.started_at) / 1000, 'unixepoch') AS day ${FROM_GAMES}
            WHERE ${ownerIs(false, 2)} GROUP BY mp.user_id
         ) WHERE day >= ?1 GROUP BY day`,
      )
      .bind(utcDay(firstDayMs), owners),
    db
      .prepare(
        `SELECT m.mode AS mode, ${COUNTS} ${FROM_GAMES}
          WHERE m.started_at >= ?1 AND ${ownerIs(false, 2)} GROUP BY m.mode ORDER BY games DESC`,
      )
      .bind(since7d, owners),
    db
      .prepare(
        `SELECT m.wiki_language AS language, ${COUNTS} ${FROM_GAMES}
          WHERE m.started_at >= ?1 AND ${ownerIs(false, 2)} GROUP BY m.wiki_language ORDER BY games DESC`,
      )
      .bind(since7d, owners),
    db
      .prepare(
        `SELECT c.kind AS kind, dr.wiki_language AS language, COUNT(*) AS finishers
           FROM daily_results dr
           JOIN challenges c ON c.id = dr.challenge_id
           JOIN users u ON u.id = dr.user_id
          WHERE c.challenge_date = ?1 AND dr.rank_eligible = 1 AND ${ownerIs(false, 2)}
          GROUP BY c.kind, dr.wiki_language ORDER BY finishers DESC`,
      )
      .bind(utcDay(now), owners),
    db
      .prepare(
        `SELECT u.display_name AS name,
                SUM(CASE WHEN m.started_at >= ?1 THEN 1 ELSE 0 END) AS games,
                SUM(CASE WHEN m.started_at >= ?1 AND mp.result != 'dnf' THEN 1 ELSE 0 END) AS finished,
                MIN(m.started_at) AS first_at, MAX(m.started_at) AS last_at
           ${FROM_GAMES} WHERE ${ownerIs(false, 2)}
          GROUP BY mp.user_id HAVING games > 0
          ORDER BY games DESC, last_at DESC LIMIT ?3`,
      )
      .bind(since7d, owners, ACTIVE_SHOWN),
  ]);

  const w = (windows!.results[0] ?? {}) as Record<string, number | null>;
  const me = (mine!.results[0] ?? {}) as Partial<CountRow> & { last_at?: number | null };
  const inWindow = (s: string): Counts => ({
    players: w[`p${s}`] ?? 0,
    movers: w[`v${s}`] ?? 0,
    games: w[`g${s}`] ?? 0,
    finished: w[`f${s}`] ?? 0,
  });
  const byDay = new Map((days!.results as Array<CountRow & { day: string }>).map((r) => [r.day, r]));
  const newByDay = new Map((newcomers!.results as Array<{ day: string; n: number }>).map((r) => [r.day, r.n]));
  return {
    generatedAt: now,
    lastGameAt: w.last_at ?? null,
    last24h: inWindow("1"),
    last7d: inWindow("7"),
    allTime: counts(w as Partial<CountRow>),
    owner: { ...counts(me), names, lastGameAt: me.last_at ?? null },
    days: Array.from({ length: DAYS_SHOWN }, (_, i) => {
      const day = utcDay(now - i * DAY_MS);
      return { day, ...counts(byDay.get(day)), newPlayers: newByDay.get(day) ?? 0 };
    }),
    modes: (modes!.results as Array<CountRow & { mode: string }>).map((r) => ({ mode: r.mode, ...counts(r) })),
    languages: (languages!.results as Array<CountRow & { language: string }>).map((r) => ({
      language: r.language,
      ...counts(r),
    })),
    dailies: dailies!.results as Array<{ kind: string; language: string; finishers: number }>,
    active: (
      active!.results as Array<{ name: string; games: number; finished: number; first_at: number; last_at: number }>
    ).map((r) => ({ name: r.name, games: r.games, finished: r.finished, firstAt: r.first_at, lastAt: r.last_at })),
  };
}

const MODE_NAMES: Record<string, string> = {
  daily: "每日挑戰",
  custom: "每日客製",
  politics: "眾潮所向",
  solo: "單人挑戰（隨機）",
  pick: "單人挑戰（自選）",
  boat: "單人挑戰（小船）",
  challenge: "挑戰連結",
  quick: "快速配對",
  friend: "好友房",
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  "zh-tw": "繁體中文",
  "zh-cn": "简体中文",
  zh: "中文（分繁簡前的舊紀錄）",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  pt: "Português",
  ru: "Русский",
  it: "Italiano",
  vi: "Tiếng Việt",
  id: "Bahasa Indonesia",
};

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function esc(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);
}

function rate(c: { games: number; finished: number }): string {
  return c.games === 0 ? "–" : `${Math.round((c.finished / c.games) * 100)}%`;
}

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} 小時前`;
  return `${Math.floor(hours / 24)} 天前`;
}

const TAIPEI = "Asia/Taipei";

function clock(ms: number): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: TAIPEI,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ms);
}

/** "11/21 22:05", Taiwan time. */
function shortClock(ms: number): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: TAIPEI,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ms);
}

function card(title: string, c: Counts): string {
  return `<section class="card"><h2>${esc(title)}</h2><p class="big">${esc(c.players)}<span> 位玩家</span></p>
<p>其中 ${esc(c.movers)} 位點過連結</p>
<p>${esc(c.games)} 場遊戲 · ${esc(c.finished)} 場完成（${rate(c)}）</p></section>`;
}

/** Counts and rates ("12", "68%", "–") line up on the right; words and dates on the left. */
function align(cell: string): string {
  return /^(?:\d+%?|–)$/.test(cell) ? "" : ' class="t"';
}

function table(head: string[], rows: string[][]): string {
  if (rows.length === 0) return '<p class="empty">還沒有資料。</p>';
  const sample = rows[0]!;
  const th = head.map((h, i) => `<th${align(sample[i] ?? "")}>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((cell) => `<td${align(cell)}>${esc(cell)}</td>`).join("")}</tr>`).join("\n");
  return `<table><thead><tr>${th}</tr></thead><tbody>\n${body}\n</tbody></table>`;
}

/** The days to list: newest first, without the empty days before the first game (today always shows). */
function daysToShow(days: OwnerStats["days"]): OwnerStats["days"] {
  let end = days.length;
  while (end > 1 && days[end - 1]!.games === 0) end -= 1;
  return days.slice(0, end);
}

export function renderOwnerStats(s: OwnerStats): string {
  const names = s.owner.names.join("、");
  const last = s.lastGameAt === null ? "還沒有人玩過" : `最近一場：${ago(s.generatedAt - s.lastGameAt)}`;
  const mine =
    s.owner.games === 0
      ? `還沒有名稱是 ${esc(names)} 的瀏覽器玩過。`
      : `${esc(s.owner.players)} 個瀏覽器 · ${esc(s.owner.games)} 場遊戲 · ${esc(s.owner.finished)} 場完成（${rate(s.owner)}）` +
        (s.owner.lastGameAt === null ? "" : ` · 最近一場：${ago(s.generatedAt - s.owner.lastGameAt)}`);
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>WikiRace 玩家統計</title>
<style>
body{margin:0;background:#F2E8D5;color:#3B2A1A;font:16px/1.5 -apple-system,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 3rem}
h1{font-size:1.5rem;margin:0}
h2{font-size:1.05rem;margin:0 0 .4rem}
.meta{color:#6B4A2B;font-size:.9rem;margin:.25rem 0 .5rem}
.lead{font-size:.9rem;margin:0 0 1rem}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.75rem;margin-bottom:1rem}
.card{background:#FBF4E4;border:1px solid #C9B27C;border-radius:.75rem;padding:.9rem 1rem}
.card p{margin:0;font-size:.9rem;color:#4A3520}
.card .big{font-size:2rem;font-weight:700;color:#3B2A1A;line-height:1.2}
.card .big span{font-size:1rem;font-weight:500}
.me{background:#EADBB8;border-radius:.75rem;padding:.75rem 1rem;margin-bottom:1.5rem;font-size:.95rem}
.me h2{margin-bottom:.15rem}
.me p{margin:0}
section.block{margin-bottom:1.5rem}
table{width:100%;border-collapse:collapse;background:#FBF4E4;border:1px solid #C9B27C;border-radius:.5rem;overflow:hidden;font-variant-numeric:tabular-nums;font-size:.92rem}
th,td{padding:.4rem .5rem;text-align:right;border-bottom:1px solid #E2D3A8}
th.t,td.t{text-align:left}
th{background:#EADBB8;font-size:.82rem;white-space:nowrap}
.empty{color:#6B4A2B}
.note{font-size:.85rem;color:#6B4A2B;margin:.5rem 0 0}
</style>
</head>
<body>
<main>
<h1>WikiRace 玩家統計</h1>
<p class="meta">更新於 ${esc(clock(s.generatedAt))}（台灣時間）· ${esc(last)}</p>
<p class="lead">以下的數字都不含你自己：名稱是 ${esc(names)} 的瀏覽器另外算在「你自己」。</p>
<div class="cards">
${card("過去 24 小時", s.last24h)}
${card("過去 7 天", s.last7d)}
${card("全部", s.allTime)}
</div>
<section class="me"><h2>你自己（${esc(names)}）</h2><p>${mine}</p></section>
<section class="block"><h2>每天（UTC 日期，台灣時間早上 8 點換日）</h2>
${table(
  ["日期", "玩家", "點過連結", "新玩家", "遊戲", "完成"],
  daysToShow(s.days).map((d) => [
    d.day.slice(5),
    String(d.players),
    String(d.movers),
    String(d.newPlayers),
    String(d.games),
    String(d.finished),
  ]),
)}
</section>
<section class="block"><h2>最常玩的瀏覽器（過去 7 天）</h2>
${table(
  ["名稱", "遊戲", "完成", "首次", "最近"],
  s.active.map((a) => [a.name, String(a.games), String(a.finished), shortClock(a.firstAt), shortClock(a.lastAt)]),
)}
<p class="note">裡面如果有你在別的裝置、沒設名稱時玩的（局數多、時間又跟你測試的時候對得上），在那台裝置把名稱設成 ${esc(s.owner.names[0] ?? "")} 再開一局，它以前玩的局就會一起改算到「你自己」。</p>
</section>
<section class="block"><h2>各模式（過去 7 天）</h2>
${table(
  ["模式", "玩家", "遊戲", "完成率"],
  s.modes.map((m) => [MODE_NAMES[m.mode] ?? m.mode, String(m.players), String(m.games), rate(m)]),
)}
</section>
<section class="block"><h2>各語言（過去 7 天）</h2>
${table(
  ["語言", "玩家", "遊戲", "完成率"],
  s.languages.map((l) => [LANGUAGE_NAMES[l.language] ?? l.language, String(l.players), String(l.games), rate(l)]),
)}
</section>
<section class="block"><h2>今天的每日挑戰：列入排名的完成人數</h2>
${table(
  ["模式", "語言", "人數"],
  s.dailies.map((d) => [MODE_NAMES[d.kind] ?? d.kind, LANGUAGE_NAMES[d.language] ?? d.language, String(d.finishers)]),
)}
</section>
<p class="note">玩家以瀏覽器計算（沒有帳號）：同一個人換裝置或清除 Cookie 會算成新玩家。「點過連結」是至少在一局裡點過一個連結的瀏覽器，只打開遊戲就離開的不算。每場遊戲在完成、或到時間上限自動結束後才計入，所以進行中的遊戲還不會出現。</p>
</main>
</body>
</html>`;
}

/** GET /stats/:key — the page, or a plain 404 for any other key. */
export async function handleOwnerStats(env: Env, key: string, now = Date.now()): Promise<Response> {
  if (!statsKeyMatches(env, key)) return new Response("Not Found", { status: 404 });
  return new Response(renderOwnerStats(await collectOwnerStats(env, now)), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
