# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install
npm run dev            # vite dev server -> http://localhost:5173
npm run build          # tsc -b && vite build -> dist/
npm run preview
npx tsc -b --noEmit    # type-check only
```

There is no test runner and no lint config. Automated checks are `tsc -b` (inside
`npm run build`) plus `npm run check` — headless assertion scripts under `tools/`
that esbuild-bundle and run on node, one per pure module (`courtBoard`,
`playSequence`, `routeGeometry`, `storage` + `settingsStore`, `tapGesture`,
`ballPlacement`, `playback`). Run both after changes. A new
check goes in the same style rather than pulling in a test framework; they live
outside `src/` so `tsc -b` doesn't demand @types/node.

## Architecture

**One state container.** `src/hooks/usePlayEditor.ts` holds *all* editor state —
on-court players, routes, recording, what's being watched, possession, court type, mode, active line
type — and exposes every mutator. `App.tsx` calls it once and passes the returned
object down as an `editor` prop. Components render a slice of that state or call one
of its functions; none owns editor state. Read this file first.

**Rendering is Konva, not DOM.** `components/CourtEditor.tsx` owns the single
`Stage` and translates pointer events into `usePlayEditor`'s drawing gestures.
`Court`, `PlayerToken`, and `RouteLine` are Konva nodes inside it.

**Coordinate space.** Each court type's Konva coordinate space *is* the court image's
pixel dimensions (`lib/court.ts` → `COURT_DIMENSIONS`), so player and route
coordinates map 1:1 onto the artwork with no stored scale factor. Display fitting
happens in exactly one place — `useResponsiveScale` in `CourtEditor.tsx` — and
incoming pointer coordinates are divided by that scale. Never bake display scale
into stored data.

The two courts are not scaled versions of each other (different aspect ratio,
different basket placement), so geometry is **never** translated between them.
Don't "fix" this by rescaling across court types.

Each court instead keeps its own board. `setCourtType` stashes the court being
left and restores the one being entered (`lib/courtBoard.ts` — pure, so it can be
tested headlessly), falling back to that court's `DEFAULT_SPOTS` the first time a
court is opened. The stash is session-only, is written once on exit and read once
on entry, and carries `seqRef` with it — the authoring-order counter is shared by
routes and transfers, so a board restored without it replays out of order. Five
places must touch the stash: `adoptWatched` clears it when the play it brings in
has a different squad or court,
`syncCourtWithRoster` reconciles it so a deleted player can't survive on the
court you aren't looking at, and the three squad actions below apply themselves
to it.

**Geometry is per court; the squad is not.** Who is on the court is the same on
both — switch from half to full and you're looking at the same five players,
standing in their own full-court positions with their own full-court routes.
That holds without any reconciliation at switch time, because the three actions
that change the squad apply themselves to the stashed board as well as the live
one: `swapPlayerOnCourt` → `substituteInStash`, `addPlayerToCourt` →
`addPlayerToStash`, `removePlayerFromCourt` → `removePlayerFromStash`. The two
boards are therefore squad-identical by construction, and
`MAX_OFFENSE_ON_COURT` is one global count again.

A substitution is a **rename in place**, never a remove-plus-add: the incoming
player inherits the outgoing one's spot, routes and ball history — separately on
each court, in that court's own coordinates. That's what keeps `seq`/`retiredSeq`
untouched, so playback order survives a sub. When remapping ids, remap rather
than filter: a `null` end on a `BallTransfer` is the floor, so treating the
outgoing id as a deletion turns passes into put-downs.

`removePlayerFromStash` is deliberately gentler than its live counterpart, which
bins the whole transfer chain when the departing player held the ball. Each
board has its own `ballHolderId`, so that rule applied to the stash would
destroy unrelated transfers on a court the coach can't see and didn't act on.

The *roster* itself is of course still global — all of this is only about who is
placed on court.

**Routes.** A player's route is an ordered chain of `RouteSegment`s, each one
freehand press-drag-release stroke in a single `LineType`
(`motion`/`pass`/`dribble`/`screen`). Segments chain — each starts where the
previous ended, or at the player's position for the first. Geometry math (flatten,
arc length, point-at-fraction) lives in `lib/routeGeometry.ts`; keep it there, out
of components.

**Recording and watching.** The live board and a play being watched are separate.
`watching` holds a play: `take` = the last recording while the live board is still at
its start, so a touch carries on from it; `saved` = held still in the viewing bar,
which is any gallery play, and the last recording too once the board differs
(`openTake`). Only Record makes a play; unrecorded moves are never replayed. The hook's `shown` memo is the *one*
place that picks between it and the live state; `CourtEditor` never asks. The live
board is untouched underneath, so leaving is just `leaveWatch()`. Turning a watched
play into the live board always goes through `adoptWatched`, which banks whatever
that costs for the Undo pill. `seqRef` only ever increases; never wind it back.

**Strokes.** One `Gesture` for player, ball and pen, held in a ref (the truth) and
mirrored to state (for drawing), because touches arrive faster than renders. That
is also why buttons and fingers call the hook's `controls`, which go through
`latest`. `CourtEditor` follows a finger by touch id, natively — never use
`stage.getPointerPosition()`, which reports whichever finger is first. Controls
needed mid-play use `PressButton`, since a click never fires with a palm down.

What a play looks like at time t is all pure functions in `lib/playback.ts`, shared
by the court and the gallery previews (`PlayDiagram`, SVG not Konva). Actions play
one after another with pauses removed; two never overlap.

While recording, `players` stays the starting formation and all movement is in
`routes`. Nothing may bank a player's position mid-recording — that's why R takes a
different path then, and why the `MAX_STORED_LINES` prune is suspended.

**Possession** is derived from what was drawn, not from the clock: a `dribble`
keeps the ball with that player; a `pass` ending within `PASS_CATCH_RADIUS` of
another on-court player transfers it. During
playback it comes from `holderAt`/`ballAt` instead, which are time-aware.

**Persistence** is localStorage behind exactly two modules: `lib/rosterStore.ts`
(roster) and `lib/storage.ts` (saved plays, capped at 100, plus the last
unsaved recording). No component touches
storage directly; swapping in a backend should only touch these two files.
`data/rosterSeed.json` is the *seed only* — once the roster is in localStorage,
editing that JSON has no effect on an existing browser profile.

**PWA.** `vite-plugin-pwa` with `manifest: false` — the manifest is hand-maintained
at `public/manifest.json` and linked from `index.html`. Edit that file, not the
plugin config.

## Data conventions

Roster fields that were unconfirmed in the source data are left `null`/blank on
purpose (Lat Mayen's jersey number, several positions) rather than guessed. Do not
fill them in without a confirmed source. `README.md` documents which ones and why,
alongside a "Known gaps / next steps" list worth reading before proposing features.
