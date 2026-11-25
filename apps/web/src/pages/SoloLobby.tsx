import { WIKI_LANGUAGE_FOR_LOCALE } from "@wikirace/i18n";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  type BoardStanding,
  type Boat,
  type Fleet,
  type PageChoice,
  type RaceVia,
  drawPages as apiDrawPages,
  getBoats as apiGetBoats,
  getPairStanding as apiGetPairStanding,
  searchArticles as apiSearchArticles,
} from "../api/client";
import { HowToPlayButton } from "../components/HowToPlay";
import { CLEAR_SEA, HomeBand, LittleBoat, boatHull, seaButton } from "../components/SeaScene";
import { type PlayDeps, Play } from "./Play";
import { RaceBoard } from "./ResultScreen";

export interface LobbyDeps {
  getBoats: typeof apiGetBoats;
  drawPages: typeof apiDrawPages;
  searchArticles: typeof apiSearchArticles;
  getPairStanding: typeof apiGetPairStanding;
}

const defaultDeps: LobbyDeps = {
  getBoats: apiGetBoats,
  drawPages: apiDrawPages,
  searchArticles: apiSearchArticles,
  getPairStanding: apiGetPairStanding,
};

/** Wait this long after the last keystroke before searching titles. */
export const SEARCH_DELAY_MS = 250;
/** A boat at least this many players set out on without arriving is marked a tough one. */
const TOUGH_AFTER = 5;

/** Where a field's page came from: the dice, a boat, or the player's own pick from the suggestions. */
type Source = "dice" | "boat" | "pick";

interface Field {
  /** What the input shows: the chosen page's title, or what the player is typing. */
  text: string;
  choice: PageChoice | null;
  source: Source;
}

const EMPTY: Field = { text: "", choice: null, source: "pick" };

function chosen(page: PageChoice, source: Source): Field {
  return { text: page.title, choice: page, source };
}

/** A race is recorded under how it was chosen: both fields from a boat, both from the dice, else a pick. */
function viaOf(start: Field, target: Field): RaceVia {
  if (start.source === "boat" && target.source === "boat") return "boat";
  if (start.source === "dice" && target.source === "dice") return "dice";
  return "pick";
}

/** Names as a list in the reader's language ("A, B and C" / 「A、B和C」). */
function listOf(names: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/** /solo: the Solo page — or, with ?from&to, the race it (or a friend's challenge link) names. */
export function SoloRoute({ lobbyDeps, playDeps }: { lobbyDeps?: LobbyDeps; playDeps?: PlayDeps }) {
  const [params] = useSearchParams();
  if (params.has("from") || params.has("to")) {
    return playDeps === undefined ? <Play mode="solo" /> : <Play mode="solo" deps={playDeps} />;
  }
  return <SoloLobby {...(lobbyDeps === undefined ? {} : { deps: lobbyDeps })} />;
}

function DiceIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="18" height="18" rx="4" fill="#FBF4E4" stroke="currentColor" strokeWidth="1.8" />
      <g fill="currentColor">
        <circle cx="8" cy="8" r="1.6" />
        <circle cx="16" cy="8" r="1.6" />
        <circle cx="12" cy="12" r="1.6" />
        <circle cx="8" cy="16" r="1.6" />
        <circle cx="16" cy="16" r="1.6" />
      </g>
    </svg>
  );
}

/**
 * One end of the race: an article to type (with Wikipedia's title suggestions
 * under it, to choose from) and a die that draws a random one instead.
 */
