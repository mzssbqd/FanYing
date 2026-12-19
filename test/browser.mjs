import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import {
  readFileSync,
  readdirSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  statSync,
  rmSync,
} from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { build } from 'vite'
import { chromium, webkit } from 'playwright'
import { pairing } from '../server/pairing.ts'
import { makeServer } from '../server/index.ts'
import { shareRule } from '../src/rules/engine.ts'

await build({ logLevel: 'error' })
for (const file of readdirSync('dist/assets').filter((f) => /\.(css|js)$/.test(f))) {
  const path = resolve('dist/assets', file)
  const decoded = gunzipSync(readFileSync(path + '.gz'))
  assert.ok(decoded.equals(readFileSync(path)), file + ' · compressed assets must match the final build')
}
const base = resolve(import.meta.dirname, '../.local')
mkdirSync(base, { recursive: true })
const work = mkdtempSync(resolve(base, 'browser-'))
const clip = resolve(work, 'test.mp4')
const origin = async (server) => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
const site = makeServer()
const app = await origin(site)
const control = createServer((req, res) => {
  if (req.url === '/no-access.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
    res.end(readFileSync(resolve(work, 'clip.m3u8')))
    return
  }
  res.setHeader('Access-Control-Allow-Origin', '*')
  const m = /^\/(test\.mp4|clip\.m3u8|clip\d+\.ts)$/.exec(req.url)
  if (!m) {
    res.writeHead(404)
    res.end()
    return
  }
  const file = resolve(work, m[1])
  const length = statSync(file).size
  const ext = file.split('.').at(-1)
  res.setHeader(
    'Content-Type',
    { m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', mp4: 'video/mp4' }[ext],
  )
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
  const start = Number(range?.[1]) || 0
  const end = range?.[2] ? Math.min(Number(range[2]), length - 1) : length - 1
  res.setHeader('Accept-Ranges', 'bytes')
  if (range) {
    res.statusCode = 206
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length)
  }
  res.setHeader('Content-Length', end - start + 1)
  createReadStream(file, { start, end }).pipe(res)
})
const media = await origin(control)
const subject = {
  id: 311,
  title: '千与千寻',
  original: '千と千尋の神隠し',
  date: '2001-07-20',
  cover: '',
  kind: '电影',
  eps: 2,
  tags: ['奇幻'],
  score: 8.5,
  summary: '测试资料',
}
const title = '我心里危险的东西'
const first = { ...subject, id: 394260, title, original: title, kind: 'TV', date: '2023-04-01' }
const second = { ...first, id: 441795, title: title + ' 第二季', date: '2024-01-06' }
const film = { ...first, id: 515869, title: '剧场版 ' + title, kind: '剧场版', date: '2026-02-13' }
const searchRequests = []
function searchFixture(query) {
  searchRequests.push(query)
  if (query.q === title && query.year === '2024') return { total: 1, items: [subject] }
  if (query.q === '我内心的糟糕念头 S2') return { total: 2, items: [subject, second] }
  if (query.q === title)
    return { total: 22, items: query.offset ? [second, film] : [subject, first, second] }
  return { total: 1, items: [subject] }
}
const rule = {
  name: '本机样例',
  api: '9',
  baseURL: 'https://video.example.org/',
  searchURL: 'https://video.example.org/search?q=@keyword',
  searchList: '//li',
  searchName: '//span',
  searchResult: '//a',
  chapterRoads: '//ul',
  chapterResult: '//a',
}
const episodeHTML = '<ul><li><a href="/play/1">第 1 集</a></li><li><a href="/play/2">第 2 集</a></li></ul>'
const pageHTML = (url) =>
  url.endsWith('/unresolved')
    ? '<div>播放器将在网页中加载</div>'
    : url.endsWith('/dynamic')
      ? '<ul><li><a href="/one">第 1 集</a></li><li><a href="/unresolved">第 2 集</a></li></ul>'
      : url.includes('/search')
        ? '<li><span>第一项</span><a href="/other"></a></li><li><span>匹配样例</span><a href="/show"></a></li><li><span>动态样例</span><a href="/dynamic"></a></li>'
        : url.includes('/play')
          ? '<video src="' + media + '/test.mp4"></video>'
          : episodeHTML
const apiRequests = []
let enableAsk = false
let hasKey = false
const askRequests = []
const writes = [],
  uploads = []
const devices = []
const nativeProgress = {
  op: 'upsertProgress',
  deviceId: 'mac',
  seq: 1,
  updatedAt: 101,
  eventId: 'mac:1',
  bangumiItem: { name: '测试动画', id: 99 },
  episode: 6,
  progressMs: 7362,
  road: 1,
  adapterName: '播放源',
}
function fakeDAV(data) {
  if (data.op === 'read' || data.op === 'snapshot') return { missing: true }
  if (data.op === 'write') return { ok: true }
  if (!['changes', 'shield'].includes(data.op)) return { error: 'invalid operation' }
  const log = data.op === 'changes'
  const file = log ? 'device-1.jsonl' : 'a'.repeat(32) + '.json'
  if (!data.file)
    return {
      text:
        '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/folder/</D:href></D:response><D:response><D:href>/folder/secret.tmp</D:href></D:response><D:response><D:href>/folder/' +
        file +
        '</D:href></D:response><D:response><D:href>/folder/' +
        file +
        '</D:href></D:response></D:multistatus>',
    }
  devices.push(data.file)
  return {
    text: JSON.stringify(
      log
        ? nativeProgress
        : { version: 1, entries: [{ updatedAt: 1, deviceId: 'a', rule: '过滤示例', deleted: false }] },
    ),
  }
}
let dailyFixture
const [serve] = site.listeners('request')
site.removeListener('request', serve)
site.on('request', async (req, res) => {
  if (!req.url.startsWith('/api/')) return serve(req, res)
  const action = req.url.slice(5)
  apiRequests.push(action)
  let raw = ''
  try {
    for await (const chunk of req) raw += chunk
  } catch (error) {
    // A navigation can cancel the previous page's outstanding POST mid-body.
    if (req.aborted && error.code === 'ECONNRESET') return
    throw error
  }
  const data = JSON.parse(raw)
  if (action === 'ask' && data.op) {
    if (data.op === 'test') {
      assert.equal(data.baseURL, 'https://models.example.org/v1')
      assert.equal(data.model, 'example/model')
      assert.ok(data.key)
      return res.end('{"elapsed":120}')
    }
    if (data.op === 'save') hasKey = !!data.key
    if (data.op === 'delete') hasKey = false
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ configured: hasKey, model: 'example/model', baseURL: 'https://models.example.org/v1' }))
  }
  if (action === 'ask') askRequests.push(data)
  if (action === 'webdav' && data.op === 'write') uploads.push(data)
  if (action === 'bgm-sync' && data.operation === 'push') writes.push(data)

  const values = {
    webdav: action === 'webdav' ? fakeDAV(data) : undefined,
    'bgm-sync': { name: '本机测试', items: [], total: 0 },
    calendar: [[], [], [], [], [], [], []],
    trending: [subject],
    daily: action === 'daily' && dailyFixture ? dailyFixture(data) : [],
    catalog: [],
    detail: subject,
    relations: [],
    search: action === 'search' ? searchFixture(data) : undefined,
    capabilities: { danmaku: false, ai: enableAsk },
    ask: data.question === title
      ? { reply: '可以按季顺着看。', items: [{ show: first, source: first, evidence: 'E1' }], series: {
        main: [{ show: first, season: 1 }, { show: second, season: 2 },
          { show: { ...second, id: 999999, title: title + ' 第三季', date: '', eps: 0 }, season: 3 }],
        extras: [{ ...first, id: 1000000, kind: '剧场版', title: '剧场版 ' + title }], seasonCount: 3,
      } }
      : { display: 'text', reply: '这一季更细腻。', items: [{ show: second, source: second, evidence: 'E1' }] },
    episodes: { total: 1, data: [{ id: 1, name: '测试', sort: 1, comment: 0 }] },
    comments: [
      {
        id: 7,
        user: { nickname: '读者' },
        content:
          '[b]短评[/b] [mask]隐藏剧情[/mask] [url=javascript:alert(1)]无效链接[/url] [url=https://example.org]链接[/url]',
      },
    ],
    document: { url: data.url, content: pageHTML(String(data.url)), mime: 'text/html' },
  }
  res.setHeader('Content-Type', 'application/json')
  if (!Object.hasOwn(values, action)) res.statusCode = 404
  res.end(JSON.stringify(values[action] ?? { error: '未设置测试数据 ' + action }))
})
async function pick(page, label, name) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name, exact: true }).click()
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const status = async (text) => console.log('✓ ' + text)
const waitVideo = (p) =>
  p.waitForFunction(() => {
    const v = document.querySelector('video')
    return v?.readyState >= 2 && v.videoWidth === 640 && v.duration > 20
  })
