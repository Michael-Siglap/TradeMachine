import { expect, test, type App } from './app'

// Bitcoin has fewer days than the S&P 500, so a recent S&P 500 day has no
// counterpart there. Keeping hold of it used to leave the page blank.
const waysToLookBack: [string, (app: App) => Promise<void>][] = [
  [
    'clicking a day',
    async (app) => {
      await app.pointAt(0.9)
      await app.page.mouse.down()
      await app.page.mouse.up()
      await app.pointAway()
    },
  ],
  ['pointing at a day', (app) => app.pointAt(0.9)],
  ['stepping back a day', (app) => app.day.press('ArrowLeft')],
]
for (const [how, lookBack] of waysToLookBack) {
  test(`a market with a shorter history opens after ${how}`, async ({ app }) => {
    const bitcoin = await app.forecast('BTC-USD')
    await app.open()
    await lookBack(app)
    await expect(app.lead).toContainText('That was for')
    expect(await app.dayShown()).toBeGreaterThan(bitcoin.dates.length)

    await app.look('bitcoin')
    await expect(app.picker).toHaveText('Bitcoin')
    await app.expectLatest(bitcoin)
  })
}

test('a market with a longer history opens on its latest day', async ({ app }) => {
  await app.open('BTC-USD')
  await app.day.press('ArrowLeft')
  await app.look('s&p')
  await expect(app.picker).toHaveText('the S&P 500')
  await app.expectLatest(await app.forecast('^GSPC'))
})

test('switching keeps the limit, and the Back button returns', async ({ app, page }) => {
  await app.open()
  await app.limit.press('PageUp')
  await app.look('nvid')
  await expect(app.picker).toHaveText('Nvidia')
  await expect(page).toHaveURL(/\?market=NVDA$/)
  await expect(app.limit).toHaveAttribute('aria-valuenow', '35')

  await page.goBack()
  await expect(app.picker).toHaveText('the S&P 500')
})

test('going back while pointing at the growth chart works', async ({ app, page }) => {
  await app.open('BTC-USD')
  await app.look('s&p')
  await expect(app.picker).toHaveText('the S&P 500')
  await page.locator('.money .growth-plot svg').hover()
  await expect(page.locator('.tip')).toBeVisible()
  await page.goBack()
  await app.expectLatest(await app.forecast('BTC-USD'))
})

test('the list at the bottom opens a market at the top of the page', async ({ app, page }) => {
  await app.open()
  const list = page.locator('.others')
  await expect(list.getByText(/^(No warning|Warning): \d+% risk of a \d+% fall$/)).toHaveCount(8)
  await list.getByRole('button', { name: /Gold/ }).click()
  await expect(app.picker).toHaveText('Gold')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
})
