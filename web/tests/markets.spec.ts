import { riskNear, share } from '../src/format'
import { expect, hold, test, type App } from './app'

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
    await expect(app.lead).toContainText('computer model expected')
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

test('the board shows every market and which have a warning', async ({ app, page }) => {
  await app.open()
  const { board } = app
  const buttons = board.getByRole('button')
  await expect(buttons).toHaveCount(8)
  // The first visit trains every model, which is slow while other tests run.
  await expect(board.getByText('…')).toHaveCount(0, { timeout: 15_000 })
  for (const limit of [30, 12]) {
    await page.getByLabel('Warn when the risk reaches').fill(String(limit))
    for (const symbol of ['^GSPC', 'GC=F', 'BTC-USD']) {
      const { name, risk } = await app.forecast(symbol)
      const button = buttons.filter({ hasText: name })
      const now = risk.at(-1)!
      await expect(button).toContainText(riskNear(now, limit / 100))
      await expect(button.getByText(', warning')).toHaveCount(now >= limit / 100 ? 1 : 0)
    }
  }
  await expect(board.locator('[aria-current]')).toContainText('S&P 500')
})

test('switching on the board keeps the sheet being read in place', async ({ app, page }) => {
  await app.open()
  await page.getByRole('button', { name: 'Profit', exact: true }).click()
  const top = () => page.locator('#money').evaluate((sheet) => sheet.getBoundingClientRect().top)
  // Smooth scrolling takes a moment to arrive.
  await expect.poll(top).toBeLessThan(100)
  let before = NaN
  await expect.poll(async () => before === (before = await top()), { intervals: [200] }).toBe(true)

  await app.board.getByRole('button', { name: /Nvidia/ }).click()
  await expect(app.picker).toHaveText('Nvidia')
  await expect(app.results).toContainText('of it in Nvidia')
  expect(Math.abs((await top()) - before)).toBeLessThan(2)
})

test('a button in the bar at the top does not move the page', async ({ app, page }) => {
  await app.open()
  await page.evaluate(() => scrollTo({ top: 1500, behavior: 'instant' }))
  const buttons = page.locator('.board button, .theme, .tab')
  for (let i = 0; i < (await buttons.count()); i++) {
    await buttons.nth(i).focus()
    expect(await page.evaluate(() => scrollY)).toBe(1500)
  }
})

test('the tabs go to a sheet and show which one is open', async ({ app, page }) => {
  await app.open()
  const { tabs } = app
  const open = tabs.locator('[aria-current]')
  await expect(open).toHaveText('Today')
  for (const [name, id] of [['Compare', 'others'], ['Why', 'why'], ['Live test', 'paper']]) {
    await tabs.getByRole('button', { name, exact: true }).click()
    await expect(open).toHaveText(name)
    await expect(page.locator(`#${id}`)).toBeFocused()
    await expect(page.locator(`#${id} h2`)).toBeInViewport()
  }
  await tabs.getByRole('button', { name: 'Today' }).click()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
})

test('a short sheet keeps its own tab', async ({ app, page }) => {
  await app.open('LONG') // It has no paper account yet, only a few words.
  const { tabs } = app
  await tabs.getByRole('button', { name: 'Live test' }).click()
  await expect(page.locator('#paper')).toBeFocused()
  await expect.poll(() => page.locator('#paper').evaluate((s) => s.getBoundingClientRect().top)).toBeLessThan(100)
  await expect(tabs.getByRole('button', { name: 'Live test' })).toHaveAttribute('aria-current', 'true')
})

test('a tab works before the track record is there', async ({ app, page }) => {
  const { held, release } = hold()
  await page.route('**/backtest?*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/')
  await expect(app.day).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.every tbody')).toContainText('points', { timeout: 15_000 })
  const warnings = page.locator('#warnings')
  const top = () => warnings.evaluate((sheet) => sheet.getBoundingClientRect().top)
  await app.tabs.getByRole('button', { name: 'Warnings' }).click()
  await expect.poll(top).toBeLessThan(100)
  release()
  await expect(app.results).toBeVisible()
  await expect(warnings).toBeFocused()
  expect(Math.abs(await top())).toBeLessThan(100)
})

