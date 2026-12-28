# What a stretch of commits did to the screens

```sh
atlas capture --since main                  # what this branch changed, uncommitted work included
atlas capture --since "5 days ago"
atlas capture --since v1.2 --to v1.3        # between two other commits
atlas capture --since main --commits        # and which commit changed what
atlas capture --since main --known          # the same from earlier captures, in seconds
atlas history                               # which commits have been captured
```

It captures the earlier state, compares it with the later one, and prints what changed: first the parts
that many screens share, such as a footer, each of them once, then the screens. A screen that differs by 0.05 %
of its pixels or less counts as the same, and is named. The last line says how to look at both side by side.

`--since` and `--to` take a commit, a branch or a tag, `--since` also a date: `2026-12-20` means the last
commit before that day. Without `--to` the later state is this checkout as it is. If the earlier one has
commits that the later one does not have, the comparison starts where the two parted, and says so.
`--since main` on a branch therefore shows the work of the branch, and nothing that happened on `main`
meanwhile. `--since` always captures every screen, so it takes no filter.

## Where the captures are

| | |
|---|---|
| `atlas/.out` | this checkout. Used as it is when it is a full capture and nothing changed since |
| `atlas/.out-1fdde97a` | another commit, named by the first 8 characters of its id. Stays, and is used again as long as the config and the package are the same |
| `diff.json` in the later one | the comparison, see [format.md](format.md#diffjson) |

Each is an atlas like any other, about as large as `.out`. Delete the ones you no longer need, and have
`atlas/.out*/` in `.gitignore`.

An earlier commit is captured in a copy of the repository in the system's temp folder, which is removed at
the end. Your checkout, branches, worktrees and stash are not touched. This checkout is captured first, and once
that is done you can go on working in it. If a run is ended the hard way, the next one removes what is left of it.

## The copy

- **The config is the one of today.** Its folder is copied over the one of the earlier commit, which may
  have none. So the config needs a folder of its own with nothing of the app in it, and a `start()` that works
  for both states: a fixed `base` would show the same app twice. What it imports from outside that folder is the earlier version.
- **A screen that did not exist yet** is captured all the same: usually as the app's "not found" page, and
  then the comparison says "changed". If its journey breaks off there, the screen is new, with the remark that it
  may also have been reached another way. A renamed button does that to every screen behind it.
- **Packages** are installed in the copy, by the lockfile nearest to the config: with pnpm, npm, yarn or bun.
  The search for commits installs again only when a lockfile changed, or for each commit when the project runs something
  of its own while installing (`postinstall` and the like, or `history.install`). With npm only these scripts
  run again then, not the whole `npm ci`.
- **Commands** run in the same folder of the copy as the one you started `atlas` in.
- Submodules are not checked out.

What a project needs beyond that goes into the config:

```js
history: {
  install: ['pnpm install --frozen-lockfile', 'pnpm build:packages'],
  copy: ['.env', 'packages/web/.env.local'],
  paths: ['packages/web', 'packages/ui', 'pnpm-lock.yaml'],
},
```

| | |
|---|---|
| `install` | the commands to run in the copy, one or a list. `false` for none |
| `copy` | files and folders git does not know and the app needs. They are copied from your checkout and are gone with the copy |
| `paths` | only commits that touch one of these can have changed a screen. The others are left out, which saves captures. A path that is missing here puts its change on the wrong commit |

`copy` and `paths` are seen from the top folder of the repository. When a file in `copy` changes, captures made before
count as out of date. Folders in it do not, because the app may write to them.

If an earlier state writes to the same database as your own app, it does so with older code. Give it one of its
own, as for every capture.

## From the captures there have been

Every `atlas capture` adds to a history, also when it only took a few screens. `--known` answers from it and never starts
the app. The two states are put together from what was seen last of each screen up to the two commits.

It is only as exact as the captures are close together. A change between two captures that are four commits apart is
"one of these 4 commits". `--commits` without `--known` looks for the exact one, and what it captures goes into the
history as well. If the commit you name was not captured, the nearest earlier one is used, or else the first one after
it. The output says so, and so does the viewer.

So capture the screens you touched right after each commit: `atlas capture shop checkout`. A screen nobody captured since
the earlier state is "not known" and not "the same", and the output names the ones that were not in the last captures.

Work that is captured first and committed afterwards counts for that commit, if the commit holds exactly the files that
were changed then. As long as it is not committed, only a capture of this checkout as it is right now counts, and none of
another worktree. Untracked files do not keep a capture from its commit, but they are named when some captures had them
and others not. After a rebase or a squash a capture is still found when the commit holds the same files as before.

If `main` was merged into the branch, the earlier state is `main` at the merged commit, from the captures made on `main`.
Captures of the branch from before the merge are compared with the point where the two parted, so no commit of the branch
is named for what `main` changed. A config, an
engine or a file of `history.copy` that changed between two captures is named too, with the two commits.

The history is in the repository's git folder (`.git/atlas/`), so all worktrees share it, it is never committed, and it
is on this machine only. It holds the frozen page of each screen and no picture, and whatever stayed the same once.
A project with 77 screens takes about 2 MB for the first capture and little for each one after it. The pictures are drawn
from the pages when they are needed, on both sides in the same way. A page that does not look like its own picture when
it is drawn (the rare one that only stands with its scripts running) gets a small picture in addition.

| | |
|---|---|
| `atlas history` | the captures, with their commits and the space they take |
| `atlas history --pin <commit>` | never clear this one away. `--unpin` takes it back |
| `history: { limit: 100 }` | megabytes. Above it the oldest captures go, but none that is pinned, and none since the last full one of a checkout |
| `history: { keep: false }` | keep nothing |

`--known` writes to `atlas/.out-changes` and `atlas/.out-changes-before`, and replaces them the next time. The drawn
pictures are kept in the system's temp folder, up to 300 MB.

## Which commit changed what

`--commits` looks for the commit of every screen that is changed, new or removed, and of every shared part. It
goes along the first parents: on a main branch that is one commit for each merged pull request, on a feature
branch every commit.

It halves. If a screen looks the same at two commits, nothing between them is looked at. If it differs, the
commit in the middle is captured, until only one is left. All screens are searched together, a commit is
captured at most once, and only with the journeys that are needed. One change among 100 commits takes about
7 captures. The line after each says how many may still follow.

- A screen that changed several times gets all these commits. A change that was taken back is only found by
  chance, because the screen looks the same before and after it.
- Each change is kept with the picture before and after it, so the viewer shows what a commit did to a screen, also when
  ten others changed it later. Only for shared parts there is none: they are shown from the first state to the last.
- A commit that does not start, or where the journey breaks off, is stepped over. If the change happened next to
  it, the answer names all commits it can have been. For a screen that is new, a break is told from "not there yet" only
  when the journey also misses a screen it had at the start.
- On a branch that took in its base, a change of the base that was undone afterwards is printed as "No commit found".
- What is not committed yet is printed as such. `diff.json` has no place for it, so there the screen has no
  commit.
- A screen that shows what other journeys have written may look different when only some journeys run, and may
  get the wrong commit. `atlas steady` finds such screens when it runs with a filter.

You can stop with Ctrl+C at any time. Captures that are finished stay, and so do the commits of the screens the
search was done with.
