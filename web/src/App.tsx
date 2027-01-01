import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import {
  backtestPath,
  GLANCE,
  getJson,
  getReady,
  marketPath,
  paperPath,
  useEveryMarket,
  type Forecast,
  type Glance,
  type MarketName,
} from './api'
import { Board, bringIntoView, type Glances } from './Board'
import { longDate, outOf100, percent, riskNear } from './format'
import { MarketPicker } from './MarketPicker'
import { Finding, Markets, useVerdicts, type Verdicts } from './Markets'
import { Paper } from './Paper'
import { Reasons } from './Reasons'
import { Record } from './Record'
import { goOn, Tabs } from './Tabs'
import { RANGES, Tape, type Range } from './Tape'
import { useTheme } from './useTheme'

const DEFAULT_MARKET = '^GSPC'
const DEFAULT_LIMIT = 0.3 // Only until the first forecast brings the real one.
const NONE: MarketName[] = []
const glancePath = (symbol: string) => marketPath(symbol, 'glance')
/** A market that couldn't be opened, and why. */
type Refusal = { symbol: string; why: string }
const marketInAddress = () =>
  new URLSearchParams(location.search).get('market') ?? DEFAULT_MARKET

export function App() {
  const [theme, setTheme] = useTheme()
  const [markets, setMarkets] = useState<MarketName[]>([])
  const [forecast, setForecast] = useState<Forecast>()
  const [problem, setProblem] = useState<Refusal>() // While no market is open at all.
  const [refused, setRefused] = useState<Refusal>() // While another one is.
  const [opening, setOpening] = useState<string>() // The market that is on its way.
  const [round, setRound] = useState(0)
  const [chosenLimit, setLimit] = useState<number>()
  const [chosenCost, setCost] = useState<number>()
  const latestRequest = useRef(0)
  const limit = chosenLimit ?? forecast?.defaults.limit ?? DEFAULT_LIMIT
  const cost = chosenCost ?? forecast?.defaults.cost ?? 0

  // The open market goes first. Training the others meanwhile would slow it.
  const others = useEveryMarket<Glance>(forecast || problem ? markets : NONE, glancePath, round)
  const glances = useMemo(
    () => (forecast ? { ...others.answers, [forecast.symbol]: glanceAt(forecast) } : others.answers),
    [others.answers, forecast],
  )

  // They come after the glances in the queue, so the board fills up first.
  const verdicts = useVerdicts(forecast ? markets : NONE, limit, cost, round)

  // Ask about every market again once one that failed opens after all, or when
  // a newer forecast shows that the answers are from before the latest close.
  const known = useRef({ glances: others.answers, verdicts: verdicts.answers })
  useEffect(() => {
    known.current = { glances: others.answers, verdicts: verdicts.answers }
  })
  useEffect(() => {
    if (!forecast) return
    const glance = known.current.glances[forecast.symbol]
    const verdict = known.current.verdicts[forecast.symbol]
    const old = glance && glance !== 'failed' && glance.date < forecast.dates.at(-1)!
    if (old || glance === 'failed' || verdict === 'failed') setRound((round) => round + 1)
  }, [forecast])

  // What to have ready when the market changes, without a new openMarket.
  const now = useRef({ limit, cost, open: false })
  useEffect(() => {
    now.current = { limit, cost, open: forecast !== undefined }
  })
  const keepInPlace = useStayingInPlace(forecast)

  /** Show a market. Returns what went wrong, if anything did. */
  const openMarket = useCallback(async (symbol: string) => {
    const request = ++latestRequest.current
    setOpening(symbol)
    setRefused(undefined)
    try {
      const next = await getJson<Forecast>(marketPath(symbol, 'forecast'))
      if (now.current.open) {
        // Then the sheets further down change at once too, and keep their size.
        const { limit, cost } = now.current
        await getReady(backtestPath(next.symbol, limit, cost), paperPath(next.symbol))
      }
      if (request !== latestRequest.current) return
      keepInPlace()
      setForecast(next)
      setProblem(undefined)
      const before = marketInAddress()
      if (next.symbol !== before) {
        // Only its spelling differs if the address asked for it, like ?market=msft.
        const how = symbol === before ? 'replaceState' : 'pushState'
        history[how](null, '', `?market=${encodeURIComponent(next.symbol)}`)
      }
    } catch (error) {
      if (request !== latestRequest.current) return
      return (error as Error).message
    } finally {
      if (request === latestRequest.current) setOpening(undefined)
    }
  }, [keepInPlace])

  const explain = useCallback(
    (symbol: string, why: string) =>
      (now.current.open ? setRefused : setProblem)({ symbol, why }),
    [],
  )

  /** The same, and the page itself says what went wrong. */
  const openOrExplain = useCallback(
    async (symbol: string) => {
      const why = await openMarket(symbol)
      if (why) explain(symbol, why)
    },
    [openMarket, explain],
  )

  /** The same for the start of a visit, when the list of markets is needed too. */
  const start = useCallback(
    (symbol: string) => {
      getJson<MarketName[]>('/api/markets').then(
        (list) => setMarkets((known) => (known.length ? known : list)),
        () => {}, // Trying again asks for it again too.
      )
      void openOrExplain(symbol)
    },
    [openOrExplain],
  )

  const closeRefused = () => {
    // The button that had the focus goes away, so hand it to that market's own,
    // or to the open market's if it isn't on the board.
    const buttons = [...document.querySelectorAll<HTMLElement>('.board button')]
    const button =
      buttons[markets.findIndex(({ symbol }) => symbol === refused?.symbol)] ??
      buttons.find((one) => one.ariaCurrent) ??
      buttons[0]
    if (button) {
      bringIntoView(button.closest('ul')!, button)
      button.focus({ preventScroll: true }) // The page itself stays where it is.
    }
    setRefused(undefined)
  }

  useEffect(() => {
    const openFromAddress = () => start(marketInAddress())
    openFromAddress()
    addEventListener('popstate', openFromAddress)
    return () => removeEventListener('popstate', openFromAddress)
  }, [start])

  return (
    <>
      <header className="top">
        <a className="wordmark" href="/">
          TradeMachine
        </a>
        <p className="board-note">
          <span>Each market’s risk of a sharp fall. </span>A box means a warning.
        </p>
        <Board
          markets={markets}
          glances={glances}
          current={forecast?.symbol}
          opening={opening}
          limit={limit}
          onOpen={openOrExplain}
        />
        <button
          className="theme"
          aria-label={theme === 'dark' ? 'Use light colours' : 'Use dark colours'}
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 3a9 9 0 0 1 0 18z" />
          </svg>
        </button>
        {refused && (
          <p className="refused" role="alert">
            {refused.why}{' '}
            <button className="plain" onClick={closeRefused}>
              Close
            </button>
          </p>
        )}
      </header>
      {forecast ? (
        <Machine
          forecast={forecast}
          markets={markets}
          glances={glances}
          verdicts={verdicts}
          loading={opening !== undefined}
          limit={limit}
          cost={cost}
          theme={theme}
          onOpen={openMarket}
          onExplain={explain}
          onOpenFromList={openOrExplain}
          onLimit={setLimit}
          onCost={setCost}
        />
      ) : (
        <main className="sheet call waiting">
          <Intro />
          {problem ? (
            <>
              <h1>That market didn’t load</h1>
              <p className="lead" role="alert">
                {problem.why}
              </p>
              <p>
                <button className="button" onClick={() => !opening && start(problem.symbol)}>
                  {opening ? 'Loading' : 'Try again'}
                </button>{' '}
                {problem.symbol !== DEFAULT_MARKET && <a href="/">Open the S&P 500</a>}
              </p>
            </>
          ) : (
            <h1 role="status">Reading years of prices</h1>
          )}
        </main>
      )}
    </>
  )
}

