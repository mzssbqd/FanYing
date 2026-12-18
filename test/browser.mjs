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
  if (action === 'webdav' && data.op === 'write') uploads.push(data)
  if (action === 'bgm-sync' && data.operation === 'push') writes.push(data)

  const values = {
    webdav: action === 'webdav' ? fakeDAV(data) : undefined,
    'bgm-sync': { name: '本机测试', items: [], total: 0 },
    calendar: [[], [], [], [], [], [], []],
    trending: [subject],
    catalog: [],
    detail: subject,
    relations: [],
    search: { total: 1, items: [subject] },
    capabilities: { danmaku: false },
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
  await pick(page, '主题', '浅色')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(252, 251, 247)',
  )
  await page.getByRole('link', { name: '缓存与隐私' }).click()
  await page.getByRole('switch', { name: /^无痕观看/ }).check()
  await go('search?q=private')
  await page.waitForFunction(() => document.querySelector('#query')?.value === 'private')
  await localVideo(t)
  await seek(page, 6)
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

async function testControls(t) {
  const { page } = t
  await localVideo(t)
  await seek(page, 4)
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 14) < 0.3)
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 4) < 0.3)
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
  await page.waitForFunction(() => document.querySelector('video').playbackRate === 2)
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('video').playbackRate === 1)
  await page.locator('video').evaluate((v) => v.pause())
  await status(
    '键盘快进、横滑定位、长按倍速与释放' + (page.viewportSize().width < 520 ? '、手机双击跳转' : ''),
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
    await test(testLayout)
    await test(testShelf)
    await test(testSync)
    await test(testOriginal)
    await test(testPresetSources)
    await test(testSource)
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
