import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'

import type { Forecast } from './api'
import { monthName, percent, price, shortDate } from './format'
import { drawMountain, drawRisk, priceScale, shapeOf, type Shape } from './mountain'
import { clamp, logTicks } from './scale'
import { useSize } from './useSize'

export const RANGES = { '1 year': 252, '5 years': 1260, All: Infinity }
export type Range = keyof typeof RANGES

export const LOWEST_LIMIT = 0.05

interface Props {
  forecast: Forecast
  limit: number
  onLimit: (limit: number) => void
  highestLimit: number
  range: Range
  day: number
  picked: boolean
  /** Look at a day for as long as the pointer is over it. */
  onPreview: (day: number | null) => void
  /** Stay on a day. */
  onPick: (day: number) => void
  theme: string
}

/** The price mountain, and the risk that decides where it is cut. */
export function Tape(props: Props) {
  const { forecast, limit, onLimit, highestLimit, range, day, picked, theme } = props
  const { close, risk, dates } = forecast
  const [mountainBox, mountainSize] = useSize<HTMLDivElement>()
  const [riskBox, riskSize] = useSize<HTMLDivElement>()
  const mountainCanvas = useRef<HTMLCanvasElement>(null)
  const riskCanvas = useRef<HTMLCanvasElement>(null)
  const riskTop = highestLimit + 0.02

  const from = Math.max(0, close.length - RANGES[range])
  const days = close.length - from
  const scale = priceScale(close, from)
  const width = mountainSize.width
  const xOf = (at: number) => ((at - from + 0.5) / days) * width

  useMorph({
    subject: `${forecast.symbol} ${range}`,
    target: (columns) => shapeOf(forecast, { from, limit, riskTop, columns }),
    width,
    heights: [mountainSize.height, riskSize.height],
    canvases: [mountainCanvas, riskCanvas],
    limit: limit / riskTop,
    theme,
  })

  const dayAt = (event: PointerEvent<HTMLElement>) => {
    const box = mountainBox.current!.getBoundingClientRect()
    const along = (event.clientX - box.left) / box.width
    return clamp(from + Math.floor(along * days), from, close.length - 1)
  }

  const onDayKey = (event: KeyboardEvent) => {
    const move = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -21,
      PageUp: 21,
      Home: -Infinity,
      End: Infinity,
    }[event.key]
    if (move === undefined) return
    event.preventDefault()
    props.onPick(clamp(day + move, from, close.length - 1))
  }

  const moveLimit = (value: number) =>
    onLimit(clamp(Math.round(value * 100) / 100, LOWEST_LIMIT, highestLimit))
  const onLimitDrag = (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const box = riskBox.current!.getBoundingClientRect()
    moveLimit((1 - (event.clientY - box.top) / box.height) * riskTop)
  }
  const limitDrag = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: onLimitDrag,
    onPointerUp: (event: PointerEvent) => event.stopPropagation(),
  }
  const onLimitKey = (event: KeyboardEvent) => {
    const move = { ArrowUp: 1, ArrowRight: 1, PageUp: 5, ArrowDown: -1, ArrowLeft: -1, PageDown: -5 }[event.key]
    if (!move) return
    event.preventDefault()
    moveLimit(limit + move / 100)
  }

  const shown = clamp(day, from, close.length - 1)
  const x = xOf(shown)
  const priceY = (1 - scale.heightOf(close[shown])) * mountainSize.height
  const owned = risk[shown] < limit
  const looking = picked || shown !== close.length - 1
  const limitTop = `${(1 - limit / riskTop) * 100}%`

  return (
    <div className="tape">
      <div
        className="tape-plot"
        role="slider"
        tabIndex={0}
        aria-label="Day"
        aria-valuemin={from}
        aria-valuemax={close.length - 1}
        aria-valuenow={shown}
        aria-valuetext={`${shortDate(dates[shown])}: price ${price(close[shown])}, risk ${percent(risk[shown])}, ${owned ? 'owned' : 'in cash'}`}
        onKeyDown={onDayKey}
        onPointerMove={(event) => props.onPreview(dayAt(event))}
        onPointerDown={(event) => props.onPreview(dayAt(event))}
        onPointerUp={(event) => props.onPick(dayAt(event))}
        onPointerLeave={() => props.onPreview(null)}
        onPointerCancel={() => props.onPreview(null)}
      >
        <div className="mountain" ref={mountainBox}>
          <canvas ref={mountainCanvas} />
          {looking && (
            <>
              <i className="cursor" style={{ left: x, height: priceY }} />
              <i
                className={owned ? 'cursor cut' : 'cursor'}
                style={{ left: x, top: priceY }}
              />
            </>
          )}
          <i className="dot" style={{ left: x, top: priceY }} />
          {looking && (
            <p className={x > width / 2 ? 'flag before' : 'flag'} style={{ left: x }}>
              <strong>{price(close[shown])}</strong> {shortDate(dates[shown])}
            </p>
          )}
        </div>

        <ol className="tape-dates" aria-hidden>
          {dateTicks(dates, from, width).map((tick) => (
            <li key={tick.day} style={{ left: xOf(tick.day) }}>
              {tick.label}
            </li>
          ))}
        </ol>

        <p className="risk-title">Chance of a {percent(forecast.fall_size)} fall within a month</p>
        <div className="risk" ref={riskBox}>
          <canvas ref={riskCanvas} />
          {looking && <i className="cursor" style={{ left: x }} />}
          <i
            className="dot"
            style={{ left: x, top: `${(1 - risk[shown] / riskTop) * 100}%` }}
          />
          <div className="limit-line" style={{ top: limitTop }} {...limitDrag} />
        </div>
      </div>

      <ol className="tape-prices" aria-hidden style={{ height: mountainSize.height }}>
        {logTicks(scale.low * 0.95, scale.high).map((tick) => (
          <li key={tick} style={{ bottom: `${scale.heightOf(tick) * 100}%` }}>
            {tick.toLocaleString('en-US')}
          </li>
        ))}
      </ol>

      <div className="tape-limit" style={{ height: riskSize.height }}>
        <div
          className="limit-handle"
          role="slider"
          tabIndex={0}
          aria-label="Risk limit"
          aria-orientation="vertical"
          aria-valuemin={LOWEST_LIMIT * 100}
          aria-valuemax={Math.round(highestLimit * 100)}
          aria-valuenow={Math.round(limit * 100)}
          aria-valuetext={`Move to cash at ${percent(limit)} risk`}
          onKeyDown={onLimitKey}
          style={{ top: limitTop }}
          {...limitDrag}
        >
          <span>Limit </span>
          {percent(limit)}
          <svg viewBox="0 0 10 16" aria-hidden>
            <path d="M1 6l4-4 4 4M1 10l4 4 4-4" />
          </svg>
        </div>
      </div>
    </div>
  )
}

