import { type ShareCardData, formatElapsed, renderShareCardSvg } from "@wikirace/ui";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CLEAR_SEA, HarborBand, MISTY_SEA, ResultSky, seaButton } from "../components/SeaScene";
import { downloadResultCard, shareResultCard, svgToDataUrl } from "../share/card-image";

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
  /** Action buttons (play again / home), styled with `seaButton` since they sit on the sea. */
  children?: ReactNode;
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
  children,
}: ResultScreenProps) {
  const { t } = useTranslation();
  const previewUrl = useMemo(() => svgToDataUrl(renderShareCardSvg(shareData, "square")), [shareData]);
  const sea = reached ? CLEAR_SEA : MISTY_SEA;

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
        {shareData.percentile !== null && (
          <p className="mt-1 text-sm text-[#6B4A2B]">{t("play.beatPlayers", { pct: shareData.percentile })}</p>
        )}
      </section>

      <HarborBand reached={reached} />

      <section className="relative flex-1 text-[#FBF4E4]" style={{ background: sea.deep }}>
        <div className="mx-auto max-w-2xl px-4 pt-3 pb-10 text-center">
          {/* Full width on phones, at most 32rem on larger screens, and never taller
              than 70% of a short (e.g. landscape) screen. width/height reserve the
              square before the image decodes. */}
          <img
            src={previewUrl}
            alt="share card"
            width={1080}
            height={1080}
            className="mx-auto w-full max-w-[min(32rem,70vh)] rounded-lg border border-[#C9B27C] shadow-[0_12px_28px_rgba(15,38,46,0.45)]"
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

          <div className="mt-5 flex justify-center gap-3">
            <button
              type="button"
              onClick={() =>
                void shareResultCard(shareData, "square", {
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
              onClick={() => void downloadResultCard(shareData, "square")}
              className={seaButton.secondary}
            >
              {t("play.download")}
            </button>
          </div>

          <div className="mt-3 flex justify-center gap-3">{children}</div>
        </div>
      </section>
    </main>
  );
}
