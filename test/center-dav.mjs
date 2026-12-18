import assert from 'node:assert/strict'
import { webdav } from '../server/requests.ts'
import { watchKey } from '../src/data/model.ts'

const root = 'https://dav.example.org/folder/'
const key = 'kazumi:library:' + 'a'.repeat(64) + ':0'
const user = 'dav-fixture-user'
const placeholder = 'dav-fixture-placeholder'

function fixture(id, title, at) {
  const show = { id, title, original: '', tags: [], kind: '', eps: 3, date: '', cover: '' }
  const entry = { rule: 'mock', title, road: 0, episode: 0, source: 'test', label: '第 1 集' }
  return {
    schema: 1, cleared: 0,
    items: { [id]: { show, status: '在看', favorite: true, watched: false, note: title + '备注', at } },
    history: { [watchKey(id, entry)]: { show, entry, at, duration: 500, seconds: 80, complete: false } },
    shield: { text: title + '屏蔽词', at },
  }
}

export async function checkDav(visit, cloud) {
  const local = fixture(901, '模拟本机', 100)
  const original = fixture(902, '模拟远端', 200)
  const native = {
    schemaVersion: 1,
    histories: [{
      bangumiItem: { id: 905, name: '原版快照' }, adapterName: 'mock', lastSrc: 'test',
      lastWatchEpisode: 2, lastWatchTime: 500, progresses: {},
    }],
  }
  let remote = original
  let etag = '"v1"'
  const calls = []
  const writes = []
  const devices = new Map()
  async function fakeSend(url, { method = 'GET', headers, body }) {
    if (url === root + 'kazumiSync/history/snapshot.json') {
      assert.equal(method, 'GET')
      return Response.json(native)
    }
    if (url.startsWith(root + 'kazumiSync/')) {
      assert.equal(method, 'PUT')
      assert.match(url.slice(root.length), /^kazumiSync\/(history\/changes\/[a-f0-9-]+\.jsonl|danmakuShield\/[a-f0-9]+\.json)$/)
      assert.equal(headers['if-none-match'], '*')
      assert(!devices.has(url))
      assert(!body.includes(placeholder))
      devices.set(url, body)
      return new Response(null, { status: 201 })
    }
    assert.equal(url, root + 'kazumi-web-v1.json')
    if (!remote) {
      if (method === 'GET') return new Response(null, { status: 404 })
      assert.equal(method, 'PUT')
      assert.equal(headers['if-none-match'], '*')
      remote = JSON.parse(body)
      return new Response(null, { status: 201 })
    }
    if (method === 'GET') return Response.json(remote, { headers: etag ? { etag } : {} })
    assert.equal(method, 'PUT')
    writes.push(headers['if-match'])
    if (!etag || headers['if-match'] !== etag) return new Response(null, { status: 412 })
    remote = JSON.parse(body)
    return new Response(null, { status: 204 })
  }
  const { page, context } = await visit(cloud, {
    library: JSON.stringify(local),
    dav: async (payload) => {
      calls.push(payload.op)
      assert(payload.name === user && payload.password === placeholder)
      return webdav(payload, fakeSend, true)
    },
  })
  const panel = page.locator('.center-dav')
  const dialog = page.getByRole('dialog', { name: 'WebDAV 同步' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const mode = panel.getByRole('combobox', { name: '同步文件' })
  const field = (name) => panel.getByLabel(name, { exact: true })
  const stored = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key)
  const recent = () => page.locator('.center-record h3').allTextContents()
  async function checkStorage() {
    assert(await page.evaluate((markers) =>
      [localStorage, sessionStorage].every((store) =>
        markers.every((s) => !JSON.stringify(store).includes(s))), [user, placeholder]))
  }
  async function preview(nativeMode = false) {
    await field('目录地址').fill(root)
    await field('用户名').fill(user)
    await field('应用密码').fill(placeholder)
    await button(nativeMode ? '读取原版备份' : '读取远程备份').click()
    await dialog.waitFor()
    await checkStorage()
  }
  async function cancel() {
    await dialog.getByRole('button', { name: '关闭' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await field('应用密码').inputValue(), '')
  }
  try {
    await button('WebDAV 同步').click()
    assert.equal(await mode.textContent(), '网页备份')
    assert(await field('清单').isChecked())
    assert(await field('观看记录').isChecked())
    assert(!await field('弹幕屏蔽词').isChecked())
    assert.deepEqual(calls, [])
    await field('应用密码').fill(placeholder)
    await field('目录地址').fill(root)
    assert.equal(await field('应用密码').inputValue(), '')
    await field('应用密码').fill(placeholder)
    await field('用户名').fill(user)
    assert.equal(await field('应用密码').inputValue(), '')

    await preview()
    assert.deepEqual(calls, ['read'])
    assert.deepEqual(await stored(), local)
    await cancel()
    assert.deepEqual(await stored(), local)
    assert.deepEqual(await recent(), ['模拟本机'])
    await preview()
    await button('合并到网站账号').click()
    await panel.getByText('已合并，资料将参与网站账号同步', { exact: true }).waitFor()
    assert.deepEqual(calls, ['read', 'read'])
    assert.deepEqual(await page.locator('.center-stats dd').allTextContents(), ['2', '2', '2', '2'])
    assert.deepEqual(await recent(), ['模拟远端', '模拟本机'])
    const merged = await stored()
    assert.deepEqual(merged.shield, local.shield)
    assert.equal(await field('应用密码').inputValue(), '')
    await checkStorage()

    // Another device updates the remote file between preview and confirmation.
    await field('清单').uncheck()
    remote = fixture(903, '预览版本', 300)
    etag = '"v2"'
    await preview()
    const newer = fixture(904, '其他设备', 400)
    newer.shield.at = 1
    remote = newer
    etag = '"v3"'
    await button('合并并上传').click()
    await panel.getByText(/远程清单刚刚发生了变化/).waitFor()
    assert.equal(await field('应用密码').inputValue(), '')
    assert.deepEqual(writes, ['"v2"'])
    assert.equal(remote, newer)
    assert.deepEqual(await stored(), merged)

    await preview()
    await button('合并并上传').click()
    await panel.getByText('已合并并同步至 WebDAV', { exact: true }).waitFor()
    assert.deepEqual(writes, ['"v2"', '"v3"'])
    assert.deepEqual(remote, { ...newer, history: { ...newer.history, ...merged.history } })
    assert.deepEqual(await stored(), { ...merged, history: remote.history })
    await checkStorage()

    remote = fixture(901, '同一时间的其他修改', 100)
    await preview()
    await button('合并并上传').click()
    await panel.getByText(/时间相同但内容不同/).waitFor()
    assert.equal(writes.length, 2)
    assert.equal(await field('应用密码').inputValue(), '')

    etag = null
    await preview()
    assert(await button('合并并上传').isDisabled())
    assert(await button('合并到网站账号').isEnabled())
    await cancel()
    await mode.click()
    await page.getByRole('option', { name: '原版 Kazumi · 只读' }).click()
    await field('包含增量').uncheck()
    await preview(true)
    assert.equal(await dialog.getByRole('button', { name: /上传|创建远程备份/ }).count(), 0)
    await button('合并到网站账号').click()
    await panel.getByText('已合并，资料将参与网站账号同步', { exact: true }).waitFor()
    assert.deepEqual(await recent(), ['原版快照', '其他设备', '模拟远端'])
    assert.deepEqual(calls, ['read', 'read', 'read', 'write', 'read', 'write', 'read', 'read', 'snapshot'])
    await checkStorage()

    // A missing Web backup requires confirmation. Publishing a native device file
    // also requires a separate confirmation and never touches that Web backup.
    await mode.click()
    await page.getByRole('option', { name: '网页备份' }).click()
    remote = undefined
    await preview()
    assert.equal(remote, undefined)
    await button('创建远程备份').click()
    await panel.getByText('已合并并同步至 WebDAV', { exact: true }).waitFor()
    assert.deepEqual(remote.history, (await stored()).history)
    assert.deepEqual(remote.items, {})
    const created = remote
    await panel.locator('summary').click()
    for (const [title, confirmed] of [['分集进度', false], ['分集进度', true], ['屏蔽词', true]]) {
      await field('应用密码').fill(placeholder)
      await button('另存' + title).click()
      await page.getByRole('dialog', { name: '确认创建' }).getByRole('button', { name: confirmed ? '确认创建' : '取消' }).click()
      if (confirmed) await panel.getByText(/已创建原版设备文件/).waitFor()
      else await page.waitForFunction(() => !document.querySelector('.center-dav input[type=password]').value)
      assert.equal(await field('应用密码').inputValue(), '')
      assert.equal(remote, created)
      if (!confirmed) assert.equal(devices.size, 0)
    }
    assert.equal(devices.size, 2)
    assert.deepEqual(calls.slice(-4), ['read', 'write', 'exportChanges', 'exportShield'])
    await checkStorage()
    console.log('PASS · WebDAV create, merge, conditional updates, cancellation, conflicts, native import/export and password clearing')
  } finally {
    await context.close()
  }
}
