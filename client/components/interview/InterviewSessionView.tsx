"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import dynamic from "next/dynamic";
import {
  CameraOffIcon,
  CaptionsIcon,
  ClockIcon,
  CodeIcon,
  EndCallIcon,
  KeyboardIcon,
  MicIcon,
  MicOffIcon,
  SendIcon,
} from "@/components/app/ui/icons";
import { Button } from "@/components/app/ui/button";
import type { OrbAgentState } from "@/components/interview/Orb";
import type { LiveError, LiveStatus, SpeechMetrics, Turn } from "@/hooks/useLiveInterview";
import type { Violation } from "@/hooks/useProctoring";
import { cn } from "@/lib/utils";

// three.js is large; load it with the live screen, not the setup form.
const Orb = dynamic(() => import("@/components/interview/Orb").then((m) => m.Orb), { ssr: false });

export const PHASE_LABELS: Record<string, string> = {
  intro: "Introduction",
  technical: "Technical",
  behavioral: "Behavioral",
  dsa: "Coding",
  project: "Projects",
  wrapup: "Wrap-up",
};
const PHASES = Object.keys(PHASE_LABELS);
const CODE_PHASES = ["technical", "dsa"];

const ORB: Record<LiveStatus, { state: OrbAgentState; colors: [string, string] }> = {
  speaking: { state: "talking", colors: ["#D97757", "#F2C4A8"] },
  listening: { state: "listening", colors: ["#E8A87C", "#F7DEC8"] },
  thinking: { state: "thinking", colors: ["#C9B29B", "#EBDFD2"] },
  connecting: { state: "thinking", colors: ["#C9B29B", "#EBDFD2"] },
  reconnecting: { state: "thinking", colors: ["#C9B29B", "#EBDFD2"] },
  ended: { state: null, colors: ["#C9B29B", "#EBDFD2"] },
};

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  interviewer: string;
  status: LiveStatus;
  phase: string;
  demo: boolean;
  turns: Turn[];
  interim: string;
  metrics: SpeechMetrics | null;
  error: LiveError | null;
  muted: boolean;
  speechAvailable: boolean;
  cameraAvailable: boolean;
  cameraError: string;
  attention: number | null;
  violations: Violation[];
  flagged: boolean;
  ending: boolean;
  getLevel: () => number;
  onToggleMute: () => void;
  onAnswer: (text: string) => void;
  onEditorChange: (content: string) => void;
  onEnd: () => void;
}

function statusText(p: Props) {
  if (p.ending) return "Wrapping up";
  if (p.status === "connecting") return `${p.interviewer} is joining`;
  if (p.status === "reconnecting") return "Connection lost. Reconnecting";
  if (p.status === "ended") return "Interview complete";
  if (p.status === "speaking") return `${p.interviewer} is speaking`;
  if (p.status === "thinking") return `${p.interviewer} is thinking`;
  if (!p.speechAvailable) return "Type your answer below";
  if (p.muted) return "You're muted";
  return "Listening. Go ahead";
}

