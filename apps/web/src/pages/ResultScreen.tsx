import { CARD_DIMENSIONS, type CardFormat, type ShareCardData, formatElapsed, renderShareCardSvg } from "@wikirace/ui";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BoardRow, BoardStanding, Standing } from "../api/client";
import { CLEAR_SEA, HarborBand, MISTY_SEA, ResultSky, seaButton } from "../components/SeaScene";
import { downloadResultCard, shareResultCard, svgToDataUrl } from "../share/card-image";
import { shareChallenge } from "../share/share";

/** What "challenge a friend" sends: a link to the race and a line about this run, to send with it. */
export interface Challenge {
  url: string;
  text: string;
}

export interface ResultScreenProps {
  heading: string;
  /** A line under the heading (e.g. why the game ended). */
  detail?: string;
  steps: number;
  elapsedMs: number;
  /** The articles visited, in order (start → … → target). */
  path: string[];
  shareData: ShareCardData;
  /** Whether the player reached the target: the ship sails into port, else it waits at anchor. */
  reached?: boolean;
  /** The player's personal best for this mode (shown under the card). */
  best?: { steps: number; elapsedMs: number } | null;
  isNewBest?: boolean;
  /** Politics: the percentile only counts players who set out from the same start page. */
  sameStartOnly?: boolean;
  /** Where this finish stands among the same race's runs (null while loading or unknown). */
  standing?: Standing | null;
  /**
   * The card's shape. Default: the taller portrait when it carries a board (it
   * fits under the route), else square. The dailies ask for portrait up front,
   * so the card doesn't change shape when their board arrives.
   */
  cardFormat?: CardFormat;
  /** "Challenge a friend": share (or copy) a link to the race. None: no button. */
  challenge?: Challenge | undefined;
  /** A line about the race itself under the result (e.g. how far its boat is from docking). */
  note?: string | undefined;
  /** Action buttons (play again / home), styled with `seaButton` since they sit on the sea. */
  children?: ReactNode;
}

/** One line of a daily's board; your own row is highlighted (and badged, unless named "You"). */
function BoardLine({ row, badge = true }: { row: BoardRow; badge?: boolean }) {
  const { t } = useTranslation();
  return (
    <li
      className={`grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 py-1 tabular-nums ${
        row.you ? "bg-[#F6CF5A] font-semibold" : ""
      }`}
    >
      <span className="text-right text-[#6B4A2B]">{row.rank}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{row.name}</span>
        {row.you && badge && (
          <span className="shrink-0 rounded bg-[#3B2A1A] px-1.5 text-[11px] leading-4 text-[#FBF4E4]">
            {t("play.boardYou")}
          </span>
        )}
      </span>
      <span className="text-[13px]">
        {t("play.result", { steps: row.steps, time: formatElapsed(row.elapsedMs) })}
        {/* A best run from a replay says which try it was: a route already known is quicker. */}
        {(row.attempt ?? 1) > 1 && (
          <span className="text-[11px] text-[#6B4A2B]"> · {t("play.attempt", { n: row.attempt })}</span>
        )}
      </span>
    </li>
  );
}

/**
 * A race's top 10 — today's for a daily, everyone's for a Solo race (the race a
 * challenge link sends friends to) — and your own place under it when you're further down.
 */
export function RaceBoard({ standing }: { standing: BoardStanding }) {
  const { t } = useTranslation();
  const you = standing.you;
  const youOnBoard = standing.top.some((row) => row.you);
  return (
    <section
      data-testid="daily-board"
      className="mx-auto mt-6 max-w-md rounded-xl border border-[#C9B27C] bg-[#FBF4E4] p-4 text-left text-[#3B2A1A] shadow-[0_8px_20px_rgba(15,38,46,0.35)]"
    >
      <div className="mb-2 flex items-baseline justify-between gap-3 px-2">
        <h3 className="font-semibold">{t(standing.mode === "pair" ? "play.raceBoardTitle" : "play.boardTitle")}</h3>
        <span className="text-xs text-[#6B4A2B]">{t("play.boardTotal", { total: standing.total })}</span>
      </div>
      <ol className="space-y-0.5 text-sm">
        {standing.top.map((row) => (
          <BoardLine key={row.rank} row={row} />
        ))}
        {!youOnBoard && you !== null && (
          <>
            <li aria-hidden="true" className="text-center leading-3 text-[#6B4A2B]">
              ⋯
            </li>
            <BoardLine
              row={{
                rank: you.rank,
                name: t("play.boardYou"),
                steps: you.steps,
                elapsedMs: you.elapsedMs,
                ...(you.attempt !== undefined ? { attempt: you.attempt } : {}),
                you: true,
              }}
              badge={false}
            />
          </>
        )}
      </ol>
    </section>
  );
}

/**
 * The end of a race as one picture: the stats in the sky, the ship arriving
 * (or anchored) on the horizon, and the share card and actions on the sea.
 */
