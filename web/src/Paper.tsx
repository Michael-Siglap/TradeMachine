import { memo, useEffect, useState } from 'react'

import { marketPath, useLatest, type PaperRecord } from './api'
import { longDate, moment, money, percent, riskNear, shortDate } from './format'
import { Growth } from './Growth'

const CHECK_AGAIN = 5000
const MONTH = 21 // Fewer days than this are too few to draw.
const YEAR = 252

interface Props {
  symbol: string
  /** As it reads in a sentence, such as "the S&P 500". */
  market: string
}

/** What the model's calls have made since they started being saved. */
export const Paper = memo(function Paper({ symbol, market }: Props) {
  const [check, setCheck] = useState(0)
  const answer = useLatest<PaperRecord>(marketPath(symbol, `paper?check=${check}`))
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
      <section className="sheet paper">
        <h2>{answer.problem ?? 'Opening its paper account'}</h2>
      </section>
    )
  }
  if (record.calls.length === 0) {
    return (
      <section className="sheet paper">
        <h2>It isn’t trading {market} on paper yet.</h2>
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
    <section className="sheet paper">
      {days === 0 ? (
        <>
          <h2>Paper trading has started.</h2>
          <p className="lead">
            Its first call was saved on {moment(first.saved_at)}:{' '}
            {first.own ? `own ${market}` : `stay out of ${market}`}. It acts on that at the next
            close, with a pretend $10,000.
          </p>
        </>
      ) : (
        <>
          <h2>On paper, $10,000 is now {money(model[days])}.</h2>
          <p className="lead">
            Since {longDate(dates[0])}, each call has been saved before the price it trades at was
            known. Just holding would have left {money(holding[days])}.
          </p>
        </>
      )}
      <div className="notes">
        {days > 0 && days < YEAR && (
          <p>
            {days === 1 ? 'One trading day is' : `${days} trading days are`} far too few to tell
            skill from luck.
          </p>
        )}
        {missed > 0 && (
          <p>
            It missed {missed === 1 ? 'one day' : `${missed} days`}, when nothing was running to
            save a call, and kept what it owned.
          </p>
        )}
        <p>It always moves to cash at {percent(limit)} risk, whatever you set above.</p>
      </div>

      <div className="paper-book">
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
        <div>
          <h3>Every saved call</h3>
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
                    <td>{whatFollowed(call.worst, call.fall_size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  )
})

function whatFollowed(worst: number | null, fall: number) {
  if (worst === null) return 'Not over yet'
  if (worst <= -fall) return `Fell ${percent(-worst)}`
  return worst < 0 ? `Dipped ${percent(-worst, 1)}` : 'Never lower'
}
