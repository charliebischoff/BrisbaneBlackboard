import { FormEvent, useState } from 'react'
import { usePlayEditor } from '../hooks/usePlayEditor'
import { localPlayStore, suggestPlayName } from '../lib/storage'

type Editor = ReturnType<typeof usePlayEditor>

const PILL =
  'absolute z-10 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-black/80 ' +
  'text-court-line text-sm font-body whitespace-nowrap max-w-[calc(100%-1rem)]'
const PRIMARY = 'min-h-[40px] px-4 rounded-full bg-accent text-ink-900 font-medium shrink-0'
const SECONDARY = 'min-h-[40px] px-3 rounded-full text-court-line/80 shrink-0'

/**
 * What can be done with the play on screen: name and save it, or for one opened
 * from the gallery, go back or draw on it. Nothing here has to be answered.
 *
 * At the bottom rather than up with the other pills because it has no timeout,
 * and the top of the half court is the basket. The naming form is the exception:
 * the iPad's keyboard would cover it down there.
 */
export default function ReplayPill({ editor }: { editor: Editor }) {
  const { watching, offerSave, isPlaying } = editor
  const [isNaming, setIsNaming] = useState(false)

  // Watching is the one moment the whole court has to be clear.
  if (isPlaying) return null

  if (isNaming && offerSave)
    return <NameForm onSave={editor.saveOffered} onDone={() => setIsNaming(false)} />

  const isSaved = watching?.source === 'saved'
  if (!offerSave && !isSaved) return null

  return (
    <div className={`${PILL} bottom-2 pl-4 pr-1.5 py-1.5`}>
      <span className="truncate">
        {isSaved ? watching.name : watching?.source === 'board' ? 'Not recorded' : 'Play recorded'}
      </span>
      {isSaved && (
        <>
          <button className={SECONDARY} onClick={editor.drawOnWatched}>
            Draw on it
          </button>
          <button className={offerSave ? SECONDARY : PRIMARY} onClick={editor.leaveWatch}>
            Back to board
          </button>
        </>
      )}
      {offerSave && (
        <button className={PRIMARY} onClick={() => setIsNaming(true)}>
          Save
        </button>
      )}
    </div>
  )
}

/** Mounted fresh each time, so the suggested name is always the next free one. */
function NameForm({ onSave, onDone }: { onSave: (name: string) => void; onDone: () => void }) {
  const [suggested] = useState(() => suggestPlayName(localPlayStore.getAll()))
  const [name, setName] = useState(suggested)
  const [error, setError] = useState<string | null>(null)

  function submit(e: FormEvent) {
    e.preventDefault()
    try {
      onSave(name.trim() || suggested)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    }
  }

  return (
    <form onSubmit={submit} className={`${PILL} top-2 pl-1.5 pr-1.5 py-1.5`}>
      <input
        autoFocus
        // Selected, so typing replaces the suggestion and not typing keeps it.
        onFocus={(e) => e.target.select()}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={40}
        enterKeyHint="done"
        autoComplete="off"
        aria-label="Play name"
        // 16px or iOS zooms the whole page in on focus.
        className="min-h-[40px] w-56 min-w-0 px-4 rounded-full bg-ink-700 text-base text-court-line outline-none"
      />
      {error && <span className="text-xs whitespace-normal">{error}</span>}
      <button type="button" className={SECONDARY} onClick={onDone}>
        Cancel
      </button>
      <button type="submit" className={PRIMARY}>
        Save
      </button>
    </form>
  )
}
