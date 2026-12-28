# The viewer

`dist/viewer` is a static site. `atlas view` serves it beside an atlas; any other server that puts the folders
under one address does as well. All its paths are relative.

```
<viewer>/index.html?atlas=../atlas/&before=../before/&host=1&theme=dark#map
```

| | |
|---|---|
| `atlas` | the folder with `atlas.json`, on the same site. Default `./atlas/` |
| `before` | an earlier capture. The view Changes compares the two |
| `host=1` | the viewer is part of another app, see below |
| `theme` | `light` or `dark`, to start in. A host should always give its own: a frame in another colour scheme than the page around it is painted white until it has loaded. Without a host it is stronger than the reader's choice and the system |
| `#…` | where in the atlas, see below |

| address | |
|---|---|
| `#map?at=guest-start--phone` | the map, with a screen chosen |
| `#screens?at=guest-start--phone` | one screen, large |
| `#screens?sheet=1` | all screens as a sheet; `at` is the one that is marked |
| `#stories/first-order?at=3` | a story, at its third step. Without a name it is the first one |
| `#changes?at=guest-start--phone` | what changed on a screen |
| `#changes?at=guest-start--phone%2Ffooter.site-foot` | a shared part that changed, on this screen: the screen's id, a slash, the part's `key`. Without a screen (`%2Ffooter.site-foot`) it is shown on one of them |

`device=phone` and `q=…` (a search) go with all of them, and `full=1`: the map and the sheet show every page in its
whole height instead of its first window. If the screen or story an address names is not in this capture, or did not
change, the viewer shows another one and a line above it says which one is missing.

## Comparing without the command line

If `before` is given and the atlas has no `diff.json` about these two captures, the viewer compares them itself,
with the function `atlas compare` uses (`src/differ.mjs`). 246 screens take about ten seconds; the rest of the
viewer can be used meanwhile, and Changes fills up as they are found. The result is not stored. If one of the captures is replaced while it is being
compared, there is no result and the viewer offers to load the new one. If the earlier capture is missing or
damaged, the view Changes says so and everything else works.

## What Changes shows

**Shared parts.** A header, footer or menu that differs on many screens (`shared` in `diff.json`) is one entry, on
all devices together if its `key` is the same. It is shown before and after on one screen, scrolled to it and framed,
with both pictures moved so that it is at the same height in them. The arrows beside "3 of 47 screens" go to the
others. A screen on which nothing else differs is not in the list; an address that names it leads to the shared part.
A screen with a change of its own is, and a line in its head says what else changed there. The frames leave the
shared parts out, also where one got higher and moved the page below it.

**Commits.** With `commits` in `diff.json` the list is ordered by commit, the newest first. A screen that several
commits changed is under each of them. "One of 3 commits" has what only one of these can have changed, "Not looked up"
what has no `by`. The commits that changed no screen are named at the end, but only if everything was looked up.
Under a commit a screen is shown right before and right after it, when `by` has these pictures. N and P go to the next
and the previous change of the same screen, and a link shows all of them together.
By size and by area are in the filter. Subjects, authors and names of parts are shown as text, whatever is in them.

## Links without a picture

Beside a large screen "not captured" lists the pages of the app that its links lead to and the capture does not have. In an app the reader can ask for one or all of them to be added; alone the viewer copies their addresses.
The links have a dashed frame. To get a picture, add the page to the screens in the config and capture again.

## Inside another app

With `host=1` in an iframe the viewer has no bar of its own: the app draws the switch between the views from what
the viewer tells it, and the search and the devices are in the views: floating on the map, in the head of Screens, in
the filter of Changes. The two talk by `postMessage`. Every message
is an object with `atlas: 1`.

| from the viewer | |
|---|---|
| `{ type: 'listening' }` | it hears messages from now on, and paints nothing until `look` has come or 1.5 seconds have passed |
| `{ type: 'ready', product, capturedAt, commit, branch }` | the atlas is on the screen. It does not come when the atlas cannot be loaded, so wait only for a while |
| `{ type: 'state', view, device, views, devices, comparing }` | after `ready` and at every change. `views`: `[{ id, name, count }]`, always all four; `count` is null where there is no number, for Changes when nothing is compared. The one of Changes has the screens that differ and each shared part once. `devices`: `[{ id, label, kind }]` with `desktop`, `phone`, `tablet` or `tv`. `comparing`: `{ done, total }` while screens are being compared, otherwise null |
| `{ type: 'hash', hash }` | the address in the frame has changed |
| `{ type: 'key', key, code, ctrlKey, metaKey, altKey, shiftKey }` | a key press the viewer has no use for: combinations that are not text editing, function keys, and Escape when there is nothing left to close. An Escape less than 0.8 seconds after one that closed something here does not come: pressed once too often, it was not meant for the app. Neither does one that is held. `BrowserBack` and `BrowserForward` stand for the mouse's two side buttons and Alt with an arrow: the viewer does not go back by itself, the app does and sends `go` |
| `{ type: 'press' }` | a pointer went down in the frame: time to close open menus |
| `{ type: 'ask', what: 'compare' }` | the reader wants to choose an earlier capture |
| `{ type: 'ask', what: 'add', screen, pages }` | the reader wants pages nobody captured in the atlas. `pages`: their addresses as the app links to them, `screen`: the id of the screen they were found on. They come from the captured app: check them before you use them |

