# The atlas format

An atlas is a folder. Whatever captures an app writes one, whatever shows it reads one, and neither
knows the other. `src/format.mjs` holds the types and the check; this page says what they mean.

```
atlas.json                  the index: everything a map needs, no pictures
screens/<id>/shot.webp      the browser's own screenshot, whole page, at the device's pixel ratio
                            (shot.png above 16383 pixels, which WebP cannot hold)
screens/<id>/thumb.webp     the same, small
screens/<id>/page.html      the frozen page: markup and CSS, no script. For a sandboxed iframe
screens/<id>/spots.json     every link and button on it, with its box and where it leads
assets/<sha>.<ext>          stylesheets, fonts, pictures, named by content
diff.json                   optional: this atlas against an earlier one (`atlas compare`)
commits/<sha>/<id>/         optional: pictures of screens at commits in between, named in diff.json
```

A capture may leave three more things there, which a viewer ignores: `steps.json`, its own record of who
walked where, `made.json`, what it was made from, and `failed/`, the last picture of every journey that broke off.

All paths in `atlas.json` are relative to it, with forward slashes.

## `atlas.json`

```jsonc
{
  "format": "atlas/2",
  "product": "Corner Shop", "locale": "en-GB",
  "capturedAt": "2026-12-22T21:36:55.671Z", "commit": "4f1c2e9a", "branch": "main",
  "devices": { "phone": { "label": "Phone", "width": 390, "height": 844, "touch": true } },
  "areas":   [{ "id": "guest", "name": "Guests", "blurb": "…" }],
  "actors":  { "guest": "Guest" },
  "screens": [{
    "id": "guest-start--phone",       // `<screen>--<device>`
    "screen": "guest-start", "device": "phone", "theme": "light",
    "area": "guest", "group": "Arriving", "title": "Your basket",
    "actor": "guest", "locale": "en-GB", "path": "/shops/corner/start",
    "journey": "guest-door",          // the journey that passed it; null when it was opened directly
    "n": 1,                           // its place among that journey's pictures, from 0; 0 without one
    "state": "dialog",                // optional, see below
    "size": { "w": 390, "h": 844 },   // CSS pixels. Every box below is in these
    "clipped": false,                 // longer than the capture allows
    "varies": [{ "x": 24, "y": 90, "w": 61, "h": 22 }],   // optional, see below
    "parts": [{ "key": "footer.site-foot", "name": "Footer", "x": 0, "y": 700, "w": 390, "h": 144 }],   // optional, see below
    "shot": "…", "thumb": "…", "page": "…", "spots": "…",
    "checks": { "violations": [], "unsure": [], "overflow": 0, "smallText": [], "headings": [] },
    "notes": []                       // console errors, failed requests
  }],
  "edges": [{
    "from": "guest-welcome--phone", "to": "guest-start--phone",
    "via": "click",                   // see below
    "step": true,
    "label": "Start shopping", "rect": { "x": 24, "y": 610, "w": 342, "h": 52 },
    "count": 1, "global": false
  }],
  "stories": [{
    "id": "first-order", "title": "Order for the first time", "who": "Guest", "goal": "…",
    "device": "phone", "steps": ["guest-welcome--phone", "guest-start--phone"], "draft": false
  }],
  "findings": [{
    "id": "pub1", "screens": ["landing--phone"], "title": "…",
    "severity": "major",              // blocker | major | minor | polish
    "status": "fixed",                // open | partly | fixed | wontfix
    "detail": "…"
  }],
  "failed": [{ "journey": "…", "device": "phone", "error": "…" }]
}
```

`page`, `checks`, `commit` and `branch` may be null. The order of `screens` is the order to show
them in.

`state` says what stands between the picture and the plain page at its address: `dialog` when a modal
dialog was open, `pressed` when something had been pressed there before. Left out for the plain page,
and wherever nobody knows.

