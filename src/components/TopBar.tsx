import { CourtType } from '../types'
import { FlipAxis } from '../lib/routeGeometry'
import PressButton from './PressButton'

interface Props {
  courtType: CourtType
  onCourtTypeChange: (type: CourtType) => void
  onOpenRoster: () => void
  onOpenSettings: () => void
  onClearRoutes: () => void
  onClearMarks: () => void
  onUndoLastAction: () => void
  canUndoLastAction: boolean
  onFlip: (axis: FlipAxis) => void
  isRecording: boolean
  /** A gallery play is on screen — the board tools have nothing to act on. */
  isBoardLocked: boolean
  /** The last recording is on screen. Its lines aren't the board's, so there is nothing to erase. */
  isWatchingTake: boolean
  transport: TransportProps
  onOpenPlays: () => void
  /** Owned by App: collapsing also changes the root layout axis and the court's padding. */
  onToggleCollapse: () => void
}


/**
 * Every pressable control in the bar is a key cap. The shadow is a visible side
 * face, so it has to be a grey shade of the cap rather than a dark one —
 * anything near black vanishes into the bar and the button reads flat. Pressing
 * removes the face and drops the cap onto it, which is the whole affordance.
 */
const CAP =
  'rounded-md text-ink-900 flex items-center justify-center ' +
  // The press drop must equal the side face's depth or the cap won't seat
  // flush — so the 2px/3px split has to track the shadow split below.
  'transition-all duration-75 active:shadow-none active:translate-y-[2px] lg:active:translate-y-[3px]'

/**
 * Icon cap. Square on the small-screen rail, where width is what the rail is
 * short of; in the top bar it goes double-width instead — the bar has spare
 * horizontal room and a wider target is easier to hit than a taller one would
 * be, since height there is bought straight out of the court.
 */
/** Geometry only. Split out so a cap can take the same shape with a different skin. */
// 52px until there is room for 64: with Record and Play in the bar, the full
// court's set of caps overruns a 1080px iPad at the wider size.
const ICON_CAP_SHAPE = `${CAP} w-[24px] h-[24px] lg:w-[52px] min-[1140px]:w-[64px] lg:h-[32px] disabled:opacity-30`
/** The resting skin every momentary cap wears: white top, grey side face. */
const ICON_CAP_SKIN = 'shadow-[0_2px_0_#9aa0ab] lg:shadow-[0_3px_0_#9aa0ab] bg-white'
const ICON_CAP = `${ICON_CAP_SHAPE} ${ICON_CAP_SKIN}`

/**
 * The court tabs are caps too, so the bar reads as one set of controls. Only
 * their colour carries the selected state, as before. The active cap's side
 * face is a darker orange rather than the grey one — a grey ledge under an
 * orange cap looks like a rendering mistake.
 *
 * Both breakpoints show the two-letter form — asked for directly, and the only
 * thing that fits the 24px rail cap — so the full name lives on aria-label.
 * Width is fixed rather than `auto` so the two tabs match each other and scale
 * with the icon caps beside them.
 */
const TAB_CAP =
  `${CAP} w-[24px] h-[24px] text-[0.6rem] lg:w-[92px] lg:h-auto lg:min-h-[32px] ` +
  `lg:px-3 lg:text-[1rem] leading-none uppercase tracking-wide disabled:opacity-30`
const TAB_ACTIVE = 'bg-accent shadow-[0_2px_0_#a8763a] lg:shadow-[0_3px_0_#a8763a]'
const TAB_IDLE = 'bg-white shadow-[0_2px_0_#9aa0ab] lg:shadow-[0_3px_0_#9aa0ab]'

const TABS: { value: CourtType; label: string; short: string }[] = [
  { value: 'half', label: 'Half court', short: 'HC' },
  { value: 'full', label: 'Full court', short: 'FC' },
]

/** Two-person roster glyph. */
function RosterIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19c0-3.3 2.7-5 6-5s6 1.7 6 5" strokeLinecap="round" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M16 14.2c3 .2 5 1.9 5 4.8" strokeLinecap="round" />
    </svg>
  )
}

