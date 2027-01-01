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

export const GLANCE = 252 // Days of prices and risk in it.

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

/** Warned to caught are shares of days. Null if there were no such days. */
export interface Found {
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

/** A backtest in a few numbers, for comparing markets. */
export interface Verdict extends MarketName {
  fall_size: number
  /** The first day that counts. */
  since: string
  warnings: Found
  share: number
  model: Summary
  same_share: Summary
}

export interface Backtest extends Compared<number[]> {
  summary: Compared<Summary>
  share: number
  /** Whether cash earned interest, which it only does in dollars. */
  interest: boolean
  warnings: Found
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

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal }).catch(() => {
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

export const backtestPath = (symbol: string, limit: number, cost: number) =>
  marketPath(symbol, `backtest?limit=${limit}&cost=${cost}`)

export const paperPath = (symbol: string, check = 0) => marketPath(symbol, `paper?check=${check}`)

const AT_ONCE = 3 // Browsers allow six requests at a time. The rest are for the open market.
let running = 0
const queue: (() => void)[] = []

/** Do some work once it is its turn. Every list of markets shares one queue. */
async function inTurn(work: () => Promise<void>) {
  if (running < AT_ONCE) running++
  else await new Promise<void>((resolve) => queue.push(resolve))
  await work()
  const next = queue.shift()
  if (next) next()
  else running--
}

/**
 * One answer per market. The first ones appear as they arrive. Later ones, for
 * another path or round, replace them all at once, so they are never mixed.
 */
export function useEveryMarket<T>(
  markets: MarketName[],
  pathOf: (symbol: string) => string,
  round = 0,
) {
  type Answers = { [symbol: string]: T | 'failed' }
  const [shown, setShown] = useState<{ answers: Answers; from?: typeof pathOf }>({ answers: {} })

  useEffect(() => {
    const leaving = new AbortController()
    const { signal } = leaving
    const answers: Answers = {}
    const ask = async (symbol: string) => {
      if (signal.aborted) return
      const answer = await getJson<T>(pathOf(symbol), signal).catch(() => 'failed' as const)
      if (signal.aborted) return
      answers[symbol] = answer
      const all = Object.keys(answers).length === markets.length
      setShown((known) => {
        if (all) return { answers, from: pathOf }
        return known.from ? known : { answers: { ...answers } }
      })
    }
    for (const { symbol } of markets) void inTurn(() => ask(symbol))
    return () => leaving.abort()
  }, [markets, pathOf, round])

  return {
    answers: shown.answers,
    complete: shown.from !== undefined,
    current: shown.from === pathOf,
  }
}

const PATIENCE = 1000
let ready = new Map<string, unknown>()

/**
 * Fetch what the page is about to need, so that it can show it at once. Gives
 * up after a while, as the page can also show that it is waiting.
 */
export async function getReady(...paths: string[]) {
  const found = new Map<string, unknown>()
  const answers = paths.map((path) =>
    getJson(path).then(
      (answer) => found.set(path, answer),
      () => {},
    ),
  )
  await Promise.race([
    Promise.all(answers),
    new Promise((resolve) => setTimeout(resolve, PATIENCE)),
  ])
  ready = new Map(found) // A copy, so nothing old turns up in it later.
}

/**
 * Fetch whatever `path` currently is, one request at a time. While a slider is
 * moving, the values in between are skipped and the last one always arrives.
 */
export function useLatest<T>(path: string) {
  const [answer, setAnswer] = useState<{ path: string; data?: T; problem?: string } | undefined>(
    () => (ready.has(path) ? { path, data: ready.get(path) as T } : undefined),
  )
  const served = useRef(answer?.path)
  const wanted = useRef(path)
  const busy = useRef(false)

  useEffect(() => {
    wanted.current = path
    if (busy.current) return
    busy.current = true
    void (async () => {
      while (served.current !== wanted.current) {
        const next = wanted.current
        try {
          setAnswer({ path: next, data: await getJson<T>(next) })
        } catch (error) {
          setAnswer({ path: next, problem: (error as Error).message })
        }
        served.current = next
      }
      busy.current = false
    })()
  }, [path])

  return { ...answer, current: answer?.path === path }
}
