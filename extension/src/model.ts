import { hundredths } from "./time";

export type Severity = 1 | 2 | 3;

// What's playing, as the site shows it (read by each adapter's getListing).
export type Listing =
  { kind: "show"; title: string; season: number; episode: number; episodeTitle?: string } | { kind: "movie"; title: string };

// Each site's key, stored on reports. The API's validPlatforms and the website's share page (website/src/share.ts) list
// the same: add a site to all three.
export const PLATFORM_NAMES = ["primevideo", "netflix", "hbomax", "paramountplus", "disneyplus", "crunchyroll", "appletv"] as const;
export type PlatformName = (typeof PLATFORM_NAMES)[number];

// What's being watched, and where.
export type ViewingContext = Listing & { platform: PlatformName };

// A show's episode as the viewer reads it, "S4 E1"; a movie has none.
export const episodeLabel = (listing: Listing) => (listing.kind === "show" ? `S${listing.season} E${listing.episode}` : null);

// Titles compared as the API compares them (NormalizeTitle): letters (with their marks) and numbers of any script, one
// space between words, each letter lowercased on its own as Go does (no final sigma; "İ" is "i"), composed first (NFC).
export const normalizeTitle = (title: string) =>
  Array.from(title.normalize("NFC"), (c) => Array.from(c.toLowerCase())[0])
    .join("")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .join(" ");

// "1 scene", "2 scenes".
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type Range = { start: number; end: number; severity: Severity };

export const SEVERITIES: Severity[] = [1, 2, 3];

// A bare range, without a segment's extra fields.
export const toRange = ({ start, end, severity }: Range): Range => ({ start, end, severity });

// Touching ranges (one ends where the next starts) don't overlap, as on the API.
export const overlapsInTime = (a: Range, b: Range) => a.start < b.end && a.end > b.start;

export const overlapsSameSeverity = (a: Range, b: Range) => a.severity === b.severity && overlapsInTime(a, b);

export const sameRange = (a: Range, b: Range) => a.start === b.start && a.end === b.end && a.severity === b.severity;

// To the hundredth, as the API keeps times.
export const roundRange = <T extends { start: number; end: number }>(r: T): T => ({
  ...r,
  start: hundredths(r.start),
  end: hundredths(r.end),
});

// The API cuts every saved range to this (segments.MaxReportSeconds); the scene store does too, so the
// viewer sees what's saved.
export const MAX_REPORT_SECONDS = 600;

// The most shared reports one viewer can have for a title: the API's MaxOwnReports.
export const MAX_OWN_REPORTS = 50;

// The viewer's shared reports for a listing: upvotes (reported or confirmed) and downvotes (flagged as
// not there). Both count for everyone.
export type OwnReports = { upvotes: Range[]; downvotes: Range[] };

// Sexual content only: one flat 1-3 scale.
export const SEVERITY_LABELS: Record<Severity, { label: string; description: string }> = {
  1: { label: "Suggestive", description: "Kissing or innuendo" },
  2: { label: "Revealing", description: "Underwear or implied sex" },
  3: { label: "Explicit", description: "Nudity or sex shown" },
};
