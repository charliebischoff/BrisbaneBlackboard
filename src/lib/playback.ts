/**
 * Playing a recorded play back: what is on the board at any moment of it.
 *
 * Everything here is a pure function of a play and a clock reading from 0 to 1,
 * free of React and of the editor's own state. That is what lets the court and
 * the gallery's little previews run the same animation from the same code, and
 * what makes it checkable headlessly.
 *
 * Timing is tidied rather than real: actions run one after another in the order
 * they were drawn, with the coach's pauses left out. Two things never move at
 * once.
 */
import type { BallTransfer, CourtType, FreeDrawMark, Play, Player, PlayerRoute, Point, RosterPlayer } from '../types'
import { ballEdgeMargin, clampToCourt, looseBallMargin } from './ballPlacement'
import { COURT_DIMENSIONS } from './court'
import { normalizeSequence } from './playSequence'
import { FlipAxis, flipPoint, flipVector, pathLength, pointAtFraction, pointsUpTo } from './routeGeometry'

/**
 * How fast things move, in court units a second. Per court because a unit is a
 * different distance on each; both work out at about the same speed over the floor.
 */
const MOVE_SPEED: Record<CourtType, number> = { half: 145, full: 215 }

/**
 * Seconds each action takes: its length at speed, held between limits. Every
 * action is timed on its own, so a long run or a scribble can never squeeze the
 * cuts either side of it into a blink. The ball travels faster than a player, and
 * a pen mark is quick because it isn't the play.
 */
const PACE: Record<'move' | 'transfer' | 'mark', { faster: number; min: number; max: number }> = {
  move: { faster: 1, min: 0.6, max: 1.8 },
  transfer: { faster: 2.5, min: 0.35, max: 0.7 },
  mark: { faster: 2.5, min: 0.35, max: 0.7 },
}

/** A play with every optional field filled in, so nothing downstream has a legacy branch. */
export interface ReadyPlay extends Play {
  ballOffset: Point
  ballLoose: Point | null
  ballTransfers: BallTransfer[]
  marks: FreeDrawMark[]
}

export interface TimelineEvent {
  seq: number
  kind: 'move' | 'transfer' | 'mark'
  /** Set on a move. */
  playerId?: string
  /** Set on a transfer; null = the floor, not a player. See BallTransfer. */
  fromId?: string | null
  toId?: string | null
  points: Point[]
  seconds: number
  tStart: number
  tEnd: number
}

/**
 * Can this record be drawn at all? Plays come off disk mid-game, and one damaged
 * record must not take the whole gallery down with it.
 */
export function isDrawable(play: Play): boolean {
  const point = (p: unknown) =>
    !!p && Number.isFinite((p as Point).x) && Number.isFinite((p as Point).y)
  const line = (l: { points?: unknown } | null) =>
    !!l && Array.isArray(l.points) && l.points.length > 0 && l.points.every(point)
  return (
    (play.courtType == null || Object.keys(COURT_DIMENSIONS).includes(play.courtType)) &&
    Array.isArray(play.players) &&
    play.players.every(point) &&
    Array.isArray(play.routes) &&
    play.routes.every((r) => !!r && Array.isArray(r.segments) && r.segments.every(line)) &&
    (play.ballTransfers == null ||
      (Array.isArray(play.ballTransfers) && play.ballTransfers.every(line))) &&
    (play.marks == null || (Array.isArray(play.marks) && play.marks.every(line)))
  )
}

/** Fills in whatever a play saved by an older build is missing. */
export function readyPlay(play: Play, defaultBallOffset: Point): ReadyPlay {
  const seq = normalizeSequence(play.routes, play.ballTransfers ?? [], play.marks ?? [])
  // A ball saved on the floor has no holder on purpose, so "give it to someone"
  // must not fire there — that is only for plays from before it was tracked.
  const loose = play.ballLoose ?? null
  return {
    ...play,
    courtType: play.courtType ?? 'half',
    routes: seq.routes,
    ballTransfers: seq.transfers,
    marks: seq.marks,
    ballLoose: loose,
    ballHolderId: loose ? null : play.ballHolderId ?? play.players[0]?.id ?? null,
    ballOffset: play.ballOffset ?? defaultBallOffset,
  }
}

/**
 * Every drawn action in authoring order, each with its own window of the 0→1
 * clock. Windows never overlap, which is what makes "A cuts, A passes, B cuts"
 * read correctly.
 */
export function buildTimeline(
  play: Pick<ReadyPlay, 'courtType' | 'routes' | 'ballTransfers' | 'marks'>,
): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const add = (
    kind: TimelineEvent['kind'],
    line: { seq: number; points: Point[] },
    who: Partial<TimelineEvent> = {},
  ) => {
    const { faster, min, max } = PACE[kind]
    const seconds = pathLength(line.points) / (MOVE_SPEED[play.courtType] * faster)
    events.push({
      ...who,
      kind,
      seq: line.seq,
      points: line.points,
      seconds: Math.min(max, Math.max(min, seconds)),
      tStart: 0,
      tEnd: 0,
    })
  }

  for (const route of play.routes)
    for (const segment of route.segments) add('move', segment, { playerId: route.playerId })
  for (const t of play.ballTransfers) add('transfer', t, { fromId: t.fromId, toId: t.toId })
  for (const mark of play.marks) add('mark', mark)

  events.sort((a, b) => a.seq - b.seq)

  const total = durationOf(events)
  let running = 0
  for (const e of events) {
    e.tStart = running / total
    running += e.seconds
    e.tEnd = running / total
  }
  return events
}

