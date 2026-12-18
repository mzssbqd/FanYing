import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { ServiceError } from '../server/metadata.ts'
import { profileScope, profileStore } from '../server/profiles.ts'
import { type Entry, type Show, watchKey } from '../src/data/model.ts'
import { blank, type Snapshot } from '../src/data/sync.ts'

const one = 'fixture/one'
const two = 'fixture/two'
const scope = profileScope(one)
const read = { op: 'read' }
const status = (code: number) => (error: unknown) => error instanceof ServiceError && error.status === code
async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'profile-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'profiles')
  const file = join(dir, scope + '.json')
  const call = profileStore(dir)
  type Reply = Awaited<ReturnType<typeof call>>
  async function full(input: unknown, principal = one): Promise<Exclude<Reply, { unchanged: true }>> {
    const response = await call(principal, input)
    assert(!response.unchanged)
    return response
  }
  return { dir, file, call, full }
}

const show: Show = { id: 1, title: '作品', original: '', cover: '', tags: [], date: '', kind: '', eps: 3 }
function data(at: number, source = '/fixture'): Snapshot {
  const entry: Entry = {
    rule: '测试', source, title: show.title, road: 0, episode: 1, label: 'SP', special: { kind: 1, index: 0 },
  }
  return {
    ...blank,
    items: { 1: { show, status: '在看', favorite: true, watched: false, note: '测试', rating: 8, at } },
    history: { [watchKey(1, entry)]: { show, entry, seconds: 10, duration: 100, complete: false, at } },
    shield: { text: '测试', at },
  }
}

test('profiles use server identity, private files and conditional reads across devices', async (t) => {
  const { call, full, dir, file } = await setup(t)
  assert.match(scope, /^[a-f0-9]{64}$/)
  assert.notEqual(scope, profileScope(two))
  assert.deepEqual(await full(read), { scope, revision: 0, generation: 0, data: blank, backups: [] })
  assert.deepEqual(await readdir(dir), [])
  const saved = await full({ op: 'write', scope, revision: 0, data: data(5) })
  assert.equal(saved.revision, 1)
  assert.equal(saved.generation, 0)
  assert.deepEqual(saved.data, data(5))
  assert.deepEqual(await readdir(dir), [scope + '.json'])
  assert.equal((await stat(dir)).mode & 0o777, 0o700)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert(!(await readFile(file, 'utf8')).includes(one))
  const device = profileStore(dir)
  assert.deepEqual(await device(one, { ...read, scope, revision: 0 }), saved)
  assert.deepEqual(await device(one, { ...read, revision: 1 }), {
    scope, revision: 1, generation: 0, unchanged: true,
  })
  assert.deepEqual((await full(read, two)).data, blank)
  await assert.rejects(call(' ', read), status(403))
  await assert.rejects(call(two, { ...read, scope, revision: 0 }), status(403))
  await assert.rejects(call(two, { op: 'write', scope, revision: 0, data: data(6) }), status(403))
  assert.deepEqual(await full(read), saved)
})

test('personal data survives library restores and is isolated, validated and versioned', async (t) => {
  const { call, dir, full } = await setup(t)
  const personal = { nickname: '小猫', bio: '周五看番', avatar: 'cat' }
  const edit = { op: 'edit', scope, revision: 0, personal }
  await assert.rejects(call(two, edit), status(403))
  for (const bad of [{ nickname: 'a'.repeat(25) }, { bio: 'a'.repeat(121) },
    { avatar: 'https://example.com/avatar.png' }, { avatar: 'data:image/svg+xml;base64,abcd' },
    { username: 'another' }, { bio: 3 }]) {
    await assert.rejects(call(one, { ...edit, personal: { ...personal, ...bad } }), status(400))
  }
  const a = await full(edit)
  assert.equal(a.revision, 1)
  assert.deepEqual(a.personal, personal)
  assert.equal((await full(read, two)).personal, undefined)
  await assert.rejects(call(one, edit), status(409))
  const b = await full({ op: 'backup', scope, revision: 1 })
  const newer = { ...personal, avatar: 'fish' }
  await full({ ...edit, revision: b.revision, personal: newer })
  await full({ op: 'write', scope, revision: 3, data: data(4) })
  const restored = await full({ op: 'restore', scope, revision: 4, backup: b.backups[0] })
  assert.deepEqual(restored.data, blank)
  assert.deepEqual(restored.personal, newer)
  assert.deepEqual(await profileStore(dir)(one, read), restored)
})

test('concurrent writers share revision checks and rejected writes do not block the queue', async (t) => {
  const { call, dir, full } = await setup(t)
  const a = call(one, { op: 'write', scope, revision: 0, data: data(1) })
  const b = profileStore(dir)(one, { op: 'write', scope, revision: 0, data: data(2) })
  await Promise.all([a, assert.rejects(b, status(409))])
  assert.deepEqual((await full(read)).data, data(1))
  assert.equal((await full({ op: 'backup', scope, revision: 1 })).revision, 2)
  await assert.rejects(call(one, { op: 'backup', scope, revision: 1 }), status(409))
  assert.deepEqual(await readdir(dir), [scope + '.json'])
})

