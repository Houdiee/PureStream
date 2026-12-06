import type { ContentScriptContext } from "wxt/utils/content-script-context";
import type { Result } from "neverthrow";
import { mountUi, unmountUi } from "../ui/overlay/mount-ui";
import { adPlaying, type Platform, type PlatformError } from "../platforms/platform";
import { toBackground } from "../messaging";
import { createSceneStore } from "../scenes/scene-store";
import { countsFor, isOwn } from "../scenes/segment";
import { loadPersonalReports } from "../scenes/personal-reports";
import { startFiltering } from "../playback/filtering";
import { watchForDonation } from "./donation";
import { describeListing, type OffReason, type Session } from "./session";
import { carriedOver, listingOf, nextStep, reconcile } from "./listing-rules";
import type { VideoTick } from "./video-monitor";
import { toast } from "../toast";
import { showError, toMessage } from "../error";
import { currentConfig, onConfigChange } from "../config";
import { episodeLabel, plural, type Listing, type ViewingContext } from "../model";
import { createLogger } from "../logger";

const log = createLogger("session");

interface CreateSessionControllerOptions {
  ctx: ContentScriptContext;
  platform: Platform;
  session: Session;
}

const keyOf = (read: Result<Listing, PlatformError>) => JSON.stringify(read.isOk() ? read.value : read.error);

