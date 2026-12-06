import { MAX_REPORT_SECONDS, type OwnReports, type Range, type Severity, overlapsSameSeverity, overlapsInTime, toRange } from "../model";
import { isOwn, isPersonal, type Segment } from "./segment";
import type { PersonalReports } from "./personal-reports";

// The scene store's rules, pure: what applies to the viewer, the scene manager's rows, and every edit as
// (state, …) → { state, changed }, never changing the state it's given. The store (scene-store.ts) holds the state.

// What one of the viewer's scenes is: "reported" (nobody else has it), "confirmed" ("Yes"), or
// "fixed" (over another, at another severity or timing), with the scene it corrects as reported, so
// its timing and severity can be restored.
type OwnChange = { change: "reported" | "confirmed" } | { change: "fixed"; original: Range };

// One scene in the scene manager: someone else's, or one of the viewer's (shared, a report, or just
// for them). `off`: "switched" off for the viewer, or "flagged" (they downvoted someone else's: "No",
// then "Nothing sexual", or Flag as wrong). `overriddenFrom`: under a severity override, the severity it was reported as.
export type SceneRow = Range & { key: string; overriddenFrom: Severity | null } & (
    | { origin: "community"; change: null; off: "switched" | "flagged" | null }
    | ({ origin: OwnSegment["origin"]; off: "switched" | null } & OwnChange)
  );

type OwnSegment = Segment & { origin: "shared" | "personal" };
// The viewer's votes: shared ones are saved to the API, personal ones stay in the browser.
type Votes = { upvotes: OwnSegment[]; downvotes: Range[] };

// Everything the scenes are computed from. Every edit returns a new one; none is changed in place.
export type SceneState = {
  community: Segment[];
  shared: Votes;
  personal: Votes;
  // Switched off for the viewer, and severities changed just for them.
  off: Range[];
  overrides: { range: Range; as: Severity }[];
  // The "Just me" set came from a share link: community segments are kept but don't count.
  link: PersonalReports["link"];
  // Deleted this session, so Undo can bring them back.
  removed: OwnSegment[];
  nextKey: number;
};

// An edit's result, and what it changed: shared changes are saved to the API, personal ones in the browser.
export type Edit = { state: SceneState; changed: { shared?: boolean; personal?: boolean } };
const unchanged = (state: SceneState): Edit => ({ state, changed: {} });

// An own report, cut to the length the API keeps.
const capped = (r: Range): Range => ({ ...toRange(r), end: Math.min(r.end, r.start + MAX_REPORT_SECONDS) });

const mint = (state: SceneState, r: Range, origin: OwnSegment["origin"]): [OwnSegment, number] => [
  { ...capped(r), key: `${origin === "personal" ? "p" : "s"}${state.nextKey}`, origin },
  state.nextKey + 1,
];

export const initialState = (community: Range[], own: OwnReports, personalReports: PersonalReports): SceneState => {
  let nextKey = 0;
  const key = (prefix: string) => `${prefix}${nextKey++}`;
  return {
    community: community.map((s) => ({ ...toRange(s), key: key("c"), origin: "community" })),
    shared: { upvotes: own.upvotes.map((r) => ({ ...capped(r), key: key("s"), origin: "shared" })), downvotes: own.downvotes.map(toRange) },
    personal: {
      upvotes: personalReports.upvotes.map((r) => ({ ...capped(r), key: key("p"), origin: "personal" })),
      downvotes: personalReports.downvotes.map(toRange),
    },
    off: personalReports.off.map(toRange),
    overrides: personalReports.overrides.map((p) => ({ range: toRange(p.range), as: p.as })),
    link: personalReports.link,
    removed: [],
    nextKey,
  };
};

const withVotes = (state: SceneState, which: "shared" | "personal", votes: Partial<Votes>): SceneState => ({
  ...state,
  [which]: { ...state[which], ...votes },
});

// The community segments that count: none while a share link's set is in use.
const communityOf = (state: SceneState): Segment[] => (state.link ? [] : state.community);
const ownUpvotes = (state: SceneState): OwnSegment[] => [...state.shared.upvotes, ...state.personal.upvotes];
const find = (state: SceneState, key: string): Segment | undefined =>
  [...ownUpvotes(state), ...communityOf(state)].find((s) => s.key === key);