/** Seconds for the whole play. */
export function durationOf(timeline: TimelineEvent[]): number {
  // Never zero: a bare formation still has to survive being divided by.
  return Math.max(0.1, timeline.reduce((sum, e) => sum + e.seconds, 0))
}

/** How far through its own window an event is at `t`, 0 to 1. */
function progressOf(event: TimelineEvent, t: number): number {
  if (t >= event.tEnd) return 1
  if (t <= event.tStart) return 0
  return (t - event.tStart) / (event.tEnd - event.tStart)
}

/** Everyone's position at `t`: partway along a live stroke, otherwise standing where the last one left them. */
export function playersAt(play: ReadyPlay, timeline: TimelineEvent[], t: number): Player[] {
  const moved = new Map<string, Point>()
  for (const event of timeline) {
    if (event.kind !== 'move' || t <= event.tStart) continue
    moved.set(event.playerId!, pointAtFraction(event.points, progressOf(event, t)))
  }
  return play.players.map((p) => {
    const at = moved.get(p.id)
    return at ? { ...p, x: at.x, y: at.y } : p
  })
}

/**
 * Where the ball is at `t` — derived from the players rather than given a path
 * of its own, so it stays glued to its carrier.
 *
 * `ballOffset` is a single value describing only the *last* hold, so it can't
 * place the ball during earlier ones. Each throw's stored line records both its
 * attachment points, so the offset is read back off that instead, against where
 * the player stood when the throw happened.
 */
export function ballAt(play: ReadyPlay, timeline: TimelineEvent[], t: number, ballRadius: number): Point | null {
  const edge = ballEdgeMargin(ballRadius)
  const floor = looseBallMargin(ballRadius)
  const now = playersAt(play, timeline, t)

  const attached = (event: TimelineEvent, end: 'from' | 'to'): Point | null => {
    const id = end === 'from' ? event.fromId : event.toId
    const anchor = event.points[end === 'from' ? 0 : event.points.length - 1]
    if (id == null) return clampToCourt(anchor, play.courtType, floor)
    const pos = now.find((p) => p.id === id)
    const then = playersAt(play, timeline, event.tStart).find((p) => p.id === id)
    if (!pos || !then) return null
    return clampToCourt(
      { x: pos.x + (anchor.x - then.x), y: pos.y + (anchor.y - then.y) },
      play.courtType,
      edge,
    )
  }

  let previous: TimelineEvent | null = null
  for (const event of timeline) {
    if (event.kind !== 'transfer') continue
    // Before a throw, the ball is wherever the one before it left it.
    if (t < event.tStart) return previous ? attached(previous, 'to') : attached(event, 'from')
    if (t < event.tEnd) {
      const from = attached(event, 'from')
      const to = attached(event, 'to')
      if (!from || !to) return from ?? to
      const f = progressOf(event, t)
      return { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }
    }
    previous = event
  }
  if (previous) return attached(previous, 'to')

  const holder = now.find((p) => p.id === play.ballHolderId)
  if (holder)
    return clampToCourt(
      { x: holder.x + play.ballOffset.x, y: holder.y + play.ballOffset.y },
      play.courtType,
      edge,
    )
  return play.ballLoose ? clampToCourt(play.ballLoose, play.courtType, floor) : null
}

/** Who holds the ball at `t`, or null for the floor. A ball in flight still counts as the thrower's. */
export function holderAt(play: ReadyPlay, timeline: TimelineEvent[], t: number): string | null {
  const throws = timeline.filter((e) => e.kind === 'transfer')
  if (throws.length === 0) return play.ballHolderId
  let holder = throws[0].fromId ?? null
  for (const e of throws) if (t >= e.tEnd) holder = e.toId ?? null
  return holder
}

/**
 * A throw as it should be drawn. The ball is kept on the court even when its
 * holder is up against the edge, so the line has to start and end where the ball
 * is seen. Drawing only: the stored points are what `ballAt` measures from.
 */
export function drawnTransfer(t: BallTransfer, courtType: CourtType, ballRadius: number): BallTransfer {
  const margin = (id: string | null) => (id === null ? looseBallMargin : ballEdgeMargin)(ballRadius)
  const last = t.points.length - 1
  return {
    ...t,
    points: t.points.map((p, i) =>
      i === 0
        ? clampToCourt(p, courtType, margin(t.fromId))
        : i === last
          ? clampToCourt(p, courtType, margin(t.toId))
          : p,
    ),
  }
}

