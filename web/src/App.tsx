import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react'

import { getJson, marketPath, type Forecast, type MarketName } from './api'
import { longDate, percent, riskNear } from './format'
import { MarketPicker } from './MarketPicker'
import { Markets } from './Markets'
import { Paper } from './Paper'
import { Reasons } from './Reasons'
import { Record } from './Record'
import { RANGES, Tape, type Range } from './Tape'
import { useTheme } from './useTheme'

const DEFAULT_MARKET = '^GSPC'
const marketInAddress = () =>
  new URLSearchParams(location.search).get('market') ?? DEFAULT_MARKET

export function App() {
  const [theme, setTheme] = useTheme()
  const [markets, setMarkets] = useState<MarketName[]>([])
  const [forecast, setForecast] = useState<Forecast>()
  const [problem, setProblem] = useState<string>()
  const [loading, setLoading] = useState(true)
  const latestRequest = useRef(0)

  /** Show a market. Returns what went wrong, if anything did. */
  const openMarket = useCallback(async (symbol: string) => {
    const request = ++latestRequest.current
    setLoading(true)
    try {
      const next = await getJson<Forecast>(marketPath(symbol, 'forecast'))
      if (request !== latestRequest.current) return
      setForecast(next)
      setProblem(undefined)
      if (next.symbol !== marketInAddress()) {
        history.pushState(null, '', `?market=${encodeURIComponent(next.symbol)}`)
      }
    } catch (error) {
      if (request !== latestRequest.current) return
      return (error as Error).message
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }, [])

  const openFromAddress = useCallback(
    async () => setProblem(await openMarket(marketInAddress())),
    [openMarket],
  )

  useEffect(() => {
    void openFromAddress()
    getJson<MarketName[]>('/api/markets').then(setMarkets, () => {})
    addEventListener('popstate', openFromAddress)
    return () => removeEventListener('popstate', openFromAddress)
  }, [openFromAddress])

  return (
    <>
      <header className="top">
        <a className="wordmark" href="/">
          TradeMachine
        </a>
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
      </header>
      {forecast ? (
        <Machine
          forecast={forecast}
          markets={markets}
          loading={loading}
          theme={theme}
          onOpen={openMarket}
        />
      ) : (
        <main className="sheet call waiting">
          {problem ? (
            <>
              <h1>That market didn’t load</h1>
              <p className="lead" role="alert">
                {problem}
              </p>
              <p>
                <button className="button" onClick={openFromAddress}>
                  Try again
                </button>{' '}
                {marketInAddress() !== DEFAULT_MARKET && <a href="/">Open the S&P 500</a>}
              </p>
            </>
          ) : (
            <h1 role="status">Reading twenty years of prices</h1>
          )}
        </main>
      )}
    </>
  )
}

interface MachineProps {
  forecast: Forecast
  markets: MarketName[]
  loading: boolean
  theme: string
  onOpen: (symbol: string) => Promise<string | undefined>
}

function Machine({ forecast, markets, loading, theme, onOpen }: MachineProps) {
  const { dates, risk, usual, worst, fall_size, defaults } = forecast
  const [limit, setLimit] = useState(defaults.limit)
  const settledLimit = useDeferredValue(limit) // For what is far down the page.
  const [cost, setCost] = useState(defaults.cost)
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
  const market = forecast.kind === 'INDEX' ? `the ${forecast.name}` : forecast.name

  return (
    <main aria-busy={loading}>
      <section className="sheet call">
        <div className="headline">
          <h1>
            <span>{riskNear(risk[day], limit)} risk</span>{' '}
            <span>of a {percent(fall_size)} fall</span> <span>in </span>
          </h1>
          <MarketPicker markets={markets} onPick={onOpen}>
            {market}
          </MarketPicker>
        </div>
        <p className="lead">
          <strong>{risk[day] < limit ? 'No warning.' : 'Warning.'}</strong>{' '}
          {latest
            ? `That’s for the month after ${longDate(dates[day])}. Usually it’s ${percent(usual[day])}, and the model warns at ${percent(limit)}.`
            : `That was for the month after ${longDate(dates[day])}, when ${percent(usual[day])} was usual. ${outcome(worst[day], fall_size)}`}
        </p>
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
            <span className="key solid">No warning</span>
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
          onLimit={setLimit}
          highestLimit={highestLimit}
          range={range}
          day={day}
          picked={picked !== null}
          onPreview={setPreview}
          onPick={(next) => setPicked(next === last ? null : next)}
          theme={theme}
        />
      </section>

      <Reasons forecast={forecast} day={day} limit={limit} />

      {/* The key means one market's results never appear under another's name. */}
      <Record
        key={forecast.symbol}
        forecast={forecast}
        market={market}
        limit={limit}
        highestLimit={highestLimit}
        cost={cost}
        onLimit={setLimit}
        onCost={setCost}
      />

      <Paper key={`paper ${forecast.symbol}`} symbol={forecast.symbol} market={market} />

      {markets.length > 0 && (
        <Markets
          markets={markets}
          current={forecast.symbol}
          limit={settledLimit}
          theme={theme}
          onOpen={onOpen}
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
    </main>
  )
}

function outcome(worst: number | null, fall: number) {
  if (worst === null) return 'That month isn’t over yet.'
  if (worst <= -fall) return `The price then fell ${percent(-worst)}.`
  if (worst < 0) return `The price then dipped ${percent(-worst, 1)} at most.`
  return 'The price then never closed lower.'
}