const findOwn = (state: SceneState, key: string) => ownUpvotes(state).find((u) => u.key === key);
const downvotedIn = (votes: Votes, s: Range) => votes.downvotes.some((d) => overlapsSameSeverity(d, s));
const isOff = (state: SceneState, s: Range) => state.off.some((o) => overlapsSameSeverity(o, s));
const severityFor = (state: SceneState, s: Range) => state.overrides.find((p) => overlapsSameSeverity(p.range, s))?.as ?? s.severity;
// A scene as it applies to this viewer, at their severity (same key: playback tracks scenes by key).
const applied = (state: SceneState, s: Segment): Segment => {
  const severity = severityFor(state, s);
  return severity === s.severity ? s : { ...s, severity, overriddenFrom: s.severity };
};
// A community segment gives way to an own segment of the same severity overlapping it.
const replacedBy = (state: SceneState, s: Range) => ownUpvotes(state).find((u) => overlapsSameSeverity(u, s));
// Any downvote hides a community segment; a personal one also hides the viewer's shared reports.
const isDownvoted = (state: SceneState, s: Segment) =>
  (!isPersonal(s) && downvotedIn(state.personal, s)) || (!isOwn(s) && downvotedIn(state.shared, s));
// What an own scene corrects (overlapping in time, at any severity): community segments, and for
// a personal one also the viewer's shared reports.
const originalsOf = (state: SceneState, u: Segment) =>
  [...communityOf(state), ...(isPersonal(u) ? state.shared.upvotes : [])].filter((c) => overlapsInTime(c, u));
// A corrected scene is shown through its correction, so a scene is one row.
const superseded = (state: SceneState, s: Segment) =>
  isDownvoted(state, s) && ownUpvotes(state).some((u) => u.key !== s.key && overlapsInTime(u, s) && (!isOwn(s) || isPersonal(u)));

// What applies during playback (community ones still subject to the Community reports toggle).
export const segmentsOf = (state: SceneState): Segment[] => [
  ...communityOf(state)
    .filter((s) => !replacedBy(state, s) && !isDownvoted(state, s) && !isOff(state, s))
    .map((s) => applied(state, s)),
  ...ownUpvotes(state)
    .filter((u) => !isDownvoted(state, u) && !isOff(state, u))
    .map((s) => applied(state, s)),
];

// A "Yes" copies the scene's bounds; anything else over a scene (another severity, other timing) is a
// fix. A second of slack absorbs rounding.
const sameBounds = (a: Range, b: Range) => Math.abs(a.start - b.start) <= 1 && Math.abs(a.end - b.end) <= 1;
// A fix corrects the scene it downvoted at another severity, else the one it re-timed.
const ownChangeOf = (state: SceneState, s: OwnSegment): OwnChange => {
  const originals = originalsOf(state, s);
  const otherSeverity = originals.find((o) => o.severity !== s.severity && isDownvoted(state, o));
  if (otherSeverity) return { change: "fixed", original: toRange(otherSeverity) };
  const same = originals.filter((o) => o.severity === s.severity);
  const [first] = same;
  if (!first) return { change: "reported" };
  return same.some((o) => sameBounds(o, s)) ? { change: "confirmed" } : { change: "fixed", original: toRange(first) };
};

const rowBase = (state: SceneState, s: Segment) => ({
  ...toRange(s),
  severity: severityFor(state, s),
  overriddenFrom: severityFor(state, s) === s.severity ? null : s.severity,
  key: s.key,
});

const communityRow = (state: SceneState, s: Segment): SceneRow => ({
  ...rowBase(state, s),
  origin: "community",
  change: null,
  off: isOff(state, s) || downvotedIn(state.personal, s) ? "switched" : downvotedIn(state.shared, s) ? "flagged" : null,
});

const ownRow = (state: SceneState, s: OwnSegment): SceneRow => ({
  ...rowBase(state, s),
  origin: s.origin,
  off: isOff(state, s) ? "switched" : null,
  ...ownChangeOf(state, s),
});

export const rowsOf = (state: SceneState): SceneRow[] =>
  [
    ...ownUpvotes(state)
      .filter((s) => !superseded(state, s))
      .map((s) => ownRow(state, s)),
    ...communityOf(state)
      .filter((s) => !replacedBy(state, s) && !superseded(state, s))
      .map((s) => communityRow(state, s)),
  ].sort((a, b) => a.start - b.start || a.severity - b.severity);

// Withdraws a personal correction: the scenes it corrected apply again.
const revertPersonal = (state: SceneState, u: Segment): SceneState => {
  const originals = originalsOf(state, u);
  return withVotes(state, "personal", {
    upvotes: state.personal.upvotes.filter((p) => p.key !== u.key),
    downvotes: state.personal.downvotes.filter((d) => !originals.some((o) => overlapsSameSeverity(d, o))),
  });
};

