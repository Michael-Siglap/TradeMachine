import { memo, useEffect, useRef, useState } from 'react'

import { getJson, marketPath, type Glance, type MarketName } from './api'
import { percent, riskNear } from './format'
import { drawMountain, shapeOf } from './mountain'
import { useSize } from './useSize'

const AT_ONCE = 3 // Browsers allow six requests at a time; leave some free.

interface Props {
  markets: MarketName[]
  current: string
  limit: number
  theme: string
  onOpen: (symbol: string) => Promise<unknown>
}

/** The same model and warning level on every built-in market, over the past year. */
export const Markets = memo(function Markets(props: Props) {
  const { markets, current, limit, theme, onOpen } = props
  const [glances, setGlances] = useState<{ [symbol: string]: Glance | 'failed' }>({})

  useEffect(() => {
    let stopped = false
    const waiting = markets.map((market) => market.symbol)
    const work = async () => {
      while (waiting.length && !stopped) {
        const symbol = waiting.shift()!
        const result = await getJson<Glance>(marketPath(symbol, 'glance')).catch(
          () => 'failed' as const,
        )
        if (!stopped) setGlances((known) => ({ ...known, [symbol]: result }))
      }
    }
    for (let i = 0; i < AT_ONCE; i++) void work()
    return () => {
      stopped = true
    }
  }, [markets])

  return (
    <section className="sheet others">
      <h2>The same model on other markets</h2>
      <p className="lead">
        The past year, hollow where the risk was {percent(limit)} or more. Open one to see its full
        history.
      </p>
      <ul>
        {markets.map((market) => {
          const glance = glances[market.symbol]
          const ready = glance && glance !== 'failed'
          const risk = ready ? glance.risk[glance.risk.length - 1] : 0
          return (
            <li key={market.symbol}>
              <button
                onClick={() => {
                  void onOpen(market.symbol)
                  scrollTo({ top: 0 })
                }}
                aria-current={market.symbol === current || undefined}
              >
                <Silhouette glance={ready ? glance : undefined} limit={limit} theme={theme} />
                <strong>{market.name}</strong>
                <span>
                  {ready
                    ? `${risk < limit ? 'No warning' : 'Warning'}: ${riskNear(risk, limit)} risk of a ${percent(glance.fall_size)} fall`
                    : glance === 'failed'
                      ? 'Prices didn’t load'
                      : 'Loading'}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
})

function Silhouette(props: { glance?: Glance; limit: number; theme: string }) {
  const { glance, limit, theme } = props
  const [box, { width, height }] = useSize<HTMLDivElement>()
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
    <div className={glance ? 'silhouette ready' : 'silhouette'} ref={box}>
      <canvas ref={canvas} />
    </div>
  )
}
