# PureStream

Context and instructions for anyone changing this project, people and coding agents alike. Read this file first, then
the doc the work needs. The docs describe the project **as it is now**: when code and a doc disagree, trust the code and
fix the doc in the same change.

## What PureStream is

A browser extension (Chrome and Firefox) plus a small Go API that filters **sexual content** out of shows and movies on
DRM-protected streaming sites: Prime Video, Netflix, HBO Max, Paramount+, Disney+, Crunchyroll and Apple TV. Its purpose
is mass censorship of sexual content across every movie and TV show.

DRM (Widevine, FairPlay) means a script can never read the decrypted frames, so filtering is **purely timestamp-based,
from crowdsourced reports**: the audience does the "a human actually saw it" work that VidAngel and ClearPlay pay staff
for.

- **Sexual content only,** on a flat 1–3 scale: 1 Suggestive ("Kissing or innuendo"), 2 Revealing ("Underwear or
  implied sex"), 3 Explicit ("Nudity or sex shown", partial nudity included). No gore category: interrupting fight
  scenes is usually the wrong call.
- **Per severity, the viewer picks an action:** Skip, Blur, Blackout or Nothing, each optionally muted.
- **Cross-browser:** a Chromium build (MV3) on the Chrome Web Store, which Edge, Brave, Opera, Vivaldi and Arc
  install from too, and a Firefox build (MV2). Every feature works in both.
- **Released** on the Chrome Web Store and addons.mozilla.org; the website's store buttons link to both.

## The docs

This is the only `AGENTS.md`; every other doc is in `docs/`.

| Doc                                                    | Covers                                                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| This file                                              | the rules, what PureStream is, how it works end to end, vocabulary, the repo, setup and the checks |
| [`docs/extension.md`](docs/extension.md)               | the extension's code: where it runs, the pipeline, the scene store, messaging, storage             |
| [`docs/sites.md`](docs/sites.md)                       | each streaming site: reading what's playing, its time and ads, and driving it in tests             |
| [`docs/ui.md`](docs/ui.md)                             | everything the viewer sees: the overlay, panels, toasts, the popup, share links, the theme         |
| [`docs/api.md`](docs/api.md)                           | the Go API, and the contract between it and the extension                                          |
| [`docs/report-algorithm.md`](docs/report-algorithm.md) | how reports become filtered scenes, every constant and how it was measured                         |
| [`docs/testing.md`](docs/testing.md)                   | every test and test command, the live tests, driving the dev Chrome                                |
| [`docs/website.md`](docs/website.md)                   | the website: landing, share and donate pages, the store images, the logo                           |

## Rules

The project's standing rules, for anyone changing it, coding agents included. They override defaults.

**Process**

- **Discuss before deciding.** Propose a change first (in an issue, or to the maintainer; for UI with a mockup and a
  recommendation) and wait for approval. Build only what was asked for.
- **Say what was checked:** which checks ran and which couldn't. Most behaviour (players, seeking, ads) can only be
  verified on a live site.
- **The docs are the handover.** A lasting rule goes into this file or the right doc in `docs/` in the same change, so
  anyone reading them is current.

**Product**

- **Design from what the viewer wants,** not from the code or the data model. No system words in the UI ("segment",
  "upvote", "listing").
- **Never risk a wrong-episode filter:** identity fails closed (`docs/report-algorithm.md`, _Which reports apply_).
- **Never filter on a clock that hasn't been read:** ads are stitched into the stream and shift every later time
  (`docs/sites.md`, _Content time_).
- **The server stores only hashed reporter IDs and their shared reports,** plus, for the current day only, how many new
  IDs each network brought in (a keyed hash of the network, never an address). Config, logs and personal reports stay
  in the browser. Ask the maintainer before adding any other server-side user data. [`PRIVACY.md`](PRIVACY.md) (the
  store listings' privacy policy) says exactly what's stored, received and kept in the browser: change it with any
  change to that, and to Firefox's `data_collection_permissions` (`extension/wxt.config.ts`).
- **Publishing needs no consent screen in the extension:** sharing reports is its stated purpose (Chrome), and Firefox's
  install prompt asks from the manifest (Firefox 140 or later). Deleting is per episode in the scene manager.
- **Don't over-weight abuse.** Reporters are anonymous and every ID is one vote; don't gate features on accounts. Don't
  assume trolls work on most episodes all the time: a constant that wins only because the harness's troll worlds
  outnumber its clean ones isn't a win.
- **Endpoints are scoped to a listing:** `/listings/{kind}/…`, the rest of the listing in the query.

**Code**

- **Change both halves together.** The extension and the API share no code; their contract is checked on both sides
  (`docs/api.md`, _The contract with the extension_).
- **Settings by environment, secrets out of the code.** The extension holds nothing secret (it ships to every browser),
  so its settings are constants switched by dev or release build (`API_URL`, `SITE_URL`). The API reads
  `DATABASE_URL`, `PORT` and, in production, `ORIGIN_SECRET` (locally `PURESTREAM_DEV=1` in its place) from its
  environment (`api/.env.local` locally, the host's variables in production). The website's one secret is the donate
  checkout's Stripe restricted key: in Cloudflare's settings, or the gitignored `website/.env.local` locally, with one
  set of Stripe settings per environment and the key deciding test or live (`docs/website.md`).
- **Data must survive updates once released.** Until the first release nothing is deployed, so a change to the schema,
  the API's shapes or what the extension stores may reset local state. After it, the database changes only through
  migrations (`docs/api.md`, _Migrations_), the extension still reads what older versions stored (`docs/extension.md`,
  _Storage and updates_), and the API keeps answering the extension versions still installed (`docs/api.md`, _The
  contract with the extension_).
- **Failures are values:** neverthrow in the extension, Go `error`s in the API (each doc's _Conventions_).
- **Tests guard what can't be seen going wrong,** not every part; a bug fix in that logic comes with its test
  (`docs/testing.md`).
- **Comments:** concise but helpful: say why, or a fact confirmed live; cut anything that only repeats the name or the
  code. No section numbers (§) anywhere; name the section.

**Docs**

- **Describe the project as it is now:** what it does and why. Never what was rejected, removed or might have been (git
  has the history).
- **State each fact once,** in the doc that owns it, and point to it from elsewhere. Update the affected doc in the same
  change.
- **One shape for every doc:** a title and what it covers, then overview, layout, how it works, reference, conventions
  and known issues, in that order, leaving out what a doc doesn't need.
- **Readable:** short bullets led by their point in bold, tables for what's looked up, paths in backticks. "Live" marks
  a fact confirmed on a real site. Prettier formats every doc (`cd extension && pnpm run format`).

## How it works

1. **The content script** (one per tab on a supported site) polls for the player's `<video>` and reads **what's playing
   as the site shows it**: movie or show, title, season, episode, episode title.
2. **It asks the API for that listing's scenes,** through the background (content scripts never call the API):
   `GET /listings/{kind}/segments`.
3. **The API** loads the reports that apply to the listing, groups everyone else's into scenes, keeps those enough
   different people support, and returns them as **segments**, plus the requester's own reports.
4. **The extension's scene store** puts the viewer's own reports and personal changes on top.
5. **Playback** checks the time every frame and Skips, Blurs, Blacks out or mutes the segment playing, by its severity
   and the viewer's settings.
6. **The viewer reports and corrects:** a toast asks "Was that scene …?" after one they saw, and "Did you skip a sexual
   scene? 10 s" as they jump past something themselves; the scene manager and the report panel edit scenes.
7. **Shared changes are saved** with `PUT /listings/{kind}/reports` (one second after the last change); personal ones
   go to browser storage.

**Shared or personal:** a change reaches everyone only when the viewer chooses, and only from watching.

- **Shared** (reports on the API): the editor and the report panel set to "For Everyone" (the default every time), the
  question and the skip question. Each viewer's own reports apply to them at once; for everyone else a report is one
  vote among many.
- **Personal** (browser only): the editor set to "Just me", and the scene manager's on/off switch, so taste stricter
  than the scale (filtering a romantic hug) isn't a false claim to everyone. A share link's scenes become "Just me"
  scenes for whoever adds it, in place of everyone's for that title.

Details: the extension in `docs/extension.md`, the algorithm and which reports apply in `docs/report-algorithm.md`.

## Vocabulary

Use these words in code, docs and UI text (the system words never in the UI).

| Term                  | Meaning                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Report**            | One stored row: a `Range` (`{ start, end, severity }`) from one reporter, an **upvote** ("this happens here") or a **downvote** ("it doesn't").                                                                                                                                                                                |
| **Own reports**       | The viewer's reports for a listing (`OwnReports` = `{ upvotes, downvotes }`), stored on the API. **Shared**: they count for everyone.                                                                                                                                                                                          |
| **Personal reports**  | The viewer's changes kept in the browser, never sent (`PersonalReports`: upvotes, downvotes, switched-off scenes, severity overrides, the share link they came from).                                                                                                                                                          |
| **Scene**             | Reports grouped on the API; in the UI, one row of the scene manager (`SceneRow`).                                                                                                                                                                                                                                              |
| **Segment**           | A finished range that playback filters: a community one from the API, or the viewer's own.                                                                                                                                                                                                                                     |
| **Scene store**       | The extension's holder of one episode's scenes (`SceneStore`); everything calls it `scenes`.                                                                                                                                                                                                                                   |
| **Listing**           | What's playing as the site shows it (`Listing`): kind, title, season, episode, episode title as a cross-check. The only identity.                                                                                                                                                                                              |
| **Viewing context**   | A listing plus the platform it's watched on (`ViewingContext`).                                                                                                                                                                                                                                                                |
| **Action**            | What a severity does: Skip, Blur, Blackout or Nothing, optionally muted (`config.severities`).                                                                                                                                                                                                                                 |
| **Fix**               | An own scene over someone else's at another severity or timing. Revert puts the original back.                                                                                                                                                                                                                                 |
| **Confirm**           | "Yes" after a scene: an upvote with the scene's own bounds.                                                                                                                                                                                                                                                                    |
| **Flag as wrong**     | A downvote of a scene that isn't there at all ("No", then "Nothing sexual", on the question, or the flag in the editor).                                                                                                                                                                                                       |
| **Severity override** | A severity changed "Just me": the same scene treated as another severity, no report.                                                                                                                                                                                                                                           |
| **Floor**             | Upvoters a scene needs to be filtered: `ceil(√people / 4)`, people = everyone voting in the episode.                                                                                                                                                                                                                           |
| **The question**      | The after-scene toast "Was that scene …?" [No] [Not sure] [Yes]; "No" asks "What was it?" [Nothing sexual] or another severity. "Timing off? Adjust" under the message. Turned off by "Check scenes for everyone" in the popup's Settings.                                                                                     |
| **The skip question** | At the viewer's own short jump forward (5–30 s): "Did you skip a sexual scene?" with the seconds skipped beside it, counting up in the same toast as they keep jumping, and down if they jump back into it while it's asked; [No] [Suggestive] [Revealing] [Explicit] (or 1, 2, 3). Turned off by "Report skips for everyone". |
| **Share link**        | A link (scene manager, "Copy share link") holding one title and the scenes filtered there for the sharer; pasted into the recipient's scene manager while the title plays, they become the recipient's "Just me" scenes for it, in place of everyone's, until they remove it.                                                  |

UI surfaces: the **popup**, the **overlay** (everything drawn over the player) with its **toasts** and one open
**panel**: the **scene manager** (with the **scene editor** in place in a row) or the **report panel** ("Report a
scene").

## Repo map

```
AGENTS.md            this file
README.md            for people visiting the repo: what PureStream is, where it works, install, develop
LICENSE              PolyForm Noncommercial 1.0.0: personal and other non-commercial use, changes and sharing; no commercial use
PRIVACY.md           the privacy policy the store listings link to
SECURITY.md          how to report a vulnerability privately
CONTRIBUTING.md      for contributors: issues first, the docs, the checks
.github/             ISSUE_TEMPLATE/bug_report.yml: the bug report form "Report a bug" opens (the popup's Settings);
                     workflows/release.yml: the release (_Releasing_)
flake.nix, .lock     Nix dev shell (pnpm, node, go), x86_64-linux
.prettierrc          Prettier config for the extension and the docs
store/               what's pasted or uploaded to the store dashboards by hand: listing.md (every field's text) and images/
                     (screenshots, promo tiles, drawn by website/shots/: docs/website.md)
brand/               the logo's sources: the white and black marks (docs/website.md, _The logo_)
docs/                the docs above; images/works-on.png, the README's strip of the sites' logos
api/                 Go 1.26 + Postgres                                   -> docs/api.md
  cmd/api/testdata/  contract.json (example requests and replies) and episode-titles.json, both halves test against
  internal/repository/migrations/  the schema, as numbered SQL migrations (goose; migrations.sum)
extension/           WXT 0.21, React 19, Tailwind 4, TypeScript 7, Vitest -> docs/extension.md
  src/               the extension; src/dev/ is in dev builds only (the live tests' probe)
  tests/             unit tests mirroring src/, page/ (the simulated page), api/, and live/ (the live
                     tests and the driver, TypeScript that Node 24 runs as it is) -> docs/testing.md
website/             the landing, share and donate pages, the checkout (a Cloudflare Worker) and the store images' drawing: HTML, Tailwind 4, TypeScript, Vite -> docs/website.md
```

No monorepo tooling: the extension, the API and the website build and run independently. The GitHub repo is
`Houdiee/PureStream`; "Report a bug" in the popup's Settings opens its bug report form there.

## Setup and checks

```sh
nix develop                          # optional; or pnpm, node and go on PATH

cd api
docker compose up -d                 # Postgres 17 on :5432, user/pass/db "purestream"
# api/.env.local (gitignored): PORT=8080, PURESTREAM_DEV=1, DATABASE_URL=postgres://purestream:purestream@localhost:5432/purestream?sslmode=disable
go run ./cmd/api                     # applies new migrations at startup

cd extension
pnpm install                         # postinstall runs `wxt prepare`
pnpm run dev                         # builds and live-reloads the extension (port 3000; it opens no browser for Chrome)
pnpm run chrome                      # the dev Chrome: a plain Chrome on .browser-data/chrome, DevTools port 9222
pnpm run dev:firefox                 # Firefox, persistent profile in .browser-data/firefox
pnpm run compile                     # tsc --noEmit
pnpm run build                       # a release build (also build:firefox, zip, zip:firefox)

cd website
pnpm install
pnpm run dev                         # the site and its checkout function on localhost:5173 (docs/website.md)
```

The extension shows error toasts when the API isn't running. The dev Chrome loads PureStream unpacked from
`extension/.output/chrome-mv3` once (chrome://extensions, Developer mode, Load unpacked).

**Checks before handing off** (CI runs them only for a release, _Releasing_):

| What      | Command                                                                                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extension | `cd extension && pnpm run check`: types and leftovers, Vitest, Prettier                                                                                                                                                                                     |
| API       | `cd api && gofmt -l . && go build ./... && go vet ./... && PURESTREAM_TEST_DATABASE_URL=postgres://purestream:purestream@localhost:5432/purestream?sslmode=disable go test ./...` (without the variable the end-to-end test, with the contract, is skipped) |
| Website   | `cd website && pnpm run check`: types, Prettier                                                                                                                                                                                                             |
| Format    | `cd extension && pnpm run format` (the extension and every doc); `cd api && gofmt -w .`; `cd website && pnpm run format`                                                                                                                                    |

Every test command, with what it needs and how long it takes, is in `docs/testing.md`, _Commands_. A test API runs on
another port (e.g. 8091) with a scratch database, leaving your own API on 8080. Stop test servers by PID only, and
leave your Postgres container running.

## Releasing

Only the extension has versions. The API and the website deploy from `main`; what they keep is the contract with every
extension version still installed (`docs/api.md`, _The contract with the extension_).

1. **The version** is in `extension/package.json` (WXT puts it in the manifest): 1 to 4 numbers, no suffix, higher than
   the last upload, which every store requires. The middle number for features, the last for fixes. The example
   requests in `api/cmd/api/testdata/contract.json` carry it too. Pushing a new one to `main` releases it.
2. **The release workflow** (`.github/workflows/release.yml`) runs when a push to `main` changes the version and
   `v<version>` isn't tagged yet:
   - **the checks** (_Setup and checks_), all three;
   - **the zips** (`pnpm run zip && pnpm run zip:firefox`): `purestream-extension-<version>-chrome.zip` for the Chrome
     Web Store, `-firefox.zip` and `-sources.zip` (addons.mozilla.org asks for the source, built as this file's setup
     says);
   - **each store's upload** (`wxt submit`), one job per store, so "Re-run failed jobs" retries only the one that
     failed;
   - **the tag and release:** `v<version>`, and a GitHub Release with the three zips and generated notes, to shorten by
     hand.

   A push it can't compare with the one before (history rewritten) releases nothing: run the workflow from the Actions
   tab then.

3. **Its settings** are in the GitHub environment `stores` (add a required reviewer there to approve each upload): the
   secrets `CHROME_SERVICE_ACCOUNT_KEY` (a Google Cloud service account's JSON key, with the Chrome Web Store API turned
   on and the account added to the publisher in the developer dashboard), `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`
   (addons.mozilla.org's API keys), and the variables `CHROME_EXTENSION_ID` and `CHROME_PUBLISHER_ID`.
4. **The stores** review each upload: the Chrome Web Store publishes it once approved, addons.mozilla.org signs it
   after its automated review. The listing text and images in `store/` are pasted by hand. Browsers then update on
   their own schedule.

Zips built by hand land where `pnpm run dev` writes, replacing the dev build until the dev server builds again.

## Roadmap

1. **Optional accounts that claim the anonymous ID** (lower priority): never required to report; for keeping reports
   when browsers don't share sync. Check child-privacy rules (COPPA) before storing personal data.
2. **A lock on the popup's settings,** so they can't be changed without it.
3. **Follow a curator:** subscribe to a trusted person's or group's reports (the ad-block filter list model);
   precedence own → curators → community. Needs a separate **public** code, never the secret reporter ID.

## Known gaps

- **No accounts or moderation.** Reporters are anonymous, so the safeguards are in how reports are counted (the floor
  of people needed, and the downvote bar), never in manual review: the goal is every show and movie, far more than
  anyone could moderate. Rate limits are to be set at the HTTPS proxy.
- **No production deployment.** It must use HTTPS (the reporter ID is effectively a password), and release builds of
  the extension call `https://api.purestream.dev/`, so it must be served there. `PRIVACY.md` then names the host. The
  website's domain is `purestream.dev` (Cloudflare), the extension's `SITE_URL` in release builds; it isn't hosted
  there yet (`docs/website.md`).
- **Checked live:** every site, its facts and recipes in `docs/sites.md`; fullscreen and Firefox by hand, though not
  every Firefox detail yet (`docs/extension.md`, _Cross-browser_).