const ready = async (page) => {
  await waitVideo(page)
  await page.evaluate(async () => {
    const v = document.querySelector('video')
    v.muted = true
    await v.play()
  })
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.1)
  await page.evaluate(() => document.querySelector('video').pause())
}
const seek = (p, t) =>
  p
    .evaluate((time) => {
      const v = document.querySelector('video')
      v.currentTime = time
    }, t)
    .then(() =>
      p.waitForFunction(
        (t) =>
          Math.abs(document.querySelector('video').currentTime - t) < 0.25 &&
          !document.querySelector('video').seeking,
        t,
      ),
    )
const visible = async (p, selector) => p.locator(selector).first().waitFor({ state: 'visible' })
async function prepare(browser, viewport) {
  const phone = viewport.width < 520
  const ctx = await browser.newContext({
    viewport,
    hasTouch: phone,
    isMobile: phone,
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('kazumi:prefs'))
      localStorage.setItem('kazumi:prefs', JSON.stringify({ cacheCovers: false }))
  })
  const page = await ctx.newPage()
  const errors = [],
    api = apiRequests,
    network = []
  page.setDefaultTimeout(9500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => network.push(r.url()))
  await ctx.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === media) return route.continue()
    if (url.origin !== app) return route.abort()
    return route.continue()
  })
  const go = async (route) => {
    await page.goto(app + '/#/' + route, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction((r) => location.hash === '#/' + r, route)
  }
  return { page, ctx, errors, api, go, network }
}
async function localVideo(t) {
  const { page, go } = t
  await go('play/311')
  await page.locator('.manual input[type=file]').setInputFiles(clip)
  await ready(page)
}
async function room(t, nick) {
  const { page } = t
  await button(page, '一起看').click()
  await page.getByLabel('昵称').fill(nick)
  await page.getByLabel('房间名').fill('测试房间')
  await button(page, '加入房间').click()
  await visible(page, '.party-log')
}
async function compose(page, text) {
  await page.locator('.media-toolbar').getByRole('button', { name: /^弹幕/ }).click()
  await button(page, '写弹幕').click()
  assert(await button(page, '仅自己可见').isDisabled())
  await page.getByLabel('弹幕内容').fill(text)
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
}
async function testNotes(t) {
  const { page } = t
  await localVideo(t)
  const video = page.locator('video')
  await compose(page, '我已暂停')
  assert.equal(await button(page, '发到房间').count(), 0)
  await button(page, '仅自己可见').click()
  await page.locator('.live-note', { hasText: '我已暂停' }).waitFor()
  assert(await video.evaluate((v) => v.paused))
  await video.evaluate((v) => v.play())
  await compose(page, '只在画面显示')
  assert(await video.evaluate((v) => v.paused))
  await page.getByLabel('弹幕内容').press('Enter')
  await page.locator('.live-note', { hasText: '只在画面显示' }).waitFor()
  await page.waitForFunction(() => !document.querySelector('video').paused)
  assert(!(await page.evaluate(() => JSON.stringify(localStorage).includes('只在画面显示'))))
  assert(!t.network.some((url) => url.includes('/api/danmaku')))
  await status('个人弹幕只在画面显示、编辑暂停与按原状态恢复')
}
async function testRoom(a, b) {
  await localVideo(a)
  await localVideo(b)
  await room(a, '甲')
  await room(b, '乙')
  await a.page.getByText('2 人', { exact: false }).first().waitFor()
  await a.page.getByLabel('房间消息').fill('一起看测试')
  await button(a.page, '发送').click()
  await b.page
    .locator('.party-log')
    .getByText(/一起看测试/)
    .waitFor()
  for (const t of [a, b]) await button(t.page, '关闭').click()
  await compose(b.page, '仅乙可见')
  await button(b.page, '仅自己可见').click()
  await b.page.locator('.live-note', { hasText: '仅乙可见' }).waitFor()
  await seek(a.page, 9)
  await b.page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 9) < 0.4)
  await a.page.evaluate(() => document.querySelector('video').play())
  await b.page.waitForFunction(() => !document.querySelector('video').paused)
  await b.page.waitForTimeout(550)
  await compose(a.page, '一起看弹幕')
  assert(!(await a.page.locator('video').evaluate((v) => v.paused)))
  await button(a.page, '发到房间').click()
  await b.page.locator('.live-note', { hasText: '一起看弹幕' }).waitFor()
  assert(!(await b.page.locator('video').evaluate((v) => v.paused)))
  await b.page.evaluate(() => document.querySelector('video').pause())
  await a.page.waitForFunction(() => document.querySelector('video').paused)
  await button(a.page, '一起看').click()
  assert(!(await a.page.locator('.party-log').innerText()).includes('仅乙可见'))
  assert((await a.page.locator('.party-log').innerText()).includes('一起看弹幕'))
  assert.deepEqual(a.errors, [])
  assert.deepEqual(b.errors, [])
  await status('双浏览器房间、聊天、定位、播放、暂停')
}

async function testDaily({ page, go }) {
  const day = 86400000
  const midnight = Date.parse('2026-05-10T16:00:00Z')
  await page.clock.install({ time: midnight - 50000 })
  const banner = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 1920
    c.height = 1080
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#eee'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#333'
    for (let x = 30; x < c.width; x += 60) ctx.fillRect(x, 200, 20, 660)
    return c.toDataURL()
  })
  const requests = []
  dailyFixture = body => {
    assert.deepEqual(Object.keys(body), ['day'])
    requests.push(body.day)
    const rows = Array.from({ length: 14 }, (_, i) => ({
      show: { id: 880000 + i, date: '2026-05-01', title: '测试每日精选的长标题和手机布局第' + i + '部',
        original: '', cover: '', kind: 'TV', eps: 12, score: 8.1, tags: ['机战'], summary: '这是一段剧情简介。'.repeat(30) },
      image: banner, section: ['当季焦点', '近期佳作', '经典必看', '猜你喜欢', '遗珠推荐'][i % 5],
    }))
    return rows
  }
  await go('home')
  const selected = () => page.locator('.marks button').evaluateAll(list => list.map(b => b.getAttribute('aria-label')))
  await page.locator('.lead h1.long').waitFor()
  const ids = await selected()
  assert.equal(ids.length, 5)
  assert.equal(new Set(ids).size, 5)
  assert.match(await page.locator('.scene').getAttribute('href'), /^#\/show\/88/)
  assert.equal(await page.locator('.lead .primary').getAttribute('href'),
    (await page.locator('.scene').getAttribute('href')).replace('show', 'play'))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width)
  await page.locator('.marks button').nth(1).click()
  await page.locator('.marks button[aria-current=true]').filter({ hasText: '02' }).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.lead h1.long').waitFor()
  assert.deepEqual(await selected(), ids)
  await page.clock.fastForward(60000)
  await page.waitForFunction(prev => !prev.includes(document.querySelector('.marks button')?.getAttribute('aria-label')), ids)
  assert.equal(requests.at(-1), Math.floor((midnight + 8 * 3600000) / day))
  assert.equal(requests.at(-1) - requests[0], 1)
  dailyFixture = undefined
  await status('每日精选 · 长标题、播放入口、刷新和北京时间跨天')
}

