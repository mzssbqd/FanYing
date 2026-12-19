import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'vite'

// Build locally. Only browser assets, runtime sources and platform-independent packages ship.
mkdirSync('.local', { recursive: true })
const root = mkdtempSync(resolve('.local', 'server-'))
await build({
  mode: 'cloud',
  build: { outDir: resolve(root, 'dist') },
  plugins: [
    {
      name: 'kazumi-private-session',
      transformIndexHtml: {
        order: 'pre',
        handler: () => [
          { tag: 'script', attrs: { type: 'module', src: '/server/session.js' }, injectTo: 'body' },
          { tag: 'link', attrs: { rel: 'stylesheet', href: '/server/session.css' } },
        ],
      },
      enforce: 'post',
      generateBundle(_, bundle) {
        const worker = bundle['sw.js']
        if (worker?.type !== 'asset') throw Error('找不到离线服务')
        worker.source = readFileSync('server/session-worker.js', 'utf8') + '\n' + worker.source
      },
    },
  ],
})
const html = resolve(root, 'dist/index.html')
const { hash } = JSON.parse(readFileSync(resolve(root, 'dist/version.json'), 'utf8'))
writeFileSync(html, readFileSync(html, 'utf8').replace('<head>', '<head>\n    <meta name="fanying-build" content="' + hash + '" />'))
const sources = [
  'index',
  'ask-api',
  'ask-keys',
  'hosting',
  'ingress',
  'login',
  'profiles',
  'profile-api',
  'metadata',
  'daily',
  'bilibili',
  'danmaku',
  'iqiyi',
  'network',
  'requests',
  'media',
  'resolver',
  'pairing',
  'cast',
  'rooms',
  'syncplay',
]
for (const path of [
  ...sources.map((s) => 'server/' + s + '.ts'),
  'server/bilibili.json',
  'server/gamer.json',
  'server/iqiyi.json',
  'server/login.html',
  'server/coast.webp',
  'src/data/party.ts',
  'src/data/model.ts',
  'src/data/daily.ts',
  'src/data/backgrounds.json',
  'src/data/personal.ts',
  'src/data/sync.ts',
  'src/data/catalog.ts',
  'src/data/subjects.json',
  'src/rules/repository.ts',
])
  cpSync(path, resolve(root, path))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const locked = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
const dependencies = {}
for (const name of ['ipaddr.js', 'undici', 'ws']) {
  const dir = 'node_modules/' + name
  const info = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
  if (info.version !== locked[dir].version || Object.keys(info.dependencies || {}).length)
    throw Error('请核对运行时依赖 ' + name)
  dependencies[name] = info.version
  cpSync(dir, resolve(root, dir), { recursive: true, filter: (path) => !path.endsWith('/.DS_Store') })
}
writeFileSync(
  resolve(root, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      private: true,
      type: 'module',
      engines: pkg.engines,
      dependencies,
    },
    null,
    2,
  ) + '\n',
)
// Only this self-contained bundle is mounted into the optional AI container.
await build({
  configFile: false, publicDir: false, ssr: { noExternal: true },
  build: {
    ssr: 'server/ask/service.ts', outDir: resolve(root, 'ai'), target: 'node24',
    rolldownOptions: { output: { entryFileNames: 'service.mjs' } },
  },
})
console.log('Server build: ' + root)
