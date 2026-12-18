import { serverName } from './src/data/brand.ts'
import { defineConfig } from 'vite'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const shaders = resolve(existsSync('assets/shaders') ? 'assets/shaders' : '../assets/shaders')

let isCloud = false
export default defineConfig({
  resolve: { alias: { '@shaders': shaders } },
  build: {
    target: ['safari16', 'chrome110', 'firefox115'],
    rolldownOptions: {
      onwarn(warning, warn) {
        // lucide ships React Server Components directives. This app has only a client bundle.
        if (
          warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
          warning.message.includes('lucide-react/') &&
          warning.message.includes('use client')
        )
          return
        warn(warning)
      },
    },
  },
  plugins: [
    {
      name: 'kazumi-offline',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          if (!isCloud) return html
          return html
            .replace('/src/main.tsx', '/src/server-main.ts')
            .replace(/<title>[^<]*<\/title>/,
              `<meta name="apple-mobile-web-app-title" content="${serverName}" />\n    <title>${serverName}</title>`)
        },
      },
      configResolved(config) {
        isCloud = config.mode === 'cloud'
      },
      buildStart() {
        this.addWatchFile('src/sw.js')
      },
      // Vite finishes patching dynamic imports and CSS after generateBundle.
      // Precompress exactly the files the browser will execute.
      writeBundle(options, bundle) {
        if (this.environment.mode === 'build' && this.environment.config.mode === 'sites') return
        if (!options.dir) return
        for (const name of Object.keys(bundle)) {
          if (!/^assets\/.*\.(js|css)$/.test(name)) continue
          const file = join(options.dir, name)
          writeFileSync(file + '.gz', gzipSync(readFileSync(file), { level: 8 }))
        }
      },
      generateBundle(_, bundle) {
        const version = JSON.parse(readFileSync('package.json', 'utf8')).version
        const code = Object.keys(bundle).find((file) => /^assets\/index-.*\.js$/.test(file))
        const assets = Object.keys(bundle).filter((f) => f.startsWith('assets/'))
        const publicFiles = [
          'symbol.svg',
          'fonts/display.woff2',
          'manifest.webmanifest',
          'icon-192.png',
          'icon-512.png',
        ]
        const files = ['/', ...publicFiles, ...assets]
        const worker = readFileSync('src/sw.js', 'utf8')
        const h = createHash('sha256')
          .update(files.join())
          .update(worker)
          .update(version)
          .update(readFileSync('index.html'))
        for (const file of publicFiles) {
          const name = 'public/' + file
          this.addWatchFile(name)
          h.update(readFileSync(name))
        }
        if (isCloud) {
          const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
          const source = JSON.stringify({ ...manifest, name: serverName, short_name: serverName })
          this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source })
          h.update(source)
        }
        const hash = h.digest('hex').slice(0, 16)
        this.emitFile({
          type: 'asset',
          fileName: 'anime4k-license.txt',
          source: readFileSync(join(shaders, 'LICENSE'), 'utf8'),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: 'const build=' + JSON.stringify({ files, hash }) + '\n' + worker,
        })
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ version, code, hash }),
        })
      },
    },
  ],
})
