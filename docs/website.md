# Website

PureStream's website: the landing page, the share page, the donate page with its checkout, the Chrome Web Store images,
and the logo everywhere it appears. Read the root [`AGENTS.md`](../AGENTS.md) first.

Paths are relative to `website/` unless they start at the root.

## Overview

Static pages: plain HTML, Tailwind 4 and a little TypeScript, built by Vite, served by a Cloudflare Worker that also runs
the donate page's checkout (`worker/`). No framework. Its own `package.json`; it shares nothing with
the extension at build time. `pnpm run dev` serves the site and runs the checkout function (settings in `.env.local`);
the checks are in `AGENTS.md`, _Setup and checks_.

The landing page, in order:

1. What it's for and the store buttons, beside a browser playing on after a skip, PureStream's popup open from its
   toolbar button.
2. The sites it works on (their logos, sliding).
3. Filtering as it plays: one explicit scene skipped, blurred, blacked out.
4. What each severity does (buttons a visitor can try).
5. Adding your own censors: three numbered steps beside the report panel.
6. Viewers keeping scenes right: the question after a scene.
7. One report working on every site: one report branching to the other sites.
8. The scene manager and sharing, side by side.
9. A short FAQ, a closing band with the store buttons, the footer.

## Layout

```
index.html        every section, including the extension's UI copied in HTML: the popup, the toasts, the report panel, the scene manager
src/style.css     Tailwind and the fonts (Inter, Inter Tight for headings, IBM Plex Mono for timecodes), the extension's glass (`surface`), its popup page, cards and controls (`popup-page`, `ui-card`, `ui-control`), the scene photos (`scene-hero`, `scene-skip`, `scene-blur`, `scene-question`), a frame's darkened foot (`frame-foot`), a soft light behind a panel (`stand`), the logos' strip (`marquee`)
src/main.ts       the visitor's browser gets the white store button (Edge's replaces Chrome's on Edge: same Chrome build, its own store), in each `data-downloads` group; the severity example's buttons (`data-choice`), one pressed per severity
share/index.html  the share page, served at /share/: a shared title, its scenes, how to add them (in PureStream's scene manager), Copy link, and the store buttons
src/share.ts      reads the link to show it (nothing after the `#`: the homepage); Copy link (a tick for 1.5 s); another link pasted over it reloads the page
donate/index.html the donate page, served at /donate/ (_Donations_)
src/donate.ts     the choices and the button: it asks /api/checkout for a checkout and goes there; it also asks it for the mode (the TEST MODE badge) and the customer portal's link, so the page always matches the key in use
worker/index.ts   the Worker: /api/checkout to the checkout, every other address to the built site (wrangler.jsonc: dist/, its 404 page, the slash added to /share, public/_headers)
worker/checkout.ts  GET /api/checkout { mode, manage } from the Stripe settings; POST /api/checkout { often, cents }: checks them (once or monthly, $1–1,000 AUD, the site's own page only), starts a Stripe Checkout in AUD (one-time with a Donate button, or monthly) for the donation product, with Managed Payments off (it refuses donations), and answers its url; back to /donate/?thanks
store/            the store listings (not deployed; the Chrome Web Store, Edge Add-ons and addons.mozilla.org ask for the same): listing.md has the text for every dashboard field; index.html lays out five 1280×800 screenshots, the 440×280 promo tile, the 1400×560 marquee and the 1200×630 link preview, store.ts copies in the landing page's UI (its `data-shot` pieces), `bash store/render.sh` (with `pnpm run dev` running) saves them to store/images/, the link preview to public/og.png
public/logos/     the services' wordmarks, from Wikimedia Commons (public-domain artwork, still trademarks), in their own colours; black or navy parts (Apple TV, HBO Max, Disney+'s lettering) made white, as those brands do on dark backgrounds
public/scenes/    the four scene photos (_The UI copies and the photos_)
public/og.png     the link preview every page names in og:image (rendered from store/, above)
public/_headers   the headers the Worker sends with every page: no framing by other sites, no type sniffing, the referrer cut to the origin elsewhere
```

## Hosting

- **A Cloudflare Worker** (`purestream`, `wrangler.jsonc`) at `https://purestream.dev` (the domain is on Cloudflare
  too), connected to the repository in Cloudflare's dashboard: root directory `website`, build command `pnpm run build`,
  deploy command `npx wrangler deploy`. It deploys every push to `main`. Preview builds are off: they'd run with the
  production settings, so the live Stripe key.
