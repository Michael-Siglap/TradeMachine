import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { GLANCE, marketPath, useEveryMarket, type Glance, type MarketName, type Verdict } from './api'
import type { Glances } from './Board'
import { percent, points, riskNear, share } from './format'
import { drawMountain, shapeOf } from './mountain'
import { goTo } from './Tabs'
import { useSize } from './useSize'

interface Props {
  markets: MarketName[]
  glances: Glances
  verdicts: Verdicts
  current: string
  theme: string
  onOpen: (symbol: string) => void
}

export type Verdicts = ReturnType<typeof useVerdicts>

/** What this level and cost would have done in every market, once they stay put. */
export function useVerdicts(markets: MarketName[], limit: number, cost: number, round: number) {
  const started = markets.length > 0
  const asked = { limit: useSettled(limit, started), cost: useSettled(cost, started) }
  const pathOf = useCallback(
    (symbol: string) => marketPath(symbol, `verdict?limit=${asked.limit}&cost=${asked.cost}`),
    [asked.limit, asked.cost],
  )
  const { answers, complete, current } = useEveryMarket<Verdict>(markets, pathOf, round)
  const settled = current && asked.limit === limit && asked.cost === cost
  return useMemo(() => {
    const known = markets.flatMap(({ symbol }) => {
      const verdict = answers[symbol]
      return verdict && verdict !== 'failed' ? [verdict] : []
    })
    // The level that these answers are about, which may not be the newest.
    const level = known[0]?.warnings.limit ?? asked.limit
    return { answers, known, complete, settled, limit: level, markets: markets.length }
  }, [markets, answers, complete, settled, asked.limit])
}