// A severity override: the same scene at another severity for this viewer, no report. Null clears it.
export const overrideSeverity = (state: SceneState, key: string, severity: Severity | null): Edit => {
  const scene = find(state, key);
  if (!scene) return unchanged(state);
  const others = state.overrides.filter((p) => !overlapsSameSeverity(p.range, scene));
  const overrides = severity === null || severity === scene.severity ? others : [...others, { range: toRange(scene), as: severity }];
  return { state: { ...state, overrides }, changed: { personal: true } };
};

// The manager's switch, just for this viewer. Switching a flagged scene back on withdraws the
// downvote (a downvote that also covered another scene keeps that one down).
export const setFiltered = (state: SceneState, key: string, filtered: boolean): Edit => {
  const scene = find(state, key);
  if (!scene) return unchanged(state);
  if (!filtered) return { state: { ...state, off: [...state.off, toRange(scene)] }, changed: { personal: true } };

  const off = state.off.filter((o) => !overlapsSameSeverity(o, scene));
  const personalDownvotes = isPersonal(scene)
    ? state.personal.downvotes
    : state.personal.downvotes.filter((d) => !overlapsSameSeverity(d, scene));
  const withdraw = !isOwn(scene) && downvotedIn(state.shared, scene);
  const withdrawn = state.shared.downvotes.filter((d) => overlapsSameSeverity(d, scene));
  const sharedDownvotes = withdraw
    ? communityOf(state).reduce(
        (downs, other) =>
          other.key !== scene.key &&
          withdrawn.some((d) => overlapsSameSeverity(d, other)) &&
          !downs.some((d) => overlapsSameSeverity(d, other))
            ? [...downs, toRange(other)]
            : downs,
        state.shared.downvotes.filter((d) => !overlapsSameSeverity(d, scene)),
      )
    : state.shared.downvotes;
  const next = withVotes(withVotes({ ...state, off }, "personal", { downvotes: personalDownvotes }), "shared", {
    downvotes: sharedDownvotes,
  });
  return { state: next, changed: { personal: true, shared: withdraw } };
};

// Deletes a scene of the viewer's; undoRemove brings it back while the session lasts.
export const remove = (state: SceneState, key: string): Edit => {
  const scene = findOwn(state, key);
  if (!scene) return unchanged(state);
  const which = scene.origin;
  const next = withVotes({ ...state, removed: [...state.removed, scene] }, which, {
    upvotes: state[which].upvotes.filter((u) => u.key !== key),
  });
  return { state: next, changed: { [which]: true } };
};

export const undoRemove = (state: SceneState, key: string): Edit => {
  const scene = state.removed.find((u) => u.key === key);
  if (!scene) return unchanged(state);
  const which = scene.origin;
  const next = withVotes({ ...state, removed: state.removed.filter((u) => u.key !== key) }, which, {
    upvotes: [...state[which].upvotes, scene],
  });
  return { state: next, changed: { [which]: true } };
};

// Turns one of the viewer's shared reports into a personal one: withdrawn for everyone, kept for
// them, along with its downvotes of the scenes it corrected. Also returns its new key.
export const makePersonal = (state: SceneState, key: string): Edit & { key: string | null } => {
  const scene = state.shared.upvotes.find((u) => u.key === key);
  if (!scene) return { ...unchanged(state), key: null };
  const originals = originalsOf(state, scene);
  const moved = state.shared.downvotes.filter((d) => originals.some((o) => overlapsSameSeverity(d, o)));
  const [mine, nextKey] = mint(state, scene, "personal");
  const next: SceneState = {
    ...state,
    nextKey,
    shared: {
      upvotes: state.shared.upvotes.filter((u) => u.key !== key),
      downvotes: state.shared.downvotes.filter((d) => !moved.includes(d)),
    },
    personal: { upvotes: [...state.personal.upvotes, mine], downvotes: [...state.personal.downvotes, ...moved] },
  };
  return { state: next, changed: { shared: true, personal: true }, key: mine.key };
};

// Withdraws a correction: deletes it and its downvotes of the scenes it corrected, so those apply again.
export const revert = (state: SceneState, key: string): Edit => {
  const scene = findOwn(state, key);
  if (!scene) return unchanged(state);
  if (isPersonal(scene)) return { state: revertPersonal(state, scene), changed: { personal: true } };
  const originals = originalsOf(state, scene);
  const next = withVotes(state, "shared", {
    upvotes: state.shared.upvotes.filter((u) => u.key !== key),
    downvotes: state.shared.downvotes.filter((d) => !originals.some((c) => overlapsSameSeverity(d, c))),
  });
  return { state: next, changed: { shared: true } };
};

