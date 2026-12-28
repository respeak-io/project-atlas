# project-atlas

Every screen of a web app on one map. A script opens the running app in a real browser, photographs each screen and
records which button leads where. The viewer shows the result: the map, user stories as routes through it, and what
changed since an earlier capture or commit.

![The map of a small app: its screens in areas, the arrows between them, and marks on those that changed](media/map.webp)

It needs Node 22 or newer, and git for everything that compares commits. No AI is involved in a capture. Writing the
config is a good job for a coding agent, and the package brings a skill for that.

## Start

```sh
npm install -D @respeak/project-atlas
npx atlas install            # the browser it captures in; on a fresh Linux: --with-deps
```

Mind the scope: `project-atlas` without it is somebody else's package.

Then write `atlas/atlas.config.mjs`: how the app starts, who uses it, on which devices, and the ways through it.
[docs/capture.md](docs/capture.md) has a complete example. Or let Claude Code do it:

```sh
npx atlas skill              # installs the skill, then ask: "Set up an atlas for this project"
```

## Commands

```sh
npx atlas capture                          # atlas/atlas.config.mjs → atlas/.out
npx atlas capture checkout                 # only the screens and journeys with this in their id
npx atlas view                             # the viewer, on this machine only
npx atlas steady                           # what differs although nothing changed
```

What changed:

```sh
npx atlas capture --since main             # what this branch changed; also a tag, a commit, "5 days ago"
npx atlas capture --since main --commits   # and which commit changed which screen
npx atlas capture --since main --known     # the same from earlier captures, in seconds
npx atlas compare <before>                 # which screens differ from another capture
npx atlas view --before <before>           # the same, side by side
```

`<before>` is the folder of an earlier capture. A capture replaces `atlas/.out`, so copy it first (`cp -r atlas/.out
atlas/.out-before`), or take the `atlas/.out-<commit>` that `--since` leaves.

`--since` captures the earlier state in a copy of the repository and leaves your checkout alone. `--known` starts
nothing: every capture is kept in a compressed history in the git folder, and it compares from there.
[docs/history.md](docs/history.md) has the details. Clock times, dates, random ids and QR codes are left out of
every comparison; for the rest see [What always differs](docs/capture.md#what-always-differs). A screen that differs
by 0.05 % of its pixels or less counts as the same. On a long page that can be a price, so the output names these
screens.

## What goes into git

Commit the config and put `atlas/.out*/` into `.gitignore`. A capture of 250 screens is over 100 MB, the next one
replaces most of it, and the pictures show whatever your test data and your admin pages show.

Capture an app of its own with made-up data, never production: journeys press real buttons.

## More

- [docs/capture.md](docs/capture.md): configs, journeys, every option
- [docs/history.md](docs/history.md): what a branch or the last days changed, and which commit did it
- [docs/format.md](docs/format.md): what an atlas is, for tools that read or write one
- [docs/viewer.md](docs/viewer.md): the viewer's address, and how another app shows it

[Episko](https://github.com/respeak-io/episko) shows a project's atlas in a tab of its own.

## Working on this repository

```sh
pnpm install
node src/cli.mjs install
pnpm build                   # the viewer
pnpm typecheck
pnpm test                    # captures a small app with Chromium, takes about five minutes
```

`src/engine/` is the capture, `src/cli.mjs` the commands, `viewer/` the static site that shows an atlas. The two halves
share only the format in `docs/format.md`.

## Licence

[MIT](LICENSE). The viewer's icons are from Lucide, see [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
