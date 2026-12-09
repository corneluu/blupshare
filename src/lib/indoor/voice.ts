// Guidance voice: Piper (neural, Romanian) from the Iulius server when /api/tts/status says it is available,
// otherwise (or when a phrase fails / takes > 2.5 s) the phone's speechSynthesis with a ro-RO voice. Ported from Iulius app.js.
// iOS only lets a page play audio after a tap, so unlock() must run inside the "Pornește ghidarea" tap.
import { read, remove, write } from '../store'
import { apiBase } from './engine'

export type Speaker = {
  muted: boolean
  setMuted(m: boolean): void
  unlock(): void
  say(text: string, urgent?: boolean, force?: boolean): void
  stop(): void
  prefetch(phrases: string[], keep: () => boolean): void
}

const MUTE = 'blup-indoor-mute'
const GET_MS = 2500 // Piper slower than this → phone voice for this phrase

// 25 ms of silence, played inside the user's tap so iOS later lets the same element speak
function silence() {
  const b = new DataView(new ArrayBuffer(444))
  const w = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)))
  w(0, 'RIFF'); b.setUint32(4, 436, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true)
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true)
  b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, 400, true)
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
}

export class Voice implements Speaker {
  muted = read(MUTE) === '1'
  piper = false
  private el: HTMLAudioElement | null = null
  private cache = new Map<string, Promise<Blob | null>>()
  private gen = 0
  private busy = false
  private next: string | null = null
  private pf = 0
  private api = apiBase()

  constructor() {
    fetch(this.api + 'tts/status').then((r) => r.json()).then((j) => (this.piper = j.available === true)).catch(() => {})
  }

  setMuted(m: boolean) {
    this.muted = m
    if (m) {
      write(MUTE, '1')
      this.stop()
    } else remove(MUTE)
  }

  unlock() {
    try {
      this.el ??= new Audio()
      this.el.src = silence()
      this.el.play().catch(() => {})
    } catch { /* no audio */ }
  }

  // one request per phrase, shared by prefetch and say; null on error; at most 120 phrases kept
  private blob(text: string) {
    let p = this.cache.get(text)
    if (p) return p
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 20_000)
    p = fetch(this.api + 'tts?t=' + encodeURIComponent(text), { signal: ac.signal })
      .then((r) => (r.ok ? r.blob() : null))
      .catch(() => null)
      .then((b) => {
        clearTimeout(timer)
        if (!b) this.cache.delete(text)
        return b
      })
    this.cache.set(text, p)
    if (this.cache.size > 120) this.cache.delete(this.cache.keys().next().value!)
    return p
  }

  private play(b: Blob) {
    return new Promise<boolean>((res) => {
      const a = this.el!, u = URL.createObjectURL(b)
      const fin = (ok: boolean) => {
        URL.revokeObjectURL(u)
        res(ok)
      }
      a.onended = () => fin(true)
      a.onerror = () => fin(false)
      a.src = u
      a.play().catch(() => fin(false))
    })
  }

  private async piperSay(text: string) {
    const gen = ++this.gen
    this.busy = true
    const b = await Promise.race([this.blob(text), new Promise<null>((r) => setTimeout(r, GET_MS, null))])
    if (gen !== this.gen) return
    const ok = b ? await this.play(b) : false
    if (gen !== this.gen) return
    this.busy = false
    if (!ok) this.phone(text)
    else if (this.next) {
      const t = this.next
      this.next = null
      void this.piperSay(t)
    }
  }

  private phone(text: string) {
    const ss = window.speechSynthesis
    if (!ss) return
    try {
      if (ss.pending) ss.cancel() // old announcements no longer matter
      const u = new SpeechSynthesisUtterance(text)
      const v = ss.getVoices().find((x) => /^ro\b/i.test(x.lang))
      if (v) {
        u.voice = v
        u.lang = v.lang
      } else u.lang = 'ro-RO'
      ss.speak(u)
    } catch { /* no voice */ }
  }

  // urgent ("Acum", arrival, "Recalculez") cuts what is playing; otherwise a new phrase waits (one waiting, the newest)
  say(text: string, urgent = false, force = false) {
    if (this.muted && !force) return
    if (!this.piper || !this.el) return this.phone(text)
    if (this.busy && !urgent) {
      this.next = text
      return
    }
    this.next = null
    this.el.pause()
    void this.piperSay(text)
  }

  stop() {
    this.gen++
    this.busy = false
    this.next = null
    this.pf++
    this.el?.pause()
    window.speechSynthesis?.cancel()
  }

  // the route's phrases one by one in the background (Piper synthesises one at a time); stops on a newer prefetch or when keep() is false
  prefetch(phrases: string[], keep: () => boolean) {
    if (this.muted || !this.piper) return
    const pf = ++this.pf
    void (async () => {
      for (const t of phrases) {
        if (pf !== this.pf || !keep()) return
        if (!this.cache.has(t)) await this.blob(t)
      }
    })()
  }
}
