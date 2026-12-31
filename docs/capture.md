# Capturing an app

A config says what the app looks like from outside: who uses it, on which devices, and the ways
through it. `atlas capture` walks those ways in a real browser and writes an atlas
([format.md](format.md)).

```sh
atlas capture                       # atlas/atlas.config.mjs → atlas/.out
atlas capture login                 # only journeys and screens with "login" in their id
atlas capture --config x.mjs --out shots --workers 3
```

A filtered run also finds the journey that passed a screen last time, so `atlas capture guest-start`
works without knowing the journey's name. All other screens stay, with their doors (the links and
buttons on a picture) and their steps (those a journey pressed). A full
run replaces the atlas and removes what the config no longer has. Screens of a journey that broke off
stay from the earlier capture.

## A config

```js
export default {
  product: 'Corner Shop',
  locale: 'de-DE',
  timezone: 'Europe/Berlin',

  async start({ freePort, startServer }) {
    const port = await freePort()
    const url = `http://127.0.0.1:${port}`
    await startServer(`pnpm exec vite --port ${port} --strictPort --host 127.0.0.1`, { url })
    return url
  },

  devices: {
    desktop: { label: 'Desktop', width: 1440, height: 900 },
    phone: { label: 'Phone', width: 390, height: 844, touch: true },
  },
  areas: [{ id: 'guest', name: 'Guests', blurb: 'From the shop window to the order.' }],
  actors: {
    guest: 'Guest',
    owner: { label: 'Owner', context: async (world) => ({ storageState: await signIn(world) }) },
  },

  screens: [
    { id: 'imprint', area: 'guest', group: 'Legal', title: 'Imprint', path: '/imprint' },
  ],
  journeys: [{
    id: 'first-order', area: 'guest', group: 'Arriving', actor: 'guest', on: ['phone'],
    run: async ({ page, go, shot }) => {
      await go('/shops/corner')
      await shot('welcome', 'Welcome')
      await page.getByRole('link', { name: 'Start shopping' }).click()
      await shot('basket', 'Your basket')
    },
  }],
}
```

### Start your own server

Do not point `base` at the port your development server usually has. If another git worktree is
running there, its app is photographed and nothing tells you. Let `start()` run a server of its own:

- `freePort()` gives the first port from 47600 on that nobody uses, so addresses and QR codes on the
  pictures are usually the same in the next capture. Another capture running now gets another one.
- `startServer(command, { url, cwd, env, seconds })` runs the command in `cwd` (default: the folder
  you started `atlas` in), waits until `url` answers
  (at most `seconds`, default 120) and stops it after the run. It refuses if something answers there
  already. If the server ends in the middle of a run, the run says so with the server's last words and stops. The server has to listen on the address in `url`: Vite alone may take only `::1`, hence
  `--host 127.0.0.1` above.
- `start()` returns the address. Without `start()`, `base` has to be the address of a running app.

Vite 8 refuses a second development server for one project folder. If yours may be running, build the
app and start `vite preview` instead. That is closer to what people see anyway.

### Accounts and test data

`setup(world)` runs once, before the first page. `world.request` is Playwright's [`request`](https://playwright.dev/docs/api/class-apirequest),
so calls to the app need a context first:

```js
async setup(world) {
  const api = await world.request.newContext({ baseURL: world.base })
  const res = await api.post('/login', { form: { email: 'owner@example.test', password: 'test' } })
  if (!res.ok()) throw new Error(`login: ${res.status()}`)
  await api.post('/api/shops', { data: { name: 'Corner Shop' } })
  return { owner: await api.storageState() }        // world.data
},
actors: {
  owner: { label: 'Owner', context: (world) => ({ storageState: world.data.owner }) },
},
```

`context` may return any option of Playwright's `browser.newContext`. For an account that only some
journeys need, use `world.once('second-owner', async () => …)`: it is made once, when first asked for.

## Screens and journeys

A **screen** is opened by its address: `{ id, area, group, title, path }`, and if needed `actor`,
`on`, `from`, `fold`, `still`, `wait`, `maxHeight` (as for `shot` below) and `setup({ page, go, open, world, device })` for the clicks that lead to a state
without an address. `path` may be a function of `world`.

A **journey** is a script with several pictures. `run` gets:

| | |
|---|---|
| `page` | Playwright's page, signed in as the journey's `actor` |
| `go(path, page?)` | opens an address of the app |
| `shot(id, title, options?)` | takes a picture. The id becomes `<id>--<device>` |
| `open(actor?, device?)` | a second person, or a second device, in a browser of their own |
| `world` | `base`, `browser`, Playwright's `request`, `data` (what `setup()` returned), `once(key, make)` |
| `device` | the id of the device this run is for |

Both may have `on` (devices, default all), `theme` (`'dark'`), `locale`, `clock` and `stubs`. A
journey may list its picture ids in `shots`, so that a filter finds them before the first run.

Options of `shot`:

| | |
|---|---|
| `page` | another page: from `open()`, or a new tab |
| `from` | the screen this one is reached from, if not the last picture of the same page. A list, or `null` for none |
| `fold` | only the window, not the whole page. For dialogs and full-height pages |
| `still` | take the page where it stands. Otherwise it is scrolled through once, which loads lazy pictures, and then to its top, or a header that sticks would lie across the middle |
| `wait` | milliseconds to wait at the end, default 150 |
| `actor` | who is signed in on this picture. Say it on every picture after a sign-in: links lead to the screen of the same person, so a member's Home link would otherwise lead to the visitor's |
| `maxHeight`, `area`, `group`, `theme` | for this picture only |

If a journey passes a screen it already has, the first picture stays and the way goes on from it. A
screen that several journeys pass belongs to the one that comes first in the config (journeys before
screens), and so does its place on the map. If the state is a different one, give it its own id.
Ids that differ only in upper and lower case are refused.

## Clicks become edges

Between two pictures the capture listens to what is pressed. If the element is on the first picture,
its box and label become the edge. Nothing has to be written for this, but some rules help:

- The door is the **last** thing pressed, if it was on the picture. Turning a tab and then pressing
  "Save" gives "Save".
- If the last thing was not on the picture but came up through the press before it, that press is the
  door: opening a menu and choosing an entry gives the menu's button. Moving the mouse in between ends
  this, because what appears then may be there only under the mouse.
- Filling in fields on the next page before its picture is taken does no harm. On the *same* address it
  does: photograph the form empty first, or right after it opened.
- In all other cases the step has no box, and the end of the run says so with what was pressed last: something
  that is no link or button, sits in an `<iframe>` or a shadow root, or only shows under the mouse; a keyboard
  shortcut; nothing at all; or the address had changed since the picture.
- Enter in a form counts as its submit button. A click inside a button counts as the button. An
  element drawn anew since the picture is recognised by its label.
- After `go()`, `page.goto()`, `goBack()`, `goForward()` or `reload()` there is no step, whatever is
  pressed afterwards: nobody walks there from the last picture. Say `from` if they do.
- Every page has its own last picture. A new tab continues from the page that opened it. A page from
  `open()` starts fresh; use `from` if it belongs to the story. To get hold of a tab a link opens:
  `const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])`, then
  `shot(id, title, { page: tab })`.
- With `from`, the last button pressed is looked up on that screen by its label, if it was pressed at
  that screen's address. If exactly one matches, the edge gets its box.

## All options

| | |
|---|---|
| `product`, `areas`, `devices` | required. A device has `label`, `width`, `height`, `touch`, `scale` (pixels per CSS pixel, default 2: sharp on a dense display, about three times the disk space of 1) and `context` (more Playwright context options) |
| `actors` | a name, or `{ label, context(world, info) }` with Playwright context options |
| `locale` | the language of the browser, for example `de-DE`, default `en-US` |
| `timezone` | for example `Europe/Berlin`. Default: the machine's own, so two machines may give different pictures |
| `screens`, `journeys` | see above |
| `start`, `base` | see above |
| `stop()` | after every run, also one that failed: ends what `start()` began without `startServer` |
| `workers` | how many journeys run at the same time, default 6. `1` when they share data. `--workers` wins over it |
| `setup(world)` | before the first page, for example test data. What it returns is `world.data` |
| `prepare(page, info)` | for every new page before it goes anywhere. `info` has `actor`, `device`, `theme`, `locale`, `world` |
| `ready(page)` | waits for what the engine cannot know, such as skeletons |
| `broken` | a selector, or a function of the page: this page has crashed. It is tried three times and never kept. A blank page counts as crashed |
| `retries` | how often to repeat a journey that failed in another way, default 0 |
| `expectedFailures` | patterns or texts for notes that are fine, for example `/^\/api\/refresh$/`. Also for a page that is meant to answer with an error, such as your 404 page |
| `ignoreRequests` | requests no picture waits for: parts of the address, or patterns for its path, for example `['/api/poll']` |
| `clock` | the time every page starts at. It keeps running from there. The server still has the real time |
| `stubs` | `{ '**/api/plan': { name: 'Pro' } }`: made-up answers as JSON, `{ status, body, contentType, headers }`, or a function of Playwright's route |
| `strip` | selectors to hide, such as a development toolbar, or confetti that hangs still (below) |
| `varies` | selectors of what differs in every capture, or `false` to compare everything, see [What always differs](#what-always-differs) |
| `parts` | what several screens share and has no landmark of its own: `{ 'Top bar': '.app-bar' }`, or `false` for no parts at all, see [Header, footer, menu](#header-footer-menu) |
| `history` | how `--since` captures earlier commits: `{ install, copy, paths }`, and what is kept of each capture: `{ keep, limit }`, see [history.md](history.md) |
| `grow` | panels that scroll inside the page. The window grows until they show everything. Default: any that are at least half as tall as the window. `true` for all, `false` for none, or a selector |
| `maxHeight` | the longest picture in CSS pixels, default 7900. Longer pages are cut, and the end of the run names them. Above 16383 real pixels (8191 at `scale` 2) a picture is stored as PNG, which is several times larger |
| `audit` | `false` to leave out the accessibility check (axe-core, WCAG 2.2 AA) |
| `origins` | other addresses of the same app, so that links to them count |
| `timeout` | for every Playwright action, default 15000 ms |
| `stories`, `findings` | as in format.md. Ids may leave out the device. Without them, those already in the atlas stay |

An option the engine does not know is reported and otherwise ignored.

## When a page is ready

No request for 300 ms, fonts and pictures loaded, `ready()` done, animations that end have ended. Every
page is told that its visitor prefers reduced motion, so many apps show the end of an animation at once.

A bar fixed to the window's lower edge is moved to the end of a whole-page picture, where it would
otherwise lie across the middle. Not while a dialog covers the page; use `fold` for those.

Event streams do not count, nor does the same request from its fourth time on, so a poll holds nothing
up. For the rest a picture has 8 seconds of waiting in all. Then it is taken anyway and the screen gets
a note: `still loading: /path`, or `never quiet: /path` when one request follows the other. A request
that stayed open that long is given 3 seconds on later pictures. What always stays open belongs in
`ignoreRequests`.

## What always differs

A clock, "5 minutes ago", a random id: some things are different in every capture although nobody
changed the app. The capture notes where they are, and a comparison leaves these places out. You do not
have to declare the usual ones:

- clock times with minutes: `12:47`, `12:47:03`, `9:05 PM`, `12.47 Uhr`, and `12.47` where the `locale` writes it
  with a dot (Danish, Finnish, Indonesian)
- dates, in the config's `locale`, in English and as `2026-12-24`, with the time behind them:
  `24.12.2026, 13:00`, `24. Dezember`, `Dec 24`
- times that have passed, in the `locale`, English and German: `5 min ago`, `just now`, `gerade eben`
- ids of 8 or more letters and digits in turn, longer ones also with `-` and `_`, and UUIDs
- addresses on the test server: `http://127.0.0.1:47600/…`
- `<time>` and `<relative-time>` as they are, form fields and closed dropdowns that show any of the above, and
  QR codes: a square picture whose name, class, id or address says QR

