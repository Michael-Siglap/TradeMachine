import { expect, test } from './app'

test('pointing at the chart shows that day, and leaving returns to the latest', async ({ app }) => {
  const forecast = await app.forecast('^GSPC')
  await app.open()
  await app.expectLatest(forecast)

  await app.pointAt(0.5)
  await expect(app.lead).toContainText('That was for')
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
  await expect(app.lead).toContainText('That was for')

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

test('nothing runs off the side at any width', async ({ app, page }) => {
  await app.open()
  for (const width of [360, 600, 780, 900, 1100, 1281, 1600]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => app.overflow(), { message: `${width} wide` }).toBeLessThanOrEqual(0)
  }
})
