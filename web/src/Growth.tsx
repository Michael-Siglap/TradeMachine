import { memo, useState, type PointerEvent } from 'react'

import type { Backtest } from './api'
import { money, shortDate, shortMoney } from './format'
import { clamp, roundTicks } from './scale'
import { useSize } from './useSize'

interface Props {
  dates: string[]
  backtest: Backtest
}

const LEFT = 52
const BOTTOM = 32
const TOP = 12
const LABEL_GAP = 46 // Two end labels closer than this would touch.

/** $10,000 over time: following the model, next to simply holding. */
export const Growth = memo(function Growth({ dates, backtest }: Props) {
  const [box, { width, height }] = useSize<HTMLDivElement>()
  const [hovered, setHovered] = useState<number | null>(null)
  const { model, holding } = backtest
  const days = model.length
  const right = width < 560 ? 0 : 128
  const plotWidth = Math.max(1, width - LEFT - right)
  const plotHeight = Math.max(1, height - TOP - BOTTOM)

  const top = Math.max(...model, ...holding) * 1.02
  const x = (day: number) => LEFT + (day / (days - 1)) * plotWidth
  const y = (value: number) => TOP + (1 - value / top) * plotHeight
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
    const along = (event.clientX - event.currentTarget.getBoundingClientRect().left - LEFT) / plotWidth
    setHovered(clamp(Math.round(along * last), 0, last))
  }
  const years = yearStarts(dates)
  const every = Math.ceil(years.length / Math.max(1, plotWidth / 64))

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
            {roundTicks(0, top, 4).map((tick) => (
              <g key={tick}>
                <line className="grid" x1={LEFT} x2={LEFT + plotWidth} y1={y(tick)} y2={y(tick)} />
                <text x={LEFT - 10} y={y(tick)} dy="0.35em" textAnchor="end">
                  {shortMoney(tick)}
                </text>
              </g>
            ))}
            {years.map(
              (year, i) =>
                i % every === 0 &&
                x(year.day) < LEFT + plotWidth - 20 && (
                  <text key={year.label} x={x(year.day)} y={height - 8}>
                    {year.label}
                  </text>
                ),
            )}
            <path className="holding" d={line(holding)} />
            <path className="model" d={line(model)} />
            {right > 0 &&
              labels.map((end) => (
                <g key={end.name}>
                  <path
                    className="leader"
                    d={`M${LEFT + plotWidth + 6},${end.at}L${LEFT + plotWidth + 16},${end.label}`}
                  />
                  <text className="end" x={LEFT + plotWidth + 22} y={end.label} dy="-0.2em">
                    {money(end.value)}
                  </text>
                  <text x={LEFT + plotWidth + 22} y={end.label} dy="1.1em">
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

function yearStarts(dates: string[]) {
  const starts: { day: number; label: string }[] = []
  for (let day = 1; day < dates.length; day++) {
    const label = dates[day].slice(0, 4)
    if (label !== dates[day - 1].slice(0, 4)) starts.push({ day, label })
  }
  return starts
}
