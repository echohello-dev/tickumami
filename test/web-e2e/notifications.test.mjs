import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { captureScreenshot, launchBrowser, startServer, waitForSynced } from './helpers.mjs'

async function captureViewport(page, name) {
  const dir = process.env.TICKUMAMI_E2E_SCREENSHOTS
  if (!dir) return null
  mkdirSync(dir, { recursive: true })
  await page.locator('section.notify-settings').scrollIntoViewIfNeeded()
  await page.waitForTimeout(50)
  const path = join(dir, `${name}.png`)
  await page.screenshot({ path, fullPage: false })
  return path
}

let browser

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

// Synthetic browser permissions and push registration: no live notification is ever shown.
function installNotificationMock(config = {}) {
  const state = {
    permission: config.permission ?? 'default',
    grantOnPrompt: config.grantOnPrompt ?? config.permission ?? 'default',
    requests: 0,
    shown: [],
    saved: null,
    subscriptions: 0,
    unsubscribed: false,
    subscribeOptions: null,
  }
  window.__notifyMock = state

  if (config.notification === 'none') {
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: undefined })
  } else {
    const FakeNotification = function (title, options) {
      state.shown.push({ via: 'page', title, options: options ?? null })
    }
    Object.defineProperty(FakeNotification, 'permission', {
      get: () => state.permission,
      set: (value) => {
        state.permission = value
      },
      configurable: true,
    })
    FakeNotification.requestPermission = async () => {
      state.requests += 1
      state.permission = state.grantOnPrompt
      return state.permission
    }
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: FakeNotification })
  }

  let current = config.subscribed
    ? {
        endpoint: 'https://push.example/device',
        async unsubscribe() {
          current = null
          state.unsubscribed = true
          return true
        },
      }
    : null

  const pushManager =
    config.pushManager === false
      ? undefined
      : {
          async subscribe(options) {
            state.subscriptions += 1
            state.subscribeOptions = {
              userVisibleOnly: options?.userVisibleOnly ?? null,
              applicationServerKey: options?.applicationServerKey ? String(options.applicationServerKey) : null,
            }
            if (config.pushError) throw new Error('push subscribe failed')
            current = {
              endpoint: 'https://push.example/device',
              async unsubscribe() {
                current = null
                state.unsubscribed = true
                return true
              },
            }
            return current
          },
          async getSubscription() {
            if (config.getSubscriptionError) throw new Error('getSubscription failed')
            return current
          },
        }

  const registration =
    config.registration === 'none'
      ? undefined
      : {
          pushManager,
          ...(config.workerNotification === false
            ? {}
            : {
                async showNotification(title, options) {
                  state.shown.push({ via: 'service-worker', title, options: options ?? null })
                },
              }),
        }

  const serviceWorker = {
    async getRegistration() {
      return registration
    },
    async register() {
      return registration ?? { pushManager, async showNotification() {} }
    },
    ready: Promise.resolve(registration ?? { pushManager }),
  }
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker })

  const realFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url === '/api/push/key') {
      if (config.pushKeyStatus && config.pushKeyStatus !== 200) return new Response(null, { status: config.pushKeyStatus })
      return new Response(JSON.stringify({ key: config.pushKey === null ? null : 'fixture-vapid-key' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url === '/api/push/subscribe') {
      const status = config.pushSaveStatus ?? 200
      if (status >= 200 && status < 300) state.saved = JSON.parse(init?.body ?? '{}')
      return new Response(JSON.stringify({ ok: status < 300 }), { status, headers: { 'Content-Type': 'application/json' } })
    }
    return realFetch(input, init)
  }
}

async function setup(t, config = {}, options = {}) {
  const server = await startServer()
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1280, height: 800 },
    colorScheme: options.colorScheme ?? 'light',
    reducedMotion: options.reducedMotion ?? 'no-preference',
    serviceWorkers: 'block',
  })
  await context.addInitScript(installNotificationMock, config)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`)
  })
  t.after(async () => {
    await context.close().catch(() => {})
    await server.close()
  })
  await page.goto(`${server.url}/#/settings`, { waitUntil: 'domcontentloaded' })
  await page.locator('main h1', { hasText: 'Settings' }).waitFor({ state: 'visible' })
  if ((options.viewport?.width ?? 1280) > 760) await waitForSynced(page)
  const section = page.locator('section.notify-settings')
  await section.waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.querySelector('section.notify-settings')?.getAttribute('data-ready') === 'true')
  return { server, context, page, section, errors }
}

const waitSection = (page, attr, value) =>
  page.waitForFunction(
    ({ attr, value }) => document.querySelector('section.notify-settings')?.getAttribute(attr) === value,
    { attr, value },
  )

const mockState = (page) => page.evaluate(() => window.__notifyMock)

