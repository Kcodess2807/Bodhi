"use client"

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import { Captions, Code2, Keyboard, Mic, MicOff, PhoneOff, Send, VideoOff } from "lucide-react"
import { VoiceOrb } from "@/components/interview/VoiceOrb"
import type { LiveError, LiveStatus, SpeechMetrics, Turn } from "@/hooks/useLiveInterview"
import { cn } from "@/lib/utils"

export const PHASE_LABELS: Record<string, string> = {
  intro: "Introduction",
  technical: "Technical",
  behavioral: "Behavioral",
  dsa: "Coding",
  project: "Projects",
  wrapup: "Wrap-up",
}
const CODE_PHASES = ["technical", "dsa"]

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>
  interviewer: string
  status: LiveStatus
  phase: string
  demo: boolean
  turns: Turn[]
  interim: string
  metrics: SpeechMetrics | null
  error: LiveError | null
  muted: boolean
  speechAvailable: boolean
  cameraAvailable: boolean
  cameraError: string
  attention: number | null
  flags: number
  ending: boolean
  getLevel: () => number
  onToggleMute: () => void
  onAnswer: (text: string) => void
  onEditorChange: (content: string) => void
  onEnd: () => void
}

function statusText(p: Props) {
  if (p.ending) return "Wrapping up"
  if (p.status === "connecting") return `${p.interviewer} is joining`
  if (p.status === "reconnecting") return "Connection lost. Reconnecting"
  if (p.status === "ended") return "Interview complete"
  if (p.status === "speaking") return `${p.interviewer} is speaking`
  if (p.status === "thinking") return `${p.interviewer} is thinking`
  if (!p.speechAvailable) return "Type your answer below"
  if (p.muted) return "You're muted"
  return "Listening. Go ahead"
}