/** What the less familiar names stand for. */
const ABOUT: { [symbol: string]: string } = {
  '^GSPC': 'The S&P\u00a0500 is 500 large US companies.',
  '^NDX': 'The Nasdaq-100 is 100 large companies, many in tech.',
  '^RUT': 'The Russell 2000 is about 2,000 smaller US companies.',
  '^N225': 'The Nikkei 225 is 225 large Japanese companies.',
}

/** Keeps room for the longest case, so the chart below holds still. A button doesn't wrap. */
const LONGEST =
  'No warning as of September 30, 2026. It warns at 30%. Its warnings look like more than luck in 8\u00a0of\u00a08\u00a0markets. This isn’t one of them.'

/** What this is. It comes first, even while there is nothing else to show. */
function Intro() {
  return (
    <p className="intro">
      TradeMachine uses past prices to estimate how likely a market is to fall sharply within a
      month. Use it to learn, not to trade.
    </p>
  )
}

interface MachineProps {
  forecast: Forecast
  markets: MarketName[]
  glances: Glances
  verdicts: Verdicts
  loading: boolean
  limit: number
  cost: number
  theme: string
  onOpen: (symbol: string) => Promise<string | undefined>
  onExplain: (symbol: string, why: string) => void
  onOpenFromList: (symbol: string) => void
  onLimit: (limit: number) => void
  onCost: (cost: number) => void
}