async function focusWithKeyboard(page, locator) {
  await locator.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  const focused = await locator.evaluate((el) => document.activeElement === el)
  assert.equal(focused, true, 'expected keyboard focus on target control')
}

test('default state is off, never prompts on load, and opt-in/push/test/off are honest', async (t) => {
  const { page, section, errors } = await setup(t, { permission: 'default', grantOnPrompt: 'granted' })
  const toggle = page.getByRole('switch', { name: 'Reminders' })
  const testButton = page.getByRole('button', { name: 'Send test notification' })

  assert.equal(await section.getAttribute('data-permission'), 'default')
  assert.equal(await section.getAttribute('data-delivery'), 'off')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await testButton.isDisabled(), true)
  assert.match(await page.locator('.notify-badge').textContent(), /Off/)
  assert.match(await page.locator('.notify-hint').textContent(), /ask your browser for permission first/)
  await page.waitForTimeout(250)
  assert.equal((await mockState(page)).requests, 0, 'loading settings must not prompt for permission')
  await captureScreenshot(page, 'notifications-off-desktop')

  await focusWithKeyboard(page, toggle)
  await page.keyboard.press('Space')
  await waitSection(page, 'data-delivery', 'push')
  const afterOn = await mockState(page)
  assert.equal(afterOn.requests, 1)
  assert.equal(afterOn.subscriptions, 1)
  assert.equal(afterOn.saved.endpoint, 'https://push.example/device')
  assert.equal(afterOn.subscribeOptions.userVisibleOnly, true)
  assert.equal(afterOn.subscribeOptions.applicationServerKey, 'fixture-vapid-key')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.equal(await page.getByText('On · works when closed').count(), 1)
  assert.match(await page.locator('#notify-switch-help').textContent(), /can appear while tickumami is closed/)
  assert.equal(await testButton.isEnabled(), true)
  assert.equal(await page.evaluate(() => localStorage.getItem('tk.notifications.enabled')), 'on')
  const pushShot = await captureScreenshot(page, 'notifications-push-desktop')
  assert.ok(pushShot === null || pushShot.endsWith('notifications-push-desktop.png'))

  await testButton.click()
  await page.locator('.notify-message', { hasText: 'Test notification sent.' }).waitFor({ state: 'visible' })
  const shown = (await mockState(page)).shown
  assert.equal(shown.length, 1)
  assert.equal(shown[0].via, 'service-worker')
  assert.equal(shown[0].title, 'tickumami test reminder')
  assert.equal(shown[0].options.icon, '/icon-180.png')
  assert.equal(shown[0].options.tag, 'tk-test')
  await captureScreenshot(page, 'notifications-test-sent-desktop')

  await focusWithKeyboard(page, toggle)
  await page.keyboard.press('Enter')
  await waitSection(page, 'data-delivery', 'off')
  const afterOff = await mockState(page)
  assert.equal(afterOff.requests, 1, 'turning off must not ask for permission')
  assert.equal(afterOff.unsubscribed, true)
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await testButton.isDisabled(), true)
  assert.match(await page.locator('.notify-message').textContent(), /still allowed/)
  assert.equal(await page.evaluate(() => localStorage.getItem('tk.notifications.enabled')), 'off')
  await captureScreenshot(page, 'notifications-off-after-turnoff-desktop')
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
})

test('dismissed permission stays off and denied permission recovers via browser settings without prompting', async (t) => {
  const { page, section, errors } = await setup(t, { permission: 'default', grantOnPrompt: 'default' })
  const toggle = page.getByRole('switch', { name: 'Reminders' })

  await toggle.click()
  await waitSection(page, 'data-ready', 'true')
  assert.equal((await mockState(page)).requests, 1)
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.match(await page.locator('.notify-message').textContent(), /Permission was not given/)
  assert.equal(await page.evaluate(() => localStorage.getItem('tk.notifications.enabled')), null)
  assert.equal((await mockState(page)).subscriptions, 0)
  assert.equal(await page.getByRole('button', { name: 'Send test notification' }).isDisabled(), true)
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)

  // New context in the denied state: blocked state explains browser-settings recovery.
  await t.test('denied', async (st) => {
    const blocked = await setup(st, { permission: 'denied' })
    const blockedToggle = blocked.page.getByRole('switch', { name: 'Reminders' })
    assert.equal(await blocked.section.getAttribute('data-permission'), 'denied')
    assert.equal(await blockedToggle.isDisabled(), true)
    assert.equal(await blockedToggle.getAttribute('aria-checked'), 'false')
    assert.match(await blocked.page.locator('.notify-badge').textContent(), /Blocked in browser/)
    assert.match(await blocked.page.locator('.notify-hint').textContent(), /browser settings/)
    assert.equal(await blocked.page.getByRole('button', { name: 'Check again' }).isVisible(), true)
    assert.equal((await mockState(blocked.page)).requests, 0)
    await captureScreenshot(blocked.page, 'notifications-denied-desktop')

    // The person allows notifications in browser settings, then checks again.
    await blocked.page.evaluate(() => {
      window.__notifyMock.permission = 'granted'
    })
    await blocked.page.getByRole('button', { name: 'Check again' }).click()
    await waitSection(blocked.page, 'data-delivery', 'local')
    assert.equal((await mockState(blocked.page)).requests, 0, 'checking again must not prompt')
    assert.match(await blocked.page.locator('.notify-badge').textContent(), /while app is open/)
    assert.equal(await blockedToggle.isDisabled(), false)
    assert.equal(await blockedToggle.getAttribute('aria-checked'), 'true')
    assert.match(await blocked.page.locator('.notify-message').textContent(), /Permissions checked/)

    await blocked.page.getByRole('button', { name: 'Retry background delivery' }).click()
    await waitSection(blocked.page, 'data-delivery', 'push')
    assert.equal((await mockState(blocked.page)).requests, 0)
    assert.match(await blocked.page.locator('.notify-message').textContent(), /including when the app is closed/)
    assert.match(await blocked.page.locator('.notify-badge').textContent(), /works when closed/)
    assert.deepEqual(blocked.errors, [], `Unexpected browser errors:\n${blocked.errors.join('\n')}`)
  })
})