test('a tab still gets there when the track record arrives on the way', async ({ app, page }) => {
  const { held, release } = hold()
  await page.route('**/backtest?*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/')
  await expect(page.locator('.every tbody')).toContainText('points', { timeout: 15_000 })
  await app.tabs.getByRole('button', { name: 'Live test' }).click()
  await page.waitForTimeout(150)
  release()
  await expect(app.results).toBeVisible()
  await app.expectSheet('paper', 'Live test')
})

for (const width of [390, 1440]) {
  test(`a tab still gets there when a market arrives on the way, ${width} wide`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 900 })
    await app.open()
    const { held, release } = hold()
    await page.route('**/NVDA/forecast', async (route) => {
      await held
      await route.continue()
    })
    await app.board.getByRole('button', { name: /Nvidia/ }).click()
    await app.tabs.getByRole('button', { name: 'Profit' }).click()
    await page.waitForTimeout(150)
    release()
    await expect(app.results).toContainText('of it in Nvidia')
    await app.expectSheet('money', 'Profit')
    await expect(page.locator('#money')).toBeFocused()
  })
}

test('the board shows that there are more markets at any width', async ({ app, page }) => {
  await app.open()
  for (let width = 320; width <= 1240; width += 20) {
    await page.setViewportSize({ width, height: 900 })
    const { hidden, cut } = await app.board.locator('ul').evaluate((list) => {
      list.scrollLeft = 0
      const edges = [...list.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
      return {
        hidden: edges.filter(({ left }) => left >= list.clientWidth).length,
        cut: edges.filter(({ left, right }) => left < list.clientWidth - 20 && right > list.clientWidth + 20).length,
      }
    })
    if (hidden) expect(cut, `${width} wide`).toBe(1)
  }
})

for (const width of [320, 1280]) {
  test(`a newcomer reads what this is, what the number means and how good it is, ${width} wide`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { held, release } = hold()
    await page.route('**/NVDA/verdict?*', async (route) => {
      await held
      await route.continue()
    })
    await app.open()
    await expect(page.locator('.intro')).toBeInViewport()
    await expect(page.locator('.intro')).toContainText('Use it to learn, not to trade.')
    await expect(app.lead).toContainText('The S&P 500 is 500 large US companies.')
    await expect(app.lead).toContainText('in … of 8 markets.')
    const top = (await app.chart.boundingBox())!.y
    release()
    // The top of the page and the comparison come from the same answers.
    const heading = page.locator('.others h2')
    await expect(app.lead).not.toContainText('…', { timeout: 15_000 })
    await expect(heading).not.toHaveText('The same model on other markets')
    const count = (await heading.innerText()).match(/\d of 8 markets/)?.[0]
    await expect(app.lead).toContainText(count ?? 'weren’t clearly useful in any market.')
    expect((await app.chart.boundingBox())!.y).toBe(top)
  })
}

test('the top of the page says whether the open market is one of them', async ({ app, page }) => {
  await page.route('**/verdict?*', async (route) => {
    const symbol = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3])
    const response = await route.fetch()
    const json = await response.json()
    json.warnings = { ...json.warnings, after: 0.4, otherwise: 0.1, luck: symbol !== 'GC=F' }
    await route.fulfill({ json })
  })
  await app.open()
  await expect(app.lead).toContainText('in 1 of 8 markets. This isn’t one of them.', { timeout: 15_000 })
  await app.look('gold')
  await expect(app.lead).toContainText('in 1 of 8 markets, including this one.')
  await app.open('LONG')
  await expect(app.lead).toContainText('in 1 of 8 markets, not counting this one.', { timeout: 15_000 })
  await app.lead.getByRole('button', { name: '1 of 8 markets' }).click()
  await expect(page.locator('#others')).toBeFocused()
  await expect(page.locator('#others h2')).toBeInViewport()
})

