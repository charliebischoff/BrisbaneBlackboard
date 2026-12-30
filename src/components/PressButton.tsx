import { ButtonHTMLAttributes, PointerEvent, useRef } from 'react'

/** How long after a touch press its own click may still turn up. */
const GHOST_CLICK_MS = 700

/**
 * A button that works while another finger or a palm is resting on the screen.
 *
 * Browsers only turn a touch into a click when it is the only one down, so with a
 * hand leaning on the iPad an ordinary button does nothing at all. This acts on
 * the finger lifting instead, and swallows the click if one follows. Mouse and
 * keyboard still go through click.
 */
export default function PressButton({
  onClick,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { onClick: () => void }) {
  const pressId = useRef<number | null>(null)
  const pressedAt = useRef(-Infinity)

  function handleUp(e: PointerEvent<HTMLButtonElement>) {
    if (pressId.current !== e.pointerId) return
    pressId.current = null
    // A touch stays with the button it started on, so sliding off has to be
    // checked for — that is how a press is called off.
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
    pressedAt.current = performance.now()
    onClick()
  }

  return (
    <button
      {...rest}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse') pressId.current = e.pointerId
      }}
      onPointerUp={handleUp}
      onPointerCancel={() => (pressId.current = null)}
      onClick={() => {
        if (performance.now() - pressedAt.current > GHOST_CLICK_MS) onClick()
      }}
    />
  )
}
