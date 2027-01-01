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

export interface Backtest {
  model: number[]
  holding: number[]
  summary: { model: Summary; holding: Summary; time_in: number }
  years: { year: number; model: number; holding: number }[]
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
    worst: number | null
  }[]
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
