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

const UNDERWAY = 2500 // Milliseconds. Going from one end to the other takes about half.
let trip: { goOn: () => void; over: AbortController } | undefined

/** Scroll to a sheet. Whoever uses a keyboard or a screen reader goes along. */
export function goTo(id: string, behavior: ScrollBehavior = 'smooth') {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const go = (behavior: ScrollBehavior) => {
    if (id === SHEETS[0][0]) scrollTo({ top: 0, behavior })
    else document.getElementById(id)?.scrollIntoView({ behavior })
  }
  const how = still ? 'instant' : behavior
  trip?.over.abort()
  const over = new AbortController()
  const { signal } = over
  trip = { goOn: () => go(how), over }
  go(how)
  document.getElementById(id)?.focus({ preventScroll: true })

  // What arrives on the way can move the sheet, so make sure at the end.
  // Whoever starts to scroll in the meantime has changed their mind.
  const end = () => over.abort()
  const arrive = () => {
    end()
    go('instant')
  }
  addEventListener('scrollend', arrive, { signal })
  for (const event of ['wheel', 'touchmove', 'keydown']) {
    addEventListener(event, end, { signal, passive: true })
  }
  // The scrollbar belongs to the page as a whole. Anything else may be pressed.
  const onPress = ({ target }: Event) => target === document.documentElement && end()
  addEventListener('pointerdown', onPress, { signal })
  setTimeout(end, UNDERWAY)
}

/**
 * Continue to that sheet, if the page is still on its way there, after a new
 * market has moved it or put another in its place.
 */
export function goOn() {
  if (!trip || trip.over.signal.aborted) return false
  trip.goOn()
  return true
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
