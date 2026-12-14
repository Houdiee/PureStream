# Store listing

The text for the Chrome Web Store and addons.mozilla.org, which ask for the same. Each code block is one dashboard field: copy it as it is (one line per paragraph, so the store wraps it). The images are in `images/`, drawn by `website/shots/` (`docs/website.md`).

The description says what the screenshots can't: PureStream's purpose and how it works, the sites it works on (a ✓ each), the levels and actions in full, and what to know (what's filtered, privacy, cost, the source and data). It follows the website's conventions (`docs/website.md`, _Conventions_): never a claim that every title is filtered, and no audience claims. The Chrome Web Store once rejected a bare list of the services' names as keyword spam, so the list sits under a heading that says what it is, with the browsers beside it; if it's rejected again, replace the list with "Works on popular streaming sites, listed at https://purestream.dev" for that store.

## Name

```text
PureStream
```

## Summary (132 characters at most)

```text
Watch shows and movies without the sexual content: skips, blurs or blacks out sexual scenes on popular streaming sites as they play.
```

## Description

```text
PureStream censors sexual content in shows and movies on the streaming sites you already use. It skips, blurs or blacks out each sexual scene as it plays, the way you choose, so you can watch without it.

WHY PURESTREAM
Its goal is to take sexual content out of every show and movie. Streaming video is encrypted, so no extension can look at the picture itself. PureStream works from the scenes its viewers mark instead: where each one starts and ends, and how far it goes. A scene marked once is filtered for everyone who watches that title after, and the more people use PureStream, the more shows and movies are covered.

WORKS ON THESE STREAMING SITES
✓ Netflix
✓ Prime Video
✓ Disney+
✓ HBO Max
✓ Paramount+
✓ Crunchyroll
✓ Apple TV
In Firefox, Chrome, Edge, Brave and other Chromium browsers.

THREE LEVELS, YOUR RULES
• Suggestive: kissing or innuendo
• Revealing: underwear or implied sex
• Explicit: nudity or sex shown
For each level, choose Skip, Blur, Blackout or nothing, and whether to mute it. With Blur and Blackout the sound and subtitles carry on unless you mute them, so you don't lose the story.

GOOD TO KNOW
• Only marked scenes are filtered: a title nobody has marked yet plays as it is until someone does.
• A scene marked on one site counts on the others too, for the same show or movie.
• Your own scenes apply to you straight away. "Just me" scenes never leave your browser.
• No account or sign-in. Your settings stay in your browser; the server keeps only the scenes viewers share, under an anonymous ID it stores hashed. "Delete my data" in Settings removes it all.
• Free, with no ads. Now and then PureStream asks if you'd like to donate; it's never required.
• Open: the source code is on GitHub (https://github.com/Houdiee/PureStream), and the scene data is open data (CC BY 4.0).
• More at https://purestream.dev. PureStream isn't affiliated with any streaming service.
```

## Category

Entertainment (or the closest the dashboard offers).

## Images

`images/` in this folder: `screenshot-1.png` to `screenshot-5.png` (1280×800, in this order), `promo-small.png` (440×280), `promo-marquee.png` (1400×560, used only if the store features PureStream). The 128×128 icon is `extension/public/icon/128.png` (the logo: `docs/website.md`, _The logo_).

## Privacy tab

**Single purpose:**

```text
Censors sexual content in shows and movies on streaming sites, by skipping, blurring or blacking it out.
```

**Permission justifications**, one field each:

`storage`

```text
Keeps the viewer's settings (what each severity does), the scenes they keep just for themselves, an anonymous ID, a count of titles watched (for an occasional donation request) and the extension's logs, in the browser.
```

`scripting`

```text
Reads the playing title and the player's position on streaming sites whose player can only be read from the page itself, to filter at the right moment.
```

`offscreen` (the Chrome build only)

```text
Reads whether the browser uses a light or dark theme, to show the toolbar icon that suits it.
```

Host permissions (the streaming sites, and PureStream's server)

```text
On the streaming sites: detects what's playing and skips, blurs or blacks out its reported scenes, on those sites only. On PureStream's server: fetches the reported scenes for the title playing, and saves the scenes the viewer chooses to share.
```

**Remote code:** No. All code ships in the package.

**Data usage** (what `PRIVACY.md` says is collected):

- **Website content:** the title playing (show, season, episode, episode title) is sent to fetch its scenes.
- **Web history:** declared to be safe, since which titles a viewer watches can be inferred from those requests (Firefox's declaration is `browsingActivity` and `websiteContent` for the same reason).
- Nothing else: no personal information, location, communications or financial data. The anonymous ID is random and stored on the server only as a hash.

Certify all three: not sold to third parties; not used for purposes unrelated to the single purpose; not used to determine creditworthiness or for lending.

**Privacy policy URL:**

```text
https://github.com/Houdiee/PureStream/blob/main/PRIVACY.md
```

The website's footer links to it as well. It works only while the repository is public.
