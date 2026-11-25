import type { CSSProperties, ReactNode } from "react";
import "./sea-scene.css";

/** Sea colours, from the sky down to the deepest water. */
export interface SeaPalette {
  sky: string;
  far: string;
  mid: string;
  near: string;
  deep: string;
  deepest: string;
}

/** A clear day: the share card's paper sky over a blue-green sea. */
export const CLEAR_SEA: SeaPalette = {
  sky: "#F3E8D3",
  far: "#A7C7C6",
  mid: "#6E9FA6",
  near: "#3F7584",
  deep: "#2C5A68",
  deepest: "#234B58",
};

/** A grey, foggy day, for a run that ended before the target. */
export const MISTY_SEA: SeaPalette = {
  sky: "#E9E5DC",
  far: "#BCCAC7",
  mid: "#97AEB0",
  near: "#5F7F88",
  deep: "#4B6870",
  deepest: "#3F5A61",
};

/** Button classes: cream on the sea (results), brown ink on the sky (matchmaking). */
export const seaButton = {
  primary: "sea-btn sea-btn--primary",
  secondary: "sea-btn sea-btn--ghost",
  skyPrimary: "sea-btn sea-btn--ink",
  skySecondary: "sea-btn sea-btn--outline",
} as const;

const INK = "#3B2A1A";
const CREAM = "#FBF4E4";
const HULL = "#E8702A";
const HULL_SHADE = "#C2571B";
const GOLD = "#F0C030";
const SUN = "#F2C14E";
const WOOD = "#6B4A2B";

/** A wave outline from x = 0: a crest every 60px, long enough for very wide screens. */
const crests = new Map<number, string>();
export function crest(amp: number): string {
  let d = crests.get(amp);
  if (d === undefined) {
    d = `M0 8 q15 ${-amp} 30 0${" t30 0".repeat(99)}`;
    crests.set(amp, d);
  }
  return d;
}

/** One band of sea, sliding one wavelength and looping. */
export function Waves({
  top,
  amp,
  color,
  seconds,
  foam = 0,
}: {
  top: string;
  amp: number;
  color: string;
  seconds: number;
  /** Opacity of the foam line along the crest (0 = none). */
  foam?: number;
}) {
  return (
    <div className="sea-layer" style={{ top, animationDuration: `${seconds}s` }}>
      <svg focusable="false">
        <path d={`${crest(amp)} V4000 H0 Z`} fill={color} />
        {foam > 0 && (
          <path d={crest(amp)} fill="none" stroke={CREAM} strokeWidth={2} strokeOpacity={foam} />
        )}
      </svg>
    </div>
  );
}

/** The player's ship: an orange three-master with cream sails and a gold pennant. */
export function SailShip() {
  return (
    <svg viewBox="0 0 200 150" focusable="false">
      <g className="sea-bob">
        <g className="sea-rock">
          <path d="M104 12 L22 76 M104 12 L146 26" fill="none" stroke={INK} strokeWidth={1.2} strokeOpacity={0.5} />
          <path
            d="M60 96 V30 M104 96 V10 M146 96 V24 M178 92 L198 80"
            fill="none"
            stroke={INK}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <path d="M148 30 L194 80 L158 88 Z" fill={CREAM} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
          <g fill={CREAM} stroke={INK} strokeWidth={2} strokeLinejoin="round">
            <path d="M46 38 L74 38 Q81 47 74 56 L46 56 Q53 47 46 38 Z" />
            <path d="M42 60 L78 60 Q85 74 78 88 L42 88 Q49 74 42 60 Z" />
            <path d="M84 24 L124 24 Q131 38 124 52 L84 52 Q91 38 84 24 Z" />
            <path d="M80 56 L128 56 Q135 73 128 90 L80 90 Q87 73 80 56 Z" />
            <path d="M130 34 L162 34 Q169 45 162 56 L130 56 Q137 45 130 34 Z" />
            <path d="M126 60 L166 60 Q173 74 166 88 L126 88 Q133 74 126 60 Z" />
          </g>
          <path
            d="M43 38 H77 M39 60 H81 M81 24 H127 M77 56 H131 M127 34 H165 M123 60 H169"
            fill="none"
            stroke={INK}
            strokeWidth={2.6}
            strokeLinecap="round"
          />
          <path
            className="sea-flag"
            d="M104 10 L128 15 L104 20 Z"
            fill={GOLD}
            stroke={INK}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
          <rect x="16" y="76" width="40" height="22" rx="2" fill={HULL} stroke={INK} strokeWidth={2.5} />
          <path
            d="M25 82 h9 v6 h-9 Z M39 82 h9 v6 h-9 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth={1.4}
            strokeLinejoin="round"
          />
          <path d="M14 92 Q100 106 186 88 L176 120 Q166 138 144 140 L54 140 Q30 138 22 118 Z" fill={HULL} />
          <path d="M24 122 Q100 132 174 118 L170 128 Q160 140 144 140 L54 140 Q34 139 27 128 Z" fill={HULL_SHADE} />
          <path d="M18 100 Q100 113 182 96" fill="none" stroke={CREAM} strokeWidth={4} />
          <g fill={CREAM} stroke={INK} strokeWidth={1.4}>
            <circle cx="60" cy="116" r="3.2" />
            <circle cx="84" cy="118" r="3.2" />
            <circle cx="108" cy="119" r="3.2" />
            <circle cx="132" cy="117" r="3.2" />
            <circle cx="156" cy="114" r="3.2" />
          </g>
          <path
            d="M14 92 Q100 106 186 88 L176 120 Q166 138 144 140 L54 140 Q30 138 22 118 Z"
            fill="none"
            stroke={INK}
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
        </g>
      </g>
    </svg>
  );
}

