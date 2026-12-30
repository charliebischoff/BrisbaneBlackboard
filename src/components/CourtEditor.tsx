import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Stage, Layer, Circle } from 'react-konva'
import Konva from 'konva'
import Court from './Court'
import CourtFade from './CourtFade'
import PlayerToken from './PlayerToken'
import RouteLine from './RouteLine'
import FreeDrawMarks from './FreeDrawMarks'
import BallToken from './BallToken'
import PlayerSwapMenu from './PlayerSwapMenu'
import { usePlayEditor, passCatchRadius } from '../hooks/usePlayEditor'
import { BALL_COLOR, PLAYER_TOKEN_RADIUS } from '../lib/court'
import { isDoubleTap, type TapRecord } from '../lib/tapGesture'

const TEAM_COLOR = { offense: '#3b82f6', defense: '#dc2626' } as const
const BALL_LINE_COLOR = BALL_COLOR
/** Catch-radius disc under each player while the ball is in the air — brighter for the one it's over. */
const CATCH_FILL = 'rgba(224, 112, 58, 0.12)'
const CATCH_FILL_ACTIVE = 'rgba(224, 112, 58, 0.32)'
/**
 * Marker ink. Deliberately none of the three colours already in play — offense
 * blue, defense red, ball orange — so an annotation can never be mistaken for
 * something a player or the ball did.
 */
const MARK_COLOR = '#1f2937'

type Editor = ReturnType<typeof usePlayEditor>

interface Props {
  editor: Editor
  /** The roster button's own handler — a double-tap on a token is the same action. */
  onOpenRoster: () => void
}

/** Fits the current court's fixed aspect ratio into whatever space the parent gives it. */
function useResponsiveScale(
  containerRef: React.RefObject<HTMLDivElement>,
  courtWidth: number,
  courtHeight: number,
) {
  const [space, setSpace] = useState<{ width: number; height: number } | null>(null)

  // Before paint, or the first frame shows a court of the wrong size.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => setSpace({ width: el.clientWidth, height: el.clientHeight })
    measure()
    // Rendered at once, for the same reason: the bar coming or going resizes this.
    const remeasure = () => flushSync(measure)
    window.addEventListener('resize', remeasure)
    // Not every container resize fires a window resize (iOS URL-bar collapse,
    // PWA display-mode changes). A stale scale isn't only cosmetic: incoming
    // pointer coordinates are divided by it, so strokes would land offset from
    // the finger.
    const observer = new ResizeObserver(remeasure)
    observer.observe(el)
    return () => {
      window.removeEventListener('resize', remeasure)
      observer.disconnect()
    }
  }, [containerRef])

  // Worked out here rather than stored, so a change of court is never drawn at
  // the old court's scale.
  const scale = space ? Math.min(space.width / courtWidth, space.height / courtHeight) : 1
  return scale > 0 ? scale : 1
}

