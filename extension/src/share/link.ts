import { err, errAsync, ok, Result, ResultAsync } from "neverthrow";
import { MAX_REPORT_SECONDS, PLATFORM_NAMES, episodeLabel, normalizeTitle, type Range, type Severity, type ViewingContext } from "../model";
import { hundredths } from "../time";
import { parseJson } from "../io";
import { SITE_URL } from "../url";

// A share link: one title and the scenes filtered there for the sharer, carried in the link's fragment (never sent
// to any server). Whoever adds it gets those scenes as their "Just me" set for that title, in place of everyone's,
// so a set someone checked stays as they left it.

// The website's share page. Its decoding (website/src/share.ts) follows this format.
export const SHARE_URL = `${SITE_URL}share/`;

export type Share = { context: ViewingContext; scenes: Range[] };

export type ShareError =
  { tag: "ShareError::Invalid" } | { tag: "ShareError::Encode"; cause: unknown } | { tag: "ShareError::Copy"; cause: unknown };
export const ShareErr = {
  Invalid: (): ShareError => ({ tag: "ShareError::Invalid" }),
  Encode: (cause: unknown): ShareError => ({ tag: "ShareError::Encode", cause }),
  Copy: (cause: unknown): ShareError => ({ tag: "ShareError::Copy", cause }),
};

// Version 1 on the wire, short keys and ranges as [start, end, severity] to keep links short.
type WireRange = [number, number, number];
type Wire = {
  v: 1;
  l: { p: string; k: "show" | "movie"; t: string; s?: number; e?: number; et?: string };
  s: WireRange[];
};

// Bounds on what a link may hold: it's untrusted input.
const MAX_LINK_CHARS = 16_000;
const MAX_JSON_CHARS = 200_000;
const MAX_RANGES = 200;
const MAX_TITLE_CHARS = 200;
const MAX_SECONDS = 24 * 60 * 60;

const wireRange = (r: Range): WireRange => [r.start, r.end, r.severity];

const toWire = ({ context, scenes }: Share): Wire => ({
  v: 1,
  l: {
    p: context.platform,
    k: context.kind,
    t: context.title,
    ...(context.kind === "show" && { s: context.season, e: context.episode, ...(context.episodeTitle && { et: context.episodeTitle }) }),
  },
  s: scenes.map(wireRange),
});

const isSeverity = (n: unknown): n is Severity => n === 1 || n === 2 || n === 3;
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10_000;
const isText = (s: unknown): s is string => typeof s === "string" && s.trim() !== "" && s.length <= MAX_TITLE_CHARS;

// Cut to the length a report may be, as saving does.
const rangeOf = (raw: unknown): Range | null => {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const [start, end, severity] = raw as unknown[];
  if (typeof start !== "number" || typeof end !== "number" || !isSeverity(severity)) return null;
  if (!(start >= 0 && end > start && end <= MAX_SECONDS)) return null;
  return { start: hundredths(start), end: hundredths(Math.min(end, start + MAX_REPORT_SECONDS)), severity };
};

const rangesOf = (raw: unknown): Range[] | null => {
  if (!Array.isArray(raw) || raw.length > MAX_RANGES) return null;
  const ranges = raw.map(rangeOf);
  return ranges.every((r) => r !== null) ? (ranges as Range[]) : null;
};

const contextOf = (raw: unknown): ViewingContext | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const l = raw as Record<string, unknown>;
  const platform = PLATFORM_NAMES.find((p) => p === l.p);
  if (!platform || !isText(l.t)) return null;
  if (l.k === "movie") return l.s === undefined && l.e === undefined && l.et === undefined ? { platform, kind: "movie", title: l.t } : null;
  if (l.k !== "show" || !isCount(l.s) || !isCount(l.e) || (l.et !== undefined && !isText(l.et))) return null;
  return { platform, kind: "show", title: l.t, season: l.s, episode: l.e, ...(l.et !== undefined && { episodeTitle: l.et as string }) };
};