test('the markets are compared at the chosen level', async ({ app, page }) => {
  const found = { caught: 0.3, stretches: 20, warned: 0.2 }
  const verdicts: { [symbol: string]: [number | null, number | null, boolean | null, number] } = {
    '^GSPC': [0.3, 0.1, false, 1.2],
    '^NDX': [0.3, 0.1, true, 0.9],
    '^RUT': [0.1, 0.3, false, 0.9], // No luck, but the wrong way round.
  }
  let { held, release } = hold()
  release()
  await page.route('**/verdict?*', async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('limit') === '0.25' && url.pathname.includes('GC')) await held
    const symbol = decodeURIComponent(url.pathname.split('/')[3])
    const [after, otherwise, luck, final] = verdicts[symbol] ?? [null, 0.2, null, 0.9]
    const limit = Number(url.searchParams.get('limit'))
    await route.fulfill({
      json: {
        symbol,
        name: symbol,
        fall_size: 0.05,
        since: symbol === 'BTC-USD' ? '2017-07-01' : '2011-02-02',
        share: 0.9,
        warnings: { ...found, limit, after, otherwise, luck },
        model: { final, yearly: 0.05, worst_drop: -0.3 },
        same_share: { final: 1, yearly: 0.07, worst_drop: -0.3 },
      },
    })
  })
  await app.open()
  const sheet = page.locator('.others')
  await expect(sheet.locator('h2')).toHaveText('Its warnings look like more than luck in 1 of 8 markets.')
  await expect(sheet.locator('.lead')).toContainText('In 7 of the 8, acting on the warnings made less than always keeping the same part')
  const rows = sheet.locator('tbody tr')
  await expect(rows.nth(0)).toContainText('30%10%Likely−2.0 points')
  await expect(rows.nth(1)).toContainText('30%10%Not clear')
  await expect(rows.nth(2)).toContainText('10%30%No')
  await expect(rows.nth(3)).toContainText('–20%–')
  await expect(sheet).toContainText('every day since 2011, BTC-USD since 2017.')

  // Nothing is said about a new level until every market's answer for it is in.
  ;({ held, release } = hold())
  verdicts['^NDX'] = [0.3, 0.1, false, 0.9]
  await page.getByLabel('Warn when the risk reaches').fill('25')
  await expect(sheet.locator('table')).toHaveAttribute('aria-busy', 'true')
  await expect(sheet.locator('.lead')).toContainText('with a warning at 30% risk')
  await expect(sheet.locator('h2')).toContainText('in 1 of 8')
  release()
  await expect(sheet.locator('.lead')).toContainText('with a warning at 25% risk')
  await expect(sheet.locator('h2')).toContainText('in 2 of 8')
  await expect(sheet.locator('table')).toHaveAttribute('aria-busy', 'false')
})

test('a level at which nothing can be compared says so', async ({ app, page }) => {
  let verdict = { after: null as number | null, otherwise: 0.2, luck: null as boolean | null }
  let share = 1
  await page.route('**/verdict?*', async (route) => {
    const url = new URL(route.request().url())
    const symbol = decodeURIComponent(url.pathname.split('/')[3])
    const limit = Number(url.searchParams.get('limit'))
    const warnings = { caught: 0, stretches: 0, warned: 0, limit, ...verdict }
    const same = { final: 1, yearly: 0.05, worst_drop: -0.3 }
    await route.fulfill({
      json: { symbol, name: symbol, fall_size: 0.05, since: '2011-02-02', share, warnings, model: same, same_share: same },
    })
  })
  await app.open()
  const sheet = page.locator('.others')
  await expect(sheet.locator('h2')).toHaveText('At this level there is nothing to compare.')
  await expect(sheet.locator('.lead')).not.toContainText('Acting on the warnings')
  await expect(sheet.locator('tbody tr').first()).toContainText('–20%–0 points')

  verdict = { after: 0.1, otherwise: 0.2, luck: false }
  share = 0.9
  await page.getByLabel('Warn when the risk reaches').fill('25')
  await expect(sheet.locator('h2')).toHaveText('Its warnings weren’t clearly useful in any market.')
  await expect(sheet.locator('.lead')).not.toContainText('by chance')
  await expect(sheet.locator('.lead')).toContainText('In 0 of the 8, acting')
})

