import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { v4 as uuid } from 'uuid'
import {
  BallTransfer,
  CourtType,
  FreeDrawMark,
  LineType,
  Play,
  Player,
  PlayerRoute,
  Point,
  RosterPlayer,
  RouteSegment,
} from '../types'
import {
  FlipAxis,
  MAX_STORED_LINES,
  flipPoint,
  flipVector,
  lineSeqFloor,
  routeEndPoint,
} from '../lib/routeGeometry'
import {
  addPlayerToStash,
  buildDefaultBoard,
  CourtBoard,
  CourtStash,
  reconcileStash,
  removePlayerFromStash,
  substituteInStash,
  switchCourt,
} from '../lib/courtBoard'
import {
  ballEdgeMargin,
  clampToCourt,
  looseBallMargin,
  nearestCatcher,
  restingOffset,
} from '../lib/ballPlacement'
import {
  ballAt,
  buildTimeline,
  drawnTransfer,
  durationOf,
  flipPlay,
  formationAt,
  Formation,
  hasActions,
  isDrawable,
  isSameFormation,
  linesAt,
  playersAt,
  ReadyPlay,
  readyPlay,
  substituteInPlay,
} from '../lib/playback'
import { rosterStore } from '../lib/rosterStore'
import { lastTakeStore, localPlayStore, Take } from '../lib/storage'
import {
  BALL_RADIUS,
  COURT_DIMENSIONS,
  PLAYER_TOKEN_RADIUS,
  SPOT_CLEARANCE,
  ballMinGap,
} from '../lib/court'
import { CourtSizes, Settings, settingsStore } from '../lib/settingsStore'
import { usePlaybackClock } from './usePlaybackClock'

/**
 * - position: nudge players around, no drawing
 * - draw: player stays put, freehand a route out of them, style picked by hand
 * - drag: the player *moves* with the cursor and the route trails behind; the
 *   ball is a real draggable puck and line style is inferred from possession
 */
export type EditorMode = 'position' | 'draw' | 'drag'

const MAX_OFFENSE_ON_COURT = 5
const MIN_POINT_SPACING = 4 // court units between recorded points while dragging — keeps arrays small
/** A finger that never gets this far from where it landed is a tap, not a stroke. Court units. */
const MIN_GESTURE_LENGTH = 6
/** A second press on Record/Stop this soon is a bounce of the first, not a decision. */
const RECORD_BOUNCE_MS = 500

/**
 * Hard ceiling on stored annotations.
 *
 * Marks are deliberately exempt from the `MAX_STORED_LINES` pruning that bounds
 * routes and transfers — an annotation is context the coach is talking over, not
 * an action that should age off the board. That exemption leaves them as the one
 * unbounded array in the editor, and freehand floods points, so they get their
 * own cap by count instead. Drop-oldest: 80 strokes is far past any real board,
 * and a coach who gets there has long since lost track of the early ones.
 */
const MAX_MARKS = 80

/** Floor for how close a pass has to end to a player to count as reaching them. */
export const PASS_CATCH_RADIUS = 38

/**
 * The catch radius at the coach's current player size. This used to be the flat
 * constant above, which was safe only because tokens topped out at 26 — the
 * catch zone was always outside the token, so nothing had to follow the slider.
 * Full court now reaches 40, where a fixed 38 sits *inside* the token: the drop
 * target is invisible, and a drop on the token's own edge fails the test.
 *
 * Unlike SPOT_CLEARANCE, following the size setting costs nothing here — this
 * decides whether a drop lands, not where players stand, so it can't reshuffle
 * the court mid-drag. The Math.max keeps half court (max 26 + 10 = 36) pinned to
 * the old 38 across its whole range, so only full court's top end changes.
 */
export function passCatchRadius(playerRadius: number): number {
  return Math.max(PASS_CATCH_RADIUS, playerRadius + 10)
}

/** Where the ball sits relative to its carrier until the coach drops it somewhere else. */
const DEFAULT_BALL_OFFSET: Point = { x: ballMinGap(BALL_RADIUS), y: 0 }

/**
 * Default 5-player spots, tuned by eye against each court image — these are
 ...

/**
 * Default 5-player spots, tuned by eye against each court image — these are
 * real pixel coordinates in that image's own space (see COURT_DIMENSIONS),
 * not a percentage, since the two courts aren't just scaled versions of
 * each other (different aspect ratio, different basket placement).
 */
const DEFAULT_SPOTS: Record<CourtType, Point[]> = {
  // Half-court values are the originals plus 9: the artwork gained a strip of
  // inbounds room above the baseline, moving every marking down by that much.
  half: [
    { x: 237, y: 277 }, // top of the arc
    { x: 110, y: 239 }, // left wing
    { x: 364, y: 239 }, // right wing
    { x: 150, y: 101 }, // left post
    { x: 320, y: 101 }, // right post
  ],
  full: [
    { x: 820, y: 353 }, // top of the arc, attacking the right basket
    { x: 876, y: 164 }, // left wing
    { x: 876, y: 542 }, // right wing
    { x: 1082, y: 223 }, // left post
    { x: 1082, y: 476 }, // right post
  ],
}

/**
 * Your five default starters, by roster id (see src/data/rosterSeed.json).
 * Listed order maps 1:1 onto DEFAULT_SPOTS for each court type above.
 */
const DEFAULT_STARTER_IDS = [
  'arnas-velicka',
  'nate-hinton',
  'lat-mayen',
  'harry-rouhliadeff',
  'tyrell-harrison',
]

/**
 * Where to drop a player who is being added to the court. Indexing
 * `DEFAULT_SPOTS` by headcount put them straight on top of someone whenever
 * the court was filled in a different order than it emptied (add after a
 * removal, or after players have been moved around). Pick the first spot with
 * nothing near it instead, and if the court really is that crowded, the spot
 * that is at least furthest from everyone.
 */
function pickFreeSpot(spots: Point[], occupied: Point[]): Point {
  const clearance = spots.map((spot) =>
    occupied.reduce((min, p) => Math.min(min, Math.hypot(spot.x - p.x, spot.y - p.y)), Infinity),
  )
  const free = clearance.findIndex((d) => d >= SPOT_CLEARANCE)
  if (free !== -1) return spots[free]
  let best = 0
  for (let i = 1; i < spots.length; i++) if (clearance[i] > clearance[best]) best = i
  return spots[best]
}

function buildDefaultPlayers(courtType: CourtType): Player[] {
  const roster = rosterStore.getAll()
  const spots = DEFAULT_SPOTS[courtType]

  const starters = DEFAULT_STARTER_IDS
    .map((id) => roster.find((rp) => rp.id === id))
    .filter((rp): rp is RosterPlayer => rp != null)
  // If a starter's id doesn't match anyone on the current roster (renamed,
  // deleted, roster reset with different ids), fill the gap from the rest
  // of the roster rather than quietly starting fewer than 5 players.
  const fallback = roster.filter((rp) => !starters.includes(rp))
  const selected = [...starters, ...fallback].slice(0, MAX_OFFENSE_ON_COURT)

  return selected.map((rp, i) => ({
    id: rp.id,
    number: rp.number,
    team: 'offense' as const,
    name: rp.name,
    photoUrl: rp.photo,
    x: spots[i].x,
    y: spots[i].y,
  }))
}

/**
 * A play being watched instead of the live board. The live board sits untouched
 * underneath, which is what makes leaving free: there is nothing to restore.
 *
 * - take: the last recording, with the live board still at its start. Touching a
 *   player carries on from it.
 * - saved: held still in the viewing bar, because there is a different board to
 *   go back to. Anything from the gallery, and the last recording once the board
 *   has moved on.
 */
interface Watching {
  play: ReadyPlay
  source: 'take' | 'saved'
}

/** Tenths of a court unit. Raw pointer quotients are ~3x the bytes for nothing visible. */
const tenth = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })

/**
 * The one stroke being drawn. A single value because only one can ever be live:
 * a second finger must not steal or replace it.
 */
interface Gesture {
  kind: 'player' | 'ball' | 'mark'
  /** Set for a player's stroke. */
  playerId?: string
  /** Where the finger landed — which is rarely the centre of the token it grabbed. */
  press: Point
  /** True once the finger has travelled far enough to mean it. */
  moved: boolean
  points: Point[]
  /** A press on a gallery play. Nothing is drawn; if it moves, the way out is pointed at instead. */
  isRefused?: boolean
}

/** The live board whole, including the other court's, so replacing it can be undone. */
interface BankedBoard {
  board: CourtBoard
  courtType: CourtType
  stash: CourtStash
}

/**
 * One level of undo, tagged with what caused it.
 *
 * - routes: the "R" cap — token arrows and the ball's path. Players ride along
 *   because wiping a route moves nobody; see `clearAllRoutes`.
 * - marks: the eraser cap beside it.
 * - restart: R during a recording.
 * - record: Record was pressed over a board with work on it.
 * - replace: a watched play took the place of a board with work on it.
 */
type PendingErase =
  | {
      kind: 'routes'
      players: Player[]
      routes: PlayerRoute[]
      ballTransfers: BallTransfer[]
      ballOffset: Point
      ballHolderId: string | null
      ballLoosePos: Point | null
      /** Annotations that had already aged off the board, dropped along with the arrows. */
      agedMarks: FreeDrawMark[]
    }
  | { kind: 'marks'; marks: FreeDrawMark[] }
  | ({ kind: 'restart' | 'record' | 'replace' } & BankedBoard)

/** How long the starting formation is held when Play brings up the other court, fade included. */
const NEW_COURT_HOLD_SECONDS = 0.6