function Sun({ style }: { style: CSSProperties }) {
  return (
    <svg className="sea-sun" style={style} viewBox="0 0 88 88" focusable="false">
      <circle cx="44" cy="44" r="44" fill={SUN} fillOpacity={0.28} />
      <circle cx="44" cy="44" r="28" fill={SUN} />
    </svg>
  );
}

function Cloud({ style }: { style: CSSProperties }) {
  return (
    <svg className="sea-cloud" style={style} viewBox="0 -4 64 30" focusable="false">
      <g fill={CREAM}>
        <rect x="0" y="10" width="64" height="16" rx="8" />
        <circle cx="22" cy="12" r="11" />
        <circle cx="40" cy="9" r="13" />
      </g>
    </svg>
  );
}

function Gull({ style, delay = "0s" }: { style: CSSProperties; delay?: string }) {
  return (
    <svg className="sea-gull" style={style} viewBox="-1 -1 22 7" focusable="false">
      <path
        d="M0 4 Q5 -2 10 4 Q15 -2 20 4"
        fill="none"
        stroke={INK}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ animationDelay: delay }}
      />
    </svg>
  );
}

/** The other racer: a small slate sail on the horizon. */
function OpponentShip() {
  return (
    <svg className="sea-opponent" viewBox="0 0 200 150" focusable="false">
      <path d="M108 10 V96" fill="none" stroke="#2F4258" strokeWidth={5} strokeLinecap="round" />
      <g fill="#E3E9EE" stroke="#2F4258" strokeWidth={4} strokeLinejoin="round">
        <path d="M102 24 L102 86 L46 86 Z" />
        <path d="M114 32 L114 86 L162 86 Z" />
      </g>
      <path d="M16 96 H186 L168 134 H38 Z" fill="#4F6D8F" stroke="#2F4258" strokeWidth={5} strokeLinejoin="round" />
    </svg>
  );
}

/** Hull colours for the other boats on the Solo page's sea (the player's own ship is orange). */
export const BOAT_HULLS = ["#4F6D8F", "#3F7F6E", "#7A5C8F", "#8F5A4F", "#5F7A3F", "#2F6F8F"] as const;

/** A boat's hull colour, the same every time for the same race (`seed`: e.g. its start page id). */
export function boatHull(seed: number): string {
  return BOAT_HULLS[Math.abs(Math.trunc(seed)) % BOAT_HULLS.length] ?? BOAT_HULLS[0];
}

/**
 * Another player's boat, for the Solo page's sea: a small sloop with cream sails
 * and a coloured hull, gently bobbing. `flag` raises a gold pennant (arrived).
 */
export function LittleBoat({ hull = BOAT_HULLS[0], flag = false }: { hull?: string; flag?: boolean }) {
  return (
    <svg viewBox="0 0 64 52" focusable="false" aria-hidden="true">
      <g className="sea-bob">
        <g className="sea-rock" stroke={INK} strokeLinejoin="round" strokeLinecap="round">
          <path d="M33 4 V38" fill="none" strokeWidth={2.4} />
          <path d="M30 9 L30 36 L9 36 Z" fill={CREAM} strokeWidth={2} />
          <path d="M36 12 L36 36 L54 36 Z" fill={CREAM} strokeWidth={2} />
          {flag && <path className="sea-flag" d="M33 3 L45 6 L33 9 Z" fill={GOLD} strokeWidth={1.4} />}
          <path d="M4 38 H60 L53 49 H11 Z" fill={hull} strokeWidth={2.4} />
        </g>
      </g>
    </svg>
  );
}