function Machine(props: MachineProps) {
  const { forecast, markets, glances, verdicts, loading, limit, cost, theme } = props
  const { onOpen, onExplain, onOpenFromList, onLimit, onCost } = props
  const { dates, risk, usual, worst, fall_size } = forecast
  const [range, setRange] = useState<Range>('All')
  const [picked, setPicked] = useState<number | null>(null)
  const [preview, setPreview] = useState<number | null>(null)

  // A new market keeps the limit and cost, but its days are different ones.
  const [symbol, setSymbol] = useState(forecast.symbol)
  const [keptLimit, setKeptLimit] = useState(limit)
  const switched = symbol !== forecast.symbol
  if (switched) {
    setSymbol(forecast.symbol)
    setKeptLimit(limit)
    setPicked(null)
    setPreview(null)
  }

  // React finishes this render before the reset above applies, and the old day
  // may not exist in a shorter history.
  const last = dates.length - 1
  const day = switched ? last : (preview ?? picked ?? last)
  const latest = day === last
  // The limit kept from another market may be above this one's own range.
  const highestLimit = Math.max(0.6, keptLimit, Math.ceil(Math.max(...risk) * 20) / 20)
  const upTo = `${forecast.symbol} ${dates[last]}`
  const market = forecast.kind === 'INDEX' ? `the ${forecast.name}` : forecast.name
  const about = ABOUT[forecast.symbol] ?? ''
  const pick = (next: number) => {
    setPicked(next === last ? null : next)
    if (next <= last - RANGES[range]) setRange('All') // Keep it on the chart.
  }

  useEffect(() => {
    document.title = `${percent(risk[last])} risk, ${forecast.name} | TradeMachine`
  }, [forecast])

  return (
    <main aria-busy={loading}>
      <section className="sheet call" id="today" aria-label="Today" tabIndex={-1}>
        <Intro />
        <div className="headline">
          <h1>
            <span>{riskNear(risk[day], limit)} risk</span>{' '}
            <span>of a {percent(fall_size)} fall</span> <span>in </span>
          </h1>
          <MarketPicker markets={markets} onPick={onOpen} onFailLater={onExplain}>
            {market}
          </MarketPicker>
        </div>
        <div className="lead in-words">
          <p data-longest={`${inWords(0.24, 0.18, limit, false)} ${about}`}>
            {inWords(risk[day], usual[day], limit, latest)} {latest && about}
          </p>
          <p data-longest={LONGEST}>
            <strong>
              {risk[day] < limit ? 'No warning' : 'Warning'} {latest ? 'as of' : 'on'}{' '}
              {longDate(dates[day])}.
            </strong>{' '}
            {latest ? (
              <>
                It warns at {percent(limit)}. <Finding symbol={forecast.symbol} verdicts={verdicts} />
              </>
            ) : (
              outcome(worst[day], fall_size)
            )}
          </p>
        </div>
        {forecast.stale && (
          <p className="notice" role="status">
            Yahoo Finance didn’t return new prices, so these are saved prices.
          </p>
        )}

        <div className="controls">
          <fieldset>
            <legend>Show</legend>
            {(Object.keys(RANGES) as Range[]).map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="range"
                  checked={range === option}
                  onChange={() => {
                    setRange(option)
                    // Don't stay on a day that is no longer on the chart.
                    if (picked !== null && picked <= last - RANGES[option]) setPicked(null)
                  }}
                />
                {option}
              </label>
            ))}
          </fieldset>
          <p className="legend">
            <span className="key solid">Price</span>
            <span className="key hollow">Warning</span>
          </p>
          {picked !== null && (
            <button className="plain" onClick={() => setPicked(null)}>
              Back to latest
            </button>
          )}
        </div>

        <Tape
          forecast={forecast}
          limit={limit}
          onLimit={onLimit}
          highestLimit={highestLimit}
          range={range}
          day={day}
          picked={picked !== null}
          onPreview={setPreview}
          onPick={pick}
          theme={theme}
        />
      </section>

      <Reasons forecast={forecast} day={day} limit={limit} onPick={pick} />

      {/* The keys mean these never show results of another market, or from before the latest close. */}
      <Record
        key={upTo}
        forecast={forecast}
        market={market}
        limit={limit}
        highestLimit={highestLimit}
        cost={cost}
        onLimit={onLimit}
        onCost={onCost}
      />

      <Paper
        key={`paper ${upTo}`}
        symbol={forecast.symbol}
        market={market}
      />

      {markets.length > 0 && (
        <Markets
          markets={markets}
          glances={glances}
          verdicts={verdicts}
          current={forecast.symbol}
          theme={theme}
          onOpen={onOpenFromList}
        />
      )}

      <footer className="sheet fine">
        <h2>How it works</h2>
        <div>
          <p>
            <strong>Nothing here sees the future.</strong> The model retrains once a month on what
            was known at the time. Acting on a warning means trading one day later, at the close.
            Cash in dollars earns the three-month US Treasury bill rate. Other cash earns nothing.
          </p>
          <p>
            <strong>Prices come from Yahoo Finance,</strong> adjusted for splits and dividends.
            Index prices leave dividends out, so holding one would have done better than shown.
          </p>
          <p>
            <strong>It can’t place trades.</strong> It looks only at prices, not at news or company
            results. Treat it as a way to learn, not as financial advice.
          </p>
        </div>
      </footer>
      <Tabs markets={markets.length > 0} />
    </main>
  )
}