test('a market that can’t be opened from a list says why', async ({ app, page }) => {
  await app.open()
  const { held, release } = hold()
  await page.route('**/GC%3DF/forecast', async (route) => {
    await held
    await route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } })
  })
  const gold = app.board.getByRole('button', { name: /Gold/ })
  await gold.click()
  await expect(gold).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Opening Gold' })).toHaveCount(1)
  release()
  await expect(page.getByRole('alert')).toContainText('Yahoo Finance is down.')
  await expect(gold).not.toHaveAttribute('aria-busy')
  await expect(app.picker).toHaveText('the S&P 500')

  await page.locator('.others').getByRole('button', { name: /Nvidia/ }).click()
  await expect(app.picker).toHaveText('Nvidia')
  await expect(page.getByRole('alert')).toBeHidden()
})

test('a market that fails while nothing is open yet says so', async ({ app, page }) => {
  const { held, release } = hold()
  await page.route('**/%5EGSPC/forecast', async (route) => {
    await held
    await route.continue()
  })
  await page.route('**/GC%3DF/forecast', (route) =>
    route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } }),
  )
  await page.goto('/')
  await app.board.getByRole('button', { name: /Gold/ }).click()
  await expect(page.getByRole('heading', { name: 'That market didn’t load' })).toBeVisible()
  const late = page.waitForResponse('**/%5EGSPC/forecast')
  release() // Too late to count, and it must not take the message away.
  await (await late).finished()
  await page.waitForTimeout(300)
  await expect(page.getByRole('alert')).toContainText('Yahoo Finance is down.')
  await page.unroute('**/GC%3DF/forecast')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(app.picker).toHaveText('Gold', { timeout: 15_000 })
  await expect(page).toHaveURL(/\?market=GC%3DF$/)
})

test('a market in lower case in the address doesn’t block the way back', async ({ app, page }) => {
  await app.open()
  await app.open('btc-usd')
  await expect(page).toHaveURL(/\?market=BTC-USD$/)
  await page.goBack()
  await expect(app.picker).toHaveText('the S&P 500')
})

test('a look-up that was left alone doesn’t take the reader along', async ({ app, page }) => {
  await app.open()
  for (const works of [true, false]) {
    const { held, release } = hold()
    await page.route('**/LONG/forecast', async (route) => {
      await held
      if (works) await route.continue()
      else await route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } })
    })
    await app.look('LONG')
    if (works) {
      await app.board.getByRole('button', { name: /Gold/ }).click()
      await expect(app.picker).toHaveText('Gold')
    } else {
      await page.locator('.intro').click() // Closes the list.
    }
    await page.evaluate(() => scrollTo({ top: 1500, behavior: 'instant' }))
    const answer = page.waitForResponse('**/LONG/forecast')
    release()
    await (await answer).finished()
    await page.waitForTimeout(300)
    expect(await page.evaluate(() => scrollY)).toBe(1500)
    await expect(app.picker).not.toBeFocused()
    await expect(page.getByRole('alert')).toHaveCount(works ? 0 : 1)
    await page.unroute('**/LONG/forecast')
  }
  await expect(page.getByRole('alert')).toContainText('Yahoo Finance is down.')
})

test('going back to a market that can’t be opened says why', async ({ app, page }) => {
  await app.open()
  await app.board.getByRole('button', { name: /Gold/ }).click()
  await expect(app.picker).toHaveText('Gold')
  await page.route('**/%5EGSPC/forecast', (route) =>
    route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } }),
  )
  await page.goBack()
  await expect(page.getByRole('alert')).toContainText('Yahoo Finance is down.')
  await expect(app.picker).toHaveText('Gold')
})