export function InterviewSessionView(p: Props) {
  const [tab, setTab] = useState<"transcript" | "code">("transcript");
  const [typing, setTyping] = useState(false);
  const endDialog = useRef<HTMLDialogElement>(null);

  const canCode = CODE_PHASES.includes(p.phase);
  const showTyping = typing || !p.speechAvailable;
  const lastBodhi = p.turns.findLast((t) => t.speaker === "bodhi")?.text;
  const caption = p.interim || (p.status === "thinking" ? p.turns.at(-1)?.text : lastBodhi) || "";

  // Bring the editor forward when a coding round starts.
  const [lastPhase, setLastPhase] = useState(p.phase);
  if (p.phase !== lastPhase) {
    setLastPhase(p.phase);
    setTab(p.phase === "dsa" ? "code" : canCode ? tab : "transcript");
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bodhi-bg text-[#1a1a1a] lg:h-dvh">
      <header className="flex items-center justify-between gap-3 border-b border-bodhi-line bg-bodhi-surface px-4 py-3 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="font-serif text-[21px] italic leading-none">{p.interviewer}</h1>
          <span className="rounded-full bg-[#a34a26] px-2.5 py-0.5 text-xs font-medium text-white">
            {PHASE_LABELS[p.phase] ?? p.phase}
          </span>
          <span className="text-xs text-neutral-500">
            {p.demo ? "Practice round" : `Round ${PHASES.indexOf(p.phase) + 1} of ${PHASES.length}`}
          </span>
        </div>
        <Timer />
      </header>

      <main className="grid flex-1 lg:min-h-0 lg:grid-cols-[232px_minmax(0,1fr)_minmax(340px,36%)]">
        <SessionMetrics {...p} />

        <section className="flex min-h-0 flex-col max-lg:order-1">
          <div className="grid flex-1 grid-cols-2 lg:min-h-0 lg:grid-cols-1 lg:grid-rows-2">
            <div className="flex min-h-52 flex-col items-center justify-center gap-3 p-4 max-lg:border-r lg:border-b border-bodhi-line lg:min-h-0">
              <Orb
                className="size-28 sm:size-40 lg:size-[min(12rem,22dvh)]"
                agentState={ORB[p.status].state}
                colors={ORB[p.status].colors}
                getLevel={p.getLevel}
              />
              <p role="status" className="text-center text-sm font-medium text-neutral-600">
                {statusText(p)}
              </p>
            </div>
            <SelfView {...p} />
          </div>
          <div className="border-t border-bodhi-line bg-bodhi-surface px-5 py-4">
            <p
              className={cn(
                "mx-auto max-h-28 min-h-14 max-w-2xl overflow-y-auto text-center text-[17px] leading-relaxed text-pretty",
                p.interim && "text-neutral-500",
              )}
            >
              {caption}
            </p>
            {p.error && !p.error.fatal && (
              <p
                role="alert"
                className="mx-auto mt-3 max-w-lg rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900"
              >
                {p.error.message}
              </p>
            )}
          </div>
        </section>

        <aside className="flex min-h-[420px] flex-col border-bodhi-line bg-bodhi-surface max-lg:order-2 max-lg:border-t lg:min-h-0 lg:border-l">
          <div role="tablist" aria-label="Side panel" className="flex gap-1 border-b border-bodhi-line p-2">
            <Tab id="transcript" active={tab} onSelect={setTab}>
              <CaptionsIcon size={16} /> Transcript
            </Tab>
            {canCode && (
              <Tab id="code" active={tab} onSelect={setTab}>
                <CodeIcon size={16} /> Code
              </Tab>
            )}
          </div>
          <div
            role="tabpanel"
            id="panel-transcript"
            aria-labelledby="tab-transcript"
            hidden={tab !== "transcript"}
            className="min-h-0 flex-1"
          >
            <Transcript turns={p.turns} interim={p.interim} interviewer={p.interviewer} />
          </div>
          {canCode && (
            // Hidden rather than unmounted, so switching tabs keeps the code.
            <div
              role="tabpanel"
              id="panel-code"
              aria-labelledby="tab-code"
              hidden={tab !== "code"}
              className="min-h-0 flex-1"
            >
              <CodeEditor onChange={p.onEditorChange} interviewer={p.interviewer} />
            </div>
          )}
        </aside>
      </main>

      <footer className="sticky bottom-0 z-10 flex flex-col items-center gap-3 border-t border-bodhi-line bg-bodhi-surface px-4 py-3">
        {showTyping && (
          <TypedAnswer
            onSend={p.onAnswer}
            disabled={p.ending || p.status === "connecting" || p.status === "reconnecting"}
          />
        )}
        <div className="flex items-center gap-3">
          <Button variant="secondary" aria-pressed={p.muted} onClick={p.onToggleMute} className={cn("h-12", p.muted && PRESSED)}>
            {p.muted ? <MicOffIcon size={19} /> : <MicIcon size={19} />}
            {p.muted ? "Unmute" : "Mute"}
          </Button>
          <Button variant="secondary" aria-pressed={showTyping} onClick={() => setTyping(!typing)} className={cn("h-12", showTyping && PRESSED)}>
            <KeyboardIcon size={19} />
            Type
          </Button>
          <Button onClick={() => endDialog.current?.showModal()} disabled={p.ending} className={cn("h-12", RED)}>
            <EndCallIcon size={19} />
            {p.ending ? "Ending…" : "End"}
          </Button>
        </div>
      </footer>

      <dialog
        ref={endDialog}
        aria-labelledby="end-title"
        className="m-auto w-[min(27rem,calc(100vw-2rem))] rounded-2xl border border-bodhi-line bg-bodhi-surface p-6 text-[#1a1a1a] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      >
        <h2 id="end-title" className="text-lg font-semibold tracking-tight">
          End the interview?
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-neutral-600">
          You&apos;ll get a report on the questions you&apos;ve answered so far. You can&apos;t return to this
          interview.
        </p>
        <form method="dialog" className="mt-6 flex justify-end gap-2">
          <Button variant="secondary">Keep going</Button>
          <Button onClick={p.onEnd} className={RED}>
            End interview
          </Button>
        </form>
      </dialog>
    </div>
  );
}

const PRESSED = "border-[#1a1a1a] bg-[#1a1a1a] text-white hover:bg-black hover:border-black";
const RED = "bg-red-700 hover:bg-red-800";

function Timer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span
      role="timer"
      aria-label="Time elapsed"
      className="flex items-center gap-1.5 text-sm font-medium tabular-nums text-neutral-500"
    >
      <ClockIcon size={15} />
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

function SessionMetrics({ metrics, attention, violations, flagged, cameraAvailable }: Props) {
  return (
    <aside
      aria-label="Session metrics"
      className="flex flex-col gap-6 overflow-y-auto border-bodhi-line bg-bodhi-surface p-5 max-lg:order-3 max-lg:border-t lg:border-r"
    >
      <div>
        <h2 className="text-sm font-semibold">Session metrics</h2>
        <dl className="mt-3 space-y-2">
          <Metric label="Proctoring" value={flagged ? "Flagged" : cameraAvailable ? "Camera on" : "Tabs only"} />
          <Metric label="Facing screen" value={attention === null ? "–" : `${attention}%`} />
        </dl>
        {attention !== null && (
          <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-100">
            <div className="h-full rounded-full bg-bodhi-clay transition-all duration-500" style={{ width: `${attention}%` }} />
          </div>
        )}
      </div>

      <div>
        <h2 className="text-sm font-semibold">Your last answer</h2>
        <dl className="mt-3 space-y-2">
          <Metric label="Pace" value={metrics?.speaking_rate_wpm ? `${metrics.speaking_rate_wpm} wpm` : "–"} />
          <Metric label="Filler words" value={metrics ? `${metrics.filler_rate}%` : "–"} />
          <Metric label="Confidence" value={metrics ? `${metrics.confidence_score}/100` : "–"} />
          <Metric label="Tone" value={metrics?.emotion || "–"} />
        </dl>
      </div>

      <div>
        <h2 className="flex justify-between text-sm font-semibold">
          Proctoring notes <span className="tabular-nums">{violations.length}</span>
        </h2>
        <ul className="mt-3 space-y-2">
          {violations.slice(-4).map((v) => (
            <li key={v.timestamp + v.violation_type} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <span className="block font-semibold first-letter:uppercase">{v.violation_type.replaceAll("_", " ")}</span>
              <span className="mt-0.5 block text-amber-900">{v.message}</span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <dt className="text-neutral-500">{label}</dt>
      <dd className="font-medium tabular-nums first-letter:uppercase">{value}</dd>
    </div>
  );
}

function SelfView({ videoRef, cameraAvailable, cameraError }: Props) {
  return (
    <div className="relative min-h-52 overflow-hidden bg-neutral-900 lg:min-h-0">
      <video
        ref={videoRef}
        muted
        playsInline
        aria-label="Your camera"
        className={cn("absolute inset-0 size-full -scale-x-100 object-cover", !cameraAvailable && "hidden")}
      />
      {cameraAvailable ? (
        <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
          You
        </span>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bodhi-bg p-4 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-black/[0.06] text-neutral-500">
            <CameraOffIcon size={24} />
          </span>
          <p className="text-sm font-semibold">Voice only</p>
          <p className="max-w-60 text-xs text-neutral-500">{cameraError || "Your camera is off."}</p>
        </div>
      )}
    </div>
  );
}

function Tab(props: {
  id: "transcript" | "code";
  active: string;
  onSelect: (id: "transcript" | "code") => void;
  children: ReactNode;
}) {
  const selected = props.active === props.id;
  return (
    <button
      type="button"
      role="tab"
      id={`tab-${props.id}`}
      aria-controls={`panel-${props.id}`}
      aria-selected={selected}
      onClick={() => props.onSelect(props.id)}
      className={cn(
        "flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors",
        selected ? "bg-black/[0.06]" : "text-neutral-500 hover:bg-black/[0.03] hover:text-[#1a1a1a]",
      )}
    >
      {props.children}
    </button>
  );
}

function Transcript({ turns, interim, interviewer }: { turns: Turn[]; interim: string; interviewer: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [turns, interim]);
  return (
    <div
      ref={box}
      tabIndex={0}
      role="log"
      aria-label="Transcript"
      className="h-full max-h-[60vh] space-y-5 overflow-y-auto p-5 lg:max-h-none"
    >
      {turns.map((turn, i) => (
        <div key={i}>
          <p className="text-xs font-semibold text-neutral-500">{turn.speaker === "user" ? "You" : interviewer}</p>
          <p className="mt-1 text-[15px] leading-relaxed break-words whitespace-pre-wrap">{turn.text}</p>
        </div>
      ))}
      {interim && (
        <div aria-hidden>
          <p className="text-xs font-semibold text-neutral-500">You</p>
          <p className="mt-1 text-[15px] leading-relaxed text-neutral-500">{interim}</p>
        </div>
      )}
    </div>
  );
}

function CodeEditor({ onChange, interviewer }: { onChange: (code: string) => void; interviewer: string }) {
  const [code, setCode] = useState("");
  const gutter = useRef<HTMLDivElement>(null);
  // Set by Escape, so that Tab can leave the editor for keyboard users.
  const releaseTab = useRef(false);

  useEffect(() => {
    const id = setTimeout(() => onChange(code), 400);
    return () => clearTimeout(id);
  }, [code, onChange]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") releaseTab.current = true;
    else if (e.key === "Tab" && !e.shiftKey && !releaseTab.current) {
      e.preventDefault();
      const { selectionStart, selectionEnd } = e.currentTarget;
      e.currentTarget.setRangeText("  ", selectionStart, selectionEnd, "end");
      setCode(e.currentTarget.value);
    } else releaseTab.current = false;
  };

  return (
    <div className="flex h-full min-h-[360px] flex-col bg-[#1e1e1e] text-neutral-100">
      <div className="flex min-h-0 flex-1 font-mono text-[13px] leading-6">
        <div
          ref={gutter}
          aria-hidden
          className="overflow-hidden border-r border-white/5 py-3 pr-3 pl-4 text-right text-neutral-500 select-none"
        >
          {code.split("\n").map((_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          aria-label="Code editor"
          aria-describedby="editor-help"
          value={code}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          maxLength={50_000}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
          placeholder="Write your solution in any language"
          className="min-w-0 flex-1 resize-none bg-transparent p-3 outline-none placeholder:text-neutral-400"
        />
      </div>
      <p id="editor-help" className="border-t border-white/10 px-4 py-2 text-xs text-neutral-300">
        {interviewer} sees this code each time you finish an answer. Press Escape, then Tab, to leave the editor.
      </p>
    </div>
  );
}

function TypedAnswer({ onSend, disabled }: { onSend: (text: string) => void; disabled: boolean }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex w-full max-w-2xl gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || disabled) return;
        onSend(text.trim());
        setText("");
      }}
    >
      <input
        autoFocus
        aria-label="Your answer"
        placeholder="Type your answer"
        value={text}
        maxLength={8000}
        onChange={(e) => setText(e.target.value)}
        className="h-11 min-w-0 flex-1 rounded-full border border-bodhi-line bg-white px-4 text-[15px] outline-none focus:border-bodhi-clay/60 focus:ring-4 focus:ring-bodhi-clay/15"
      />
      <Button type="submit" aria-label="Send answer" disabled={disabled || !text.trim()} className="size-11 px-0">
        <SendIcon size={18} />
      </Button>
    </form>
  );
}
