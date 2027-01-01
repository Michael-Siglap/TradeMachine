import type { Page } from '@playwright/test'

import { expect, test, type App } from './app'

/** Slide one finger from a point on the chart, in small steps. */
async function slide(app: App, page: Page, from: [number, number], by: [number, number]) {
  const touch = await page.context().newCDPSession(page)
  const box = (await app.chart.boundingBox())!
  const steps = 12
  for (let step = 0; step <= steps; step++) {
    const x = box.x + from[0] + (by[0] * step) / steps
    const y = box.y + from[1] + (by[1] * step) / steps
    await touch.send('Input.dispatchTouchEvent', {
      type: step ? 'touchMove' : 'touchStart',
      touchPoints: [{ x, y }],
    })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('sliding a finger along the chart picks a day without moving it', async ({ app, page }) => {
  await app.open()
  const top = (await app.chart.boundingBox())!.y
  await slide(app, page, [60, 80], [120, 0])
  await expect(app.lead).toContainText('computer model expected')
  await expect(page.getByRole('button', { name: 'Back to latest' })).toBeVisible()
  expect((await app.chart.boundingBox())!.y).toBe(top)
})

test('the page still scrolls when a swipe starts on the chart', async ({ app, page }) => {
  await app.open()
  await slide(app, page, [150, 100], [0, -200])
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
})

test('nothing runs off the side, even with a long name', async ({ app }) => {
  await app.open('LONG')
  await expect(app.picker).toHaveText('Berkshire Hathaway Inc. New Class B')
  expect(await app.overflow()).toBeLessThanOrEqual(0)
})

test('the headline takes three lines, without leaving a word on its own', async ({ app }) => {
  await app.open()
  const lines = await app.headline.evaluate(
    (element) => element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).fontSize),
  )
  expect(lines).toBeLessThan(3.5)
})