async function testLayout(t) {
  const { go, page } = t
  const sizes = [
    [320, 640],
    [390, 844],
    [844, 390],
    [768, 1024],
    [1024, 768],
    [1440, 900],
  ]
  for (const route of [
    'home',
    'shelf',
    'search',
    'calendar',
    'show/311',
    'play/311',
    'rules',
    'history',
    'downloads',
    'settings?tab=sync',
  ]) {
    await go(route)
    await page.waitForFunction(
      () => document.querySelector('main h1') && !document.querySelector('main [role=status]:not(:empty)'),
    )
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      const result = await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        return {
          overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
          phone: !!document.querySelector('.bottom-nav')?.offsetWidth,
          wide: !!document.querySelector('.desktop-nav')?.offsetWidth,
        }
      })
      assert.equal(result.overflow, 0, route + ' at ' + width)
      if (route !== 'play/311') {
        if (width <= 390) assert(result.phone && !result.wide)
        if (width >= 1024) assert(!result.phone && result.wide)
      }
    }
  }
  await status('十个页面在手机、小屏横屏、平板与桌面间切换，无整页横向溢出')
}
async function testSearchScroll({ page, go }) {
  await go('shelf')
  await visible(page, '.shelf-item')
  const field = page.locator('.quick-search input')
  const position = () => page.evaluate(() => window.scrollY)
  await page.evaluate(() => window.scrollTo(0, 700))
  await page.waitForFunction(() => window.scrollY === 700)
  for (const shortcut of [false, true]) {
    if (shortcut) await page.keyboard.press('/')
    else {
      const box = await field.boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    assert(await field.evaluate(el => el === document.activeElement))
    await page.keyboard.type('film', { delay: 30 })
    await page.keyboard.insertText('千寻')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await position(), 700)
    await field.blur()
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop), '0px')
  }
  await status('点击或按 / 聚焦顶部搜索框并连续输入时，页面保持原位')
}
async function testAsk({ page, go }) {
  async function checkPrompts(panel) {
    const prompts = panel.locator('.ask-prompts')
    await prompts.waitFor()
    const row = await prompts.boundingBox()
    const form = await panel.locator('.ask-compose form').boundingBox()
    assert.ok(row.y + row.height <= form.y && Math.abs(row.x - form.x) < 1)
    assert.ok(Math.abs(row.width - form.width) < 1)
  }
  enableAsk = true
  hasKey = false
  askRequests.length = 0
  try {
    await go('home')
    await page.locator('.ask-home').click()
    await page.locator('.ask-setup a').click()
    const secret = 'sk-' + 'fixture'.repeat(4)
    const input = page.locator('#ai-key')
    await input.fill(secret)
    await button(page, '测试连接').click()
    await page.getByText(/连接成功.*120 ms/).waitFor()
    assert.equal(hasKey, false)
    await button(page, '保存设置').click()
    await button(page, '移除配置').waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await page.evaluate(key => JSON.stringify([localStorage, sessionStorage]).includes(key), secret), false)
    await page.locator('.ai-controls a').click()
    await page.locator('.ask-intro').waitFor()
    assert.equal(askRequests.length, 0)
    const room = page.locator('.ask-room')
    await room.locator('input').fill(title)
    await room.locator('input').press('Enter')
    await checkPrompts(room)
    askRequests.length = 0
    await go('search')
    const field = page.locator('#query')
    const toggle = page.getByRole('switch', { name: 'AI 检索' })
    await field.fill(title)
    await toggle.click()
    await field.press('Enter')
    const panel = page.locator('.ask-inline')
    const series = page.locator('.series-feature')
    const guide = panel.locator('.ask-series')
    await guide.waitFor()
    await checkPrompts(panel)
    assert.match(await guide.locator('header').innerText(), /正篇 3 季.*已开播 2 季/)
    assert.deepEqual(await guide.locator(':scope > .ask-season-grid .ask-name').evaluateAll(
      list => list.map(a => a.hash)), ['#/show/' + first.id, '#/show/' + second.id, '#/show/999999'])
    assert.equal(await guide.locator('a[href^="#/play/"]').count(), 3)
    assert.equal(await guide.locator('a[href="#/play/999999"]').count(), 0)
    assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await series.waitFor()
    assert.equal(askRequests.length, 1)
    assert.equal(askRequests[0].question, title)
    assert.ok(await page.evaluate(() => document.querySelector('.ask-inline').getBoundingClientRect().bottom <=
      document.querySelector('.series-feature').getBoundingClientRect().top))
    await series.locator('.season-links button').last().click()
    await button(page, '加载更多').click()
    const original = await series.locator('h2 a').textContent()
    await panel.locator('input').fill('第二季好看吗？')
    await panel.locator('input').press('Enter')
    const reply = panel.locator('.ask-reply').nth(1)
    await reply.getByText('这一季更细腻。').waitFor()
    assert.equal(await reply.locator('a, details, .ask-cards, .ask-series').count(), 0)
    assert.equal(askRequests[1].history[0].items[0].id, second.id)
    assert.equal(await series.locator('h2 a').textContent(), original)
    await panel.locator('header button').click()
    await toggle.click()
    assert.equal(await panel.count(), 0)
    assert.deepEqual(await page.locator('.search-page .poster h3').allTextContents(), [subject.title])
    await field.fill('冰菓')
    await field.press('Enter')
    await page.waitForFunction(() => location.hash.includes(encodeURIComponent('冰菓')))
    assert.equal(askRequests.length, 2)
    await status('AI 栏追问、折叠和关闭保留系列整理、手动选季和展开结果，普通搜索不调用模型')
  } finally {
    enableAsk = false
  }
}
async function testSearchResults({ page, go }) {
  searchRequests.length = 0
  const requests = searchRequests
  await go('search?q=' + encodeURIComponent('我内心的糟糕念头 S2'))
  const links = page.locator('.season-links button')
  await links.first().waitFor()
  assert.equal(requests[0].q, title)
  assert.equal(requests[0].limit, 20)
  const feature = page.locator('.series-feature')
  async function checkSeason(show) {
    assert.equal(await feature.locator('.season-links [aria-pressed="true"]').getAttribute('title'), show.title)
    assert.equal(await feature.locator('h2 a').textContent(), show.title)
    assert.equal(await feature.locator('.series-art').getAttribute('href'), '#/show/' + show.id)
    assert.equal(await feature.locator('.hero-controls .primary').getAttribute('href'), '#/play/' + show.id)
    assert.equal(await feature.locator('.hero-controls .secondary').getAttribute('href'), '#/show/' + show.id)
    assert((await feature.locator('.heart').getAttribute('aria-label')).startsWith(show.title + ' · '))
  }
  await checkSeason(second)
  assert.equal(await feature.locator('.season-cover').count(), 2)
  await feature.locator('.season-cover.left button').click({ position: { x: 12, y: 52 } })
  await checkSeason(first)
  await links.last().click()
  await checkSeason(second)
  const posters = page.locator('.search-page .poster h3')
  assert.equal(await posters.count(), 0)
  assert.equal(await page.getByRole('group', { name: '匹配范围' }).count(), 0)
  assert.equal(await button(page, '按原词搜索').count(), 0)
  assert.equal(requests.length, 1)
  await button(page, '加载更多').click()
  assert.deepEqual(await posters.allTextContents(), [subject.title])
  assert.equal(requests.length, 1)
  await button(page, '加载更多').click()
  await page.locator('.poster a[href="#/show/515869"]').waitFor()
  assert.equal(requests.at(-1).offset, 20)
  assert.deepEqual(await posters.allTextContents(), [film.title, subject.title])
  assert.equal(await button(page, '加载更多').count(), 0)
  await pick(page, '番剧排序', '已加载 · 最早')
  assert.deepEqual(await posters.allTextContents(), [film.title, subject.title])
  await pick(page, '作品类型', '剧场版')
  assert.deepEqual(await posters.allTextContents(), [film.title])
  assert.equal(await feature.count(), 0)
  await button(page, '重置筛选').click()
  await links.first().click()
  await feature.locator('.hero-controls .secondary').click()
  await page.waitForFunction(() => location.hash === '#/show/394260')
  await page.goBack()
  await page.locator('.poster a[href="#/show/515869"]').waitFor()
  assert.deepEqual(await posters.allTextContents(), [film.title, subject.title])
  await checkSeason(first)
  await button(page, '筛选').click()
  await pick(page, '最低分', '8')
  await pick(page, '最高分', '6')
  await page.waitForFunction(() => document.querySelector('[aria-label="最低分"]').textContent === '不限')
  await page.locator('.season-links').waitFor()
  assert.equal(requests.at(-1).maxScore, '6')
  assert(!requests.at(-1).minScore)
  assert.equal(await posters.count(), 0)
  await pick(page, '年份', '2024')
  await links.first().waitFor({ state: 'detached' })
  await page.locator('.search-page .poster a[href="#/show/441795"]').waitFor()
  assert.deepEqual(requests.slice(-2).map(r => r.q), [title, '我内心的糟糕念头 S2'])
  assert.deepEqual(await posters.allTextContents(), [second.title])
  const count = requests.length
  await button(page, '加载更多').click()
  assert.deepEqual(await posters.allTextContents(), [second.title, subject.title])
  assert.equal(requests.length, count)
  assert.equal(await button(page, '加载更多').count(), 0)
  await go('search?q=unmatched')
  await page.getByRole('heading', { name: '“unmatched”的搜索结果' }).waitFor()
  await page.locator('.search-page .poster a[href="#/show/311"]').waitFor()
  assert.deepEqual(await posters.allTextContents(), [subject.title])
  await status('系列切季、片名优先、展开后分页、筛选与返回、别名无匹配时自动补查')
}
async function testShelf(t) {
  const { page, go } = t
  await go('shelf')
  await visible(page, '.shelf-item')
  assert.equal(await page.locator('.shelf-item').count(), 19)
  await button(page, '千与千寻 · 看过').click()
  await button(page, '千与千寻 · 喜欢').click()
  await button(page, '千与千寻 · 追番与笔记').click()
  await pick(page, '追番状态', '在看')
  await page.getByLabel('短评').fill('海上列车')
  await button(page, '9 分').click()
  await button(page, '保存').click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(page, '千与千寻 · 取消喜欢').waitFor()
  assert.equal(await button(page, '千与千寻 · 看过').getAttribute('aria-pressed'), 'true')
  const item = await page.evaluate(() => JSON.parse(localStorage.getItem('kazumi:library')).items[311])
  assert.deepEqual([item.note, item.status, item.rating], ['海上列车', '在看', 9])
  const link = page.locator('.thumb[aria-label="千与千寻"]')
  await link.scrollIntoViewIfNeeded()
  const pos = await page.evaluate(() => scrollY)
  await link.click()
  await page.locator('h1').filter({ hasText: '千与千寻' }).waitFor()
  await button(page, '返回').click()
  await page.waitForFunction((pos) => Math.abs(scrollY - pos) < 4, pos)
  await button(page, '喜欢').click()
  assert.equal(await page.locator('.shelf-item').count(), 1)
  if (await button(page, '搜索清单').isVisible()) await button(page, '搜索清单').click()
  await page.getByPlaceholder('片名或简称').fill('千寻')
  await link.click()
  await visible(page, '.detail h1')
  await page.goBack()
  await link.waitFor()
  assert.equal(await button(page, '喜欢').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByPlaceholder('片名或简称').inputValue(), '千寻')
  await go('search')
  await page.getByRole('heading', { name: '搜索番剧', exact: true }).waitFor()
  const search = page.getByRole('searchbox', { name: '搜索番剧' })
  await search.fill('千与千寻')
  await search.press('Enter')
  await page.getByRole('heading', { name: '“千与千寻”的搜索结果' }).waitFor()
  await page.waitForFunction(() => !document.querySelector('main [role="status"]'))
  await page.locator('.poster a[href="#/show/311"]').first().waitFor()
  assert.equal(await page.locator('.poster').count(), 1)
  await go('search?trace=1')
  await page.locator('dialog').filter({ hasText: '以图搜番' }).waitFor()
  await button(page, '关闭').click()
  await go('settings')
  const theme = page.getByRole('combobox', { name: '主题', exact: true })
  await theme.click()
  const menu = page.getByRole('listbox', { name: '主题' })
  await menu.waitFor()
  // A queued scroll notification from before the click must not close the new menu.
  await page.evaluate(() => document.dispatchEvent(new Event('scroll')))
  assert(await menu.isVisible())
  await page.evaluate(() => window.scrollBy(0, 24))
  await menu.waitFor({ state: 'hidden' })
  await pick(page, '主题', '深色')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(24, 24, 27)',
  )
  await button(page, '简约直角').click()
  assert.equal(await page.locator('html').getAttribute('data-appearance'), 'minimal')
  await button(page, '柔和圆角').click()
  await button(page, '薄荷').click()
  await pick(page, '主题', '浅色')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(252, 251, 247)',
  )
  assert.equal(await button(page, '柔和圆角').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(page, '薄荷').getAttribute('aria-pressed'), 'true')
  await page.getByRole('link', { name: '缓存与隐私' }).click()
  await page.getByRole('switch', { name: /^无痕观看/ }).check()
  await go('search?q=private')
  await page.waitForFunction(() => document.querySelector('#query')?.value === 'private')
  await localVideo(t)
  await seek(page, 6)
  await checkProgressColor(page, '#79d2b6')
  await go('shelf')
  await link.waitFor()
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('kazumi:search'))), [
    '千与千寻',
  ])
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('kazumi:library')).history),
    {},
  )
  await status('清单、追番笔记、返回定位、筛选、搜索去重、主题与无痕观看')
}

