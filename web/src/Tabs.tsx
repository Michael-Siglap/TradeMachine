import { useEffect, useRef, useState } from 'react'

import { bringIntoView } from './Board'

/** The sheets further down the page, by the id of their section. */
const SHEETS = [
  ['today', 'Today'],
  ['why', 'Why'],
  ['warnings', 'Warnings'],
  ['money', 'Profit'],
  ['paper', 'Live test'],
  ['others', 'Compare'],
] as const

/** Scroll to a sheet. Whoever uses a keyboard or a screen reader goes along. */
export function goTo(id: string) {
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  const sheet = document.getElementById(id)
  if (id === SHEETS[0][0]) scrollTo({ top: 0, behavior })
  else sheet?.scrollIntoView({ behavior })
  sheet?.focus({ preventScroll: true })
}

const READING = 200 // Pixels from the top. No sheet is short enough to end above it.

interface Props {
  /** Whether the list of markets is there. */
  markets: boolean
}

/** Coloured tabs along the bottom, like those on a stack of index cards. */
export function Tabs({ markets }: Props) {
  const [open, setOpen] = useState<string>(SHEETS[0][0])
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    bringIntoView(list.current!, list.current!.querySelector<HTMLElement>('[aria-current]')!)
  }, [open])

  // The open sheet is the last one to have reached the top of the screen. The
  // very last can't get that far on a tall screen, so the end of the page counts.
  useEffect(() => {
    let frame = 0
    const look = () => {
      frame = 0
      const { scrollHeight } = document.documentElement
      const line = scrollY && scrollY + innerHeight > scrollHeight - 2 ? innerHeight : READING
      const passed = SHEETS.filter(
        ([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < line,
      )
      setOpen((passed.at(-1) ?? SHEETS[0])[0])
    }
    const soon = () => (frame ||= requestAnimationFrame(look))
    look()
    addEventListener('scroll', soon, { passive: true })
    addEventListener('resize', soon)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', soon)
      removeEventListener('resize', soon)
    }
  }, [])

  return (
    <nav className={`tabs on-${open}`} aria-label="On this page">
      <ul ref={list}>
        {SHEETS.filter(([id]) => markets || id !== 'others').map(([id, label]) => (
          <li key={id}>
            <button
              className={`tab on-${id}`}
              aria-current={open === id ? 'true' : undefined}
              onClick={() => goTo(id)}
            >
              {label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
