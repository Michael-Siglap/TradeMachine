import { useEffect, useRef, useState } from 'react'

export interface MarketName {
  symbol: string
  name: string
}

export interface Signal {
  key: string
  label: string
  values: number[]
  /** How far this signal moved the risk each day. */
  pushes: number[]
}

/** One entry per trading day in every array. */
export interface Forecast extends MarketName {
  kind: string
  currency: string
  stale: boolean
  fall_size: number
  defaults: { limit: number; cost: number }
  dates: string[]
  close: number[]
  risk: number[]
  /** How often a fall that big had followed, as known that day. */
  usual: number[]
  starting: number[]
  /** Lowest close of the following month, or null while it unfolds. */
  worst: (number | null)[]
  signals: Signal[]
  score: {
    skill: number
    groups: { said: number; happened: number; days: number }[]
  }
}

export interface Glance extends MarketName {
  fall_size: number
  date: string
  close: number[]
  risk: number[]
}

interface Summary {
  final: number
  yearly: number
  worst_drop: number
}

/** One value for following the model, and for two ways of ignoring it. */
interface Compared<T> {
  model: T
  /** Always keeping the share in the market that the model had on average. */
  same_share: T
  holding: T
}

export interface Backtest extends Compared<number[]> {
  summary: Compared<Summary>
  share: number
  /** Whether cash earned interest, which it only does in dollars. */
  interest: boolean
  /** Warned to caught are shares of days. Null if there were no such days. */
  warnings: {
    /** The level these were worked out for. */
    limit: number
    warned: number
    after: number | null
    otherwise: number | null
    /** Of the days before a fall, how many had a warning. */
    caught: number | null
    /** How many separate runs of days the warnings came in. */
    stretches: number
    /** Whether the gap between after and otherwise could be chance. */
    luck: boolean | null
  }
  years: (Compared<number> & { year: number })[]
  trades: { bought: string; sold: string | null; gain: number }[]
}

/** One entry per trading day since the first call in dates, model and holding. */
export interface PaperRecord {
  followed: boolean
  limit: number
  calls: {
    day: string
    saved_at: string
    risk: number
    fall_size: number
    own: boolean
    /** Null until the month after the call is over. */
    worst: number | null
    fell: boolean
    /** Saved when part of that month had already passed. */
    late: boolean
  }[]
  /** Only calls whose month is over, without the late ones. */
  falls: {
    late: number
    warnings: number
    falls_after: number
    others: number
    falls_otherwise: number
  }
  missed: number
  dates: string[]
  model: number[]
  holding: number[]
}

const UNREACHABLE =
  'The app can’t reach its server. Check that scripts/serve.py is still running.'

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path).catch(() => {
    throw new Error(UNREACHABLE)
  })
  const body = await response.json().catch(() => null)
  if (response.ok && body) return body as T
  const message: string =
    body?.message ?? 'The server ran into a problem. Its terminal window has the details.'
  throw new Error(message.replaceAll("'", '’'))
}

export const marketPath = (symbol: string, part: string) =>
  `/api/markets/${encodeURIComponent(symbol)}/${part}`

/**
 * Fetch whatever `path` currently is, one request at a time. While a slider is
 * moving, the values in between are skipped and the last one always arrives.
 */
export function useLatest<T>(path: string) {
  const [answer, setAnswer] = useState<{ path: string; data?: T; problem?: string }>()
  const wanted = useRef(path)
  const busy = useRef(false)

  useEffect(() => {
    wanted.current = path
    if (busy.current) return
    busy.current = true
    void (async () => {
      let served: string | undefined
      while (served !== wanted.current) {
        const next = wanted.current
        try {
          setAnswer({ path: next, data: await getJson<T>(next) })
        } catch (error) {
          setAnswer({ path: next, problem: (error as Error).message })
        }
        served = next
      }
      busy.current = false
    })()
  }, [path])

  return { ...answer, current: answer?.path === path }
}