function ArticleField({
  id,
  label,
  rollLabel,
  field,
  onChange,
  onRoll,
  rolling,
  language,
  search,
}: {
  id: string;
  label: string;
  rollLabel: string;
  field: Field;
  onChange: (field: Field) => void;
  onRoll: () => void;
  rolling: boolean;
  language: string;
  search: LobbyDeps["searchArticles"];
}) {
  const { t } = useTranslation();
  const [suggestions, setSuggestions] = useState<PageChoice[]>([]);
  const [status, setStatus] = useState<"idle" | "searching" | "none" | "failed">("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = field.choice === null ? field.text.trim() : "";

  useEffect(() => {
    if (query === "") {
      setSuggestions([]);
      setStatus("idle");
      return;
    }
    let live = true;
    setStatus("searching");
    const timer = setTimeout(() => {
      void search(language, query).then((found) => {
        if (!live) return;
        setSuggestions(found ?? []);
        setActive(found !== null && found.length > 0 ? 0 : -1);
        setStatus(found === null ? "failed" : found.length === 0 ? "none" : "idle");
      });
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, language, search]);

  const choose = (page: PageChoice) => {
    onChange(chosen(page, "pick"));
    setOpen(false);
    setSuggestions([]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && suggestions.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && suggestions.length > 0) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && open && active >= 0 && suggestions[active] !== undefined) {
      e.preventDefault();
      choose(suggestions[active]!);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const listId = `${id}-suggestions`;
  const showList = open && query !== "" && suggestions.length > 0;
  const statusText =
    query === "" || !open
      ? null
      : status === "searching" && suggestions.length === 0
        ? t("solo.searching")
        : status === "none"
          ? t("solo.noResults")
          : status === "failed"
            ? t("solo.searchFailed")
            : null;

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-[#4A3520]">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          {...(showList && active >= 0 ? { "aria-activedescendant": `${id}-option-${active}` } : {})}
          value={field.text}
          placeholder={t("solo.placeholder")}
          maxLength={64}
          onChange={(e) => {
            onChange({ text: e.target.value, choice: null, source: "pick" });
            setOpen(true);
          }}
          onFocus={(e) => {
            e.target.select();
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className="min-h-11 w-full min-w-0 rounded-md border border-[#C9B27C] bg-white px-3 text-base text-[#3B2A1A] focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-[#F6CF5A]"
        />
        <button
          type="button"
          onClick={onRoll}
          disabled={rolling}
          aria-label={rollLabel}
          title={rollLabel}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-[#C9B27C] bg-[#F3E8D3] text-[#3B2A1A] transition hover:bg-[#EADBB9] disabled:opacity-50"
        >
          <DiceIcon />
        </button>
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        hidden={!showList}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-md border border-[#C9B27C] bg-white py-1 text-left text-[#3B2A1A] shadow-[0_8px_20px_rgba(15,38,46,0.25)]"
      >
        {suggestions.map((page, i) => (
          <li
            key={page.pageId}
            id={`${id}-option-${i}`}
            role="option"
            aria-selected={i === active}
            // mousedown, not click: the input keeps focus, so the list doesn't close first.
            onMouseDown={(e) => {
              e.preventDefault();
              choose(page);
            }}
            className={`cursor-pointer px-3 py-2 ${i === active ? "bg-[#F6CF5A]/40" : "hover:bg-[#F3E8D3]"}`}
          >
            {page.title}
          </li>
        ))}
      </ul>
      {statusText !== null && (
        <p role="status" className="mt-1 text-xs text-[#6B4A2B]">
          {statusText}
        </p>
      )}
    </div>
  );
}

/** How far a boat is from docking: a filled dot per player who arrived. */
function Dots({ docked, needed }: { docked: number; needed: number }) {
  return (
    <span aria-hidden="true" className="inline-flex gap-0.5">
      {Array.from({ length: needed }, (_, i) => (
        <span
          key={i}
          className={`inline-block h-2 w-2 rounded-full border border-[#2C5A68] ${i < docked ? "bg-[#2C5A68]" : ""}`}
        />
      ))}
    </span>
  );
}

function BoatCard({
  boat,
  needed,
  picked,
  onSail,
}: {
  boat: Boat;
  needed: number;
  picked: boolean;
  onSail: (boat: Boat) => void;
}) {
  const { t } = useTranslation();
  const tough = boat.tried - boat.docked >= TOUGH_AFTER;
  return (
    <li>
      <button
        type="button"
        onClick={() => onSail(boat)}
        aria-pressed={picked}
        data-testid="boat"
        className={`flex w-full items-center gap-3 rounded-xl border bg-[#FBF4E4] p-3 text-left text-[#3B2A1A] shadow-[0_8px_20px_rgba(15,38,46,0.35)] transition hover:-translate-y-0.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#F6CF5A] ${
          picked ? "border-[#F6CF5A] ring-3 ring-[#F6CF5A]" : "border-[#C9B27C]"
        }`}
      >
        <span className="h-11 w-13 shrink-0">
          <LittleBoat hull={boatHull(boat.from)} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-semibold break-words">
            {boat.startTitle} → {boat.targetTitle}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#6B4A2B]">
            <Dots docked={boat.docked} needed={needed} />
            <span>{t("solo.sea.progress", { docked: boat.docked, needed })}</span>
            <span aria-hidden="true">·</span>
            <span>{t("solo.sea.tried", { tried: boat.tried })}</span>
            {boat.bestSteps !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t("solo.sea.best", { steps: boat.bestSteps })}</span>
              </>
            )}
          </span>
          {(boat.you !== null || tough || picked) && (
            <span className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] leading-4">
              {picked && <span className="rounded bg-[#3B2A1A] px-1.5 text-[#FBF4E4]">{t("solo.sea.picked")}</span>}
              {boat.you === "docked" && (
                <span className="rounded bg-[#2C5A68] px-1.5 text-[#FBF4E4]">{t("solo.sea.youDocked")}</span>
              )}
              {boat.you === "tried" && (
                <span className="rounded border border-[#2C5A68] px-1.5 text-[#2C5A68]">{t("solo.sea.youTried")}</span>
              )}
              {tough && <span className="rounded bg-[#C2571B] px-1.5 text-[#FBF4E4]">{t("solo.sea.tough")}</span>}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** What's known about the chosen race: how many raced it and arrived, the best, and its top 10 on request. */
function RaceInfo({ board, open, onToggle }: { board: BoardStanding; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const tried = board.tried ?? board.total;
  const best = board.top[0]?.steps;
  const line =
    tried === 0
      ? t("solo.raceNew")
      : board.total === 0 || best === undefined
        ? t("solo.raceTried", { tried })
        : t("solo.raceStats", { tried, finished: board.total, best });
  return (
    <div data-testid="race-info" className="mt-3 text-sm text-[#4A3520]">
      <p>
        {line}{" "}
        {board.total > 0 && (
          <button type="button" onClick={onToggle} aria-expanded={open} className="font-semibold text-[#2C5A68] underline">
            {t(open ? "solo.hideBoard" : "solo.showBoard")}
          </button>
        )}
      </p>
      {open && board.total > 0 && <RaceBoard standing={board} />}
    </div>
  );
}

/**
 * The Solo page: choose a race — type the two articles, roll the dice, or take
 * a boat from the sea below — and set sail. It opens on a boat you haven't
 * sailed yet (else a roll of the dice), so most players race the same few
 * races, and their boards fill up.
 */
export function SoloLobby({ deps = defaultDeps }: { deps?: LobbyDeps }) {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const wiki = params.get("wiki") ?? WIKI_LANGUAGE_FOR_LOCALE[i18n.language] ?? "en";
  const navigate = useNavigate();
  const [fleet, setFleet] = useState<Fleet | null>(null);
  const [fleetDone, setFleetDone] = useState(false);
  const [start, setStart] = useState<Field>(EMPTY);
  const [target, setTarget] = useState<Field>(EMPTY);
  const [ready, setReady] = useState(false);
  // An i18n key: what the player should know (a failed roll, a race that can't be sailed).
  const [notice, setNotice] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  const [board, setBoard] = useState<{ key: string; standing: BoardStanding } | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const pickerRef = useRef<HTMLElement>(null);

  // First the sea, and a race to start with: the first boat you haven't sailed, else the dice.
  useEffect(() => {
    let live = true;
    void (async () => {
      const sea = await deps.getBoats(wiki);
      if (!live) return;
      setFleet(sea);
      setFleetDone(true);
      const boat = sea?.boats.find((b) => b.you === null);
      if (boat !== undefined) {
        setStart(chosen({ pageId: boat.from, title: boat.startTitle }, "boat"));
        setTarget(chosen({ pageId: boat.to, title: boat.targetTitle }, "boat"));
      } else {
        const pages = await deps.drawPages(wiki, 2);
        if (!live) return;
        if (pages !== null && pages[0] !== undefined && pages[1] !== undefined) {
          setStart(chosen(pages[0], "dice"));
          setTarget(chosen(pages[1], "dice"));
        } else {
          setNotice("solo.drawFailed");
        }
      }
      setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [wiki, deps]);

  const from = start.choice?.pageId ?? null;
  const to = target.choice?.pageId ?? null;
  const raceKey = from !== null && to !== null && from !== to ? `${from}:${to}` : null;

  // What's known about the chosen race.
  useEffect(() => {
    setBoardOpen(false);
    if (raceKey === null || from === null || to === null) return;
    let live = true;
    void deps.getPairStanding(wiki, { from, to }).then((standing) => {
      if (live && standing !== null) setBoard({ key: raceKey, standing });
    });
    return () => {
      live = false;
    };
  }, [wiki, raceKey, from, to, deps]);

  const roll = async (which: "start" | "target" | "both") => {
    setRolling(true);
    setNotice(null);
    const other = which === "start" ? to : which === "target" ? from : null;
    const pages = await deps.drawPages(wiki, which === "both" ? 2 : 1, other);
    setRolling(false);
    if (pages === null || pages[0] === undefined) {
      setNotice("solo.drawFailed");
      return;
    }
    if (which === "both") {
      if (pages[1] === undefined) {
        setNotice("solo.drawFailed");
        return;
      }
      setStart(chosen(pages[0], "dice"));
      setTarget(chosen(pages[1], "dice"));
    } else {
      (which === "start" ? setStart : setTarget)(chosen(pages[0], "dice"));
    }
  };

  const sail = (boat: { from: number; to: number; startTitle: string; targetTitle: string }) => {
    setStart(chosen({ pageId: boat.from, title: boat.startTitle }, "boat"));
    setTarget(chosen({ pageId: boat.to, title: boat.targetTitle }, "boat"));
    setNotice(null);
    pickerRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const go = () => {
    if (start.choice === null || target.choice === null) {
      setNotice("solo.chooseFromList");
      return;
    }
    if (start.choice.pageId === target.choice.pageId) {
      setNotice("solo.samePage");
      return;
    }
    navigate(
      `/solo?wiki=${encodeURIComponent(wiki)}&from=${start.choice.pageId}&to=${target.choice.pageId}&via=${viaOf(start, target)}`,
    );
  };

  const samePage = from !== null && from === to;
  const shown = notice ?? (samePage ? "solo.samePage" : null);
  const info = board !== null && board.key === raceKey ? board.standing : null;

  return (
    <main className="sea-scene flex min-h-dvh flex-col text-[#3B2A1A]" style={{ background: CLEAR_SEA.sky }}>
      <section ref={pickerRef} className="mx-auto w-full max-w-2xl px-4 pt-2 pb-4">
        <div className="flex items-center justify-between gap-3">
          <Link to="/" className="inline-flex min-h-11 items-center text-sm text-[#6B4A2B] hover:underline sm:min-h-9">
            {t("play.back")}
          </Link>
          <HowToPlayButton tone="page" />
        </div>
        <h1 className="sea-wordmark mt-1 text-3xl font-bold">{t("modes.solo.title")}</h1>
        <p className="mt-1 text-[#4A3520]">{t("solo.intro")}</p>

        <div
          data-testid="race-picker"
          className="mt-4 rounded-xl border border-[#C9B27C] bg-[#FBF4E4] p-4 shadow-[0_8px_20px_rgba(59,42,26,0.12)]"
        >
          <div className="grid gap-3">
            <ArticleField
              id="race-start"
              label={t("solo.start")}
              rollLabel={t("solo.rollStart")}
              field={start}
              onChange={(f) => {
                setStart(f);
                setNotice(null);
              }}
              onRoll={() => void roll("start")}
              rolling={rolling}
              language={wiki}
              search={deps.searchArticles}
            />
            <ArticleField
              id="race-target"
              label={t("solo.target")}
              rollLabel={t("solo.rollTarget")}
              field={target}
              onChange={(f) => {
                setTarget(f);
                setNotice(null);
              }}
              onRoll={() => void roll("target")}
              rolling={rolling}
              language={wiki}
              search={deps.searchArticles}
            />
          </div>

          {!ready && (
            <p role="status" className="mt-3 text-sm text-[#6B4A2B]">
              {t("solo.preparing")}
            </p>
          )}
          {info !== null && <RaceInfo board={info} open={boardOpen} onToggle={() => setBoardOpen((o) => !o)} />}
          {shown !== null && (
            <p role="alert" className="mt-3 text-sm font-semibold text-[#A3411A]">
              {t(shown)}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => void roll("both")}
              disabled={rolling}
              className={`${seaButton.skySecondary} inline-flex items-center gap-2`}
            >
              <DiceIcon />
              {t("solo.rollBoth")}
            </button>
            <button type="button" onClick={go} className={seaButton.skyPrimary}>
              {t("solo.go")}
            </button>
          </div>
        </div>
      </section>

      <HomeBand />

      <section className="flex-1 text-[#FBF4E4]" style={{ background: CLEAR_SEA.deep }}>
        <div className="mx-auto max-w-2xl px-4 pt-3 pb-10">
          <h2 className="text-lg font-semibold">{t("solo.sea.title")}</h2>
          <p className="mt-1 text-sm opacity-90">{t("solo.sea.intro", { needed: fleet?.needed ?? 3 })}</p>
          {fleetDone && (fleet === null || fleet.boats.length === 0) ? (
            <p className="mt-3 text-sm opacity-80">{t("solo.sea.empty")}</p>
          ) : (
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {fleet?.boats.map((boat) => (
                <BoatCard
                  key={`${boat.from}:${boat.to}`}
                  boat={boat}
                  needed={fleet.needed}
                  picked={from === boat.from && to === boat.to}
                  onSail={sail}
                />
              ))}
            </ul>
          )}

          {fleet !== null && fleet.harbor.length > 0 && (
            <section className="mt-8" data-testid="harbor">
              <h2 className="text-lg font-semibold">{t("solo.harbor.title")}</h2>
              <ul className="mt-2 space-y-2">
                {fleet.harbor.map((boat) => (
                  <li key={`${boat.from}:${boat.to}`}>
                    <button
                      type="button"
                      onClick={() => sail(boat)}
                      className="flex w-full items-center gap-3 rounded-lg bg-[#FBF4E4]/95 px-3 py-2 text-left text-sm text-[#3B2A1A] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#F6CF5A]"
                    >
                      <span className="h-8 w-10 shrink-0">
                        <LittleBoat hull={boatHull(boat.from)} flag />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold break-words">
                          {boat.startTitle} → {boat.targetTitle}
                        </span>
                        <span className="block text-xs text-[#6B4A2B]">
                          {t("solo.harbor.crew", { names: listOf(boat.crew, i18n.language) })}
                          {boat.bestSteps !== null && ` · ${t("solo.sea.best", { steps: boat.bestSteps })}`}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </section>
    </main>
  );
}
