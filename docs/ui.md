# UI

Everything the viewer sees and touches: the overlay drawn over the player (its toasts and panels), the popup, and the
rules every surface follows. Read the root [`AGENTS.md`](../AGENTS.md) first (the vocabulary names every surface).

Paths are relative to `extension/src/` unless they start at the root.

## Overview

| Surface                             | Files                                                          | Opened by                                         |
| ----------------------------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| The overlay: toasts and one panel   | `ui/overlay/mount-ui.tsx`, `Overlay.tsx`, `panels.ts`          | a filtered session                                |
| Scene manager (with the editor)     | `ui/overlay/SceneManager.tsx`, `SceneEditor.tsx`               | "Manage scenes" in the popup, Alt+M, any "Adjust" |
| Report panel                        | `ui/overlay/ReportPanel.tsx`                                   | "Report a scene" in the popup, Alt+R              |
| Toasts, the question, skip question | `toast.ts`, `ui/overlay/Toast.tsx`, `playback/scene-toasts.ts` | filtering, saving, errors                         |
| Popup                               | `ui/popup/Popup.tsx`                                           | the toolbar button                                |

## The overlay

- **One shadow root** (`mount-ui.tsx`, WXT `createShadowRootUi`), anchored to
  `document.fullscreenElement ?? document.querySelector("dialog:modal") ?? document.body`: the top layer (a fullscreen
  player, or one in a modal dialog, live: Apple TV's) draws above everything else and makes the rest of the page inert.
- **The container carries Tailwind's html text styles** (`font-sans`, `leading-normal`): WXT mounts it straight into the
  shadow root and resets the host (live: without them the overlay fell back to a serif).
- **On `fullscreenchange` the host is moved, not remounted,** so open panels and toasts survive; `append` also
  re-attaches it if a player removed its fullscreen element with the host inside.
- **Clicks on the overlay are relayed** (`mount-ui.tsx`): taken at the window, kept from the page, and dispatched again
  from inside the shadow root, where nothing outside can stop them. A page can stop clicks on their way down (live:
  Netflix stops every click while its pause ad shows, so the overlay took presses but no clicks), and a click on the
  overlay is never the page's to act on.
- **`Overlay.tsx`** holds the toast viewport and the open panel. Menus and tooltips render into the shadow root
  (`PortalContainer`), never `document.body`, which is outside the overlay's styles and outside a fullscreen player.
- **One panel at a time** (`panels.ts`): `openSceneManager({ platform, scenes, edit? })`,
  `openReportPanel({ platform, scenes, fromScenes?, start? })`, `closePanel`. Each open gets a fresh id, so it never
  inherits the last one's state.
- **Panels stop key events** so the player doesn't react. Esc goes through `useEscapeToDismiss`, which also keeps it
  from the site while a panel is up (live: Prime Video closes its player on Esc when it has focus).
- **A crashing panel keeps the toasts:** `PanelBoundary` shows "Something went wrong with this panel. Close it and try
  again" and logs the error.

## Scene manager

Viewing, switching off and editing the episode's scenes.

- **The header** counts scenes, how many are still to come ("left": on, and filtered or muted by the settings) and how
  many are off, then Esc and close. Sharing has no place there: it's a line at the foot.
- **The timeline is display-only.**
- **Rows** show severity, start–end (never a length) and a tag for what the viewer did ("Yours", "You confirmed", "Just
  me", "Changed for you", "Flagged by you"). A scene reported at two severities by different people shows as two rows.
  - A fix or override has a revert icon: the fix and its downvote go, so the original applies again.
  - The viewer's own reported or confirmed scene has a trash icon, which keeps its downvote of the original (Undo on
    the toast): a fix, and a "No" plus a report of one's own, are the same votes, so both are offered.
- **At the foot:** "+ Report a scene" (Alt+R), and under it the sharing line, "Copy share link · Add from link"
  (_Share links_).
- **A flagged row has "Take back your flag"** instead of the pencil, and a disabled switch: a flag is a vote for
  everyone, so a personal switch mustn't withdraw it silently.

## Scene editor

`ui/overlay/SceneEditor.tsx`, with its rules in `editor-rules.ts`.

- **In place:** the pencil turns a row into its editor (Esc leaves the edit, then closes the panel). Opening an edit
  doesn't move the video, and the scene is filtered **as edited** in place of the saved version. Switching the row off
  plays it unfiltered, so a Skip scene's edges can be seen.
- **Preview** (`usePreview`) plays from 3 s before the scene. Its button shows "Filter in 2 s", "Filtering", "Done"
  ("Scene in", "Playing" when switched off), counting only once the seek has landed; pressed again it pauses and ends.
- **Times:** − / + and "Now" (the live time, to the hundredth).
  - − / + also move the video there (Start of a filtered scene: 3 s before, as Preview, since the scene itself is
    filtered as saved), and clicking the time jumps there.
  - Times aren't typed: scrub on the player and press Now.
  - End's Now is disabled until the video is past the start, and End never goes more than 10 minutes
    (`MAX_REPORT_SECONDS`) past Start: Now, the stepper and Alt+R stop there.
- **"For [Everyone] [Just me]"** starts on Everyone, except for a scene that's already just the viewer's.
- **Save writes only what changed** (`saveAction`): nothing changed closes; a shared report saved Just me becomes
  personal; Just me with only the severity changed is an override; exactly the reported version is a revert; otherwise
  an upvote, flushed when shared. A failed shared save keeps the editor open.
- **"Nothing sexual here? Flag it as wrong"**, a quiet link (red on hover) on others' scenes, asks for confirmation in
  place, then downvotes the scene as reported. A skipped scene never gets the question's "No", so this is where it's
  flagged.

## Report panel

`ui/overlay/ReportPanel.tsx`: "Report a scene", a corner panel around the editor with no scene.

- **All filtering is suspended while it's open,** and − / + also move the video.
- **The fields unlock in order:** "Play to where the scene starts, then press Now" → where it ends → "How severe was
  it?".
- **A new scene over an existing one of that severity** offers "Edit it instead".
- **Closing:** × and Esc; opened from the manager, a back arrow, Esc and submitting return there.
- **A pulsing red "REC"** shows the time since Start.

## Keyboard

`ui/overlay/shortcuts.ts`: a capture-phase window listener, only during a session, never while typing.

- **Alt+M** opens and closes the scene manager.
- **Alt+R** (the physical key: Option+R types "®" on a Mac) opens the report panel with Start at the current time;
  pressed again it sets End without pausing. It's ignored while an ad plays, which has no content time. End's Now button
  pauses, keeping the end on screen.
- **Pressed while the clock is being read** (up to a second after an ad or a seek), Alt+R takes the time of the press
  once the reading lands (`markedTime`); an ad or a seek before then loses it ("Couldn't mark the time. Press Alt+R
  again", with the shortcut as the keyboard names it: ⌥R on a Mac).
- **1, 2 or 3 submit** at that severity, only once End is set, so the site keeps those keys otherwise. They're read by
  the key's place: the digit row with or without Shift (as AZERTY needs), and the number pad.
- **Every action with a key** shows it in a faint `Kbd` badge, except the questions' answers: 1, 2 and 3 follow the
  order of their severity buttons, so the buttons carry no badges.
- **A click on a panel's button leaves the focus where it was** (`keepFocusOnClick`), so the player's own keys (Space,
  the arrows) still reach it and never press that button again; typing fields take the focus as usual.

## Toasts

`toast.ts` (the API), `ui/overlay/Toast.tsx` (the component), `playback/scene-toasts.ts` (per-scene toasts and both
questions).

### A scene's toast

**One toast per scene, changed in place as the scene goes on** (`toast.become`). A vote comes only from someone who saw
or heard the scene, and "Timing off? Adjust" is offered once, after it.

| Action                                                     | While it plays                                               | When it ends                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Skip                                                       | (after the jump) "Skipped a … scene" [Watch it], Adjust, 8 s | asked about only after "Watch it"                                                           |
| Blackout / Blur / muted Nothing                            | "Blacking out / Blurring / Muting a … scene" [Stop]          | the question (for a blackout, sound and subtitles give context; "Not sure" covers the rest) |
| Nothing, not muted                                         | no toast                                                     | the question, in a new toast                                                                |
| "Check scenes for everyone" off, or the viewer's own scene | as above                                                     | "Blurred / Blacked out / Muted / Showed a … scene", Adjust, 4 s                             |

- **"Stop"** lets the scene through ("Showing a … scene") until the viewer goes back; nothing is saved.
- **"Watch it"** plays the skipped chain from its start; a later rewind skips it again.
- **A seek away from a scene** closes its toast without a question. The draft's toast just closes.

### The question

`askAboutScene`: "Was that scene revealing?", the severity's description ("Underwear or implied sex") as a grey line
under it, [No] [Not sure] [Yes], with Adjust, 8 s.

- **Yes** upvotes with the scene's bounds.
- **No** becomes "What was it?" [Nothing sexual] and the other two severities, with no countdown. Nothing sexual
  downvotes; a severity is a severity fix (an upvote at it, the original downvoted), so a real scene at the wrong
  severity isn't voted out. Each is saved at once, then "Thanks, your answer is shared".
- **Not sure** records nothing. **Adjust** opens the scene manager on that scene, with no vote.
- **Any answer** stops a rewatch asking again.
- **Only scenes that were playing** (`wasActive`) or watched after a skip are asked about, never the viewer's own, nor
  one they changed the severity of just for themselves (`overriddenFrom`): they've said how it applies to them, and
  an answer would share their taste.
  Turning "Check scenes for everyone" off closes an open question.

### The skip question

`playback/skip-question.ts`, `askAboutSkip`.

- **When:** the viewer's own jump forward of 5–30 s (every site's skip buttons and keys jump 10 s): any seek not
  PureStream's (`onViewerJump` from `content-time.ts`), timed in content time.
- **What it asks, at once:** "Did you skip a sexual scene?" with the seconds skipped muted beside it, then four equal
  answers, [No] [Suggestive] [Revealing] [Explicit], each severity with its dot (1, 2 or 3 too), 8 s.
- **Jumps that follow on:** a jump starting where the last landed (give or take the seconds played since) within 3 s
  joins it and **updates the same toast in place**. The seconds (the jumps added up) count up and brighten for a moment
  (`purestream-flash`) and the countdown starts over, so it reads as one skip growing. A jump that doesn't count ends it.
- **A jump back while it's asked** (`jumpBack`; on screen and unanswered, so the question's own time is the limit):
  landing inside the stretch, the viewer overshot, so it ends there and the seconds count down (30 s forward, then 10 s
  back, reads 20 s). Landing before it, they're watching it all again, so the question closes. Landing after it
  changes nothing. Once answered or gone, a jump back changes nothing: the timing is fixed in the scene manager.
