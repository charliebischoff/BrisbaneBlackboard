import { useEffect, useRef } from 'react'
import { CourtType } from '../types'
import { FlipAxis } from '../lib/routeGeometry'
import PressButton from './PressButton'
import {
  BAR,
  CAP,
  FlipIcon,
  ICON_CAP,
  ICON_CAP_SKIN,
  PlaysIcon,
  TAB_ACTIVE,
  Transport,
  TransportProps,
} from './TopBar'

export interface Viewing {
  name: string
  /** Goes up each time someone tries to move something that can't be moved. */
  nudge: number
  onBack: () => void
  onContinue: () => void
  /** Only for the last recording, while it is still unsaved. */
  onSave: (() => void) | null
}

/** Wide enough for words in the bar; a single glyph on the small-screen rail. */
const WORD_CAP = `${CAP} w-[24px] h-[24px] lg:w-auto lg:h-[32px] lg:px-4 lg:text-[1rem] leading-none uppercase tracking-wide whitespace-nowrap`

/**
 * The way out, and the one gold thing on the left of the screen.
 *
 * It pops when someone tries to move a player — the same quick grow-and-shrink a
 * token gives when touched, so it reads as the answer to that touch.
 */
function BackButton({ viewing }: { viewing: Viewing }) {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const seenRef = useRef(viewing.nudge)
  useEffect(() => {
    // Only a new one: arriving in this bar isn't a nudge.
    if (seenRef.current === viewing.nudge) return
    seenRef.current = viewing.nudge
    wrapRef.current?.animate(
      [1, 1.18, 1, 1.1, 1].map((s) => ({ transform: `scale(${s})` })),
      { duration: 420, easing: 'ease-out' },
    )
  }, [viewing.nudge])

  return (
    <span ref={wrapRef} className="inline-flex shrink-0">
      <PressButton
        onClick={viewing.onBack}
        aria-label="Back to board"
        className={`${WORD_CAP} lg:gap-2 ${TAB_ACTIVE}`}
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12H5M11 5l-7 7 7 7" />
        </svg>
        <span className="hidden lg:inline">Back to board</span>
      </PressButton>
    </span>
  )
}

/**
 * Stands in for the top bar while a gallery play is on screen. A different bar,
 * rather than the usual one greyed out: a row of dead buttons looks broken, and
 * this has to say "this is not your board" at a glance.
 *
 * Everything that draws is gone, Record included. Play and the folder keep their
 * exact places, with flip in the slots roster and settings leave.
 */
export default function ViewingBar({
  viewing,
  courtType,
  onFlip,
  transport,
  onOpenPlays,
}: {
  viewing: Viewing
  courtType: CourtType
  onFlip: (axis: FlipAxis) => void
  transport: TransportProps
  onOpenPlays: () => void
}) {
  return (
    <header className={`${BAR} relative`}>
      <BackButton viewing={viewing} />
      <PressButton onClick={viewing.onContinue} aria-label="Continue from position" className={`${WORD_CAP} ${ICON_CAP_SKIN}`}>
        <svg viewBox="0 0 24 24" className="w-4 h-4 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
          <path d="M4 20l1-4.500L16.500 4 20 7.500 8.500 19Z" />
        </svg>
        <span className="hidden lg:inline">Continue from position</span>
      </PressButton>

      {/* Centred on the screen, and so on the court, rather than in whatever the
          buttons leave over. The cap is twice the width of the pair on the left. */}
      <h1 className="hidden lg:block absolute left-1/2 -translate-x-1/2 max-w-[calc(100%-46rem)] truncate text-[1.35rem] leading-[32px] uppercase tracking-wide pointer-events-none">
        {viewing.name}
      </h1>
      <span aria-hidden className="hidden lg:block flex-1" />

      {viewing.onSave && (
        <PressButton onClick={viewing.onSave} aria-label="Save" className={`${WORD_CAP} text-[0.55rem] ${ICON_CAP_SKIN}`}>
          Save
        </PressButton>
      )}
      <Transport {...transport} canRecord={false} />
      <PressButton onClick={onOpenPlays} aria-label="Saved plays" className={ICON_CAP}>
        <PlaysIcon />
      </PressButton>
      <PressButton onClick={() => onFlip('horizontal')} aria-label="Flip left to right" className={ICON_CAP}>
        <FlipIcon axis="horizontal" />
      </PressButton>
      {courtType === 'full' ? (
        <PressButton onClick={() => onFlip('vertical')} aria-label="Flip top to bottom" className={ICON_CAP}>
          <FlipIcon axis="vertical" />
        </PressButton>
      ) : (
        <span aria-hidden className={`${ICON_CAP} invisible hidden lg:flex`} />
      )}
    </header>
  )
}

/**
 * The frame around the court, as recording has in red: gold means this isn't your
 * board. On small screens it carries the name too, which the rail has no room for.
 */
export function ViewingFrame({ name }: { name: string }) {
  return (
    <div aria-hidden className="absolute inset-0 z-10 border-4 border-accent pointer-events-none">
      <span className="lg:hidden absolute top-1 left-1 max-w-[70%] truncate px-2 py-1 rounded-md bg-black/80 text-court-line text-sm font-display uppercase tracking-wide">
        {name}
      </span>
    </div>
  )
}
