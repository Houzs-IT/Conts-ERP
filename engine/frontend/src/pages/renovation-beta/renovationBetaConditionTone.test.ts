import { describe, expect, it } from "vitest";
import { TONES, betaConditionTone } from "./renovationBetaTheme";

describe("betaConditionTone", () => {
  const family = (text: string): string => {
    const [ink] = betaConditionTone(text);
    return (Object.keys(TONES) as (keyof typeof TONES)[]).find((k) => TONES[k].ink === ink) ?? "none";
  };
  it.each([
    ["3D amendment", "red"], ["2D amendment", "red"],
    ["New · team not assigned", "amber"], ["3D sent · waiting client", "amber"],
    ["Carpentry measure booked", "accent"], ["Site briefing booked", "accent"], ["Done all design", "accent"], ["Handed over", "accent"],
    ["Pending site measure", "grey"],
    ["3D in progress", "blue"], ["2D in progress", "blue"], ["Pending 3D design", "blue"], ["Pending carpentry measure", "blue"], ["Pending PO", "blue"],
  ])("%s is %s", (words, expected) => expect(family(words)).toBe(expected));
});
