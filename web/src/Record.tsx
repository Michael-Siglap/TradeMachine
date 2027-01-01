import { memo } from 'react'

import { marketPath, useLatest, type Backtest, type Forecast } from './api'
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
  const answer = useLatest<Backtest>(
    marketPath(forecast.symbol, `backtest?limit=${limit}&cost=${cost}`),
  )
  const backtest = answer.data
  if (!backtest) {
    return (
      <section className="sheet warnings">
        <h2>{answer.problem ?? 'Working out its track record'}</h2>
      </section>
    )
  }
  return (
    <>
      <Warnings
        forecast={forecast}
        found={backtest.warnings}
        limit={limit}
        highestLimit={highestLimit}
        onLimit={onLimit}
      />
      <Money
        forecast={forecast}
        backtest={backtest}
        market={market}
        cost={cost}
        busy={!answer.current}
        onCost={onCost}
      />
    </>
  )
})