export const createSessionController = ({ ctx, platform, session }: CreateSessionControllerOptions) => {
  let currentVideo: HTMLVideoElement | null = null;
  // This video has read as a show (see reconcile).
  let showSeen = false;
  // The previous video's listing while a new video's overlay may still show it.
  let carried: Listing | undefined;
  // The listing of a video just replaced by one that couldn't be measured yet, for a moment: it's measured a poll
  // later, after the session was torn down (live: Disney+'s length comes from its player), while the page may still
  // show the last title. Not when the video went away: the same title opened again must start at once.
  let lost: { listing: Listing; at: number } | null = null;
  let awaitingListingSince = 0;
  let lastRead = "";
  // The sticky "couldn't tell what's playing" warning, closed once the listing is read.
  let listingWarningId: string | null = null;

  // These run every poll tick; a "still waiting" state is logged once until it changes.
  const logged = new Set<string>();
  const once = (key: string, write: () => void) => {
    if (logged.has(key)) return;
    logged.add(key);
    write();
  };

  const closeListingWarning = () => {
    if (listingWarningId) toast.close(listingWarningId);
    listingWarningId = null;
    logged.delete("listing-warning");
  };

  // For bug reports: the video's and the player's own time and length, which disagree where a site's ads do.
  const logDurations = (when: string, video: HTMLVideoElement) =>
    log.info("duration check", {
      when,
      videoTime: video.currentTime,
      videoDuration: video.duration,
      playerTime: platform.timeline.time(video),
      playerLength: platform.timeline.length(video).unwrapOr(null),
    });

  // Filtering can't go on in this video; the viewer is told, since scenes will now play. An ad where the
  // site's clock isn't checked yet shows only in the popup, so the viewer isn't interrupted for it.
  const turnOff = (video: HTMLVideoElement, listing: Listing, reason: OffReason, replaces: string | null) => {
    logDurations(`off: ${reason}`, video);
    session.teardown({ phase: "off", listing, reason }, replaces);
    const message = OFF_MESSAGES[reason];
    if (message) toast.warn(message, { duration: null, replaces });
  };

  // The activation toast, so turning community reports on can replace it.
  let startToastId: string | null = null;

  // `replaces`: a toast still open about this listing (the warning, a failed fetch), which the outcome takes the place of.
  const activate = async (video: HTMLVideoElement, listing: Listing, replaces: string | null = null) => {
    const attempt = session.teardown({ phase: "fetching", listing }, replaces);
    const src = video.currentSrc;
    listingWarningId = null;
    const context: ViewingContext = { platform: platform.name, ...listing };
    const displayTitle = describeListing(listing);
    log.info("fetching segments", context);

    const result = await toBackground("GET_SEGMENTS", context);
    if (session.isStale(attempt)) {
      log.info("segments resolved stale, discarding", { title: displayTitle });
      return;
    }
    if (result.isErr()) {
      log.error("fetching segments failed", { title: displayTitle, error: result.error });
      session.set({ phase: "failed", listing });
      showError(
        result.error,
        (toastId) => {
          if (video === currentVideo && !session.isStale(attempt)) void activate(video, listing, toastId);
        },
        { replaces },
      );
      return;
    }
    const personalReports = await loadPersonalReports(context);
    if (session.isStale(attempt)) return;
    // Community segments come computed from the API, with the viewer's shared and personal reports on top.
    const scenes = createSceneStore(context, result.value.segments, result.value.own, personalReports);
    const segments = scenes.segments();
    log.info("activated", { title: displayTitle, count: segments.length, segments });

    // Gone, or another video in the same element, while the scenes were fetched: what's playing is read again.
    if (!video.isConnected || video.currentSrc !== src) {
      log.warn("the video changed while its scenes were fetched, reading it again", { title: displayTitle });
      awaitingListingSince = Date.now();
      session.set({ phase: "awaitingListing" });
      return;
    }

    session.set({ phase: "active", listing, scenes });
    startToastId = notifySessionStart(listing, segments.filter(countsFor(currentConfig())).length, replaces);
    startFiltering({ video, platform, context, scenes, onOff: (reason, replacing) => turnOff(video, listing, reason, replacing) });
    watchForDonation(video, context);
    logDurations("activated", video);
  };

  const onVideo = async ({ video, isNewVideo, listing }: VideoTick) => {
    currentVideo = video;
    if (isNewVideo) {
      log.info("new video -> tearing down previous session and remounting UI");
      const recentlyLost = lost && Date.now() - lost.at < LOST_LISTING_MS ? lost.listing : undefined;
      carried = platform.forceHover ? (listingOf(session.state) ?? recentlyLost) : undefined;
      lost = null;
      session.teardown();
      showSeen = false;
      logged.clear();
      listingWarningId = null;

      await mountUi(ctx);
      // Lost while the overlay mounted (PureStream switched off, the video gone): it goes again, and nothing starts.
      // A newer video's own pass carries on instead of this one.
      if (currentVideo === null) return unmountUi();
      if (currentVideo !== video) return;
      awaitingListingSince = Date.now();
      session.set({ phase: "awaitingListing" });
    }

    const reconciled = reconcile(listing, showSeen);
    showSeen = reconciled.showSeen;
    const { read } = reconciled;

    const stillCarried = carriedOver(read, carried);
    // The title went: bring the overlay back, to read it afresh.
    if (carried && !stillCarried && read.isErr()) platform.forceHover?.(video);
    carried = stillCarried;
    if (carried) once("carried", () => log.info("the new video still shows the previous one's listing, waiting to read it afresh"));

    const key = keyOf(read);
    if (isNewVideo || key !== lastRead) {
      lastRead = key;
      log.info("listing read", read.isOk() ? read.value : { unknown: read.error });
    }

    if (session.state.phase === "off" && session.state.reason === "ads" && !adPlaying(platform))
      once("after-ad", () => logDurations("after the ad", video));

    // Only time spent playing counts toward the warning: paused, nothing plays unfiltered (live: it
    // showed on a paused Prime Video after the player reloaded its video).
    if (video.paused) awaitingListingSince = Date.now();
    const step = nextStep(read, session.state, Date.now() - awaitingListingSince, carried);
    if (step.kind === "wait") return;
    if (step.kind === "warn") {
      once("listing-warning", () => {
        listingWarningId = toast.warn(`${toMessage(step.error)}. Nothing is filtered until PureStream can tell`, { duration: null });
      });
      return;
    }
    if (step.kind === "keep") return closeListingWarning();
    if (step.from) log.info("listing changed under the same video, reloading", { from: step.from, to: step.listing });
    // The warning gives way to what the listing brings.
    const warning = listingWarningId;
    listingWarningId = null;
    logged.delete("listing-warning");
    await activate(video, step.listing, warning);
  };

  const onLost = (replaced: boolean) => {
    log.info("video lost, full teardown");
    const listing = listingOf(session.state);
    lost = replaced && listing ? { listing, at: Date.now() } : null;
    currentVideo = null;
    session.teardown();
    unmountUi();
  };

  // Community reports turned on where nothing was filtered: the viewer is told what is now, as at the start.
  let communityOn = currentConfig().communityReportsEnabled;
  onConfigChange(() => {
    const { communityReportsEnabled } = currentConfig();
    const turnedOn = communityReportsEnabled && !communityOn;
    communityOn = communityReportsEnabled;
    const { state } = session;
    if (!turnedOn || state.phase !== "active") return;
    const segments = state.scenes.segments();
    if (segments.some(isOwn)) return;
    startToastId = notifySessionStart(state.listing, segments.length, startToastId);
  });

  return { onVideo, onLost };
};

const LOST_LISTING_MS = 10_000;

const OFF_MESSAGES: Partial<Record<OffReason, string>> = {
  clock: "Couldn't read the player's clock, so nothing is filtered in this video",
  adsUnseen: "PureStream can't see this site's ads yet, so nothing is filtered in this video",
  adsMissed: "Couldn't follow this video's ads, so nothing is filtered in this video",
};

const notifySessionStart = (listing: Listing, segmentCount: number, replaces: string | null) => {
  // What was read: "**Invincible** S4 E1", "**Crazy Rich Asians**".
  const episode = episodeLabel(listing);
  const name = `**${listing.title}**${episode ? ` ${episode}` : ""}`;
  if (segmentCount > 0) return toast.success(`Filtering ${name} · ${plural(segmentCount, "scene")}`, { replaces });
  // Reports below the floor can exist, so this says nothing is filtered rather than nothing reported.
  return toast.warn(
    currentConfig().communityReportsEnabled
      ? `Nothing is filtered for ${name} yet`
      : `Community reports are off and you have no scenes of your own for ${name}, so nothing is filtered`,
    { replaces },
  );
};