test('preview is read-only, restores keep an undo point and fence stale devices', async (t) => {
  const { call, full } = await setup(t)
  await full({ op: 'write', scope, revision: 0, data: data(10) })
  const saved = await full({ op: 'backup', scope, revision: 1 })
  const backup = saved.backups[0]
  const next = await full({ op: 'write', scope, revision: 2, data: data(20) })
  assert.equal(next.generation, 0)
  const point = { scope, revision: 3, backup }
  assert.deepEqual(await full({ op: 'preview', ...point }), { ...next, data: data(10) })
  await assert.rejects(call(one, { op: 'restore', ...point, backup: 1 }), status(404))
  assert.deepEqual(await full(read), next)
  const restored = await full({ op: 'restore', ...point })
  assert.equal(restored.revision, 4)
  assert.equal(restored.generation, 1)
  assert.deepEqual(restored.data, data(10))
  assert.equal(restored.backups[1], backup)
  assert(restored.backups[0] > backup)
  await assert.rejects(call(one, { op: 'write', scope, revision: 3, data: data(30) }), status(409))
  await assert.rejects(call(one, { op: 'preview', ...point }), status(409))
  assert.deepEqual(await call(one, { ...read, scope, revision: 3 }), restored)
  const undo = await full({ op: 'restore', scope, revision: 4, backup: restored.backups[0] })
  assert.deepEqual(undo.data, data(20))
  assert.equal(undo.generation, 2)
  for (let revision = 5; revision < 11; revision++) await full({ op: 'backup', scope, revision })
  const final = await full(read)
  assert.equal(final.backups.length, 5)
  assert.equal(final.generation, 2)
  assert(!final.backups.includes(backup))
  assert(final.backups.every((v, i, list) => !i || v < list[i - 1]))
})

test('unexpected request and snapshot fields never reach the profile file', async (t) => {
  const { call, full } = await setup(t)
  const write = { op: 'write', scope, revision: 0, data: data(10) }
  for (const invalid of [
    null, [], {}, { op: 'unknown' }, { ...read, user: '' }, { ...read, username: '' },
    { ...write, account: '' }, { ...write, revision: -1 }, { ...write, revision: '0' },
    { op: 'backup', scope }, { op: 'restore', scope, revision: 0 },
    { ...read, data: blank }, { ...write, data: { ...blank, password: '' } },
    { ...write, data: { ...blank, history: { broken: null } } },
    { ...write, data: { ...blank, shield: { text: '', at: 0, extra: {} } } },
    { ...write, data: data(1, '/fixture?token=') },
  ]) await assert.rejects(call(one, invalid), status(400))
  const nested = data(10)
  Object.assign(Object.values(nested.history)[0].entry.special!, { extra: true })
  await assert.rejects(call(one, { ...write, data: nested }), status(400))
  const large = { ...blank, shield: { text: 'x'.repeat(8 * 1024 * 1024), at: 1 } }
  await assert.rejects(call(one, { ...write, data: large }), status(413))
  assert.equal((await full(read)).revision, 0)
})

test('damaged files, including backups or misplaced profiles, cannot be overwritten', async (t) => {
  const { call, file, full } = await setup(t)
  await full({ op: 'backup', scope, revision: 0 })
  const original = JSON.parse(await readFile(file, 'utf8'))
  for (const broken of [
    '{', '{}', JSON.stringify({ ...original, scope: profileScope(two) }),
    JSON.stringify({ ...original, data: null }),
    JSON.stringify({ ...original, backups: [{ at: 1, data: { ...blank, extra: '' } }] }),
  ]) {
    await writeFile(file, broken)
    await assert.rejects(call(one, read), status(500))
    await assert.rejects(call(one, { op: 'write', scope, revision: 1, data: blank }), status(500))
    assert.equal(await readFile(file, 'utf8'), broken)
  }
})

test('refuse shared directories and linked profiles', async (t) => {
  const { call, dir, file, full } = await setup(t)
  await full(read)
  await chmod(dir, 0o755)
  await assert.rejects(call(one, read), status(500))
  await chmod(dir, 0o700)
  await symlink(join(dir, 'missing.json'), file)
  await assert.rejects(call(one, read), status(500))
})

test('a fresh Node process reads the committed data and recovery point without session state', async (t) => {
  const { full, dir } = await setup(t)
  await full({ op: 'write', scope, revision: 0, data: data(1) })
  const saved = await full({ op: 'backup', scope, revision: 1 })
  const script = [
    "import { profileStore } from './server/profiles.ts'",
    "const result = await profileStore(process.argv[1])(process.argv[2], { op: 'read' })",
    "process.stdout.write(JSON.stringify(result))",
  ].join('\n')
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script, dir, one], {
    cwd: new URL('../', import.meta.url), env: {}, encoding: 'utf8',
  })
  assert.deepEqual(JSON.parse(raw), saved)
})