A box covers only these words, not the element around them. Whatever it covers, no change is seen
there, so the rules say no when they are not sure:

- Full quarters of an hour alone (`18:00`, `9:45`) are mostly opening hours and stay. So do `9:41`
  without AM or PM where the `locale` writes `09:41`, dates of other years than the last, this and the next,
  and "in 5 minutes".
- `16:10`, `18/18`, `1.2.3`, `12.50`, `1920x1080px`, `2h30m15s`, `covid19test`, `RTX4070Ti` are no times, dates
  or ids.
- What cannot be told apart is taken for the usual thing: a score of `11:13` counts as a time, a product
  number like `B08N5WRWNW` as an id.

It is enough if one of the two captures has the box, so a value that is missed now and then does no harm. An
atlas from before you declared something can still be compared with a new one. Three things are missed often
enough to notice, and belong in `varies`:

- Short random ids. Some look like a word with a number (`kfmwq482`) and are left alone in both captures: about
  one in ten with ten characters of both cases and digits, one in seven with eight small letters and digits, one
  in three with eight capitals and `2` to `7`. UUIDs, nanoid's 21 characters and long hexadecimal ids are found
  practically always.
- Times written with words, such as `12時47分`, and dates in another calendar than the Gregorian.
- What is on a screen with more than 2000 such places. The end of the run names the screen.