async function testSync(t) {
  const { page, go } = t
  writes.length = 0
  uploads.length = 0
  const demo = 'fake-secret-for-testing'
  await go('settings?tab=sync')
  const selections = { selections: [{ id: 'a161', watched: true, favorite: true }] }
  await page.getByLabel('导入备份').setInputFiles({
    name: 'selections.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(selections)),
  })
  await button(page, '合并到本地').click()
  await page.getByLabel('目录地址').fill('https://dav.example.org/test')
  await page.getByLabel('用户名').fill('local')
  await page.getByLabel('应用密码').fill(demo)
  await button(page, '读取远程备份').click()
  await button(page, '创建远程备份').waitFor()
  assert.equal(uploads.length, 0)
  await button(page, '创建远程备份').click()
  await page.getByText('已合并并同步至 WebDAV').waitFor()
  assert(uploads[0].data.items[311].favorite && uploads[0].data.items[311].watched)
  assert(uploads[0].newFile)
  await page.getByLabel('Bangumi 个人令牌').fill(demo)
  await button(page, '读取收藏').click()
  await button(page, '开启本次自动同步').click()
  await button(page.getByRole('dialog', { name: '开启自动同步' }), '开启自动同步').click()
  await button(page, '停止自动同步').waitFor()
  assert.equal(writes.length, 0)
  await go('show/311')
  await button(page, '千与千寻 · 取消喜欢').click()
  await button(page, '加入追番').click()
  await page.locator('dialog').getByRole('button', { name: '想看' }).click()
  await page.getByText('已同步至 Bangumi · 想看').waitFor()
  assert.deepEqual(writes, [{ token: demo, operation: 'push', id: 311, type: 1 }])
  assert(
    !(await page.evaluate(
      (s) => [localStorage, sessionStorage].some((d) => JSON.stringify(d).includes(s)),
      demo,
    )),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(page, '追番状态 · 想看').click()
  await page.locator('dialog').getByRole('button', { name: '在看' }).click()
  await go('settings?tab=sync')
  await button(page, '读取收藏').waitFor()
  assert.equal(writes.length, 1)
  await status('原清单导入、WebDAV 模拟写入、Bangumi 显式同步与凭据不落盘')
}

async function testOriginal(t) {
  const { page, go } = t
  devices.length = 0
  uploads.length = 0
  await go('settings?tab=sync')
  await pick(page, '同步文件', '原版 Kazumi · 只读')
  await page.getByLabel('目录地址').fill('https://dav.example.org/test')
  await page.getByLabel('用户名').fill('account')
  await page.getByLabel('应用密码').fill('native-credential')
  await page.getByRole('checkbox', { name: '弹幕屏蔽词' }).check()
  await button(page, '读取原版备份').click()
  await page
    .locator('dialog')
    .getByText(/1 条分集进度，1 个屏蔽词/)
    .waitFor()
  assert.equal(await button(page, '合并并上传').count(), 0)
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('kazumi:library')))
  assert.equal(await read(), null)
  await button(page, '只合并到本地').click()
  await page.getByText('已合并到本地', { exact: true }).waitFor()
  assert.deepEqual(devices, ['device-1.jsonl', 'a'.repeat(32) + '.json'])
  const data = await read()
  assert.equal(data.shield.text, '过滤示例')
  assert.equal(Object.values(data.history)[0].seconds, 7.362)
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('native-credential')), false)
  assert.equal(uploads.length, 0)
  await page.getByLabel('导入备份').setInputFiles([
    {
      name: 'snapshot.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"schemaVersion":1,"histories":[]}'),
    },
    {
      name: 'mobile.jsonl',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ ...nativeProgress, episode: 8, updatedAt: 123, eventId: 'phone:1' }),
      ),
    },
  ])
  await button(page, '合并到本地').click()
  assert.equal(Object.keys((await read()).history).length, 2)
  await status('原版 WebDAV 的增量记录与屏蔽词只读合并、快照和本地 JSONL 同时导入')
}
async function testPresetSources({ page, go }) {
  await go('home')
  await page.locator('.top').waitFor()
  assert.deepEqual(await page.locator('.desktop-nav a').allTextContents(), ['发现', '时间表', '我的番单'])
  const menu = button(page, '更多菜单')
  if (await menu.isVisible()) await menu.click()
  assert.equal(await page.locator('a[href^="#/rules"], a[href="#/settings?tab=rules"]').count(), 0)
  await page.getByRole('link', { name: '设置', exact: true }).click()
  const settings = page.getByRole('navigation', { name: '设置分类' })
  const sources = settings.getByRole('link', { name: '视频源', exact: true })
  await sources.click()
  await page.getByRole('heading', { name: '视频源', exact: true }).waitFor()
  assert.equal(await sources.getAttribute('aria-current'), 'page')
  const switches = page.getByRole('switch')
  assert.equal(await switches.count(), 0)
  await page.evaluate(r => localStorage.setItem('kazumi:rules', JSON.stringify([r])), rule)
  await page.reload()
  await switches.first().click()
  await page.reload()
  await switches.first().waitFor()
  assert.equal(await switches.first().getAttribute('aria-checked'), 'false')
  await button(page, rule.name + ' 操作').click()
  await button(page, '删除').click()
  await button(page.getByRole('dialog', { name: '删除规则' }), '删除规则').click()
  await page.reload()
  await page.getByRole('heading', { name: '视频源', exact: true }).waitFor()
  assert.equal(await switches.count(), 0)
  await page.evaluate(() => {
    localStorage.setItem('kazumi:rules', '{invalid')
    localStorage.removeItem('kazumi:rules-seeded')
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByText('无法读取 kazumi:rules', { exact: false }).waitFor()
  assert.deepEqual(
    await page.evaluate(() => [
      localStorage.getItem('kazumi:rules'),
      localStorage.getItem('kazumi:rules-seeded'),
    ]),
    ['{invalid', null],
  )
  await status('首页隐藏视频源、从设置管理规则、初始为空、停用与删除保留、损坏数据保护')
}
async function testSource(t) {
  const { page, go, api } = t
  await go('rules')
  await button(page, '导入').click()
  await page.getByPlaceholder('粘贴规则或链接').fill(shareRule(rule))
  await button(page, '检查规则').click()
  await button(page, '导入 1 条').click()
  await go('play/311?ep=1')
  await button(page, '动态样例').click()
  const fallback = page.locator('.stage-error')
  await fallback.waitFor()
  assert.match(await fallback.innerText(), /本机样例 · 线路 1/)
  assert.equal(
    await fallback.getByRole('link', { name: '打开来源页' }).getAttribute('href'),
    'https://video.example.org/unresolved',
  )
  await fallback.getByRole('button', { name: '换源' }).click()
  await button(page, '匹配样例').click()
  await ready(page)
  assert.equal(await page.locator('.chapter-list [aria-pressed=true]').innerText(), '第 2 集')
  await button(page, '上一集').click()
  await page.locator('.chapter-list [aria-pressed=true]').filter({ hasText: '第 1 集' }).waitFor()
  await ready(page)
  await seek(page, 12)
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('kazumi:library')).history).some(
      (v) => v.seconds >= 11.9,
    ),
  )
  await go('history')
  await page.getByTitle('继续观看').first().click()
  await waitVideo(page)
  await page.waitForFunction(() => document.querySelector('video').currentTime >= 11.9)
  await page.locator('video').evaluate((v) => {
    v.currentTime = v.duration - 0.35
    v.muted = true
    return v.play()
  })
  await page.locator('.chapter-list [aria-pressed=true]').filter({ hasText: '第 2 集' }).waitFor()
  await waitVideo(page)
  assert(!api.includes('stream'))
  assert(api.filter((k) => k === 'document').length >= 5)
  await go('show/311')
  await button(page, '短评').click()
  await button(page, '点击查看隐藏内容').click()
  await page.getByText('隐藏剧情', { exact: false }).waitFor()
  assert.equal(await page.locator('.reply a').count(), 1)
  assert.equal(await page.locator('.reply a').getAttribute('href'), 'https://example.org/')
  await button(page, '剧集').click()
  await pick(page, '剧集类型', '特别篇')
  await page.locator('.episode-row a[href*="type=1"]').click()
  await button(page, '匹配样例').click()
  await page.locator('dialog').filter({ hasText: '匹配特别篇' }).waitFor()
  assert(!(await page.locator('video').evaluate((v) => v.currentSrc)))
  await page.locator('dialog .chapter-list button').nth(1).click()
  await ready(page)
  await seek(page, 3)
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('kazumi:library')).history).some(
      (v) => v.entry.special?.id === 1 && v.entry.episode === 1,
    ),
  )

  // A rule can be searched directly from Open without a Bangumi subject.
  await go('open')
  await page.getByLabel('视频源关键词').fill('独立来源')
  await button(page, '搜索视频源').click()
  await button(page, '匹配样例').click()
  await ready(page)
  await seek(page, 7)
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('kazumi:library')).history).some(
      (v) => v.show.id < 0 && v.show.title === '匹配样例' && v.seconds >= 6.9,
    ),
  )
  await go('history')
  await page.getByTitle('继续观看').first().click()
  await waitVideo(page)
  await page.waitForFunction(() => document.querySelector('video').currentTime >= 6.9)

  await status('规则、分集直连、续播与自动连播、短评防剧透、特别篇手动映射')
}
async function addTracks(page) {
  await button(page, '字幕').click()
  await page.getByLabel('导入字幕').setInputFiles({
    name: 'caption.srt',
    mimeType: 'text/plain',
    buffer: Buffer.from('1\n00:00:00,100 --> 00:00:09,000\n字幕测试\n'),
  })
  await page.getByText('1 条', { exact: true }).waitFor()
  await button(page, '关闭').click()
  await page.locator('.caption').filter({ hasText: '字幕测试' }).waitFor()
  await button(page, '弹幕').click()
  await page.getByLabel('导入弹幕').setInputFiles({
    name: 'bullet.xml',
    mimeType: 'text/xml',
    buffer: Buffer.from(
      '<i><d p="3,1,25,16777215,0,0,0,0">测试弹幕</d><d p="2,5,25,16777215,0,0,0,0">顶部弹幕</d></i>',
    ),
  })
  await page.getByText('2 条', { exact: true }).waitFor()
  await button(page, '关闭').click()
  await page.waitForFunction(() => {
    const el = document.querySelector('canvas.barrage')
    return el
      .getContext('2d')
      .getImageData(0, 0, el.width, el.height)
      .data.some((n) => n > 0)
  })
}

