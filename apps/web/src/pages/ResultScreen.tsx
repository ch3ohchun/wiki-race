import { type ShareCardData, formatElapsed, renderShareCardSvg } from "@wikirace/ui";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Confetti } from "../components/Confetti";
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
  celebrate?: boolean;
  /** The player's personal best for this mode (shown below the stats). */
  best?: { steps: number; elapsedMs: number } | null;
  isNewBest?: boolean;
  /** Action buttons (play again / home). */
  children?: ReactNode;
}

export function ResultScreen({
  heading,
  detail,
  steps,
  elapsedMs,
  path,
  shareData,
  celebrate = false,
  best = null,
  isNewBest = false,
  children,
}: ResultScreenProps) {
  const { t } = useTranslation();
  const previewUrl = useMemo(() => svgToDataUrl(renderShareCardSvg(shareData, "square")), [shareData]);

  return (
    <main className="mx-auto max-w-2xl px-4 py-12 text-center">
      {celebrate && <Confetti />}

      <h2 className="mb-2 text-2xl font-bold">{heading}</h2>
      {detail !== undefined && <p className="mb-2 text-sm text-gray-600">{detail}</p>}
      {shareData.title !== undefined && shareData.title !== "" && (
        <p className="mb-2 text-lg font-semibold text-blue-700">「{shareData.title}」</p>
      )}
      <p className="mb-2 text-lg">{t("play.result", { steps, time: formatElapsed(elapsedMs) })}</p>
      {shareData.percentile !== null && (
        <p className="mb-2 text-sm text-blue-700">
          {t("play.beatPlayers", { pct: shareData.percentile })}
        </p>
      )}
      {isNewBest ? (
        <p className="mb-5 text-sm font-semibold text-amber-600">★ {t("play.newBest")}</p>
      ) : (
        best !== null && (
          <p className="mb-5 text-sm text-gray-500">
            {t("play.best")}: {t("play.result", { steps: best.steps, time: formatElapsed(best.elapsedMs) })}
          </p>
        )
      )}

      {path.length > 0 && (
        <div data-testid="result-path" className="mx-auto mb-6 max-w-xl text-sm text-gray-600">
          <span className="font-medium">{t("play.path")}:</span>{" "}
          {path.map((title, i) => (
            <span key={`${title}-${i}`}>
              {i > 0 && <span className="text-gray-400"> → </span>}
              {title}
            </span>
          ))}
        </div>
      )}

      {/* Full width on phones, at most 32rem on larger screens, and never taller
          than 70% of a short (e.g. landscape) screen. width/height reserve the
          square before the image decodes. */}
      <img
        src={previewUrl}
        alt="share card"
        width={1080}
        height={1080}
        className="mx-auto mb-4 w-full max-w-[min(32rem,70vh)] rounded-lg border border-gray-200 shadow-sm"
      />
      <div className="mb-6 flex justify-center gap-3">
        <button
          type="button"
          onClick={() =>
            void shareResultCard(shareData, "square", {
              title: "WikiRace",
              text: `${steps} steps`,
            })
          }
          className="rounded-lg bg-gray-900 px-4 py-2 text-white"
        >
          {t("play.share")}
        </button>
        <button
          type="button"
          onClick={() => void downloadResultCard(shareData, "square")}
          className="rounded-lg border border-gray-300 px-4 py-2"
        >
          {t("play.download")}
        </button>
      </div>

      <div className="flex justify-center gap-3">{children}</div>
    </main>
  );
}