test('local-only delivery is stated honestly, falls back to the page and offers retry', async (t) => {
  const { page, section, errors } = await setup(t, { permission: 'granted', pushManager: false, workerNotification: false })
  const toggle = page.getByRole('switch', { name: 'Reminders' })
  const testButton = page.getByRole('button', { name: 'Send test notification' })

  assert.equal(await section.getAttribute('data-delivery'), 'local')
  assert.equal(await section.getAttribute('data-push-supported'), 'false')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.match(await page.locator('.notify-badge').textContent(), /while app is open/)
  assert.match(await page.locator('#notify-switch-help').textContent(), /will not arrive once the app is closed/)
  assert.match(await page.locator('.notify-hint').textContent(), /installed app over HTTPS/)
  assert.equal(await testButton.isEnabled(), true)
  await captureScreenshot(page, 'notifications-local-only-desktop')

  await testButton.click()
  await page.locator('.notify-message', { hasText: 'Test notification sent.' }).waitFor({ state: 'visible' })
  const shown = (await mockState(page)).shown
  assert.equal(shown.length, 1)
  assert.equal(shown[0].via, 'page')
  assert.equal(shown[0].title, 'tickumami test reminder')

  await page.getByRole('button', { name: 'Retry background delivery' }).click()
  await page.locator('.notify-message', { hasText: 'Install tickumami over HTTPS' }).waitFor({ state: 'visible' })
  assert.equal((await mockState(page)).requests, 0, 'retry with granted permission must not prompt')
  assert.equal(await section.getAttribute('data-delivery'), 'local')
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
})

test('a server-rejected subscription is unsubscribed and reported as local-only', async (t) => {
  const { page, section, errors } = await setup(t, { permission: 'default', grantOnPrompt: 'granted', pushSaveStatus: 400 })
  const toggle = page.getByRole('switch', { name: 'Reminders' })

  await toggle.click()
  await waitSection(page, 'data-delivery', 'local')
  const state = await mockState(page)
  assert.equal(state.requests, 1)
  assert.equal(state.subscriptions, 1)
  assert.equal(state.saved, null)
  assert.equal(state.unsubscribed, true, 'subscription must be cleaned up when the server rejects it')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.match(await page.locator('.notify-message').textContent(), /Try again/)
  assert.match(await page.locator('.notify-badge').textContent(), /while app is open/)
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
})

test('unsupported browsers show unavailable recovery without prompting', async (t) => {
  const { page, section, errors } = await setup(t, { notification: 'none' })
  const toggle = page.getByRole('switch', { name: 'Reminders' })

  assert.equal(await section.getAttribute('data-permission'), 'unsupported')
  assert.equal(await toggle.isDisabled(), true)
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.match(await page.locator('.notify-badge').textContent(), /Unavailable/)
  assert.match(await page.locator('#notify-switch-help').textContent(), /not available in this browser here/)
  assert.match(await page.locator('.notify-hint').textContent(), /HTTPS/)
  assert.equal(await page.getByRole('button', { name: 'Send test notification' }).isDisabled(), true)
  assert.equal(await page.getByRole('button', { name: 'Check again' }).isVisible(), true)
  assert.equal((await mockState(page)).requests, 0)
  await captureScreenshot(page, 'notifications-unsupported-desktop')
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
})