- **A severity** upvotes the stretch, shared and saved at once, then "Shared: **20 s**, revealing". The stretch runs
  from `REACTION_S` (0.75 s) before the first jump, for the viewer's reaction time, to the last landing. A jump following
  on after that replaces the report with the longer stretch and counts up in the thanks.
- **Not asked:** over a scene already known (any row; when extending, only the new ground is checked, since what came
  before may be their own report by now), during an ad, with a panel or another question open, or with "Report skips for
  everyone" off (its own switch, so turning it off closes it, and turning the other off doesn't). A jump made with a panel open (finding a scene to report or edit) ends any skip, so closing the panel soon after
  brings no question.
- **No, or no answer,** records nothing.

### How toasts behave

- **Top centre;** in a window under 1300 px an open panel pushes them to the top left.
- **Durations:** 4 s (`STANDARD_MS`); 8 s (`LAST_CHANCE_MS`) when it's the viewer's only chance (Undo, the question, a
  skip); sticky for what needs the viewer (errors, the unreadable listing, filtering stopped, an ad playing, filtering
  off for a video). Nothing pauses a toast, so each duration must be long enough on its own.
- **The bar** (`DrainBar`) is one thing for both kinds: a share draining to empty over a time, from when it began.
  - It shrinks by `transform`, which the browser animates off the page's main thread (a `width` animation stalled on
    Netflix's busy page), and is timed from its own start, so it empties as a timed toast closes.
  - A scene toast's bar drains with the scene at playback speed, standing still while the video doesn't move (paused,
    seeking, buffering), and never times out. It's corrected only when it's 0.3 s off or the video starts or stops
    (live: set afresh every pass, it stepped with Netflix's 0.25 s time).
  - A window that draws no frames freezes it while the toast's timer runs on.
- **One question at a time** (`toast.question`; a new one closes the old). `toast.become` turns a toast into its next
  state and restarts its timer.
- **Buttons:**
  - A single action sits beside the message, one width ("Stop" and "Watch it" match).
  - Answers go in a row under it. The question's read No · Not sure · Yes, the neutral one between, so a quick tap never
    lands on the opposite answer.
  - **Fixing the timing is "Timing off? Adjust" on the message's second line** (`fix`), after the description if there
    is one ("Nudity or sex shown · Timing off? Adjust"): the same on the question, the skip toast and the closing note.
    It's aligned with the message, so a single action beside it is centred on both lines and the answers stay the last
    row. It opens the editor without pausing or changing anything, and underlines on hover.
- **One toast replaces another in place** (`replaces`), never closing one as the next opens: the listing warning, a
  failed fetch and its retries become the activation toast or the next error; the ad toast becomes "filtering off"; a
  failed save's toast is replaced by the next failure and closed by a success. `session.teardown` can keep the one toast
  being replaced. A toast the viewer closed (its ✕) is forgotten, so what would have replaced it opens as a new toast.
- **Retry** (`showError`) only when trying again may work: the server unreachable, a 5xx, a 429. The toast stays through
  the retry, whose outcome replaces it.
- **Community reports turned on** while nothing was filtered (no scenes of the viewer's own) shows the activation toast
  again, with what's filtered now.

## Popup

`ui/popup/Popup.tsx`.

- **Two views, as in iOS Settings:** the main view, and Settings behind its row ("Settings ›"). Settings slides in from
  the right over the main view, which drifts left and dims; the back button (‹) slides it out. The popup always opens
  on the main view.
- **Size:** the main view's, fixed: Settings covers exactly that and scrolls under its header, so the popup never
  resizes between them. As wide as its widest line plus a 12 px gap before each row's control (`w-max`, `gap-3`; the
  window sizes to it). What was read from the page is cut to fit instead (`contain: inline-size`), so a long title
  doesn't widen it.
- **The on/off switch** in the main view's top right corner, not in Settings, labelled ON / OFF so it isn't taken for a setting (`config.enabled`):
  off, every tab stops filtering, the status reads "Off" and "Nothing is filtered on any site". Settings stay editable.
- **Status:** Checking… / Active / Inactive / "Off: this video has ads" / "Off: couldn't read the player's clock" /
  "Off: this site's ads can't be seen yet" / "Off: couldn't follow this video's ads" (an amber dot), with what was read
  ("Invincible · S4 E1"); or "This site isn't supported", "Refresh the page to start PureStream" (the tab's script is
  orphaned by an extension reload), "No video playing".
- **Per severity:** an action dropdown and, except for Skip, a sound button whose icon is the state.
- **A change that can't be saved** (the browser's sync quota, say) goes back to what it was, since the tabs keep the
  old settings, and a red line says "Couldn't save that change, so it's back as it was. Try again."