export function InterviewSessionView(p: Props) {
  const [tab, setTab] = useState<"transcript" | "code">("transcript")
  const [typing, setTyping] = useState(false)
  const endDialog = useRef<HTMLDialogElement>(null)

  const canCode = CODE_PHASES.includes(p.phase)
  const showTyping = typing || !p.speechAvailable
  const lastBodhi = p.turns.findLast((t) => t.speaker === "bodhi")?.text
  const caption =
    p.interim || (p.status === "thinking" ? p.turns.at(-1)?.text : lastBodhi) || ""

  // Bring the editor forward when a coding round starts.
  const [lastPhase, setLastPhase] = useState(p.phase)
  if (p.phase !== lastPhase) {
    setLastPhase(p.phase)
    setTab(p.phase === "dsa" ? "code" : canCode ? tab : "transcript")
  }

  return (
    <div className="min-h-dvh lg:h-dvh flex flex-col bg-[#F7F5F3] text-[#37322F] font-sans">
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 h-16 border-b border-[#37322F]/10">
        <span className="text-xl font-bold tracking-tight">Bodhi</span>
        {p.demo ? (
          <span className="text-sm text-[#37322F]/70">{PHASE_LABELS[p.phase]} practice</span>
        ) : (
          <PhaseSteps current={p.phase} />
        )}
        <Timer />
      </header>

      <main className="flex-1 min-h-0 grid lg:grid-cols-[minmax(0,1fr)_minmax(360px,42%)]">
        <section className="relative flex flex-col items-center justify-center gap-4 px-6 py-8 min-h-[440px] overflow-hidden">
          <SelfView {...p} />
          <VoiceOrb status={p.status} getLevel={p.getLevel} />
          <p role="status" className="text-sm font-medium text-[#37322F]/70">
            {statusText(p)}
          </p>
          <p
            className={cn(
              "max-w-xl max-h-40 overflow-y-auto text-center font-serif text-xl sm:text-2xl leading-snug text-balance",
              p.interim && "text-[#37322F]/60"
            )}
          >
            {caption}
          </p>
          {p.error && !p.error.fatal && (
            <p role="alert" className="max-w-md rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-sm text-amber-900">
              {p.error.message}
            </p>
          )}
        </section>

        <aside className="flex flex-col min-h-[420px] lg:min-h-0 bg-white border-t lg:border-t-0 lg:border-l border-[#37322F]/10">
          <div role="tablist" aria-label="Side panel" className="flex gap-1 p-2 border-b border-[#37322F]/10">
            <Tab id="transcript" active={tab} onSelect={setTab}>
              <Captions className="size-4" /> Transcript
            </Tab>
            {canCode && (
              <Tab id="code" active={tab} onSelect={setTab}>
                <Code2 className="size-4" /> Code
              </Tab>
            )}
          </div>
          <div
            role="tabpanel" id="panel-transcript" aria-labelledby="tab-transcript"
            hidden={tab !== "transcript"} className="flex-1 min-h-0"
          >
            <Transcript turns={p.turns} interim={p.interim} interviewer={p.interviewer} />
          </div>
          {canCode && (
            // Hidden rather than unmounted, so switching tabs keeps the code.
            <div
              role="tabpanel" id="panel-code" aria-labelledby="tab-code"
              hidden={tab !== "code"} className="flex-1 min-h-0"
            >
              <CodeEditor onChange={p.onEditorChange} interviewer={p.interviewer} />
            </div>
          )}
          {p.metrics && <LastAnswer metrics={p.metrics} />}
        </aside>
      </main>

      <footer className="sticky bottom-0 bg-[#F7F5F3] border-t border-[#37322F]/10 px-4 py-3 flex flex-col items-center gap-3">
        {showTyping && <TypedAnswer onSend={p.onAnswer} disabled={p.ending || p.status === "connecting" || p.status === "reconnecting"} />}
        <div className="flex items-center gap-3">
          <ControlButton
            label={p.muted ? "Unmute" : "Mute"} pressed={p.muted} onClick={p.onToggleMute}
            icon={p.muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
          />
          <ControlButton
            label="Type" pressed={showTyping} onClick={() => setTyping(!typing)}
            icon={<Keyboard className="size-5" />}
          />
          <button
            onClick={() => endDialog.current?.showModal()} disabled={p.ending}
            className="flex items-center gap-2 h-11 px-5 rounded-full bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
          >
            <PhoneOff className="size-5" /> {p.ending ? "Ending…" : "End"}
          </button>
        </div>
      </footer>

      <dialog
        ref={endDialog} aria-labelledby="end-title"
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-[#37322F] shadow-2xl backdrop:bg-[#37322F]/40 backdrop:backdrop-blur-sm"
      >
        <h2 id="end-title" className="font-serif text-2xl">End the interview?</h2>
        <p className="mt-2 text-sm text-[#37322F]/70">
          You&apos;ll get a report on the questions you&apos;ve answered so far. You can&apos;t return to this interview.
        </p>
        <form method="dialog" className="mt-6 flex justify-end gap-2">
          <button className="h-10 px-4 rounded-full text-sm font-medium hover:bg-[#37322F]/5">Keep going</button>
          <button onClick={p.onEnd} className="h-10 px-4 rounded-full bg-red-700 text-white text-sm font-semibold hover:bg-red-800">
            End interview
          </button>
        </form>
      </dialog>
    </div>
  )
}

function PhaseSteps({ current }: { current: string }) {
  const phases = Object.keys(PHASE_LABELS)
  const index = phases.indexOf(current)
  return (
    <>
      <span className="md:hidden text-sm text-[#37322F]/70">
        {PHASE_LABELS[current]} · {index + 1} of {phases.length}
      </span>
      <ol aria-label="Interview progress" className="hidden md:flex items-center gap-4 lg:gap-6">
        {phases.map((phase, i) => (
          <li
            key={phase} aria-current={i === index ? "step" : undefined}
            className={cn(
              "text-sm pb-1 border-b-2 border-transparent",
              i === index ? "font-semibold border-[#37322F]" : i < index ? "text-[#37322F]/70" : "text-[#37322F]/55"
            )}
          >
            {i < index && <span aria-label="Done: ">✓ </span>}
            {PHASE_LABELS[phase]}
          </li>
        ))}
      </ol>
    </>
  )
}

function Timer() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <span role="timer" aria-label="Time elapsed" className="text-sm tabular-nums text-[#37322F]/70">
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
    </span>
  )
}

function SelfView({ videoRef, cameraAvailable, cameraError, attention, flags }: Props) {
  return (
    <div className="absolute top-4 right-4 w-28 sm:w-40">
      <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#37322F]/10 grid place-items-center">
        <video
          ref={videoRef} muted playsInline aria-label="Your camera"
          className={cn("size-full object-cover -scale-x-100", !cameraAvailable && "hidden")}
        />
        {!cameraAvailable && <VideoOff aria-hidden className="size-5 text-[#37322F]/50" />}
      </div>
      <p className="mt-1.5 text-xs text-[#37322F]/70">
        {!cameraAvailable
          ? cameraError || "Camera is off"
          : attention === null ? "Camera on" : `Facing screen ${attention}%`}
      </p>
      {flags > 0 && (
        <p className="text-xs text-amber-800">{flags} proctoring {flags === 1 ? "note" : "notes"}</p>
      )}
    </div>
  )
}

function Tab(props: {
  id: "transcript" | "code"
  active: string
  onSelect: (id: "transcript" | "code") => void
  children: ReactNode
}) {
  const selected = props.active === props.id
  return (
    <button
      role="tab" id={`tab-${props.id}`} aria-controls={`panel-${props.id}`} aria-selected={selected}
      onClick={() => props.onSelect(props.id)}
      className={cn(
        "flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium",
        selected ? "bg-[#37322F]/10" : "text-[#37322F]/70 hover:bg-[#37322F]/5"
      )}
    >
      {props.children}
    </button>
  )
}

function Transcript({ turns, interim, interviewer }: { turns: Turn[]; interim: string; interviewer: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight })
  }, [turns, interim])
  return (
    <div ref={box} tabIndex={0} role="log" aria-label="Transcript" className="h-full max-h-[60vh] lg:max-h-none overflow-y-auto p-5 space-y-5">
      {turns.map((turn, i) => (
        <div key={i}>
          <p className="text-xs font-semibold text-[#37322F]/60">{turn.speaker === "user" ? "You" : interviewer}</p>
          <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-wrap break-words">{turn.text}</p>
        </div>
      ))}
      {interim && (
        <div aria-hidden>
          <p className="text-xs font-semibold text-[#37322F]/60">You</p>
          <p className="mt-1 text-[15px] leading-relaxed text-[#37322F]/60">{interim}</p>
        </div>
      )}
    </div>
  )
}