async function testTimelineOptions(t) {
  const { page, go } = t
  await localVideo(t)
  await button(page, '弹幕').click()
  await page.getByLabel('导入弹幕').setInputFiles({
    name: 'timeline.xml',
    mimeType: 'text/xml',
    buffer: Buffer.from('<i>' + Array.from({ length: 24 }, (_, i) =>
      '<d p="' + i + ',1,25,16777215,0,0,0,0">测试' + i + '</d>').join('') + '</i>'),
  })
  await page.getByText('24 条', { exact: true }).waitFor()
  await button(page, '关闭').click()
  await page.locator('.dan-curve').waitFor()
  assert.equal(await page.locator('.media-toolbar').getByText(/高能|预览图/).count(), 0)
  const heat = page.getByRole('switch', { name: /高能进度条/ })
  const preview = page.getByRole('switch', { name: /进度条预览图/ })
  const slider = page.getByRole('slider', { name: '播放进度' })
  await button(page, '播放设置').click()
  for (const control of ['截图', '画中画', '恢复原速、原画与完整片头片尾']) {
    assert(await button(page.getByRole('dialog', { name: '播放设置' }), control).evaluate(el => {
      const style = getComputedStyle(el)
      return style.boxShadow === 'none' && parseFloat(style.borderWidth) > 0 &&
        style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        el.getBoundingClientRect().height >= 36
    }), control + ' 应在未悬停时显示按钮边框和底色')
  }
  assert(await heat.isChecked() && await preview.isChecked())
  await preview.uncheck()
  await button(page, '关闭').click()
  await slider.hover()
  await page.locator('.seek-preview span').waitFor()
  await page.waitForTimeout(450)
  assert.equal(await page.locator('.seek-preview img').count(), 0)
  assert(await page.locator('.dan-curve').isVisible())
  await button(page, '播放设置').click()
  await heat.uncheck()
  await preview.check()
  await button(page, '关闭').click()
  assert.equal(await page.locator('.dan-curve').count(), 0)
  await slider.hover()
  await page.locator('.seek-preview img').waitFor()
  await go('settings?tab=player')
  await page.reload({ waitUntil: 'domcontentloaded' })
  assert(!await heat.isChecked() && await preview.isChecked())
  await status('高能进度条与预览图独立切换、时间提示和偏好持久化')
}

