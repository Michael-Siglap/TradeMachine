import type { PaperRecord } from './api'
import { percent, shortDate } from './format'

const MONTH = 21 // Trading days, so also how long a call takes to be judged.
const ROWS = 12 // A year. Older rows are in the list of calls.

/**
 * One square per trading day and one row per month, so the square below a call
 * is the day on which it can be judged.
 */
export function PunchCard({ calls, dates }: Pick<PaperRecord, 'calls' | 'dates'>) {
  const callOn = new Map(calls.map((call) => [call.day, call]))
  const days = [...new Set([...dates, ...callOn.keys()])].sort()
  if (!callOn.has(days.at(-1)!)) days.pop() // Its call may still be about to be saved.
  const rows = Math.ceil(days.length / MONTH)
  const first = Math.max(0, rows - ROWS) * MONTH
  // While it is new, show the next row too, where the first answers will come.
  const squares = Math.max(rows * MONTH - first, 2 * MONTH)
  const missed = days.some((day) => !callOn.has(day))

  return (
    <figure className="punch-card">
      <figcaption className="legend">
        <span className="key punched">Own</span>
        <span className="key open">Cash</span>
        {missed && <span className="key missed">Missed</span>}
        <span className="key fell">A {percent(calls[0].fall_size)} fall followed</span>
      </figcaption>
      <ol aria-hidden>
        {Array.from({ length: squares }, (_, i) => {
          const day = days[first + i]
          const call = callOn.get(day)
          const look = !day ? 'ahead' : !call ? 'missed' : call.own ? 'punched' : 'open'
          return (
            <li
              key={i}
              className={call?.fell ? `${look} fell` : look}
              title={day && `${shortDate(day)}: ${call ? (call.own ? 'own' : 'cash') : 'missed'}`}
            />
          )
        })}
      </ol>
      <p>
        Each row is a month of trading days, so the square below a call is the day its month is
        over.{first > 0 && ' Older days are in the list of calls.'}
      </p>
    </figure>
  )
}