`varies` are the parts of the picture that differ in every capture although nobody changed anything: a
clock, a date, a random id, a QR code. Whole numbers, inside the picture. Left out when there are none.
At most 2000. How they are found is in [capture.md](capture.md#what-always-differs).

`lines` are the lines of text with such a value in them, where there are other words beside it: `{ x, y, w, h, text,
look }`, with `…` for the value in `text`, and in `look` the colours and fonts. When two captures have the same line, it
was only moved by a value that is wider now. Left out when there are none, and in captures from before there were any.

`parts` are the regions a page has in common with others: header, footer, menu, side bar. `key` is the same
on every screen that shows the same one and tells it from others; `name` is for people. Whole numbers, inside
the picture; none lies inside another. `over: true`: something lies over some of it, such as a dialog or the veil
around one. An empty list when the page has none; left out in captures from before
there were parts, and with `parts: false`. A comparison needs them to say "the footer changed" once, and not on
every screen.

`window` is how high the window was when the picture was taken, if that is not the picture's own height (`size.h`).
Whoever draws `page` again needs it for everything that is sized by the window.

`checks` is what a machine can say about the page, or null. `violations` are broken rules of axe-core (WCAG 2.2 AA and
best practice): `{ id, impact, help, tags, count, nodes }`, with at most 6 `nodes`. `unsure` are those it could not decide:
`{ id, count }`. `overflow` is how many CSS pixels the page is wider than the window, `smallText` text under 12 px (at most
12 entries), `headings` the headings in their order.

### Edges

One edge per pair of screens. An edge never leaves its device.

- `via: "click"`: the capture pressed this element and arrived there. Certain. If the element opened a
  menu or a dialog that was not on the picture, what was pressed in there is not mentioned.
- `via: "link"`: an `<a href>` on the screen names the other's address. Certain about the address;
  when several screens share it (a dialog, an error state) it is the plainest one.
- `like: true`, optional, on a link: the address is not quite that screen's. It leads to a page of the
  same kind: another record (`/games/7` where `/games/3` was captured) or another query. An edge has it
  only when no link on the screen names the address exactly.
- `via: null`: the capture went from one to the other and nobody saw which element did it. `label`
  and `rect` are null.
- `step`: somebody walked it, in a journey. The skeleton of the product, few enough to draw at once.
- `global`: a link nobody walked that at least five screens, and two in five, of the area carry on this device (a menu,
  a footer). Drawn, these hide all others.

### `spots.json`

`[{ "kind": "link" | "button", "label": "…", "x", "y", "w", "h", "href": "/…" | null, "to": "<id>" | null }]`

`like: true` is optional and means the same as on an edge.

`to: null` is a door nobody has opened yet: a button without a recorded click, a link to a screen
that is not captured (the same page sorted another way, for instance), or a way out (`href` tells
which).

## `diff.json`

```jsonc
{
  "format": "atlas-diff/2",
  "before": { "capturedAt": "…", "commit": "…", "branch": "…" },
  "after":  { "capturedAt": "…", "commit": "…", "branch": "…" },
  "screens": [{ "id": "…", "state": "changed", "changed": 12.4,     // same | changed | new | removed
    "ignored": 2,                   // optional
    "parts": ["footer.site-foot"],  // optional: shared parts that differ on it, see `shared`
    "unreached": true,              // optional, only with `new`
    "by": [{ "commits": ["1fdde97a"] }] }],   // optional, see `commits`
  "unknown": ["…"],                 // optional
  "notes": ["…"],                   // optional
  "shared": [{                      // optional
    "key": "footer.site-foot", "name": "Footer", "device": "phone",
    "screens": ["…"], "changed": 8.1, "by": [{ "commits": ["1fdde97a"] }] }],
  "commits": [{ "sha": "1fdde97a", "subject": "…", "author": "…", "at": "2026-12-26T18:35:55+01:00" }]   // optional
}
```

`changed` is the share of pixels that differ, in percent; 100 for new and removed. Up to 0.05 a screen
is `same`.

What lies under a `varies` box of either capture does not count as different; the share is still one of
the whole picture. `ignored` says how many of these boxes the two captures really differ in, boxes that
overlap counted as one. Left out when it is none. `src/differ.mjs` is the one place that measures this,
for the command line and for a viewer that compares by itself ([viewer.md](viewer.md)).

`unreached` marks a new screen whose journey breaks off in the earlier capture, when both were made with the same
config (`atlas capture --since`). Mostly it was not there yet; it may also have been reached another way.

`shared` lists the parts (header, footer, menu) that differ on several screens, once for each device, with
the screens that show the difference, first those where nothing lies over the part. `changed` is the largest share of the part's own pixels that differ
there. Such a part does not make a screen `changed`: `changed` and `state` of a screen are about the rest of
it, also when the part has grown and moved everything below. A part that differs on a single screen, or on few
of those that have it, counts as that screen's own. So it does on a screen where it differs more than twice as
much as usual; `shared` leaves that screen out. Where one of the two captures has no `parts` for a screen, the
whole picture is compared.

`commits` are the commits between the two captures, the oldest first, when somebody looked which one changed
what (`atlas capture --since <commit> --commits`). `by` then says it for a screen or a shared part, one entry for each change. An
entry with several commits means one of these: there is no capture in between. Left out when unknown.

For a screen an entry also has `was` and `now`: how it looked right before and right after. Each is
`{ shot, thumb, size, varies, lines, parts }` as in `atlas.json`, with paths seen from the folder `diff.json` is in, or null
where the screen could not be reached. The pictures lie in `commits/<sha>/<screen>/` and go when the next comparison is
written.

`unknown` lists screens that are in neither of these states because their journey broke off in one of
the two captures: missing there, or perhaps still the earlier picture. After `--known` also those nobody captured again
since the earlier state.

`notes` are sentences about what the two states are, when they are not quite what was asked for: a commit nobody
captured, for example. Optional.

## Versions

A reader refuses a `format` it does not know. A field may be added without a new number, never
renamed, removed or given another meaning.
