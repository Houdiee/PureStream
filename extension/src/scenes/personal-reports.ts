import { getItem, removeItem, setItem } from "../io";
import { normalizeTitle, type OwnReports, type Range, type Severity, type ViewingContext } from "../model";

// The viewer's "Just me" changes to a title, never sent: upvotes and downvotes, switched-off scenes and severity
// overrides (matched by overlap with the scene as reported).
export type PersonalChanges = OwnReports & { off: Range[]; overrides: { range: Range; as: Severity }[] };

// `link`: the scenes came from a share link, so everyone else's are off for this title; `before` is what the viewer
// had, put back when they remove it.
export type PersonalReports = PersonalChanges & { link: { before: PersonalChanges } | null };

const empty = (): PersonalReports => ({ upvotes: [], downvotes: [], off: [], overrides: [], link: null });

// A show stays on its site (sites number episodes differently); a movie follows its title. Titles as the API
// compares them, so a site writing one differently ("RED NOTICE") still finds the set.
const key = (c: ViewingContext): `local:${string}` =>
  c.kind === "show"
    ? `local:personalReports:show:${c.platform}:${normalizeTitle(c.title)}:${c.season}:${c.episode}`
    : `local:personalReports:movie:${normalizeTitle(c.title)}`;

// Unreadable storage is treated as nothing saved.
export const loadPersonalReports = (context: ViewingContext): Promise<PersonalReports> =>
  getItem<PersonalReports>(key(context))
    .map((stored) => ({ ...empty(), ...stored }))
    .unwrapOr(empty());

// Replaces what's saved for this title; an empty set removes it. A link's set stays even with no scenes left: it
// still turns everyone else's off.
export const savePersonalReports = (context: ViewingContext, reports: PersonalReports) =>
  reports.link || reports.upvotes.length || reports.downvotes.length || reports.off.length || reports.overrides.length
    ? setItem(key(context), reports)
    : removeItem(key(context));
