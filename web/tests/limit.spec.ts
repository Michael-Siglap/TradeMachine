import { longDate, money, percent, share as shareOf } from '../src/format'
import { expect, test, type App } from './app'

/** The results on the page should be what the server works out. */
async function expectResults(app: App, limit: number, cost = 0.0005) {
  const { summary, share, warnings } = await app.backtest(
    '^GSPC',
    `limit=${limit / 100}&cost=${cost}`,
  )
  await expect(app.results).toContainText(
    `would have become ${money(summary.model.final)}, with a worst drop of ${percent(-summary.model.worst_drop)}.`,
  )
  await expect(app.results).toContainText(`Always keeping ${shareOf(share)} of it`)
  await expect(app.results).toContainText(
    `would have made it ${money(summary.same_share.final)}, with a worst drop of ${percent(-summary.same_share.worst_drop)}.`,
  )
  await expect(app.warnings).toContainText(`it warned on ${percent(warnings.warned)} of days`)
  await expect(app.warnings).toContainText(
    `followed ${percent(warnings.after!)} of those, and ${percent(warnings.otherwise!)} of the other days`,
  )
}

test('dragging the limit changes the chart and the results', async ({ app, page }) => {
  await app.open()
  await expectResults(app, 30)
  await app.settle()
  const results = await app.results.innerText()
  const calm = await app.shareCalm()

  const handle = (await app.limit.boundingBox())!
  const x = handle.x + handle.width / 2
  const y = handle.y + handle.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 25, { steps: 10 })
  await page.mouse.up()

  const limit = await app.limitShown()
  expect(limit).toBeLessThan(30)
  await expect(app.results).not.toHaveText(results)
  await expectResults(app, limit)
  await expect.poll(() => app.shareCalm()).toBeLessThan(calm)
  await expect(app.lead).toContainText('arning as of') // Dragging didn't pick a day.
})

test('the dashed line can be dragged too', async ({ app, page }) => {
  await app.open()
  const line = (await page.locator('.limit-line').boundingBox())!
  const y = line.y + line.height / 2
  await page.mouse.move(line.x + 400, y)
  await page.mouse.down()
  await page.mouse.move(line.x + 400, y - 15, { steps: 5 })
  await page.mouse.up()
  expect(await app.limitShown()).toBeGreaterThan(30)
  await expect(page.getByRole('button', { name: 'Back to latest' })).toBeHidden()
})

test('the limit moves with the keyboard', async ({ app }) => {
  await app.open()
  await app.limit.press('ArrowDown')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '29')
  await app.limit.press('PageUp')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '34')
  await expectResults(app, 34)
})

test('the trade cost changes the results, and both settings can be reset', async ({ app, page }) => {
  await app.open()
  await page.getByLabel('Cost of each trade').fill('50')
  await page.getByLabel('Warn when the risk reaches').fill('25')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '25')
  await expectResults(app, 25, 0.005)

  await page.getByRole('button', { name: 'Reset the level' }).click()
  await expectResults(app, 30, 0.005)
  await page.getByRole('button', { name: 'Reset the cost' }).click()
  await expectResults(app, 30)
})

test('the headline gives the risk, and the level decides if it is a warning', async ({ app, page }) => {
  const { risk, usual, fall_size } = await app.forecast('^GSPC')
  const now = risk.at(-1)!
  await app.open()
  await expect(app.headline).toContainText(`${percent(now)} risk of a ${percent(fall_size)} fall`)
  await expect(app.lead).toContainText(`after about ${Math.round(now * 100)} of 100 days like this.`)
  await expect(app.lead).toContainText(`Usually it’s ${Math.round(usual.at(-1)! * 100)}.`)

  const level = page.getByLabel('Warn when the risk reaches')
  await level.fill(String(Math.floor(now * 100)))
  await expect(app.lead).toContainText('Warning as of')
  await level.fill(String(Math.floor(now * 100) + 1))
  await expect(app.lead).toContainText('No warning as of')
})

test('a risk just below the level never reads as if it had reached it', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  forecast.risk[forecast.risk.length - 1] = 0.2996
  await page.route('**/forecast', (route) => route.fulfill({ json: forecast }))
  await app.open()
  await expect(app.headline).toContainText('29.9% risk of a')
  await expect(app.lead).toContainText('after about 29 of 100 days')
  await expect(app.lead).toContainText('No warning as of')
  await expect(page.locator('.why h2')).toHaveText('Why 29.9%?')
})