- **Addresses:** the site lives at its domain's root (`/`, `/share/`, `/donate/`; `pnpm run dev` serves it the same
  way), and the extension's `SITE_URL` names the same domain. `404.html` sends any unknown address to the homepage. A
  page's address without its slash (`/share`) goes to the slashed one: the Worker does that for folders, and
  `vite.config.ts` does the same in dev. Links are absolute (`/`, `/donate/`), so they work from either.
- **Rate-limit `/api/checkout`** with a Cloudflare rule (for example 10 requests a minute per address).

## Donations

**The donate page:** one card, Once or Monthly, $5 AUD / $10 AUD / $20 AUD / Other (an amount box, $1–1,000 AUD; the
bounds show only for an amount outside them, and while it's empty the button just says "Donate"). Monthly and $10 AUD
are chosen first. One button says exactly what happens ("Donate $10 AUD", "Give $10 AUD a month"). A thank-you shows
after the checkout (`?thanks`), and "Manage or cancel" for monthly donors. It's the extension's `DONATE_URL`.

**Stripe: one set of settings per environment, and the key decides test or live.** The checkout function reads three
values, and nothing in the code knows the mode:

```
STRIPE_SECRET_KEY        a restricted key allowed only to write Checkout Sessions: rk_test_… or rk_live_…
STRIPE_DONATION_PRODUCT  the "Donation to PureStream" product, in the same mode
STRIPE_PORTAL_URL        the customer portal's login link (Manage or cancel), in the same mode
```

- **Switching test and live** is swapping those three in one place, with no code change. A set mixing test and live is
  refused ("Stripe settings mix test and live"); in test mode the donate page shows a TEST MODE badge.
- **Each place holds exactly one set,** so a test key and a live key are never in use side by side. The key goes in
  the Worker's settings as a secret; `keep_vars` in `wrangler.jsonc` keeps a deploy from removing them.

| Where                                                                         | Mode                                |
| ----------------------------------------------------------------------------- | ----------------------------------- |
| `website/.env.local` (gitignored; the dev server reads it, never into a page) | test, normally                      |
| The Worker's Variables and Secrets (`purestream.dev`)                         | live (test while rehearsing launch) |

**One Stripe API version:** every request names `STRIPE_VERSION` (2026-11-18.endive, the account's default when it
was pinned), so a change to the account's default can't change what the checkout's parameters mean. Moving to a new
version is a code change, tried in test mode first.

**Charged and paid out in AUD:** the account settles in AUD, so charging in AUD avoids Stripe's conversion fee on every
payout. Every amount on the page carries "AUD" itself ("$10 AUD"), with no separate currency line. Stripe's Adaptive
Pricing is on: a donor abroad sees their own currency at checkout, converted by Stripe (its fee in their price), while
the account still receives AUD.

## The logo

The mark alone, never with a wordmark (the name sits beside it where there's room), in black or white only: white on a
dark background, black on a light one, and wherever the background follows the viewer's theme, the one that suits it.

- **The browser's icon:** black in `extension/public/icon/16.png` … `128.png` (the manifest's, where the theme can't be
  known: the store, the install prompt, `chrome://extensions`), white in `icon/white/`; the toolbar shows the one that
  suits the browser's theme (`docs/extension.md`, _The toolbar icon_).
- **The website:** `public/mark.png` (white, 256) in every page's header and footer, the store images and `og.png`, and
  as the touch icon (iOS puts it on black); the favicon is `mark-black.png` or `mark.png` by the browser's theme.
- **The popup's header:** `extension/public/mark.png` (white, 64).
- **The README:** `brand/mark-white.png` on GitHub's dark theme, `brand/mark-black.png` on its light one.

`brand/` at the root holds the marks at 1024, the sources of the rest. A new logo replaces each of these files (same
names, same sizes), then `bash store/render.sh` again, for the store images and `public/og.png`.

## The UI copies and the photos

- **The UI is the extension's, copied in HTML.** The popup, toasts, report panel and scene manager copy the extension's
  markup, classes and wording (the source file is named beside each): crisp at any size, with a made-up show ("Night
  Harbor") and no key badges. They keep the core ideas, not every detail: update one when the extension gains a key
  feature it should show (the scene manager's sharing line), not for every change.
- **The "Filtered as it plays" examples all show an explicit scene,** so they differ only by action. The hero's popup and
  the severity section show the same example (Blur, Blackout, Skip).
- **The scenes are licensed photos of snowy forests** (`public/scenes/`), cold to suit the black page:
  - `hero.webp`: boris misevic's misty mountainside, https://unsplash.com/photos/eJUFB9jye3M, in black and white (its
    colours are split-toned, yellow in the fog and blue in the trees, so no single correction makes it neutral);
  - `skip.webp`: Annie Spratt's snow falling in a forest, https://unsplash.com/photos/OxTT6kZs_gU, in black and white;
  - `blur.webp`: only ever shown blurred, Thomas K's frosted forest road, https://unsplash.com/photos/-SyZUdx_VQk;
  - `question.webp`: a crop of Ciprian Boiciuc's sea of snowy trees, https://unsplash.com/photos/kKadFByUqEo.

  All are free under the Unsplash License (checked on their pages; not Unsplash+): commercial use, no credit required.
  A replacement must be the same.

## Conventions

- **The header** on every page: Questions, Donate, GitHub, and "Get PureStream", which goes to the landing page's
  closing band (`#install`), whose store buttons suit the visitor's browser (a fixed "Add to Chrome" would be wrong for
  Firefox and Edge). "Donate" in the header and the footer, since "Support" reads as a support team.
- **Donations are voluntary support, never a purchase:** "support" and "donate", never "buy" or "get"; no perks in
  return (perks would make them sales, with VAT abroad); no coffee themes. The page says they aren't tax-deductible.
  Paid features or perks would need a merchant of record (Polar, Paddle) instead of plain Stripe.
- **The message, in this order:** PureStream censors sexual content, automatically, by the viewer's own settings
  (described as that everywhere, never as working only from other viewers' reports, since the viewer reports too);
  adding your own censors (reporting) comes second, as the only steps on the page, saying what to do (mark the start,
  mark the end, choose the severity), never the keys, which are only shortcuts. Never claim it filters every title
  (only reported scenes are), and never make it sound as if viewers must report before anything is filtered.
  Preparing a title before watching with others is "Just me" reporting, a line within reporting, not a section.
- **Looks like the extension, on black:** its glass, white accent and severity colours
  (`extension/src/ui/shared/theme.ts`); the page black and white, with colour only where the product shows it (the
  severity dots, a scene on a timeline, the sites' logos). Inter as the extension uses it, Inter Tight at a medium
  weight for headings, IBM Plex Mono for timecodes, all bundled (`@fontsource`), so every system shows the same. Text on
  the left and the product on the right, on one grid; section headings have no full stop.
- **Nothing runs per frame,** so the page stays smooth: the logos' strip moves by `transform` only, and there's no
  backdrop blur.
- **Store images** use service names, never their logos (a trademark complaint risk in a store listing), a headline per
  frame, and the landing page's own UI pieces: change a `data-shot` piece and re-render.
- **The share page reads the extension's link format** (`extension/src/share/link.ts`): change both together. It only
  shows the link: scenes are added in the extension's scene manager, which checks the link is for what's playing. It
  never names the site a link came from (it read as working there only); the scenes can be added on any supported site.
- **The services' logos are shown** to say what PureStream works with, never to suggest a partnership: the footer says
  PureStream isn't affiliated with them.
- **What the page claims must be true of the extension:** the sites in `PLATFORMS`, the severities and their
  descriptions (`SEVERITY_LABELS`), the actions, the keys.
- **Say what the viewer gets, not how it works:** no matching rules, thresholds or fine-grained controls in the copy,
  and no reassurance about problems the page never raised.
- **No audience claims;** the purpose is stated as it is in the root `AGENTS.md`.
- **The privacy policy is `PRIVACY.md` on GitHub,** linked from the footer, never a copy here.

## Known issues

- **The store links are placeholders** (`href="#"` on the `data-store` buttons: twice in `index.html`, the hero and the
  closing band, and in `share/index.html`): put in the Chrome Web Store, addons.mozilla.org and Edge Add-ons addresses
  once the listings exist.
- **The supported sites are listed by hand,** in `index.html` and in the README's strip of their logos
  (`docs/images/works-on.png`: the logos in `public/logos/` on a dark strip like the landing page's, 960 × 96 px with a
  20 px radius, rendered at 2× by headless Chrome on a transparent background). Update both when a site is added.