async function checkProgressColor(page, color) {
  const slider = page.getByRole('slider', { name: '播放进度' })
  const [thumb, fill] = await slider.evaluate(el => {
    const css = getComputedStyle(el)
    return ['--knob-art', '--slider-fill'].map(key => css.getPropertyValue(key).trim())
  })
  assert.equal(thumb, color)
  assert(fill.includes(color))
}

async function testPlayerReturn({ page, go }) {
  await go('play/311?ep=0')
  const files = ['first.mp4', 'second.mp4'].map(name => ({ name, mimeType: 'video/mp4', buffer: readFileSync(clip) }))
  await page.locator('.manual input[type=file]').setInputFiles(files)
  await ready(page)
  const bar = page.locator('.control-line')
  const bottomNext = button(bar, '下一集')
  const centerNext = button(page.locator('.transport'), '下一集')
  const compact = await page.locator('.stage').evaluate(el => el.clientWidth <= 640)
  assert.equal(await bottomNext.isVisible(), !compact)
  assert.ok(await centerNext.isEnabled())
  if (compact) await centerNext.click()
  else {
    await button(bar, '开始播放').click()
    await button(bar, '暂停播放').waitFor()
    assert.ok(await bottomNext.evaluate(el => el.previousElementSibling.matches('.mini-play') &&
      el.nextElementSibling.nextElementSibling.matches('.volume-slider')))
    await bottomNext.click()
  }
  await page.locator('.watch-episode').filter({ hasText: 'second.mp4' }).waitFor()
  await ready(page)
  assert.ok(await centerNext.isDisabled())
  if (!compact) assert.ok(await bottomNext.isDisabled())
  await seek(page, 8)
  const restored = async () => {
    await page.waitForFunction(() => {
      const v = document.querySelector('video')
      return location.hash === '#/play/311?ep=0' && v?.paused && Math.abs(v.currentTime - 8) < 0.3
    })
    assert.equal(await page.locator('.watch-episode').textContent(), 'second.mp4')
  }
  await page.getByRole('link', { name: '播放器偏好' }).click()
  const back = button(page, '返回播放页')
  await back.waitFor()
  assert.equal(await back.innerText(), '')
  assert(await page.locator('.settings .page-heading .back svg').isVisible())
  const size = await page.evaluate(() => history.length)
  for (const tab of ['外观与首页', '视频源', '缓存与隐私']) {
    await page.getByRole('link', { name: tab, exact: true }).click()
    assert(await back.isVisible())
  }
  assert.equal(await page.evaluate(() => history.length), size)
  await page.locator('.settings .option[href="#/downloads"]').click()
  await button(page, '返回').click()
  await back.click()
  await restored()
  await page.locator('.watch-top [href="#/downloads"]').click()
  await back.click()
  await restored()
  await page.getByRole('link', { name: '播放器偏好' }).click()
  await page.getByRole('link', { name: '字幕与弹幕' }).click()
  await page.goBack()
  await restored()
  await status('切换设置分类、缓存列表和浏览器返回均保留实际分集、进度与暂停状态')
}

