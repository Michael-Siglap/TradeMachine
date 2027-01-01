import { memo, useEffect, useState } from 'react'

import { paperPath, useLatest, type PaperRecord } from './api'
import { Details } from './Details'
import { longDate, moment, money, percent, riskNear, shortDate } from './format'
import { Growth } from './Growth'
import { PunchCard } from './PunchCard'

const CHECK_AGAIN = 5000
const MONTH = 21 // Trading days. Fewer than this are too few to draw.

interface Props {
  symbol: string
  /** As it reads in a sentence, such as "the S&P 500". */
  market: string
}

/** What the model's calls have made since they started being saved. */
export const Paper = memo(function Paper({ symbol, market }: Props) {
  const [check, setCheck] = useState(0)
  const answer = useLatest<PaperRecord>(paperPath(symbol, check))
  const record = answer.data
  const waiting = record?.followed && record.calls.length === 0

  // The server saves the first call soon after it starts.
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setCheck(check + 1), CHECK_AGAIN)
    return () => clearTimeout(timer)
  }, [waiting, check])

  if (!record) {
    return (
      <section className="sheet paper" id="paper" aria-label="Live test" tabIndex={-1}>
        <h2>{answer.problem ?? 'Opening the live test'}</h2>
      </section>
    )
  }
  if (record.calls.length === 0) {
    return (
      <section className="sheet paper" id="paper" aria-label="Live test" tabIndex={-1}>
        <h2>It has no live test for {market} yet.</h2>
        {waiting ? (
          <p className="lead" role="status">
            It saves its first call soon after the app starts. From then on, this shows what
            following its calls makes, with a pretend $10,000.
          </p>
        ) : (
          <p className="lead">
            To save its call every day and follow it with a pretend $10,000, run this once:{' '}
            <code>python scripts/paper_trade.py {symbol}</code>
          </p>
        )}
      </section>
    )
  }

  const { calls, dates, model, holding, missed, limit } = record
  const days = Math.max(0, dates.length - 1)
  const first = calls[0]

  return (
    <section className="sheet paper" id="paper" aria-label="Live test" tabIndex={-1}>
      <div className="split">
        <div>
          {days === 0 ? (
            <>
              <h2>A live test with pretend money has started.</h2>
              <p className="lead">
                Its first call was saved on {moment(first.saved_at)}:{' '}
                {first.own ? `own ${market}` : `stay out of ${market}`}. It acts on that at the next
                close, with a pretend $10,000.
              </p>
            </>
          ) : (
            <>
              <h2>In a live test, a pretend $10,000 is now {money(model[days])}.</h2>
              <p className="lead">
                Since {longDate(dates[0])}, each call has been saved before the price it trades at was
                known. Just holding would have left {money(holding[days])}.
              </p>
            </>
          )}
          <div className="notes">
            <p>{soFar(record)}</p>
            <p>
              Even the eight built-in markets together would need about ten years of calls for a fair
              chance of telling skill from luck. One market alone would usually need longer.
            </p>
            {missed > 0 && (
              <p>
                It missed {missed === 1 ? 'one day' : `${missed} days`}, when nothing was running to
                save a call, and kept what it owned.
              </p>
            )}
            <p>It always moves to cash at {percent(limit)} risk, whatever you set above.</p>
          </div>
        </div>
        <PunchCard calls={calls} dates={dates} />
      </div>

      {days >= MONTH && (
        <Growth
          dates={dates}
          lines={[
            { name: 'The model', look: 'thick', values: model },
            { name: 'Just holding', look: 'thin', values: holding },
          ]}
          zoom
        />
      )}
      <Details title="Every saved call">
        <div className="scroll" tabIndex={0} role="region" aria-label="Every saved call">
          <table>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="saved">
                  Saved
                </th>
                <th scope="col">Risk</th>
                <th scope="col">Call</th>
                <th scope="col">Next month</th>
              </tr>
            </thead>
            <tbody>
              {calls.toReversed().map((call) => (
                <tr key={call.day}>
                  <td>{shortDate(call.day)}</td>
                  <td className="saved">{moment(call.saved_at)}</td>
                  <td>{riskNear(call.risk, limit)}</td>
                  <td>{call.own ? 'Own' : 'Cash'}</td>
                  <td>{whatFollowed(call)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Details>
    </section>
  )
})

/** How often falls followed the calls. It is too early to say more than that. */
function soFar({ calls, falls, dates }: PaperRecord) {
  const { late, warnings, falls_after, others, falls_otherwise } = falls
  const fall = `${percent(calls[0].fall_size)} fall`
  const over = warnings + others
  const uncounted = late
    ? ` ${late === 1 ? 'One call was' : `${late} calls were`} saved after part of the month had passed, and ${late === 1 ? 'isn’t' : 'aren’t'} counted.`
    : ''
  if (over === 0 && calls.some((call) => call.worst !== null)) {
    return `No call can be counted yet.${uncounted}`
  }
  if (over === 0) {
    const first = calls.find((call) => !call.late)
    const left = first && Math.max(1, MONTH - dates.filter((day) => day > first.day).length)
    const wait = !left
      ? ''
      : left === 1
        ? ' The first answer is one trading day away.'
        : ` The first answer is ${left} trading days away.`
    return `No call’s month is over yet, so it isn’t known whether a ${fall} followed.${wait}${uncounted}`
  }
  if (over === 1) {
    const fell = falls_after + falls_otherwise === 1
    return `One call’s month is over. It was ${warnings ? 'a warning' : 'not a warning'}, and ${fell ? 'a' : 'no'} ${fall} followed.${uncounted}`
  }
  const followed =
    warnings === 0
      ? `a ${fall} followed ${falls_otherwise} of them. None was a warning.`
      : others === 0
        ? `a ${fall} followed ${falls_after} of them. All were warnings.`
        : `a ${fall} followed ${falls_after} of the ${warnings} with a warning and ${falls_otherwise} of the ${others} without.`
  const separate = Math.max(1, Math.round(over / MONTH))
  return `Of the ${over} calls whose month is over, ${followed} Neighbouring days share most of their month, so that is worth about ${separate === 1 ? 'one separate result' : `${separate} separate results`}.${uncounted}`
}

function whatFollowed({ worst, fell, late }: PaperRecord['calls'][number]) {
  const note = late ? ', saved late' : ''
  if (worst === null) return `Not over yet${note}`
  if (fell) return `Fell ${percent(-worst)}${note}`
  return (worst < 0 ? `Dipped ${percent(-worst, 1)}` : 'Never lower') + note
}