test('a level only reached in the past month has not been judged yet', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  const answer = await app.backtest('^GSPC', '')
  const show = async (latest: number, rest: number, found: Partial<typeof answer.warnings>) => {
    const risk = forecast.risk.map((_, day) => (day === forecast.risk.length - 5 ? latest : rest))
    await page.route('**/forecast', (route) => route.fulfill({ json: { ...forecast, risk } }))
    await page.route('**/backtest?*', (route) =>
      route.fulfill({ json: { ...answer, warnings: { ...answer.warnings, caught: null, luck: null, ...found } } }),
    )
    await app.open()
  }
  await show(0.4, 0.1, { warned: 0, after: null })
  await expect(app.warnings).toContainText('At this level it has only just started warning.')
  await expect(app.warnings).toContainText('The risk was never 30% or more until the past month')
  await show(0.1, 0.1, { warned: 0, after: null })
  await expect(app.warnings).toContainText('At this level it has never warned.')
  await show(0.1, 0.4, { warned: 1, otherwise: null })
  await expect(app.warnings).toContainText('At this level it has only just stopped warning.')
  await expect(app.warnings).toContainText('The risk was never below 30% until the past month')
  await show(0.4, 0.4, { warned: 1, otherwise: null })
  await expect(app.warnings).toContainText('At this level it always warns.')
})

test('a new level says nothing about itself until its answer arrives', async ({ app, page }) => {
  await app.open()
  const level = page.getByLabel('Warn when the risk reaches')
  const highest = (await level.getAttribute('max'))!
  await level.fill(highest)
  await expect(app.warnings).toContainText(`The risk hasn’t reached ${highest}%`)
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/backtest?*', async (route) => {
    await held
    await route.continue()
  })
  await level.fill('30')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '30')
  await expect(app.warnings).toContainText(`The risk hasn’t reached ${highest}%`)
  answer()
  await expect(app.warnings).toContainText('it warned on')
})

test('the days that are counted end a month ago', async ({ app }) => {
  await app.open()
  const { dates, worst } = await app.forecast('^GSPC')
  const end = dates.length - 22
  expect([worst[end] === null, worst[end + 1] === null]).toEqual([false, true])
  await expect(app.warnings).toContainText(
    `From ${longDate(dates[0])} to ${longDate(dates[end])}, it warned on`,
  )
})

test('a first move in the past two days is neither never nor always', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  const answer = await app.backtest('^GSPC', '')
  const last = forecast.risk.length - 1
  const show = async (latest: number, rest: number, share: number) => {
    const risk = forecast.risk.map((_, day) => (day === last ? latest : rest))
    await page.route('**/forecast', (route) => route.fulfill({ json: { ...forecast, risk } }))
    await page.route('**/backtest?*', (route) => route.fulfill({ json: { ...answer, share } }))
    await app.open()
  }
  const verdict = page.locator('.money h2')
  await show(0.4, 0.1, 1)
  await expect(verdict).toHaveText('At this level its first move is too recent to judge.')
  await show(0.1, 0.4, 0)
  await expect(verdict).toHaveText('At this level its first move is too recent to judge.')
  await show(0.1, 0.1, 1)
  await expect(verdict).toHaveText('At this level it never moves to cash.')
})

test('a level above the next market’s range still fits its slider', async ({ app, page }) => {
  for (const [symbol, highest] of [['^GSPC', 0.79], ['^N225', 0.5]] as const) {
    const forecast = await app.forecast(symbol)
    forecast.risk = forecast.risk.map((risk) => Math.min(risk, highest))
    forecast.risk[9] = highest
    await page.route(`**/${encodeURIComponent(symbol)}/forecast`, (route) =>
      route.fulfill({ json: forecast }),
    )
  }
  await app.open()
  const level = page.getByLabel('Warn when the risk reaches')
  await level.fill('80')
  await app.look('Nikkei')
  await expect(app.headline).toContainText('Nikkei 225')
  await expect(level).toHaveValue('80')
  await expect(app.limit).toHaveAttribute('aria-valuemax', '80')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '80')
})

test('the money is judged against both the same share and just holding', async ({ app, page }) => {
  const answer = await app.backtest('^GSPC', '')
  const verdicts = [
    [3, 1, 2, 'would have paid off.'],
    [2, 1, 3, 'would have beaten the same share, but not just holding.'],
    [1, 2, 3, 'would have cost money.'],
    [2, 3, 1, 'would have beaten just holding, but not the same share.'],
    [2.02, 2, 3, 'would have matched always owning the same share.'],
  ] as const
  for (const [model, same_share, holding, verdict] of verdicts) {
    const { summary } = answer
    await page.route('**/backtest?*', (route) =>
      route.fulfill({
        json: {
          ...answer,
          share: 0.9985,
          summary: {
            model: { ...summary.model, final: model * 10_000 },
            same_share: { ...summary.same_share, final: same_share * 10_000 },
            holding: { ...summary.holding, final: holding * 10_000 },
          },
        },
      }),
    )
    await app.open()
    await expect(page.locator('.money h2')).toHaveText(`Acting on its warnings ${verdict}`)
  }
  // Almost always is not always.
  await expect(app.results).toContainText('Always keeping 99.9% of it')
})

