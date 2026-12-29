'use client'

import { useCallback, useEffect, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { cn } from '@/lib/utils'
import { AssistantAvatar } from './avatar'
import { endDrag, moveDrag, startDrag, type DragState } from './launcher-drag'
import { fromPixels, nudge, parseStored, serialize, toPixels, type Pos } from './launcher-position'

const STORAGE_KEY = 'assistant.launcher'
/** The button is size-12 (48px); used for placement at render time, where the DOM cannot be measured. */
const BUTTON_SIZE = { width: 48, height: 48 }

function load(): Pos | null {
  try { return typeof window === 'undefined' ? null : parseStored(localStorage.getItem(STORAGE_KEY)) } catch { return null }
}
function save(pos: Pos) {
  try { localStorage.setItem(STORAGE_KEY, serialize(pos)) } catch { /* private mode: it just will not be remembered */ }
}

/**
 * The floating assistant button. It sits bottom-right until the person drags it somewhere else (it may be covering a Save
 * button); the spot is remembered. A click or tap opens the assistant; a drag never does. Shift + arrow keys move it too.
 */
export function AssistantLauncher({ label, hint, onOpen, onPlace }: {
  label: string
  hint: string
  onOpen: () => void
  /** Where it has been dragged to (null: still in its corner), for whatever sits beside it. */
  onPlace?: (at: { left: number; top: number } | null) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const drag = useRef<DragState | null>(null)
  const swallowClick = useRef(false)
  const posRef = useRef<Pos | null>(null)
  const [pos, setPos] = useState<Pos | null>(() => load())
  const [dragging, setDragging] = useState(false)
  const [, rerender] = useReducer((n: number) => n + 1, 0)

  // A saved spot is a fraction of the free space, so a resized window re-places it (and keeps it on screen).
  useEffect(() => {
    window.addEventListener('resize', rerender)
    return () => window.removeEventListener('resize', rerender)
  }, [])

  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })
  const sizeOf = () => { const r = ref.current?.getBoundingClientRect(); return r && r.width > 0 ? { width: r.width, height: r.height } : BUTTON_SIZE }

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    drag.current = startDrag(e, rect)
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return
    const r = moveDrag(drag.current, e, viewport(), sizeOf())
    drag.current = r.state
    if (r.pos) { posRef.current = r.pos; setDragging(true); setPos(r.pos) }
  }

  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    if (endDrag(d).wasDrag) {
      // The click that follows a drag must not open the chat. Reset in case the browser sends no click at all.
      swallowClick.current = true
      setTimeout(() => { swallowClick.current = false }, 0)
      if (posRef.current) save(posRef.current)
    }
    setDragging(false)
  }

  const onClick = () => {
    if (swallowClick.current) { swallowClick.current = false; return }
    onOpen()
  }

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? nudge(e.key) : null
    if (!step) return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const next = fromPixels(r.left + step.dx, r.top + step.dy, viewport(), sizeOf())
    posRef.current = next
    setPos(next)
    save(next)
  }, [])

  const placed = pos ? toPixels(pos, viewport(), BUTTON_SIZE) : null
  const left = placed?.left
  const top = placed?.top
  useEffect(() => {
    onPlace?.(left === undefined || top === undefined ? null : { left, top })
  }, [left, top, onPlace])

  return (
    <button
      ref={ref} type="button" aria-label={label} title={`${label} · ${hint}`}
      onClick={onClick} onKeyDown={onKeyDown}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish}
      style={placed ? { left: placed.left, top: placed.top, right: 'auto', bottom: 'auto' } : undefined}
      className={cn(
        'fixed z-40 touch-none select-none rounded-full ring-2 ring-background focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/50',
        !placed && 'bottom-5 right-5 max-lg:bottom-20',
        dragging ? 'cursor-grabbing scale-105 shadow-2xl' : 'cursor-grab shadow-lg transition-transform hover:scale-105',
      )}
    >
      <AssistantAvatar className="pointer-events-none size-12" />
    </button>
  )
}
