import { memo } from 'react'

import { backtestPath, useLatest, type Backtest, type Forecast } from './api'
import { Money } from './Money'
import { Warnings } from './Warnings'

interface Props {
  forecast: Forecast
  market: string
  limit: number
  highestLimit: number
  cost: number
  onLimit: (limit: number) => void
  onCost: (cost: number) => void
}

/** How good its warnings were, and what acting on them would have made. */
export const Record = memo(function Record(props: Props) {
  const { forecast, market, limit, highestLimit, cost, onLimit, onCost } = props
  const answer = useLatest<Backtest>(backtestPath(forecast.symbol, limit, cost))
  const backtest = answer.data
  // The sections are there from the start, so the tabs have somewhere to go.
  return (
    <>
      <section className="sheet warnings" id="warnings" aria-label="Warnings" tabIndex={-1}>
        {backtest ? (
          <Warnings
            forecast={forecast}
            found={backtest.warnings}
            limit={limit}
            highestLimit={highestLimit}
            onLimit={onLimit}
          />
        ) : (
          <h2>{answer.problem ?? 'Working out its track record'}</h2>
        )}
      </section>
      <section className="sheet money" id="money" aria-label="Profit" tabIndex={-1}>
        {backtest ? (
          <Money
            forecast={forecast}
            backtest={backtest}
            market={market}
            cost={cost}
            busy={!answer.current}
            onCost={onCost}
          />
        ) : (
          <h2>{answer.problem ? 'Its results didn’t load either.' : 'Working out what it made'}</h2>
        )}
      </section>
    </>
  )
})
