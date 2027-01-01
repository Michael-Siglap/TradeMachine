import { memo, useState, type PointerEvent } from 'react'

import { money, shortDate, shortMoney } from './format'
import { clamp, dateTicks, roundTicks } from './scale'
import { useSize } from './useSize'

interface Line {
  name: string
  look: 'thick' | 'pale' | 'thin'
  /** What $10,000 had become by each date. */
  values: number[]
}

interface Props {
  dates: string[]
  /** The most important one first. */
  lines: Line[]
  /** Start the axis just below the lowest value, for a short record. */
  zoom?: boolean
  /** Stretches to shade, as the first and last day of each. */
  shaded?: { name: string; stretches: [number, number][] }
}

const BOTTOM = 32
const TOP = 12
const LABEL_GAP = 46 // Two end labels closer than this would touch.

/** $10,000 over time, for each way of investing it. */
export const Growth = memo(function Growth({ dates, lines, zoom, shaded }: Props) {
  const [box, { width, height }] = useSize<HTMLDivElement>()
  const [hovered, setHovered] = useState<number | null>(null)
  const last = dates.length - 1
  const left = zoom ? 72 : 52 // Zoomed in, the labels need every digit.
  const right = width < 560 ? 0 : 136
  const plotWidth = Math.max(1, width - left - right)
  const plotHeight = Math.max(1, height - TOP - BOTTOM)

  const top = Math.max(...lines.map(({ values }) => Math.max(...values))) * (zoom ? 1.005 : 1.02)
  const low = zoom ? Math.min(...lines.map(({ values }) => Math.min(...values))) * 0.995 : 0
  const x = (day: number) => left + (day / last) * plotWidth
  const y = (value: number) => TOP + (1 - (value - low) / (top - low)) * plotHeight
  const draw = (values: number[]) => {
    const stride = Math.max(1, Math.floor(values.length / plotWidth))
    let path = ''
    for (let day = 0; day < last; day += stride) {
      path += `${path ? 'L' : 'M'}${x(day).toFixed(1)},${y(values[day]).toFixed(1)}`
    }
    return `${path}L${x(last)},${y(values[last])}`
  }

  const ends = spread(
    lines.map(({ name, values }) => ({ name, value: values[last], at: y(values[last]) })),
    18,
    TOP + plotHeight - 8,
  )

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const along = (event.clientX - event.currentTarget.getBoundingClientRect().left - left) / plotWidth
    setHovered(clamp(Math.round(along * last), 0, last))
  }

  return (
    <figure className="growth">
      <figcaption className="legend">
        {lines.map(({ name, look }) => (
          <span className={`key ${look}`} key={name}>
            {name}
          </span>
        ))}
        {shaded && shaded.stretches.length > 0 && (
          <span className="key shade">{shaded.name}</span>
        )}
      </figcaption>
      <div className="growth-plot" ref={box}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`What $10,000 became. ${lines.map(({ name, values }) => `${name}: ${money(values[last])}.`).join(' ')}`}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHovered(null)}
          >
            {shaded?.stretches.map(([from, to]) => (
              <rect
                className="shade"
                key={from}
                x={x(from)}
                width={Math.max(1, x(to) - x(from))}
                y={TOP}
                height={plotHeight}
              />
            ))}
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
            {lines.toReversed().map(({ name, look, values }) => (
              <path className={look} key={name} d={draw(values)} />
            ))}
            {right > 0 &&
              ends.map((end) => (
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
                {lines.map(({ name, values }) => (
                  <circle r="5" key={name} cx={x(hovered)} cy={y(values[hovered])} />
                ))}
              </g>
            )}
          </svg>
        )}
        {hovered !== null && (
          <div className={hovered > last / 2 ? 'tip before' : 'tip'} style={{ left: x(hovered) }}>
            <p>{shortDate(dates[hovered])}</p>
            {lines.map(({ name, look, values }) => (
              <p className={`key ${look}`} key={name}>
                <strong>{money(values[hovered])}</strong> {name}
              </p>
            ))}
          </div>
        )}
      </div>
    </figure>
  )
})

/** Move labels apart until none of them touch, and keep them inside the chart. */
function spread<T extends { at: number }>(ends: T[], low: number, high: number) {
  const labels = ends.toSorted((a, b) => a.at - b.at).map((end) => ({ ...end, label: end.at }))
  // Lay them out downwards, then push back up whatever ran off the bottom.
  labels.forEach((label, i) => {
    label.label = Math.max(label.at, i ? labels[i - 1].label + LABEL_GAP : low)
  })
  for (let i = labels.length - 1; i >= 0; i--) {
    const below = i < labels.length - 1 ? labels[i + 1].label - LABEL_GAP : high
    labels[i].label = Math.min(labels[i].label, below)
  }
  return labels
}
