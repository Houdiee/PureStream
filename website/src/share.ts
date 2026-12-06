import "./main";

// The share page. A link carries one title and its scenes after the `#` (the format is
// extension/src/share/link.ts): shown here to anyone, and added in PureStream's scene manager.

type WireRange = [number, number, number];
type Wire = {
  v: number;
  l: { p: string; k: "show" | "movie"; t: string; s?: number; e?: number; et?: string };
  s: WireRange[];
};

// The sites a link can come from: the extension's PLATFORM_NAMES and the API's validPlatforms list the same.
const SITES = ["netflix", "primevideo", "hbomax", "paramountplus", "disneyplus", "crunchyroll", "appletv"];
const SEVERITIES: [number, string, string][] = [
  [3, "Explicit", "bg-red-500"],
  [2, "Revealing", "bg-orange-500"],
  [1, "Suggestive", "bg-yellow-300"],
];

const byId = (id: string) => document.getElementById(id) as HTMLElement;

// A link's data unpacked a chunk at a time, null past 200,000 bytes as in the extension (link.ts, decompress): a short
// link can unpack to megabytes.
const MAX_UNPACKED = 200_000;
const unpack = async (bytes: Uint8Array): Promise<string | null> => {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.length;
    if (size > MAX_UNPACKED) {
      void reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  return new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
};

// Null for anything that isn't a version 1 share; the extension checks every field again before adding.
const decode = async (hash: string): Promise<Wire | null> => {
  const data = hash.replace(/^#/, "");
  if (!/^[A-Za-z0-9_-]{1,16000}$/.test(data)) return null;
  try {
    const bytes = Uint8Array.from(atob(data.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    const text = await unpack(bytes);
    if (text === null) return null;
    const wire = JSON.parse(text) as Wire;
    // The extension's checks (extension/src/share/link.ts, shareOf), so the page never shows a link it would refuse.
    const count = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10_000;
    const words = (s: unknown) => typeof s === "string" && s.trim() !== "" && s.length <= 200;
    const range = (r: unknown) =>
      Array.isArray(r) &&
      r.length === 3 &&
      typeof r[0] === "number" &&
      typeof r[1] === "number" &&
      r[0] >= 0 &&
      r[1] > r[0] &&
      r[1] <= 24 * 60 * 60 &&
      [1, 2, 3].includes(r[2]);
    const ranges = (list: unknown) => Array.isArray(list) && list.length <= 200 && list.every(range);
    const l = wire.l;
    const valid =
      wire.v === 1 &&
      SITES.includes(l?.p) &&
      words(l.t) &&
      (l.k === "show"
        ? count(l.s) && count(l.e) && (l.et === undefined || words(l.et))
        : l.k === "movie" && l.s === undefined && l.e === undefined && l.et === undefined) &&
      ranges(wire.s);
    return valid ? wire : null;
  } catch {
    return null;
  }
};

const show = (wire: Wire) => {
  const { l } = wire;
  byId("share-title").textContent = l.t;
  document.title = `${l.t} · Shared scenes · PureStream`;
  // No site named: the scenes can be added on any of them.
  if (l.k === "show") byId("share-episode").textContent = `Season ${l.s} · Episode ${l.e}${l.et ? ` · "${l.et}"` : ""}`;
  else byId("share-episode").hidden = true;

  const count = wire.s.length;
  byId("share-count").textContent = count === 0 ? "No scenes to filter" : `${count} ${count === 1 ? "scene" : "scenes"} to filter`;
  for (const [severity, label, dot] of SEVERITIES) {
    const n = wire.s.filter((r) => r[2] === severity).length;
    if (!n) continue;
    const li = document.createElement("li");
    li.className = "flex items-center gap-1.5";
    li.innerHTML = `<span class="size-2 rounded-full ${dot}"></span>`;
    li.append(`${n} ${label.toLowerCase()}`);
    byId("share-severities").append(li);
  }
  byId("share").hidden = false;
};

// How long Copy link shows its tick, as the extension's copy buttons do.
const COPIED_MS = 1500;

// Scenes are added while watching, in the scene manager, which checks the link is for what's playing.
const instructions = (wire: Wire) => {
  const { l } = wire;
  byId("share-play").textContent = l.k === "show" ? `Play ${l.t}, season ${l.s} episode ${l.e}` : `Play ${l.t}`;

  const button = byId("share-copy");
  let reset: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", () =>
    navigator.clipboard.writeText(window.location.href).then(
      () => {
        byId("share-copy-icon").classList.add("hidden");
        byId("share-copied-icon").classList.remove("hidden");
        byId("share-copy-label").textContent = "Copied";
        clearTimeout(reset);
        reset = setTimeout(() => {
          byId("share-copy-icon").classList.remove("hidden");
          byId("share-copied-icon").classList.add("hidden");
          byId("share-copy-label").textContent = "Copy link";
        }, COPIED_MS);
      },
      () => (byId("share-copy-label").textContent = "Copy the address above"),
    ),
  );
};

// Another link pasted over this one changes only the `#` part, which doesn't reload the page.
window.addEventListener("hashchange", () => window.location.reload());

// Nothing after the `#`: not a link at all, so the homepage (and nothing read meanwhile, which would flash
// "damaged").
if (window.location.hash.replace(/^#/, "") === "") window.location.replace("/");
else
  void decode(window.location.hash).then((wire) => {
    if (!wire) {
      byId("share-invalid").hidden = false;
      return;
    }
    if (wire.s.length === 0) {
      byId("share-invalid-title").textContent = "This link has no scenes in it";
      byId("share-invalid").hidden = false;
      return;
    }
    show(wire);
    instructions(wire);
  });
