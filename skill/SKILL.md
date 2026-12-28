---
name: project-atlas
description: >-
  Sets up, updates and reads a project's atlas: pictures of every screen of its web app, captured from the
  running app, as a map, as user stories and as a comparison of two versions. Use it when somebody wants to see
  all screens or pages of an app at once, needs a sitemap, screen map, user flows or user journeys with real
  screenshots, asks what a branch, worktree, redesign or pull request changed visually (before and after, visual
  diff) or which commit changed a screen, or mentions "atlas", atlas.config.mjs or `atlas capture`, also when no
  tool is named. German: "Atlas anlegen", "alle Screens / Seiten zeigen", "Übersicht aller Ansichten", "User
  Stories mit Screenshots", "Screenshots der ganzen App", "was hat sich optisch geändert",
  "Vorher-Nachher-Vergleich", "zwei Worktrees vergleichen", "welcher Commit hat diese Seite geändert", "Atlas
  aktualisieren". Not for one screenshot of one page, and not for end-to-end tests.
---

# project-atlas

`atlas capture` opens the app in a real browser, walks the ways a config describes, photographs each screen and
records which button leads where, without any AI. You write the config and the stories, and you judge the result.

## Find the command and its manual

1. `node_modules/.bin/atlas` in the project (`pnpm exec atlas`, `npx --no-install atlas`).
2. A global `atlas`. Run `atlas --help` and see that it speaks of captures: other tools have that name.
3. Neither: ask whether you may add it to the project, then `pnpm add -D @respeak/project-atlas` (or `npm i -D`).
   Mind the scope: `project-atlas` and `atlas` on npm are other people's packages.

`atlas install` downloads the browser: once per machine, and again when a capture says that it is missing.

The manual is `docs/capture.md` in the package (`node_modules/@respeak/project-atlas/docs/`, or the same under
`npm root -g`). Read it whole before you write a config: it has every option and says how clicks become arrows.

## Which job is it?

- No `atlas/atlas.config.mjs`: set up.
- A config, and the app has changed since: update.
- "What did this branch, this week or this release change?", "which commit changed this screen?": look back.
- "What changed?" between two folders or worktrees: compare.
- Only a question about the app: read `atlas/.out/atlas.json` (`docs/format.md` explains it) and look at the
  pictures it names.

## Set up

### 1. Read before you write

Find out from the code how the app starts, where its data comes from, how one signs in, and which roles there
are. Look for an end-to-end test setup first (Playwright or Cypress config, a script like `e2e-server`): it has
solved the server, the test data and the accounts, and usually has selectors to copy. Then list the routes, and
write down who does what on them.

### 2. A server of its own, with throwaway data

Let `start()` run the app on `freePort()`. The usual development port may belong to another worktree, and you
would photograph that one without noticing. The data has to be made for this: in memory, a temporary database, a
seed. Never production or staging, not even to read: journeys press real buttons, and the pictures show real
people. If the only database you can find is a shared one, stop and ask. Do not open `.env` files to find out;
ask for what is missing.

Seed fixed names, dates and ids where the seed allows it, so that later comparisons show only real changes.

### 3. One journey first

Write devices (usually one desktop and one phone), areas (3 to 6, named as the product speaks), actors, and a
single short journey through the sign-in. Capture it and look at the pictures. Server, account and data problems
show here in seconds; with twenty journeys they show twenty times.

### 4. The other journeys

A journey follows what one person does, from where they come in to where they are done. Prefer it to a list of
addresses: only journeys give the map its arrows. Use `screens` for pages nobody walks to in a story, such as
the imprint. Include what a tester would look at: the empty list, the error, the open dialog, the state after
saving.

Write to avoid the usual detours:

- **A lost button.** The last thing pressed becomes the arrow. In a form that opened without a new address (a
  dialog, the next step of a wizard) a field you filled in counts too, and the arrow has no button. Photograph
  the form right after it opened, then fill it in and submit it. The run does not always report this, so look in
  `atlas.json` for edges with `"step": true` and `"via": null`.
- **A click before the page listens.** The button is there, its script is not, and nothing happens. The capture
  then stores the old state under the new title and reports success. So wait after each click for something only
  the next state has, `await page.getByRole('heading', { name: 'Saved', exact: true }).waitFor()`, and then
  `shot`: now it fails loudly. Without `exact`, "Anna" also matches "Anna was added" on the page before. If the
  click itself is too early, take a picture first, which waits for the page, or wait for a sign that it is awake.
- **A new tab.** `page` stays where it was. Take the tab from `page.waitForEvent('popup')` and pass it to
  `shot` as `page`.
- **A sign-in in the middle.** Pictures keep the journey's `actor`. Give each `shot` after the sign-in the
  person who is signed in now, `{ actor: 'member' }`, or the menu links of that person's pages lead to the
  signed-out screens.
- **Two journeys, one screen.** The first journey in the config owns the picture. Use the same id if it is the
  same state, another id if it is not (list empty, list full).
- **Confetti and the like.** Reduced motion can freeze it in mid-air. Hide it with `strip`.
- **Long pages** are cut at `maxHeight`. Give a page more only if somebody needs to see its end.
- **Shared data.** Journeys run at the same time against one server, and each runs once per device. The phone run
  may delete the record the desktop run is about to open, and a list shows whatever the others have added so
  far. Give each journey and device its own record (`run` gets `device`) or its own account. If that is not
  possible, `workers: 1` in the config runs them one after the other, in the same order every time.