export function ResultScreen({
  heading,
  detail,
  steps,
  elapsedMs,
  path,
  shareData,
  reached = false,
  best = null,
  isNewBest = false,
  sameStartOnly = false,
  standing = null,
  cardFormat,
  challenge,
  note,
  children,
}: ResultScreenProps) {
  const { t } = useTranslation();
  // After "challenge a friend": copied (no share sheet), or the link to copy by hand.
  const [sent, setSent] = useState<"idle" | "copied" | "unavailable">("idle");
  const format: CardFormat = cardFormat ?? ((shareData.board?.rows.length ?? 0) > 0 ? "portrait" : "square");
  const previewUrl = useMemo(() => svgToDataUrl(renderShareCardSvg(shareData, format)), [shareData, format]);
  const sea = reached ? CLEAR_SEA : MISTY_SEA;
  const pct = shareData.percentile ?? (standing?.mode === "politics" ? standing.percentile : null);
  const daily = standing !== null && standing.mode !== "politics" ? standing : null;

  return (
    <main
      className="sea-scene relative flex min-h-dvh flex-col overflow-hidden text-[#3B2A1A]"
      style={{ background: sea.sky }}
    >
      <ResultSky reached={reached} />

      <section className="relative mx-auto w-full max-w-2xl px-4 pt-11 pb-3 text-center">
        <h2 className="text-[26px] leading-[34px] font-bold">{heading}</h2>
        {detail !== undefined && <p className="mt-2 text-sm text-[#4A3520]">{detail}</p>}
        {shareData.title !== undefined && shareData.title !== "" && (
          <p className="mt-1.5 text-lg font-semibold text-[#7A5200]">「{shareData.title}」</p>
        )}
        <p className="mt-1 text-[17px]">{t("play.result", { steps, time: formatElapsed(elapsedMs) })}</p>
        {note !== undefined && (
          <p data-testid="result-note" className="mt-1 text-sm font-semibold text-[#2C5A68]">
            {note}
          </p>
        )}
        {pct !== null ? (
          <p className="mt-1 text-sm text-[#6B4A2B]">
            {sameStartOnly ? t("play.beatSameStart", { pct }) : t("play.beatPlayers", { pct })}
          </p>
        ) : (
          standing?.mode === "politics" &&
          standing.others === 0 && <p className="mt-1 text-sm text-[#6B4A2B]">{t("play.firstFromStart")}</p>
        )}
        {daily?.you != null && (
          <p data-testid="result-rank" className="mt-1 text-sm font-semibold text-[#7A5200]">
            {t(daily.mode === "pair" ? "play.raceRank" : "play.rank", { rank: daily.you.rank, total: daily.total })}
            {/* The ranked result is the best run (today's, or of this race): say so unless it's this very run. */}
            {(!reached || !daily.you.thisRun) && (
              <span className="block text-xs font-normal text-[#6B4A2B]">
                {t(daily.mode === "pair" ? "play.raceRankBestRun" : "play.rankBestRun")}
              </span>
            )}
          </p>
        )}
      </section>

      <HarborBand reached={reached} />

      <section className="relative flex-1 text-[#FBF4E4]" style={{ background: sea.deep }}>
        <div className="mx-auto max-w-2xl px-4 pt-3 pb-10 text-center">
          {/* Full width on phones, at most 32rem on larger screens, and never taller
              than 70% of a short (e.g. landscape) screen. width/height reserve the
              card's shape before the image decodes. */}
          <img
            src={previewUrl}
            alt="share card"
            data-format={format}
            width={CARD_DIMENSIONS[format].width}
            height={CARD_DIMENSIONS[format].height}
            className={`mx-auto w-full rounded-lg border border-[#C9B27C] shadow-[0_12px_28px_rgba(15,38,46,0.45)] ${
              format === "portrait" ? "max-w-[min(32rem,56vh)]" : "max-w-[min(32rem,70vh)]"
            }`}
          />

          {isNewBest ? (
            <p className="mt-4 text-sm font-semibold text-[#F6CF5A]">★ {t("play.newBest")}</p>
          ) : (
            best !== null && (
              <p className="mt-4 text-sm">
                {t("play.best")}: {t("play.result", { steps: best.steps, time: formatElapsed(best.elapsedMs) })}
              </p>
            )
          )}

          {path.length > 0 && (
            <div data-testid="result-path" className="mx-auto mt-3 max-w-xl text-sm">
              <span className="font-semibold">{t("play.path")}:</span>{" "}
              {path.map((title, i) => (
                <span key={`${title}-${i}`}>
                  {i > 0 && <span className="opacity-60"> → </span>}
                  {title}
                </span>
              ))}
            </div>
          )}

          {daily !== null && daily.top.length > 0 && <RaceBoard standing={daily} />}

          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() =>
                void shareResultCard(shareData, format, {
                  title: "WikiRace",
                  text: `${steps} steps`,
                })
              }
              className={seaButton.primary}
            >
              {t("play.share")}
            </button>
            <button
              type="button"
              onClick={() => void downloadResultCard(shareData, format)}
              className={seaButton.secondary}
            >
              {t("play.download")}
            </button>
            {/* The card is a picture; this sends a link that opens the same race. */}
            {challenge !== undefined && (
              <button
                type="button"
                onClick={() =>
                  void shareChallenge({ title: "WikiRace", text: challenge.text, url: challenge.url }).then((how) =>
                    setSent(how === "shared" ? "idle" : how),
                  )
                }
                className={seaButton.secondary}
              >
                {t("play.challenge.button")}
              </button>
            )}
          </div>
          {challenge !== undefined && sent !== "idle" && (
            <p role="status" className="mx-auto mt-2 max-w-md text-sm">
              {sent === "copied" ? (
                t("play.challenge.copied")
              ) : (
                <>
                  {t("play.challenge.failed")}{" "}
                  <span data-testid="challenge-url" className="break-all select-all underline">
                    {challenge.url}
                  </span>
                </>
              )}
            </p>
          )}

          <div className="mt-3 flex flex-wrap justify-center gap-3">{children}</div>
        </div>
      </section>
    </main>
  );
}