// Every field checked; anything unexpected makes the whole link invalid.
const shareOf = (raw: unknown): Result<Share, ShareError> => {
  if (typeof raw !== "object" || raw === null || (raw as { v?: unknown }).v !== 1) return err(ShareErr.Invalid());
  const w = raw as Record<string, unknown>;
  const context = contextOf(w.l);
  const scenes = rangesOf(w.s);
  if (!context || !scenes) return err(ShareErr.Invalid());
  return ok({ context, scenes });
};

const toBase64Url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const fromBase64Url = Result.fromThrowable(
  (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0)),
  () => ShareErr.Invalid(),
);

// Bytes through a compression stream: written and read together, so a failure on either side rejects the one promise
// the wrapper turns into an error.
const through = async (stream: CompressionStream, bytes: Uint8Array<ArrayBuffer>) => {
  const writer = stream.writable.getWriter();
  const [out] = await Promise.all([new Response(stream.readable).arrayBuffer(), writer.write(bytes), writer.close()]);
  return new Uint8Array(out);
};

const compress = ResultAsync.fromThrowable(
  (text: string) => through(new CompressionStream("deflate-raw"), new TextEncoder().encode(text)),
  (cause) => ShareErr.Encode(cause),
);

// Null past MAX_JSON_CHARS bytes, read a chunk at a time and stopped there: deflate packs well over 1000 to 1, so a
// link within MAX_LINK_CHARS could still unpack to megabytes.
const decompress = ResultAsync.fromThrowable(
  async (bytes: Uint8Array<ArrayBuffer>): Promise<string | null> => {
    const body = new Response(bytes).body;
    if (!body) return null;
    const reader = body.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.length;
      if (size > MAX_JSON_CHARS) {
        void reader.cancel();
        return null;
      }
      chunks.push(chunk.value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return new TextDecoder().decode(out);
  },
  () => ShareErr.Invalid(),
);

// The link for a share: the share page, the data after its `#`.
// Checked as the recipient's PureStream will check it, so a link that would read as damaged (a title past the
// limits, too many scenes) is never made.
export const encodeShare = (share: Share): ResultAsync<string, ShareError> => {
  const wire = toWire(share);
  return shareOf(wire)
    .mapErr((invalid) => ShareErr.Encode(invalid))
    .asyncAndThen(() => compress(JSON.stringify(wire)))
    .andThen((bytes) => {
      const data = toBase64Url(bytes);
      return data.length > MAX_LINK_CHARS ? err(ShareErr.Encode("too long")) : ok(`${SHARE_URL}#${data}`);
    });
};

// A link's fragment (with or without its `#`) back to a share, or why it isn't one.
export const decodeShare = (hash: string): ResultAsync<Share, ShareError> => {
  const data = hash.replace(/^#/, "");
  if (!data || data.length > MAX_LINK_CHARS || !/^[A-Za-z0-9_-]+$/.test(data)) return errAsync(ShareErr.Invalid());
  return fromBase64Url(data)
    .asyncAndThen(decompress)
    .andThen((text) => (text === null ? err(ShareErr.Invalid()) : parseJson(text).mapErr(() => ShareErr.Invalid())))
    .andThen(shareOf);
};

// The site names as viewers know them.
const SITE_NAMES: Record<ViewingContext["platform"], string> = {
  netflix: "Netflix",
  primevideo: "Prime Video",
  hbomax: "HBO Max",
  paramountplus: "Paramount+",
  disneyplus: "Disney+",
  crunchyroll: "Crunchyroll",
  appletv: "Apple TV",
};

// What a link is for, as the viewer reads it: "Night Harbor S2 E5 on Netflix".
export const describeContext = (context: ViewingContext) => {
  const episode = episodeLabel(context);
  return `${context.title}${episode ? ` ${episode}` : ""} on ${SITE_NAMES[context.platform]}`;
};

// Only the episode's number, in any language ("Episode 3", "3. rész", "S1E3", "第3話"), so no help across sites: the
// API's genericEpisodeTitle (api/internal/listing/listing.go), kept the same; both are tested on
// api/cmd/api/testdata/episode-titles.json.
// prettier-ignore
const EPISODE_WORDS = [
  "episode", "ep", "e", "chapter", "ch", "part", "pt", // English
  "épisode", "chapitre", "partie", // French
  "episodio", "episódio", "capítulo", "cap", "parte", "puntata", "capitolo", // Spanish, Portuguese, Italian
  "folge", "teil", "kapitel", "aflevering", "deel", "hoofdstuk", // German, Dutch
  "avsnitt", "afsnit", "del", "kapittel", "jakso", "osa", "luku", // Swedish, Danish, Norwegian, Finnish
  "odcinek", "część", "rozdział", "díl", "epizoda", "část", "kapitola", "diel", "epizóda", "časť", // Polish, Czech, Slovak
  "rész", "epizód", "fejezet", "episodul", "episod", "partea", "capitolul", "dio", "deo", // Hungarian, Romanian, Croatian, Serbian
  "bölüm", "kısım", // Turkish
  "серия", "серія", "эпизод", "епізод", "епизод", "часть", "частина", "част", "глава", // Russian, Ukrainian, Bulgarian
  "επεισόδιο", "επεισοδιο", "μέρος", "κεφάλαιο", // Greek
  "פרק", "الحلقة", "حلقة", "الجزء", "قسمت", // Hebrew, Arabic, Persian
  "एपिसोड", "भाग", "कड़ी", "ตอนที่", "ตอน", "tập", // Hindi, Thai, Vietnamese
  "bagian", "bahagian", "kabanata", "エピソード", "에피소드" // Indonesian, Malay, Tagalog, Japanese, Korean
].join("|");
// prettier-ignore
const SEASON_WORDS = [
  "season", "s", "t", "saison", "staffel", "temporada", "stagione", "seizoen", "sezon", "säsong", "sesong", "sæson",
  "kausi", "sezóna", "évad", "sezonul", "сезон", "σεζόν", "עונה", "الموسم", "mùa", "ซีซั่น", "시즌", "シーズン"
].join("|");
const GENERIC_EPISODE_TITLE = new RegExp(
  [
    `^(?:(?:${EPISODE_WORDS}) ?)?\\p{Nd}+$`,
    `^\\p{Nd}+ ?(?:${EPISODE_WORDS})$`,
    `^(?:${SEASON_WORDS}) ?\\p{Nd}+ ?(?:${EPISODE_WORDS}) ?\\p{Nd}+$`,
    "^\\p{Nd}+x\\p{Nd}+$",
    "^(?:第\\p{Nd}+季 ?)?第?\\p{Nd}+[話话回集]$",
    "^제?\\p{Nd}+ ?[화회]$",
  ].join("|"),
  "u",
);
const realEpisodeTitle = (title?: string) => {
  const t = normalizeTitle(title ?? "");
  return GENERIC_EPISODE_TITLE.test(t) ? "" : t;
};

// Whether a link is for what's playing, by the API's rules for which reports apply (listing.Applies): on
// another site a show needs a real episode title on both sides that agrees, since sites number episodes
// differently. Anything else is for the viewer to decide ("Use anyway").
export const appliesTo = (link: ViewingContext, watching: ViewingContext): boolean => {
  if (link.kind !== watching.kind || normalizeTitle(link.title) !== normalizeTitle(watching.title)) return false;
  if (link.kind === "movie" || watching.kind === "movie") return true;
  if (link.season !== watching.season || link.episode !== watching.episode) return false;
  const [a, b] = [realEpisodeTitle(link.episodeTitle), realEpisodeTitle(watching.episodeTitle)];
  return link.platform === watching.platform ? !a || !b || a === b : a !== "" && a === b;
};
