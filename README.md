# Brisbane Blackboard

An animated basketball playbook for the Brisbane Bullets — build formations,
draw routes freehand (motion / pass / dribble / screen), and animate plays
on a real full-court or half-court background. Built as a PWA: React +
TypeScript + Vite + React-Konva + Tailwind.

## Getting set up

Pick whichever matches your setup — both end up running the same app.

### If you have Node.js installed

```bash
git clone <this-repo-url>
cd <repo-folder>
npm install
npm run dev
```

Opens at `http://localhost:5173`. `npm run build` produces a production
build in `dist/`.

### If you don't have Node installed (or don't want to)

1. Go to [stackblitz.com](https://stackblitz.com) → **Create new** → the
   **Vite → React + TypeScript** template.
2. Delete the placeholder files it generates inside `src/`.
3. Drag this repo's `src/` and `public/` folders (as folders, not their
   loose contents — that's what keeps the structure intact) into
   StackBlitz's file panel, along with `index.html`, `package.json`,
   `vite.config.ts`, `tsconfig.json`, `tailwind.config.js`, and
   `postcss.config.js`.
4. StackBlitz installs dependencies automatically. If the dev server
   doesn't start on its own, run `npm install` then `npm run dev` in its
   terminal.

## Project structure

```
src/
  App.tsx                 — top-level layout: court + sidebar
  main.tsx                — React entry point (rarely touched)
  index.css               — Tailwind directives + global styles

  hooks/
    usePlayEditor.ts       — all editor state: players, routes, playback,
                             possession, court type. The "brain" of the app.
    useHTMLImage.ts        — loads an image for Konva to draw (headshots,
                             court backgrounds)

  components/
    CourtEditor.tsx         — the Konva Stage; wires pointer events to the
                             drawing gestures in usePlayEditor
    Court.tsx               — renders the full/half court background image
    PlayerToken.tsx          — one player's circle/photo/number/name on court
    RouteLine.tsx            — renders a drawn route (styled per line type)
    Toolbar.tsx               — court type, mode, line type, playback controls
    RosterManager.tsx          — add/edit/remove players, put them on court
    PlaysGallery.tsx            — saved plays as diagrams: open, preview, edit
    ViewingBar.tsx                — the bar and gold frame while a gallery play is open
    PressButton.tsx              — a button that works with a palm on the screen
    PlayDiagram.tsx              — one play drawn small, still or at a moment
    ReplayPill.tsx                — save / back to board, under a replay

  lib/
    court.ts                — court image paths + pixel dimensions
    playback.ts             — what a play looks like at any moment of it
    routeGeometry.ts        — math for drawing/animating freehand routes
    rosterStore.ts          — roster persistence (localStorage today)
    storage.ts               — saved-plays persistence (localStorage today)

  types/index.ts            — shared TypeScript types for the whole app
  data/rosterSeed.json      — the roster's starting data (editable in-app
                             after that — this file is only the seed)

public/
  players/                 — player headshots
  court/                    — the two court background images
  manifest.json, icon-*.png — PWA install metadata
```

If you're new to this codebase: `usePlayEditor.ts` is the one file worth
reading first — every other file either renders a piece of its state or
calls a function it exposes.

## What's implemented

- **Full court and half court**, toggled in the Toolbar under **Court**.
  Both render real court artwork (`public/court/`) rather than a hand-drawn
  diagram. These aren't just scaled versions of each other — different
  aspect ratio, different basket placement — so each keeps
  its own board: switching away and back restores its positions and lines. The
  squad is the same on both.
- Team roster (`src/data/rosterSeed.json`) seeded with 14 confirmed Bullets
  players — names, jersey numbers, positions, and real headshots
  (`public/players/`). Editable in-app under **Roster** in the sidebar,
  persisted to localStorage.
  - **Flagged, not guessed:** the source data showed both Jaylin Williams
    and Lat Mayen wearing #2. Since only one player can wear a number,
    Mayen's is left blank rather than invented — confirm the real one and
    fill it in via the Roster panel.
  - A few players (Billy McRae, Jaylin Williams, Max Mackinnon, Joshua
    Duach) don't have a confirmed position in the source data — left blank
    for the same reason.
- Player tokens show the real headshot, circularly cropped, with the
  jersey number as a small badge in the corner so it's readable even with
  a photo showing. Players added later without a photo fall back to a
  plain circle.
- Court starts with the first 5 roster players (by jersey number) already
  placed. Use the Roster panel to swap anyone in or out — capped at 5
  offensive players on court at once, same as basketball.
- Route drawing is **press-drag-release, freehand** — pick a line type,
  then drag directly from a player's token like drawing on a whiteboard.
  Four styles: motion (solid, the default), pass (dotted), dribble (double
  line), screen (solid, ending in a flat T instead of an arrowhead). A
  route can chain multiple drag-gestures of different types back to back.
- **Ball possession** is tracked and highlighted — a gold ring on whoever
  has it, named in the Toolbar too. Drawing a *dribble* keeps possession
  with that player; a *pass* that ends near another on-court player hands
  it to them automatically.
- **The ball is a free object.** Drag it onto another player to pass, or
  drop it anywhere else — including out of bounds, which both court images
  have room for — and it simply lies there, belonging to nobody. Drag a
  player so their route finishes on a loose ball and they pick it up. That
  is how an inbound is drawn: put the ball on the baseline first, then walk
  the inbounder over to it. Putting the ball down is a recorded action with
  its own slot on the timeline, so playback shows it travelling there and
  then waiting; picking it up is too, so the player walks over *before* the
  ball attaches to them.
- **Record and play back.** Record, draw, Stop, Play. Playback is tidied: one
  action after another in the order drawn, pauses removed, lines and pen marks
  drawing themselves in as they happen.
  - Only Record makes a play. Play shows the last recording (or the gallery play
    on screen), never unrecorded moves on the board.
  - If the board has changed since the recording, Play opens it in the viewing bar
    and gold frame, like a gallery play, so the new setup is safe underneath.
  - R while recording restarts the take from its starting formation.
  - The last recording is kept, even unsaved, until the next one replaces it, and
    a recording cut short by a reload is recovered.
  - Record over a board with work on it, R, and drawing on a play all offer an
    Undo. A substitution made after Stop carries into the last recording.
- **Plays gallery** — saved plays as diagrams, A–Z. Tap one to put it on the
  court; the ▶ on a card previews it in place, one at a time. Rename and delete
  are behind Edit. Opening a play swaps the tools for a viewing bar and a gold
  frame, with the live board waiting underneath: go back to it, or continue from
  the position on screen.
  Persisted to localStorage (capped at 100 plays). Edit also has Export and Import,
  to back plays up or move them to another device as a file. Importing only adds.
- Touch-friendly, sized for iPad.
- Installable as a PWA — real service worker via `vite-plugin-pwa`
  (offline-capable), generated app icons in the team's navy/gold.

## Known gaps / next steps

- **One movement at a time** — playback never runs two actions together, so a
  screen and the cut off it play one after the other. Drawing them "together"
  would need a gesture of its own.
- **Saved plays keep the squad they were recorded with** — opening one shows those
  players, not whoever is on the court now.
- **On short screens the floating Play button can cover a corner player** — only
  with the bar collapsed, on full court, in Safari with its toolbars showing.
- **A mark can only be removed by undo or by "R"** — there's no tap-a-stroke
  to delete it, because a hit-testable stroke drawn over a player would
  swallow that player's presses. A stray early mark therefore costs the whole
  board. Stored marks are capped at 80, oldest dropped. This bites more often
  now that free draw is modeless: bare court is always live ink, so every
  mis-aimed drag leaves something behind.
- **A stroke can't start on top of a player or the ball** — there's no marker
  mode any more, so the tokens always listen and a press on one is a route or
  a throw, not ink. Ringing a player means starting outside the token and
  swinging through; travelling *over* a token mid-stroke is fine, only the
  press target matters. Giving this back would mean reintroducing a mode.
- **Defense** — `Player.team` already supports `'defense'`, there's just no
  UI yet to add a defensive player to the court.
- **Player photos** for players added after the initial roster — no upload
  option yet, they render as a plain circle.
- **Roster and plays are single-device** — both live in localStorage,
  isolated behind one module each (`rosterStore.ts`, `storage.ts`), so
  pointing them at a real backend (Supabase, etc.) later doesn't touch any
  component code.
- **Undo/redo** for route drawing.
