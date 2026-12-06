import type { ClockFormat } from "../platforms/platform";

// The pure rules of the controls' clock, which shows the content's time with ads left out.

// A shown time pins the content time to within a second, so two readings agree within that.
export const SHOWN_RESOLUTION = 1;

// The content time at which the clock ticked over to `shown`. Rounded down, elapsed time ticks at
// exactly the shown second and a countdown at shown + 1 seconds left; rounded to the nearest, half a
// second earlier.
export const tickTime = (shown: number, format: ClockFormat, contentLength?: number): number | null => {
  const early = format.rounds === "nearest" ? 0.5 : 0;
  if (format.counts === "up") return shown - early;
  return contentLength === undefined ? null : contentLength - (shown + 1 - early);
};

// Whether a change of the shown seconds is one tick of a playing clock (and not a seek).
export const isTick = (before: number, after: number, format: ClockFormat) => after - before === (format.counts === "up" ? 1 : -1);

// The content time at a player time, `offset` (player time − content time) from the last reading;
// null before the content starts.
export const contentTimeOf = (player: number, offset: number): number | null => {
  const time = player - offset;
  return time >= 0 ? time : null;
};

// A glance at the controls (already up): does the shown time fit the time expected? The display can
// lag the player by a render, hence a second either side.
export const agrees = (expected: number | null, shown: number, format: ClockFormat, contentLength?: number) => {
  const tick = tickTime(shown, format, contentLength);
  if (expected === null || tick === null) return true;
  return expected >= tick - SHOWN_RESOLUTION && expected <= tick + 2 * SHOWN_RESOLUTION;
};