function CodeEditor({ onChange, interviewer }: { onChange: (code: string) => void; interviewer: string }) {
  const [code, setCode] = useState("")
  const gutter = useRef<HTMLDivElement>(null)
  // Set by Escape, so that Tab can leave the editor for keyboard users.
  const releaseTab = useRef(false)

  useEffect(() => {
    const id = setTimeout(() => onChange(code), 400)
    return () => clearTimeout(id)
  }, [code, onChange])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") releaseTab.current = true
    else if (e.key === "Tab" && !e.shiftKey && !releaseTab.current) {
      e.preventDefault()
      const { selectionStart, selectionEnd } = e.currentTarget
      e.currentTarget.setRangeText("  ", selectionStart, selectionEnd, "end")
      setCode(e.currentTarget.value)
    } else releaseTab.current = false
  }

  return (
    <div className="h-full min-h-[360px] flex flex-col">
      <div className="flex-1 min-h-0 flex font-mono text-[13px] leading-6 bg-[#FBFAF9]">
        <div ref={gutter} aria-hidden className="overflow-hidden py-3 pl-3 pr-2 text-right select-none text-[#37322F]/40">
          {code.split("\n").map((_, i) => <div key={i}>{i + 1}</div>)}
        </div>
        <textarea
          aria-label="Code editor" aria-describedby="editor-help" value={code} wrap="off"
          spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={50_000}
          onChange={(e) => setCode(e.target.value)} onKeyDown={onKeyDown}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop }}
          placeholder="Write your solution in any language"
          className="flex-1 resize-none bg-transparent py-3 pr-3 outline-none placeholder:text-[#37322F]/50"
        />
      </div>
      <p id="editor-help" className="px-4 py-2 text-xs text-[#37322F]/70 border-t border-[#37322F]/10">
        {interviewer} sees this code each time you finish an answer. Press Escape, then Tab, to leave the editor.
      </p>
    </div>
  )
}

function LastAnswer({ metrics }: { metrics: SpeechMetrics }) {
  return (
    <dl className="grid grid-cols-3 gap-2 px-5 py-3 border-t border-[#37322F]/10 text-xs">
      {[
        ["Pace", metrics.speaking_rate_wpm ? `${metrics.speaking_rate_wpm} wpm` : "–"],
        ["Fillers", `${metrics.filler_rate}%`],
        ["Confidence", `${metrics.confidence_score}/100`],
      ].map(([label, value]) => (
        <div key={label}>
          <dt className="text-[#37322F]/70">{label}, last answer</dt>
          <dd className="mt-0.5 text-sm font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function TypedAnswer({ onSend, disabled }: { onSend: (text: string) => void; disabled: boolean }) {
  const [text, setText] = useState("")
  return (
    <form
      className="flex w-full max-w-2xl gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim() || disabled) return
        onSend(text.trim())
        setText("")
      }}
    >
      <input
        autoFocus aria-label="Your answer" placeholder="Type your answer" value={text} maxLength={8000}
        onChange={(e) => setText(e.target.value)}
        className="flex-1 min-w-0 h-11 px-4 rounded-full bg-white border border-[#37322F]/20 text-[15px] outline-none focus:border-[#37322F] focus:ring-4 focus:ring-[#37322F]/10"
      />
      <button
        aria-label="Send answer" disabled={disabled || !text.trim()}
        className="grid place-items-center size-11 rounded-full bg-[#37322F] text-white disabled:opacity-40"
      >
        <Send className="size-4" />
      </button>
    </form>
  )
}

function ControlButton(p: { label: string; icon: ReactNode; pressed: boolean; onClick: () => void }) {
  return (
    <button
      onClick={p.onClick} aria-pressed={p.pressed}
      className={cn(
        "flex items-center gap-2 h-11 px-5 rounded-full border text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#37322F]",
        p.pressed ? "bg-[#37322F] text-white border-[#37322F]" : "bg-white border-[#37322F]/20 hover:bg-[#37322F]/5"
      )}
    >
      {p.icon} {p.label}
    </button>
  )
}
