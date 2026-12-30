import { useEffect, useReducer } from 'react'

/** Everything loaded so far, so a picture seen once is there on the first frame next time. */
const loaded = new Map<string, HTMLImageElement>()

function load(src: string, onLoad?: () => void) {
  const img = new window.Image()
  img.onload = () => {
    loaded.set(src, img)
    onLoad?.()
  }
  img.src = src
}

/** Fetches a picture before anything needs it. */
export function preloadImage(src: string) {
  if (!loaded.has(src)) load(src)
}

/**
 * Konva's <Image> needs an actual HTMLImageElement, not a URL string.
 * Returns the one for `src`, or undefined until it has loaded (or if no src was
 * given) — never the previous src's picture, which would flash the wrong one.
 */
export function useHTMLImage(src?: string): HTMLImageElement | undefined {
  const [, rerender] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    if (!src || loaded.has(src)) return
    let cancelled = false
    load(src, () => {
      if (!cancelled) rerender()
    })
    return () => {
      cancelled = true
    }
  }, [src])

  return src ? loaded.get(src) : undefined
}
