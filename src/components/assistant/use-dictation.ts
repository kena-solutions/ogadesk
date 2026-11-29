'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// Voice input with the browser's own speech recognition (Chrome, Edge, Safari). Nothing is recorded or uploaded by us.
// Where the browser lacks it, `supported` is false and the button is not shown.

interface RecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean
  start: () => void; stop: () => void; abort: () => void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
}
type Ctor = new () => RecognitionLike

const LANG: Record<string, string> = { en: 'en-US', fr: 'fr-FR', es: 'es-ES', pt: 'pt-BR', ko: 'ko-KR', ar: 'ar-SA', hi: 'hi-IN', id: 'id-ID', sw: 'sw-KE' }

function ctor(): Ctor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** `onText` gets the whole transcript so far for this dictation (interim + final); replace, don't append. */
export function useDictation(locale: string, onText: (transcript: string) => void) {
  const [listening, setListening] = useState(false)
  const rec = useRef<RecognitionLike | null>(null)
  const cb = useRef(onText)
  useEffect(() => { cb.current = onText }, [onText])
  const [supported] = useState(() => ctor() !== null)

  const stop = useCallback(() => { rec.current?.stop() }, [])
  const start = useCallback(() => {
    const C = ctor()
    if (!C || rec.current) return
    const r = new C()
    r.lang = LANG[locale] ?? 'en-US'
    r.continuous = true
    r.interimResults = true
    r.onresult = (e) => {
      let text = ''
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript
      cb.current(text.trim())
    }
    const done = () => { rec.current = null; setListening(false) }
    r.onend = done
    r.onerror = done
    rec.current = r
    setListening(true)
    try { r.start() } catch { done() }
  }, [locale])

  useEffect(() => () => { rec.current?.abort(); rec.current = null }, [])
  return { supported, listening, start, stop }
}