/** Ripples spreading from the ship while it looks for an opponent (back or front half). */
function Pings({ half }: { half: "back" | "front" }) {
  const arc = half === "back" ? "M122 40 A28 7 0 0 1 178 40" : "M122 40 A28 7 0 0 0 178 40";
  return (
    <svg className="sea-rings" viewBox="0 0 300 80" focusable="false">
      {[0, 0.9].map((delay) => (
        <g key={delay} className="sea-ping" style={{ animationDelay: `${delay}s` }}>
          <path
            d={arc}
            fill="none"
            stroke={CREAM}
            strokeWidth={2}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
    </svg>
  );
}

function Wake() {
  return (
    <div className="sea-wake">
      <span style={{ left: 14, top: 1, width: 16 }} />
      <span style={{ left: 6, top: 7, width: 12, animationDelay: "-0.6s" }} />
      <span style={{ left: 16, top: 13, width: 10, animationDelay: "-1.2s" }} />
    </div>
  );
}

/** What the ship is doing: setting sail, looking for / sighting an opponent, or waiting. */
export type VoyageMood = "sail" | "search" | "found" | "idle";

/**
 * A full-screen sea with the ship in the middle, for loading and matchmaking.
 * `children` (the status text and any actions) sit in the sky above the ship.
 */
export function SeaVoyage({ mood, children }: { mood: VoyageMood; children: ReactNode }) {
  const sea = CLEAR_SEA;
  return (
    <main className="sea-scene sea-voyage" style={{ background: sea.sky }} data-testid={`sea-voyage-${mood}`}>
      <div aria-hidden="true">
        <Sun style={{ right: "max(12px, calc(50% - 160px))", top: "16%" }} />
        <Cloud style={{ left: "6%", top: "11%", width: 70, height: 33 }} />
        <Cloud style={{ left: "60%", top: "15%", animationDelay: "-9s" }} />
        <Cloud style={{ left: "3%", top: "35%", width: 58, height: 27, animationDelay: "-17s" }} />
        <Gull style={{ left: "calc(50% - 100px)", top: "30%" }} />
        <Gull style={{ left: "calc(50% - 62px)", top: "28%", width: 16, height: 5 }} delay="-0.45s" />
        {mood === "found" && <OpponentShip />}
        <Waves top="calc(var(--horizon) - 8px)" amp={4} color={sea.far} seconds={9} />
        <Waves top="calc(var(--horizon) + 10px)" amp={6} color={sea.mid} seconds={6} />
        {mood === "search" && <Pings half="back" />}
        <div className="sea-ship">
          <SailShip />
        </div>
        <Waves top="calc(var(--horizon) + 34px)" amp={8} color={sea.near} seconds={4.5} foam={0.6} />
        {mood === "sail" && <Wake />}
        {mood === "search" && <Pings half="front" />}
        <Waves top="calc(var(--horizon) + 80px)" amp={5} color={sea.deep} seconds={7} />
        <Waves top="calc(var(--horizon) + 162px)" amp={4} color={sea.deepest} seconds={10} />
      </div>
      <div className="sea-voyage__text">{children}</div>
    </main>
  );
}

/**
 * The home page's horizon: sun, clouds and gulls above the sea, and the ship
 * slowly crossing it. The sea below continues as the page's lower half.
 */
export function HomeBand() {
  const sea = CLEAR_SEA;
  return (
    <div className="sea-band sea-band--home" aria-hidden="true" data-testid="home-sea">
      <Sun style={{ right: "max(16px, calc(50% - 280px))", top: 2, width: 64, height: 64 }} />
      <Cloud style={{ left: "8%", top: 18 }} />
      <Cloud style={{ left: "52%", top: 6, width: 52, height: 24, animationDelay: "-13s" }} />
      <Gull style={{ left: "28%", top: 58 }} />
      <Gull style={{ left: "32%", top: 50, width: 16, height: 5 }} delay="-0.45s" />
      <Waves top="82px" amp={4} color={sea.far} seconds={9} />
      <Waves top="96px" amp={6} color={sea.mid} seconds={6} />
      <div className="sea-ship sea-ship--cross">
        <SailShip />
      </div>
      <Waves top="118px" amp={8} color={sea.near} seconds={4.5} foam={0.6} />
      <Waves top="144px" amp={5} color={sea.deep} seconds={7} />
    </div>
  );
}

/** The icon's little ship (the favicon's drawing, moved to the origin), for tight spots. */
export function TinyShip() {
  return (
    <svg viewBox="0 0 54 42" focusable="false">
      <g className="sea-tiny-rock" stroke={INK} strokeLinejoin="round" strokeLinecap="round">
        <path d="M13 32 V12 M25 33 V1 M37 32 V7 M46 32 L53 27.5" fill="none" strokeWidth={2.2} />
        <path d="M38 10 L51 28.5 L43 30.5 Z" fill={CREAM} strokeWidth={1.6} />
        <path d="M8 15 H18 Q20 22 18 29 H8 Q10 22 8 15 Z" fill={CREAM} strokeWidth={1.8} />
        <path d="M18 5 H32 Q35 17 32 29 H18 Q21 17 18 5 Z" fill={CREAM} strokeWidth={1.8} />
        <path d="M31 10 H43 Q45.5 19.5 43 29 H31 Q33.5 19.5 31 10 Z" fill={CREAM} strokeWidth={1.8} />
        <path d="M25 1 L32.5 3.5 L25 6 Z" fill={GOLD} strokeWidth={1.2} />
        <rect x="1" y="26.5" width="10" height="7.5" rx="1" fill={HULL} strokeWidth={1.8} />
        <path d="M1 33 Q25 38 50 31 L47 40 Q44 46 37 46 L13 46 Q6 46 3.5 40 Z" fill={HULL} strokeWidth={2.4} />
      </g>
    </svg>
  );
}

/**
 * The line under the reader's header: a still wave while reading. While the next
 * article loads, the waves flow and the little ship sails across (after a short
 * pause, so a fast load doesn't flash it).
 */
export function SeaLoadingLine({ loading }: { loading: boolean }) {
  return (
    <div
      className={loading ? "sea-scene sea-line sea-line--loading" : "sea-scene sea-line"}
      aria-hidden="true"
      data-testid="reader-loading-line"
    >
      <div className="sea-line__water">
        <svg className="sea-line__wave" focusable="false">
          <path d={crest(3)} fill="none" stroke={CLEAR_SEA.mid} strokeWidth={1.5} />
        </svg>
      </div>
      {loading && (
        <div className="sea-tiny-track" data-testid="reader-loading-ship">
          <div className="sea-tiny">
            <TinyShip />
          </div>
        </div>
      )}
    </div>
  );
}

/** A four-point sparkle centred on (cx, cy). */
function star(cx: number, cy: number, s: number): string {
  const p = (dx: number, dy: number) => `${cx + dx * s} ${cy + dy * s}`;
  return `M${p(0, -6)} L${p(1.6, -1.6)} L${p(6, 0)} L${p(1.6, 1.6)} L${p(0, 6)} L${p(-1.6, 1.6)} L${p(-6, 0)} L${p(-1.6, -1.6)} Z`;
}

/** The island with its lighthouse and the jetty where the ship docks and raises its flag. */
function Harbor() {
  return (
    <svg className="sea-harbor" viewBox="0 0 190 200" focusable="false">
      <path
        d="M34 172 Q46 112 96 100 Q138 92 160 114 Q174 132 186 172 Z"
        fill="#E3CF9F"
        stroke={INK}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <circle className="sea-glow" cx="120" cy="48" r="16" fill={GOLD} />
      <path d="M109 98 L113 54 H127 L131 98 Z" fill={CREAM} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <path d="M111.9 66 H128.1 L128.8 74 H111.2 Z M110.5 82 H129.5 L130.3 90 H109.7 Z" fill={WOOD} />
      <rect x="111" y="42" width="18" height="12" rx="1" fill={GOLD} stroke={INK} strokeWidth={2} />
      <path d="M109 54 H131" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" />
      <path d="M108 42 L120 31 L132 42 Z" fill={WOOD} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <path d="M5 151 V172 M27 151 V172 M49 151 V172" fill="none" stroke={INK} strokeWidth={3} />
      <rect x="1" y="146" width="70" height="5" rx="1" fill={WOOD} stroke={INK} strokeWidth={1.5} />
      <path d="M9 147 V102" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" />
      <circle cx="9" cy="101" r="2.2" fill={GOLD} stroke={INK} strokeWidth={1} />
      <g className="sea-raise">
        <path
          className="sea-flag"
          d="M10 104 L33 109 L10 114 Z"
          fill={HULL}
          stroke={INK}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
      </g>
      <g fill={GOLD} stroke={INK} strokeWidth={1} strokeLinejoin="round">
        <path className="sea-sparkle" d={star(43, 98, 1)} />
        <path className="sea-sparkle" style={{ animationDelay: "4.25s" }} d={star(27, 88, 0.7)} />
        <path className="sea-sparkle" style={{ animationDelay: "4.4s" }} d={star(51, 116, 0.8)} />
      </g>
    </svg>
  );
}

/** The target, out of reach: a faint lighthouse far off in the fog. */
function FarLighthouse() {
  return (
    <svg className="sea-far-light" viewBox="0 0 90 44" focusable="false">
      <path d="M6 44 Q20 22 42 22 Q66 22 86 30 V44 Z" fill="#AEBBB8" />
      <path d="M40 34 L42 12 H48 L50 34 Z M40.5 6 L45 1 L49.5 6 Z" fill="#9AA8A6" />
      <rect x="41.5" y="6" width="7" height="6" fill="#C8CDC4" />
    </svg>
  );
}

function AnchorChain() {
  return (
    <svg className="sea-chain" viewBox="0 0 34 36" focusable="false">
      <path d="M2 2 L32 32" fill="none" stroke={INK} strokeWidth={1.8} strokeDasharray="3 2.5" strokeLinecap="round" />
    </svg>
  );
}

function Fog({ bands }: { bands: CSSProperties[] }) {
  return (
    <>
      {bands.map((style, i) => (
        <span key={i} className={i % 2 === 0 ? "sea-fog" : "sea-fog sea-fog--b"} style={style} />
      ))}
    </>
  );
}

const BAND_FOG: CSSProperties[] = [
  { left: "48%", top: 10, width: "49%", height: 16, opacity: 0.8 },
  { left: "2%", top: 86, width: "51%", height: 14, opacity: 0.7, animationDuration: "17s" },
  { left: "50%", top: 106, width: "54%", height: 12, opacity: 0.65, animationDuration: "19s", animationDelay: "-6s" },
  { left: "10%", top: 132, width: "59%", height: 12, opacity: 0.5, animationDuration: "21s", animationDelay: "-4s" },
];

const SKY_FOG: CSSProperties[] = [
  { left: "8%", top: 96, width: "34%", height: 12, opacity: 0.5 },
  { left: "60%", top: 134, width: "30%", height: 10, opacity: 0.45, animationDuration: "19s" },
];

/** Decoration behind the result stats: sun and clouds, or fog when the target wasn't reached. */
export function ResultSky({ reached }: { reached: boolean }) {
  return (
    <div className="sea-sky" aria-hidden="true">
      {reached ? (
        <>
          <Sun style={{ left: "max(8px, calc(50% - 186px))", top: 28, width: 62, height: 62 }} />
          <Cloud style={{ left: "4%", top: 150, width: 58, height: 27 }} />
          <Cloud style={{ left: "44%", top: 176, animationDelay: "-11s" }} />
        </>
      ) : (
        <Fog bands={SKY_FOG} />
      )}
    </div>
  );
}

/**
 * The band between the result stats and the sea: the ship sails into port and
 * raises its flag, or (target not reached) rides at anchor in the fog with the
 * lighthouse far away.
 */
export function HarborBand({ reached }: { reached: boolean }) {
  const sea = reached ? CLEAR_SEA : MISTY_SEA;
  return (
    <div
      className={reached ? "sea-band" : "sea-band sea-calm"}
      aria-hidden="true"
      data-testid={reached ? "sea-arrive" : "sea-anchor"}
    >
      {!reached && (
        <div className="sea-stage">
          <span className="sea-pale-sun" />
          <FarLighthouse />
        </div>
      )}
      <Waves top="110px" amp={reached ? 4 : 3} color={sea.far} seconds={reached ? 9 : 12} />
      <Waves top="126px" amp={reached ? 6 : 4} color={sea.mid} seconds={reached ? 6 : 9} />
      <div className="sea-stage">
        {reached ? <Harbor /> : <AnchorChain />}
        <div className={reached ? "sea-ship sea-ship--dock" : "sea-ship sea-ship--anchor"}>
          <SailShip />
        </div>
      </div>
      <Waves
        top="148px"
        amp={reached ? 8 : 6}
        color={sea.near}
        seconds={reached ? 4.5 : 7}
        foam={reached ? 0.6 : 0.4}
      />
      <Waves top="182px" amp={reached ? 5 : 4} color={sea.deep} seconds={reached ? 7 : 10} />
      {!reached && <Fog bands={BAND_FOG} />}
    </div>
  );
}
