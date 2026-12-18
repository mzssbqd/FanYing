import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'

export function useMenuPosition(open: boolean, close: () => void, quick: boolean, onOpenChange?: (open: boolean) => void) {
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    onOpenChange?.(true)
    const button = trigger.current!
    const list = menu.current!
    const initialX = window.scrollX
    const initialY = window.scrollY
    function position() {
      const rect = button.getBoundingClientRect()
      const above = rect.top - 16
      const below = innerHeight - rect.bottom - 16
      const height = Math.min(320, list.scrollHeight + 2)
      const up = quick ? above >= height || above > below : below < height && above > below
      // Leave the timeline visible when a playback menu fits above it.
      const trackTop = quick ? button.closest('.control-bar')?.querySelector('.scrubber')?.getBoundingClientRect().top : undefined
      const anchor = trackTop != null && trackTop >= height + 16 ? trackTop : rect.top
      list.style.maxHeight = Math.min(320, up ? above : below) + 'px'
      const left = quick ? rect.left + (rect.width - list.offsetWidth) / 2 : rect.right - list.offsetWidth
      list.style.left = Math.max(8, Math.min(left, innerWidth - list.offsetWidth - 8)) + 'px'
      list.style.top = (up ? anchor - list.offsetHeight - 8 : rect.bottom + 8) + 'px'
    }
    function dismiss(event: Event) {
      // Scrolling the trigger into view can queue a document event until after the menu opens.
      if (event.type === 'scroll' && event.target === document &&
          window.scrollX === initialX && window.scrollY === initialY) return
      const target = event.target as Node
      if (!button.contains(target) && !list.contains(target)) close()
    }
    position()
    window.addEventListener('resize', position)
    document.addEventListener('scroll', dismiss, true)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    return () => {
      onOpenChange?.(false)
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', dismiss, true)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
    }
  }, [open, quick, onOpenChange, close])

  // Keep the menu above clipping containers and inside the active modal or fullscreen layer.
  const host = trigger.current?.closest('dialog') ?? document.fullscreenElement ?? document.body
  return { trigger, menu, host }
}

type PickerProps<T> = {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  disabled?: boolean
  placeholder?: string
  quick?: 'quality'
  onOpenChange?: (open: boolean) => void
}

export function Picker<T extends string | number>({
  label, value, options, onChange, disabled, placeholder, quick, onOpenChange,
}: PickerProps<T>) {
  const id = useId()
  const selected = options.findIndex(([key]) => key === value)
  const [cursor, setCursor] = useState<number | null>(null)
  const open = cursor !== null && !disabled && options.length > 0
  const active = Math.min(cursor ?? 0, options.length - 1)
  const close = useCallback(() => setCursor(null), [])
  const { trigger, menu, host } = useMenuPosition(open, close, !!quick, onOpenChange)
  function choose(index: number) {
    close()
    trigger.current?.focus({ preventScroll: true })
    if (index !== selected) onChange(options[index][0])
  }

  useLayoutEffect(() => {
    const list = menu.current
    const item = list?.children[active] as HTMLElement | undefined
    if (!list || !item) return
    if (item.offsetTop < list.scrollTop || item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2
  }, [open, active])

  function keydown(e: KeyboardEvent) {
    if (!open) {
      if (e.key === ' ' || e.key === 'Enter') e.stopPropagation()
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      setCursor(e.key === 'End' ? options.length - 1 : e.key === 'Home' ? 0 : Math.max(0, selected))
    } else {
      e.stopPropagation()
      switch (e.key) {
        case 'Escape': case 'Tab': close(); break
        case ' ': case 'Enter': choose(active); break
        case 'Home': setCursor(0); break
        case 'End': setCursor(options.length - 1); break
        case 'ArrowUp': case 'ArrowLeft': setCursor(Math.max(0, active - 1)); break
        case 'ArrowDown': case 'ArrowRight': setCursor(Math.min(options.length - 1, active + 1)); break
        default: return
      }
      if (e.key === 'Tab') return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  return <>
    <button type="button" className={'picker' + (quick ? ' quick-' + quick : '')}
      ref={trigger} role="combobox" aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? id + active : undefined}
      disabled={disabled || !options.length} onKeyDown={keydown}
      onClick={e => {
        e.currentTarget.focus({ preventScroll: true })
        setCursor(open ? null : Math.max(0, selected))
      }}>
      <span>{options[selected]?.[1] ?? placeholder ?? options[0]?.[1]}</span>
      {!quick && <ChevronDown size={15} />}
    </button>
    {open && createPortal(
      <div ref={menu} id={id} role="listbox" aria-label={label}
        className={'picker-list' + (quick ? ' video-menu ' + quick : '')}
        onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()}>
        {options.map(([key, text], i) => (
          <div key={key} role="option" id={id + i} aria-selected={selected === i}
            data-active={active === i} onClick={() => choose(i)}>
            {text}
            {selected === i && <Check size={16} />}
          </div>
        ))}
      </div>, host)}
  </>
}