/**
 * When the market changes, the sheet being read stays where it is on the
 * screen, even if the sheets above it get taller or shorter. Some sheets are
 * replaced by new ones, so the focus has to be put back as well.
 */
function useStayingInPlace(forecast: Forecast | undefined) {
  const before = useRef<{ reading?: string; top: number; focused?: string }>(undefined)
  useLayoutEffect(() => {
    const { reading, top, focused } = before.current ?? {}
    before.current = undefined
    if (focused && document.activeElement === document.body) {
      document.getElementById(focused)?.focus({ preventScroll: true })
    }
    if (goOn()) return // Not both, or the browser would stop half way.
    const sheet = reading && document.getElementById(reading)
    if (sheet) scrollBy({ top: sheet.getBoundingClientRect().top - top!, behavior: 'instant' })
  }, [forecast])
  return useCallback(() => {
    const sheets = [...document.querySelectorAll('.sheet[id]')]
    const sheet = sheets.findLast((s) => s.getBoundingClientRect().top < innerHeight / 2)
    before.current = {
      reading: scrollY ? sheet?.id : undefined,
      top: sheet?.getBoundingClientRect().top ?? 0,
      focused: document.activeElement?.closest('.sheet[id]')?.id,
    }
  }, [])
}

/** The part of a forecast that the lists of markets show. */
const glanceAt = ({ symbol, name, fall_size, dates, close, risk }: Forecast): Glance => ({
  symbol,
  name,
  fall_size,
  date: dates.at(-1)!,
  close: close.slice(-GLANCE),
  risk: risk.slice(-GLANCE),
})

/** The two percentages as a number of days, which is easier to picture. */
function inWords(risk: number, usual: number, limit: number, latest: boolean) {
  const [expects, is] = latest ? ['expects', 'it’s'] : ['expected', 'it was']
  return `Its computer model ${expects} such a fall after about ${outOf100(risk, limit)} of 100 days like this. Usually ${is} ${outOf100(usual)}.`
}

function outcome(worst: number | null, fall: number) {
  if (worst === null) return 'That month isn’t over yet.'
  if (worst <= -fall) return `The price then fell ${percent(-worst)}.`
  if (worst < 0) return `The price then dipped ${percent(-worst, 1)} at most.`
  return 'The price then never closed lower.'
}
