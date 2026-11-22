import { formatElapsed } from "@wikirace/ui";
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { CLEAR_SEA, TinyShip, Waves, crest, seaButton } from "./SeaScene";
import "./how-to-play.css";

/*
 * The animated how-to-play guide: a hand plays a short example race on a little
 * copy of the game screen (Sailing ship → Trade → Politics), one scene at a
 * time with a caption under each. It plays through by itself and can be paused,
 * or stepped with the buttons, the progress bars, the arrow keys or a swipe.
 * The movement lives in how-to-play.css; this file says what is on screen.
 */

const INK = "#3B2A1A";
const CREAM = "#FBF4E4";
const HULL = "#E8702A";
const GOLD = "#F0C030";
const WOOD = "#6B4A2B";

/** The scenes, in order, and how long each one plays (its CSS timeline). */
const SCENES = [
  { key: "target", ms: 5000 },
  { key: "tap", ms: 6000 },
  { key: "route", ms: 7000 },
  { key: "win", ms: 5000 },
] as const;
type SceneKey = (typeof SCENES)[number]["key"];

/** The example race's clock (seconds) as each scene starts: 0, 5, 11, 18. */
const SCENE_START_S = SCENES.map((_, i) => SCENES.slice(0, i).reduce((sum, s) => sum + s.ms / 1000, 0));
/** The example race ends as the last scene starts. */
const FINISH_S = SCENE_START_S[SCENES.length - 1] ?? 0;

/** The step counter in each scene: before → after the scene's tap. */
const STEPS: Record<SceneKey, readonly [number, number]> = {
  target: [0, 0],
  tap: [0, 1],
  route: [1, 2],
  win: [2, 2],
};

type LinkWord = "wind" | "trade" | "market" | "target";
/** A line of a mock article: grey text bars (width in %) and blue links. */
type TextLine = ReadonlyArray<number | LinkWord>;

// The link the hand taps starts its line, so it sits in the same place
// whatever its length in each language.
const START_PAGE: TextLine[] = [[94], [26, "wind", 44], [82], ["trade", 52], [68], [88], [40]];
const MIDDLE_PAGE: TextLine[] = [
  [90], [36, "market", 30], [76], [92], [58], [84], [70], ["target", 46], [80], [52], [66],
];
const TARGET_PAGE: TextLine[] = [[88], [72], [94], [60], [80], [46], [70]];

// Whether the guide was opened before, so its button only glows for newcomers.
const SEEN_KEY = "wikirace:guide-seen";
const seenListeners = new Set<() => void>();

function guideSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true; // no storage: don't keep glowing
  }
}

function markGuideSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // storage disabled: the button just glows again next visit
  }
  for (const listener of seenListeners) listener();
}

