import type { ReactNode } from 'react'

import { share } from './format'

interface Props {
  /** Out of how many cases it happened, from 0 to 1. */
  value: number
  children: ReactNode
}

/** A share as a hundred squares, which are easier to picture than a percentage. */
export function Hundred({ value, children }: Props) {
  const filled = Math.round(value * 100)
  return (
    <figure className="hundred">
      <div className="squares" aria-hidden>
        {Array.from({ length: 100 }, (_, i) => (
          <i key={i} className={i < filled ? 'filled' : undefined} />
        ))}
      </div>
      <figcaption>
        <strong>{share(value)}</strong> {children}
      </figcaption>
    </figure>
  )
}
