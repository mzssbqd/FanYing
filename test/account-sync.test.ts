import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { ServiceError } from '../server/metadata.ts'
import { profileStore } from '../server/profiles.ts'
import { AccountSync, ProfileError, type Command } from '../src/data/account.ts'
import { blank, type Snapshot } from '../src/data/sync.ts'

const first = 'fixture/first'
const second = 'fixture/second'

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'account-sync-test-'))
  const clients: AccountSync[] = []
  t.after(async () => {
    for (const client of clients) client.stop()
    await rm(root, { recursive: true, force: true })
  })
  await chmod(root, 0o700)
  const store = profileStore(root)
  async function read(user = first) {
    const reply = await store(user, { op: 'read' })
    assert(!reply.unchanged)
    return reply
  }
  async function open(user = first) {
    const initial = await read(user)
    const state = {
      user, online: true, local: structuredClone(initial.data), resets: [] as string[],
      errors: [] as number[], commands: [] as Command[],
      beforeWrite: async () => {},
    }
    const sync = new AccountSync(initial, () => state.local, (value) => {
      state.local = value
      return true
    }, (reason) => state.resets.push(reason), async (body) => {
      if (!state.online) throw Error('simulated disconnect')
      // Match the JSON transport, including its omission of undefined optional fields.
      const command: Command = JSON.parse(JSON.stringify(body))
      state.commands.push(command)
      if (command.op === 'write') await state.beforeWrite()
      try {
        return await store(state.user, command)
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error
        state.errors.push(error.status)
        throw new ProfileError(error.status, error.message)
      }
    })
    clients.push(sync)
    function add(id: number) {
      const show = { id, title: 'Test ' + id, original: '', tags: [], cover: '', kind: '', date: '', eps: 1 }
      const item = { show, status: '在看' as const, favorite: true, watched: false, at: id }
      state.local = { ...state.local, items: { ...state.local.items, [id]: item } }
      sync.changed()
    }
    return { state, sync, add }
  }
  return { open, read }
}