| to the viewer | |
|---|---|
| `{ type: 'look', theme: 'light' \| 'dark', tokens }` | the app's colours and fonts, as the answer to `listening` and whenever they change |
| `{ type: 'go', hash }` | an address, as `hash` gave it |
| `{ type: 'set', view?, device? }` | another view, or one device only; `device: null` for all. The screen that is shown stays the chosen one, also when its `hash` has not come yet |
| `{ type: 'do', act: 'find' }` | opens the search |

`tokens` may have `ground`, `panel`, `raised`, `field`, `line`, `lineStrong`, `ink`, `quiet`, `faint`, `route`,
`routeInk`, `on`, `warn`, `bad` (colours) and `font`, `mono` (font families). A value is written out: `var()` and
addresses are not taken, nor are `inherit`, `currentcolor` or a transparent colour, and whatever is missing stays the
viewer's own. `route` is the one accent:
the way somebody walked, and what is chosen; `on` is text on it. `quiet`, `faint`, `routeInk`, `warn` and `bad`
are used for text, so the viewer moves them towards `ink` if they cannot be read on `ground`, `panel`, `field` and `raised`
(4.5:1). `warn` marks what changed: if it has nearly the hue of `route`, the viewer turns it away, so that a chosen
screen and a changed one stay apart.

The viewer listens only to the page that shows it. The app should check that a message comes from its own
iframe's `contentWindow`. The other way round the viewer cannot know which app it is in and tells any page
around it the product, the branch and the address. So the server has to say who may frame it:
`Content-Security-Policy: frame-ancestors …`. `atlas view` allows only itself. A policy that limits scripts
needs `worker-src 'self'` too, or comparing takes about twice as long, and without the one inline script in
`index.html` the frame may flash.

Keys and clicks inside the frozen page of a screen ("Live page") reach neither the viewer nor the app, because no
script runs there.

## Keyboard

| | |
|---|---|
| `/` | search. Enter shows the screen on the map, Shift Enter opens it large |
| `1` to `4` | Map, Screens, Stories, Changes, unless a screen is chosen |
| `G` | in Screens: one screen or the sheet |
| `F` | on the map and the sheet: every page in its whole height, or its first window |
| Escape | one step back: a list or a field that is open, the choice on the map, a large screen to where it was opened, a view to the map |

| on the map | |
|---|---|
| Arrows | the nearest screen that way |
| Space or Enter | the chosen screen large |
| `1` to `9` | through one of its doors |
| `+`, `-`, `0` | closer, further away, all of it |

| on one screen | |
|---|---|
| Left, Right | the screen before, the next one |
| Up, Down, Page Up, Page Down, Home, End | along the page. Shift with Left or Right goes sideways where it is wider than the window |
| `1` to `9` | through one of its doors |
| Enter | through the one that was walked |
| `B` | the frames around the buttons |
| `A` | actual size |
| `L` | the live page |
| `D` | the same screen on the next device |
| `I` | what is known about it |
| Space | back to it on the map |

| on the sheet | |
|---|---|
| Arrows | which one is marked |
| Home, End | to the top, to the end |
| `+`, `-` | larger and smaller pictures |
| Enter | the marked one large |

| in Stories | |
|---|---|
| Left, Right | the step |
| Up, Down | the story |
| Space | play, pause |
| Enter | the step large |

| in Changes | |
|---|---|
| Arrows | the next line of the list |
| `N`, `P` | a screen after the next of its commits, after the one before; a shared part on the next screen that has it, on the one before |
| `F` | the other capture; held, only for as long |
| `M`, `L` | the frames, the areas left out |
| `D` | the next difference |
| `I` | what is known about it |
| Enter | the screen large |

In a list that is open, such as the areas of the map, the arrows, Home and End walk its rows and nothing else.

## How it is built

No dependency at run time. `src/shell.ts` holds the one view that is in front and says how a picture gets from one
to the next; the views are in `map/` and `views/` and know only `Ctx` (`src/ctx.ts`). The address is the state.

- **Look.** The colours are in `src/style.css`, once for each `data-theme`, with the controls every view uses
  (`.btn`, `.ib`, `.seg`, `.field`, `.panel`, `.pop`, `.item`, `.empty`, `.skel`). `src/controls.ts` builds them. What is
  chosen in a list has `--picked` and a bar at its left. `src/contrast.ts` keeps a host's colours readable. No
  `light-dark()`: the build would tie it to the system. Icons are in `src/icons.ts`, tips are `data-tip` and `data-key`.
- **Motion.** `src/motion.ts` has the times, the curves and the one question whether anything may move. Only
  `transform` and `opacity` change, nothing takes longer than 460 ms, nothing repeats at rest.
- **Pictures that fly.** A view says where it shows a screen (`pictureOf`). If the view that leaves and the one that
  comes both do, the shell carries the picture and the new view comes up over the old one, which stays until it is
  covered: there is never a frame without a view. Without a common picture they fade, in 140 ms.
- **A place that is late.** Walking fast, a view shows a screen before the address names it. `settle` writes it down;
  `Ctx` calls it before anything else is asked for.
- **What the capture does not say.** `src/complete.ts` adds the areas and devices that screens name and the atlas does
  not, so that a view need not ask. Nothing from an atlas is ever set as HTML.
