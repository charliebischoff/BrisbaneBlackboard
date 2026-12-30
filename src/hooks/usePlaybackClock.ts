import { useCallback, useEffect, useRef, useState } from 'react'

/** Longest step one frame may take, so returning to a backgrounded app resumes the play instead of skipping it. */
const MAX_FRAME_SECONDS = 0.1

/**
 * A 0→1 clock for watching a play. Used by the court and by each gallery preview.
 *
 * `loopHoldSeconds` makes it repeat, resting on the finished play for that long
 * first; leave it out and the clock stops at the end.
 */
export function usePlaybackClock(durationSeconds: number, speed = 1, loopHoldSeconds?: number) {
  const [t, setT] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  /** Runs past 1 while a looping clock is holding on the last frame. */
  const rawRef = useRef(0)
  /** Seconds still to wait on the current frame before moving. */
  const holdRef = useRef(0)

  useEffect(() => {
    if (!isPlaying) return
    let frame = 0
    let last: number | null = null
    const end = loopHoldSeconds === undefined ? 1 : 1 + loopHoldSeconds / durationSeconds
    const tick = (now: number) => {
      const dt = last === null ? 0 : Math.min((now - last) / 1000, MAX_FRAME_SECONDS)
      last = now
      if (holdRef.current > 0) {
        holdRef.current -= dt
        frame = requestAnimationFrame(tick)
        return
      }
      rawRef.current += (dt * speed) / durationSeconds
      if (rawRef.current >= end) {
        if (loopHoldSeconds === undefined) {
          rawRef.current = 1
          setT(1)
          setIsPlaying(false)
          return
        }
        rawRef.current = 0
      }
      setT(Math.min(1, rawRef.current))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [isPlaying, durationSeconds, speed, loopHoldSeconds])

  /**
   * Plays from wherever the clock is — or from the top, if it had finished.
   * `holdSeconds` keeps the picture still that long first.
   */
  const play = useCallback((holdSeconds = 0) => {
    holdRef.current = Math.max(holdRef.current, holdSeconds)
    if (rawRef.current >= 1) {
      rawRef.current = 0
      setT(0)
    }
    setIsPlaying(true)
  }, [])

  const pause = useCallback(() => setIsPlaying(false), [])

  const reset = useCallback(() => {
    rawRef.current = 0
    holdRef.current = 0
    setT(0)
    setIsPlaying(false)
  }, [])

  return { t, isPlaying, play, pause, reset }
}
