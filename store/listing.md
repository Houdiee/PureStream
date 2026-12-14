# Store listing

The text for the Chrome Web Store and addons.mozilla.org, which ask for the same. Each code block is one dashboard field: copy it as it is (one line per paragraph, so the store wraps it). The images are in `images/`, drawn by `website/shots/` (`docs/website.md`).

The description is written the way the best-used extensions' are: one line saying what you get, short headings phrased as what the viewer gets with a sentence or two each, in the screenshots' order, and a short trust line at the end. It follows the website's conventions (`docs/website.md`, _Conventions_): what the viewer gets, never a claim that every title is filtered, no audience claims, and no list of the services' names (the Chrome Web Store rejected one as keyword spam): the website lists them.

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
Watch shows and movies without the sexual content.

PureStream skips, blurs or blacks out sexual scenes on the streaming sites you already use, automatically, as they play. Scenes are marked by the people who watch them: every viewer helps, and the more people join, the more shows and movies are covered.

SKIP, BLUR OR BLACK IT OUT
Choose what happens at each of three levels, from a kiss to nudity, with the sound on or muted. Changed your mind? One tap lets the scene play.

KEPT ACCURATE BY VIEWERS
After a scene, one tap says whether it was right. Skip past something nobody marked, and PureStream asks what it was. Every answer improves it for everyone.

ADD YOUR OWN CENSORS
Spotted something it missed? Mark the start and end, choose how severe it was, and share it with everyone or keep it just for you.

EVERY SCENE IN ONE PLACE
See what's coming before it plays, switch a scene off just for you, or send everything you've screened to someone with a link.

Free · No account · No ads
Your settings stay in your browser. Works in Firefox, Chrome and other Chromium browsers.
Supported sites: https://purestream.dev
Source code: https://github.com/Houdiee/PureStream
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