async function testControls(t) {
  const { page } = t
  await localVideo(t)
  await seek(page, 4)
  await checkProgressColor(page, '#ce3027')
  const feedback = page.locator('.playback-feedback')
  const expectRate = rate => page.waitForFunction(expected =>
    document.querySelector('video').playbackRate === expected &&
    document.querySelector('.quick-speed')?.textContent === expected + '×', rate)
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 14) < 0.3)
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4) < 0.3)
  assert.equal(await feedback.getAttribute('aria-label'), '快退')
  assert.equal(await feedback.textContent(), '10秒')
  const video = page.locator('video')
  await page.keyboard.press('BracketRight')
  await expectRate(1.25)
  await video.evaluate(async v => {
    await v.play()
    v.addEventListener('seeking', () => { v.dataset.jumped = 'yes' }, { once: true })
  })
  for (const key of ['ArrowRight', 'ArrowLeft']) {
    await page.keyboard.down(key)
    await page.keyboard.down(key)
    await expectRate(2)
    await page.keyboard.down(key)
    assert.equal(await feedback.textContent(), '2×')
    assert.equal(await feedback.getAttribute('data-rewind'), 'false')
    assert(await feedback.locator('svg').isVisible())
    if (key === 'ArrowLeft') {
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await expectRate(1.25)
    }
    await page.keyboard.up(key)
    await feedback.waitFor({ state: 'detached' })
    await expectRate(1.25)
    assert.equal(await video.getAttribute('data-jumped'), null)
  }
  await video.evaluate(v => v.pause())
  await page.keyboard.press('BracketLeft')
  await seek(page, 4)
  const box = await page.locator('.gesture-pad').boundingBox()
  if (page.viewportSize().width < 520) {
    await page.touchscreen.tap(Math.round(box.x + box.width * 0.84), Math.round(box.y + box.height * 0.49))
    await page.touchscreen.tap(Math.round(box.x + box.width * 0.84), Math.round(box.y + box.height * 0.49))
    await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 14) < 0.3)
    await seek(page, 4)
  }
  await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.44)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.36, box.y + box.height * 0.44, { steps: 6 })
  await page.mouse.up()
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 9.76) < 0.4)
  await page.evaluate(() => document.querySelector('video').play())
  await page.mouse.move(box.x + box.width * 0.14, box.y + box.height * 0.45)
  await page.mouse.down()
  await expectRate(2)
  assert.equal(await feedback.textContent(), '2×')
  await page.mouse.up()
  await feedback.waitFor({ state: 'detached' })
  await expectRate(1)
  await page.locator('video').evaluate((v) => v.pause())
  await status(
    '左右键短按跳转、长按倍速、松键与失焦恢复、横滑定位和手势倍速' + (page.viewportSize().width < 520 ? '、手机双击跳转' : ''),
  )
}

async function testOverlays(t) {
  const { page } = t
  await localVideo(t)
  await seek(page, 4)
  await addTracks(page)
  await seek(page, 15)
  await page.waitForFunction(() => !document.querySelector('.caption').textContent)
  const speed = button(page, '倍速')
  const slider = page.getByRole('slider', { name: '播放速度' })
  const rate = () => page.locator('video').evaluate(v => v.playbackRate)
  await speed.click()
  await slider.press('Home')
  assert.equal(await rate(), 0.25)
  await slider.press('End')
  assert.equal(await rate(), 4)
  await slider.press('ArrowLeft')
  assert.equal(await rate(), 3.75)
  await slider.press('Escape')
  await slider.waitFor({ state: 'hidden' })
  await speed.click()
  const track = await slider.boundingBox()
  const scale = await page.locator('.speed-scale').boundingBox()
  const timeline = await page.locator('.scrubber').boundingBox()
  const panel = await page.locator('.speed-panel').boundingBox()
  assert(panel.y + panel.height <= timeline.y)
  const y = track.y + track.height / 2
  const x = fraction => scale.x + scale.width * fraction
  // The thumb must not intercept taps one quarter-step away from 3.75×.
  if (page.viewportSize().width < 520) await page.touchscreen.tap(x(1), y)
  else await page.mouse.click(x(1), y)
  assert.equal(await rate(), 4)
  if (page.viewportSize().width < 520) {
    await page.touchscreen.tap(x(1 / 3), y)
  } else {
    await page.mouse.move(x(1), y)
    await page.mouse.down()
    await page.mouse.move(x(1 / 3), y, { steps: 6 })
    assert.equal(await rate(), 1.5)
    await page.mouse.up()
  }
  await page.waitForFunction(() => document.querySelector('video').playbackRate === 1.5)
  assert.equal(await speed.innerText(), '1.5×')
  await button(page, '播放设置').click()
  assert.equal(await slider.inputValue(), '1.5')
  await slider.press('ArrowRight')
  assert.equal(await rate(), 1.75)
  for (const name of ['S', 'M', 'VL']) {
    await pick(page, '超分辨率', 'Anime4K · ' + name)
    await page.waitForFunction(() => {
      const c = document.querySelector('.upscale')
      return c && c.width === 1280 && c.height === 720 && !c.hidden
    })
    await pick(page, '超分辨率', '关闭')
    await page.locator('.upscale').waitFor({ state: 'detached' })
  }
  await button(page, '关闭').click()
  await status('外挂字幕、弹幕绘制与时间轴、倍速、Anime4K S/M/VL 输出尺寸')
}
async function saveAndTest(t, hls) {
  const { page, ctx } = t
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await seek(page, 8)
  await button(page, '缓存').click()
  if (!hls) assert(await page.getByRole('switch', { name: /一并保存本集字幕和弹幕/ }).isChecked())
  await button(page, '缓存 1 集').click()
  await page.waitForFunction(async () =>
    (
      await Promise.all(
        (await caches.keys())
          .filter((k) => k.startsWith('kazumi-media-'))
          .map(async (k) =>
            (await (await caches.open(k)).keys()).some((req) => req.url.endsWith('/info.json')),
          ),
      )
    ).some(Boolean),
  )
  await page.locator('.watch-top [href="#/downloads"]').click()
  await visible(page, 'a[aria-label="离线播放"]')
  const payload = await page.evaluate(async () => {
    const cache = (await caches.keys()).find((k) => k.startsWith('kazumi-media-'))
    const info = await (
      await caches.match('/offline/' + cache.slice('kazumi-media-'.length) + '/info.json')
    ).json()
    const path = info.url
    if (info.hls) return { playlist: await fetch(path).then((r) => r.text()) }
    const range = await fetch(path, { headers: { Range: 'bytes=4194299-4194310' } })
    const invalid = await fetch(path, { headers: { Range: 'bytes=99999999-' } })
    const tracks = await (await caches.match('/offline/' + info.id + '/tracks.json')).json()
    return {
      tracks,
      status: range.status,
      invalid: invalid.status,
      bytes: Array.from(new Uint8Array(await range.arrayBuffer())),
      size: info.bytes,
    }
  })
  if (hls) {
    assert.match(payload.playlist, /#EXT-X-ENDLIST/)
    assert.ok(!payload.playlist.includes('http'))
    assert.match(payload.playlist, /\/offline\//)
  } else {
    assert.equal(payload.status, 206)
    assert.equal(payload.invalid, 416)
    assert(payload.size > statSync(clip).size)
    assert.equal(payload.tracks.dots.length, 2)
    assert.equal(payload.tracks.captions[0].text, '字幕测试')
    assert.deepEqual(payload.bytes, Array.from(readFileSync(clip).subarray(4194299, 4194311)))
  }
  await ctx.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('link', { name: '离线播放' }).click()
  await waitVideo(page)
  await page.waitForFunction(() => document.querySelector('video').currentTime >= 7.8)
  await page.locator('video').evaluate((v) => v.pause())
  if (!hls) {
    await seek(page, 4)
    await page.locator('.caption').filter({ hasText: '字幕测试' }).waitFor()
    await page.waitForFunction(() => {
      const el = document.querySelector('canvas.barrage')
      return el
        .getContext('2d')
        .getImageData(0, 0, el.width, el.height)
        .data.some((n) => n > 0)
    })
  }
  await seek(page, 20)
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2)
  assert.equal(await page.locator('video').evaluate((v) => v.error), null)
  await ctx.setOffline(false)
  await page.locator('.watch-top [href="#/downloads"]').click()
  await button(page, '移除缓存').click()
  await button(page.getByRole('dialog', { name: '移除缓存' }), '移除缓存').click()
  await page.getByText('还没有缓存的视频').waitFor()
}
async function testOffline(t) {
  await localVideo(t)
  await seek(t.page, 4)
  await addTracks(t.page)
  await saveAndTest(t, false)
  await status('MP4 与字幕弹幕缓存、跨块 Range 字节比对、断网刷新、离线续播与清理')
}
async function testPlaylistError({ page, go }) {
  await go('open')
  await button(page, '输入播放地址').click()
  await page.getByPlaceholder('https://…').fill(media + '/no-access.m3u8')
  await button(page, '开始播放').click()
  const failure = page.locator('.stage-error[role=alert]')
  await failure.filter({ hasText: '跨域访问' }).waitFor({ timeout: 20000 })
  assert.match(await failure.innerText(), /网络连接失败/)
  assert.doesNotMatch(await failure.innerText(), /manifestLoadError/)
  await status('跨域受限的 HLS 播放列表给出可读提示')
}
async function testHLS(t) {
  const { page, go, api } = t
  await go('open')
  await button(page, '输入播放地址').click()
  await page.getByPlaceholder('https://…').fill(media + '/clip.m3u8')
  await button(page, '开始播放').click()
  await ready(page)
  assert(!api.includes('stream'))
  const main = page.locator('.stage > video')
  const at = await main.evaluate(v => { v.pause(); return v.currentTime })
  await page.getByRole('slider', { name: '播放进度' }).hover()
  await page.locator('.seek-preview :is(img,video)[data-time]').waitFor()
  assert.equal(await main.evaluate(v => v.currentTime), at)
  await page.mouse.move(0, 0)
  await main.evaluate(v => v.play())
  await saveAndTest(t, true)
  await status('直接 HLS 预览、播放、分片缓存、断网刷新和离线定位')
}

async function testPairing(browser) {
  // Exercise the optional HTTPS server without opening a port on any LAN interface.
  const host = '127.0.0.1'
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'key.pem',
      '-out',
      'cert.pem',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
    ],
    { cwd: work, stdio: 'ignore' },
  )
  const config = {
    tls: { cert: readFileSync(resolve(work, 'cert.pem')), key: readFileSync(resolve(work, 'key.pem')) },
    pairing: pairing(host, 0),
  }
  const server = makeServer(config)
  const [actual] = server.listeners('request')
  server.removeListener('request', actual)
  server.on('request', (req, res) => {
    if (['/api/trending', '/api/calendar'].includes(req.url)) return res.end('[]')
    actual(req, res)
  })
  server.listen(0, host)
  await once(server, 'listening')
  const port = server.address().port
  config.pairing = pairing(host, port)
  const { origin, code } = config.pairing
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] })
      return route.continue()
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    const check = () =>
      ctx.request.post(origin + '/api/capabilities', {
        data: {},
        headers: { Origin: origin, 'X-Kazumi': 'web' },
      })
    assert.equal((await check()).status(), 401)
    assert.equal((await ctx.request.get(origin + '/media/invalid/file')).status(), 401)
    assert.equal(
      (
        await ctx.request.post(origin + '/pair', {
          headers: { Origin: 'https://example.org' },
          form: { code },
        })
      ).status(),
      403,
    )
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
    await page.locator('[name=code]').fill('0000')
    await button(page, '配对并打开').click()
    await page
      .getByRole('alert')
      .waitFor()
      .catch(async (e) => {
        console.error(page.url(), (await page.locator('body').innerText()).slice(0, 90))
        throw e
      })
    await page.locator('[name=code]').fill(code.match(/.{4}/g).join(' '))
    await button(page, '配对并打开').click()
    await page.locator('.spotlight').waitFor()
    assert.equal((await check()).status(), 200)
    assert.equal(await page.evaluate(() => document.cookie), '')
    const conn = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const ws = new WebSocket('wss://' + location.host + '/together')
          ws.onopen = () => {
            ws.close()
            resolve(true)
          }
          ws.onerror = () => resolve(false)
        }),
    )
    assert.equal(conn, true)
    config.pairing = pairing(host, port)
    assert.equal((await check()).status(), 401)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[name=code]').waitFor()
    await status('仅回环 HTTPS 配对、跨站拒绝、媒体保护、WSS 与重启失效')
  } finally {
    await ctx.close()
    server.closeAllConnections()
    server.close()
  }
}