function subscribeSeen(listener: () => void): () => void {
  seenListeners.add(listener);
  return () => {
    seenListeners.delete(listener);
  };
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const FOCUS_GOLD = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#F6CF5A]";

const TRIGGER = {
  /** On the home page's sky. */
  sky: `inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#C9B27C] bg-[#FBF4E4] px-3 text-sm font-medium text-[#3B2A1A] hover:bg-white sm:min-h-9 ${FOCUS_GOLD}`,
  /** On the white game page. */
  page: "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3366cc] sm:min-h-9",
  /** A text link, e.g. under the written rules. */
  link: `inline-flex min-h-11 items-center gap-1.5 font-semibold underline underline-offset-2 ${FOCUS_GOLD}`,
} as const;

/** A button that opens the guide (label: "How to play" unless given). */
export function HowToPlayButton({ tone = "sky", label }: { tone?: keyof typeof TRIGGER; label?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const seen = useSyncExternalStore(subscribeSeen, guideSeen, () => true);
  // Until the guide has been opened once, the button glows softly so it gets found.
  const glow = !seen && tone !== "link";
  return (
    <>
      <button
        type="button"
        className={glow ? `${TRIGGER[tone]} guide-open--new` : TRIGGER[tone]}
        onClick={() => {
          markGuideSeen();
          setOpen(true);
        }}
      >
        {tone === "link" ? <PlayIcon /> : <HelpIcon />}
        {label ?? t("guide.open")}
      </button>
      {open && <HowToPlay onClose={() => setOpen(false)} />}
    </>
  );
}

/** The guide, as a modal dialog. Unmount it (via `onClose`) to close it. */
export function HowToPlay({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const swipeFrom = useRef<number | null>(null);
  const titleId = useId();
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  const [paused, setPaused] = useState(false);
  // Under reduced motion each scene is a still picture, stepped by hand.
  const [still] = useState(prefersReducedMotion);
  const scene = SCENES[index] ?? SCENES[0];
  const last = index === SCENES.length - 1;

  const go = useCallback((next: number) => {
    setIndex(Math.max(0, Math.min(SCENES.length - 1, next)));
    setTick(0);
  }, []);

  // Open as a modal (the page behind goes inert, focus moves in); on close,
  // give back the page's scrolling and the focus to whatever opened it.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", ""); // test DOMs without <dialog> support
    }
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      if (dialog.open) {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      }
      opener?.focus();
    };
  }, []);

  // A scene ends when its progress bar has filled: play the next one. (A
  // paused or reduced-motion bar never fills, so nothing moves on by itself.)
  useEffect(() => {
    const fill = fillRef.current;
    if (fill === null || last) return;
    const advance = () => go(index + 1);
    fill.addEventListener("animationend", advance);
    return () => fill.removeEventListener("animationend", advance);
  }, [index, last, go]);

  // The example race's clock ticks while a scene plays.
  useEffect(() => {
    if (paused || still || last) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [index, paused, still, last]);

  const sceneStart = SCENE_START_S[index] ?? 0;
  const seconds = last ? FINISH_S : Math.min(sceneStart + tick, sceneStart + scene.ms / 1000 - 1);

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "ArrowRight") go(index + 1);
    else if (event.key === "ArrowLeft") go(index - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="guide-dialog"
      aria-labelledby={titleId}
      data-testid="guide"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={onKeyDown}
      // A click on the dim backdrop (the dialog box itself, outside the panel) closes it.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="guide"
        data-paused={paused ? "" : undefined}
        style={{ "--scene": `${scene.ms}ms` } as CSSProperties}
      >
        <div className="guide-head">
          <h2 id={titleId} className="sea-wordmark text-xl font-bold sm:text-2xl">
            {t("guide.title")}
          </h2>
          <button type="button" className="guide-icon" aria-label={t("guide.close")} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        <ol className="guide-progress">
          {SCENES.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                className="guide-seg"
                aria-label={t("guide.page", { n: i + 1, total: SCENES.length })}
                aria-current={i === index ? "step" : undefined}
                onClick={() => go(i)}
              >
                <span className="guide-seg__track">
                  {i === index ? (
                    <span
                      key={`now-${index}`}
                      ref={fillRef}
                      className="guide-seg__fill guide-seg__fill--now"
                      data-testid="guide-progress-now"
                    />
                  ) : i < index ? (
                    <span className="guide-seg__fill" />
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div
          className="guide-stage-wrap"
          aria-hidden="true"
          onPointerDown={(event) => {
            swipeFrom.current = event.pointerType === "touch" ? event.clientX : null;
          }}
          onPointerUp={(event) => {
            const from = swipeFrom.current;
            swipeFrom.current = null;
            if (from === null) return;
            const dx = event.clientX - from;
            if (Math.abs(dx) >= 40) go(index + (dx < 0 ? 1 : -1));
          }}
          onPointerCancel={() => {
            swipeFrom.current = null;
          }}
        >
          <Stage key={index} scene={scene.key} clock={formatElapsed(seconds * 1000)} />
        </div>

        <div className="guide-caption" aria-live="polite" data-testid="guide-caption">
          <p className="text-xs font-semibold tracking-wide text-[#8A5A1A]">
            {index + 1} / {SCENES.length}
          </p>
          <h3 className="mt-0.5 text-lg leading-snug font-bold">{t(`guide.scene.${scene.key}.title`)}</h3>
          <p className="mt-1 text-[15px] leading-relaxed text-[#4A3520]">{t(`guide.scene.${scene.key}.body`)}</p>
        </div>

        <div className="guide-controls">
          {!still && (
            <button
              type="button"
              className="guide-icon guide-icon--ring"
              aria-label={paused ? t("guide.resume") : t("guide.pause")}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? <PlayIcon /> : <PauseIcon />}
            </button>
          )}
          <div className="ml-auto flex gap-2">
            {index > 0 && (
              <button type="button" className={seaButton.skySecondary} onClick={() => go(index - 1)}>
                {t("guide.back")}
              </button>
            )}
            {last ? (
              <button type="button" className={seaButton.skyPrimary} onClick={onClose}>
                {t("guide.done")}
              </button>
            ) : (
              <button type="button" className={seaButton.skyPrimary} onClick={() => go(index + 1)}>
                {t("guide.next")}
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** The little game screen a scene plays on: header, loading line, article. */
function Stage({ scene, clock }: { scene: SceneKey; clock: string }) {
  const { t } = useTranslation();
  const word = (w: "start" | LinkWord) => t(`guide.example.${w}`);
  return (
    <div className={`guide-stage guide-stage--${scene}`}>
      <Hud scene={scene} clock={clock} />
      <SailLine sailing={scene === "tap" || scene === "route"} />
      <div className="guide-viewport">
        {scene === "target" && <Page title={word("start")} lines={START_PAGE} tag={t("guide.startTag")} />}
        {scene === "tap" && (
          <>
            <Page title={word("start")} lines={START_PAGE} tap="trade" leaving />
            <Page title={word("trade")} lines={MIDDLE_PAGE} arriving />
          </>
        )}
        {scene === "route" && (
          <>
            <Page title={word("trade")} lines={MIDDLE_PAGE} tap="target" leaving />
            <Page title={word("target")} lines={TARGET_PAGE} arriving />
          </>
        )}
        {scene === "win" && (
          <>
            <Page title={word("target")} lines={TARGET_PAGE} />
            <Harbor />
            <div className="guide-win">
              <p className="guide-win__title">{t("guide.arrived")}</p>
              <p className="guide-win__detail">
                {t("play.result", { steps: STEPS.win[1], time: formatElapsed(FINISH_S * 1000) })}
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** The game's header in miniature: steps, the target, the clock. */
function Hud({ scene, clock }: { scene: SceneKey; clock: string }) {
  const { t } = useTranslation();
  const [before, after] = STEPS[scene];
  const reached = scene === "win";
  return (
    <div className="guide-hud">
      <div className="guide-stat">
        <span className="guide-label">{t("play.steps")}</span>
        <span className="guide-value guide-count">
          {before === after ? (
            after
          ) : (
            <>
              <span className="guide-count__old">{before}</span>
              <span className="guide-count__new">{after}</span>
              <span className="guide-plus">+1</span>
            </>
          )}
        </span>
      </div>
      <div className={reached ? "guide-goal guide-goal--reached" : "guide-goal"}>
        <span className="guide-label">{t("play.target")}</span>
        <span className="guide-value guide-goal__title">
          {t("guide.example.target")}
          {reached && <span className="guide-check">✓</span>}
        </span>
        {scene === "target" && <span className="guide-ring guide-ring--goal" />}
      </div>
      <div className="guide-stat guide-stat--time">
        <span className="guide-label">{t("play.time")}</span>
        <span className="guide-value" data-testid="guide-clock">
          {clock}
        </span>
      </div>
    </div>
  );
}

/** The line under the header, where the little ship sails while a page loads. */
function SailLine({ sailing }: { sailing: boolean }) {
  return (
    <div className="guide-line">
      <svg className="guide-line__wave" focusable="false">
        <path d={crest(2.5)} fill="none" stroke={CLEAR_SEA.mid} strokeWidth={1.5} />
      </svg>
      {sailing && (
        <span className="guide-line__ship">
          <TinyShip />
        </span>
      )}
    </div>
  );
}

/** A mock article: its title, then lines of grey text with blue links in them. */
function Page({
  title,
  lines,
  tap,
  tag,
  leaving = false,
  arriving = false,
}: {
  title: string;
  lines: TextLine[];
  /** The link the hand taps. */
  tap?: LinkWord;
  /** A label ringed around the title (the start). */
  tag?: string;
  /** This page gives way to the next one. */
  leaving?: boolean;
  /** This page replaces the one before it. */
  arriving?: boolean;
}) {
  const { t } = useTranslation();
  const modifier = leaving ? " guide-page--out" : arriving ? " guide-page--in" : "";
  return (
    <div className={`guide-page${modifier}`}>
      <div className="guide-scroll">
        <div className="guide-heading">
          <span className="guide-title">
            <span className="guide-title__text">{title}</span>
            {tag !== undefined && (
              <span className="guide-ring guide-ring--start">
                <span className="guide-tag">{tag}</span>
              </span>
            )}
          </span>
        </div>
        {lines.map((line, i) => (
          <div key={i} className="guide-text">
            {line.map((part, j) =>
              typeof part === "number" ? (
                <span key={j} className="guide-bar" style={{ width: `${part}%` }} />
              ) : (
                <span key={j} className={part === tap ? "guide-link guide-link--tap" : "guide-link"}>
                  {t(`guide.example.${part}`)}
                  {part === tap && (
                    <>
                      <span className="guide-ripple" />
                      <span className="guide-finger">
                        <Hand />
                      </span>
                    </>
                  )}
                </span>
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The finish: a strip of sea where the ship sails up to a jetty and its flag goes up. */
function Harbor() {
  return (
    <div className="guide-harbor">
      <Waves top="2cqw" amp={3} color={CLEAR_SEA.far} seconds={9} />
      <Waves top="6cqw" amp={4} color={CLEAR_SEA.mid} seconds={6} />
      <span className="guide-pier">
        <svg viewBox="0 0 24 40" focusable="false">
          <path d="M5 36 V5" fill="none" stroke={INK} strokeWidth={1.8} strokeLinecap="round" />
          <circle cx="5" cy="4" r="1.8" fill={GOLD} stroke={INK} strokeWidth={1} />
          <g className="guide-flag-up">
            <path
              className="sea-flag"
              d="M6 7 L21 11 L6 15 Z"
              fill={HULL}
              stroke={INK}
              strokeWidth={1.3}
              strokeLinejoin="round"
            />
          </g>
          <rect x="0.5" y="34" width="23" height="4" rx="1" fill={WOOD} stroke={INK} strokeWidth={1.2} />
        </svg>
      </span>
      <span className="guide-dock">
        <span className="guide-dock__bob">
          <TinyShip />
        </span>
      </span>
      <Waves top="11cqw" amp={5} color={CLEAR_SEA.near} seconds={4.5} foam={0.6} />
    </div>
  );
}

/** A pointing hand: cream with an ink outline, like the ship's sails. Its fingertip is at (11, 2). */
function Hand() {
  return (
    <svg viewBox="0 0 32 40" focusable="false">
      <path
        d="M8 21 V5 Q8 2 11 2 Q14 2 14 5 V14 Q16.5 12 19 14.5 Q21.5 13 24 16 Q26.5 15.5 27 19 V28 Q27 37 18 38 H14 Q9 38 6.5 33 L2.8 26.5 Q1.8 24 4.2 23.2 Q6 22.7 8 25 Z"
        fill={CREAM}
        stroke={INK}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <path d="M19 14.5 V20 M24 16 V21" fill="none" stroke={INK} strokeWidth={1.4} strokeLinecap="round" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="h-[18px] w-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
    >
      <circle cx="10" cy="10" r="8.2" />
      <path d="M7.7 7.7a2.4 2.4 0 1 1 3.3 2.2c-.6.3-1 .8-1 1.4v.6" />
      <circle cx="10" cy="14.6" r="0.5" fill="currentColor" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-[18px] w-[18px] shrink-0" fill="currentColor">
      <path d="M6 4.2v11.6a.8.8 0 0 0 1.2.7l9.3-5.8a.8.8 0 0 0 0-1.4L7.2 3.5a.8.8 0 0 0-1.2.7z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-[18px] w-[18px]" fill="currentColor">
      <rect x="5" y="4" width="3.5" height="12" rx="1" />
      <rect x="11.5" y="4" width="3.5" height="12" rx="1" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
    >
      <path d="M5 5 L15 15 M15 5 L5 15" />
    </svg>
  );
}