test('closing the message leaves the page and the focus where they were', async ({ app, page }) => {
  await app.open()
  await page.route('**/NVDA/forecast', (route) =>
    route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } }),
  )
  await page.evaluate(() => scrollTo({ top: 1500, behavior: 'instant' }))
  const nvidia = app.board.getByRole('button', { name: /Nvidia/ })
  await nvidia.click()
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).press('Enter')
  await expect(page.getByRole('alert')).toBeHidden()
  await expect(nvidia).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(1500)
})

test('closing the message on a phone shows where the focus went', async ({ app, page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await app.open()
  await page.route('**/BTC-USD/forecast', (route) =>
    route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } }),
  )
  const bitcoin = app.board.getByRole('button', { name: /Bitcoin/ })
  await expect(bitcoin).not.toBeInViewport()
  await page.locator('.others').getByRole('button', { name: /Bitcoin/ }).click()
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).press('Enter')
  await expect(bitcoin).toBeFocused()
  await expect(bitcoin).toBeInViewport({ ratio: 1 })

  // One that isn't on the board leaves the open market in view.
  await app.open('GC=F')
  await page.route('**/LONG/forecast', async (route) => {
    await page.waitForTimeout(300)
    await route.fulfill({ status: 503, json: { message: 'Yahoo Finance is down.' } })
  })
  await app.look('LONG')
  await page.locator('.intro').click() // Closes the list, so the page has to say it.
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).press('Enter')
  const gold = app.board.getByRole('button', { name: /Gold/ })
  await expect(gold).toBeFocused()
  await expect(gold).toBeInViewport({ ratio: 1 })
})

test('a market that was given up for another is no longer opening', async ({ app, page }) => {
  await app.open()
  const { held, release } = hold()
  await page.route('**/GC%3DF/forecast', async (route) => {
    await held
    await route.continue()
  })
  const gold = app.board.getByRole('button', { name: /Gold/ })
  await gold.click()
  await expect(gold).toHaveAttribute('aria-busy', 'true')
  await app.look('nvidia')
  await expect(app.picker).toHaveText('Nvidia')
  await expect(gold).not.toHaveAttribute('aria-busy')
  await expect(app.board.getByRole('status')).toBeEmpty()
  release()
})

test('a market that failed to be compared gets another chance', async ({ app, page }) => {
  let down = true
  await page.route('**/NVDA/verdict?*', (route) =>
    down ? route.fulfill({ status: 503, json: { message: 'Down.' } }) : route.continue(),
  )
  await app.open()
  const row = page.locator('.others tbody tr', { hasText: 'Nvidia' })
  await expect(page.locator('.others h2')).toContainText('of 7 markets', { timeout: 15_000 })
  await expect(row).toContainText('––––')
  down = false
  await app.board.getByRole('button', { name: /Nvidia/ }).click()
  await expect(app.picker).toHaveText('Nvidia')
  await expect(row).toContainText('points')
  await expect(page.locator('.others h2')).toContainText('of 8 markets')
})

test('the comparison is asked for once, at the real cost', async ({ app, page }) => {
  const rows = page.locator('.every tbody tr', { hasText: 'points' })
  await app.open()
  await expect(rows).toHaveCount(8, { timeout: 15_000 })
  // Again, now that the server has every answer, and only the forecast is slow.
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/verdict?')) asked.push(new URL(request.url()).search)
  })
  await page.route('**/forecast', async (route) => {
    await page.waitForTimeout(600)
    await route.continue()
  })
  await page.reload()
  await expect(rows).toHaveCount(8, { timeout: 15_000 })
  await page.waitForTimeout(400)
  expect(asked).toEqual(Array(8).fill('?limit=0.3&cost=0.0005'))
})

