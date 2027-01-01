import { useState } from 'react'

import type { Forecast } from './api'
import { longDate, percent, points, riskNear, shortDate } from './format'

interface Props {
  forecast: Forecast
  day: number
  limit: number
  onPick: (day: number) => void
}

/** How the day's signals added up, one step at a time. */
export function Reasons({ forecast, day, limit, onPick }: Props) {
  const [steppedTo, setSteppedTo] = useState<number>()
  const last = forecast.dates.length - 1
  const latest = day === last
  const highestDay = forecast.risk.indexOf(Math.max(...forecast.risk))
  const risk = forecast.risk[day]
  const starting = forecast.starting[day]

  const show = (next: number) => {
    if (next < 0 || next > last) return
    setSteppedTo(next)
    onPick(next)
  }

  let total = starting
  const steps = forecast.signals.map((signal) => {
    const before = total
    const push = signal.pushes[day]
    total += push
    return { ...signal, value: signal.values[day], push, before, after: total }
  })
  const strongest = steps.reduce((a, b) => (Math.abs(b.push) > Math.abs(a.push) ? b : a))

  // Round the scale up in tens, so it rarely changes while moving through days.
  const highest = Math.max(limit, risk, starting, ...steps.map((step) => step.after))
  const top = Math.min(1, Math.ceil(highest * 11) / 10)
  const tick = top > 0.5 ? 0.2 : 0.1
  const at = (value: number) => `${(value / top) * 100}%`
  const verb = latest ? ['is', 'adds', 'takes off'] : ['was', 'added', 'took off']

  return (
    <section className="sheet why" id="why" aria-label="Why" tabIndex={-1}>
      <div className="why-words">
        <h2>Why {riskNear(risk, limit)}?</h2>
        {/* Above the words that change, or the buttons would move while they are used. */}
        <div className="stepper" role="group" aria-label="Move through the days">
          <button
            aria-label="The day before"
            aria-disabled={day === 0 || undefined}
            onClick={() => show(day - 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <span>{shortDate(forecast.dates[day])}</span>
          <button
            aria-label="The day after"
            aria-disabled={latest || undefined}
            onClick={() => show(day + 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
          {/* The chart speaks for itself when that is used to get to a day. */}
          <p className="unseen" role="status">
            {steppedTo === day && `${longDate(forecast.dates[day])}: ${riskNear(risk, limit)} risk`}
          </p>
        </div>
        <p>
          On an average day the model starts at {percent(starting)}. Eight signals from the
          price then raise or lower that.
        </p>
        <p>
          The biggest push {verb[0]} {DESCRIPTIONS[strongest.key].sentence(strongest.value)}, which{' '}
          {strongest.push < 0 ? verb[2] : verb[1]} {points(Math.abs(strongest.push)).slice(1)} points.
        </p>
        <p>
          {day === highestDay
            ? 'That is the highest its risk has been.'
            : `Its risk was highest on ${longDate(forecast.dates[highestDay])}, at ${riskNear(forecast.risk[highestDay], limit)}.`}{' '}
          <button className="plain" onClick={() => show(day === highestDay ? last : highestDay)}>
            {day === highestDay ? 'Show the latest day' : 'Show that day'}
          </button>
        </p>
      </div>

      <div className="steps" style={{ '--limit': at(limit) } as React.CSSProperties}>
        <div className="step-axis" aria-hidden>
          {Array.from({ length: Math.floor(top / tick + 0.01) + 1 }, (_, i) => (
            <span key={i} style={{ left: at(i * tick) }}>
              {percent(i * tick)}
            </span>
          ))}
        </div>
        <ol>
          <li className="step whole">
            <span className="step-name">An average day</span>
            <span className="step-track">
              <i style={{ left: 0, width: at(starting) }} />
              <b style={{ left: at(starting) }}>{percent(starting)}</b>
            </span>
          </li>
          {steps.map((step) => (
            <li className={step.push < 0 ? 'step lowers' : 'step'} key={step.key}>
              <span className="step-name">{step.label}</span>
              <span className="step-value">{DESCRIPTIONS[step.key].short(step.value)}</span>
              <span className="step-track">
                <i
                  style={{
                    left: at(Math.min(step.before, step.after)),
                    width: at(Math.abs(step.push)),
                  }}
                />
                <b style={{ left: at(Math.max(step.before, step.after)) }}>{points(step.push)}</b>
              </span>
            </li>
          ))}
          <li className="step whole">
            <span className="step-name">{latest ? 'Now' : 'That day'}</span>
            <span className="step-track">
              <i style={{ left: 0, width: at(risk) }} />
              <b style={{ left: at(risk) }}>{riskNear(risk, limit)}</b>
            </span>
          </li>
        </ol>
        <p className="step-limit">
          <span>Warns at {percent(limit)}</span>
        </p>
      </div>
    </section>
  )
}

const size = (value: number) => percent(Math.abs(value), 1)
const side = (value: number) => `${size(value)} ${value < 0 ? 'below' : 'above'}`
const moved = (value: number) => `${value < 0 ? 'Down' : 'Up'} ${size(value)}`
const move = (value: number) => `a ${size(value)} ${value < 0 ? 'fall' : 'rise'}`
const atHigh = (value: number) => value > -0.0005

const DESCRIPTIONS: Record<
  string,
  { short: (value: number) => string; sentence: (value: number) => string }
> = {
  trend_200: {
    short: side,
    sentence: (value) => `a price ${side(value)} its 200-day average`,
  },
  trend_50: {
    short: side,
    sentence: (value) => `a price ${side(value)} its 50-day average`,
  },
  past_year: {
    short: moved,
    sentence: (value) => `${move(value)} over the year before last month`,
  },
  past_month: {
    short: moved,
    sentence: (value) => `${move(value)} over the past month`,
  },
  past_week: {
    short: moved,
    sentence: (value) => `${move(value)} over the past week`,
  },
  below_high: {
    short: (value) => (atHigh(value) ? 'At the high' : side(value)),
    sentence: (value) =>
      atHigh(value) ? 'a price at its one-year high' : `a price ${side(value)} its one-year high`,
  },
  swings: {
    short: (value) => `${size(value)} a day`,
    sentence: (value) => `typical daily swings of ${size(value)}`,
  },
  swings_change: {
    short: (value) => `${size(value)} ${value < 0 ? 'smaller' : 'bigger'}`,
    sentence: (value) =>
      `daily swings ${size(value)} ${value < 0 ? 'smaller' : 'bigger'} than over the past six months`,
  },
}
