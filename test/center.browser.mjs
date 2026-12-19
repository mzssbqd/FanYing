// Run from site/ with node test/center.browser.mjs <cloud dist> [sites dist] [local dist].
// Every URL is fulfilled locally. Never attach to the user's browser or use a real account.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { checkDav } from './center-dav.mjs'
import { watchKey } from '../src/data/model.ts'

const origin = 'https://preview.invalid'
const [cloud, ...other] = process.argv.slice(2)
assert(cloud, 'Supply a server frontend build directory')
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({
  ...(existsSync(chrome) && { executablePath: chrome }),
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
const show = (id, title) => ({
  id, title, original: '', tags: [], kind: '', eps: 3, date: '', cover: 'https://lain.bgm.tv/ignored.jpg',
})
const history = {}
function record(id, title, episode, at, deleted = false, overrides = {}) {
  const entry = { rule: 'mock', title, road: 0, episode, source: 'local-only', label: '第 ' + (episode + 1) + ' 集', ...overrides }
  history[watchKey(id, entry)] = {
    show: show(id, title), entry, at, deleted, duration: 1500, seconds: 720, complete: false,
  }
}
const unsafe = '<img src=x onerror="window.injected=true">'
record(311, '模拟影片甲', 0, 100)
record(311, '模拟影片甲', 1, 130)
record(311, '模拟影片甲', 2, 105, false, { road: 1, label: 'EP01' })
record(312, '模拟影片乙', 0, 120)
record(9900001, unsafe, 0, 110)
record(9900002, '已删除的记录', 0, 150, true)
const mock = {
  schema: 1, history, cleared: 0,
  items: { 311: { show: show(311, '模拟影片甲'), status: '在看', favorite: true, watched: false, at: 120 } },
}
const raw = JSON.stringify(mock)
const scope = 'a'.repeat(64)
const libraryKey = 'kazumi:library:' + scope + ':0'
const errors = []
const unexpected = []

async function visit(dir, { access = 'allow', library = raw, privateMode = false, dav } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1360, height: 920 } })
  const state = { access, checks: 0, revision: 0, data: {schema: 1, history: {}, items: {}, cleared: 0} }
  await context.route('**/*', async (route) => {
    const request = route.request()
    const { origin: host, pathname: path } = new URL(request.url())
    if (path === '/login' && host === origin) return route.fulfill({ contentType: 'text/html', body: '<p>Mock login</p>' })
    if (host === origin && path === '/api/capabilities' && request.method() === 'POST') {
      assert.deepEqual(request.postDataJSON(), {})
      return route.fulfill({ json: { ai: false } })
    }
    if (path === '/api/search' && host === origin && request.method() === 'POST') {
      state.query = request.postDataJSON().q
      return route.fulfill({ json: { total: 0, items: [] } })
    }
    if (host === origin && path === '/api/profile' && request.method() === 'POST') {
      const task = request.postDataJSON()
      state.checks++
      if (state.access === 'offline') return route.abort()
      if (state.access === 'redirect') return route.fulfill({ status: 302, headers: { location: '/login' } })
      if (state.access === 'html') return route.fulfill({ contentType: 'text/html', body: '<p>Mock login</p>' })
      if (state.access !== 'allow') return route.fulfill({ status: Number(state.access), body: '' })
      assert(!request.postData().includes('dav-fixture-'))
      if (task.op === 'identity') return route.fulfill({ json: {scope} })
      if (task.op === 'write') {
        assert.equal(task.scope, scope)
        assert.equal(task.revision, state.revision)
        state.revision++
        state.data = task.data
      }
      const current = { scope, revision: state.revision, generation: 0 }
      return route.fulfill({json: task.op === 'read' && task.revision === state.revision
        ? {...current,unchanged:true} : {...current, data: state.data, backups: []}})
    }
    if (dav && host === origin && path === '/api/webdav' && request.method() === 'POST') {
      assert.equal(request.headers()['x-kazumi'], 'web')
      try {
        return route.fulfill({ json: await dav(request.postDataJSON()) })
      } catch (error) {
        if (error instanceof assert.AssertionError) errors.push(error.message)
        return route.fulfill({ status: 502, json: { error: error.message } })
      }
    }
    if (request.url().startsWith('https://lain.bgm.tv/r/') && !request.frame().url().endsWith('#/my'))
      return route.abort()
    if (request.url() === 'https://lain.bgm.tv/ignored.jpg' && request.frame().url().endsWith('#/history'))
      return route.fulfill({ path: join(dir, 'symbol.svg') })
    if (host !== origin || request.method() !== 'GET') {
      unexpected.push(request.method() + ' ' + host)
      return route.abort()
    }
    if (path === '/version.json') {
      state.checks++
      if (state.access === 'offline') return route.abort()
      if (state.access === 'redirect') return route.fulfill({ status: 302, headers: { location: '/login' } })
      if (state.access === 'html') return route.fulfill({ contentType: 'text/html', body: '<p>Mock login</p>' })
      if (state.access !== 'allow') return route.fulfill({ status: Number(state.access), body: '' })
      return route.fulfill({ json: { version: '1.0', hash: '123456789abcdef0' } })
    }
    if (path === '/' || /^\/(assets|covers|film|fonts)\//.test(path) || path === '/symbol.svg')
      return route.fulfill({ path: join(dir, path === '/' ? 'index.html' : path) })
    unexpected.push(path)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(({ library, privateMode, scope, libraryKey }) => {
    // Playwright blocks real workers in this route-only fixture. The gateway test runs the worker.
    Object.defineProperty(navigator.serviceWorker, 'register', {
      value: async () => ({ active: null, waiting: null, addEventListener() {} }),
    })
    localStorage.setItem('kazumi:library', 'unclaimed-device-data')
    localStorage.setItem(libraryKey, library)
    localStorage.setItem('kazumi:prefs:' + scope, JSON.stringify({ privateMode }))
    if (!localStorage.getItem('kazumi:rules-seeded:' + scope))
      localStorage.setItem('kazumi:rules-seeded:' + scope, 'true')
  }, { library, privateMode, scope, libraryKey })
  await page.goto(origin + '/#/my')
  return { page, state, context }
}
const text = (page, selector) => page.locator(selector).allTextContents()
async function checkRuleUpgrade() {
  const { page, context } = await visit(cloud)
  await page.waitForSelector('.viewing-center')
  const key = 'kazumi:rules:' + scope
  const previous = [{ name: 'Example', baseURL: 'https://v.example.org', searchURL: '/?s=@keyword',
    searchList: '//li', searchName: '//a/text()', searchResult: '//a', chapterRoads: '//ul', chapterResult: '//a' }]
  await page.evaluate(({ key, previous, scope }) => {
    localStorage.setItem(key, JSON.stringify(previous))
    localStorage.setItem('kazumi:rules-seeded:' + scope, 'true')
  }, { key, previous, scope })
  const readRules = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
  await page.reload()
  await page.waitForSelector('.viewing-center')
  const upgraded = await readRules()
  assert.deepEqual(upgraded, previous)
  await page.evaluate(({ key, rules }) => localStorage.setItem(key, JSON.stringify(rules)), {
    key, rules: upgraded.slice(0, -1),
  })
  await page.reload()
  await page.waitForSelector('.viewing-center')
  assert.deepEqual(await readRules(), upgraded.slice(0, -1))
  await context.close()
}
async function checkApp() {
  const { page, state, context } = await visit(cloud)
  await page.waitForSelector('.viewing-center')
  assert.equal(await page.title(), '个人中心 · 番映')
  const search = page.getByRole('searchbox', { name: '搜索番剧' })
  await search.click()
  assert.equal(new URL(page.url()).hash, '#/my')
  assert(await search.evaluate(el => el === document.activeElement && !!el.closest('header')))
  await search.fill('  千与千寻  ')
  await search.press('Enter')
  await page.locator('.poster a[href="#/show/311"]').first().waitFor()
  assert.equal(await search.count(), 1)
  assert.equal(await search.inputValue(), '千与千寻')
  assert.equal(state.query, '千与千寻')
  await page.keyboard.press('/')
  assert(await search.evaluate(el => el === document.activeElement))
  await search.fill('冰菓')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await page.locator('.poster a[href="#/show/27364"]').first().waitFor()
  assert.equal(state.query, '冰菓')
  await page.setViewportSize({ width: 390, height: 850 })
  await page.locator('main #query').waitFor()
  assert.equal(await search.count(), 1)
  assert.equal(await search.inputValue(), '冰菓')
  await page.getByRole('link', { name: '个人主页' }).click()
  await page.waitForSelector('.viewing-center')
  assert.equal(await page.locator('.wordmark').innerText(), '番映')
  assert.deepEqual(await text(page, '.center-stats dd'), ['3', '4', '1', '1'])
  assert.deepEqual(await text(page, '.center-record h3'), ['模拟影片甲', '模拟影片乙', unsafe])
  assert.equal(await page.evaluate(() => window.injected), undefined)
  assert.match(await page.locator('.center-record').first().getAttribute('href'), /^#\/play\/311\?resume=130$/)
  assert.equal(await page.evaluate(() => localStorage.getItem('kazumi:library')), 'unclaimed-device-data')
  assert(state.checks >= 1)
  assert.deepEqual(await page.locator('.center-tools a').evaluateAll((as) => as.map((a) => a.hash)),
    ['#/shelf', '#/downloads', '#/settings?tab=rules', '#/settings?tab=sync', '#/settings?tab=storage', '#/settings'])
  for (const width of [1360, 1191, 1100, 1021, 960, 911, 820, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const profile = page.getByRole('link', { name: '个人主页', exact: true })
    assert.equal(await profile.getAttribute('href'), '#/my')
    assert.equal(await profile.getAttribute('aria-current'), 'page')
    assert(await profile.isVisible())
    assert(await profile.evaluate(el => el === el.parentElement.lastElementChild &&
      el.getBoundingClientRect().right <= innerWidth && el.closest('header') !== null), 'avatar clipped at ' + width)
    if (width <= 760) assert(await page.locator('.bottom-nav a[href="#/my"]').isVisible())
    assert(await page.locator('.wordmark span').evaluate((el) => el.offsetHeight < 40), 'brand wrapped at ' + width)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width)
    assert(await page.evaluate(() => {
      const line = document.querySelector('.top-line')
      return [...line.children].every((e) => e.getBoundingClientRect().right <= innerWidth)
    }), 'header clipped at ' + width)
  }
  await page.getByRole('link', { name: '观看历史', exact: true }).filter({ visible: true }).last().click()
  await page.getByRole('heading', { name: '观看历史' }).waitFor()
  await page.locator('.bottom-nav [href="#/my"]').click()
  await page.waitForSelector('.viewing-center')
  await page.locator('.center-tools a[href="#/shelf"]').click()
  await page.getByRole('heading', { name: '我的番单' }).waitFor()
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.getByRole('link', { name: '个人主页' }).click()
  await page.locator('.center-tools a[href="#/settings"]').click()
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  await page.locator('[href="#/settings?tab=about"]').first().click()
  await page.getByRole('link', { name: 'Kazumi 原项目' }).waitFor()
  assert.equal(await page.title(), '番映')
  await page.getByRole('link', { name: '个人主页' }).click()
  await page.waitForSelector('.viewing-center')
  state.access = '401'
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.getByText('Mock login').waitFor()
  assert.equal(await page.locator('.center-record').count(), 0)
  await context.close()
}
try {
  const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'))
  const original = manifest('public')
  assert.deepEqual(manifest(cloud), { ...original, name: '番映', short_name: '番映' })
  assert.match(readFileSync(join(cloud, 'index.html'), 'utf8'), /<title>番映<\/title>/)
  await checkRuleUpgrade()
  await checkApp()
  await checkDav(visit, cloud)
  for (const access of ['401', '403', 'html', 'offline', 'redirect']) {
    const { page, context } = await visit(cloud, { access })
    await page.getByText(/Mock login|暂时无法确认账号/).waitFor()
    assert.equal(await page.locator('.viewing-center').count(), 0)
    assert(!await page.locator('body').innerText().then((s) => s.includes('模拟影片')))
    await context.close()
  }
  for (const options of [{ privateMode: true }, { library: '{' }, { library: JSON.stringify({ ...mock, history: {}, items: {} }) }]) {
    const { page, context } = await visit(cloud, options)
    await page.waitForSelector('.viewing-center')
    assert.equal(await page.locator('.center-record').count(), 0)
    if (options.privateMode) assert.deepEqual(await text(page, '.center-stats dd'), ['—', '—', '1', '1'])
    else if (options.library === '{') {
      await page.locator('.viewing-center [role=alert]').waitFor()
      assert.deepEqual(await text(page, '.center-stats dd'), [])
      assert.equal(await page.evaluate(k => localStorage.getItem(k), libraryKey), '{')
    } else assert.deepEqual(await text(page, '.center-stats dd'), ['0', '0', '0', '0'])
    await context.close()
  }
  for (const dir of other) {
    assert.deepEqual(manifest(dir), original)
    const { page, state, context } = await visit(dir)
    await page.getByText('找不到这个页面').waitFor()
    assert.equal(await page.title(), '番映')
    assert.equal(await page.locator('[href="#/my"]').count(), 0)
    assert.equal(state.checks, 0)
    await context.close()
  }
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  console.log('PASS · cloud navigation, browser data, access checks, injection, privacy and build isolation')
} finally {
  await browser.close()
}