A screen counts as the same when 0.05 % of its pixels or less differ. On a long page that can be a changed number,
so every comparison names these screens.

For everything else there are two ways:

```js
varies: ['.game-code', '[data-testid=visitor]'],   // in the config
```

```html
<p data-atlas-varies>Visitor 4711</p>              <!-- in the app itself -->
```

These cover the whole element, or its content when it has no area of its own. A selector the browser does not
understand, or that covers nothing on any screen in a full run, is named at the end of the run and stops nothing. `varies: false` switches all of it off, the
rules too.

### `atlas steady`

```sh
atlas steady                        # the whole app a second time
atlas steady login                  # only these journeys and screens
```

captures the unchanged app again, into a folder of its own that is gone afterwards, and compares. For every
screen that still differs it names the elements by a selector, with both texts, the most frequent first. It
changes neither the atlas nor the config. It ends with 0 when all screens are the same, with 1 when something
differs or a journey broke off. If files of the project were changed after the capture, it says so and
does nothing. It cannot see what was deleted, or changed on a server elsewhere.

Before you put a selector into `varies`, see whether the test data can be the same every time. That is better:
it hides nothing.

- A name or an order that is random in the seed: give it fixed names, and rows made in the same moment
  distinct times to sort by.
- The words beside a time, a date or an id move with its width: `running until 12:47. What you enter …`. A line in
  which nothing else is different, neither a word nor a colour, counts as the same. What is not text still counts, for
  example an icon behind it, and so does a word that no longer fits on the line, or the columns of a table. Digits of
  equal width (`font-variant-numeric: tabular-nums`) help, or `varies` for the whole line.