test('the same market opens again after a new close', async ({ app, page }) => {
  await app.open('NVDA')
  const forecast = await app.forecast('NVDA')
  const backtest = await app.backtest('NVDA', '')
  const days = forecast.dates.length
  /** One more day at the end of everything that has one entry a day. */
  const longer = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.length === days ? [...value, value.at(-1)] : value.map(longer)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, longer(part)]))
  }
  const next = longer(forecast) as typeof forecast
  next.dates[days] = '2027-01-04'
  await page.route('**/NVDA/forecast', (route) => route.fulfill({ json: next }))
  await page.route('**/NVDA/backtest?*', (route) => route.fulfill({ json: longer(backtest) }))
  await app.look('nvidia')
  await app.expectLatest(next)
  await expect(page.locator('.money .growth')).toContainText('$')
  await expect(page.locator('.money .growth')).not.toContainText('NaN')
})

test('what was opened stays open in another market', async ({ app, page }) => {
  await app.open()
  const years = page.locator('details', { hasText: 'Year by year' })
  const trades = page.locator('details', { hasText: 'Every trade' })
  await years.locator('summary').click()
  await app.board.getByRole('button', { name: /Nvidia/ }).click()
  await expect(app.results).toContainText('of it in Nvidia')
  await expect(years).toHaveAttribute('open')
  await expect(trades).not.toHaveAttribute('open')
  await years.locator('summary').click()
  await app.board.getByRole('button', { name: /Gold/ }).click()
  await expect(app.results).toContainText('of it in Gold')
  await expect(years).not.toHaveAttribute('open')
})

test('the board agrees with a newer forecast', async ({ app, page }) => {
  await app.open()
  const { board } = app
  await expect(board.getByText('…')).toHaveCount(0, { timeout: 15_000 })
  const forecast = await app.forecast('NVDA')
  await page.route('**/NVDA/forecast', (route) =>
    route.fulfill({
      json: { ...forecast, dates: [...forecast.dates.slice(0, -1), '2027-01-04'], risk: [...forecast.risk.slice(0, -1), 0.55] },
    }),
  )
  const again = page.waitForRequest('**/GC%3DF/glance') // The others are out of date too.
  await board.getByRole('button', { name: /Nvidia/ }).click()
  await expect(app.headline).toContainText('55% risk')
  await expect(board.getByRole('button', { name: /Nvidia/ })).toContainText('55%')
  await again
})

test('switching market asks for each answer once', async ({ app, page }) => {
  await app.open()
  // At once, as the page asks again for what takes longer than a second.
  const [backtest, paper] = [await app.backtest('NVDA', ''), await app.paper('NVDA')]
  await page.route('**/NVDA/backtest?*', (route) => route.fulfill({ json: backtest }))
  await page.route('**/NVDA/paper?*', (route) => route.fulfill({ json: paper }))
  const asked: string[] = []
  page.on('request', (request) => {
    if (/NVDA\/(forecast|backtest|paper)/.test(request.url())) asked.push(request.url())
  })
  await app.look('nvidia')
  await expect(app.results).toContainText('of it in Nvidia')
  await page.waitForTimeout(300)
  expect(asked).toHaveLength(3)
})

test('the comparison agrees with each market’s own page', async ({ app, page }) => {
  await app.open('NVDA')
  const { warnings } = await app.backtest('NVDA', 'limit=0.2')
  await page.getByLabel('Warn when the risk reaches').fill('20')
  const row = page.locator('.others tbody tr', { hasText: 'Nvidia' })
  await expect(row).toContainText(`${share(warnings.after!)}${share(warnings.otherwise!)}`)
})

test('the list at the bottom opens a market at the top of the page', async ({ app, page }) => {
  await app.open()
  const list = page.locator('.others')
  await expect(list.getByText(/^(No warning|Warning): [\d.]+% risk of a \d+% fall$/)).toHaveCount(8, { timeout: 15_000 })
  await list.getByRole('button', { name: /Gold/ }).click()
  await expect(app.picker).toHaveText('Gold')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
})
