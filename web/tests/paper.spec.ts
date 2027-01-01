import { money } from '../src/format'
import { expect, test } from './app'

test('a paper account shows its saved calls and what they made', async ({ app, page }) => {
  const paper = await app.paper('^GSPC')
  await app.open()
  const section = page.locator('.paper')
  await expect(section.getByRole('heading', { level: 2 })).toHaveText(
    `In a live test, a pretend $10,000 is now ${money(paper.model.at(-1)!)}.`,
  )
  await expect(section).toContainText(`Just holding would have left ${money(paper.holding.at(-1)!)}`)
  await expect(section).toContainText('eight built-in markets together would need about ten years of calls')
  await expect(section).toContainText('It missed 2 days')

  const rows = section.locator('tbody tr')
  await expect(rows).toHaveCount(59)
  await expect(rows.first()).toContainText('Dec 31, 2026')
  await expect(rows.first()).toContainText('Not over yet')
  await expect(rows.last()).toContainText(/Fell|Dipped|Never lower/)

  await section.locator('.growth-plot svg').hover()
  await expect(section.locator('.tip')).toContainText('Just holding')
})

test('falls are counted after warnings and other days, without a verdict', async ({
  app,
  page,
}) => {
  const paper = await app.paper('^GSPC')
  const over = paper.calls.filter((call) => call.worst !== null)
  const falls = (own: boolean) => over.filter((call) => call.own === own && call.fell).length
  const others = over.filter((call) => call.own).length
  expect(paper.falls).toEqual({
    late: 0,
    warnings: over.length - others,
    falls_after: falls(false),
    others,
    falls_otherwise: falls(true),
  })

  const section = page.locator('.paper')
  const show = async (falls: Partial<typeof paper.falls>, late = false) => {
    const calls = paper.calls.map((call, i) => (i === 0 ? { ...call, late } : call))
    await page.route('**/paper?*', (route) =>
      route.fulfill({ json: { ...paper, calls, falls: { ...paper.falls, ...falls } } }),
    )
    await app.open()
  }
  await show({ warnings: 12, falls_after: 3, others: 51, falls_otherwise: 4 })
  await expect(section).toContainText(
    'Of the 63 calls whose month is over, a 5% fall followed 3 of the 12 with a warning and 4 of the 51 without.',
  )
  await expect(section).toContainText('that is worth about 3 separate results.')
  await show({ warnings: 0, falls_after: 0, others: 20, falls_otherwise: 2 })
  await expect(section).toContainText('a 5% fall followed 2 of them. None was a warning.')
  await expect(section).toContainText('that is worth about one separate result.')
  await show({ warnings: 1, falls_after: 1, others: 0, falls_otherwise: 0 })
  await expect(section).toContainText(
    'One call’s month is over. It was a warning, and a 5% fall followed.',
  )
  await show({ warnings: 0, falls_after: 0, others: 1, falls_otherwise: 0 })
  await expect(section).toContainText('It was not a warning, and no 5% fall followed.')
  await show({ warnings: 2, falls_after: 1, others: 0, falls_otherwise: 0 })
  await expect(section).toContainText('a 5% fall followed 1 of them. All were warnings.')
  await show({ late: 2, warnings: 0, falls_after: 0, others: 0, falls_otherwise: 0 }, true)
  await expect(section).toContainText('No call can be counted yet.')
  await expect(section).toContainText('2 calls were saved after part of the month had passed')
  await expect(section.locator('tbody tr').last()).toContainText('saved late')
})

test('the punch card has a square for every day', async ({ app, page }) => {
  const paper = await app.paper('^GSPC')
  const own = paper.calls.filter((call) => call.own).length
  const fell = paper.calls.filter((call) => call.fell).length
  await app.open()
  const card = page.locator('.punch-card li')
  await expect(card).toHaveCount(63) // Three months of 21 days.
  const count = (look: string) => page.locator(`.punch-card li.${look}`)
  await expect(count('punched')).toHaveCount(own)
  await expect(count('open')).toHaveCount(paper.calls.length - own)
  await expect(count('missed')).toHaveCount(2)
  await expect(count('fell')).toHaveCount(fell)
  await expect(count('ahead')).toHaveCount(63 - 61)

  // Bitcoin has one call so far.
  await app.open('BTC-USD')
  await expect(card).toHaveCount(42)
  await expect(count('ahead')).toHaveCount(41)
  await expect(page.locator('.paper')).toContainText('The first answer is 21 trading days away.')
})

test('a day is only missed once its call can no longer be saved', async ({ app, page }) => {
  const paper = await app.paper('BTC-USD')
  const calls = [{ ...paper.calls[0], late: true }, { ...paper.calls[0], day: '2027-01-04' }]
  const dates = [calls[0].day, '2027-01-01', '2027-01-04', '2027-01-05']
  const flat = dates.map(() => 1e4)
  const falls = { ...paper.falls, late: 1 }
  await page.route('**/paper?*', (route) =>
    route.fulfill({ json: { ...paper, calls, dates, falls, missed: 1, model: flat, holding: flat } }),
  )
  await app.open('BTC-USD')
  await expect(page.locator('.punch-card li.missed')).toHaveCount(1)
  // The late call doesn't count, so the wait starts at the second one.
  await expect(page.locator('.paper')).toContainText('The first answer is 20 trading days away.')
})

test('a long record shows its latest year on the punch card', async ({ app, page }) => {
  const paper = await app.paper('^GSPC')
  const { dates } = await app.forecast('^GSPC')
  const days = dates.slice(-400)
  const calls = days.map((day) => ({ ...paper.calls[0], day }))
  await page.route('**/paper?*', (route) =>
    route.fulfill({ json: { ...paper, calls, dates: days, model: days.map(() => 1e4), holding: days.map(() => 1e4) } }),
  )
  await app.open()
  await expect(page.locator('.punch-card li')).toHaveCount(252)
  await expect(page.locator('.punch-card')).toContainText('Older days are in the list of calls.')
})

test('moving the limit leaves the paper account alone', async ({ app, page }) => {
  await app.open()
  const section = page.locator('.paper')
  await expect(section).toContainText('In a live test, a pretend $10,000')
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
  await expect(section).toContainText('A live test with pretend money has started')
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
  await expect(section).toContainText('It has no live test for Gold yet')
  await page.route('**/paper?*', (route) => route.fulfill({ json: paper }))
  await expect(section).toContainText('A live test with pretend money has started', { timeout: 10_000 })
})
