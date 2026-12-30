import { Component, ReactNode, createRef } from 'react'
import { CourtType } from '../types'

const FADE_MS = 200

interface Props {
  courtType: CourtType
  /** True while a play is held on screen over the live board. */
  isHeld: boolean
  children: ReactNode
}

/**
 * Fades from one court to the other when a play on the other court comes or goes.
 * Picking a court from its own tab stays an instant cut.
 *
 * A class because this is the one thing hooks can't do: take a picture of what is
 * on screen just before React changes it.
 */
export default class CourtFade extends Component<Props> {
  private root = createRef<HTMLDivElement>()
  private ghost: HTMLCanvasElement | null = null

  getSnapshotBeforeUpdate(prev: Props): HTMLCanvasElement | null {
    if (prev.courtType === this.props.courtType || !(prev.isHeld || this.props.isHeld)) return null
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null
    const stage = this.root.current?.querySelector<HTMLElement>('.konvajs-content')
    const layers = stage?.querySelectorAll('canvas')
    if (!stage || !layers?.length) return null
    const picture = document.createElement('canvas')
    picture.width = layers[0].width
    picture.height = layers[0].height
    picture.style.cssText =
      `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;` +
      `max-width:none;border-radius:0.5rem;width:${stage.clientWidth}px;height:${stage.clientHeight}px`
    const ctx = picture.getContext('2d')
    layers.forEach((layer) => ctx?.drawImage(layer, 0, 0))
    return picture
  }

  componentDidUpdate(_prev: Props, _state: unknown, picture: HTMLCanvasElement | null) {
    const root = this.root.current
    if (!picture || !root) return
    this.ghost?.remove()
    this.ghost = picture
    root.prepend(picture)
    // The new court comes up over the old one, which only goes once it is mostly
    // covered. Fading both evenly would dip to the dark background halfway.
    root.querySelector('.konvajs-content')?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: FADE_MS,
      easing: 'ease-out',
    })
    picture.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: 'forwards',
    }).onfinish = () => {
      picture.remove()
      if (this.ghost === picture) this.ghost = null
    }
  }

  componentWillUnmount() {
    this.ghost?.remove()
  }

  render() {
    return (
      <div ref={this.root} className="relative">
        {this.props.children}
      </div>
    )
  }
}
