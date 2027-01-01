import { memo, useState, type PointerEvent } from 'react'

import type { Backtest } from './api'
import { money, shortDate, shortMoney } from './format'
import { clamp, dateTicks, roundTicks } from './scale'
import { useSize } from './useSize'

interface Props {
  dates: string[]
  backtest: Pick<Backtest, 'model' | 'holding'>
  /** Start the axis just below the lowest value, for a short record. */
  zoom?: boolean
}

const BOTTOM = 32
const TOP = 12
const LABEL_GAP = 46 // Two end labels closer than this would touch.

/** $10,000 over time: following the model, next to simply holding. */
export const Growth = memo(function Growth({ dates, backtest, zoom }: Props) {
  const [box, { width, height }] = useSize<HTMLDivElement>()
  const [hovered, setHovered] = useState<number | null>(null)
  const { model, holding } = backtest
  const days = model.length
  const left = zoom ? 72 : 52 // Zoomed in, the labels need every digit.
  const right = width < 560 ? 0 : 128
  const plotWidth = Math.max(1, width - left - right)
  const plotHeight = Math.max(1, height - TOP - BOTTOM)

  const top = Math.max(...model, ...holding) * (zoom ? 1.005 : 1.02)
  const low = zoom ? Math.min(...model, ...holding) * 0.995 : 0
  const x = (day: number) => left + (day / (days - 1)) * plotWidth
  const y = (value: number) => TOP + (1 - (value - low) / (top - low)) * plotHeight
  const line = (values: number[]) => {
    const stride = Math.max(1, Math.floor(days / plotWidth))
    let path = ''
    for (let day = 0; day < days; day += stride) path += `${path ? 'L' : 'M'}${x(day).toFixed(1)},${y(values[day]).toFixed(1)}`
    return `${path}L${x(days - 1)},${y(values[days - 1])}`
  }

  const last = days - 1
  const ends = [
    { name: 'Just holding', value: holding[last], at: y(holding[last]) },
    { name: 'The model', value: model[last], at: y(model[last]) },
  ]
  const [upper, lower] = ends[0].at <= ends[1].at ? ends : [ends[1], ends[0]]
  const push = Math.max(0, LABEL_GAP - (lower.at - upper.at)) / 2
  const labels = [
    { ...upper, label: clamp(upper.at - push, 18, height) },
    { ...lower, label: Math.min(lower.at + push, TOP + plotHeight - 8) },
  ]

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const along = (event.clientX - event.currentTarget.getBoundingClientRect().left - left) / plotWidth
    setHovered(clamp(Math.round(along * last), 0, last))
  }

  return (
    <figure className="growth">
      <figcaption className="legend">
        <span className="key thick">The model</span>
        <span className="key thin">Just holding</span>
      </figcaption>
      <div className="growth-plot" ref={box}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`$10,000 became ${money(model[last])} following the model and ${money(holding[last])} just holding.`}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHovered(null)}
          >
            {roundTicks(low, top, 4).map((tick) => (
              <g key={tick}>
                <line className="grid" x1={left} x2={left + plotWidth} y1={y(tick)} y2={y(tick)} />
                <text x={left - 10} y={y(tick)} dy="0.35em" textAnchor="end">
                  {zoom ? money(tick) : shortMoney(tick)}
                </text>
              </g>
            ))}
            {dateTicks(dates, 0, plotWidth).map((tick) => (
              <text key={tick.day} x={x(tick.day)} y={height - 8}>
                {tick.label}
              </text>
            ))}
            <path className="holding" d={line(holding)} />
            <path className="model" d={line(model)} />
            {right > 0 &&
              labels.map((end) => (
                <g key={end.name}>
                  <path
                    className="leader"
                    d={`M${left + plotWidth + 6},${end.at}L${left + plotWidth + 16},${end.label}`}
                  />
                  <text className="end" x={left + plotWidth + 22} y={end.label} dy="-0.2em">
                    {money(end.value)}
                  </text>
                  <text x={left + plotWidth + 22} y={end.label} dy="1.1em">
                    {end.name}
                  </text>
                </g>
              ))}
            {hovered !== null && (
              <g>
                <line className="cross" x1={x(hovered)} x2={x(hovered)} y1={TOP} y2={TOP + plotHeight} />
                <circle r="5" cx={x(hovered)} cy={y(holding[hovered])} />
                <circle r="5" cx={x(hovered)} cy={y(model[hovered])} />
              </g>
            )}
          </svg>
        )}
        {hovered !== null && (
          <div
            className={hovered > days / 2 ? 'tip before' : 'tip'}
            style={{ left: x(hovered) }}
          >
            <p>{shortDate(dates[hovered])}</p>
            <p className="key thick">
              <strong>{money(model[hovered])}</strong> The model
            </p>
            <p className="key thin">
              <strong>{money(holding[hovered])}</strong> Just holding
            </p>
          </div>
        )}
      </div>
    </figure>
  )
})
