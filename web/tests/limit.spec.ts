import { money, percent } from '../src/format'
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
  await expect(app.results).toContainText(`Always keeping ${percent(share)} of it`)
  await expect(app.results).toContainText(
    `would have made it ${money(summary.same_share.final)}, with a worst drop of ${percent(-summary.same_share.worst_drop)}.`,
  )
  await expect(app.warnings).toContainText(`It has warned on ${percent(warnings.warned)} of days`)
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
  await expect(app.lead).toContainText('That’s for') // Dragging didn't pick a day.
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
  await expect(app.lead).toContainText(`Usually it’s ${percent(usual.at(-1)!)}`)

  const level = page.getByLabel('Warn when the risk reaches')
  await level.fill(String(Math.floor(now * 100)))
  await expect(app.lead).toContainText(/^Warning\./)
  await level.fill(String(Math.floor(now * 100) + 1))
  await expect(app.lead).toContainText(/^No warning\./)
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
  await expect(app.warnings).not.toContainText('Most falls came without a warning')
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
  await expect(luck).toContainText('there have been 37.')
  await show({ after: 0.3, otherwise: 0.1, luck: false })
  await expect(luck).toBeHidden()
  await show({ after: 0.1, otherwise: 0.3, luck: false })
  await expect(app.warnings).toContainText('falls were less common after a warning.')
  await show({ after: 0.21, otherwise: 0.2, luck: true })
  await expect(app.warnings).toContainText('falls were about as common without a warning.')
  await expect(luck).toBeHidden()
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