export default function CourtEditor({ editor, onOpenRoster }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { width: COURT_WIDTH, height: COURT_HEIGHT } = editor.courtDimensions
  const scale = useResponsiveScale(containerRef, COURT_WIDTH, COURT_HEIGHT)

  /**
   * The finger (or mouse, id null) the live stroke belongs to. Every other touch
   * on the screen — a palm, a thumb on the bezel — is ignored until it lifts.
   */
  const press = useRef<{ id: number | null; margin: number } | null>(null)

  const stageRef = useRef<Konva.Stage>(null)

  /**
   * Page position to court units, held inside what the stage shows. Without that,
   * a stroke running off the edge would leave the player's resting position (the
   * end of their route) outside the Stage, which clips — an invisible token can
   * never be pressed again. A free-draw mark leaves no token behind, so it passes
   * a margin of 0: a coach has to be able to ring the sideline.
   *
   * Read from the touch itself, not `stage.getPointerPosition()`: that reports the
   * first finger on the screen, whichever one it is.
   */
  function toCourt(at: { clientX: number; clientY: number }, margin: number) {
    const rect = stageRef.current!.container().getBoundingClientRect()
    const clamp = (v: number, max: number) => Math.min(max - margin, Math.max(margin, v))
    return {
      x: clamp((at.clientX - rect.left) / scale, COURT_WIDTH),
      y: clamp((at.clientY - rect.top) / scale, COURT_HEIGHT),
    }
  }

  function startStroke(
    e: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
    kind: 'player' | 'ball' | 'mark',
    playerId?: string,
  ) {
    const { evt } = e
    let at: Touch | MouseEvent
    if ('changedTouches' in evt) {
      const touch = [...evt.changedTouches].find((t) => t.identifier === e.pointerId) ?? evt.changedTouches[0]
      if (!touch) return
      at = touch
      // The finger being followed is gone without a word — iPadOS can take a touch
      // away for its own gestures. Finish its stroke rather than hand it to this one.
      const old = press.current
      if (old && old.id !== null && ![...evt.touches].some((t) => t.identifier === old.id)) finishStroke()
    } else at = evt
    const margin = kind === 'mark' ? 0 : PLAYER_TOKEN_RADIUS
    if (editor.startGesture(kind, toCourt(at, margin), playerId))
      press.current = { id: 'identifier' in at ? at.identifier : null, margin }
  }

  function followStroke(at: { clientX: number; clientY: number }, isFinal = false) {
    if (!press.current) return
    const pt = toCourt(at, press.current.margin)
    editor.extendGesture(pt.x, pt.y, isFinal)
  }

  function finishStroke() {
    press.current = null
    editor.finishGesture()
  }

  // Touches are followed natively, by identity. Konva's own stage events don't say
  // which finger moved or lifted, and it never reports a cancelled touch.
  const touchRef = useRef((_: TouchEvent) => {})
  touchRef.current = (evt) => {
    const id = press.current?.id
    if (id == null) return
    const touch = [...evt.changedTouches].find((t) => t.identifier === id)
    if (!touch) return
    if (evt.type === 'touchmove') followStroke(touch)
    else {
      // A cancelled touch can report a position the finger never reached.
      if (evt.type === 'touchend') followStroke(touch, true)
      finishStroke()
    }
  }
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const handle = (evt: TouchEvent) => touchRef.current(evt)
    const types = ['touchmove', 'touchend', 'touchcancel'] as const
    types.forEach((type) => el.addEventListener(type, handle))
    return () => types.forEach((type) => el.removeEventListener(type, handle))
  }, [])

  /**
   * A player's token position in real page pixels, for anchoring the swap popover.
   * Has to account for the wrapper div's flex-centering (court-stage-wrapper is
   * flex items-center justify-center) — the Stage isn't flush against the
   * container's top-left corner whenever the court doesn't perfectly fill it,
   * which is most of the time on any screen that isn't exactly the court's aspect ratio.
   */
  function getPlayerAnchor(playerId: string): { x: number; y: number } | null {
    if (!containerRef.current) return null
    const player = editor.players.find((p) => p.id === playerId)
    if (!player) return null
    const rect = containerRef.current.getBoundingClientRect()
    const offsetX = (rect.width - COURT_WIDTH * scale) / 2
    const offsetY = (rect.height - COURT_HEIGHT * scale) / 2
    return {
      x: rect.left + offsetX + player.x * scale,
      y: rect.top + offsetY + player.y * scale,
    }
  }

  function handleMouseMove(e: Konva.KonvaEventObject<MouseEvent>) {
    if (press.current?.id === null) followStroke(e.evt)
  }

  function handleMouseUp(e: Konva.KonvaEventObject<MouseEvent>) {
    if (press.current?.id !== null) return
    followStroke(e.evt, true)
    finishStroke()
  }

  /**
   * Press on bare court — which is to say, an annotation stroke. There is no
   * marker mode: anything that isn't a player or the ball is ink.
   *
   * The only press handler on the Stage itself — tokens capture their own, and
   * they don't stop propagation, so this has to check that the press really
   * landed on nothing. `Court` and the lines layer both draw with
   * `listening={false}`, so bare court *and* a drawn line report the Stage as
   * the target; that's the same fact `handleStageClick` below relies on.
   */
  function handleStagePointerDown(e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) {
    if (e.target === e.target.getStage()) startStroke(e, 'mark')
  }

  /** The player the ball is currently hovering over, so their catch radius can brighten. */
  const ballHoverId = (() => {
    if (!editor.ballGesture) return null
    const tip = editor.ballGesture[editor.ballGesture.length - 1]
    let closest: { id: string; dist: number } | null = null
    for (const p of editor.players) {
      if (p.id === editor.ballHolderId) continue
      const dist = Math.hypot(p.x - tip.x, p.y - tip.y)
      if (dist <= passCatchRadius(editor.playerRadius) && (!closest || dist < closest.dist))
        closest = { id: p.id, dist }
    }
    return closest?.id ?? null
  })()

  /** True when the player being dragged would collect a loose ball on release. */
  const ballPickupHover = (() => {
    const loose = editor.ballLoosePos
    if (!loose || !editor.drawGesture) return false
    const tip = editor.drawGesture.points[editor.drawGesture.points.length - 1]
    return !!tip && Math.hypot(tip.x - loose.x, tip.y - loose.y) <= passCatchRadius(editor.playerRadius)
  })()

  const ballDisplayPosition = editor.ballGesture
    ? editor.ballGesture[editor.ballGesture.length - 1]
    : editor.ballPosition

  /**
   * Only the most recent few lines stay on the board — older ones fade out of
   * view as soon as a new drag is released. Nothing is deleted here; state is
   * pruned separately at a much higher cap in usePlayEditor.
   *
   * The cutoff itself comes from the editor, because it is not purely a function
   * of what is on the board right now: once a line has aged off it stays off,
   * and only undo winds that back. See `visibleFloor` in `usePlayEditor`.
   */
  const visibleFloor = editor.visibleFloor

  /**
   * Last token tap, for double-tap detection. A ref rather than state: nothing
   * renders off it, and a re-render between the two taps would be a wasted frame
   * in the middle of a gesture.
   */
  const lastTapRef = useRef<TapRecord | null>(null)

  /** id of the on-court player whose swap popover is open, or null if none is. */
  const [swapMenuFor, setSwapMenuFor] = useState<string | null>(null)

  /**
   * Token tap. Selection behaves exactly as it always has — including on the
   * second tap, where the toggle runs twice and nets back to where it started.
   * A double-tap additionally opens the roster, which is the whole feature.
   *
   * Konva fires click/tap whenever press and release land on the same node — and a
   * token follows the finger, so the end of *every* stroke arrives here as a tap.
   * Two quick strokes are not a double-tap, hence `wasStroke`.
   */
  function handleTokenTap(id: string) {
    if (editor.wasStroke()) {
      lastTapRef.current = null
      return
    }
    // A gallery play keeps the squad it was saved with.
    if (editor.isPlaying || editor.watching?.source === 'saved') return
    editor.selectPlayer(id)
    const next: TapRecord = { playerId: id, at: performance.now() }
    if (isDoubleTap(lastTapRef.current, next)) {
      // Cleared so a third quick tap starts a fresh pair rather than firing again.
      lastTapRef.current = null
      setSwapMenuFor(id)
      return
    }
    lastTapRef.current = next
  }

  function handleStageClick(e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) {
    // Tapping empty court (not a player token) clears the current selection.
    if (e.target === e.target.getStage()) editor.clearSelection()
  }

  return (
    <div ref={containerRef} className="court-stage-wrapper w-full h-full flex items-center justify-center">
      <CourtFade courtType={editor.courtType} isHeld={editor.watching?.source === 'saved'}>
        <Stage
          ref={stageRef}
          width={COURT_WIDTH * scale}
          height={COURT_HEIGHT * scale}
          scaleX={scale}
          scaleY={scale}
          onClick={handleStageClick}
          onTap={handleStageClick}
          onMouseDown={handleStagePointerDown}
          onTouchStart={handleStagePointerDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          className="rounded-lg shadow-2xl shadow-black/50"
        >
          <Court courtType={editor.courtType} />

          {/* Lines are ordinary Konva nodes, and arrowheads are filled polygons, so
              left listening they would hit-test — making every drawn line a dead
              zone for ink: the press would target the line, the bare-court test in
              handleStagePointerDown would fail, and the stroke would never start,
              on exactly the busy board an annotation is most needed. Nothing is
              lost by switching the layer off: a press on a line has never done
              anything but fall through. */}
          <Layer listening={false}>
            {/* Under the routes: an annotation is the backdrop a play is drawn
                against, and a coach's ring around the elbow must never obscure
                the cut that runs through it. */}
            {/* Filtered on the same floor as the routes: annotation shares the
                visible-lines budget with everything else drawn. */}
            <FreeDrawMarks
              marks={editor.marks.filter((m) => m.seq >= visibleFloor)}
              color={MARK_COLOR}
            />

            {editor.markGesture && editor.markGesture.length > 1 && (
              <FreeDrawMarks
                marks={[{ id: 'live', points: editor.markGesture, seq: -1 }]}
                color={MARK_COLOR}
              />
            )}

            {editor.routes.map((route) => {
              const player = editor.rawPlayers.find((p) => p.id === route.playerId)
              if (!player) return null
              const segments = route.segments.filter((s) => s.seq >= visibleFloor)
              if (segments.length === 0) return null
              return <RouteLine key={route.playerId} segments={segments} color={TEAM_COLOR[player.team]} />
            })}

            {/* Ball throws — kept out of player routes so they animate the ball, not the passer.
                A pickup (no `fromId`) draws nothing: the ball didn't travel, the player walked
                to it, and that walk is already drawn as their route. */}
            {editor.ballTransfers
              .filter((transfer) => transfer.seq >= visibleFloor && transfer.fromId !== null)
              .map((transfer, i) => (
                <RouteLine key={`ball-${i}`} segments={[{ type: 'balltransfer', points: transfer.points }]} color={BALL_LINE_COLOR} />
              ))}

            {editor.ballGesture && editor.ballGesture.length > 1 && (
              <RouteLine segments={[{ type: 'balltransfer', points: editor.ballGesture }]} color={BALL_LINE_COLOR} />
            )}

            {/* Live preview of the segment currently being dragged out */}
            {editor.drawGesture &&
              (() => {
                const player = editor.rawPlayers.find((p) => p.id === editor.drawGesture!.playerId)
                if (!player) return null
                // Drag mode infers the style from possession rather than the picker.
                const previewType =
                  editor.mode === 'drag'
                    ? editor.ballHolderId === player.id
                      ? 'carry'
                      : 'motion'
                    : editor.lineType
                return (
                  <RouteLine
                    segments={[{ type: previewType, points: editor.drawGesture.points }]}
                    color={TEAM_COLOR[player.team]}
                  />
                )
              })()}
          </Layer>

          {/* This layer is the whole of "anywhere but the players and the ball":
              it keeps listening, so a press on a token is a route and a press on
              the ball is a throw, and everything that misses them falls through to
              the Stage as ink. The consequence is that a stroke can't begin on top
              of a player — see the README's known gaps. */}
          <Layer>
            {/* Drop targets, only while the ball is actually in hand */}
            {editor.ballGesture &&
              editor.players
                .filter((p) => p.id !== editor.ballHolderId)
                .map((p) => (
                  <Circle
                    key={`catch-${p.id}`}
                    x={p.x}
                    y={p.y}
                    radius={passCatchRadius(editor.playerRadius)}
                    fill={ballHoverId === p.id ? CATCH_FILL_ACTIVE : CATCH_FILL}
                    listening={false}
                  />
                ))}

            {/* The mirror of the above: with the ball on the floor, dragging a
                player shows where they have to finish to pick it up. */}
            {editor.drawGesture && editor.ballLoosePos && (
              <Circle
                x={editor.ballLoosePos.x}
                y={editor.ballLoosePos.y}
                radius={passCatchRadius(editor.playerRadius)}
                fill={ballPickupHover ? CATCH_FILL_ACTIVE : CATCH_FILL}
                listening={false}
              />
            )}

            {editor.players.map((player) => (
              <PlayerToken
                key={player.id}
                player={player}
                isSelected={editor.selectedPlayerId === player.id}
                hasBall={editor.ballHolderId === player.id}
                mode={editor.mode}
                courtType={editor.courtType}
                radius={editor.playerRadius}
                scale={scale}
                onSelect={handleTokenTap}
                onMove={editor.movePlayer}
                onDragStateChange={() => {}}
                onDrawStart={(e) => startStroke(e, 'player', player.id)}
              />
            ))}

            {editor.mode === 'drag' && ballDisplayPosition && (
              <BallToken
                position={ballDisplayPosition}
                radius={editor.ballRadius}
                isDragging={!!editor.ballGesture}
                onDragStart={(e) => startStroke(e, 'ball')}
              />
            )}
          </Layer>
        </Stage>
      </CourtFade>

      {swapMenuFor && (
        <PlayerSwapMenu
          outgoingId={swapMenuFor}
          anchor={getPlayerAnchor(swapMenuFor) ?? { x: 0, y: 0 }}
          onCourtIds={editor.onCourtIds}
          onSwap={editor.swapPlayerOnCourt}
          onClose={() => setSwapMenuFor(null)}
        />
      )}
    </div>
  )
}
