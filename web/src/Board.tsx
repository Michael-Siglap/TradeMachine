import { memo, useEffect, useRef, type CSSProperties } from 'react'

import type { Glance, MarketName } from './api'
import { riskNear } from './format'

export type Glances = { [symbol: string]: Glance | 'failed' }

interface Props {
  markets: MarketName[]
  glances: Glances
  current?: string
  /** The one that is on its way. It may not be in the list. */
  opening?: string
  limit: number
  onOpen: (symbol: string) => void
}

/** Today's risk in every built-in market. It stays at the top of the page. */
export const Board = memo(function Board(props: Props) {
  const { markets, glances, current, opening, limit, onOpen } = props
  const list = useRef<HTMLUListElement>(null)

  // On a small screen the list scrolls sideways. Keep the open market in view.
  useEffect(() => {
    const open = list.current?.querySelector<HTMLElement>('[aria-current]')
    if (!open) return
    bringIntoView(list.current!, open)
  }, [current, markets])

  const risks = markets.flatMap(({ symbol }) => {
    const glance = glances[symbol]
    return glance && glance !== 'failed' ? [glance.risk.at(-1)!] : []
  })
  const top = Math.max(0.5, limit, ...risks) * 1.1

  const awaited = markets.find(({ symbol }) => symbol === opening)

  return (
    <nav className="board" aria-label="Markets">
      <ul ref={list} style={{ '--limit': limit / top } as CSSProperties}>
        {markets.map(({ symbol, name }) => {
          const glance = glances[symbol]
          const risk = glance && glance !== 'failed' ? glance.risk.at(-1)! : undefined
          const warns = risk !== undefined && risk >= limit
          return (
            <li key={symbol}>
              <button
                className={warns ? 'warns' : undefined}
                aria-current={symbol === current || undefined}
                aria-busy={symbol === opening || undefined}
                onClick={() => symbol !== current && onOpen(symbol)}
              >
                <span className="board-name">{name}</span>{' '}
                <span className="board-risk">
                  {risk !== undefined ? riskNear(risk, limit) : glance ? '?' : '…'}
                </span>
                {warns && <span className="unseen">, warning</span>}
                <span
                  className="gauge"
                  aria-hidden
                  style={{ '--risk': (risk ?? 0) / top } as CSSProperties}
                />
              </button>
            </li>
          )
        })}
      </ul>
      <p className="unseen" role="status">
        {awaited && `Opening ${awaited.name}`}
      </p>
    </nav>
  )
})

/** Scroll a list sideways until one of its items is in the middle. */
export function bringIntoView(list: HTMLElement, item: HTMLElement) {
  list.scrollTo({ left: item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2 })
}