// Wait for a full busy-to-idle cycle instead of sleeping for a guessed disk latency.
function nextCycle(sync: AccountSync) {
  return new Promise<void>((resolve) => {
    let started = false
    const unsubscribe = sync.subscribe(() => {
      if (sync.snapshot().busy) started = true
      else if (started) {
        unsubscribe()
        resolve()
      }
    })
  })
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

test('rapid edits trigger a single automatic write before the regular poll and stay account-scoped',
  { timeout: 1800 }, async (t) => {
    const { open, read } = await setup(t)
    const phone = await open(), desktop = await open(), other = await open(second)
    const done = nextCycle(phone.sync)
    phone.add(1)
    phone.add(2)
    assert.equal(phone.state.commands.length, 0)
    await done
    assert.equal(phone.state.commands.filter((cmd) => cmd.op === 'write').length, 1)
    assert(await desktop.sync.run())
    assert.deepEqual(desktop.state.local, phone.state.local)
    assert.deepEqual(Object.keys(desktop.state.local.items), ['1', '2'])
    assert.deepEqual((await read(second)).data, blank)
    other.add(3)
    assert(await other.sync.run())
    assert.deepEqual(Object.keys((await read(second)).data.items), ['3'])
    assert.deepEqual((await read()).data, phone.state.local)
  })

test('profile edits sync across devices and stale editors cannot silently replace a newer avatar', async t => {
  const { open, read } = await setup(t)
  const a = await open(), b = await open()
  const original = a.sync.personal()
  const personal = { nickname: '番友', avatar: 'rabbit', bio: '星空' }
  assert(await a.sync.run({ original, personal }))
  b.add(1)
  assert.equal(await b.sync.run({ original, personal: { ...personal, avatar: 'orbit' } }), false)
  assert.match(b.sync.snapshot().label, /冲突/)
  assert.deepEqual(b.sync.personal(), personal)
  assert.deepEqual((await read()).personal, personal)
  assert.deepEqual(Object.keys((await read()).data.items), ['1'])
  const updated = { ...personal, nickname: '小白' }
  assert(await b.sync.run({ original: personal, personal: updated }))
  await a.sync.run()
  assert.deepEqual(a.sync.personal(), updated)
})

test('a second open device picks up changes on its own without a manual refresh', { timeout: 4000 }, async (t) => {
  const { open } = await setup(t)
  const desktop = await open(), phone = await open()
  assert(await desktop.sync.run())
  const updated = new Promise<void>((resolve) => {
    const unsubscribe = desktop.sync.subscribe(() => {
      if (desktop.state.local.items[1]) {
        unsubscribe()
        resolve()
      }
    })
  })
  phone.add(1)
  await updated
  assert.deepEqual(Object.keys(desktop.state.local.items), ['1'])
  assert.deepEqual(desktop.state.commands.map((c) => c.op), ['read', 'read'])
})

test('reconnection automatically retries pending edits and merges remote changes', { timeout: 3000 }, async (t) => {
  const { open, read } = await setup(t)
  const phone = await open(), desktop = await open()
  phone.state.online = false
  phone.add(1)
  assert.equal(await phone.sync.run(), false)
  assert.deepEqual(Object.keys(phone.state.local.items), ['1'])
  assert.deepEqual((await read()).data, blank)
  desktop.add(2)
  assert(await desktop.sync.run())
  const done = nextCycle(phone.sync)
  phone.state.online = true
  await done
  assert.deepEqual(Object.keys(phone.state.local.items), ['1', '2'])
  assert.deepEqual((await read()).data, phone.state.local)
})

test('concurrent devices retry a real revision conflict and converge', { timeout: 3000 }, async (t) => {
  const { open, read } = await setup(t)
  const left = await open(), right = await open()
  const both = gate()
  let arrivals = 0
  for (const client of [left, right]) {
    client.state.beforeWrite = async () => {
      if (++arrivals === 2) both.release()
      await both.wait
    }
  }
  left.add(1)
  right.add(2)
  assert.deepEqual(await Promise.all([left.sync.run(), right.sync.run()]), [true, true])
  assert.deepEqual([...left.state.errors, ...right.state.errors], [409])
  const server = await read()
  assert.equal(server.revision, 2)
  assert.deepEqual(Object.keys(server.data.items), ['1', '2'])
  for (const client of [left, right]) {
    assert(await client.sync.run())
    assert.deepEqual(client.state.local, server.data)
  }
})

test('a local edit made in flight survives the first write response', { timeout: 3000 }, async (t) => {
  const { open, read } = await setup(t)
  const phone = await open()
  const sent = gate(), respond = gate()
  phone.state.beforeWrite = async () => {
    sent.release()
    await respond.wait
  }
  phone.add(1)
  const pending = phone.sync.run()
  await sent.wait
  phone.add(2)
  respond.release()
  assert(await pending)
  const writes = phone.state.commands.filter((cmd) => cmd.op === 'write')
  assert.deepEqual(writes.map((cmd) => Object.keys(cmd.data!.items)), [['1'], ['1', '2']])
  assert.deepEqual((await read()).data, phone.state.local)
})

test('restore invalidates older devices before stale changes can refill the account', async (t) => {
  const { open, read } = await setup(t)
  const desktop = await open()
  desktop.add(1)
  assert(await desktop.sync.run('backup'))
  const [point] = desktop.sync.snapshot().backups
  const saved: Snapshot = structuredClone(desktop.state.local)
  desktop.add(2)
  assert(await desktop.sync.run())
  const old = await open()
  assert(await desktop.sync.run('restore', point))
  assert.deepEqual(desktop.state.resets, ['restore'])
  old.add(3)
  assert.equal(await old.sync.run(), false)
  assert.deepEqual(old.state.resets, ['restore'])
  assert.equal(await old.sync.run(), false)
  assert.deepEqual(old.state.commands.map((c) => c.op), ['read'])
  const server = await read()
  assert.equal(server.generation, 1)
  assert.deepEqual(server.data, saved)
  assert.deepEqual((await open()).state.local, saved)
})

test('a 403 after switching accounts blocks the old client and its pending writes', async (t) => {
  const { open, read } = await setup(t)
  const old = await open(), other = await open(second)
  other.add(2)
  assert(await other.sync.run())
  old.add(1)
  old.state.user = second
  assert.equal(await old.sync.run(), false)
  assert.deepEqual(old.state.errors, [403])
  assert.deepEqual(old.state.resets, ['session'])
  assert.equal(await old.sync.run('backup'), false)
  assert.deepEqual(old.state.commands.map((c) => c.op), ['read'])
  assert.deepEqual((await read()).data, blank)
  assert.deepEqual((await read(second)).data, other.state.local)
})

test('same-record ties keep the server version, then a newer edit propagates to both clients', async (t) => {
  const { open, read } = await setup(t)
  const left = await open(), right = await open()
  const edit = (client: typeof left, text: string, at: number) => {
    client.state.local = { ...client.state.local, shield: { text, at } }
    client.sync.changed()
    return client.sync.run()
  }
  assert(await edit(left, '甲', 100))
  assert(await edit(right, '乙', 100))
  assert.deepEqual(right.state.local.shield, { text: '甲', at: 100 })
  assert.equal((await read()).revision, 1)
  assert(await edit(right, '乙', 101))
  assert(await left.sync.run())
  assert.deepEqual(left.state.local, right.state.local)
  assert.equal(left.state.local.shield?.text, '乙')
})

test('a new server revision invalidates a restore confirmed against an old preview', async (t) => {
  const { open, read } = await setup(t)
  const first = await open()
  first.add(1)
  assert(await first.sync.run('backup'))
  const [backup] = first.sync.snapshot().backups
  const second = await open()
  second.add(2)
  assert(await second.sync.run())
  assert.equal(await first.sync.run('restore', backup), false)
  assert.equal(first.state.commands.some((c) => c.op === 'restore'), false)
  assert.deepEqual((await read()).data, second.state.local)
  assert.equal((await read()).generation, 0)
})
