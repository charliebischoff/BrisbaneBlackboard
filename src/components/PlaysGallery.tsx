import { useEffect, useMemo, useRef, useState } from 'react'
import { usePlaybackClock } from '../hooks/usePlaybackClock'
import { buildTimeline, durationOf, isDrawable, readyPlay } from '../lib/playback'
import { MAX_PLAYS, Take, exportPlays, importPlays, localPlayStore, sortByName } from '../lib/storage'
import { Play } from '../types'
import PlayDiagram from './PlayDiagram'

interface Props {
  take: Take | null
  onOpen: (play: Play) => void
  onOpenTake: () => void
  onRenamed: (id: string, name: string) => void
  onClose: () => void
}

/** How long a preview rests on the finished play before going round again. */
const PREVIEW_HOLD_SECONDS = 1.2

/** A name that isn't text can only come from a damaged record, but it would take the whole gallery down. */
const loadPlays = () =>
  sortByName(localPlayStore.getAll().map((p) => ({ ...p, name: String(p.name ?? 'Untitled') })))

const HEADER_BUTTON = 'min-h-[52px] px-5 rounded-md font-display uppercase tracking-wide text-sm'
const QUIET = 'text-court-line/60 active:bg-ink-800'

/** Hands the plays over as a file: the share sheet (AirDrop) where there is one, else a download. */
async function sendPlaysFile() {
  // A name still being typed is saved by leaving its field, which a tap here may not do.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  const name = `plays-${new Date().toLocaleDateString('en-CA')}.json`
  const file = new File([exportPlays()], name, { type: 'application/json' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (err) {
      // Closing the share sheet is an answer, not a failure.
      if (err instanceof Error && err.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Saved plays as pictures. Tapping a card puts the play on the court; its corner
 * button runs the play inside the card instead, for telling similar ones apart.
 *
 * Only one card ever moves. Several at once is easy to do and hard to read: every
 * card pulls the eye, and none can be followed.
 */
export default function PlaysGallery({ take, onOpen, onOpenTake, onRenamed, onClose }: Props) {
  const [plays, setPlays] = useState<Play[]>(loadPlays)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  /** Runs a change to storage, or shows why it didn't happen. Returns whether it did. */
  function change(action: () => void): boolean {
    setError(null)
    setNotice(null)
    try {
      action()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      return false
    }
  }

  function rename(play: Play, name: string): boolean {
    const done = change(() => localPlayStore.save({ ...play, name }))
    if (done) {
      // Left where it is until Edit is done: re-sorting here would move the next
      // card out from under the finger already reaching for it.
      setPlays((prev) => prev.map((p) => (p.id === play.id ? { ...p, name } : p)))
      onRenamed(play.id, name)
    }
    return done
  }

  function remove(id: string) {
    if (change(() => localPlayStore.remove(id))) setPlays((prev) => prev.filter((p) => p.id !== id))
  }

  async function importFile(file: File) {
    // Unreadable counts as empty, which gets the same answer as any other wrong file.
    const text = await file.text().catch(() => '')
    change(() => {
      const { added, skipped } = importPlays(text)
      setPlays(loadPlays())
      setNotice(
        (added === 0 ? 'Nothing new to add' : `Added ${added} ${added === 1 ? 'play' : 'plays'}`) +
          (skipped > 0 ? ` (${skipped} already here)` : ''),
      )
    })
  }

  function toggleEditing() {
    if (isEditing) setPlays(sortByName)
    setIsEditing(!isEditing)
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
          {/* Kept behind Edit: rarely needed, and never in a timeout. An empty gallery
              has no Edit, and is exactly where a new device imports. */}
          {isEditing && plays.length > 0 && (
            <button onClick={() => void sendPlaysFile()} className={`${HEADER_BUTTON} ${QUIET}`}>
              Export
            </button>
          )}
          {(isEditing || plays.length === 0) && (
            <button onClick={() => fileRef.current?.click()} className={`${HEADER_BUTTON} ${QUIET}`}>
              Import
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            aria-label="Plays file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              // Or picking the same file again would do nothing.
              e.target.value = ''
              if (file) void importFile(file)
            }}
          />
          {plays.length > 0 && (
            <button
              onClick={toggleEditing}
              aria-pressed={isEditing}
              className={`${HEADER_BUTTON} ${isEditing ? 'bg-accent text-ink-900' : QUIET}`}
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
        {notice && <p role="status" className="shrink-0 px-4 py-2 text-sm bg-ink-800">{notice}</p>}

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
                  onRename={(name) => rename(play, name)}
                  onDelete={() => remove(play.id)}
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
          <span className="text-base leading-tight line-clamp-2 break-words">{title}</span>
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
  /** Returns whether the new name was stored. */
  onRename: (name: string) => boolean
  onDelete: () => void
}) {
  const [name, setName] = useState(play.name)
  const [isConfirming, setIsConfirming] = useState(false)

  /** Leaving the field is the save; there is no separate button to forget. */
  function commit() {
    const next = name.trim()
    if (!next || (next !== play.name && !onRename(next))) setName(play.name)
  }

  // Tapping Done or ✕ doesn't always take focus off the field on an iPad, so
  // closing the row has to save too.
  const commitRef = useRef(commit)
  commitRef.current = commit
  useEffect(() => () => commitRef.current(), [])

  if (isConfirming)
    return (
      <div className="flex gap-1.5">
        <button className="flex-1 min-h-[44px] rounded-lg bg-team-defense text-white text-sm" onClick={() => {
            // Or closing the row would save the play straight back.
            commitRef.current = () => {}
            onDelete()
          }}
        >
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