- "The same text" means that something moved, or a picture was not there yet.

## Header, footer, menu

A new link in the footer changes every screen of an app, but it is one change. So the capture notes where these
regions are, and a comparison looks at each of them on its own: `Footer, on 47 screens`, and the 47 screens stay
the same. A header that has grown does not count as a change of everything below it.

They are found by the landmarks of the page: `header`, `footer`, `nav`, `aside`, and the roles `banner`,
`contentinfo`, `navigation` and `complementary`. Only the outermost counts, so a menu in the header belongs to the
header. Not taken are those of an article, a card, a list or a dialog, a heading or a row of tabs inside `main`,
and what covers nearly the whole page.

If your app has none of these, name them:

```js
parts: { 'Top bar': '.app-bar', 'Menu': '#sidebar' },   // in the config: the name, and a selector
```

A selector the browser does not understand, or a name that is found on no screen in a full run, is said at the end of the
run and stops nothing. The name also tells the part from others, so keep it: under a new name it is a new part.

- For the landmarks that is the tag with its id or its first three classes. Classes that a build makes anew, that say how
  something looks (`bg-white`) or how it is right now (`is-open`, `scrolled`) are left out. If the only header of a
  screen has another class than before, it is still compared with the header.
- A part that differs on one screen only, or on less than half of the screens that have it, counts as a change of
  these screens: a number on the bell, a menu entry that is marked. So it does where a part changed everywhere and
  differs on one screen more than twice as much as usual: every header has a new link, and one also says that the
  session has expired.
- `varies` works inside parts too.
- A part is shown on a screen where nothing lies over it, no dialog and no message, if there is one among those it
  differs on.
- Both captures need parts. With an atlas from before there were any, whole pictures are compared, and so they are for
  a screen that has no part at all in one of the two.
- What a comparison cannot tell: a bar at the lower edge that grew and now covers more of a picture taken with
  `fold`, a menu at the side that got wider and pushed the page over, and an open dialog when the header grew: around
  its edges some of the page behind it counts as different. The same goes for what a fixed header covers or
  uncovers when its height changes. These count as changes of the screen.
- What a comparison does not tell: when a part changed on half of its screens or more, a second, smaller change in it
  on a single screen. That also goes for what lies over the part, for example a toast over the footer that says
  something else than before. Look at these screens yourself when a header or footer changed.
- A part that is one row of plain colour higher counts as the same.

## When nothing went wrong

Exit code 0 says that every journey got to its end, not that the atlas is right. Read the lines with
`!` at the end of the run: steps whose button was lost, stories with a gap between two screens, pages
that were cut, pages the server answered with an error. Then look at some pictures in `.out/screens/*/shot.webp`.

`atlas steady` tells whether a second capture gives the same pictures, see above.

## When something goes wrong

- A journey that breaks off is listed in `failed`. Its pictures up to that point are kept, the later
  ones stay from the earlier capture, and what the page looked like is in `failed/` in the output
  folder. The command ends with 1. `atlas compare` lists its screens as not known instead of removed
  or the same.
- New files are collected in `.atlas-next/` and moved into place at the end, `atlas.json` last. If you stop
  a capture with Ctrl+C, the earlier atlas is unchanged. Nothing of the stopped run is kept. Only while
  the files are moving, which takes a moment, it is too late to stop, and the command says so.
- `steps.json` in the output folder is the engine's own memory of who walked where. A filtered run
  needs it.

## Limits

What always differs is not looked for inside frames and shadow roots, nor in text that CSS writes
(`::before`). Name the frame or the element around it in `varies`.

Shadow DOM is in the picture, but not in the frozen page and not among the doors. A panel scrolled
inside the page is right in the picture; the frozen page only notes the position
(`data-atlas-scroll`), because without a script nothing can scroll it.
