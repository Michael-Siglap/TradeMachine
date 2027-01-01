import { useState, type ReactNode } from 'react'

const opened = new Set<string>()

interface Props {
  title: string
  children: ReactNode
}

/** Something to open. It stays open when another market takes this one's place. */
export function Details({ title, children }: Props) {
  const [open] = useState(() => opened.has(title)) // From then on the browser keeps track.
  return (
    <details
      open={open}
      onToggle={({ currentTarget }) =>
        currentTarget.open ? opened.add(title) : opened.delete(title)
      }
    >
      <summary>{title}</summary>
      {children}
    </details>
  )
}