/** Two arrows meeting a dashed mirror line — the axis the board folds across. */
function FlipIcon({ axis }: { axis: FlipAxis }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`w-4 h-4 ${axis === 'vertical' ? 'rotate-90' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3v18" strokeDasharray="2.5 3" />
      <path d="M8.5 8 4 12l4.5 4" />
      <path d="M4 12h5" />
      <path d="M15.5 8 20 12l-4.5 4" />
      <path d="M20 12h-5" />
    </svg>
  )
}

/** Counterclockwise arrow — the universal "undo" glyph. */
function UndoIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 5v6a4 4 0 0 1-4 4H5" />
      <path d="M9 11 5 15l4 4" />
    </svg>
  )
}

/** A tilted eraser block sweeping along a baseline — "rub out the scribbles". */
function EraserIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.5 17.5 4.9 13.9a1.6 1.6 0 0 1 0-2.3l7-7a1.6 1.6 0 0 1 2.3 0l4.2 4.2a1.6 1.6 0 0 1 0 2.3l-5.3 5.3H8.5Z" />
      <path d="M4 20.5h16" />
    </svg>
  )
}

/**
 * Chevron for the collapse toggle. It always points the way the chrome is about
 * to travel, which is the only reading that stays true in both states:
 *
 *   below `lg`   expanded → left  (the rail shrinks off the left edge)
 *                collapsed → right (the rail comes back out to the right)
 *   at `lg`      expanded → up    (the horizontal bar folds up off the top)
 *                collapsed → down (the bar drops back down from the top)
 *
 * The `lg:` override lands in a media query, which Tailwind emits after the
 * unprefixed utilities, so it wins regardless of the order written here — the
 * ambiguity to avoid is two `rotate-*` in the *same* query.
 */
function ChevronIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`w-4 h-4 transition-transform duration-150 ${
        collapsed ? 'rotate-180 lg:rotate-[-90deg]' : 'lg:rotate-90'
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 5 8 12l7 7" />
    </svg>
  )
}

/**
 * The collapse/expand toggle, shared by the two places it appears: inside the
 * expanded bar, and floating over the court once the bar is gone.
 *
 * The floating form is a separate base string rather than overrides layered on
 * `ICON_CAP` — `bg-white/50` vs `bg-white` are the same utility in the same
 * media query, so which one won would be decided by Tailwind's output order, not
 * by the order written here.
 *
 * It drops the cap's side face: a hard grey ledge reads as a rendering artifact
 * when it sits on court artwork rather than on the black bar. With no face to
 * seat onto there is nothing to drop into either, so the press feedback becomes
 * the fill going opaque instead. Translucent white keeps the court lines behind
 * it legible while still separating the glyph from them.
 */
export function CollapseToggle({
  isCollapsed,
  onToggleCollapse,
  variant = 'bar',
}: {
  isCollapsed: boolean
  onToggleCollapse: () => void
  variant?: 'bar' | 'floating'
}) {
  return (
    <button
      onClick={onToggleCollapse}
      aria-expanded={!isCollapsed}
      aria-label={isCollapsed ? 'Expand toolbar' : 'Collapse toolbar'}
      className={
        variant === 'bar'
          ? ICON_CAP
          : // Not built on CAP: that constant hard-codes the press *drop*, and
            // cancelling it would mean two `active:translate-y-*` in the same
            // media query. Only the pieces that still apply are repeated.
            'rounded-md text-ink-900 flex items-center justify-center ' +
            'transition-all duration-75 ' +
            'w-[28px] h-[28px] lg:w-[64px] lg:h-[32px] ' +
            // Sits in the court's own top-left corner, inside the safe-area
            // insets the collapsed rail used to hold it clear of.
            'absolute z-10 top-[max(0.25rem,env(safe-area-inset-top))] ' +
            'left-[max(0.25rem,env(safe-area-inset-left))] ' +
            'bg-white/50 backdrop-blur-[2px] active:bg-white'
      }
    >
      <ChevronIcon collapsed={isCollapsed} />
    </button>
  )
}

export interface TransportProps {
  isRecording: boolean
  isPlaying: boolean
  canPlay: boolean
  onToggleRecord: () => void
  onTogglePlay: () => void
}

/**
 * Record and Play. Always the same two buttons in the same two places, so Stop
 * can be hit without looking and neither ever turns into the other.
 *
 * Shared by the bar and the floating pair that stands in for it when the bar is
 * collapsed — these two are the point of the app in a timeout, so unlike the rest
 * of the bar they can't be hidden with it.
 */
