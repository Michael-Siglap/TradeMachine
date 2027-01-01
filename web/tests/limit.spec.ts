import { money } from '../src/format'
import { expect, test, type App } from './app'

/** The results on the page should be what the server works out. */
async function expectResults(app: App, limit: number, cost = 0.0005) {
  const { summary } = await app.backtest('^GSPC', `limit=${limit / 100}&cost=${cost}`)
  await expect(app.results).toContainText(`would have become ${money(summary.model.final)}.`)
  await expect(app.results).toContainText(`would have become ${money(summary.holding.final)}.`)
}

test('dragging the limit changes the chart and the results', async ({ app, page }) => {
  await app.open()
  await expectResults(app, 30)
  await app.settle()
  const results = await app.results.innerText()
  const owned = await app.shareOwned()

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
  await expect.poll(() => app.shareOwned()).toBeLessThan(owned)
  await expect(app.headline).toContainText('The model is') // Dragging didn't pick a day.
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

test('the trade cost changes the results, and Reset undoes both settings', async ({ app, page }) => {
  await app.open()
  await page.getByLabel('Cost of each trade').fill('50')
  await page.getByLabel('Move to cash when the risk reaches').fill('25')
  await expect(app.limit).toHaveAttribute('aria-valuenow', '25')
  await expectResults(app, 25, 0.005)

  await page.getByRole('button', { name: 'Reset' }).click()
  await expectResults(app, 30)
})

test('the results can be read by day, by year and by trade', async ({ app, page }) => {
  const { trades, years } = await app.backtest('^GSPC', '')
  await app.open()
  await page.locator('.record .growth-plot svg').hover()
  await expect(page.locator('.tip')).toContainText('The model')
  await expect(page.locator('.tip')).toContainText('Just holding')

  for (const [name, rows] of [['Year by year', years.length], ['Every trade', trades.length]] as const) {
    await page.locator('summary', { hasText: name }).click()
    await expect(page.getByRole('region', { name }).locator('tbody tr')).toHaveCount(rows)
  }
})
