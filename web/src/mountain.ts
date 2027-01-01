/**
 * Draws a price history as a mountain: solid where the model owned the market,
 * hollow where it sat in cash. Everything is worked out per pixel column, so
 * any two mountains can morph into each other.
 */

/** One value per pixel column, each from 0 to 1. */
export interface Shape {
  /** Height of the price. */
  height: Float32Array
  /** Share of the days in this column when the model wanted to own it. */
  owned: Float32Array
  /** Height of the risk. */
  risk: Float32Array
}

export interface PriceScale {
  low: number
  high: number
  heightOf: (price: number) => number
}

const FLOOR = 0.2 // The lowest price still stands this tall.
const CEILING = 0.95
const HOLLOW = 0.1 // How strongly the hollow parts are tinted.

/** A log scale, so equal heights mean equal percentage moves. */
export function priceScale(close: number[], from: number): PriceScale {
  let low = Infinity
  let high = 0
  for (let day = from; day < close.length; day++) {
    low = Math.min(low, close[day])
    high = Math.max(high, close[day])
  }
  const span = Math.log(high / low) || 1
  return {
    low,
    high,
    heightOf: (price) =>
      FLOOR + (CEILING - FLOOR) * (Math.log(price / low) / span),
  }
}

export function shapeOf(
  data: { close: number[]; risk: number[] },
  options: { from: number; limit: number; riskTop: number; columns: number },
): Shape {
  const { close, risk } = data
  const { from, limit, riskTop, columns } = options
  const scale = priceScale(close, from)
  const perColumn = (close.length - from) / columns
  const shape = {
    height: new Float32Array(columns),
    owned: new Float32Array(columns),
    risk: new Float32Array(columns),
  }
  for (let column = 0; column < columns; column++) {
    const start = from + column * perColumn
    if (perColumn >= 1) {
      const first = Math.floor(start)
      const last = Math.min(close.length, Math.max(first + 1, Math.floor(start + perColumn)))
      let price = 0
      let odds = 0
      let owned = 0
      for (let day = first; day < last; day++) {
        price += close[day]
        odds += risk[day]
        owned += risk[day] < limit ? 1 : 0
      }
      const days = last - first
      shape.height[column] = scale.heightOf(price / days)
      shape.risk[column] = odds / days / riskTop
      shape.owned[column] = owned / days
    } else {
      // Zoomed in: join the days with straight lines between their centres.
      const at = Math.min(close.length - 1, Math.max(from, start - 0.5))
      const day = Math.floor(at)
      const next = Math.min(close.length - 1, day + 1)
      const part = at - day
      shape.height[column] = scale.heightOf(close[day] + (close[next] - close[day]) * part)
      shape.risk[column] = (risk[day] + (risk[next] - risk[day]) * part) / riskTop
      shape.owned[column] = risk[Math.min(close.length - 1, Math.floor(start))] < limit ? 1 : 0
    }
  }
  return shape
}

export function drawMountain(canvas: HTMLCanvasElement, shape: Shape, line: number) {
  const context = prepare(canvas)
  const { width, height } = canvas
  for (let x = 0; x < width; x++) {
    const tall = shape.height[x] * height
    context.globalAlpha = HOLLOW + (1 - HOLLOW) * shape.owned[x]
    context.fillRect(x, height - tall, 1, tall)
  }
  context.globalAlpha = 1
  stroke(context, shape.height, height, line)
}

/** The risk line, with everything above the limit filled in. */
export function drawRisk(
  canvas: HTMLCanvasElement,
  shape: Shape,
  limit: number,
  line: number,
) {
  const context = prepare(canvas)
  const { width, height } = canvas
  for (let x = 0; x < width; x++) {
    const above = (shape.risk[x] - limit) * height
    if (above > 0) context.fillRect(x, height - shape.risk[x] * height, 1, above)
  }
  stroke(context, shape.risk, height, line)
}

function prepare(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')!
  context.clearRect(0, 0, canvas.width, canvas.height)
  // The canvas inherits the section's ink, so it follows the theme.
  context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color
  return context
}

function stroke(
  context: CanvasRenderingContext2D,
  heights: Float32Array,
  height: number,
  line: number,
) {
  context.lineWidth = line
  context.lineJoin = 'round'
  context.beginPath()
  for (let x = 0; x < heights.length; x++) {
    context.lineTo(x + 0.5, height - heights[x] * height)
  }
  context.stroke()
}
