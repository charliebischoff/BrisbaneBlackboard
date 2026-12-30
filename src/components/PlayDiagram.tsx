import { useMemo } from 'react'
import { FreeDrawMark, Play, Point } from '../types'
import { BALL_COLOR, COURT_DIMENSIONS, COURT_IMAGE_SIZE, COURT_IMAGE_SRC } from '../lib/court'
import { ballAt, buildTimeline, linesAt, playersAt, readyPlay } from '../lib/playback'
import { arrowHeadPoints, squigglePoints } from '../lib/routeGeometry'

const TEAM_COLOR = { offense: '#3b82f6', defense: '#dc2626' } as const
const INK = '#1f2937'

const flat = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(' ')

interface Props {
  play: Play
  /** Clock reading to draw, or null for the still: starting spots with every line on. */
  t: number | null
}

/**
 * A play drawn small, for telling plays apart in the gallery.
 *
 * SVG rather than the editor's Konva: a hundred of these can be on one page, and
 * each Konva stage is several canvases. Jersey numbers rather than headshots —
 * at this size a face is a smudge.
 */
export default function PlayDiagram({ play, t }: Props) {
  const ready = useMemo(() => readyPlay(play, { x: 28, y: 0 }), [play])
  const timeline = useMemo(() => buildTimeline(ready), [ready])

  const { width, height } = COURT_DIMENSIONS[ready.courtType]
  const image = COURT_IMAGE_SIZE[ready.courtType]
  // Sized off the picture, not the coach's token setting: legibility here depends
  // only on how big the card is.
  const r = width * 0.034
  const stroke = width * 0.008

  const lines = linesAt(ready, timeline, t ?? 1, r / 2)
  const players = playersAt(ready, timeline, t ?? 0)
  const ball = ballAt(ready, timeline, t ?? 0, r / 2)
  const common = { fill: 'none', strokeWidth: stroke, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="block w-full h-full bg-white pointer-events-none" aria-hidden>
      <image href={COURT_IMAGE_SRC[ready.courtType]} width={image.width} height={image.height} />
      {lines.marks.map((m: FreeDrawMark) => (
        <polyline key={m.id} points={flat(m.points)} stroke={INK} {...common} />
      ))}
      {lines.routes.map((route) => {
        const team = ready.players.find((p) => p.id === route.playerId)?.team
        if (!team) return null
        return route.segments.map((s) => (
          <g key={s.seq} stroke={TEAM_COLOR[team]}>
            <polyline points={flat(s.type === 'carry' ? squigglePoints(s.points) : s.points)} {...common} />
            <polygon points={arrowHeadPoints(s.points, r).join(' ')} fill={TEAM_COLOR[team]} />
          </g>
        ))
      })}
      {lines.ballTransfers
        // A pickup isn't the ball travelling — same rule as the court.
        .filter((b) => b.fromId !== null)
        .map((b) => (
          <g key={b.seq} stroke={BALL_COLOR}>
            <polyline points={flat(b.points)} strokeDasharray={`${stroke * 3} ${stroke * 2}`} {...common} />
            <polygon points={arrowHeadPoints(b.points, r).join(' ')} fill={BALL_COLOR} />
          </g>
        ))}
      {players.map((p) => (
        <g key={p.id}>
          <circle cx={p.x} cy={p.y} r={r} fill={TEAM_COLOR[p.team]} stroke="#f5efe0" strokeWidth={stroke / 2} />
          <text
            x={p.x}
            y={p.y}
            dy="0.35em"
            textAnchor="middle"
            fontSize={r * 1.15}
            fontWeight="bold"
            fill="#f5efe0"
          >
            {p.number ?? '?'}
          </text>
        </g>
      ))}
      {ball && <circle cx={ball.x} cy={ball.y} r={r / 2} fill={BALL_COLOR} stroke="#8a3a12" strokeWidth={stroke / 3} />}
    </svg>
  )
}