async function testResolver() {
  const { resolvePage } = await import('../server/resolver.ts')
  const calls = []
  const result = await resolvePage({ url: 'https://video.example.org/dynamic' }, async (url) => {
    calls.push(url)
    return {
      url,
      status: 200,
      type: 'text/html',
      text: '<!doctype html><body><script>setTimeout(()=>{const m=document.createElement("video");m.src="/movie.mp4";document.body.append(m)},40)</script></body>',
    }
  })
  assert.equal(result.url, 'https://video.example.org/movie.mp4')
  assert.equal(calls.length, 1)
  await status('独立动态页面解析，仅载入受控的本机测试文档')
}

async function run(engine) {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({
    args: engine === 'webkit' ? [] : ['--enable-unsafe-swiftshader'],
  })
  const desktop = { width: 1366, height: 860 }
  const phone = { width: 390, height: 844 }
  const viewport = engine === 'webkit' ? phone : desktop
  let active
  try {
    const test = async (fn, size = viewport) => {
      active = await prepare(browser, size)
      await fn(active)
      assert.deepEqual(active.errors, [])
      await active.ctx.close()
    }
    console.log(engine)
    await testPairing(browser)
    if (engine === 'chromium')
      await test(async (a) => {
        const b = await prepare(browser, phone)
        await testRoom(a, b)
        await b.ctx.close()
      })
    await test(testDaily)
    await test(testLayout)
    await test(testSearchScroll, desktop)
    await test(testSearchResults)
    await test(testAsk)
    await test(testShelf)
    await test(testSync)
    await test(testOriginal)
    await test(testPresetSources)
    await test(testSource)
    await test(testPlayerReturn)
    await test(testControls)
    await test(testNotes)
    await test(testOverlays)
    await test(testTimelineOptions)
    await test(testOffline)
    if (engine === 'chromium') await test(testPlaylistError)
    await test(testHLS)
  } catch (e) {
    if (active?.page && !active.page.isClosed()) {
      const info = await active.page.evaluate(() => ({
        hash: location.hash,
        text: document.body.innerText.slice(-450),
        video: document.querySelector('video')?.error?.message,
      }))
      console.error(info, active.errors)
      await active.page.screenshot({ path: resolve(base, 'failure-' + engine + '.png') })
    }
    throw e
  } finally {
    await browser.close()
  }
}
try {
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', ...args], { cwd: work })
  ffmpeg(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=640x360:r=24:d=24',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=470:duration=24',
    '-pix_fmt',
    'yuv420p',
    '-vcodec',
    'libx264',
    '-preset',
    'ultrafast',
    '-g',
    '48',
    '-movflags',
    '+faststart',
    '-acodec',
    'aac',
    '-b:a',
    '64k',
    clip,
  )
  ffmpeg('-i', clip, '-c', 'copy', '-hls_time', '2', '-hls_list_size', '0', '-f', 'hls', 'clip.m3u8')
  assert(readFileSync(clip).length > 4 * 1024 * 1024)
  await testResolver()
  for (const engine of process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit'])
    await run(engine)
} finally {
  site.close()
  control.close()
  rmSync(work, { recursive: true, force: true })
}