- **"Manage scenes" and "Report a scene"** work only while active. The popup closes once the page has the request;
  if the page can't be reached it stays open with "Couldn't reach the page. Refresh it and try again."
- **Settings**, in four groups:
  - **Filtering:** "Community reports"; "Check scenes for everyone" (the question); "Report skips for everyone" (the
    skip question). Each question has its own switch, and both say "for everyone" since an answer is shared.
  - **Privacy:** "Delete my data" ("Your shared scenes and everything PureStream keeps in this browser"). It can't be
    undone, so it asks first in its own place: "Delete everything? This can't be undone." [Cancel] [Delete], with Cancel
    focused and Delete red (`CONTROL_DANGER`, its only use). Then it deletes (`docs/extension.md`, _Deleting the
    viewer's data_) and reads "Deleted" for 1.5 s; a failure says why under the question.
  - **Help:** "Copy logs" copies every persisted log (`docs/extension.md`, _Debugging_), reading "Copied" for 1.5 s;
    "Report a bug" opens the repo's bug report form.
  - **About:** the version.
- **Its last line:** "Support PureStream" (_Donations_).

## Donations

`session/donation.ts`.

- **Two places:** the popup's last line, small and quiet ("Support PureStream" with a heart that fills red on hover),
  and an occasional ask: "Enjoying PureStream?" with the detail "It's free, kept going by donations." and [Not now]
  [Donate] (a question toast with a heart). Both open `DONATE_URL`, the website's donate page (`docs/website.md`), which
  links to Stripe.
- **When:** by use, not time, every `TITLES_PER_ASK` = 40 titles. A title (an episode or a movie) counts once it has
  played `WATCHED_MS` = 5 minutes, and not again when it's the last one counted (a reload).
- **Never over anything:** due while a toast or a panel is up, it's owed and asked as soon as nothing is, during that
  title or a later one.
- **Words:** "support" and "donate" (`docs/website.md`, _Conventions_).
- `local:donation` keeps the count, the last title counted and whether an ask is owed; nothing is sent.

## Share links

`share/link.ts`, `ui/overlay/AddFromLink.tsx`.

A link carries one title and the scenes filtered there for the sharer, to the website's share page, and is added in the
recipient's scene manager **while the title plays**. Only then is it known what the link will apply to, so a link for
another title or episode is caught before anything is saved. It's static: someone who checked a title passes on exactly
what they filter, and nothing reported later changes it.

- **Copy share link** (disabled with no scenes here, reading "No scenes to share yet"):
  `scenes.shareable(config)` (every scene filtered for the viewer, at the severity it applies to them: community ones
  only while Community reports is on, none switched off or flagged) and `scenes.context`, compressed (`deflate-raw`) and
  base64url after `SHARE_URL#`, then copied. It reads "Link copied" with a tick for 1.5 s, as Copy logs does. The
  fragment never reaches a server.
- **Decoding checks every field** (a link is untrusted): version, a known site, the kind, a title, a show's season and
  episode, the scenes (severity 1–3, `0 ≤ start < end ≤ 24 h`, hundredths, cut to `MAX_REPORT_SECONDS`), at most 200,
  and a link and its unpacked text of bounded size. Anything else is `ShareError::Invalid`.
- **Add from link** turns the sharing line into a paste field with Cancel (Esc closes it first): the whole link or what
  follows its `#`. Once read, the field gives way to what the link holds, the count with a dot per severity, and
  **Use these scenes**. A broken link, or one with no scenes (it would only turn every scene off), keeps the field
  with one line saying so.
- **Is it for what's playing?** `appliesTo` follows the API's rules (`listing.Applies`, titles normalized as
  `NormalizeTitle`): another site counts for a show only with a real episode title on both sides that agrees.
  Otherwise an amber line says "This link is for …" and the button is **Use anyway**: the viewer, who knows what
  they're watching, decides.
- **Using it** (`scenes.addLink`): the link's scenes become this title's "Just me" scenes, in place of everyone's, applied at
  once. They're edited, switched off and deleted like any "Just me" scene. The viewer's shared reports still apply, and
  the skip question still asks. Saved under the viewer's own listing, so a link from another site works once added. A
  second link replaces the first.
- **Never votes:** whoever adds a link didn't watch the title for everyone, so its scenes are "Just me".
- **While it's in use** a line under the header says "Scenes from a shared link", with **Remove**: everyone's scenes and
  the viewer's own "Just me" changes from before the first link come back, and changes made to the link's scenes go. A
  toast offers Undo.

## Theme

`ui/shared/theme.ts`, `assets/style.css`. One look everywhere; use the tokens, never hand styling.

- **Type:** one font, Inter (the website's), bundled and registered with the page under its own name
  (`ui/shared/font.ts`: a shadow root can't load a font, and bytes need no site's `font-src`); the system's for scripts
  beyond Latin. Four sizes: `text-sm` titles and row names, `text-xs` body and controls, `text-2xs` secondary,
  `text-3xs` tags only.
- **Greys:** `white/75` secondary, `white/55` muted, `white/35` faint.
- **Surfaces:** `GLASS` (translucent and blurred on Chrome; opaque on Firefox, where a backdrop blur lags its UI),
  `SURFACE`, `PANEL` (top-right corner panel), `PAGE` (the popup), `CARD`.
- **Controls:** `CONTROL` (28 px), `CONTROL_PRIMARY` (white), `CONTROL_SECONDARY`, `CONTROL_DANGER` (red, only for
  what can't be undone), `ICON_BUTTON`, the popup's large `PRIMARY_BUTTON` / `SECONDARY_BUTTON`. **Selection is a fill
  (`OPTION_ON`), focus is a ring** (one `:focus-visible` outline in the stylesheets).
- **Colour:** white is the accent; success `emerald-400`, warning `amber-300`, danger `red-400`. **Red means delete or
  danger only** (one exception: the REC indicator). Severity dots yellow-300, orange-500, red-500.
- **Icons:** stroke 2, `size-3.5` in rows, `size-4` in headers; click targets at least 24 px.
- **One of each:** `Switch`, `TooltipButton` (a themed tooltip, never the browser's over the player), `Dropdown` (never
  a native `<select>`, whose list the OS draws).
- **Fluid size unit:** `--spacing` is `clamp(4px, calc(1.55px + 0.17vw), 6px)`, and text and radius tokens are
  multiples of it. **Never `rem` in the shadow root:** it follows the host page's root font size (Netflix's is smaller
  and squashed the panels). No arbitrary px sizes in overlay components. The popup has its own stylesheet, in rem.
- **Tailwind pitfall:** two `hover:text-*` classes on one element: stylesheet order decides, not class order (live: a
  red hover never showed).

## Conventions

- **Words:** say what happened and what it means for the viewer, in one or two short sentences. Name things by what the
  viewer recognizes, never the system's words (root `AGENTS.md`, _Rules_).
- **Scenes** are named by label, lower case, with an article ("a suggestive scene", "an explicit scene").
- **Titles** bold, not quoted. No em dashes. "5 s".
- **A vote is "shared"**, never "corrected for everyone".
- **Errors** are in the viewer's terms (never "JSON", "video element").
- **A failure that would let content play is shown,** never only logged. Toasts about a running scene can be dismissed.