// A scene the viewer reported, edited or confirmed ("Yes"), shared or just for them. `replaces` is
// the scene it corrects, by key: an own scene of the same kind is replaced; a community segment it
// no longer covers (another severity, or moved away) is downvoted; sharing a personal correction
// shares what it corrected.
export const upvote = (
  state: SceneState,
  segment: Range,
  { replaces, personal: justForViewer = false }: { replaces?: { key: string }; personal?: boolean } = {},
): Edit => {
  const which = justForViewer ? "personal" : "shared";
  const original = replaces ? find(state, replaces.key) : undefined;
  // A report of the scene supersedes a severity the viewer only set for themselves.
  const overrides = original ? state.overrides.filter((p) => !overlapsSameSeverity(p.range, original)) : state.overrides;
  let personalChanged = justForViewer || overrides.length !== state.overrides.length;
  let next: SceneState = { ...state, overrides };

  if (original && isOwn(original) && isPersonal(original) === justForViewer) {
    next = withVotes(next, which, { upvotes: next[which].upvotes.filter((u) => u.key !== original.key) });
  } else if (original && isPersonal(original)) {
    const corrected = originalsOf(next, original).filter((o) => !isOwn(o) && downvotedIn(next.personal, o));
    next = revertPersonal(next, original);
    next = withVotes(next, "shared", {
      downvotes: [...next.shared.downvotes, ...corrected.filter((o) => !overlapsSameSeverity(segment, o)).map(toRange)],
    });
    personalChanged = true;
  } else if (original && isOwn(original)) {
    next = withVotes(next, "personal", { downvotes: [...next.personal.downvotes, toRange(original)] });
  } else if (original && !overlapsSameSeverity(segment, original)) {
    next = withVotes(next, which, { downvotes: [...next[which].downvotes, toRange(original)] });
  }

  const [mine, nextKey] = mint(next, segment, which);
  next = withVotes({ ...next, nextKey }, which, {
    upvotes: [...next[which].upvotes.filter((u) => !overlapsSameSeverity(u, segment)), mine],
  });
  // As the API does on save: your upvote outweighs your own downvote of the same scene.
  if (!justForViewer)
    next = withVotes(next, "shared", { downvotes: next.shared.downvotes.filter((d) => !overlapsSameSeverity(d, segment)) });
  return { state: next, changed: { shared: !justForViewer, personal: personalChanged } };
};

// The "Just me" set as it's stored.
export const personalOf = (state: SceneState): PersonalReports => ({
  upvotes: state.personal.upvotes.map(toRange),
  downvotes: state.personal.downvotes,
  off: state.off,
  overrides: state.overrides,
  link: state.link,
});

// Replaces the whole "Just me" set (a share link added or removed, or Undo). Shared reports stay as they are.
export const withPersonal = (state: SceneState, reports: PersonalReports): Edit => {
  let next: SceneState = {
    ...state,
    personal: { upvotes: [], downvotes: reports.downvotes.map(toRange) },
    off: reports.off.map(toRange),
    overrides: reports.overrides.map((p) => ({ range: toRange(p.range), as: p.as })),
    link: reports.link,
    removed: state.removed.filter((u) => !isPersonal(u)),
  };
  for (const r of reports.upvotes) {
    const [mine, nextKey] = mint(next, r, "personal");
    next = { ...next, nextKey, personal: { ...next.personal, upvotes: [...next.personal.upvotes, mine] } };
  }
  return { state: next, changed: { personal: true } };
};

// A share link added: its scenes become the "Just me" set, in place of everyone's. What the viewer had before
// the first link is kept to put back.
export const addLink = (state: SceneState, scenes: Range[]): Edit => {
  const { link, ...changes } = personalOf(state);
  return withPersonal(state, { upvotes: scenes, downvotes: [], off: [], overrides: [], link: { before: link?.before ?? changes } });
};

// The link's scenes, and every change made to them, go; everyone's scenes and the viewer's own set come back.
export const removeLink = (state: SceneState): Edit =>
  state.link ? withPersonal(state, { ...state.link.before, link: null }) : unchanged(state);

// "No", then "Nothing sexual", or Flag as wrong.
export const downvote = (state: SceneState, segment: Range): Edit => ({
  state: withVotes(state, "shared", { downvotes: [...state.shared.downvotes, toRange(segment)] }),
  changed: { shared: true },
});