/**
 * The lines on the board at `t`: only what has been drawn by then, the newest one
 * drawn as far as it has got, and only the most recent `limit` — the same
 * visible-lines budget the coach drew it under.
 */
export function linesAt(
  play: ReadyPlay,
  timeline: TimelineEvent[],
  t: number,
  ballRadius: number,
  limit = Infinity,
): Pick<ReadyPlay, 'routes' | 'ballTransfers' | 'marks'> {
  const started = timeline.filter((e) => t > e.tStart)
  const shown = new Map(
    started.slice(Math.max(0, started.length - limit)).map((e) => [e.seq, progressOf(e, t)]),
  )
  const reveal = <L extends { seq: number; points: Point[] }>(lines: L[]): L[] =>
    lines
      .filter((l) => shown.has(l.seq))
      .map((l) => ({ ...l, points: pointsUpTo(l.points, shown.get(l.seq)!) }))
  return {
    routes: play.routes
      .map((r) => ({ ...r, segments: reveal(r.segments) }))
      .filter((r) => r.segments.length > 0),
    ballTransfers: reveal(play.ballTransfers.map((b) => drawnTransfer(b, play.courtType, ballRadius))),
    marks: reveal(play.marks),
  }
}

export interface Formation {
  players: Player[]
  ballHolderId: string | null
  ballOffset: Point
  ballLoosePos: Point | null
}

/** The board frozen at `t` with no lines on it — somewhere to start drawing from. */
export function formationAt(play: ReadyPlay, timeline: TimelineEvent[], t: number, ballRadius: number): Formation {
  const players = playersAt(play, timeline, t)
  const holder = players.find((p) => p.id === holderAt(play, timeline, t))
  const ball = ballAt(play, timeline, t, ballRadius)
  // Mid-flight the ball goes back to the thrower, not to a spot in mid-air that
  // would then ride along beside them.
  const inFlight = timeline.some((e) => e.kind === 'transfer' && t > e.tStart && t < e.tEnd)
  return {
    players,
    ballHolderId: holder?.id ?? null,
    ballOffset:
      holder && ball && !inFlight ? { x: ball.x - holder.x, y: ball.y - holder.y } : play.ballOffset,
    ballLoosePos: holder ? null : ball,
  }
}

/**
 * Do two formations look the same: same squad, same spots, ball in the same place?
 * Stored plays are rounded, so a hair's difference doesn't count.
 */
export function isSameFormation(a: Formation, b: Formation): boolean {
  const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) < 1
  const ball = (f: Formation) => (f.ballHolderId === null ? f.ballLoosePos : f.ballOffset)
  const [ballA, ballB] = [ball(a), ball(b)]
  return (
    a.players.length === b.players.length &&
    a.players.every((p) => b.players.some((q) => q.id === p.id && near(p, q))) &&
    a.ballHolderId === b.ballHolderId &&
    (ballA && ballB ? near(ballA, ballB) : !ballA && !ballB)
  )
}

/** The play with one player replaced by another who does exactly the same things. Unchanged if it doesn't apply. */
export function substituteInPlay<P extends Play>(play: P, outgoingId: string, incoming: RosterPlayer): P {
  const has = (id: string) => play.players.some((p) => p.id === id)
  if (!has(outgoingId) || has(incoming.id)) return play
  // Remapped, never filtered: a null end of a throw is the floor.
  const id = <T extends string | null>(was: T) => (was === outgoingId ? incoming.id : was) as T
  return {
    ...play,
    players: play.players.map((p) =>
      p.id === outgoingId
        ? { ...p, id: incoming.id, number: incoming.number, name: incoming.name, photoUrl: incoming.photo }
        : p,
    ),
    routes: play.routes.map((r) => ({ ...r, playerId: id(r.playerId) })),
    ballTransfers: play.ballTransfers?.map((t) => ({ ...t, fromId: id(t.fromId), toId: id(t.toId) })),
    ballHolderId: id(play.ballHolderId),
  }
}

/** Is there anything to watch? */
export function hasActions(board: { routes: PlayerRoute[]; ballTransfers: unknown[]; marks: unknown[] }): boolean {
  return (
    board.routes.some((r) => r.segments.length > 0) ||
    board.ballTransfers.length > 0 ||
    board.marks.length > 0
  )
}

/** The same play run from the other side. */
export function flipPlay(play: ReadyPlay, axis: FlipAxis): ReadyPlay {
  const dims = COURT_DIMENSIONS[play.courtType as CourtType]
  const pt = (p: Point) => flipPoint(p, axis, dims)
  const line = <L extends { points: Point[] }>(l: L): L => ({ ...l, points: l.points.map(pt) })
  return {
    ...play,
    players: play.players.map((p) => ({ ...p, ...pt(p) })),
    routes: play.routes.map((r) => ({ ...r, segments: r.segments.map(line) })),
    ballTransfers: play.ballTransfers.map(line),
    marks: play.marks.map(line),
    ballOffset: flipVector(play.ballOffset, axis),
    ballLoose: play.ballLoose ? pt(play.ballLoose) : null,
  }
}