/** Stands in for a name while the last recording hasn't got one. */
const LAST_RECORDING = 'Last recording'

export function usePlayEditor() {
  const [courtType, setCourtTypeRaw] = useState<CourtType>('half')
  const [players, setPlayers] = useState<Player[]>(() => buildDefaultPlayers('half'))
  const [routes, setRoutes] = useState<PlayerRoute[]>([])
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null)
  // 'drag' (move & ball) is the only mode the UI exposes right now — the other
  // two stay in the type/state for the future settings menu.
  const [mode, setMode] = useState<EditorMode>('drag')
  const [lineType, setLineType] = useState<LineType>('motion')
  const [ballHolderId, setBallHolderId] = useState<string | null>(() => buildDefaultPlayers('half')[0]?.id ?? null)

  /**
   * The live stroke, held twice. The ref is the truth: a quick flick delivers its
   * last moves and its release faster than React renders, and reading them back
   * from state would drop the end of the stroke. The state is what gets drawn.
   */
  const gestureRef = useRef<Gesture | null>(null)
  const [gesture, showGesture] = useState<Gesture | null>(null)
  const setGesture = useCallback((next: Gesture | null) => {
    gestureRef.current = next
    showGesture(next)
  }, [])
  /** Whether the latest press turned into a stroke. Outlives the gesture, for telling a tap apart. */
  const wasStrokeRef = useRef(false)
  const drawGesture =
    gesture?.kind === 'player' ? { playerId: gesture.playerId!, points: gesture.points } : null
  const ballGesture = gesture?.kind === 'ball' ? gesture.points : null
  const markGesture = gesture?.kind === 'mark' ? gesture.points : null

  // --- Free draw --------------------------------------------------------
  /**
   * Freehand annotations, in authoring order. Append-only and sorted by `seq`,
   * which `undoLastAction` relies on — do not sort or splice this array.
   */
  const [marks, setMarks] = useState<FreeDrawMark[]>([])
  // --- Ball, as a real object (drag mode) ------------------------------
  const [ballOffset, setBallOffset] = useState<Point>(DEFAULT_BALL_OFFSET)
  /**
   * Where the ball lies when nobody holds it — null while it is held. Together
   * with `ballHolderId` this is one two-state value, not two: exactly one of
   * them is ever set. Both null means there is no ball on the board at all,
   * which only happens on an empty court.
   */
  const [ballLoosePos, setBallLoosePos] = useState<Point | null>(null)
  const [ballTransfers, setBallTransfers] = useState<BallTransfer[]>([])
  const [ballHint, setBallHint] = useState<string | null>(null)

  /**
   * What the last erase took and which button took it, so it can be put back.
   * Neither erase button has a confirm step, so one stray palm courtside would
   * otherwise cost the whole board. Null = nothing to restore.
   *
   * One slot for both buttons, not one each: the undo offer lives in a single
   * toast position, so a second erase replaces the first rather than queueing
   * behind it and surfacing seconds later for something long since done.
   */
  const [pendingErase, setPendingErase] = useState<PendingErase | null>(null)

  /**
   * A new line supersedes the undo it would be lost to. Called when a line is
   * committed, not when a finger lands, so a stray touch can't withdraw the offer.
   * 'record' and 'replace' stand regardless: they are the only way back to a whole
   * board, and the coach is usually already drawing when they notice.
   */
  const supersedeErase = useCallback(
    (kind: 'routes' | 'marks') =>
      setPendingErase((prev) => (prev?.kind === kind || prev?.kind === 'restart' ? null : prev)),
    [],
  )

  // --- Recording and watching --------------------------------------------
  const [isRecording, setIsRecording] = useState(false)
  /** A recording cut short by a reload or crash, found on the way back in. */
  const [recovered] = useState<Play | null>(() => {
    const draft = lastTakeStore.getDraft()
    return draft && isDrawable(draft) ? draft : null
  })
  /** The last recording, saved or not. Survives a reload. */
  const [take, setTake] = useState<Take | null>(() => {
    if (recovered) return { play: recovered, saved: false }
    const last = lastTakeStore.get()
    return last && isDrawable(last.play) ? last : null
  })
  /** Stores the last recording as well as showing it. False if only this session has it. */
  const keepTake = useCallback((next: Take): boolean => {
    setTake(next)
    return lastTakeStore.set(next)
  }, [])
  /**
   * Whether the screen is offering to save the last recording. Withdrawn as soon
   * as the coach moves on; the gallery still has it.
   */
  const [isOffered, setIsOffered] = useState(false)
  /** True while the name is being typed. The court holds still for it. */
  const [isNaming, setIsNaming] = useState(false)
  /** What has been typed so far, kept if the coach stops to watch the play again. */
  const [draftName, setDraftName] = useState<string | null>(null)
  const [watching, setWatching] = useState<Watching | null>(null)
  /** Counts attempts to move something in a gallery play, so the way out can draw the eye. */
  const [nudge, setNudge] = useState(0)
  const [speed, setSpeed] = useState(1) // 0.5x - 2x

  const watchTimeline = useMemo(() => (watching ? buildTimeline(watching.play) : []), [watching])
  const clock = usePlaybackClock(durationOf(watchTimeline), speed)
  const { t: playbackT, isPlaying, reset: resetClock } = clock

  useEffect(() => {
    if (!recovered) return
    lastTakeStore.set({ play: recovered, saved: false })
    lastTakeStore.setDraft(null)
    setBallHint('Recording was interrupted. Press Play to see what was kept')
    setIsOffered(true)
  }, [recovered])

  const offerSave = !isRecording && isOffered && !!take && !take.saved

  useEffect(() => {
    if (offerSave) return
    setIsNaming(false)
    setDraftName(null)
  }, [offerSave])

  /** Back to the live board, exactly as it was left. */
  const leaveWatch = useCallback(() => {
    resetClock()
    setWatching(null)
  }, [resetClock])

  /** Display settings, loaded once from localStorage and written through on change. */
  const [settings, setSettings] = useState<Settings>(() => settingsStore.get())
  // Absolute court units, per court type. Deriving from `courtType` rather than
  // storing a live pair is what makes sizes survive `setCourtType`'s reset the
  // way roster selection does — switching courts just reads the other slot.
  // The court on *screen*, which is a watched play's own while there is one.
  const shownCourtType = watching ? watching.play.courtType : courtType
  const currentSizes = settings.sizes[shownCourtType]
  const currentBallRadius = currentSizes.ballRadius
  const currentPlayerRadius = currentSizes.playerRadius

  /**
   * Global authoring order, shared by route segments and ball transfers. Rebased
   * (not reset) when a play is loaded — a counter restarting at 0 would slot
   * newly drawn actions into the middle of a loaded play's sequence.
   */
  const seqRef = useRef(0)

  /**
   * The board left behind on the court we're not looking at. A ref rather than
   * state: nothing renders from it, and writing it must not trigger a re-render
   * in the middle of a switch. Session-only by design — a reload starts fresh
   * on both courts.
   */
  const courtStash = useRef<CourtStash>({})

  /**
   * Keep stored lines bounded. The board only ever *shows* the last few
   * (the visible-lines setting, filtered at render), but state would otherwise
   * accumulate every stroke of a whole training session. Once past
   * `MAX_STORED_LINES` the oldest segments and ball transfers are dropped for
   * good. Segment points are absolute, so dropping the front of a route leaves
   * the survivors drawn exactly where they were.
   */
  useEffect(() => {
    // A recording keeps everything, however long: pruning its front would lose
    // the start of the play. The board is cleared when it stops.
    if (isRecording) return
    // Marks deliberately sit this one out (`[]`, not `marks`): they rank with
    // lines in the *visible* budget but keep their own, higher `MAX_MARKS`
    // storage ceiling. Counting them here would prune routes early.
    const floor = lineSeqFloor(routes, ballTransfers, [], MAX_STORED_LINES)
    if (floor === -Infinity) return

    // Losing a route entirely would snap that player back to their authored
    // start, since position is read off the end of the route. Bank it first.
    // Partially pruned routes keep their last segment, so their end is unchanged.
    const emptied = routes.filter((r) => !r.segments.some((s) => s.seq >= floor))
    if (emptied.length > 0) {
      setPlayers((prev) =>
        prev.map((p) => {
          const route = emptied.find((r) => r.playerId === p.id)
          if (!route) return p
          const { x, y } = routeEndPoint(route, { x: p.x, y: p.y })
          return { ...p, x, y }
        }),
      )
    }

    setRoutes((prev) =>
      prev
        .map((route) => ({ ...route, segments: route.segments.filter((s) => s.seq >= floor) }))
        .filter((route) => route.segments.length > 0),
    )
    setBallTransfers((prev) => prev.filter((t) => t.seq >= floor))
  }, [routes, ballTransfers, isRecording])

  /**
   * The cutoff below which lines have aged off the board and must stay off.
   *
   * The board shows the last few lines (the visible-lines setting), and that used
   * to be recomputed from scratch every render — "which N are newest *right
   * now*". Which meant deleting a newer line promoted an older one straight back
   * into view: erase a token arrow and a free-draw mark that aged off minutes ago
   * reappears. Nothing was ever actually retired.
   *
   * So the cutoff is kept, and only two things move it:
   *
   * - **Drawing** pushes it up, as before — that is `lineSeqFloor` below.
   * - **Undo** winds it back, via the `floorBefore` each line records. Undo is
   *   the one action meant to be a true reversal of what it removes.
   *
   * Erasing is deliberately absent. `clearAllRoutes`, `clearAllMarks` and
   * `removePlayerFromCourt` don't touch it, which is the whole fix: a targeted
   * wipe has no business un-hiding work that aged off on its own.
   */
  const [retiredSeq, setRetiredSeq] = useState(-Infinity)

  /**
   * `max` of the kept cutoff and what the live board would ask for on its own.
   *
   * Taken here rather than only when storing it so a line drawn past the limit
   * can't flash for a frame before the state catches up — the render that adds
   * the line already filters against the raised floor.
   */
  const visibleFloor = useMemo(
    () =>
      Math.max(
        retiredSeq,
        lineSeqFloor(routes, ballTransfers, marks, settings.maxVisibleLines),
      ),
    [retiredSeq, routes, ballTransfers, marks, settings.maxVisibleLines],
  )

  // Persist each rise. `Math.max` returns the previous value by identity when
  // nothing moved, so React bails out of the re-render and this can't loop.
  useEffect(() => setRetiredSeq(visibleFloor), [visibleFloor])

  /**
   * Issues a line's place in the authoring order, together with the cutoff that
   * was in force just before it — the pair `undoLastAction` needs to put the
   * board back exactly as it was. One call hands out both so the two can never
   * drift apart.
   *
   * Call it outside state updaters: StrictMode double-invokes those, which would
   * burn two counter values per stroke.
   */
  const stampLine = useCallback(
    (): { seq: number; floorBefore: number | null } => ({
      seq: seqRef.current++,
      floorBefore: visibleFloor === -Infinity ? null : visibleFloor,
    }),
    [visibleFloor],
  )

  const selectPlayer = useCallback((id: string) => {
    setSelectedPlayerId((current) => (current === id ? null : id))
  }, [])

  const clearSelection = useCallback(() => setSelectedPlayerId(null), [])

  const movePlayer = useCallback((id: string, x: number, y: number) => {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, x, y } : p)))
  }, [])

  // --- Court type -------------------------------------------------------

  /**
   * Switching court types changes the coordinate space entirely (different
   * aspect ratio, different basket placement) — a half-court formation doesn't
   * translate to a sensible full-court one by simple rescaling, and this never
   * attempts to. Instead each court keeps its own board: the one being left is
   * stashed, and the one being entered is restored if it's been visited before,
   * or laid out at that court's default spots if it hasn't.
   *
   * Only geometry is stashed. Transient UI — an in-flight gesture, the
   * selection, the playback clock, the erase undos — is cleared on every switch
   * regardless. `pendingErase` especially: carrying it across would let the undo
   * button restore the other court's work.
   */
  const setCourtType = useCallback((type: CourtType) => {
    // A recording is one play on one court.
    if (isRecording) return
    leaveWatch()
    setIsOffered(false)
    // Watching a play from the other court, then tapping your own court's tab:
    // leaving was the whole request.
    if (type === courtType) return

    // Not `DEFAULT_BALL_OFFSET`: that's a fixed distance from the default sizes,
    // and the incoming court has its own. Dropping the puck there after a switch
    // into a court set to large tokens would park it inside its carrier.
    const size = settings.sizes[type]
    const defaults = buildDefaultBoard(
      players,
      DEFAULT_SPOTS[type],
      ballMinGap(size.ballRadius, size.playerRadius),
      // A loose ball's spot means nothing on the other court's geometry, so a
      // court being opened for the first time starts with the ball in hand.
      // Falling through with null would open it with no ball at all.
      ballHolderId ?? players[0]?.id ?? null,
    )

    const { stash, board } = switchCourt(
      courtStash.current,
      courtType,
      type,
      {
        players,
        routes,
        ballTransfers,
        marks,
        ballOffset,
        ballHolderId,
        ballLoosePos,
        seq: seqRef.current,
        retiredSeq,
      },
      defaults,
    )
    courtStash.current = stash

    setCourtTypeRaw(type)
    setPlayers(board.players)
    setRoutes(board.routes)
    setBallTransfers(board.ballTransfers)
    setMarks(board.marks)
    setBallOffset(board.ballOffset)
    setBallHolderId(board.ballHolderId)
    setBallLoosePos(board.ballLoosePos)
    seqRef.current = board.seq
    setRetiredSeq(board.retiredSeq)

    setGesture(null)
    setBallHint(null)
    setSelectedPlayerId(null)
    setPendingErase(null)
  }, [
    isRecording,
    leaveWatch,
    setGesture,
    settings,
    courtType,
    players,
    routes,
    ballTransfers,
    marks,
    ballOffset,
    ballHolderId,
    ballLoosePos,
    retiredSeq,
  ])

  // --- Flip -------------------------------------------------------------

  /**
   * Mirrors the whole board in place — the same play run from the other side.
   * A sideline out-of-bounds from the left wing is the same play as from the
   * right, and redrawing it by hand is the thing this saves.
   *
   * Unlike `setCourtType` this preserves everything: ids, possession, authoring
   * order and playback clock all survive, only geometry moves. Flipping the
   * same axis twice therefore lands exactly back on the original, which is why
   * there's no confirm step and no separate undo.
   */
  const flipBoard = useCallback(
    (axis: FlipAxis) => {
      if (watching) {
        const flipped = flipPlay(watching.play, axis)
        setWatching({ ...watching, play: flipped })
        // A saved play is only being looked at: neither the copy in the gallery
        // nor the board waiting underneath should turn round with it.
        if (watching.source === 'saved') return
        if (watching.source === 'take' && take) {
          keepTake({ ...take, play: flipped })
          // Recorded on the other court: the board underneath is a different one.
          if (flipped.courtType !== courtType) return
        }
      }
      const dims = COURT_DIMENSIONS[courtType]
      const pt = (p: Point) => flipPoint(p, axis, dims)
      const flipPlayers = (list: Player[]) => list.map((p) => ({ ...p, ...pt({ x: p.x, y: p.y }) }))
      const flipRoutes = (list: PlayerRoute[]) =>
        list.map((route) => ({
          ...route,
          segments: route.segments.map((s) => ({ ...s, points: s.points.map(pt) })),
        }))
      const flipTransfers = (list: BallTransfer[]) =>
        list.map((t) => ({ ...t, points: t.points.map(pt) }))
      // Absolute court positions like a route's, so they mirror as points. A
      // ring drawn around the left block belongs around the right one.
      const flipMarks = (list: FreeDrawMark[]) =>
        list.map((m) => ({ ...m, points: m.points.map(pt) }))

      setPlayers(flipPlayers)
      setRoutes(flipRoutes)
      setBallTransfers(flipTransfers)
      setMarks(flipMarks)
      // The ball's offset is relative to whoever holds it, so it mirrors as a
      // vector — running it through flipPoint would fling it across the court.
      setBallOffset((prev) => flipVector(prev, axis))
      // A loose ball is the opposite case: it's an absolute court position with
      // no carrier to be relative to, so it mirrors as a point like everything
      // else. A ball out of bounds on the left baseline belongs on the right.
      setBallLoosePos((prev) => (prev ? pt(prev) : prev))
      // Keep the erase snapshot in the orientation the board is in now, or
      // undoing an erase after a flip would paste the old side back.
      setPendingErase((prev) => {
        if (!prev) return prev
        if (prev.kind === 'marks') return { ...prev, marks: flipMarks(prev.marks) }
        if (prev.kind !== 'routes') {
          if (prev.courtType !== courtType) return prev
          const { board } = prev
          return {
            ...prev,
            board: {
              ...board,
              players: flipPlayers(board.players),
              routes: flipRoutes(board.routes),
              ballTransfers: flipTransfers(board.ballTransfers),
              marks: flipMarks(board.marks),
              ballOffset: flipVector(board.ballOffset, axis),
              ballLoosePos: board.ballLoosePos ? pt(board.ballLoosePos) : null,
            },
          }
        }
        return {
          ...prev,
          players: flipPlayers(prev.players),
          routes: flipRoutes(prev.routes),
          ballTransfers: flipTransfers(prev.ballTransfers),
          ballOffset: flipVector(prev.ballOffset, axis),
          ballLoosePos: prev.ballLoosePos ? pt(prev.ballLoosePos) : null,
          agedMarks: flipMarks(prev.agedMarks),
        }
      })
      // A stroke half-drawn against the old orientation has no mirrored meaning.
      setGesture(null)
    },
    [courtType, watching, take, keepTake, setGesture],
  )

  // --- Roster <-> court ------------------------------------------------

  const onCourtIds = useMemo(() => players.map((p) => p.id), [players])
  const courtIsFull = useMemo(
    () => players.filter((p) => p.team === 'offense').length >= MAX_OFFENSE_ON_COURT,
    [players],
  )

  /** Players taken off since the last recording, oldest first — each may turn out to be half a substitution. */
  const removedRef = useRef<string[]>([])

  /** The last recording gets the same substitution as the board, or replaying it would undo the sub. */
  const substituteInTake = useCallback(
    (outgoingId: string, incoming: RosterPlayer) => {
      if (!take) return
      const play = substituteInPlay(take.play, outgoingId, incoming)
      if (play === take.play) return
      keepTake({ ...take, play })
      setWatching((prev) =>
        prev?.source === 'take'
          ? { ...prev, play: substituteInPlay(prev.play, outgoingId, incoming) }
          : prev,
      )
    },
    [take, keepTake],
  )

  const addPlayerToCourt = useCallback(
    (rosterPlayer: RosterPlayer) => {
      // Whoever is on court now is who an undo would have to restore.
      setPendingErase(null)
      const removed = removedRef.current
      if (removed.includes(rosterPlayer.id)) {
        removedRef.current = removed.filter((id) => id !== rosterPlayer.id)
      } else if (removed.length > 0) {
        substituteInTake(removed[0], rosterPlayer)
        removedRef.current = removed.slice(1)
      }
      // Emptying the court leaves nobody holding the ball, and there is no
      // possession control in the UI — so whoever refills it gets the ball back,
      // or the board would stay ball-less until a reload.
      // A ball lying loose is still a ball on the board, so it isn't handed
      // over — the coach put it somewhere on purpose.
      // Decided outside the updater — those run twice under StrictMode.
      if (ballHolderId == null && ballLoosePos == null) {
        setBallHolderId(rosterPlayer.id)
        setBallOffset(DEFAULT_BALL_OFFSET)
      }
      // The squad is the same on both courts, so the other court's stashed
      // board gets them too — at a free spot of its own, since geometry is
      // never translated between the two coordinate spaces. Outside the
      // updater: those run twice under StrictMode.
      const alreadyOn = players.some((p) => p.id === rosterPlayer.id)
      const full = players.filter((p) => p.team === 'offense').length >= MAX_OFFENSE_ON_COURT
      if (!alreadyOn && !full) {
        courtStash.current = addPlayerToStash(
          courtStash.current,
          {
            id: rosterPlayer.id,
            number: rosterPlayer.number,
            team: 'offense',
            name: rosterPlayer.name,
            photoUrl: rosterPlayer.photo,
            x: 0,
            y: 0,
          },
          (board, court) =>
            pickFreeSpot(
              DEFAULT_SPOTS[court],
              board.players.map((p) =>
                routeEndPoint(
                  board.routes.find((r) => r.playerId === p.id),
                  { x: p.x, y: p.y },
                ),
              ),
            ),
          (court) => {
            // That court's own token sizes, not DEFAULT_BALL_OFFSET — same
            // reasoning as `setCourtType`.
            const size = settings.sizes[court]
            return { x: ballMinGap(size.ballRadius, size.playerRadius), y: 0 }
          },
        )
      }
      setPlayers((prev) => {
        if (prev.some((p) => p.id === rosterPlayer.id)) return prev
        const offenseCount = prev.filter((p) => p.team === 'offense').length
        if (offenseCount >= MAX_OFFENSE_ON_COURT) return prev
        // Compare against where players actually *are* on screen — the end of
        // their route — not the position they were authored at.
        const occupied = prev.map((p) =>
          routeEndPoint(
            routes.find((r) => r.playerId === p.id),
            { x: p.x, y: p.y },
          ),
        )
        const spot = pickFreeSpot(DEFAULT_SPOTS[courtType], occupied)
        return [
          ...prev,
          {
            id: rosterPlayer.id,
            number: rosterPlayer.number,
            team: 'offense',
            name: rosterPlayer.name,
            photoUrl: rosterPlayer.photo,
            x: spot.x,
            y: spot.y,
          },
        ]
      })
    },
    [courtType, routes, players, ballHolderId, ballLoosePos, settings, substituteInTake],
  )

  /**
   * Re-reads the roster and reconciles the court against it. On-court players
   * carry a *copy* of their roster fields (taken when they were added), so a
   * rename or a filled-in jersey number would otherwise never reach the board;
   * and a player who has left the roster entirely — deleted, or wiped by
   * "restore original squad" — would linger on court with no card left in the
   * roster modal to toggle them off, still counting toward the 5-player cap.
   */
  const syncCourtWithRoster = useCallback(() => {
    const roster = rosterStore.getAll()
    const byId = new Map(roster.map((rp) => [rp.id, rp]))
    setPlayers((prev) =>
      prev
        .filter((p) => byId.has(p.id))
        .map((p) => {
          const rp = byId.get(p.id)!
          return { ...p, name: rp.name, number: rp.number, photoUrl: rp.photo }
        }),
    )
    const gone = (id: string) => !byId.has(id)
    if (players.some((p) => gone(p.id))) setPendingErase(null)
    // The other court's stashed board needs the same treatment, or a player
    // deleted here reappears the next time that court is opened — with no
    // roster card left to remove them, still counting toward the 5-player cap.
    courtStash.current = reconcileStash(courtStash.current, new Set(byId.keys()))
    setRoutes((prev) => prev.filter((r) => !gone(r.playerId)))
    // A null end is the floor, not a departed player — testing it with `gone`
    // would be true and would quietly delete every pickup and put-down.
    setBallTransfers((prev) =>
      prev.filter((t) => (t.fromId === null || !gone(t.fromId)) && (t.toId === null || !gone(t.toId))),
    )
    setSelectedPlayerId((current) => (current && gone(current) ? null : current))
    setBallHolderId((current) => {
      if (!current || !gone(current)) return current
      return players.find((p) => !gone(p.id))?.id ?? null
    })
  }, [players])

  const removePlayerFromCourt = useCallback(
    (id: string) => {
      setPendingErase(null)
      removedRef.current = [...removedRef.current, id]
      // Off this court means off both — the squad is shared. Outside the
      // updater: those run twice under StrictMode.
      courtStash.current = removePlayerFromStash(courtStash.current, id)
      setPlayers((prev) => prev.filter((p) => p.id !== id))
      setRoutes((prev) => prev.filter((r) => r.playerId !== id))
      // A transfer that names a player who is no longer on court can't be drawn
      // or animated, so it goes with them.
      setBallTransfers((prev) => prev.filter((t) => t.fromId !== id && t.toId !== id))
      setSelectedPlayerId((current) => (current === id ? null : current))
      // Decided outside the updater — those run twice under StrictMode.
      if (ballHolderId === id) {
        const remaining = players.filter((p) => p.id !== id)
        setBallHolderId(remaining[0]?.id ?? null)
        // The ball changes hands, so the same reasoning as setBallHolder applies:
        // the offset was measured against the player who just left, and the
        // transfer chain is anchored to a holder who is no longer there.
        setBallOffset(DEFAULT_BALL_OFFSET)
        setBallTransfers([])
      }
    },
    [players, ballHolderId],
  )

    /**
   * Undoes the single most recently drawn action — whichever route segment or
   * ball transfer carries the highest `seq`, across the whole board. Because
   * it's necessarily the very last thing that happened, nothing since it
   * depends on it — which is what makes a clean revert possible from just this
   * one action's own recorded data, with no separate undo history to maintain.
   */
    const restingPositions = useMemo(() => {
    const map = new Map<string, Point>()
    for (const p of players) {
      map.set(p.id, routeEndPoint(routes.find((r) => r.playerId === p.id), { x: p.x, y: p.y }))
    }
    return map
  }, [players, routes])
  
  const undoLastAction = useCallback(() => {
    type Best = { seq: number; floorBefore?: number | null } & (
      | { kind: 'segment'; playerId: string }
      | { kind: 'transfer' }
      | { kind: 'mark'; id: string }
    )

    let best: Best | null = null
    for (const route of routes) {
      for (const seg of route.segments) {
        if (!best || seg.seq > best.seq)
          best = { kind: 'segment', playerId: route.playerId, seq: seg.seq, floorBefore: seg.floorBefore }
      }
    }
    for (const t of ballTransfers) {
      if (!best || t.seq > best.seq) best = { kind: 'transfer', seq: t.seq, floorBefore: t.floorBefore }
    }
    // Marks share the counter, so an annotation drawn after a cut undoes before
    // it — one chronological history, not a separate annotation history.
    for (const m of marks) {
      if (!best || m.seq > best.seq) best = { kind: 'mark', id: m.id, seq: m.seq, floorBefore: m.floorBefore }
    }
    if (!best) return

    // Undo is the one action that winds the visible-lines cutoff back, so that
    // removing a line also un-hides whatever drawing it pushed off the board.
    // `null` (or absent, on a play saved before this was recorded) means nothing
    // had been retired when it was drawn.
    setRetiredSeq(best.floorBefore ?? -Infinity)

    leaveWatch()
    setGesture(null)

    if (best.kind === 'segment') {
      const targetId = best.playerId
      const route = routes.find((r) => r.playerId === targetId)
      if (!route) return
      const trimmedSegments = route.segments.slice(0, -1)
  
      // With strokes left, the player stands at the end of the last one and their
      // authored start must not move — playback begins from it. With none left,
      // they go back to where the removed stroke set off from.
      const origin = route.segments[route.segments.length - 1].points[0]
      if (trimmedSegments.length === 0 && origin) {
        setPlayers((prev) => prev.map((p) => (p.id === targetId ? { ...p, x: origin.x, y: origin.y } : p)))
      }
      setRoutes((prev) =>
        trimmedSegments.length > 0
          ? prev.map((r) => (r.playerId === targetId ? { ...r, segments: trimmedSegments } : r))
          : prev.filter((r) => r.playerId !== targetId),
      )
    } else if (best.kind === 'mark') {
      // Removed by id rather than by position. `marks` is append-only and
      // seq-ordered, so the two agree today — but an annotation leaves nothing
      // else behind, and matching the id is what keeps this honest if that
      // invariant is ever broken.
      const targetId = best.id
      setMarks((prev) => prev.filter((m) => m.id !== targetId))
    } else {
      const last = ballTransfers[ballTransfers.length - 1]
      const origin = last.points.length > 0 ? last.points[0] : null
      if (last.fromId === null) {
        // Undoing a pickup: the ball goes back to lying where it was picked up
        // from, which is exactly the tail of the recorded line.
        setBallHolderId(null)
        if (origin) setBallLoosePos(origin)
      } else {
        // Undoing a throw or a put-down: back into the previous holder's hands,
        // at the offset the line's tail records against where they stand.
        const fromPos = restingPositions.get(last.fromId)
        if (fromPos && origin) {
          setBallOffset({ x: origin.x - fromPos.x, y: origin.y - fromPos.y })
        }
        setBallHolderId(last.fromId)
        setBallLoosePos(null)
      }
      setBallTransfers((prev) => prev.slice(0, -1))
    }
  }, [routes, ballTransfers, marks, restingPositions, leaveWatch, setGesture])

  const canUndoLastAction = useMemo(
    () => hasActions({ routes, ballTransfers, marks }),
    [routes, ballTransfers, marks],
  )

  // Moving on is the answer to "save this?". The take itself is kept regardless.
  useEffect(() => {
    if (canUndoLastAction && !watching) setIsOffered(false)
  }, [canUndoLastAction, watching])

  /** The recording in progress as a play: where everyone started, and everything drawn since. */
  const snapshot = useCallback((): Play => {
    const now = new Date().toISOString()
    const line = <L extends { points: Point[] }>(l: L): L => ({ ...l, points: l.points.map(tenth) })
    return {
      id: uuid(),
      name: '',
      createdAt: now,
      updatedAt: now,
      players: players.map((p) => ({ ...p, ...tenth(p) })),
      routes: routes.map((r) => ({ ...r, segments: r.segments.map(line) })),
      courtType,
      ballHolderId,
      ballOffset,
      ballLoose: ballLoosePos,
      ballTransfers: ballTransfers.map(line),
      marks,
      isFormationOnly: routes.every((r) => r.segments.length === 0) && ballTransfers.length === 0,
    }
  }, [players, routes, courtType, ballHolderId, ballOffset, ballLoosePos, ballTransfers, marks])

  // --- Between watching and drawing --------------------------------------

  /** Drops every line and lays the board out as `formation`. */
  const layOut = useCallback((formation: Formation) => {
    setPlayers(formation.players)
    setRoutes([])
    setBallTransfers([])
    setMarks([])
    setBallHolderId(formation.ballHolderId)
    setBallOffset(formation.ballOffset)
    setBallLoosePos(formation.ballLoosePos)
    // `seqRef` is left running: order only has to increase, and a counter that
    // never goes back can't land a new line under an old cutoff.
    setRetiredSeq(-Infinity)
    setPendingErase(null)
    setSelectedPlayerId(null)
    setGesture(null)
    setBallHint(null)
  }, [setGesture])

  const bankBoard = useCallback(
    (): BankedBoard => ({
      board: {
        players,
        routes,
        ballTransfers,
        marks,
        ballOffset,
        ballHolderId,
        ballLoosePos,
        seq: seqRef.current,
        retiredSeq,
      },
      courtType,
      stash: courtStash.current,
    }),
    [
      players,
      routes,
      ballTransfers,
      marks,
      ballOffset,
      ballHolderId,
      ballLoosePos,
      retiredSeq,
      courtType,
    ],
  )

  /**
   * Makes the watched play's formation at time `t` the live board. Whatever drawn
   * work that costs is banked for undo.
   */
  const adoptWatched = useCallback(
    (t: number) => {
      if (!watching) return
      const { play } = watching
      const bank = bankBoard()
      // Both courts always hold the same squad. A play that brings a different one
      // leaves no board that still matches it; otherwise only the board on the
      // play's own court is replaced, and the other is put away as usual.
      const sameSquad =
        play.players.length === players.length &&
        play.players.every((p) => players.some((q) => q.id === p.id))
      const others = Object.values(bank.stash).filter((b) => !!b)
      let lost: CourtBoard[]
      if (!sameSquad) {
        lost = [bank.board, ...others]
        courtStash.current = {}
      } else if (play.courtType === courtType) {
        lost = [bank.board]
      } else {
        const replaced = bank.stash[play.courtType]
        lost = replaced ? [replaced] : []
        courtStash.current = { ...bank.stash, [courtType]: bank.board }
      }
      setCourtTypeRaw(play.courtType)
      layOut(formationAt(play, watchTimeline, t, currentBallRadius))
      if (lost.some(hasActions)) setPendingErase({ kind: 'replace', ...bank })
      leaveWatch()
    },
    [watching, watchTimeline, currentBallRadius, players, courtType, bankBoard, layOut, leaveWatch],
  )

  /*
   * Substitutes one on-court player for another roster player, in place — same
   * exact spot, same drawn routes, same ball history, just relabeled. Deliberately
   * a rename rather than a remove+add: remove+add would place the incoming player
   * via pickFreeSpot (not necessarily where the coach wants them) and would drop
   * everything already drawn for that slot.
   */
  
  const swapPlayerOnCourt = useCallback((outgoingId: string, incoming: RosterPlayer) => {
    setPendingErase(null)
    substituteInTake(outgoingId, incoming)
    // The same rename on the other court's stashed board, so the squad matches
    // across the switch: the incoming player inherits the outgoing one's spot
    // and drawn work *there* too. Outside the updater — StrictMode.
    courtStash.current = substituteInStash(courtStash.current, outgoingId, {
      id: incoming.id,
      number: incoming.number,
      name: incoming.name,
      photoUrl: incoming.photo,
    })
    setPlayers((prev) => {
      if (prev.some((p) => p.id === incoming.id)) return prev
      return prev.map((p) =>
        p.id === outgoingId
          ? { ...p, id: incoming.id, number: incoming.number, name: incoming.name, photoUrl: incoming.photo }
          : p,
      )
    })
    setRoutes((prev) => prev.map((r) => (r.playerId === outgoingId ? { ...r, playerId: incoming.id } : r)))
    setBallTransfers((prev) =>
      prev.map((t) => ({
        ...t,
        fromId: t.fromId === outgoingId ? incoming.id : t.fromId,
        toId: t.toId === outgoingId ? incoming.id : t.toId,
      })),
    )
    setBallHolderId((current) => (current === outgoingId ? incoming.id : current))
    setSelectedPlayerId((current) => (current === outgoingId ? incoming.id : current))
  }, [substituteInTake])

  // Where each player currently *stands*, ignoring playback...


  /**
   * Where each player currently *stands*, ignoring playback — the end of their
   * drawn route, or their start spot if they have none. This is what drag mode
   * shows and what the ball is dropped against.
   *
   * Note it is derived, never stored: `player.x/y` stays the start-of-play
   * position, because route points are absolute and chain forward from it
   * (see flattenRoute). Writing the drag end back into player.x/y would make
   * playback jump backwards and replay the route.
   */

  // --- Strokes: starting and following ----------------------------------

  /**
   * A press on a player, the ball or bare court. Returns whether a stroke began,
   * so the caller knows if this finger is the one to follow.
   *
   * One stroke at a time — with one exception. Bare court is always live ink, so
   * a resting palm starts a mark without meaning to; until it has actually moved,
   * a deliberate press takes over from it.
   *
   * There is no marker mode, and the tokens keep listening, so a stroke can't
   * *start* on top of a player (ringing one means starting outside the token and
   * swinging through) — accepted, and in the README's known gaps.
   */
  const startGesture = useCallback(
    (kind: Gesture['kind'], press: Point, playerId?: string): boolean => {
      wasStrokeRef.current = false
      if (kind === 'ball' ? mode !== 'drag' : kind === 'player' && mode === 'position') return false
      const live = gestureRef.current
      if (live && !(live.kind === 'mark' && !live.moved)) return false

      // Watching isn't authoring, and nor is typing a name.
      if (isPlaying || (isNaming && offerSave)) return false
      // A gallery play takes the explicit "Continue from position" button instead:
      // a stray palm there would cost the board underneath. Grabbing a piece is
      // clearly an attempt to move it, but a tap on bare court is a coach pointing
      // at something, so that has to become a drag first.
      if (watching?.source === 'saved') {
        if (kind !== 'mark') {
          setNudge((n) => n + 1)
          return false
        }
        setGesture({ kind, press, moved: false, points: [press], isRefused: true })
        return true
      }

      let start = press
      if (kind === 'player') {
        // On a finished recording, drawing carries on from what is on screen. The
        // board isn't replaced until the finger moves — see `extendGesture`.
        const from =
          watching?.source === 'take'
            ? playersAt(watching.play, watchTimeline, playbackT).find((p) => p.id === playerId)
            : restingPositions.get(playerId!)
        if (!from) return false
        start = { x: from.x, y: from.y }
      }
      setBallHint(null)
      setGesture({ kind, playerId, press, moved: false, points: [start] })
      return true
    },
    [
      mode,
      isPlaying,
      isNaming,
      offerSave,
      watching,
      watchTimeline,
      playbackT,
      leaveWatch,
      restingPositions,
      setGesture,
    ],
  )

  /** The finger moved, or lifted (`isFinal`) — which must count exactly, or a pass can fall short. */
  const extendGesture = useCallback(
    (x: number, y: number, isFinal = false) => {
      const live = gestureRef.current
      if (!live) return
      if (!live.moved && Math.hypot(x - live.press.x, y - live.press.y) < MIN_GESTURE_LENGTH) return
      if (live.isRefused) {
        setGesture(null)
        setNudge((n) => n + 1)
        return
      }
      const last = live.points[live.points.length - 1]
      const step = Math.hypot(x - last.x, y - last.y)
      if (live.moved && step < (isFinal ? 0.1 : MIN_POINT_SPACING)) return
      const next = { ...live, moved: true, points: [...live.points, { x, y }] }
      wasStrokeRef.current = true
      if (latest.current.watching?.source === 'take') {
        // Now it is a stroke, so the recording gives way to a board to draw on.
        // Flushed because the release may arrive before React would render it.
        flushSync(() => {
          latest.current.adoptWatched(latest.current.playbackT)
          setGesture(next)
        })
        return
      }
      setGesture(next)
    },
    [setGesture],
  )

  // --- Ball dragging (drag mode) ---------------------------------------

  /**
   * Release. Land it in a player's catch radius and they take possession, as
   * before. Land it anywhere else — including out of bounds, which is the whole
   * point — and the ball simply lies there until someone comes to get it.
   */
  const commitBall = useCallback((points: Point[]) => {
    supersedeErase('routes')

    // Where the ball *was* before this drag, so a recorded move starts from the
    // right place whether it was in someone's hands or on the floor.
    const fromId = ballHolderId
    const origin = fromId
      ? (() => {
          // Not `points[0]` — that's the raw press position, so grabbing the
          // token off-centre would skew the arrow.
          const rest = restingPositions.get(fromId) ?? { x: 0, y: 0 }
          return { x: rest.x + ballOffset.x, y: rest.y + ballOffset.y }
        })()
      : ballLoosePos

    const drop = clampToCourt(
      points[points.length - 1],
      courtType,
      looseBallMargin(currentBallRadius),
    )
    const closest = nearestCatcher(
      drop,
      players
        .filter((p) => p.id !== ballHolderId)
        .map((p) => ({ id: p.id, pos: restingPositions.get(p.id) ?? { x: p.x, y: p.y } })),
      passCatchRadius(currentPlayerRadius),
    )

    // The drag is a pointing device, not a flight path — what's kept is the straight
    // line from where the ball was to where it lands, however loopy the stroke was.
    // These are the same two spots `ballPosition` interpolates between during
    // playback, so the drawn arrow and the flying ball share one geometry. Storing
    // the raw stroke would paint a path the ball never follows.
    const record = (landing: Point, toId: string | null) => {
      if (!origin) return
      // Taken outside the updater — those run twice under StrictMode.
      const stamp = stampLine()
      setBallTransfers((prev) => [
        ...prev,
        { fromId, toId, points: [origin, landing], ...stamp },
      ])
    }

    if (!closest) {
      if (fromId) {
        record(drop, null)
      } else {
        // Nudging a ball that was already loose isn't a second action — it's the
        // same one, re-aimed. If a put-down put it there, that put-down's landing
        // point has to move with it: playback reads the end state back off the
        // recorded line, so leaving it behind would make the ball jump to the old
        // spot the moment the play finishes.
        //
        // Consequence worth knowing: a nudge is not its own action, so undo
        // after one reverts the whole put-down rather than the nudge. That's
        // the price of not filling the timeline with a slot per adjustment.
        setBallTransfers((prev) => {
          const last = prev[prev.length - 1]
          if (!last || last.toId !== null || last.points.length === 0) return prev
          return [
            ...prev.slice(0, -1),
            { ...last, points: [...last.points.slice(0, -1), drop] },
          ]
        })
      }
      setBallHolderId(null)
      setBallLoosePos(drop)
      setBallHint(null)
      return
    }

    // Rest the ball where it was dropped relative to the catcher, pushed out
    // along that same direction far enough not to overlap their token.
    const offset = restingOffset(
      drop,
      closest.pos,
      ballMinGap(currentBallRadius, currentPlayerRadius),
      DEFAULT_BALL_OFFSET,
    )
    record({ x: closest.pos.x + offset.x, y: closest.pos.y + offset.y }, closest.id)
    setBallHolderId(closest.id)
    setBallLoosePos(null)
    setBallOffset(offset)
    setBallHint(null)
  }, [
    supersedeErase,
    players,
    ballHolderId,
    ballLoosePos,
    ballOffset,
    restingPositions,
    stampLine,
    courtType,
    currentBallRadius,
    currentPlayerRadius,
  ])

  const dismissBallHint = useCallback(() => setBallHint(null), [])

  const setMaxVisibleLines = useCallback((value: number) => {
    setSettings(settingsStore.save({ ...settings, maxVisibleLines: value }))
    // Changing the budget re-opens the question of what's too old to show.
    // Without this, moving the slider from 3 to 6 would reveal nothing — the
    // retired cutoff would still be holding the older lines down, and the
    // setting would read as broken. It re-derives from the board immediately.
    setRetiredSeq(-Infinity)
  }, [settings])

  /**
   * Growing the ball would let a puck already at rest overlap its carrier, so
   * the resting offset is pushed back out to the new minimum gap right away
   * rather than waiting for the next drag.
   */
  const pushBallClear = useCallback((gap: number) => {
    setBallOffset((offset) => {
      const len = Math.hypot(offset.x, offset.y)
      if (len >= gap) return offset
      if (len < 0.001) return { x: gap, y: 0 }
      return { x: (offset.x / len) * gap, y: (offset.y / len) * gap }
    })
  }, [])

  /** Writes through to the court currently on screen only — the other court's
   *  sizes are left exactly as the coach last set them. */
  const setCourtSize = useCallback((key: keyof CourtSizes, value: number) => {
    const next = settingsStore.save({
      ...settings,
      sizes: {
        ...settings.sizes,
        [shownCourtType]: { ...settings.sizes[shownCourtType], [key]: value },
      },
    })
    setSettings(next)
    // The live ball only cares about the live court's sizes.
    if (shownCourtType !== courtType) return
    const size = next.sizes[courtType]
    pushBallClear(ballMinGap(size.ballRadius, size.playerRadius))
  }, [settings, courtType, shownCourtType, pushBallClear])

  const setBallRadius = useCallback((value: number) => {
    setCourtSize('ballRadius', value)
  }, [setCourtSize])

  /** Same reasoning as the ball: a bigger token can swallow a puck already at rest. */
  const setPlayerRadius = useCallback((value: number) => {
    setCourtSize('playerRadius', value)
  }, [setCourtSize])

  /**
   * Hands the ball to a player directly — this sets who has it *at the start*
   * of the play. Any recorded throws go with it: `ballTransfers` is a chain
   * anchored to the previous starting holder, so keeping it would leave the
   * resting state and playback disagreeing about who ends up with the ball.
   * Player routes are untouched.
   */
  const setBallHolder = useCallback((id: string) => {
    setBallHolderId(id)
    setBallLoosePos(null)
    setBallTransfers([])
    setBallOffset(DEFAULT_BALL_OFFSET)
    setGesture(null)
    setBallHint(null)
  }, [setGesture])

  // --- Freehand route drawing ------------------------------------------

  /** Adds a finished stroke to a player's route. */
  const commitRoute = useCallback((gesture: { playerId: string; points: Point[] }) => {
    supersedeErase('routes')

    /**
     * In drag mode the coach never picks a style: a player carrying the ball
     * draws a squiggle, everyone else draws a solid motion line. The ball's own
     * travel is not a route segment at all — see ballTransfers.
     */
    const segmentType: LineType =
      mode === 'drag' ? (ballHolderId === gesture.playerId ? 'carry' : 'motion') : lineType

    const newSegment: RouteSegment = {
      type: segmentType,
      points: gesture.points,
      ...stampLine(),
    }
    setRoutes((prev) => {
      const existing = prev.find((r) => r.playerId === gesture.playerId)
      if (!existing) return [...prev, { playerId: gesture.playerId, segments: [newSegment] }]
      return prev.map((r) =>
        r.playerId === gesture.playerId ? { ...r, segments: [...r.segments, newSegment] } : r,
      )
    })

    // Draw mode infers possession from the stroke that was drawn. Drag mode
    // doesn't — there the ball is dragged explicitly, so a player drag never
    // changes who has it. The one exception is a ball lying on the floor:
    // walking onto it picks it up, which is how an inbounder collects the ball
    // after it has been placed out of bounds.
    if (mode !== 'draw') {
      if (!ballLoosePos) return
      const end = gesture.points[gesture.points.length - 1]
      if (Math.hypot(end.x - ballLoosePos.x, end.y - ballLoosePos.y) > passCatchRadius(currentPlayerRadius)) return

      const offset = restingOffset(
        ballLoosePos,
        end,
        ballMinGap(currentBallRadius, currentPlayerRadius),
        DEFAULT_BALL_OFFSET,
      )
      // Recorded as its own action *after* the move, so playback walks the
      // player over first and only then hands them the ball. The line is the
      // short hop from where the ball lay to where it ends up resting against
      // them — `ballPosition` reads both ends straight back off it.
      const pickupStamp = stampLine()
      setBallTransfers((prev) => [
        ...prev,
        {
          fromId: null,
          toId: gesture.playerId,
          points: [{ ...ballLoosePos }, { x: end.x + offset.x, y: end.y + offset.y }],
          ...pickupStamp,
        },
      ])
      setBallHolderId(gesture.playerId)
      setBallLoosePos(null)
      setBallOffset(offset)
      return
    }

    if (lineType === 'dribble') {
      setBallHolderId(gesture.playerId)
    } else if (lineType === 'pass') {
      const endPoint = gesture.points[gesture.points.length - 1]
      let closest: { id: string; dist: number } | null = null
      for (const p of players) {
        if (p.id === gesture.playerId) continue
        const route = routes.find((r) => r.playerId === p.id)
        const pos = routeEndPoint(route, { x: p.x, y: p.y })
        const dist = Math.hypot(pos.x - endPoint.x, pos.y - endPoint.y)
        if (dist <= passCatchRadius(currentPlayerRadius) && (!closest || dist < closest.dist))
          closest = { id: p.id, dist }
      }
      if (closest) setBallHolderId(closest.id)
    }
  }, [
    supersedeErase,
    lineType,
    players,
    routes,
    mode,
    ballHolderId,
    ballLoosePos,
    stampLine,
    currentBallRadius,
    currentPlayerRadius,
  ])

  // --- Free draw --------------------------------------------------------

  /** Adds a finished annotation stroke. */
  const commitMark = useCallback((points: Point[]) => {
    // Only the free-draw undo: a new scribble has nothing to do with the token
    // arrows, so the "R" undo is left standing.
    supersedeErase('marks')

    // Rounded to whole court units at the boundary. The raw values are quotients
    // of the display scale (237.41666666666666), which is ~3x the bytes in
    // localStorage for precision finer than a pixel on any screen this runs on.
    // flipPoint is `W - x`, so integers stay integers and a flip stays exact.
    const snapped = points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
    // Stamped outside the updater: StrictMode double-invokes those, which would
    // burn two counter values per stroke.
    const stamp = stampLine()
    setMarks((prev) => [...prev, { id: uuid(), points: snapped, ...stamp }].slice(-MAX_MARKS))
  }, [stampLine, supersedeErase])

  /** The finger lifted, or the touch was taken away. A tap leaves nothing behind. */
  const endGesture = useCallback(() => {
    const done = gestureRef.current
    if (!done) return
    setGesture(null)
    if (!done.moved) return
    if (done.kind === 'ball') commitBall(done.points)
    else if (done.kind === 'mark') commitMark(done.points)
    else commitRoute({ playerId: done.playerId!, points: done.points })
  }, [setGesture, commitBall, commitMark, commitRoute])

  const clearRoute = useCallback((playerId: string) => {
    setRoutes((prev) => prev.filter((r) => r.playerId !== playerId))
  }, [])

  const clearAllRoutes = useCallback(() => {
    // R after watching a recording means "from the top": its starting formation.
    if (watching?.source === 'take') {
      adoptWatched(0)
      return
    }
    leaveWatch()

    // R mid-recording restarts the take. `players` still holds the starting
    // formation, because recording keeps all movement in the routes — so unlike
    // the ordinary erase below, nobody's end position is banked.
    if (isRecording) {
      if (!hasActions({ routes, ballTransfers, marks })) return
      const start = readyPlay(snapshot(), DEFAULT_BALL_OFFSET)
      const formation = formationAt(start, buildTimeline(start), 0, currentBallRadius)
      const bank = bankBoard()
      layOut({ ...formation, players })
      setPendingErase({ kind: 'restart', ...bank })
      return
    }

    // Nothing to erase, nothing to say. Matters now that there is one undo slot:
    // without this, R on an arrow-free board would take over the pill and bin a
    // live free-draw undo for a press that changed nothing. Same guard the
    // eraser has.
    // Marks that have aged off count as something: they can't be seen, but would
    // still leave Undo lit on an apparently blank board.
    const agedMarks = marks.filter((m) => m.seq < visibleFloor)
    if (routes.length === 0 && ballTransfers.length === 0 && agedMarks.length === 0) return
    // The erase button is a single large tap with no confirm, so bank enough to
    // put the board back — one level, until the next erase.
    setPendingErase({
      kind: 'routes',
      players,
      routes,
      ballTransfers,
      ballOffset,
      ballHolderId,
      ballLoosePos,
      agedMarks,
    })
    // A player's on-screen spot is the end of their route, so wiping the board
    // would teleport everyone back to their authored start. Commit where they
    // ended up first: erasing lines must not undo the arrangement.
    setPlayers((prev) =>
      prev.map((p) => {
        const { x, y } = routeEndPoint(
          routes.find((r) => r.playerId === p.id),
          { x: p.x, y: p.y },
        )
        return { ...p, x, y }
      }),
    )
    setRoutes([])
    setBallTransfers([])
    // Annotations still on show stay: free-draw has its own eraser, and "R" is the
    // token-arrow button. `seqRef` keeps running, as everywhere — winding it back
    // would let a new stroke share its place in the order with a line that Undo
    // can bring back.
    if (agedMarks.length > 0) setMarks((prev) => prev.filter((m) => m.seq >= visibleFloor))
  }, [
    routes,
    players,
    ballTransfers,
    marks,
    ballOffset,
    ballHolderId,
    ballLoosePos,
    visibleFloor,
    watching,
    adoptWatched,
    leaveWatch,
    isRecording,
    snapshot,
    currentBallRadius,
    bankBoard,
    layOut,
  ])

  /**
   * Wipes free-draw annotation and nothing else. Separate button — erasing
   * scribbles must not disturb the play drawn over them. It does take over the
   * undo slot, so the pill on screen is always about the last thing pressed.
   */
  const clearAllMarks = useCallback(() => {
    if (marks.length === 0) return
    leaveWatch()
    setPendingErase({ kind: 'marks', marks })
    setMarks([])
  }, [marks, leaveWatch])

  /** Puts back exactly what the last erase took. One level only. */
  const undoErase = useCallback(() => {
    if (!pendingErase) return
    setPendingErase(null)
    if (pendingErase.kind === 'marks') {
      setMarks(pendingErase.marks)
      return
    }
    if (pendingErase.kind === 'routes') {
      setPlayers(pendingErase.players)
      setRoutes(pendingErase.routes)
      setBallTransfers(pendingErase.ballTransfers)
      setBallOffset(pendingErase.ballOffset)
      setBallHolderId(pendingErase.ballHolderId)
      setBallLoosePos(pendingErase.ballLoosePos)
      // Added to, not replaced: marks drawn since the erase don't supersede it.
      setMarks((prev) => [...pendingErase.agedMarks, ...prev])
      return
    }
    const { board } = pendingErase
    leaveWatch()
    setGesture(null)
    courtStash.current = pendingErase.stash
    setCourtTypeRaw(pendingErase.courtType)
    setPlayers(board.players)
    setRoutes(board.routes)
    setBallTransfers(board.ballTransfers)
    setMarks(board.marks)
    setBallOffset(board.ballOffset)
    setBallHolderId(board.ballHolderId)
    setBallLoosePos(board.ballLoosePos)
    setRetiredSeq(board.retiredSeq)
    // Record was the mistake, so this takes back the recording too.
    if (pendingErase.kind === 'record') {
      setIsRecording(false)
      lastTakeStore.setDraft(null)
    }
  }, [pendingErase, leaveWatch, setGesture])

  const dismissErase = useCallback(() => setPendingErase(null), [])

  // --- Record, play, save ----------------------------------------------

  const startRecording = useCallback(() => {
    // Recording again after watching usually means "that wasn't right", so it
    // starts from the play's own formation rather than wherever it finished.
    if (watching) {
      adoptWatched(0)
      // Undoing this has to end the recording as well as bring the board back.
      setPendingErase((prev) => (prev?.kind === 'replace' ? { ...prev, kind: 'record' } : prev))
    } else {
      const bank = bankBoard()
      layOut({
        players: players.map((p) => ({ ...p, ...(restingPositions.get(p.id) ?? {}) })),
        ballHolderId,
        ballOffset,
        ballLoosePos,
      })
      if (hasActions(bank.board)) setPendingErase({ kind: 'record', ...bank })
    }
    removedRef.current = []
    setIsOffered(false)
    setIsRecording(true)
  }, [
    watching,
    adoptWatched,
    bankBoard,
    layOut,
    players,
    restingPositions,
    ballHolderId,
    ballOffset,
    ballLoosePos,
  ])

  const stopRecording = useCallback(() => {
    setIsRecording(false)
    lastTakeStore.setDraft(null)
    if (!hasActions({ routes, ballTransfers, marks })) {
      // Nothing to keep, so the previous recording isn't overwritten.
      setBallHint('Nothing was drawn, so nothing was recorded')
      return
    }
    const play = readyPlay(snapshot(), DEFAULT_BALL_OFFSET)
    const isKept = keepTake({ play, saved: false })
    removedRef.current = []
    // The live board goes back to the start of the play, so it matches what is
    // on screen whichever way the coach leaves the recording.
    layOut(formationAt(play, buildTimeline(play), 0, currentBallRadius))
    resetClock()
    setWatching({ play, source: 'take' })
    setIsOffered(true)
    if (!isKept) setBallHint('Storage is full: this recording will be lost when the app closes')
  }, [routes, ballTransfers, marks, snapshot, layOut, currentBallRadius, resetClock, keepTake])

  /** Kept up to date while recording, so a reload or crash costs nothing already drawn. */
  useEffect(() => {
    if (isRecording) lastTakeStore.setDraft(canUndoLastAction ? snapshot() : null)
  }, [isRecording, canUndoLastAction, snapshot])

  const canPlay = !isRecording && (!!watching || !!take)

  /**
   * Puts the last recording on screen. Straight after Stop the board is still at
   * the play's start, so nothing is lost if a touch carries on from it. Once the
   * coach has set up something else, one stray touch would cost that, so it opens
   * held still, with the board waiting underneath.
   */
  const openTake = useCallback(() => {
    if (!take) return
    const play = readyPlay(take.play, DEFAULT_BALL_OFFSET)
    const isUntouched =
      courtType === play.courtType &&
      !canUndoLastAction &&
      isSameFormation(
        { players, ballHolderId, ballOffset, ballLoosePos },
        formationAt(play, buildTimeline(play), 0, currentBallRadius),
      )
    resetClock()
    setIsOffered(true)
    setWatching(
      isUntouched
        ? { play, source: 'take' }
        : { play: { ...play, name: LAST_RECORDING }, source: 'saved' },
    )
  }, [
    take,
    courtType,
    canUndoLastAction,
    players,
    ballHolderId,
    ballOffset,
    ballLoosePos,
    currentBallRadius,
    resetClock,
  ])

  /**
   * Whatever is being watched, else the last recording. Never the live board:
   * only Record makes a play.
   */
  const togglePlay = useCallback(() => {
    if (!canPlay) return
    if (isPlaying) {
      clock.pause()
      return
    }
    // A different court is a lot to take in at once, so show who starts where first.
    const isNewCourt = !watching && take?.play.courtType !== courtType
    if (!watching) openTake()
    setPendingErase(null)
    setIsNaming(false)
    clock.play(isNewCourt ? NEW_COURT_HOLD_SECONDS : 0)
  }, [canPlay, isPlaying, watching, take, courtType, openTake, clock])

  /** Opens a play from the gallery at its starting formation. */
  const watchSaved = useCallback(
    (play: Play) => {
      resetClock()
      setPendingErase(null)
      setIsOffered(false)
      setWatching({ play: readyPlay(play, DEFAULT_BALL_OFFSET), source: 'saved' })
    },
    [resetClock],
  )

  /**
   * Opens the last recording from the gallery. As 'saved', not 'take': the coach
   * may have a different play half-drawn on the board, and it has to survive this.
   */
  const watchTake = useCallback(() => {
    if (!take) return
    resetClock()
    setPendingErase(null)
    setIsOffered(true)
    setWatching({
      play: { ...readyPlay(take.play, DEFAULT_BALL_OFFSET), name: LAST_RECORDING },
      source: 'saved',
    })
  }, [take, resetClock])

  /** Files the replay on offer under a name. Throws if the write fails. */
  const saveOffered = useCallback(
    (name: string) => {
      const play = watching?.play ?? take?.play
      // Said out loud: reporting a save that never happened is the worst outcome here.
      if (!play) throw new Error('There is no play to save.')
      const now = new Date().toISOString()
      localPlayStore.save({ ...play, id: uuid(), name, createdAt: now, updatedAt: now })
      if (take) keepTake({ ...take, saved: true })
      setIsOffered(false)
      setWatching((prev) => prev && { ...prev, play: { ...prev.play, name } })
      setBallHint(`Saved "${name}"`)
    },
    [watching, take, keepTake],
  )

  /** Keeps the on-screen name right when the play being watched is renamed in the gallery. */
  const renameWatched = useCallback((id: string, name: string) => {
    setWatching((prev) => (prev?.play.id === id ? { ...prev, play: { ...prev.play, name } } : prev))
  }, [])

  // --- Acting on the latest state ---------------------------------------

  const latest = useRef(null as unknown as {
    watching: Watching | null
    playbackT: number
    isRecording: boolean
    adoptWatched: (t: number) => void
    startGesture: typeof startGesture
    endGesture: () => void
    startRecording: () => void
    stopRecording: () => void
    togglePlay: () => void
    undoLastAction: () => void
    clearAllRoutes: () => void
    clearAllMarks: () => void
    flipBoard: (axis: FlipAxis) => void
  })
  latest.current = {
    watching,
    playbackT,
    isRecording,
    adoptWatched,
    startGesture,
    endGesture,
    startRecording,
    stopRecording,
    togglePlay,
    undoLastAction,
    clearAllRoutes,
    clearAllMarks,
    flipBoard,
  }

  /** Ends whatever stroke is live and renders the result, so the next thing sees it. */
  const finishGesture = useCallback(() => {
    if (gestureRef.current) flushSync(() => latest.current.endGesture())
  }, [])

  /**
   * What the buttons and fingers call. Each goes through `latest`, because touches
   * arrive faster than renders; and each button finishes a live stroke first, so
   * pressing Stop with a finger still down keeps the cut being drawn.
   */
  const controls = useMemo(() => {
    let lastRecordPress = -Infinity
    return {
      startGesture: (kind: Gesture['kind'], press: Point, playerId?: string) =>
        latest.current.startGesture(kind, press, playerId),
      finishGesture,
      toggleRecord: () => {
        const now = performance.now()
        if (now - lastRecordPress < RECORD_BOUNCE_MS) return
        lastRecordPress = now
        finishGesture()
        if (latest.current.isRecording) latest.current.stopRecording()
        else latest.current.startRecording()
      },
      togglePlay: () => {
        finishGesture()
        latest.current.togglePlay()
      },
      undoLastAction: () => {
        finishGesture()
        latest.current.undoLastAction()
      },
      clearAllRoutes: () => {
        finishGesture()
        latest.current.clearAllRoutes()
      },
      clearAllMarks: () => {
        finishGesture()
        latest.current.clearAllMarks()
      },
      flipBoard: (axis: FlipAxis) => {
        finishGesture()
        latest.current.flipBoard(axis)
      },
    }
  }, [finishGesture])

  // --- What is on screen --------------------------------------------------

  /** The live board: each player at the end of their route, or under the finger dragging them. */
  const livePlayers = useMemo(
    () =>
      mode !== 'drag'
        ? players
        : players.map((p) => {
            // Mid-drag the gesture hasn't been committed to a route yet, so follow
            // its tip — that's what makes the player move with the cursor.
            const dragging = drawGesture?.playerId === p.id ? drawGesture.points : null
            const pos = dragging?.[dragging.length - 1] ?? restingPositions.get(p.id)
            return pos ? { ...p, x: pos.x, y: pos.y } : p
          }),
    [players, restingPositions, mode, drawGesture],
  )

  /** Live ball: in its holder's hands, or on the floor. */
  const liveBall = useMemo<Point | null>(() => {
    const holder = livePlayers.find((p) => p.id === ballHolderId)
    if (holder)
      return clampToCourt(
        { x: holder.x + ballOffset.x, y: holder.y + ballOffset.y },
        courtType,
        ballEdgeMargin(currentBallRadius),
      )
    return ballLoosePos && clampToCourt(ballLoosePos, courtType, looseBallMargin(currentBallRadius))
  }, [livePlayers, ballHolderId, ballOffset, ballLoosePos, courtType, currentBallRadius])

  /**
   * The one place that decides between the live board and a watched play. The
   * renderer draws whichever it is handed and never has to ask.
   */
  const shown = useMemo(() => {
    if (!watching) {
      return {
        players: livePlayers,
        rawPlayers: players,
        routes,
        ballTransfers: ballTransfers.map((t) => drawnTransfer(t, courtType, currentBallRadius)),
        marks,
        visibleFloor,
        ballHolderId,
        ballLoosePos,
        ballPosition: liveBall,
      }
    }
    const { play } = watching
    return {
      players: playersAt(play, watchTimeline, playbackT),
      rawPlayers: play.players,
      ...linesAt(play, watchTimeline, playbackT, currentBallRadius, settings.maxVisibleLines),
      // Already limited by `linesAt`, which knows what has been drawn by now.
      visibleFloor: -Infinity,
      ballHolderId: play.ballHolderId,
      ballLoosePos: play.ballLoose,
      ballPosition: ballAt(play, watchTimeline, playbackT, currentBallRadius),
    }
  }, [
    watching,
    watchTimeline,
    playbackT,
    livePlayers,
    players,
    routes,
    ballTransfers,
    marks,
    visibleFloor,
    ballHolderId,
    ballLoosePos,
    liveBall,
    settings.maxVisibleLines,
    currentBallRadius,
    courtType,
  ])

  return {
    settings,
    ballRadius: currentBallRadius,
    playerRadius: currentPlayerRadius,
    setMaxVisibleLines,
    setBallRadius,
    setPlayerRadius,
    // The board on screen: the live one, or the play being watched.
    ...shown,
    courtType: shownCourtType,
    courtDimensions: COURT_DIMENSIONS[shownCourtType],
    setCourtType,
    selectedPlayerId,
    mode,
    lineType,
    ballOffset,
    ballGesture,
    ballHint,
    drawGesture,
    markGesture,
    isPlaying,
    speed,
    playbackT,
    onCourtIds,
    courtIsFull,
    setMode,
    setLineType,
    setSpeed,
    selectPlayer,
    clearSelection,
    movePlayer,
    addPlayerToCourt,
    removePlayerFromCourt,
    swapPlayerOnCourt,
    canUndoLastAction,
    syncCourtWithRoster,
    setBallHolder,
    dismissBallHint,
    clearRoute,
    /**
     * The one erase currently offered for undo, or null. Only the kind leaves
     * the hook — the toast needs to know which button filled the slot, never
     * what the snapshot holds.
     */
    pendingErase: pendingErase && { kind: pendingErase.kind },
    undoErase,
    dismissErase,
    isRecording,
    canPlay,
    ...controls,
    extendGesture,
    /** Did the latest press become a stroke? If so, its release is not a tap. */
    wasStroke: () => wasStrokeRef.current,
    /** Which kind of play is on screen instead of the live board, and its name if it has one. */
    watching: watching && { source: watching.source, name: watching.play.name },
    nudge,
    watchSaved,
    watchTake,
    leaveWatch,
    /** Turns the play on screen, as it stands, into the live board. */
    continueFromWatched: () => adoptWatched(playbackT),
    take,
    /** True while the replay on screen, or the recording just made, is unsaved. */
    offerSave,
    isNaming: isNaming && offerSave,
    setIsNaming,
    draftName,
    setDraftName,
    renameWatched,
    saveOffered,
  }
}
