/** A moment in the reader's own time zone. */
export const moment = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

const date = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
  return (iso: string) => format.format(new Date(iso))
}

export const longDate = date({ month: 'long', day: 'numeric', year: 'numeric' })
export const shortDate = date({ month: 'short', day: 'numeric', year: 'numeric' })
export const monthName = date({ month: 'short' })

/** A real minus sign, which lines up with digits better than a hyphen. */
const minus = (text: string) => text.replace('-', '−')

export const percent = (value: number, digits = 0) =>
  minus(`${(value * 100).toFixed(digits)}%`)

/** Only reads 0% or 100% when it is exactly that. */
export const share = (value: number) => {
  for (const digits of [0, 1, 2]) {
    const text = percent(value, digits)
    if (value === 0 || value === 1 || ![0, 100].includes(Math.abs(parseFloat(text.replace('−', '-')))))
      return text
  }
  return percent(Math.round(value))
}

/** A risk that is below the warning level never reads as if it had reached it. */
export const riskNear = (risk: number, limit: number) =>
  risk < limit && Math.round(risk * 100) >= Math.round(limit * 100)
    ? percent(Math.floor(risk * 1000) / 1000, 1)
    : percent(risk)

/** The same risk as a count, so 29.9% is 29 of 100 and not yet 30. */
export const outOf100 = (risk: number, limit = 0) => parseInt(riskNear(risk, limit))

export const points = (value: number) => {
  const text = (Math.abs(value) * 100).toFixed(1)
  if (text === '0.0') return '0'
  return `${value < 0 ? '−' : '+'}${text}`
}

export const money = (value: number) =>
  `$${Math.round(value).toLocaleString('en-US')}`

export const shortMoney = (value: number) =>
  `$${value.toLocaleString('en-US', { notation: 'compact' })}`

export const price = (value: number) => {
  const digits = value >= 1000 ? 0 : value >= 10 ? 2 : 4
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits === 4 ? 2 : digits,
    maximumFractionDigits: digits,
  })
}
