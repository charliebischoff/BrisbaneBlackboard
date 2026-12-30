import { useEffect, useMemo, useState } from 'react'
import { usePlaybackClock } from '../hooks/usePlaybackClock'
import { buildTimeline, durationOf, isDrawable, readyPlay } from '../lib/playback'
import { MAX_PLAYS, Take, localPlayStore, sortByName } from '../lib/storage'
import { Play } from '../types'
import PlayDiagram from './PlayDiagram'

interface Props {
  take: Take | null
  onOpen: (play: Play) => void
  onOpenTake: () => void
  onClose: () => void
}

/** How long a preview rests on the finished play before going round again. */
const PREVIEW_HOLD_SECONDS = 1.2

/**
 * Saved plays as pictures. Tapping a card puts the play on the court; its corner
 * button runs the play inside the card instead, for telling similar ones apart.
 *
 * Only one card ever moves. Several at once is easy to do and hard to read: every
 * card pulls the eye, and none can be followed.
 */
export default function PlaysGallery({ take, onOpen, onOpenTake, onClose }: Props) {
  const [plays, setPlays] = useState<Play[]>(() => sortByName(localPlayStore.getAll()))
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Runs a change to storage and shows the result, or why it didn't happen. */
  function change(action: () => void) {
    setError(null)
    try {
      action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    }
    setPlays(sortByName(localPlayStore.getAll()))
  }

  const togglePreview = (id: string) => setPreviewId((current) => (current === id ? null : id))
  const unsaved = take && !take.saved ? take.play : null

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center">
      <div className="absolute inset-3 lg:inset-10 bg-ink-900 rounded-xl flex flex-col overflow-hidden text-court-line font-body shadow-2xl shadow-black/60">
        <div className="shrink-0 flex items-center gap-2 px-4 py-3 border-b border-ink-700">
          <h2 className="flex-1 font-display text-xl uppercase tracking-wide">
            Plays <span className="text-court-line/40">({plays.length}/{MAX_PLAYS})</span>
          </h2>
          {plays.length > 0 && (
            <button
              onClick={() => setIsEditing((v) => !v)}
              aria-pressed={isEditing}
              className={`min-h-[52px] px-5 rounded-md font-display uppercase tracking-wide text-sm ${
                isEditing ? 'bg-accent text-ink-900' : 'text-court-line/60 active:bg-ink-800'
              }`}
            >
              {isEditing ? 'Done' : 'Edit'}
            </button>
          )}
          <button
            onClick={onClose}
            aria-label="Close plays"
            className="w-[52px] h-[52px] rounded-md text-2xl text-court-line/70 active:bg-ink-800"
          >
            ✕
          </button>
        </div>

        {error && <p className="shrink-0 px-4 py-2 text-sm bg-team-defense text-white">{error}</p>}

        <div className="flex-1 min-h-0 overflow-y-auto p-3 grid grid-cols-2 lg:grid-cols-3 auto-rows-min gap-3">
          {plays.length === 0 && !unsaved && (
            <p className="col-span-full py-16 text-center text-court-line/50">
              No plays yet. Press record, draw the play, press stop, then save it.
            </p>
          )}

          {unsaved && !isEditing && (
            <Card
              play={unsaved}
              title="Last recording"
              note="Not saved"
              isPreviewing={previewId === unsaved.id}
              onTogglePreview={() => togglePreview(unsaved.id)}
              onOpen={() => {
                onOpenTake()
                onClose()
              }}
            />
          )}

          {plays.map((play) => (
            <div key={play.id} className="flex flex-col gap-1.5">
              <Card
                play={play}
                title={play.name}
                isPreviewing={previewId === play.id}
                onTogglePreview={() => togglePreview(play.id)}
                onOpen={() => {
                  onOpen(play)
                  onClose()
                }}
              />
              {isEditing && (
                <EditRow
                  play={play}
                  onRename={(name) => change(() => localPlayStore.save({ ...play, name }))}
                  onDelete={() => change(() => localPlayStore.remove(play.id))}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function Card({
  play,
  title,
  note,
  isPreviewing,
  onTogglePreview,
  onOpen,
}: {
  play: Play
  title: string
  note?: string
  isPreviewing: boolean
  onTogglePreview: () => void
  onOpen: () => void
}) {
  const drawable = useMemo(() => isDrawable(play), [play])
  return (
    <div className={`relative rounded-lg overflow-hidden bg-ink-800 ${isPreviewing ? 'ring-2 ring-accent' : ''}`}>
      <button
        onClick={onOpen}
        disabled={!drawable}
        aria-label={`Open ${title}`}
        className="block w-full text-left active:opacity-80"
      >
        {/* One shape for every card, so the grid stays even; a full court sits
            inside it with white above and below. */}
        <span className="block aspect-[474/339] bg-white">
          {!drawable ? (
            <span className="flex h-full items-center justify-center text-sm text-ink-900/60">Can't be opened</span>
          ) : isPreviewing ? (
            <Preview play={play} />
          ) : (
            <PlayDiagram play={play} t={null} />
          )}
        </span>
        <span className="flex items-center gap-2 min-h-[52px] pl-3 pr-[72px]">
          <span className="text-base truncate">{title}</span>
          {note && <span className="shrink-0 text-xs text-accent">{note}</span>}
        </span>
      </button>
      {drawable && (
        <button
          onClick={onTogglePreview}
          aria-pressed={isPreviewing}
          aria-label={isPreviewing ? `Stop preview of ${title}` : `Preview ${title}`}
          className="absolute right-0 bottom-0 w-[64px] h-[52px] flex items-center justify-center text-accent active:bg-ink-700"
        >
          <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
            {isPreviewing ? <rect x="5" y="5" width="14" height="14" rx="1.5" /> : <path d="M6 3.5v17L20.5 12z" />}
          </svg>
        </button>
      )}
    </div>
  )
}

/** Mounted only while its card is previewing, so the other cards run no clock at all. */
function Preview({ play }: { play: Play }) {
  const duration = useMemo(() => durationOf(buildTimeline(readyPlay(play, { x: 0, y: 0 }))), [play])
  const clock = usePlaybackClock(duration, 1, PREVIEW_HOLD_SECONDS)
  const start = clock.play
  useEffect(() => start(), [start])
  return <PlayDiagram play={play} t={clock.t} />
}

function EditRow({
  play,
  onRename,
  onDelete,
}: {
  play: Play
  onRename: (name: string) => void
  onDelete: () => void
}) {
  const [name, setName] = useState(play.name)
  const [isConfirming, setIsConfirming] = useState(false)

  if (isConfirming)
    return (
      <div className="flex gap-1.5">
        <button className="flex-1 min-h-[44px] rounded-lg bg-team-defense text-white text-sm" onClick={onDelete}>
          Delete
        </button>
        <button
          className="flex-1 min-h-[44px] rounded-lg bg-ink-800 text-court-line/80 text-sm"
          onClick={() => setIsConfirming(false)}
        >
          Cancel
        </button>
      </div>
    )

  /** Leaving the field is the save; there is no separate button to forget. */
  function commit() {
    const next = name.trim()
    if (!next) setName(play.name)
    else if (next !== play.name) onRename(next)
  }

  return (
    <div className="flex gap-1.5">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        maxLength={40}
        aria-label={`Rename ${play.name}`}
        className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg bg-ink-800 text-base outline-none focus:ring-2 focus:ring-accent"
      />
      <button
        className="min-h-[44px] px-4 rounded-lg bg-ink-800 text-court-line/70 text-sm"
        onClick={() => setIsConfirming(true)}
      >
        Delete
      </button>
    </div>
  )
}
