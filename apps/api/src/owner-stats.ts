import type { Env } from "./env";

/*
 * The owner's private player counts, at /stats/<key>: how many people played
 * and how many games, by day, mode and language. Aggregates only — no name, id
 * or route ever appears — and a wrong key gets a plain 404, so the page doesn't
 * advertise itself. There are no accounts: a player is a browser (its guest
 * session), so one person on two devices counts twice.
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

const DAY_MS = 86_400_000;
/** Days shown in the per-day table, today included. */
const DAYS_SHOWN = 14;

export interface Counts {
  /** Distinct browsers that played. */
  players: number;
  /** Games started (each is recorded once it ends: a finish, or its time limit). */
  games: number;
  /** Games that reached the target. */
  finished: number;
}

export interface OwnerStats {
  generatedAt: number;
  lastGameAt: number | null;
  last24h: Counts;
  last7d: Counts;
  allTime: Counts;
  /** UTC days, newest first; `newPlayers` played their first game that day. */
  days: Array<Counts & { day: string; newPlayers: number }>;
  /** The last 7 days by mode and by language, busiest first. */
  modes: Array<Counts & { mode: string }>;
  languages: Array<Counts & { language: string }>;
  /** Today's ranked finishers of the Daily and the Custom Daily, per language. */
  dailies: Array<{ kind: string; language: string; finishers: number }>;
}

const FROM_GAMES = "FROM match_players mp JOIN matches m ON m.id = mp.match_id";
const COUNTS = `COUNT(DISTINCT mp.user_id) AS players, COUNT(*) AS games,
       COALESCE(SUM(CASE WHEN mp.result != 'dnf' THEN 1 ELSE 0 END), 0) AS finished`;

type CountRow = { players: number; games: number; finished: number };

