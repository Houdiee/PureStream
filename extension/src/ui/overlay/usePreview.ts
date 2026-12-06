import { useEffect, useState } from "react";
import { ResultAsync } from "neverthrow";
import type { Platform } from "../../platforms/platform";
import { seekContent } from "../../playback/content-time";

const play = ResultAsync.fromThrowable((video: HTMLVideoElement) => video.play());

// A preview starts this long before the scene, so its leading edge can be judged.
export const PREVIEW_MARGIN_SECONDS = 3;

// The editor's Preview: plays the scene from just before it; pressed again, pauses and ends it. Ends
// on its own once the scene is past or the viewer moves elsewhere; closing the editor doesn't move
// the video. `status` is what the button shows while previewing.
export const usePreview = (platform: Platform, range: { start: number; end: number } | null, filtered: boolean, contentTime: number) => {
  const [previewing, setPreviewing] = useState(false);
  const [from, setFrom] = useState(0);
  // The seek takes a moment to land and the video time is polled: it counts once it's where the
  // preview starts (a seek lands within a second).
  const [reached, setReached] = useState(false);

  useEffect(() => {
    if (previewing && !reached && Math.abs(contentTime - from) <= 1) setReached(true);
  }, [previewing, reached, contentTime, from]);

  const inWindow = !!range && contentTime >= range.start - PREVIEW_MARGIN_SECONDS - 1 && contentTime < range.end + PREVIEW_MARGIN_SECONDS;
  const over = !range || (reached && !inWindow);
  useEffect(() => {
    if (previewing && over) setPreviewing(false);
  }, [previewing, over]);

  const toggle = () => {
    const video = platform.getVideoElement().unwrapOr(null);
    if (!video || !range) return;
    if (previewing) {
      video.pause();
      setPreviewing(false);
      return;
    }
    const at = Math.max(0, range.start - PREVIEW_MARGIN_SECONDS);
    // The time unknown, so nowhere to seek to: nothing to preview yet.
    if (!seekContent(at)) return;
    setFrom(at);
    setReached(false);
    void play(video);
    setPreviewing(true);
  };

  // Counts down from the margin at most: a seek can land a little before its target (keyframes), which
  // would start the count one higher.
  const countdown = (until: string, seconds: number) => `${until} ${Math.min(PREVIEW_MARGIN_SECONDS, Math.ceil(seconds))} s`;

  const status = () => {
    if (!range) return null;
    const until = filtered ? "Filter in" : "Scene in";
    if (!reached) return countdown(until, range.start - from);
    if (contentTime < range.start) return countdown(until, range.start - contentTime);
    if (contentTime < range.end) return filtered ? "Filtering" : "Playing";
    return "Done";
  };

  return { previewing, toggle, status: previewing ? status() : null };
};
