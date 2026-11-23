import type { ShareCardLabels } from "@wikirace/ui";

/** The share card's printed words in the current UI language (i18n `card.*`). */
export function cardLabels(t: (key: string) => string): ShareCardLabels {
  return {
    start: t("card.start"),
    target: t("card.target"),
    time: t("card.time"),
    stepUnit: t("card.stepUnit"),
    stepsUnit: t("card.stepsUnit"),
    stepsUnitFew: t("card.stepsUnitFew"),
    stepsUnitMany: t("card.stepsUnitMany"),
    beatPlayers: t("card.beatPlayers"),
    skipped: t("card.skipped"),
    hiddenStops: t("card.hiddenStops"),
    attempt: t("card.attempt"),
    notReached: t("card.notReached"),
  };
}