test('narrow dark layout keeps Nori Fold, accessibility, keyboard focus and reduced motion', async (t) => {
  const { page, section, errors } = await setup(
    t,
    { permission: 'granted', subscribed: true },
    { viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' },
  )
  const toggle = page.getByRole('switch', { name: 'Reminders' })

  assert.equal(await section.getAttribute('data-delivery'), 'push')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')

  const layout = await page.evaluate(() => {
    const sectionEl = document.querySelector('section.notify-settings')
    const switchEl = document.querySelector('.notify-switch')
    const testEl = document.querySelector('.notify-actions button')
    const box = (el) => {
      const rect = el.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width, top: rect.top, bottom: rect.bottom }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      section: box(sectionEl),
      switchBox: box(switchEl),
      testBox: box(testEl),
      theme: document.documentElement.dataset.theme,
      sectionBackground: getComputedStyle(sectionEl).backgroundColor,
      brandInk: getComputedStyle(document.documentElement).getPropertyValue('--brand-ink').trim(),
      brandOrange: getComputedStyle(document.documentElement).getPropertyValue('--brand-orange').trim(),
      brandCream: getComputedStyle(document.documentElement).getPropertyValue('--brand-cream').trim(),
      brandMint: getComputedStyle(document.documentElement).getPropertyValue('--brand-mint').trim(),
      thumbTransition: getComputedStyle(document.querySelector('.notify-switch-thumb')).transitionDuration,
      card: getComputedStyle(document.documentElement).getPropertyValue('--card').trim(),
    }
  })
  assert.ok(layout.scrollWidth <= layout.innerWidth + 1, `horizontal overflow: ${layout.scrollWidth} > ${layout.innerWidth}`)
  assert.ok(layout.section.left >= 0 && layout.section.right <= layout.innerWidth, JSON.stringify(layout.section))
  assert.ok(layout.switchBox.left >= 0 && layout.switchBox.right <= layout.innerWidth, JSON.stringify(layout.switchBox))
  assert.ok(layout.testBox.left >= 0 && layout.testBox.right <= layout.innerWidth, JSON.stringify(layout.testBox))
  assert.equal(layout.theme, 'system')
  assert.equal(layout.brandInk.toLowerCase(), '#163f37')
  assert.equal(layout.brandOrange.toLowerCase(), '#f36e47')
  assert.equal(layout.brandCream.toLowerCase(), '#fffdf0')
  assert.equal(layout.brandMint.toLowerCase(), '#daede1')
  assert.equal(layout.thumbTransition, '0s', 'reduced motion must disable the switch transition')
  assert.notEqual(layout.sectionBackground, 'rgba(0, 0, 0, 0)')
  assert.match(layout.sectionBackground, /22, 64, 56|rgb\(22, 64, 56\)/)

  // Accessible names, descriptions and live region are wired to real elements.
  const a11y = await page.evaluate(() => {
    const sectionEl = document.querySelector('section.notify-settings')
    const toggleEl = document.querySelector('section.notify-settings [role="switch"]')
    const label = document.getElementById(toggleEl.getAttribute('aria-labelledby'))
    const help = document.getElementById(toggleEl.getAttribute('aria-describedby'))
    const heading = document.getElementById(sectionEl.getAttribute('aria-labelledby'))
    const message = sectionEl.querySelector('[role="status"]')
    return {
      heading: heading?.textContent?.trim(),
      label: label?.textContent?.trim(),
      help: help?.textContent?.trim().length > 10,
      ariaChecked: toggleEl.getAttribute('aria-checked'),
      ariaLive: message?.getAttribute('aria-live'),
      switchName: toggleEl.getAttribute('aria-labelledby') !== null,
    }
  })
  assert.equal(a11y.heading, 'Notifications')
  assert.equal(a11y.label, 'Reminders')
  assert.equal(a11y.help, true)
  assert.equal(a11y.ariaChecked, 'true')
  assert.equal(a11y.ariaLive, 'polite')
  assert.equal(a11y.switchName, true)

  await focusWithKeyboard(page, toggle)
  const focusStyle = await toggle.evaluate((el) => {
    const style = getComputedStyle(el)
    return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth }
  })
  assert.equal(focusStyle.outlineStyle, 'solid')
  assert.equal(focusStyle.outlineWidth, '2px')
  await captureViewport(page, 'notifications-narrow-dark-push')
  await captureScreenshot(page, 'notifications-narrow-dark-push-full')

  // Keyboard activation still works in the narrow layout and keeps push state honest.
  await page.keyboard.press('Space')
  await waitSection(page, 'data-delivery', 'off')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal((await mockState(page)).unsubscribed, true)
  await page.keyboard.press('Enter')
  await waitSection(page, 'data-delivery', 'push')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.equal((await mockState(page)).requests, 0, 'already-granted permission must not prompt again')
  await captureViewport(page, 'notifications-narrow-dark-keyboard')
  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
})
