import { money } from '../src/format'
import { expect, test } from './app'

test('a paper account shows its saved calls and what they made', async ({ app, page }) => {
  const paper = await app.paper('^GSPC')
  await app.open()
  const section = page.locator('.paper')
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(
    `On paper, $10,000 is now ${money(paper.model.at(-1)!)}.`,
  )
  await expect(section).toContainText(`Just holding would have left ${money(paper.holding.at(-1)!)}`)
  await expect(section).toContainText('60 trading days are far too few')
  await expect(section).toContainText('It missed 2 days')

  const rows = section.locator('tbody tr')
  await expect(rows).toHaveCount(59)
  await expect(rows.first()).toContainText('Dec 31, 2026')
  await expect(rows.first()).toContainText('Not over yet')
  await expect(rows.last()).toContainText(/Fell|Dipped|Never lower/)

  await section.locator('.growth-plot svg').hover()
  await expect(section.locator('.tip')).toContainText('Just holding')
})

test('moving the limit leaves the paper account alone', async ({ app, page }) => {
  await app.open()
  const section = page.locator('.paper')
  await expect(section).toContainText('On paper, $10,000')
  const before = await section.innerText()
  await app.limit.press('PageDown')
  await app.limit.press('PageDown')
  await expect(app.results).not.toContainText('Working out')
  expect(await section.innerText()).toBe(before)
})

test('the first day of paper trading says what it will do', async ({ app, page }) => {
  await app.open('BTC-USD')
  const section = page.locator('.paper')
  const own = (await app.paper('BTC-USD')).calls[0].own
  await expect(section).toContainText('Paper trading has started')
  await expect(section).toContainText(own ? 'own Bitcoin' : 'stay out of Bitcoin')
  await expect(section.locator('tbody tr')).toHaveCount(1)
})

test('a market without calls says how to start', async ({ app, page }) => {
  await app.open('LONG')
  await expect(page.locator('.paper')).toContainText('python scripts/paper_trade.py LONG')
})

test('the first call appears without reloading the page', async ({ app, page }) => {
  const paper = await app.paper('BTC-USD')
  await app.open('GC=F')
  const section = page.locator('.paper')
  await expect(section).toContainText('It isn’t trading Gold on paper yet')
  await page.route('**/paper?*', (route) => route.fulfill({ json: paper }))
  await expect(section).toContainText('Paper trading has started', { timeout: 10_000 })
})
