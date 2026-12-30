/**
 * Where a dropped ball ends up.
 *
 * Two rules, pulled out of the editor hook so they can be exercised headlessly
 * and so the ball-drag path and the walk-onto-a-loose-ball path can't drift
 * apart: who catches it, and how far off their centre it rests.
 *
 * Deliberately pure and free of React, and the caller supplies the radii rather
 * than this module reaching for the size settings — same arrangement as
 * `courtBoard.ts`, and the reason both are testable on their own.
 */
import type { CourtType, Point } from '../types'
import { COURT_DIMENSIONS } from './court'

/** The minimum an on-court player needs to be a catch candidate. */
export interface CatchCandidate {
  id: string
  pos: Point
}

/**
 * The player a ball dropped at `drop` lands with, or null for the open floor.
 *
 * Nearest wins. Ties are broken by the order `candidates` arrives in — strictly
 * first-wins rather than last-wins, so the result doesn't depend on Konva's
 * z-order the way a hit test would.
 */
export function nearestCatcher(
  drop: Point,
  candidates: CatchCandidate[],
  radius: number,
): { id: string; dist: number; pos: Point } | null {
  let best: { id: string; dist: number; pos: Point } | null = null
  for (const c of candidates) {
    const dist = Math.hypot(c.pos.x - drop.x, c.pos.y - drop.y)
    if (dist <= radius && (!best || dist < best.dist)) best = { id: c.id, dist, pos: c.pos }
  }
  return best
}

/**
 * The caught ball's resting offset from its new carrier: the direction it was
 * actually dropped in, pushed out along that same line far enough that the puck
 * doesn't overlap the token. Dropping dead-centre has no direction to keep, so
 * it falls back to `fallback`.
 */
export function restingOffset(
  drop: Point,
  playerPos: Point,
  minGap: number,
  fallback: Point,
): Point {
  const dx = drop.x - playerPos.x
  const dy = drop.y - playerPos.y
  const len = Math.hypot(dx, dy)
  if (len < 0.001) return { ...fallback }
  if (len < minGap) return { x: (dx / len) * minGap, y: (dy / len) * minGap }
  return { x: dx, y: dy }
}

/**
 * How far the ball's final on-screen spot must stay from the court's edge, given
 * the coach's current ball size — not a fixed constant, since that size is
 * adjustable at runtime. A little beyond the ball's own radius so the whole
 * circle clears the edge, not just its center.
 */
export function ballEdgeMargin(ballRadius: number): number {
  return ballRadius + 12
}

/**
 * The same thing for a ball nobody is holding — and deliberately tighter.
 *
 * `ballEdgeMargin` exists to stop a ball riding a carrier near the sideline
 * from sliding off screen, and its 12 units of slack are free there because
 * nothing is ever *aimed* at the edge. A loose ball is the opposite: out of
 * bounds is the whole reason the coach put it there. The apron outside the
 * lines is only about 30 court units on half court, so at the largest ball
 * size that slack would swallow it whole and make a baseline inbound
 * impossible to draw.
 *
 * The radius alone is exactly enough to keep the puck wholly on the stage,
 * which is all this needs to do. Used by every place a loose position is
 * clamped — the drop, the resting render, and the playback anchor — so the
 * three can't disagree and make the ball snap between them.
 */
export function looseBallMargin(ballRadius: number): number {
  return ballRadius
}

export function clampToCourt(p: Point, courtType: CourtType, margin: number): Point {
  const { width, height } = COURT_DIMENSIONS[courtType]
  return {
    x: Math.min(Math.max(p.x, margin), width - margin),
    y: Math.min(Math.max(p.y, margin), height - margin),
  }
}
