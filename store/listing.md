# Store listing

The text for the Chrome Web Store (and addons.mozilla.org, which asks for the same). Paste each part into
the dashboard field it names. The images are in `images/`, drawn by `website/shots/` (`docs/website.md`). The text follows the website's
conventions (`docs/website.md`, _Conventions_): what the viewer gets,
never a claim that every title is filtered, no audience claims, and no list of the services' names (the Chrome Web Store
rejected one as keyword spam): the website lists them.

## Name

PureStream

## Summary (132 characters at most)

Censors sexual content in shows and movies on popular streaming sites: skip, blur or black out each scene, by your own
rules.

## Description

PureStream censors sexual content in shows and movies on the streaming sites you already use.

Choose what happens at each severity once: Suggestive (kissing or innuendo), Revealing (underwear or implied
sex) and Explicit (nudity or sex shown). Each can be skipped, blurred, blacked out or left alone, with the
sound on or muted. From then on, sexual scenes are handled as they play, with a short note so you know. "Watch it" or "Stop" lets a scene play if you want it.

ADD YOUR OWN CENSORS
Mark where a scene starts and ends and how severe it was. Share it so it counts towards what's filtered for
everyone who watches that title, or keep it just for you, for example to screen a title before watching it with others.

KEPT ACCURATE BY VIEWERS
After a scene, a tap says whether it was right, or what it was instead. Skip past something nobody marked, and
PureStream asks what it was. Every answer makes what's filtered better for everyone.

EVERY SCENE IN ONE PLACE
See each scene of an episode before it plays, switch one off just for you, or fix its timing.

SHARE WHAT YOU'VE SCREENED
Copy a link to the scenes filtered in a title and send it to anyone. They paste it into PureStream while watching,
and get exactly the scenes you checked.

The supported streaming sites are listed at purestream.dev.

Free, with no account. PureStream filters the scenes viewers have reported: a title nobody has reported yet
plays as it is until someone marks its scenes.

PureStream isn't affiliated with any streaming service.

## Category

Entertainment (or the closest the dashboard offers).

## Images

`images/` in this folder: `screenshot-1.png` to `screenshot-5.png` (1280×800, in this order), `promo-small.png`
(440×280), `promo-marquee.png` (1400×560, used only if the store features PureStream). The 128×128 icon is
`extension/public/icon/128.png` (the logo: `docs/website.md`, _The logo_).

## Privacy tab

**Single purpose:** Censors sexual content in shows and movies on streaming sites, by skipping, blurring or
blacking it out.

**Permission justifications:**

- **storage:** Keeps the viewer's settings (what each severity does), the scenes they keep just for
  themselves, an anonymous ID, a count of titles watched (for an occasional donation request) and the extension's
  logs, in the browser.
- **scripting:** Reads the playing title and the player's position on streaming sites whose player can only
  be read from the page itself, to filter at the right moment.
- **offscreen** (the Chrome build only): Reads whether the browser uses a light or dark theme, to show the
  toolbar icon that suits it.
- **Host permissions (the streaming sites):** Detects what's playing and skips, blurs or blacks out its
  reported scenes on those sites only.
- **Host permission (PureStream's server):** Fetches the reported scenes for the title playing, and saves the
  scenes the viewer chooses to share.

**Remote code:** No. All code ships in the package.

**Data usage** (what PRIVACY.md says is collected):

- **Website content:** the title playing (show, season, episode, episode title) is sent to fetch its scenes.
- **Web history:** declared to be safe, since which titles a viewer watches can be inferred from those
  requests (Firefox's declaration is `browsingActivity` and `websiteContent` for the same reason).
- Nothing else: no personal information, location, communications or financial data. The anonymous ID is
  random and stored on the server only as a hash.

Certify all three: not sold to third parties; not used for purposes unrelated to the single purpose; not used
to determine creditworthiness or for lending.

**Privacy policy URL:** `https://github.com/Houdiee/PureStream/blob/main/PRIVACY.md`, which the website's footer
links to as well. It works once the repository is public, so make it public before submitting.
