import { hosted } from '../data/prefs.ts'
import { useEffect, useRef, useState } from 'react'
import { usePrefs, notify } from '../data/store.ts'
import { message } from '../data/request.ts'
import type { VideoRef } from './playback.ts'

const shaders = {
  S: () => import('@shaders/Anime4K_Upscale_CNN_x2_S.glsl?raw'),
  M: () => import('@shaders/Anime4K_Upscale_CNN_x2_M.glsl?raw'),
  VL: () => import('@shaders/Anime4K_Upscale_CNN_x2_VL.glsl?raw'),
}
const vertex = `#version 300 es
out vec2 pos;
void main(){
  vec2 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  pos=uv;
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`
// The repository's mpv shaders are a sequence of convolution passes. Preserve
// signed intermediate results and flip only the final pass for the WebGL canvas.
function fragment(source: string, bind: string[], last: boolean) {
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 pos;
out vec4 outputColor;
${bind
  .map(
    (name, i) => `uniform sampler2D t${i};
#define ${name}_pos ${last ? 'vec2(pos.x,1.-pos.y)' : 'pos'}
#define ${name}_size vec2(textureSize(t${i},0))
#define ${name}_pt (1.0/${name}_size)
#define ${name}_tex(p) texture(t${i},p)
#define ${name}_texOff(p) texture(t${i},${name}_pos+(p)*${name}_pt)`,
  )
  .join('\n')}
${source}
void main(){outputColor=${last ? 'vec4(hook().rgb,1.0)' : 'hook()'};}`
}
function setup(canvas: HTMLCanvasElement, video: HTMLVideoElement, file: string) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  })
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')))
    throw Error('设备不支持 WebGL 2 浮点渲染')
  const w = video.videoWidth,
    h = video.videoHeight
  const blocks = file.split(/(?=^\/\/!DESC )/m).filter((b) => b.startsWith('//!DESC'))
  if (!blocks.length) throw Error('着色器没有可执行的通道')
  if (
    w * h * (blocks.length * 8 + 16) > 448 * 1024 ** 2 ||
    Math.max(w, h) * 2 > gl.getParameter(gl.MAX_TEXTURE_SIZE)
  )
    throw Error('视频尺寸过大，请选择较低的画质或较小的模型')
  canvas.width = w * 2
  canvas.height = h * 2
  const cleanup: (() => void)[] = []
  const dispose = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(null)
    cleanup.reverse().forEach((fn) => fn())
  }
  function compile(type: number, code: string) {
    const shader = gl!.createShader(type)!
    cleanup.push(() => gl!.deleteShader(shader))
    gl!.shaderSource(shader, code)
    gl!.compileShader(shader)
    if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS))
      throw Error('着色器编译失败 · ' + gl!.getShaderInfoLog(shader)?.slice(0, 120))
    return shader
  }
  function texture(input: boolean) {
    const tex = gl!.createTexture()!
    cleanup.push(() => gl!.deleteTexture(tex))
    gl!.bindTexture(gl!.TEXTURE_2D, tex)
    const filter = input ? gl!.LINEAR : gl!.NEAREST
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, filter)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, filter)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE)
    gl!.texStorage2D(gl!.TEXTURE_2D, 1, input ? gl!.RGBA8 : gl!.RGBA16F, w, h)
    return tex
  }
  try {
    const vert = compile(gl.VERTEX_SHADER, vertex)
    const input = texture(true)
    const textures = new Map([['MAIN', input]])
    const passes = blocks.map((block) => {
      const bind = [...block.matchAll(/^\/\/!BIND (\w+)/gm)].map((m) => m[1])
      const save = block.match(/^\/\/!SAVE (\w+)/m)?.[1] || 'MAIN'
      const last = save === 'MAIN'
      if (bind.length > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))
        throw Error('GPU 纹理单元不足，请改用较小的模型')
      const prog = gl.createProgram()!
      cleanup.push(() => gl.deleteProgram(prog))
      gl.attachShader(prog, vert)
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragment(block, bind, last)))
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error('显卡无法链接当前模型')
      gl.useProgram(prog)
      const read = bind.map((n, i) => {
        const tex = textures.get(n)
        if (!tex) throw Error('着色器缺少输入 ' + n)
        gl.uniform1i(gl.getUniformLocation(prog, 't' + i), i)
        return tex
      })
      const target = last ? null : gl.createFramebuffer()
      if (!last) {
        cleanup.push(() => gl.deleteFramebuffer(target))
        const tex = texture(false)
        textures.set(save, tex)
        gl.bindFramebuffer(gl.FRAMEBUFFER, target)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error('设备不支持该渲染缓冲区')
      }
      return { prog, read, target }
    })
    function draw() {
      if (!gl || gl.isContextLost()) throw Error('GPU 上下文已丢失')
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, input)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video)
      for (const { prog, read, target } of passes) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target)
        gl.viewport(0, 0, target ? w : w * 2, target ? h : h * 2)
        gl.useProgram(prog)
        read.forEach((tex, i) => {
          gl.activeTexture(gl.TEXTURE0 + i)
          gl.bindTexture(gl.TEXTURE_2D, tex)
        })
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      if (gl.getError() !== gl.NO_ERROR) throw Error('超分辨率渲染失败')
    }
    return { draw, dispose, w, h }
  } catch (e) {
    dispose()
    throw e
  }
}
export function Upscale({ video, src }: { video: VideoRef; src: string }) {
  const { resolution } = usePrefs()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [active, show] = useState(false)
  useEffect(() => {
    const v = video.current,
      el = canvas.current
    show(false)
    if (!v || !el || !src || resolution === 'off') return
    let pipeline: ReturnType<typeof setup> | undefined,
      ended = false,
      id = 0
    const native = typeof v.requestVideoFrameCallback === 'function'
    function stop() {
      ended = true
      if (native) v?.cancelVideoFrameCallback(id)
      else cancelAnimationFrame(id)
      pipeline?.dispose()
      pipeline = undefined
    }
    function fail(e: unknown) {
      stop()
      show(false)
      notify(
        '已恢复原画 · ' +
          ((e as Error).name === 'SecurityError'
            ? hosted
              ? '视频源不允许读取画面，请更换来源'
              : '视频源不允许读取画面，可切换中转'
            : message(e)),
      )
    }
    shaders[resolution as keyof typeof shaders]()
      .then(({ default: source }) => {
        function render() {
          if (ended || !v || !el) return
          try {
            if (v.readyState >= 2 && v.videoWidth && !document.hidden) {
              if (!pipeline || pipeline.w !== v.videoWidth || pipeline.h !== v.videoHeight) {
                pipeline?.dispose()
                pipeline = setup(el, v, source)
              }
              pipeline.draw()
              show(true)
            }
            id = native ? v.requestVideoFrameCallback(render) : requestAnimationFrame(render)
          } catch (e) {
            fail(e)
          }
        }
        render()
      })
      .catch(fail)
    return stop
  }, [resolution, video, src])
  return resolution !== 'off' ? (
    <canvas className="upscale" ref={canvas} aria-label="Anime4K" hidden={!active} />
  ) : null
}
