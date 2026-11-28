import { describe, expect, it } from "vitest";
import { buildPatchTimeline, describeCable } from "./patch.frames.ts";

const JACKS = [
  { x: 141, y: 59 },
  { x: 169, y: 59 },
  { x: 141, y: 88 },
  { x: 169, y: 88 },
];

describe("buildPatchTimeline", () => {
  it("lasts 2.7 seconds per jack", () => {
    const expectedSeconds = 10.8;

    const actualSeconds = buildPatchTimeline(JACKS).totalSeconds;

    expect(actualSeconds).toBeCloseTo(expectedSeconds);
  });

  it("starts at 0, ends at 1 and only moves forward in time", () => {
    const expectedBounds = ["0", "1"];

    const keyTimes = buildPatchTimeline(JACKS).keyTimes.split(";").map(Number);
    const actualBounds = [String(keyTimes.at(0)), String(keyTimes.at(-1))];
    const actualIsIncreasing = keyTimes.every(
      (time, position) => position === 0 || time > (keyTimes[position - 1] ?? 0),
    );

    expect(actualBounds).toEqual(expectedBounds);
    expect(actualIsIncreasing).toBe(true);
  });

  it("closes the loop on the frame it started from", () => {
    const timeline = buildPatchTimeline(JACKS);
    const cablePaths = timeline.cablePaths.split(";");
    const expectedPath = cablePaths.at(0);

    const actualPath = cablePaths.at(-1);

    expect(actualPath).toBe(expectedPath);
  });

  it("gives every key time a cable path and a plug position", () => {
    const timeline = buildPatchTimeline(JACKS);
    const expectedCount = timeline.keyTimes.split(";").length;

    const actualCounts = [
      timeline.cablePaths.split(";").length,
      timeline.plugX.split(";").length,
      timeline.plugY.split(";").length,
    ];

    expect(actualCounts).toEqual([expectedCount, expectedCount, expectedCount]);
  });

  it("pulses each jack once, in order", () => {
    const expectedStarts = [0.037, 0.287, 0.537, 0.787];

    const actualStarts = buildPatchTimeline(JACKS).pulses.map((pulse) =>
      Number(Number(pulse.keyTimes.split(";")[1]).toFixed(3)),
    );

    expect(actualStarts).toEqual(expectedStarts);
  });
});

describe("describeCable", () => {
  it("draws the cable from the head socket down into the plug", () => {
    const expectedPath = "M56 42C56 4 141 24 141 59";

    const actualPath = describeCable({ x: 141, y: 59 });

    expect(actualPath).toBe(expectedPath);
  });
});
