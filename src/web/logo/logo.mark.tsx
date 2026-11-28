import { buildPatchTimeline, describeCable, type JackPulse, type Point } from "./patch.frames.ts";

type JackGlyphShape = "diamond" | "hexagon" | "triangle" | "ring";

type ModelJack = Point & { color: string; glyph: JackGlyphShape };

type LogoMarkProps = { isAnimated: boolean; label?: string; className?: string };

const OUTLINE = "var(--logo-outline)";
const FACE = "var(--logo-face)";
const BLUE = "var(--logo-blue)";
const CORAL = "var(--logo-coral)";
const EASING = ".4 0 .2 1";
const BLINK_SECONDS = 4;
// why: each frame hugs its drawing, so the mark lines up with the text beside it; the moving cable rises higher than the still one
const STILL_FRAME = "5 12 191 103";
const MOVING_FRAME = "4 2 193 114";
// why: the brand mark's own cable, into the patchbay's side input, drawn when nothing moves
const BRAND_CABLE = "M56 42C56 8 102 6 102 46C102 64 106 73 112 73";

const JACKS: readonly ModelJack[] = [
  { x: 141, y: 59, color: BLUE, glyph: "diamond" },
  { x: 169, y: 59, color: CORAL, glyph: "hexagon" },
  { x: 141, y: 88, color: "var(--logo-amber)", glyph: "triangle" },
  { x: 169, y: 88, color: "var(--logo-teal)", glyph: "ring" },
];
const TIMELINE = buildPatchTimeline(JACKS);
const FIRST_JACK = JACKS[0] as ModelJack;

function LogoMark({ isAnimated, label, className }: LogoMarkProps) {
  const isDecorative = label === undefined;
  const view = (
    <svg
      viewBox={isAnimated ? MOVING_FRAME : STILL_FRAME}
      role={isDecorative ? undefined : "img"}
      aria-label={label}
      aria-hidden={isDecorative ? true : undefined}
      className={className}
    >
      <RobotHead isAnimated={isAnimated} />
      <rect
        x="115"
        y="34"
        width="78"
        height="78"
        rx="17"
        fill={FACE}
        stroke={OUTLINE}
        strokeWidth="6"
      />
      {isAnimated ? null : (
        <circle cx="115" cy="73" r="7.5" fill={CORAL} stroke={OUTLINE} strokeWidth="4" />
      )}
      {JACKS.map((jack) => (
        <JackSocket key={jack.glyph} jack={jack} />
      ))}
      {isAnimated
        ? TIMELINE.pulses.map((pulse, position) => (
            <PulseRing
              key={JACKS[position]?.glyph}
              pulse={pulse}
              color={JACKS[position]?.color ?? CORAL}
            />
          ))
        : null}
      {isAnimated ? <MovingCable /> : <BrandCable />}
      <circle cx="56" cy="44" r="7.5" fill={BLUE} stroke={OUTLINE} strokeWidth="4" />
    </svg>
  );

  return view;
}

function RobotHead({ isAnimated }: { isAnimated: boolean }) {
  const view = (
    <g>
      <rect x="5" y="58" width="14" height="30" rx="7" fill={BLUE} />
      <rect x="81" y="58" width="14" height="30" rx="7" fill={BLUE} />
      <path d="M30 46V30" stroke={BLUE} strokeWidth="5" strokeLinecap="round" />
      <circle cx="30" cy="25" r="6" fill={BLUE} />
      <rect
        x="14"
        y="44"
        width="72"
        height="62"
        rx="17"
        fill={FACE}
        stroke={OUTLINE}
        strokeWidth="6"
      />
      <RobotEye x={38} isAnimated={isAnimated} />
      <RobotEye x={62} isAnimated={isAnimated} />
      <path
        d="M41 86q9 8 18 0"
        fill="none"
        stroke={OUTLINE}
        strokeWidth="5"
        strokeLinecap="round"
      />
    </g>
  );

  return view;
}

function RobotEye({ x, isAnimated }: { x: number; isAnimated: boolean }) {
  const view = (
    <ellipse cx={x} cy="72" rx="5.5" ry="5.5" fill={OUTLINE}>
      {isAnimated ? (
        <animate
          attributeName="ry"
          values="5.5;5.5;0.8;5.5"
          keyTimes="0;0.94;0.97;1"
          dur={`${BLINK_SECONDS}s`}
          repeatCount="indefinite"
        />
      ) : null}
    </ellipse>
  );

  return view;
}

function JackSocket({ jack }: { jack: ModelJack }) {
  const view = (
    <g>
      <circle cx={jack.x} cy={jack.y} r="12" fill={jack.color} stroke={OUTLINE} strokeWidth="4" />
      <JackGlyph jack={jack} />
    </g>
  );

  return view;
}

function JackGlyph({ jack }: { jack: ModelJack }) {
  const { x, y } = jack;

  if (jack.glyph === "diamond") {
    const diamond = <path d={`M${x} ${y - 6.5}l6.5 6.5-6.5 6.5-6.5-6.5z`} fill={FACE} />;

    return diamond;
  }

  if (jack.glyph === "hexagon") {
    const hexagon = <path d={`M${x} ${y - 5.8}l5 2.9v5.8l-5 2.9-5-2.9v-5.8z`} fill={FACE} />;

    return hexagon;
  }

  if (jack.glyph === "triangle") {
    const triangle = <path d={`M${x} ${y - 6}l6 10.5h-12z`} fill={FACE} />;

    return triangle;
  }

  const ring = <circle cx={x} cy={y} r="4" fill="none" stroke={FACE} strokeWidth="3" />;

  return ring;
}

function PulseRing({ pulse, color }: { pulse: JackPulse; color: string }) {
  const timing = {
    keyTimes: pulse.keyTimes,
    dur: `${TIMELINE.totalSeconds}s`,
    repeatCount: "indefinite",
  };
  const view = (
    <circle
      cx={pulse.jack.x}
      cy={pulse.jack.y}
      r="12"
      fill="none"
      stroke={color}
      strokeWidth="3"
      opacity="0"
    >
      <animate attributeName="r" values={pulse.radius} {...timing} />
      <animate attributeName="opacity" values={pulse.opacity} {...timing} />
    </circle>
  );

  return view;
}

function MovingCable() {
  const motion = {
    keyTimes: TIMELINE.keyTimes,
    dur: `${TIMELINE.totalSeconds}s`,
    repeatCount: "indefinite",
    calcMode: "spline",
    keySplines: listSplines(TIMELINE.keyTimes),
  };
  const view = (
    <g>
      <path
        d={describeCable(FIRST_JACK)}
        fill="none"
        stroke={CORAL}
        strokeWidth="7"
        strokeLinecap="round"
      >
        <animate attributeName="d" values={TIMELINE.cablePaths} {...motion} />
      </path>
      <circle
        cx={FIRST_JACK.x}
        cy={FIRST_JACK.y}
        r="6"
        fill={CORAL}
        stroke={OUTLINE}
        strokeWidth="3"
      >
        <animate attributeName="cx" values={TIMELINE.plugX} {...motion} />
        <animate attributeName="cy" values={TIMELINE.plugY} {...motion} />
      </circle>
    </g>
  );

  return view;
}

function listSplines(keyTimes: string): string {
  const intervals = keyTimes.split(";").length - 1;
  const splines = Array.from({ length: intervals }, () => EASING).join(";");

  return splines;
}

function BrandCable() {
  const view = (
    <path d={BRAND_CABLE} fill="none" stroke={CORAL} strokeWidth="7" strokeLinecap="round" />
  );

  return view;
}

export { LogoMark };
