import { memo } from 'react'

import { marketPath, useLatest, type Backtest, type Forecast } from './api'
import { longDate, money, percent, shortDate } from './format'
import { Growth } from './Growth'
import { LOWEST_LIMIT } from './Tape'

interface Props {
  forecast: Forecast
  market: string
  limit: number
  highestLimit: number
  cost: number
  onLimit: (limit: number) => void
  onCost: (cost: number) => void
}

/** What following the model would have made, and how good its estimates are. */
export const Record = memo(function Record(props: Props) {
  const { forecast, market, limit, cost } = props
  const answer = useLatest<Backtest>(
    marketPath(forecast.symbol, `backtest?limit=${limit}&cost=${cost}`),
  )
  const backtest = answer.data
  if (!backtest) {
    return (
      <section className="sheet record">
        <h2>{answer.problem ?? 'Working out its track record'}</h2>
      </section>
    )
  }

  const { model, holding, time_in } = backtest.summary
  const ahead = model.final / holding.final - 1
  const verdict =
    Math.abs(ahead) < 0.02 ? 'matched' : ahead > 0 ? 'beaten' : 'made less than'
  const changed = limit !== forecast.defaults.limit || cost !== forecast.defaults.cost
  const lastDay = forecast.dates[forecast.dates.length - 1]

  return (
    <section className="sheet record">
      <h2>Following it would have {verdict} just holding.</h2>
      <p className="lead">
        Since {longDate(forecast.dates[0])}, $10,000 following the model would have become{' '}
        {money(model.final)}. Left alone in {market}, it would have become {money(holding.final)}.
      </p>

      <div className="settings">
        <Slider
          label="Move to cash when the risk reaches"
          value={Math.round(limit * 100)}
          shown={percent(limit)}
          min={LOWEST_LIMIT * 100}
          max={Math.round(props.highestLimit * 100)}
          step={1}
          onChange={(value) => props.onLimit(value / 100)}
        />
        <Slider
          label="Cost of each trade"
          value={Math.round(cost * 10_000)}
          shown={percent(cost, 2)}
          min={0}
          max={50}
          step={1}
          onChange={(value) => props.onCost(value / 10_000)}
        />
        <p className="caution">
          You can often find a limit that would have won. That is hindsight, and it says little
          about next year.{' '}
          <button
            className="plain"
            disabled={!changed}
            onClick={() => {
              props.onLimit(forecast.defaults.limit)
              props.onCost(forecast.defaults.cost)
            }}
          >
            Reset
          </button>
        </p>
      </div>

      <div className="results" aria-busy={!answer.current}>
        <Growth dates={forecast.dates} backtest={backtest} />
        <table className="compare">
          <thead>
            <tr>
              <td />
              <th scope="col">The model</th>
              <th scope="col">Just holding</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Growth a year</th>
              <td>{percent(model.yearly, 1)}</td>
              <td>{percent(holding.yearly, 1)}</td>
            </tr>
            <tr>
              <th scope="row">Worst drop</th>
              <td>{percent(model.worst_drop)}</td>
              <td>{percent(holding.worst_drop)}</td>
            </tr>
            <tr>
              <th scope="row">Time in the market</th>
              <td>{percent(time_in)}</td>
              <td>100%</td>
            </tr>
            <tr>
              <th scope="row">Times it bought</th>
              <td>{backtest.trades.length}</td>
              <td>1</td>
            </tr>
          </tbody>
        </table>
      </div>

      <details>
        <summary>Year by year</summary>
        <div className="scroll" tabIndex={0} role="region" aria-label="Year by year">
          <table>
            <thead>
              <tr>
                <th scope="col">Year</th>
                <th scope="col">The model</th>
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
                  <td>{percent(year.holding, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <details>
        <summary>Every trade</summary>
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
              {backtest.trades.toReversed().map((trade) => (
                <tr key={trade.bought}>
                  <td>{shortDate(trade.bought)}</td>
                  <td>{trade.sold ? shortDate(trade.sold) : 'Still owned'}</td>
                  <td>{percent(trade.gain, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {backtest.trades.length === 0 && <p>At this limit it never buys.</p>}
        </div>
      </details>

      <Estimates forecast={forecast} />
    </section>
  )
})

/** When the model said 20%, did it happen 20% of the time? */
function Estimates({ forecast }: { forecast: Forecast }) {
  const { skill, groups } = forecast.score
  const fall = percent(forecast.fall_size)
  const top = Math.ceil(Math.max(...groups.flatMap((g) => [g.said, g.happened])) * 10.5) / 10
  const at = (value: number) => `${(value / top) * 100}%`
  const verdict =
    skill <= 0
      ? 'No better than guessing.'
      : skill < 0.02
        ? 'Barely better than guessing.'
        : skill < 0.1
          ? 'Better than guessing, but not by much.'
          : 'Clearly better than guessing.'

  return (
    <div className="estimates">
      <div>
        <h3>How good are its estimates?</h3>
        <p>
          {verdict} Its error was {percent(Math.abs(skill), 1)}{' '}
          {skill > 0 ? 'smaller' : 'larger'} than if it had always quoted how often {fall} falls
          had happened so far.
        </p>
        <p>
          Each row covers a fifth of all days. The closer the two dots, the better the estimate.
        </p>
      </div>
      <figure>
        <figcaption className="legend">
          <span className="key ring">What it said</span>
          <span className="key disc">How often it happened</span>
        </figcaption>
        <ol className="dumbbells">
          {groups.map((group) => (
            <li key={group.said}>
              <span>It said {percent(group.said)}</span>
              <span className="dumbbell" aria-hidden>
                <i
                  style={{
                    left: at(Math.min(group.said, group.happened)),
                    width: at(Math.abs(group.said - group.happened)),
                  }}
                />
                <b className="ring" style={{ left: at(group.said) }} />
                <b className="disc" style={{ left: at(group.happened) }} />
              </span>
              <span>It happened {percent(group.happened)} of the time</span>
            </li>
          ))}
        </ol>
      </figure>
    </div>
  )
}

interface SliderProps {
  label: string
  value: number
  shown: string
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}

function Slider({ label, shown, onChange, ...range }: SliderProps) {
  const filled = ((range.value - range.min) / (range.max - range.min)) * 100
  return (
    <label className="slider">
      <span>
        {label} <strong>{shown}</strong>
      </span>
      <input
        type="range"
        {...range}
        aria-valuetext={shown}
        style={{ '--filled': `${filled}%` } as React.CSSProperties}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  )
}
