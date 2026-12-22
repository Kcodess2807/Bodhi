"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Navbar from "@/components/Navbar"
import PageBackdrop from "@/components/PageBackdrop"
import { PageHeader } from "@/components/ui/page-header"
import { StatusMessage } from "@/components/ui/status-message"
import { InterviewSetupForm, type InterviewFormData } from "@/components/interview/InterviewSetupForm"
import { InterviewSessionView, PHASE_LABELS } from "@/components/interview/InterviewSessionView"
import { useLiveInterview } from "@/hooks/useLiveInterview"
import { useProctoring } from "@/hooks/useProctoring"
import { ApiError, DEMO_PHASES, endInterview, errorMessage, prepareInterview, type DemoPhase } from "@/lib/api"

export default function InterviewPage() {
  return (
    <Suspense>
      <Interview />
    </Suspense>
  )
}

function Interview() {
  const router = useRouter()
  const params = useSearchParams()
  const requested = params.get("phase")
  const demoPhase = params.get("demo") === "true"
    ? DEMO_PHASES.find((phase): phase is DemoPhase => phase === requested)
    : undefined

  const [stage, setStage] = useState<"setup" | "preparing" | "live">("setup")
  const [setupError, setSetupError] = useState("")
  const [persona, setPersona] = useState<"bodhi" | "riya">("bodhi")
  const [ending, setEnding] = useState(false)
  const sessionId = useRef("")
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const live = useLiveInterview(useCallback((id: string) => router.push(`/report/${id}`), [router]))
  const proctoring = useProctoring(videoRef, canvasRef, live.sendProctorAlert)
  const { initCamera, cleanupCamera, endSession, reattachStream } = proctoring

  const release = useCallback(() => {
    endSession()
    cleanupCamera()
  }, [endSession, cleanupCamera])
  useEffect(() => release, [release])

  // The camera starts before the live screen, and its <video>, exists.
  useEffect(() => {
    if (stage === "live") reattachStream()
  }, [stage, reattachStream])

  const start = async (data: InterviewFormData) => {
    setSetupError("")
    setPersona(data.interviewer_persona)
    setStage("preparing")
    try {
      await live.openMic()
      const camera = await initCamera()
      const { session_id } = await prepareInterview({
        ...data,
        user_id: data.user_id || undefined,
        demo_phase: demoPhase,
      })
      sessionId.current = session_id
      await live.connect(session_id)
      setStage("live")
      // Loading the vision models takes a while; don't hold the greeting for it.
      void proctoring.connectWebSocket(session_id, camera)
    } catch (err) {
      live.stop()
      release()
      setSetupError(errorMessage(err))
      setStage("setup")
    }
  }

  const end = async () => {
    setEnding(true)
    try {
      await endInterview(sessionId.current)
    } catch (err) {
      // 404: the server no longer has this interview, so there is nothing to
      // wait for. Otherwise the server still writes the report on its own once
      // the connection has been closed for a while.
      if (err instanceof ApiError && err.status === 404) {
        live.stop()
        release()
        setEnding(false)
        setSetupError("This interview was lost before it could be scored. Please start a new one.")
        setStage("setup")
        return
      }
    }
    live.stop()
    release()
    router.push(`/report/${sessionId.current}`)
  }

  const fatal = live.error?.fatal ? live.error.message : ""

  if (stage === "live" && !fatal) {
    return (
      <InterviewSessionView
        videoRef={videoRef}
        interviewer={persona === "riya" ? "Riya" : "Bodhi"}
        status={live.status}
        phase={live.phase}
        demo={Boolean(demoPhase)}
        turns={live.turns}
        interim={live.interim}
        metrics={live.metrics}
        error={live.error}
        muted={live.muted}
        speechAvailable={live.speechAvailable}
        cameraAvailable={proctoring.cameraAvailable}
        cameraError={proctoring.cameraError}
        attention={proctoring.attention}
        flags={proctoring.violations.length}
        ending={ending}
        getLevel={live.getLevel}
        onToggleMute={live.toggleMute}
        onAnswer={live.sendAnswer}
        onEditorChange={live.sendEditor}
        onEnd={end}
      />
    )
  }

  if (stage === "live") {
    return (
      <Shell>
        <PageHeader title="The interview was interrupted" description={fatal} />
        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => live.openMic().then(() => live.connect(sessionId.current)).catch((e) => setSetupError(errorMessage(e)))}
            className="h-11 px-5 rounded-full bg-[#37322F] text-white text-sm font-semibold"
          >
            Reconnect
          </button>
          <button onClick={end} disabled={ending} className="h-11 px-5 rounded-full border border-[#37322F]/20 bg-white text-sm font-medium disabled:opacity-50">
            Finish and see my report
          </button>
        </div>
        {setupError && <StatusMessage message={setupError} type="error" />}
      </Shell>
    )
  }

  return (
    <Shell>
      <PageHeader
        title={demoPhase ? `${PHASE_LABELS[demoPhase]} practice` : "Mock interview"}
        description={
          demoPhase
            ? "A few questions from this round only, then a report. Takes about five minutes."
            : "A spoken interview of up to 45 minutes, followed by a scored report. Use headphones in a quiet room if you can."
        }
      />
      {setupError && <StatusMessage message={setupError} type="error" />}
      <div className="rounded-2xl border border-[#37322F]/10 bg-white p-6 shadow-[0px_2px_8px_rgba(55,50,47,0.06)]">
        <InterviewSetupForm
          onSubmit={start}
          loading={stage === "preparing"}
          demo={Boolean(demoPhase)}
          fromResume={!demoPhase && params.get("mode") === "option_a"}
        />
      </div>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F7F5F3] text-[#37322F] relative overflow-hidden">
      <PageBackdrop />
      <Navbar />
      <main className="relative mx-auto max-w-lg space-y-6 pt-28 px-4 pb-12">{children}</main>
    </div>
  )
}