test('a level that always or never warns has nothing to compare', async ({ app, page }) => {
  await app.open()
  const level = page.getByLabel('Warn when the risk reaches')
  await level.fill((await level.getAttribute('max'))!)
  await expect(app.warnings).toContainText('At this level it has never warned.')
  await expect(page.locator('.money h2')).toHaveText('At this level it never moves to cash.')
  await level.fill('5')
  await expect(app.warnings).toContainText('At this level it always warns.')
  await expect(page.locator('.money h2')).toHaveText('At this level it never leaves cash.')
  await expect(app.warnings).not.toContainText('Most days with a fall ahead')
})

test('the two rates are drawn as squares out of a hundred', async ({ app, page }) => {
  const answer = await app.backtest('^GSPC', '')
  const show = async (after: number | null, otherwise: number | null) => {
    await page.route('**/backtest?*', (route) =>
      route.fulfill({ json: { ...answer, warnings: { ...answer.warnings, after, otherwise } } }),
    )
    await app.open()
  }
  const pictures = app.warnings.locator('.hundred')
  await show(0.243, 0.151)
  await expect(pictures.nth(0).locator('.filled')).toHaveCount(24)
  await expect(pictures.nth(0)).toContainText('24% After a warning')
  await expect(pictures.nth(1).locator('.filled')).toHaveCount(15)
  await expect(pictures.nth(1).locator('.squares i')).toHaveCount(100)
  await show(null, 0.151)
  await expect(pictures).toHaveCount(1)
  await expect(pictures).toContainText('On other days')
})

test('a gap that could be luck is pointed out', async ({ app, page }) => {
  const answer = await app.backtest('^GSPC', '')
  const show = async (warnings: Partial<typeof answer.warnings>) => {
    await page.route('**/backtest?*', (route) =>
      route.fulfill({ json: { ...answer, warnings: { ...answer.warnings, ...warnings } } }),
    )
    await app.open()
  }
  const luck = app.warnings.getByText('That could still be luck')
  await show({ after: 0.3, otherwise: 0.1, luck: true, stretches: 37 })
  await expect(app.warnings).toContainText('falls were more common after a warning.')
  await expect(luck).toContainText('there were 37.')
  await show({ after: 0.3, otherwise: 0.1, luck: false })
  await expect(luck).toBeHidden()
  await show({ after: 0.1, otherwise: 0.3, luck: false })
  await expect(app.warnings).toContainText('falls were less common after a warning.')
  await show({ after: 0.21, otherwise: 0.2, luck: true })
  await expect(app.warnings).toContainText('falls were about as common without a warning.')
  await expect(luck).toBeHidden()

  await show({ caught: 0.004 })
  await expect(app.warnings).toContainText(
    'Most days with a fall ahead had no warning. Only 0.4% did.',
  )
  await show({ caught: 0 })
  await expect(app.warnings).toContainText('No day with a fall ahead had a warning.')
  await show({ caught: 0.6 })
  await expect(app.warnings).not.toContainText('Most days with a fall ahead')
})

test('only dollars earn interest', async ({ app, page }) => {
  await app.open()
  await expect(page.locator('.money')).toContainText('earns the three-month US Treasury bill rate')
  await app.open('^N225')
  await expect(page.locator('.money')).toContainText('Money in cash earns nothing here')
})

test('the results can be read by day, by year and by trade', async ({ app, page }) => {
  const { trades, years } = await app.backtest('^GSPC', '')
  await app.open()
  await page.locator('.money .growth-plot svg').hover()
  await expect(page.locator('.tip')).toContainText('The model')
  await expect(page.locator('.tip')).toContainText(/Always \d+%/)
  await expect(page.locator('.tip')).toContainText('Just holding')

  for (const [name, rows] of [['Year by year', years.length], ['Every trade', trades.length]] as const) {
    await page.locator('summary', { hasText: name }).click()
    await expect(page.getByRole('region', { name }).locator('tbody tr')).toHaveCount(rows)
  }
})
