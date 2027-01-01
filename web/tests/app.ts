import { test as base, expect, type Locator, type Page } from '@playwright/test'

import type { Backtest, Forecast, PaperRecord } from '../src/api'
import { longDate } from '../src/format'

export { expect }

/** Something that waits until it is let go. */
export function hold() {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  return { held, release }
}

/** The page, and the things people do on it. */
export class App {
  readonly headline: Locator
  readonly lead: Locator
  readonly day: Locator
  readonly limit: Locator
  readonly picker: Locator
  readonly chart: Locator
  readonly warnings: Locator
  readonly results: Locator
  readonly board: Locator
  readonly tabs: Locator

  constructor(readonly page: Page) {
    this.headline = page.locator('.headline')
    this.lead = page.locator('.call .lead')
    this.day = page.getByRole('slider', { name: 'Day' })
    this.limit = page.getByRole('slider', { name: 'Warning level' })
    this.picker = this.headline.getByRole('button')
    this.chart = page.locator('.mountain')
    this.warnings = page.locator('.warnings')
    this.results = page.locator('.money .lead')
    this.board = page.getByRole('navigation', { name: 'Markets' })
    this.tabs = page.getByRole('navigation', { name: 'On this page' })
  }

  async open(symbol = '^GSPC') {
    await this.page.goto(`/?market=${encodeURIComponent(symbol)}`)
    // The first visit trains the models, which is slow while other tests run.
    await expect(this.day).toBeVisible({ timeout: 15_000 })
    await expect(this.results).toBeVisible({ timeout: 15_000 })
  }

  async forecast(symbol: string): Promise<Forecast> {
    return this.get(`/api/markets/${encodeURIComponent(symbol)}/forecast`)
  }

  async backtest(symbol: string, query: string): Promise<Backtest> {
    return this.get(`/api/markets/${encodeURIComponent(symbol)}/backtest?${query}`)
  }

  async paper(symbol: string): Promise<PaperRecord> {
    return this.get(`/api/markets/${encodeURIComponent(symbol)}/paper`)
  }

  private async get(path: string) {
    const response = await this.page.request.get(path)
    expect(response.ok()).toBe(true)
    return response.json()
  }

  async dayShown() {
    return Number(await this.day.getAttribute('aria-valuenow'))
  }

  async limitShown() {
    return Number(await this.limit.getAttribute('aria-valuenow'))
  }

  /** Move the mouse part of the way along the chart, from 0 to 1. */
  async pointAt(along: number) {
    const box = (await this.chart.boundingBox())!
    await this.page.mouse.move(box.x + box.width * along, box.y + box.height / 2)
  }

  async pointAway() {
    await this.page.mouse.move(5, 5)
  }

  /** Find a market in the headline's list, using only the keyboard. */
  async look(text: string) {
    await this.picker.press('Enter')
    await this.page.getByRole('combobox', { name: 'Find a market' }).fill(text)
    await this.page.keyboard.press('Enter')
  }

  async expectDay(forecast: Forecast, day: number) {
    await expect(this.day).toHaveAttribute('aria-valuenow', String(day))
    await expect(this.lead).toContainText(longDate(forecast.dates[day]))
  }

  async expectLatest(forecast: Forecast) {
    await expect(this.lead).toContainText('arning as of')
    await this.expectDay(forecast, forecast.dates.length - 1)
  }

  /** A tab has done its work once its sheet is at the top and stays there. */
  async expectSheet(id: string, tab: string) {
    const top = () =>
      this.page.locator(`#${id}`).evaluate((sheet) => Math.round(sheet.getBoundingClientRect().top))
    let before = NaN
    const still = async () => before === (before = await top())
    await expect.poll(still, { intervals: [300] }).toBe(true)
    await expect.poll(top).toBeLessThan(100)
    expect(await top()).toBeGreaterThanOrEqual(0)
    await expect(this.tabs.locator('[aria-current]')).toHaveText(tab)
  }

  /** How far the page runs off the side of the screen. */
  async overflow() {
    const { width } = this.page.viewportSize()! // Phones widen the window to fit.
    return this.page.evaluate((w) => document.documentElement.scrollWidth - w, width)
  }

  /** Wait until the chart has finished drawing itself. */
  async settle() {
    const canvas = this.page.locator('.mountain canvas')
    let before = ''
    const still = async () => {
      const now = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())
      const same = now === before
      before = now
      return same
    }
    await expect.poll(still, { intervals: [200] }).toBe(true)
  }

  /** How much of the chart is solid, meaning there was no warning. */
  async shareCalm() {
    return this.page.locator('.mountain canvas').evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas
      const row = canvas.getContext('2d')!.getImageData(0, Math.round(height * 0.95), width, 1).data
      let solid = 0
      for (let i = 3; i < row.length; i += 4) solid += row[i] > 250 ? 1 : 0
      return solid / width
    })
  }
}

/** Opens nothing by itself. Fails any test in which the page hits an error. */
export const test = base.extend<{ app: App }>({
  app: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      // The browser logs every failed request. Some tests cause those on purpose.
      const expected = message.text().startsWith('Failed to load resource')
      if (message.type() === 'error' && !expected) errors.push(message.text())
    })
    await use(new App(page))
    expect(errors, 'errors on the page').toEqual([])
  },
})