/** Years, or months when zoomed in, spaced so the labels never touch. */
function dateTicks(dates: string[], from: number, width: number) {
  const months = dates.length - from < 400
  const starts: { day: number; label: string }[] = []
  for (let day = from + 1; day < dates.length; day++) {
    const unit = months ? 7 : 4
    if (dates[day].slice(0, unit) === dates[day - 1].slice(0, unit)) continue
    starts.push({
      day,
      label: months && !dates[day].startsWith('01', 5) ? monthName(dates[day]) : dates[day].slice(0, 4),
    })
  }
  const every = Math.max(1, Math.ceil(starts.length / Math.max(1, width / 72)))
  // Leave out any label that would run off either end.
  const fits = (day: number) => {
    const x = ((day - from) / (dates.length - from)) * width
    return x > 20 && x < width - 20
  }
  return starts.filter((start, i) => i % every === 0 && fits(start.day))
}

interface Morph {
  /** What is drawn. A new subject morphs slowly; the same one just adjusts. */
  subject: string
  target: (columns: number) => Shape
  width: number
  heights: [number, number]
  canvases: [RefObject<HTMLCanvasElement | null>, RefObject<HTMLCanvasElement | null>]
  limit: number
  theme: string
}

/** Keep the canvases drawn, easing from whatever is on screen to the target. */
function useMorph({ subject, target, width, heights, canvases, limit, theme }: Morph) {
  const onScreen = useRef<Shape>(undefined)
  const lastSubject = useRef<string>(undefined)
  const [mountainHeight, riskHeight] = heights

  useEffect(() => {
    if (!width || !mountainHeight || !riskHeight) return
    const density = window.devicePixelRatio || 1
    const columns = Math.round(width * density)
    canvases.forEach((canvas, i) => {
      const height = Math.round(heights[i] * density)
      // Setting a size wipes a canvas, even when it is the same size.
      if (canvas.current!.width !== columns) canvas.current!.width = columns
      if (canvas.current!.height !== height) canvas.current!.height = height
    })

    const goal = target(columns)
    const before = onScreen.current
    const opening = !before
    const resized = before && before.height.length !== columns
    const still = resized || matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = before && !resized ? before : flat(columns)
    const duration = still ? 0 : opening ? 1400 : subject === lastSubject.current ? 160 : 600
    lastSubject.current = subject

    let began: number | undefined
    let frame = 0
    const step = (now: number) => {
      began ??= now // Not earlier, or a busy page would eat the first frames.
      const time = duration ? Math.min(1, (now - began) / duration) : 1
      const shape = time === 1 ? goal : blend(start, goal, time, opening)
      onScreen.current = shape
      drawMountain(canvases[0].current!, shape, 2 * density)
      drawRisk(canvases[1].current!, shape, limit, 1.5 * density)
      if (time < 1) frame = requestAnimationFrame(step)
    }
    // Resizing cleared the canvases, so draw at once when nothing will move.
    if (duration) frame = requestAnimationFrame(step)
    else step(0)
    return () => cancelAnimationFrame(frame)
    // `target` is rebuilt every render; these are the values it depends on.
  }, [subject, limit, width, mountainHeight, riskHeight, theme])
}

const flat = (columns: number): Shape => ({
  height: new Float32Array(columns),
  owned: new Float32Array(columns).fill(1),
  risk: new Float32Array(columns),
})

function blend(from: Shape, to: Shape, time: number, sweep: boolean): Shape {
  const columns = to.height.length
  const shape = flat(columns)
  for (let x = 0; x < columns; x++) {
    // The opening rises from left to right; other changes move all at once.
    const local = sweep ? clamp(time * 1.8 - (x / columns) * 0.8, 0, 1) : time
    const eased = 1 - (1 - local) ** 4
    for (const part of ['height', 'owned', 'risk'] as const) {
      shape[part][x] = from[part][x] + (to[part][x] - from[part][x]) * eased
    }
  }
  return shape
}
