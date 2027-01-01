import { longDate, riskNear } from '../src/format'
import { expect, test } from './app'

test('pointing at the chart shows that day, and leaving returns to the latest', async ({ app }) => {
  const forecast = await app.forecast('^GSPC')
  await app.open()
  await app.expectLatest(forecast)

  await app.pointAt(0.5)
  await expect(app.lead).toContainText('computer model expected')
  const day = await app.dayShown()
  expect(Math.abs(day - forecast.dates.length / 2)).toBeLessThan(3)
  await app.expectDay(forecast, day)

  await app.pointAway()
  await app.expectLatest(forecast)
})

test('clicking keeps a day until you go back to the latest', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  await app.open()
  await app.pointAt(0.4)
  await page.mouse.down()
  await page.mouse.up()
  const day = await app.dayShown()
  expect(day).toBeLessThan(forecast.dates.length - 1)

  await app.pointAway()
  await app.expectDay(forecast, day)
  await page.getByRole('button', { name: 'Back to latest' }).click()
  await app.expectLatest(forecast)
})

test('zooming in lets go of a day that is no longer on the chart', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  await app.open()
  await app.pointAt(0.2)
  await page.mouse.down()
  await page.mouse.up()
  await app.pointAway()
  await expect(app.lead).toContainText('computer model expected')

  await page.getByText('1 year', { exact: true }).click()
  await app.expectLatest(forecast)
  await expect(app.day).toHaveAttribute('aria-valuemin', String(forecast.dates.length - 252))
})

test('the arrow, Home and End keys move through the days', async ({ app }) => {
  const forecast = await app.forecast('^GSPC')
  const last = forecast.dates.length - 1
  await app.open()
  await app.day.press('ArrowLeft')
  await app.expectDay(forecast, last - 1)
  await app.day.press('Home')
  await app.expectDay(forecast, 0)
  await app.day.press('End')
  await app.expectLatest(forecast)
})

test('the reasons can move through the days too', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  const last = forecast.dates.length - 1
  const highest = forecast.risk.indexOf(Math.max(...forecast.risk))
  await app.open()
  const why = page.locator('.why')
  await expect(why.getByRole('button', { name: 'The day after' })).toBeDisabled()
  await why.getByRole('button', { name: 'The day before' }).click()
  await app.expectDay(forecast, last - 1)
  await why.getByRole('button', { name: 'The day after' }).click()
  await app.expectLatest(forecast)

  await why.getByRole('button', { name: 'Show that day' }).click()
  await app.expectDay(forecast, highest)
  await expect(why).toContainText('That is the highest its risk has been.')
  await why.getByRole('button', { name: 'Show the latest day' }).click()
  await app.expectLatest(forecast)
})

test('the button for the day before stays under the pointer', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await app.open()
    const button = page.getByRole('button', { name: 'The day before' })
    await button.scrollIntoViewIfNeeded()
    const { x, y } = (await button.boundingBox())!
    for (let clicks = 1; clicks <= 6; clicks++) {
      await page.mouse.click(x + 20, y + 20)
      await app.expectDay(forecast, forecast.dates.length - 1 - clicks)
    }
    expect(Math.abs((await button.boundingBox())!.y - y)).toBeLessThan(2)
  }
})

test('moving through the days is announced and keeps the focus', async ({ app, page }) => {
  const { dates, risk } = await app.forecast('^GSPC')
  const last = dates.length - 1
  await app.open()
  const why = page.locator('.why')
  const said = why.getByRole('status')
  await app.day.press('ArrowLeft') // The chart says it itself.
  await expect(app.lead).toContainText(longDate(dates[last - 1]))
  await expect(said).toBeEmpty()
  await why.getByRole('button', { name: 'The day before' }).press('Enter')
  await expect(said).toHaveText(`${longDate(dates[last - 2])}: ${riskNear(risk[last - 2], 0.3)} risk`)
  const after = why.getByRole('button', { name: 'The day after' })
  for (const day of [last - 1, last, last]) {
    await after.press('Enter')
    await expect(said).toContainText(longDate(dates[day]))
  }
  await expect(after).toBeDisabled()
  await expect(after).toBeFocused()
})