/** Whether the same model, with the same settings, was any good elsewhere. */
export const Markets = memo(function Markets(props: Props) {
  const { markets, glances, current, theme, onOpen } = props
  const { answers, known, complete, settled, limit } = props.verdicts
  const top = Math.max(
    0.1,
    ...known.flatMap(({ warnings }) => [warnings.after ?? 0, warnings.otherwise ?? 0]),
  )
  const at = (value: number) => `${(value / top) * 100}%`

  return (
    <section className="sheet others" id="others" aria-label="Compare" tabIndex={-1}>
      <h2>{complete && known.length ? headline(known) : 'The same model on other markets'}</h2>
      <p className="lead">
        How often a sharp fall followed within a month, with a warning at {percent(limit)} risk.
        {complete && costs(known)}
      </p>
      <div className="sideways">
        <table className="every" aria-busy={complete && !settled}>
          <thead>
            <tr>
              <th scope="col">Market</th>
              <td className="drawn">
                <span className="legend">
                  <span className="key ring">Other days</span>
                  <span className="key disc">After a warning</span>
                </span>
              </td>
              <th scope="col">After a warning</th>
              <th scope="col">Other days</th>
              <th scope="col">More than luck?</th>
              <th scope="col" className="wide">
                Acting on it, a year
              </th>
            </tr>
          </thead>
          <tbody>
            {markets.map(({ symbol, name }) => {
              const glance = glances[symbol]
              const verdict = answers[symbol]
              const found = verdict && verdict !== 'failed' ? verdict : undefined
              const { after = null, otherwise = null } = found?.warnings ?? {}
              return (
                <tr key={symbol}>
                  <th scope="row">
                    <button
                      aria-current={symbol === current || undefined}
                      onClick={() => {
                        onOpen(symbol)
                        goTo('today', 'instant')
                      }}
                    >
                      <Silhouette
                        glance={glance === 'failed' ? undefined : glance}
                        limit={limit}
                        theme={theme}
                      />
                      <span>
                        <strong>{name}</strong>
                        <span className="now">{now(glance, limit)}</span>
                      </span>
                    </button>
                  </th>
                  <td className="drawn" aria-hidden>
                    {after !== null && otherwise !== null && (
                      <span className="dumbbell">
                        <i
                          style={{
                            left: at(Math.min(after, otherwise)),
                            width: at(Math.abs(after - otherwise)),
                          }}
                        />
                        <b className="ring" style={{ left: at(otherwise) }} />
                        <b className="disc" style={{ left: at(after) }} />
                      </span>
                    )}
                  </td>
                  <td>{after === null ? '–' : share(after)}</td>
                  <td>{otherwise === null ? '–' : share(otherwise)}</td>
                  <td>{found ? beyondLuck(found) : '–'}</td>
                  <td className="wide">
                    {found ? `${points(found.model.yearly - found.same_share.yearly)} points` : '–'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="small">
        {known.length > 0 && `${since(known)} `}
        <span className="drawn">
          The small charts show the latest {GLANCE} trading days, hollow where it warned.{' '}
        </span>
        <span className="wide">
          “Acting on it” compares moving to cash on every warning with always keeping as much
          invested as that did on average. Below zero means it did worse.
        </span>
      </p>
    </section>
  )
})

const compared = ({ warnings: { luck } }: Verdict) => luck !== null
const useful = ({ warnings: { after, otherwise, luck } }: Verdict) =>
  luck === false && after! > otherwise!

const beyondLuck = (verdict: Verdict) =>
  useful(verdict) ? 'Likely' : verdict.warnings.luck ? 'Not clear' : compared(verdict) ? 'No' : '–'

function headline(known: Verdict[]) {
  const count = known.filter(useful).length
  if (count) return `Its warnings look like more than luck in ${count} of ${known.length} markets.`
  if (known.some(compared)) return NOWHERE
  return 'At this level there is nothing to compare.'
}
const NOWHERE = 'Its warnings weren’t clearly useful in any market.'

/** The same in one sentence, for the top of the page. */
export function Finding({ symbol, verdicts }: { symbol: string; verdicts: Verdicts }) {
  const { answers, known, settled, markets } = verdicts
  if (!markets || (settled && !known.some(compared))) return null
  const count = known.filter(useful).length
  if (settled && !count) return NOWHERE
  const here = answers[symbol]
  const ending = !here
    ? ', not counting this one.' // It was looked up, and isn't on the list.
    : here === 'failed'
      ? '.'
      : useful(here)
        ? ', including this one.'
        : '. This isn’t one of them.'
  return (
    <>
      Its warnings look like more than luck in{' '}
      <button className="plain" onClick={() => goTo('others')}>
        {settled ? `${count} of ${known.length}` : `… of ${markets}`} markets
      </button>
      {settled ? ending : '.'}
    </>
  )
}

/** What to make of that, and what acting on the warnings would have cost. */
function costs(known: Verdict[]) {
  const traded = known.filter(({ share }) => share > 0 && share < 1)
  const behind = traded.filter(({ model, same_share }) => model.final < same_share.final).length
  const where =
    (behind === traded.length ? `all ${behind}` : `${behind} of the ${traded.length}`) +
    (traded.length < known.length ? ' markets where it traded' : '')
  return [
    known.some(useful) && `With ${known.length} markets to try, one could pass by chance.`,
    traded.length > 0 &&
      `In ${where}, acting on the warnings made less than always keeping the same part of the money invested.`,
  ].map((sentence) => sentence && ` ${sentence}`)
}

/** How far back the percentages go. Some markets are younger than the rest. */
function since(known: Verdict[]) {
  const year = (verdict: Verdict) => verdict.since.slice(0, 4)
  const first = known.map(year).sort()[0]
  const younger = known.filter((verdict) => year(verdict) > first)
  const rest = younger.map((verdict) => `${verdict.name} since ${year(verdict)}`)
  return `The percentages count every day since ${[first, ...rest].join(', ')}.`
}

function now(glance: Glance | 'failed' | undefined, limit: number) {
  if (glance === 'failed') return 'Prices didn’t load'
  if (!glance) return 'Loading'
  const risk = glance.risk.at(-1)!
  return `${risk < limit ? 'No warning' : 'Warning'}: ${riskNear(risk, limit)} risk of a ${percent(glance.fall_size)} fall`
}

/**
 * A value once it has stopped changing, for what is slow to work out. The
 * first one after the start counts at once.
 */
function useSettled(value: number, started: boolean) {
  const [settled, setSettled] = useState<number>()
  useEffect(() => {
    if (!started) return
    const timer = setTimeout(() => setSettled(value), 250)
    return () => clearTimeout(timer)
  }, [value, started])
  return settled ?? value
}

function Silhouette(props: { glance?: Glance; limit: number; theme: string }) {
  const { glance, limit, theme } = props
  const [box, { width, height }] = useSize<HTMLSpanElement>()
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!glance || !width) return
    const density = window.devicePixelRatio || 1
    const columns = Math.round(width * density)
    canvas.current!.width = columns
    canvas.current!.height = Math.round(height * density)
    const shape = shapeOf(glance, { from: 0, limit, riskTop: 1, columns })
    drawMountain(canvas.current!, shape, 1.5 * density)
  }, [glance, limit, width, height, theme])

  return (
    <span className={glance ? 'silhouette ready' : 'silhouette'} ref={box} aria-hidden>
      <canvas ref={canvas} />
    </span>
  )
}