function counts(row: CountRow | undefined): Counts {
  return { players: row?.players ?? 0, games: row?.games ?? 0, finished: row?.finished ?? 0 };
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Every count on the page, read in one round trip. */
export async function collectOwnerStats(env: Env, now = Date.now()): Promise<OwnerStats> {
  const since24h = now - DAY_MS;
  const since7d = now - 7 * DAY_MS;
  const firstDayMs = Date.parse(`${utcDay(now)}T00:00:00Z`) - (DAYS_SHOWN - 1) * DAY_MS;
  const db = env.DB;
  const [windows, days, newcomers, modes, languages, dailies] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(DISTINCT CASE WHEN m.started_at >= ?1 THEN mp.user_id END) AS p1,
                COALESCE(SUM(CASE WHEN m.started_at >= ?1 THEN 1 ELSE 0 END), 0) AS g1,
                COALESCE(SUM(CASE WHEN m.started_at >= ?1 AND mp.result != 'dnf' THEN 1 ELSE 0 END), 0) AS f1,
                COUNT(DISTINCT CASE WHEN m.started_at >= ?2 THEN mp.user_id END) AS p7,
                COALESCE(SUM(CASE WHEN m.started_at >= ?2 THEN 1 ELSE 0 END), 0) AS g7,
                COALESCE(SUM(CASE WHEN m.started_at >= ?2 AND mp.result != 'dnf' THEN 1 ELSE 0 END), 0) AS f7,
                ${COUNTS}, MAX(m.started_at) AS last_at
           ${FROM_GAMES}`,
      )
      .bind(since24h, since7d),
    db
      .prepare(
        `SELECT date(m.started_at / 1000, 'unixepoch') AS day, ${COUNTS}
           ${FROM_GAMES} WHERE m.started_at >= ?1 GROUP BY day`,
      )
      .bind(firstDayMs),
    // A player's first game decides the day they count as new.
    db
      .prepare(
        `SELECT day, COUNT(*) AS n FROM (
           SELECT date(MIN(m.started_at) / 1000, 'unixepoch') AS day ${FROM_GAMES} GROUP BY mp.user_id
         ) WHERE day >= ?1 GROUP BY day`,
      )
      .bind(utcDay(firstDayMs)),
    db
      .prepare(`SELECT m.mode AS mode, ${COUNTS} ${FROM_GAMES} WHERE m.started_at >= ?1 GROUP BY m.mode ORDER BY games DESC`)
      .bind(since7d),
    db
      .prepare(
        `SELECT m.wiki_language AS language, ${COUNTS} ${FROM_GAMES}
          WHERE m.started_at >= ?1 GROUP BY m.wiki_language ORDER BY games DESC`,
      )
      .bind(since7d),
    db
      .prepare(
        `SELECT c.kind AS kind, dr.wiki_language AS language, COUNT(*) AS finishers
           FROM daily_results dr JOIN challenges c ON c.id = dr.challenge_id
          WHERE c.challenge_date = ?1 AND dr.rank_eligible = 1
          GROUP BY c.kind, dr.wiki_language ORDER BY finishers DESC`,
      )
      .bind(utcDay(now)),
  ]);

  const w = (windows!.results[0] ?? {}) as Record<string, number | null>;
  const byDay = new Map((days!.results as Array<CountRow & { day: string }>).map((r) => [r.day, r]));
  const newByDay = new Map((newcomers!.results as Array<{ day: string; n: number }>).map((r) => [r.day, r.n]));
  return {
    generatedAt: now,
    lastGameAt: w.last_at ?? null,
    last24h: { players: w.p1 ?? 0, games: w.g1 ?? 0, finished: w.f1 ?? 0 },
    last7d: { players: w.p7 ?? 0, games: w.g7 ?? 0, finished: w.f7 ?? 0 },
    allTime: { players: w.players ?? 0, games: w.games ?? 0, finished: w.finished ?? 0 },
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
  };
}

const MODE_NAMES: Record<string, string> = {
  daily: "每日挑戰",
  custom: "每日客製",
  politics: "眾潮所向",
  solo: "單人挑戰",
  quick: "快速配對",
  friend: "好友房",
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  "zh-tw": "繁體中文",
  "zh-cn": "简体中文",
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

function rate(c: Counts): string {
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

function clock(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ms);
}

function card(title: string, c: Counts): string {
  return `<section class="card"><h2>${esc(title)}</h2><p class="big">${esc(c.players)}<span> 位玩家</span></p>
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

export function renderOwnerStats(s: OwnerStats): string {
  const last = s.lastGameAt === null ? "還沒有人玩過" : `最近一場：${ago(s.generatedAt - s.lastGameAt)}`;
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
.meta{color:#6B4A2B;font-size:.9rem;margin:.25rem 0 1.25rem}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.75rem;margin-bottom:1.5rem}
.card{background:#FBF4E4;border:1px solid #C9B27C;border-radius:.75rem;padding:.9rem 1rem}
.card p{margin:0;font-size:.9rem;color:#4A3520}
.card .big{font-size:2rem;font-weight:700;color:#3B2A1A;line-height:1.2}
.card .big span{font-size:1rem;font-weight:500}
section.block{margin-bottom:1.5rem}
table{width:100%;border-collapse:collapse;background:#FBF4E4;border:1px solid #C9B27C;border-radius:.5rem;overflow:hidden;font-variant-numeric:tabular-nums}
th,td{padding:.4rem .6rem;text-align:right;border-bottom:1px solid #E2D3A8}
th.t,td.t{text-align:left}
th{background:#EADBB8;font-size:.85rem}
.empty{color:#6B4A2B}
.note{font-size:.85rem;color:#6B4A2B}
</style>
</head>
<body>
<main>
<h1>WikiRace 玩家統計</h1>
<p class="meta">更新於 ${esc(clock(s.generatedAt, "Asia/Taipei"))}（台灣時間）· ${esc(last)}</p>
<div class="cards">
${card("過去 24 小時", s.last24h)}
${card("過去 7 天", s.last7d)}
${card("全部", s.allTime)}
</div>
<section class="block"><h2>每天（UTC 日期，台灣時間早上 8 點換日）</h2>
${table(
  ["日期", "玩家", "新玩家", "遊戲", "完成"],
  s.days.map((d) => [d.day, String(d.players), String(d.newPlayers), String(d.games), String(d.finished)]),
)}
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
<p class="note">玩家以瀏覽器計算（沒有帳號）：同一個人換裝置或清除 Cookie 會算成新玩家。每場遊戲在完成、或到時間上限自動結束後才計入，所以進行中的遊戲還不會出現。</p>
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
