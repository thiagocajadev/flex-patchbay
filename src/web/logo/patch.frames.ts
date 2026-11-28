type Point = { x: number; y: number };

type CableFrame = { point: Point; seconds: number };

type PatchTimeline = {
  totalSeconds: number;
  keyTimes: string;
  cablePaths: string;
  plugX: string;
  plugY: string;
  pulses: readonly JackPulse[];
};

type JackPulse = { jack: Point; keyTimes: string; radius: string; opacity: string };

const SOCKET: Point = { x: 56, y: 42 };
const LIFT_Y = 28;
const CABLE_DROP = 35;
const PLUG_SECONDS = 0.4;
const HOLD_SECONDS = 1.4;
const UNPLUG_SECONDS = 0.4;
const TRAVEL_SECONDS = 0.5;
const PULSE_RADIUS_START = 12;
const PULSE_RADIUS_END = 22;
const PULSE_OPACITY = 0.9;
// why: a pulse switches on at the instant the plug lands, and SMIL needs strictly increasing key times
const INSTANT = 0.001;

function buildPatchTimeline(jacks: readonly Point[]): PatchTimeline {
  const frames = listCableFrames(jacks);
  const totalSeconds = Number((frames.at(-1)?.seconds ?? 0).toFixed(3));
  const keyTimes = frames.map((frame) => formatNumber(frame.seconds / totalSeconds)).join(";");
  const cablePaths = frames.map((frame) => describeCable(frame.point)).join(";");
  const plugX = frames.map((frame) => frame.point.x).join(";");
  const plugY = frames.map((frame) => frame.point.y).join(";");
  const pulses = jacks.map((jack, position) => describePulse(jack, position, totalSeconds));
  const timeline = { totalSeconds, keyTimes, cablePaths, plugX, plugY, pulses };

  return timeline;
}

function listCableFrames(jacks: readonly Point[]): CableFrame[] {
  const frames: CableFrame[] = [];
  let seconds = 0;

  for (const jack of jacks) {
    const lifted = { x: jack.x, y: LIFT_Y };

    frames.push({ point: lifted, seconds });
    seconds += PLUG_SECONDS;
    frames.push({ point: jack, seconds });
    seconds += HOLD_SECONDS;
    frames.push({ point: jack, seconds });
    seconds += UNPLUG_SECONDS;
    frames.push({ point: lifted, seconds });
    seconds += TRAVEL_SECONDS;
  }

  const first = frames.at(0);

  if (first !== undefined) {
    frames.push({ point: first.point, seconds });
  }

  return frames;
}

function describeCable(plug: Point): string {
  const path = `M${SOCKET.x} ${SOCKET.y}C${SOCKET.x} 4 ${plug.x} ${plug.y - CABLE_DROP} ${plug.x} ${plug.y}`;

  return path;
}

function describePulse(jack: Point, position: number, totalSeconds: number): JackPulse {
  const stepSeconds = PLUG_SECONDS + HOLD_SECONDS + UNPLUG_SECONDS + TRAVEL_SECONDS;
  const start = (position * stepSeconds + PLUG_SECONDS) / totalSeconds;
  const end = start + HOLD_SECONDS / totalSeconds;
  const keyTimes = [0, start, start + INSTANT, end, 1].map(formatNumber).join(";");
  const radius = [
    PULSE_RADIUS_START,
    PULSE_RADIUS_START,
    PULSE_RADIUS_START,
    PULSE_RADIUS_END,
    PULSE_RADIUS_END,
  ].join(";");
  const opacity = [0, 0, PULSE_OPACITY, 0, 0].join(";");
  const pulse = { jack, keyTimes, radius, opacity };

  return pulse;
}

function formatNumber(value: number): string {
  const formatted = String(Number(value.toFixed(4)));

  return formatted;
}

export type { JackPulse, PatchTimeline, Point };
export { buildPatchTimeline, describeCable };
