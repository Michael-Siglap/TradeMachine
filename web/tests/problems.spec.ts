import { expect, test } from './app'

const badSymbols = [
  ['NOPE', 'There are no prices for NOPE'],
  ['DOWN', 'Yahoo Finance is down'],
  ['NEW', 'days of prices'],
  ['A/B', 'a valid Yahoo Finance symbol'],
]
for (const [symbol, message] of badSymbols) {
  test(`looking up ${symbol} explains what went wrong`, async ({ app, page }) => {
    await app.open()
    await app.look(symbol)
    await expect(page.getByRole('alert')).toContainText(message)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alert')).toBeHidden()
    await expect(app.picker).toHaveText('the S&P 500')
  })
}

test('an address with an unknown market offers a way back', async ({ app, page }) => {
  await page.goto('/?market=NOPE')
  await expect(page.getByRole('alert')).toContainText('There are no prices for NOPE')
  await page.getByRole('link', { name: 'Open the S&P 500' }).click()
  await app.expectLatest(await app.forecast('^GSPC'))
})

test('saved prices are pointed out', async ({ app, page }) => {
  await app.open('SAVED')
  await expect(page.getByText('these are saved prices')).toBeVisible()
  await app.open()
  await expect(page.getByText('these are saved prices')).toBeHidden()
})

test('a stopped server is explained, and trying again recovers', async ({ app, page }) => {
  await page.route('**/api/**', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.unrouteAll()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(app.day).toBeVisible()
  await expect(page.locator('.board button')).toHaveCount(8)
})

test('the page works when the browser keeps nothing', async ({ app, page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('Not allowed', 'SecurityError')
      },
    }),
  )
  await app.open()
  await page.getByRole('button', { name: 'Use dark colours' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('a slow first load says what is happening', async ({ app, page }) => {
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/forecast', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/')
  await expect(page.getByRole('status').filter({ hasText: 'Reading years of prices' })).toBeVisible()
  await expect(page.locator('.intro')).toContainText('TradeMachine uses past prices')
  answer()
  await expect(app.day).toBeVisible()
  await expect(page.locator('.intro')).toContainText('TradeMachine uses past prices')
})