### 5. Capture, read, look, correct

After `atlas capture`:

1. Read every line with `!` and `✗`. Exit code 0 only says that the journeys reached their end. The manual says
   what each line means.
2. Look at the pictures yourself (`atlas/.out/screens/<id>/thumb.webp`, `shot.webp` for detail): a sign-in page
   where a list should be, spinners, error pages, two ids with the same picture, dialogs that are cut off.
3. Correct the config, and repeat only what you changed: `atlas capture <part of an id>`.
4. At the end, one full run. It removes what the config no longer has.
5. `atlas steady`: it captures the unchanged app once more and names what differs all the same. Otherwise every
   later comparison reports it. See below for what to do with the answer.

`failed/` in the output shows what a broken journey last saw. If lines with `!` stay, tell the user which and why.

## Stories

A story is one person reaching one goal, told by screens that are already in the atlas. Choose 3 to 8: what the
product is for, what brings its owner money or trouble, what a new person does first. Ask yourself what somebody
would demonstrate to a colleague. Do not make one per page or per journey.

They go into `stories` in the config, or into `atlas/stories.json`, which the config takes in with
`import stories from './stories.json' with { type: 'json' }`. Fields are in `docs/format.md`. Write title and goal
in the language of the app's users, from their side ("Add a new member", and not "Test POST /members"). Steps
are screens of one device, in the order they are walked. Then capture once more, any filter will do: only a
capture takes stories in and says where two steps have nothing between them (`! story`).

Give each `draft: true`. Only a person who knows the product can say that a story is right. Remove the mark when
the user has confirmed that story, never on your own.

## Update

1. `commit` in `atlas/.out/atlas.json` is what the atlas shows. `git diff --stat <commit>` lists what changed
   since, uncommitted work included; `git status` shows new files. Is the commit gone after a rebase, or null?
   Then go by `capturedAt`.
2. Go from files to screens: a route or view to its screens, a shared component or stylesheet to everything that
   uses it. With a changed layout, theme or navigation do a full run.
3. New screens: add them to the journey that would pass them. Removed ones: take them out of the config and the
   stories. A changed label can break a selector.
4. `atlas capture <filter…>` with everything you found, then read and look as above. If a screen left the config,
   do a full run. Do not stop halfway: a filtered run writes the current commit into the atlas, and the next
   update will believe that all of it is from there. No `.out` (a fresh clone)? Then run everything.
5. Tell the user what is new, what is gone, and which stories no longer hold.

## Look back

Right after a commit, capture the screens you changed: `atlas capture <filter…>`. Every capture goes into a local
history, and `atlas capture --since main --known` tells from it in seconds which commit changed which screen, or
names several where nobody captured in between. Try that first; it starts nothing.

Without `--known` (`main` can be a tag, a commit, "5 days ago") it captures the earlier commit in a copy of the
repository. Prefer it to stashing, switching branches or a worktree. `--commits` also finds the commit of each change
with several more captures, so only when somebody asks. If the earlier state does not start, it usually lacks a file
git does not know: name it in `history.copy`, but ask before you copy an `.env`. Then look as under Compare. A shared
part ("Footer changed on 47 screens") is one change. The manual is `docs/history.md`.

## Compare

Before and after in one folder:

```sh
rm -rf atlas/.out-before                # or cp puts the new copy inside the old one
cp -r atlas/.out atlas/.out-before      # before the change
atlas capture                           # after it, the whole run
atlas compare atlas/.out-before
atlas view --before atlas/.out-before
```

Two worktrees: capture in each, one after the other, so that both get the same port. Then, in the newer one,
`atlas compare <other worktree>/atlas/.out`.

- Screens are matched by id, so both configs need the same ids. Selectors may differ, because a renamed button
  has another name on each side.
- If the older side has no atlas yet, copy the `atlas/` folder there without `.out`, and remove it afterwards. It
  may not have the command either: start the newer worktree's one from the older worktree's folder,
  `<newer>/node_modules/.bin/atlas capture`. Do not point `--config` at the other worktree: the pictures would
  land in that worktree's `.out`.

Clock times, dates, random ids and QR codes are left out of a comparison automatically. For the rest that
`atlas steady` names, look at the two texts it prints before you copy its suggestion:

- Another name, number of rows or order ("Dora" → "Berta") is shared data. Separate the journeys, or sort and
  seed the data.
- A value that is random by nature, such as a game code or a generated picture, goes into `varies` in the config.
  Name the smallest element, since a real change under it is no longer reported.

Then look at both pictures of each changed screen, and of those the output names as differing by 0.05 % or less:
a price on a long page is no more than that. Say in words what changed, since the command only gives a share of
pixels. Put together what has one cause, name what looks unintended, and say what you did not look at.

## What goes into git

Commit the config, the stories and any setup files of theirs. Leave the captures out, with `atlas/.out*/` in
`.gitignore`: 246 screens are about 130 MB, and they show admin pages and test data.

## What not to do without asking

- Change the app's code to make capturing easier. If a button has no label or a seed is random, say so; it may be
  worth fixing, but the user decides.
- Deploy anything, or upload the pictures anywhere: no public page, no pull request, no chat.
- Leave a server running. Stop `atlas view` when you are done; `atlas capture` stops its own.
