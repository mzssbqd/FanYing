import { useCallback, useId, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FastForward } from 'lucide-react'
import { Picker, useMenuPosition } from './picker.tsx'
import { usePrefs, updatePrefs } from '../data/store.ts'
import { cloud, defaults, type Prefs } from '../data/prefs.ts'
import { speedRange } from '../player/playback.ts'
type Key<T> = { [K in keyof Prefs]: Prefs[K] extends T ? K : never }[keyof Prefs]
type Label = { label: string; hint?: ReactNode }
export function Option({ label, hint, children }: { children: ReactNode } & Label) {
  return (
    <label className="option">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </label>
  )
}
export function Flag({ name, ...props }: { name: Key<boolean> } & Label) {
  const prefs = usePrefs()
  return (
    <Option {...props}>
      <input
        type="checkbox"
        role="switch"
        checked={prefs[name]}
        onChange={(e) => updatePrefs({ [name]: e.target.checked })}
      />
    </Option>
  )
}
export function Choice({
  name,
  values,
  ...props
}: { name: Key<number | string>; values: readonly (readonly [number | string, string])[] } & Label) {
  const prefs = usePrefs()
  return (
    <Option {...props}>
      <Picker label={props.label} value={prefs[name]} options={values}
        onChange={value => updatePrefs({ [name]: value })} />
    </Option>
  )
}
export function Range({
  name,
  min = 0,
  max,
  step = 1,
  unit = '',
  ...props
}: { name: Key<number>; min?: number; max: number; step?: number; unit?: string } & Label) {
  const prefs = usePrefs()
  return (
    <Option {...props}>
      <span className="range">
        <input
          type="range"
          style={{ '--pos': (prefs[name] - min) / (max - min) * 100 + '%' } as CSSProperties}
          min={min}
          max={max}
          step={step}
          value={prefs[name]}
          onChange={(e) => updatePrefs({ [name]: Number(e.target.value) })}
        />
        <output>
          {prefs[name]}
          {unit}
        </output>
      </span>
    </Option>
  )
}
export function videoLevels(heights: number[]) {
  return [[-1, '自动'] as const, ...heights.map((height, i) => [i, height ? height + 'p' : '线路 ' + (i + 1)] as const)]
}
export function SpeedControl({ rate, onOpenChange }: { rate: number; onOpenChange: (open: boolean) => void }) {
  const { speed } = usePrefs()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const { trigger, menu, host } = useMenuPosition(open, close, true, onOpenChange)
  const id = useId()
  const percent = (rate: number) => 100 * (rate - speedRange.min) / (speedRange.max - speedRange.min) + '%'
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [open, menu])
  return <>
    <button type="button" className="picker quick-speed" ref={trigger} aria-label="倍速"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
      {rate}×
    </button>
    {open && createPortal(
      <div className="picker-list video-menu speed-panel" ref={menu} id={id}
        onKeyDown={e => {
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault()
            e.stopPropagation()
            close()
            trigger.current?.focus({ preventScroll: true })
          }
        }}>
        <label htmlFor={id + '-rate'}>
          <FastForward size={17} fill="currentColor" aria-hidden />
          播放速度 <strong>{speed}×</strong>
        </label>
        <input id={id + '-rate'} type="range" aria-label="播放速度" aria-valuetext={speed + '倍'}
          {...speedRange} value={speed} style={{ '--pos': percent(speed) } as CSSProperties}
          onChange={e => updatePrefs({ speed: e.currentTarget.valueAsNumber })} />
        <div className="speed-scale" aria-hidden="true">
          {[0.25, 1, 2, 3, 4].map(rate =>
            <span key={rate} data-active={rate === speed} style={{ left: percent(rate) }}>{rate}×</span>)}
        </div>
      </div>, host)}
  </>
}
export const fitOptions = [
  ['contain', '自适应'],
  ['cover', '裁剪填满'],
  ['fill', '拉伸'],
  ['scale-down', '原始尺寸'],
] as const
export const qualityOptions = [
  ['off', '关闭'],
  ['S', 'Anime4K · S'],
  ['M', 'Anime4K · M'],
  ['VL', 'Anime4K · VL'],
] as const
export function VideoOptions({ heatHint }: { heatHint?: string }) {
  return (
    <>
      <Range label="播放速度" name="speed" {...speedRange} unit="×" />
      <Choice label="画面比例" name="fit" values={fitOptions} />
      <Choice
        label="超分辨率"
        name="resolution"
        values={qualityOptions}
        hint="2 倍放大，需要 WebGL 2 和视频像素访问权限"
      />
      <Flag label="高能进度条" name="heatBar" hint={heatHint ?? '根据弹幕密度绘制，隐藏画面弹幕时仍可显示'} />
      <Flag label="进度条预览图" name="seekPreview" hint="悬停或拖动时预览画面，关闭后只显示时间" />
      <Flag label="自动连播" name="autoNext" />
      <Flag label="记住进度" name="resume" hint="再次打开时从离开的位置继续" />
      <Range name="intro" max={300} step={5} label="跳过片头" unit=" 秒" />
      <Range name="outro" max={300} step={5} label="跳过片尾" unit=" 秒" />
    </>
  )
}
function CaptionColor() {
  const { captionColor } = usePrefs()
  const [draft, edit] = useState<string>()
  return (
    <div className="option caption-color">
      <label htmlFor="caption-hex">字幕颜色</label>
      <div className="row">
        {['#ffffff', '#ffe55c', '#a6f4ff', '#a4ffbc', '#ffb3cb', '#161619'].map(color => (
          <button type="button" key={color} aria-label={'字幕颜色 ' + color}
            aria-pressed={color === captionColor} style={{ backgroundColor: color }}
            onClick={() => updatePrefs({ captionColor: color })} />
        ))}
        <input id="caption-hex" value={draft ?? captionColor} maxLength={7} spellCheck={false}
          style={{ borderBottomColor: captionColor }}
          onChange={e => {
            const value = e.target.value
            edit(value)
            if (/^#?[\da-f]{6}$/i.test(value))
              updatePrefs({ captionColor: '#' + value.slice(-6).toLowerCase() })
          }}
          onBlur={() => edit(undefined)} />
      </div>
    </div>
  )
}
export function CaptionOptions() {
  return (
    <>
      <Range name="captionOffset" min={-30} max={30} step={0.1} label="时间偏移" unit=" 秒" />
      <Range name="captionSize" min={12} max={50} label="字幕大小" />
      <Range name="captionPosition" min={2} max={80} label="距离底部" unit="%" />
      <CaptionColor />
    </>
  )
}
export function DanmakuOptions() {
  const p = usePrefs()
  return (
    <>
      <Flag name="danmaku" label="显示弹幕" />
      <Flag name="danmakuAuto" label="自动匹配剧集" hint={cloud ? '按作品和集数匹配，未匹配时可手动选集' : '通过服务端连接弹弹play，需要配置凭据'} />
      <Choice
        name="danmakuCh"
        label={cloud ? '简繁转换（弹弹play）' : '简繁转换'}
        values={[
          [0, '不转换'],
          [1, '转为简体'],
          [2, '转为繁体'],
        ]}
      />
      <Range name="danmakuOffset" min={-90} max={90} step={0.5} label="时间偏移" unit=" 秒" />
      <Range name="danmakuSize" min={12} max={50} label="字号" />
      <Range name="danmakuWeight" min={300} max={900} step={100} label="字重" />
      <Range name="danmakuOutline" min={0} max={6} label="描边" />
      <Range name="danmakuDuration" min={3} max={18} label="显示时长" unit=" 秒" />
      <Range name="danmakuArea" min={10} max={100} step={5} label="显示区域" unit="%" />
      <Range name="danmakuGap" min={0} max={24} label="行距" />
      <Range name="danmakuOpacity" min={10} max={100} step={5} label="不透明度" unit="%" />
      <Flag name="danmakuFollow" label="速度跟随播放倍速" />
      <Flag name="danmakuDense" label="允许弹幕重叠" />
      <Flag name="danmakuColor" label="保留彩色" />
      <Flag name="danmakuUnique" label="合并短时间内的重复弹幕" />
      <Flag name="danmakuScroll" label="滚动弹幕" />
      <Flag name="danmakuTop" label="顶部弹幕" />
      <Flag name="danmakuBottom" label="底部弹幕" />
      <div className="form-field">
        显示来源
        <div className="check-row">
          {defaults.danmakuSources.map((k) => (
            <label className="row" key={k}>
              <input
                type="checkbox"
                checked={p.danmakuSources.includes(k)}
                onChange={(e) =>
                  updatePrefs({
                    danmakuSources: e.target.checked
                      ? [...p.danmakuSources, k]
                      : p.danmakuSources.filter((s) => s !== k),
                  })
                }
              />
              {k}
            </label>
          ))}
        </div>
      </div>
      <label className="form-field">
        屏蔽词 · 每行一个
        <textarea
          placeholder="输入要屏蔽的词语"
          value={p.muteWords}
          onChange={(e) => updatePrefs({ muteWords: e.target.value })}
        />
      </label>
    </>
  )
}