test('the price beside a day stays on a small screen', async ({ app, page }) => {
  await page.setViewportSize({ width: 320, height: 1000 })
  await app.open()
  for (let along = 0.3; along < 1; along += 0.06) {
    await app.pointAt(along)
    expect((await page.locator('.flag').boundingBox())!.x).toBeGreaterThanOrEqual(-0.5)
  }
})

test('a day outside the chosen range brings the whole chart back', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  const highest = forecast.risk.indexOf(Math.max(...forecast.risk))
  expect(highest).toBeLessThan(forecast.dates.length - 252)
  await app.open()
  await page.getByText('1 year', { exact: true }).click()
  await page.locator('.why').getByRole('button', { name: 'Show that day' }).click()
  await app.expectDay(forecast, highest)
  await expect(page.getByRole('radio', { name: 'All' })).toBeChecked()
})

test('the chart stays put while the text above it changes', async ({ app }) => {
  await app.open()
  const top = (await app.chart.boundingBox())!.y
  for (let along = 0.02; along < 1; along += 0.06) {
    await app.pointAt(along)
    expect((await app.chart.boundingBox())!.y).toBe(top)
  }
})

test('the theme button repaints the chart and is remembered', async ({ app, page }) => {
  // Brightness of the ink, from 0 to 255, at the foot of the chart.
  const ink = () =>
    page.locator('.mountain canvas').evaluate((canvas: HTMLCanvasElement) => {
      const y = Math.round(canvas.height * 0.95)
      const row = canvas.getContext('2d')!.getImageData(0, y, canvas.width, 1).data
      for (let i = 0; i < row.length; i += 4) if (row[i + 3] === 255) return row[i]
      return null
    })
  await page.emulateMedia({ colorScheme: 'light' })
  await app.open()
  await app.settle() // While it is still drawing, it would repaint anyway.
  expect(await ink()).toBeLessThan(80)

  await page.getByRole('button', { name: 'Use dark colours' }).click()
  await expect.poll(ink).toBeGreaterThan(180)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Use light colours' })).toBeVisible()
})

const WIDTHS = [320, 360, 600, 780, 900, 1100, 1281, 1600]

test('nothing runs off the side at any width', async ({ app, page }) => {
  await app.open()
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => app.overflow(), { message: `${width} wide` }).toBeLessThanOrEqual(0)
  }
})

test('the longest figures fit at any width', async ({ app, page }) => {
  const forecast = await app.forecast('^GSPC')
  const answer = await app.backtest('^GSPC', '')
  const last = forecast.risk.length - 1
  await page.route('**/backtest?*', (route) =>
    route.fulfill({ json: { ...answer, share: 0.9995 } }),
  )
  // Just under a level of 36%, a bar that fills the scale, and a high start.
  for (const [risk, starting] of [[0.3587, 0.17], [0.9987, 0.17], [0.05, 0.98]]) {
    forecast.risk[last] = risk
    forecast.starting[last] = starting
    forecast.signals.forEach((signal, i) => (signal.pushes[last] = i ? 0 : risk - starting))
    await page.route('**/forecast', (route) => route.fulfill({ json: forecast }))
    await app.open()
    await page.getByLabel('Warn when the risk reaches').fill('36')
    await expect(app.results).toContainText('Always keeping 99.95% of it')
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await expect
        .poll(() => app.overflow(), { message: `${risk} at ${width} wide` })
        .toBeLessThanOrEqual(0)
    }
  }
})

test('a long name stays beside the word before it', async ({ app, page }) => {
  await app.open('LONG')
  for (const width of [800, 1100, 1440, 1900]) {
    await page.setViewportSize({ width, height: 900 })
    const [before, name] = await Promise.all([
      app.headline.locator('h1 span').last().evaluate((span) => {
        const { top, bottom } = [...span.getClientRects()].at(-1)!
        return (top + bottom) / 2
      }),
      app.picker.evaluate((button) => button.getBoundingClientRect().top),
    ])
    expect(before, `${width} wide`).toBeGreaterThan(name)
  }
})
