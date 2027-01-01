import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'

import type { MarketName } from './api'

interface Props {
  /** The market as it reads in the headline, such as "the S&P 500". */
  children: string
  markets: MarketName[]
  /** Opens a market, and returns what went wrong if it couldn't. */
  onPick: (symbol: string) => Promise<string | undefined>
  /** Says what went wrong once the list is closed, and can't say it any more. */
  onFailLater: (symbol: string, why: string) => void
}

/** The market's name in the headline, which opens a list to switch it. */
export function MarketPicker({ children, markets, onPick, onFailLater }: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const button = useRef<HTMLButtonElement>(null)
  const waiting = useRef(false) // With the list open, for the market that was picked.

  const typed = text.trim()
  const matches = markets.filter((market) =>
    `${market.name} ${market.symbol}`.toLowerCase().includes(typed.toLowerCase()),
  )
  const exact = matches.some((market) => market.symbol === typed.toUpperCase())
  const options =
    typed && !exact
      ? [...matches, { symbol: typed.toUpperCase(), name: 'Look up on Yahoo Finance' }]
      : matches

  const close = () => {
    waiting.current = false
    setOpen(false)
    setText('')
    setActive(0)
    setProblem(undefined)
  }

  const pick = async (symbol: string) => {
    setBusy(true)
    setProblem(undefined)
    waiting.current = true
    const wentWrong = await onPick(symbol)
    setBusy(false)
    // Whoever has gone elsewhere in the meantime keeps their place.
    if (!waiting.current) {
      if (wentWrong) onFailLater(symbol, wentWrong)
    } else if (wentWrong) {
      setProblem(wentWrong)
    } else {
      close()
      button.current?.focus()
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      close()
      button.current?.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const move = event.key === 'ArrowDown' ? 1 : -1
      const next = (active + move + options.length) % options.length
      setActive(next)
      document.getElementById(`market-${next}`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && options[active] && !busy) {
      event.preventDefault()
      void pick(options[active].symbol)
    }
  }

  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close()
  }

  return (
    <span className="picker" onBlur={onBlur}>
      <button
        ref={button}
        className="picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {children}
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M5 9l7 7 7-7" />
        </svg>
      </button>

      {open && (
        <span className="picker-panel" onKeyDown={onKeyDown} aria-busy={busy}>
          <input
            autoFocus
            role="combobox"
            aria-label="Find a market"
            aria-expanded
            aria-controls="markets"
            aria-activedescendant={options[active] && `market-${active}`}
            placeholder="Name or Yahoo symbol, like MSFT"
            spellCheck={false}
            autoComplete="off"
            maxLength={20}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setActive(0)
              setProblem(undefined)
            }}
          />
          {problem && (
            <span className="picker-note" role="alert">
              {problem}
            </span>
          )}
          {busy && (
            <span className="picker-note" role="status">
              Getting prices and training the model
            </span>
          )}
          <span role="listbox" id="markets" aria-label="Markets">
            {options.map((option, i) => (
              <span
                role="option"
                id={`market-${i}`}
                key={option.symbol}
                aria-selected={i === active}
                // Keep focus in the text box, so the panel doesn't close first.
                onPointerDown={(event) => event.preventDefault()}
                onPointerMove={() => setActive(i)}
                onClick={() => !busy && void pick(option.symbol)}
              >
                {option.name} <small>{option.symbol}</small>
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  )
}
