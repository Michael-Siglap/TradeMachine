import type { Backtest, Forecast } from './api'
import { longDate, percent, share } from './format'
import { Hundred } from './Hundred'
import { Slider } from './Slider'
import { LOWEST_LIMIT } from './Tape'

interface Props {
  forecast: Forecast
  found: Backtest['warnings']
  limit: number
  highestLimit: number
  onLimit: (limit: number) => void
}

/** Whether sharp falls really were more common after a warning. */
export function Warnings({ forecast, found, limit, highestLimit, onLimit }: Props) {
  const { after, otherwise, caught, stretches, luck } = found

  return (
    <>
      <div className="split evidence">
        <div>
          <h2>{verdict(found, forecast)}</h2>
          <p className="lead">{evidence(found, forecast)}</p>
          {after !== null && otherwise !== null && (
            <div className="notes">
              {luck && compare(after, otherwise) !== 0 && (
                <p>
                  That could still be luck. Warnings come in stretches, and there{' '}
                  {stretches === 1 ? 'was only one' : `were ${stretches}`}.
                </p>
              )}
              {caught !== null && caught < 0.5 && (
                <p>
                  {caught === 0
                    ? 'No day with a fall ahead had a warning.'
                    : `Most days with a fall ahead had no warning. Only ${share(caught)} did.`}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="hundreds">
          <h3>
            Of every 100 days, how many had a {percent(forecast.fall_size)} fall within a month?
          </h3>
          {after !== null && <Hundred value={after}>After a warning</Hundred>}
          {otherwise !== null && <Hundred value={otherwise}>On other days</Hundred>}
        </div>
        <div className="settings">
          <Slider
            label="Warn when the risk reaches"
            value={Math.round(limit * 100)}
            shown={percent(limit)}
            min={LOWEST_LIMIT * 100}
            max={Math.round(highestLimit * 100)}
            step={1}
            onChange={(value) => onLimit(value / 100)}
          />
          <p className="caution">
            You can often find a level that would have done better. That is hindsight, and it says
            little about next year.{' '}
            <button
              className="plain"
              disabled={limit === forecast.defaults.limit}
              onClick={() => onLimit(forecast.defaults.limit)}
            >
              Reset the level
            </button>
          </p>
        </div>
      </div>

      <Estimates forecast={forecast} />
    </>
  )
}

type Found = Backtest['warnings']

function verdict(found: Found, forecast: Forecast) {
  const fall = percent(forecast.fall_size)
  const { after, otherwise } = found
  if (after === null) {
    return changedLately(found, forecast)
      ? 'At this level it has only just started warning.'
      : 'At this level it has never warned.'
  }
  if (otherwise === null) {
    return changedLately(found, forecast)
      ? 'At this level it has only just stopped warning.'
      : 'At this level it always warns.'
  }
  const gap = compare(after, otherwise)
  if (gap === 0) return `${fall} falls were about as common without a warning.`
  return `${fall} falls were ${gap > 0 ? 'more' : 'less'} common after a warning.`
}

function evidence(found: Found, forecast: Forecast) {
  const fall = percent(forecast.fall_size)
  const since = longDate(forecast.dates[0])
  const { warned, after, otherwise } = found
  const level = percent(found.limit)
  if (after !== null && otherwise !== null) {
    // Later days are left out, since their month isn't over yet.
    const until = longDate(forecast.dates[forecast.worst.findLastIndex((worst) => worst !== null)])
    return `From ${since} to ${until}, it warned on ${share(warned)} of days. Within a month, a ${fall} fall followed ${share(after)} of those, and ${share(otherwise)} of the other days.`
  }
  if (changedLately(found, forecast)) {
    return `The risk was never ${after === null ? `${level} or more` : `below ${level}`} until the past month, so it isn’t known yet what follows.`
  }
  return after === null
    ? `The risk hasn’t reached ${level} since ${since}.`
    : `The risk hasn’t been below ${level} since ${since}. A warning that never stops says nothing.`
}

/** Days whose month isn't over aren't counted, but they may be the first of their kind. */
const changedLately = ({ limit, after }: Found, { risk }: Forecast) =>
  risk.some((value) => (after === null ? value >= limit : value < limit))

/** 0 when two rates are within a fifth of each other, which is close enough. */
const compare = (after: number, otherwise: number) =>
  after > otherwise * 1.2 ? 1 : after < otherwise / 1.2 ? -1 : 0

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
