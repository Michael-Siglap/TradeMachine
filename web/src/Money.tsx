import type { Backtest, Forecast } from './api'
import { longDate, money, percent, share, shortDate } from './format'
import { Growth } from './Growth'
import { Slider } from './Slider'

interface Props {
  forecast: Forecast
  backtest: Backtest
  /** As it reads in a sentence, such as "the S&P 500". */
  market: string
  cost: number
  busy: boolean
  onCost: (cost: number) => void
}

/** What moving to cash on every warning would have made. */
export function Money({ forecast, backtest, market, cost, busy, onCost }: Props) {
  const { interest, trades } = backtest
  const { model, same_share, holding } = backtest.summary
  const lastDay = forecast.dates[forecast.dates.length - 1]
  const invested = share(backtest.share)
  const always = `Always ${invested}`

  return (
    <>
      <div className="split">
        <div>
          <h2>{verdict(backtest, forecast)}</h2>
          <p className="lead">
            Since {longDate(forecast.dates[0])}, $10,000 that moved to cash on every warning would have
            become {money(model.final)}, with a worst drop of {share(-model.worst_drop)}. Always
            keeping {invested} of it in {market}, the same share on average, would have made it{' '}
            {money(same_share.final)}, with a worst drop of {share(-same_share.worst_drop)}.
          </p>
        </div>
        <div className="sideways">
          <table className="compare">
            <thead>
              <tr>
                <td />
                <th scope="col">The model</th>
                <th scope="col">{always}</th>
                <th scope="col">Just holding</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Growth a year</th>
                <td>{percent(model.yearly, 1)}</td>
                <td>{percent(same_share.yearly, 1)}</td>
                <td>{percent(holding.yearly, 1)}</td>
              </tr>
              <tr>
                <th scope="row">Worst drop</th>
                <td>{share(model.worst_drop)}</td>
                <td>{share(same_share.worst_drop)}</td>
                <td>{share(holding.worst_drop)}</td>
              </tr>
              <tr>
                <th scope="row">Average invested</th>
                <td>{invested}</td>
                <td>{invested}</td>
                <td>100%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="settings">
        <Slider
          label="Cost of each trade"
          value={Math.round(cost * 10_000)}
          shown={percent(cost, 2)}
          min={0}
          max={50}
          step={1}
          onChange={(value) => onCost(value / 10_000)}
        />
        <p className="caution">
          {interest
            ? 'Money in cash earns the three-month US Treasury bill rate.'
            : 'Money in cash earns nothing here. Interest is only counted in dollars.'}{' '}
          <button
            className="plain"
            disabled={cost === forecast.defaults.cost}
            onClick={() => onCost(forecast.defaults.cost)}
          >
            Reset the cost
          </button>
        </p>
      </div>

      <div aria-busy={busy}>
        <Growth
          dates={forecast.dates}
          lines={[
            { name: 'The model', look: 'thick', values: backtest.model },
            { name: always, look: 'pale', values: backtest.same_share },
            { name: 'Just holding', look: 'thin', values: backtest.holding },
          ]}
          shaded={{ name: 'The model is in cash', stretches: timesInCash(forecast, backtest) }}
        />
      </div>

      <div className="pair">
        <details>
          <summary>Year by year</summary>
          <div className="scroll" tabIndex={0} role="region" aria-label="Year by year">
            <table>
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col">The model</th>
                  <th scope="col">{always}</th>
                  <th scope="col">Just holding</th>
                </tr>
              </thead>
              <tbody>
                {backtest.years.toReversed().map((year) => (
                  <tr key={year.year}>
                    <th scope="row">
                      {year.year}
                      {lastDay < `${year.year}-12-28` && ' so far'}
                    </th>
                    <td>{percent(year.model, 1)}</td>
                    <td>{percent(year.same_share, 1)}</td>
                    <td>{percent(year.holding, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>Every trade the model made</summary>
          <div className="scroll" tabIndex={0} role="region" aria-label="Every trade">
            <table>
              <thead>
                <tr>
                  <th scope="col">Bought</th>
                  <th scope="col">Sold</th>
                  <th scope="col">Gain after costs</th>
                </tr>
              </thead>
              <tbody>
                {trades.toReversed().map((trade) => (
                  <tr key={trade.bought}>
                    <td>{shortDate(trade.bought)}</td>
                    <td>{trade.sold ? shortDate(trade.sold) : 'Still owned'}</td>
                    <td>{percent(trade.gain, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {trades.length === 0 && <p>At this level it never buys.</p>}
          </div>
        </details>
      </div>
    </>
  )
}

/** From each sale to the next purchase, as positions in the dates. */
function timesInCash({ dates }: Forecast, { trades }: Backtest) {
  const at = new Map(dates.map((date, day) => [date, day]))
  const last = dates.length - 1
  const stretches: [number, number][] = []
  let sold = 0
  for (const trade of trades) {
    const bought = at.get(trade.bought) ?? sold
    // The first purchase is a day after the first call, which is no stretch.
    if (bought > Math.max(1, sold)) stretches.push([sold, bought])
    sold = trade.sold ? (at.get(trade.sold) ?? last) : last
  }
  if (sold < last) stretches.push([sold, last])
  return stretches
}

/**
 * Judged against the same share, since owning less is no skill in itself. It
 * only paid off, or cost money, if just holding says so too.
 */
function verdict({ summary, share, warnings }: Backtest, { risk }: Forecast) {
  if (risk.every((value) => value >= warnings.limit)) return 'At this level it never leaves cash.'
  if (risk.every((value) => value < warnings.limit)) return 'At this level it never moves to cash.'
  // The last two days' calls haven't made or lost anything yet.
  if (share === 0 || share === 1) return 'At this level its first move is too recent to judge.'
  const { model, same_share, holding } = summary
  const ahead = model.final / same_share.final - 1
  const beatHolding = model.final > holding.final
  if (Math.abs(ahead) < 0.02) {
    return 'Acting on its warnings would have matched always owning the same share.'
  }
  if (ahead > 0) {
    return beatHolding
      ? 'Acting on its warnings would have paid off.'
      : 'Acting on its warnings would have beaten the same share, but not just holding.'
  }
  return beatHolding
    ? 'Acting on its warnings would have beaten just holding, but not the same share.'
    : 'Acting on its warnings would have cost money.'
}
