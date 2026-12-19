// Run with node test/scrub.browser.mjs. Real media and gestures, served locally.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const dir = mkdtempSync(join(tmpdir(), 'kazumi-seek-test-'))
const video = join(dir, 'fixture.mp4')
const id = '/__scrub-fixture.tsx'
const fixture = `
import React, { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Overlays } from '/src/player/overlay.tsx'
import { updatePrefs } from '/src/data/store.ts'
import { Scrubber } from '/src/player/scrub.tsx'
import '/src/style.css'
import '/src/player/watch.css'
updatePrefs({danmaku:true, danmakuSources:['DanDanPlay']})
const paints = []
window.__danmakuPaints = paints
const draw = CanvasRenderingContext2D.prototype.fillText
CanvasRenderingContext2D.prototype.fillText = function(text,x,y,maxWidth) {
  paints.push({text,y})
  return maxWidth ? draw.call(this,text,x,y,maxWidth) : draw.call(this,text,x,y)
}
const dots = [
  {time:0,type:4,color:'#fff',source:'DanDanPlay',text:'Before seek'},
  {time:8,type:4,color:'#fff',source:'DanDanPlay',text:'After seek'},
]
const cache = new Map()
const media = { url: '/fixture.mp4', hls: false, signal: new AbortController().signal }
function Fixture() {
  const video = useRef(null)
  return <><video ref={video} src="/fixture.mp4" preload="metadata" muted />
    <div className="stage" style={{position:"absolute",top:0,width:300,height:240}}><Overlays video={video} captions={[]} dots={dots} /></div>
    <div className="control-bar" style={{position:'absolute',top:290,width:'min(92vw, 550px)'}}>
      <Scrubber video={video} media={media} cache={cache} lowMemory={false} time={0} length={12} buffer={0} controls={() => {}} />
    </div>
  </>
}
createRoot(document.getElementById('root')).render(<Fixture />)
`
let server, browser
try {
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=d=12:s=192x108:r=8','-c:v','libx264','-g','8','-movflags','+faststart',video])
  const bytes = readFileSync(video)
  server = await createServer({configFile:false, cacheDir:join(dir,"vite"), optimizeDeps:{noDiscovery:true,include:["react","react-dom","react-dom/client","react/jsx-dev-runtime","react/jsx-runtime"]}, esbuild:{jsx:'automatic'}, server:{host:'127.0.0.1',port:0},plugins:[{
    name:'fixture', configureServer({middlewares}) {
      middlewares.use((req,res,next) => {
        if (req.url === '/scrub-test') {
          res.setHeader('Content-Type','text/html')
          return res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="'+id+'"></script>')
        }
        if (req.url === '/fixture.mp4') {
          res.setHeader('Content-Type','video/mp4')
          res.setHeader('Accept-Ranges','bytes')
          const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
          if (!m) return res.end(bytes)
          const start=Number(m[1]), end=m[2] ? Number(m[2]) : bytes.length - 1
          res.writeHead(206, {'Content-Range':`bytes ${start}-${end}/${bytes.length}`})
          return res.end(bytes.subarray(start,end+1))
        }
        next()
      })
    }, resolveId(path) { if (path === id) return process.cwd()+id },
    load(path) { if (path.endsWith(id)) return fixture },
  }]})
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/scrub-test`
  browser = await chromium.launch({...(process.env.CHROME_CHANNEL && { channel:process.env.CHROME_CHANNEL })})
  for (const touch of [false, true]) {
    const page = await browser.newPage({hasTouch:touch, isMobile:touch, viewport:{width:touch?390:960,height:680}})
    page.on("pageerror", error => console.error(error))

    await page.goto(url)
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 1, undefined, {timeout:8000})
    await page.waitForFunction(() => window.__danmakuPaints?.some(p => p.text==='Before seek' && p.y>180))
    const box = await page.getByRole('slider').boundingBox()
    assert.ok(box)
    const x = (at) => Math.round(box.x + box.width * at)
    const y = Math.round(box.y + box.height/2)
    let down, move, up
    if (touch) {
      const cdp = await page.context().newCDPSession(page)
      const send = (type, at) => cdp.send('Input.dispatchTouchEvent', {type,touchPoints:at==null?[]:[{x:x(at),y}]})
      down = () => send('touchStart',.2); move = () => send('touchMove',.71); up = () => send('touchEnd')
    } else {
      down = async () => { await page.mouse.move(x(.2),y); await page.mouse.down() }
      move = () => page.mouse.move(x(.71),y,{steps:12}); up = () => page.mouse.up()
    }
    if (!touch) {
      for (const edge of [0.01, 0.99]) {
        await page.mouse.move(x(edge), y)
        await page.locator('.seek-preview img').waitFor()
        const preview = await page.locator('.seek-preview').boundingBox()
        assert(preview.x >= box.x - 1 && preview.x + preview.width <= box.x + box.width + 1)
        assert.equal(await page.locator('video').evaluate(v=>v.currentTime), 0)
      }
    }
    await down()
    await move()
    await page.locator('.seek-preview img').waitFor({timeout:8000})
    assert.equal(await page.locator('.seek-preview span').textContent(), '00:08')
    assert.equal(await page.locator('video').evaluate(v=>v.currentTime),0,'drag must not seek playback')
    await page.evaluate(() => { window.__danmakuPaints.length = 0 })
    await up()
    await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 8.5) < .3)
    await page.waitForFunction(() => window.__danmakuPaints?.some(p => p.text==='After seek' && p.y>180))
    assert.equal(await page.evaluate(() => window.__danmakuPaints.some(p=>p.text==='Before seek')), false)
    await page.close()
  }
  console.log('Desktop and touch: thumbnail before release, one seek on release, correct danmaku at the target.')
} finally {
  await browser?.close()
  await server?.close()
  rmSync(dir,{recursive:true,force:true})
}