export function Transport({
  isRecording,
  isPlaying,
  canPlay,
  onToggleRecord,
  onTogglePlay,
  variant = 'bar',
}: TransportProps & { variant?: 'bar' | 'floating' }) {
  const floating = variant === 'floating'
  const shape = floating
    ? 'rounded-md text-ink-900 flex items-center justify-center transition-all duration-75 ' +
      'w-[44px] h-[36px] lg:w-[92px] lg:h-[44px] backdrop-blur-[2px] ring-1 ring-ink-900/30 disabled:opacity-30'
    : `${CAP} w-[24px] h-[24px] lg:w-[92px] lg:h-[32px] disabled:opacity-30`
  const idle = floating ? 'bg-white/70 active:bg-white' : ICON_CAP_SKIN
  const live = floating
    ? 'bg-record text-white'
    : 'bg-record text-white shadow-[0_2px_0_#8f1717] lg:shadow-[0_3px_0_#8f1717]'
  const ready = floating ? 'bg-accent' : TAB_ACTIVE
  return (
    <>
      <PressButton
        onClick={onToggleRecord}
        aria-pressed={isRecording}
        aria-label={isRecording ? 'Stop recording' : 'Record a play'}
        className={`${shape} ${isRecording ? live : idle}`}
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4 lg:w-5 lg:h-5" fill="currentColor">
          {isRecording ? (
            <rect x="5" y="5" width="14" height="14" rx="1.5" />
          ) : (
            <circle cx="12" cy="12" r="8" className="text-record" />
          )}
        </svg>
      </PressButton>
      <PressButton
        onClick={onTogglePlay}
        disabled={!canPlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        className={`${shape} ${canPlay ? ready : idle}`}
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4 lg:w-5 lg:h-5" fill="currentColor">
          {isPlaying ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M6 3.5v17L20.5 12z" />}
        </svg>
      </PressButton>
    </>
  )
}

/** A folder — the saved plays. A grid of cards read as a menu. */
function PlaysIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 lg:w-5 lg:h-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
      <path d="M3 18.5v-13A1.5 1.5 0 0 1 4.5 4H9l2.5 3h8A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z" />
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8}>
      <circle cx="12" cy="12" r="3.2" />
      <path
        d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * The app's only chrome: board tools on the left, court tabs in the middle, and
 * on the right Record, Play, saved plays, roster and settings. Modes and line
 * types from the old sidebar are still hidden.
 */
export default function TopBar({
  courtType,
  onCourtTypeChange,
  onOpenRoster,
  onOpenSettings,
  onClearRoutes,
  onClearMarks,
  onUndoLastAction,
  canUndoLastAction,
  onFlip,
  isRecording,
  isBoardLocked,
  isWatchingTake,
  transport,
  onOpenPlays,
  onToggleCollapse,
}: Props) {
  return (
    // Two shapes, one markup. At `lg` this is the horizontal bar it has always
    // been: no fixed height, the 32px caps set it, and the padding holds
    // everything clear of the screen edge — on a tablet the very top few pixels
    // are the hardest place to hit accurately. `pb-1` also leaves room for the
    // caps' 3px side face, which box-shadow draws outside the layout box.
    //
    // Below `lg` it becomes a narrow side rail instead. A landscape phone is
    // 2.17:1 while the half court is wider than tall but not by much, so height
    // is the scarce dimension and width is going spare — putting the chrome in
    // the spare one buys the court real estate. Two columns because the rail
    // carries 8 slots in either court mode, and one column of them would run off
    // a 402px screen.
    //
    // The width is derived, not chosen: 24 + 4 gap + 24 + 4 right padding = 56,
    // plus the left padding on top rather than carved out of it. Writing a flat
    // 52px here is what made the two columns overlap — `grid-cols-2` gives
    // minmax(0,1fr) tracks, so fixed-width caps bleed past them rather than
    // widening the grid. padding-left floors at 4px but yields to the landscape
    // notch, which sits exactly where the rail does, hence the max() in both
    // places. Every small-screen value is reset at `lg:`.
    <header
      className={
        'shrink-0 bg-black font-display text-court-line overflow-y-auto ' +
        'grid content-start gap-1 pb-1 pr-1 ' +
        // A floor of 8px above the first row rather than 4: the very top edge of
        // a tablet is the least accurate place to tap, and the caps sat close
        // enough to it that a high press missed. Yields to the notch inset where
        // that is larger, same as the left edge below.
        '[padding-top:max(0.5rem,env(safe-area-inset-top))] ' +
        '[padding-left:max(0.25rem,env(safe-area-inset-left))] ' +
        'grid-cols-2 w-[calc(56px+max(0.25rem,env(safe-area-inset-left)))] ' +
        'lg:flex lg:items-center lg:w-auto lg:gap-3 lg:pl-3.5 lg:pr-2'
      }
    >
      {/* `contents` below `lg` so the caps are direct grid items of the rail;
          at `lg` these become the equal-width flanks that keep the court tabs
          optically centred in the bar.
          The gap is still the widest thing the slimmed bar can afford: this bar
          is tapped courtside, mid-sentence, and erase has no confirm — a near
          miss must not land on a neighbour. */}
      {/* The toggle lives inside the left flank rather than beside it so that
          expanding does not shove the court tabs off centre: the flank is one
          flex-1 unit either way. It is the first item in both shapes, which puts
          it top-left of the bar and at the head of the rail. */}
      <span className="contents lg:flex lg:items-center lg:flex-1 lg:gap-3">
        <CollapseToggle isCollapsed={false} onToggleCollapse={onToggleCollapse} />
        <PressButton
          onClick={onUndoLastAction}
          disabled={!canUndoLastAction || isBoardLocked}
          aria-label="Undo last move"
          className={ICON_CAP}
        >
          <UndoIcon />
        </PressButton>
        <PressButton onClick={onClearRoutes} disabled={isBoardLocked} aria-label="Erase token arrows" className={`${ICON_CAP} text-base`}>
          R
        </PressButton>
        {/* Sits beside R because the two are the pair: R takes the play, this
            takes the annotation drawn over it. */}
        <PressButton onClick={onClearMarks} disabled={isBoardLocked || isWatchingTake} aria-label="Erase free-draw lines" className={ICON_CAP}>
          <EraserIcon />
        </PressButton>
        <PressButton onClick={() => onFlip('horizontal')} aria-label="Flip left to right" className={ICON_CAP}>
          <FlipIcon axis="horizontal" />
        </PressButton>
        {/* Half court only has one basket, at the top — a top-to-bottom flip
            would strand the play in the empty half. Full court swaps sidelines,
            which is the SLOB case, so it earns its spot there.
            On half court the slot is held open rather than collapsed: the rail is
            a two-column grid, so dropping a cap shifts every one below it into a
            different position, and the cap that lands where "FC" just was is
            "HC". Two taps on one spot then bounce straight back to half court —
            and since switching clears the board with no undo, that costs a play.
            `invisible` keeps the space without the paint, and takes the
            placeholder out of hit-testing and the a11y tree. It's dropped
            entirely at `lg`, where the bar is a flex row and this would read as a
            hole in it. */}
        {courtType === 'full' ? (
          <PressButton onClick={() => onFlip('vertical')} aria-label="Flip top to bottom" className={ICON_CAP}>
            <FlipIcon axis="vertical" />
          </PressButton>
        ) : (
          <span aria-hidden className={`${ICON_CAP} invisible lg:hidden`} />
        )}
      </span>

      {TABS.map((tab) => {
        const isActive = courtType === tab.value
        return (
          <PressButton
            key={tab.value}
            onClick={() => onCourtTypeChange(tab.value)}
            // A recording is one play on one court.
            disabled={isRecording}
            aria-pressed={isActive}
            aria-label={tab.label}
            className={`${TAB_CAP} ${isActive ? TAB_ACTIVE : TAB_IDLE}`}
          >
            {tab.short}
          </PressButton>
        )
      })}

      <span className="contents lg:flex-1 lg:flex lg:items-center lg:justify-end lg:gap-3">
        <Transport {...transport} />
        <PressButton onClick={onOpenPlays} disabled={isRecording} aria-label="Saved plays" className={ICON_CAP}>
          <PlaysIcon />
        </PressButton>
        {/* Off while recording: taking someone off the court would take their part
            of the play with them. Double-tap substitutions still work. */}
        <PressButton
          onClick={onOpenRoster}
          disabled={isRecording || isBoardLocked}
          aria-label="Roster"
          className={ICON_CAP}
        >
          <RosterIcon />
        </PressButton>
        <PressButton onClick={onOpenSettings} aria-label="Settings" className={ICON_CAP}>
          <SettingsIcon />
        </PressButton>
      </span>
    </header>
  )
}
