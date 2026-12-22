"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AppShell from "@/components/app/app-shell";
import { Button } from "@/components/app/ui/button";
import { Card } from "@/components/app/ui/card";
import { Alert, Spinner } from "@/components/app/ui/feedback";
import { PlayIcon, SparkleIcon } from "@/components/app/ui/icons";
import { PageHeader } from "@/components/app/ui/page-header";
import { InterviewSetupForm, type InterviewFormData } from "@/components/interview/InterviewSetupForm";
import { InterviewSessionView, PHASE_LABELS } from "@/components/interview/InterviewSessionView";
import { useLiveInterview } from "@/hooks/useLiveInterview";
import { useProctoring } from "@/hooks/useProctoring";
import { ApiError, DEMO_PHASES, endInterview, errorMessage, prepareInterview, type DemoPhase } from "@/lib/api";
import { cn } from "@/lib/utils";

export default function InterviewPage() {
  return (
    <Suspense>
      <Interview />
    </Suspense>
  );
}

function Interview() {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("phase");
  const demoPhase =
    params.get("demo") === "true"
      ? DEMO_PHASES.find((phase): phase is DemoPhase => phase === requested)
      : undefined;

  const [stage, setStage] = useState<"setup" | "preparing" | "live">("setup");
  const [setupError, setSetupError] = useState("");
  const [quickDemo, setQuickDemo] = useState(false);
  const [persona, setPersona] = useState<"bodhi" | "riya">("bodhi");
  const [ending, setEnding] = useState(false);
  const sessionId = useRef("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const live = useLiveInterview(useCallback((id: string) => router.push(`/report/${id}`), [router]));
  const proctoring = useProctoring(videoRef, canvasRef, live.sendProctorAlert);
  const { initCamera, cleanupCamera, endSession, reattachStream } = proctoring;

  const release = useCallback(() => {
    endSession();
    cleanupCamera();
  }, [endSession, cleanupCamera]);
  useEffect(() => release, [release]);

  // The camera starts before the live screen, and its <video>, exists.
  useEffect(() => {
    if (stage === "live") reattachStream();
  }, [stage, reattachStream]);

  const start = async (data: InterviewFormData) => {
    setSetupError("");
    setPersona(data.interviewer_persona);
    setStage("preparing");
    try {
      await live.openMic();
      const camera = await initCamera();
      const { session_id } = await prepareInterview({
        ...data,
        user_id: data.user_id || undefined,
        demo_phase: demoPhase,
        quick_demo: quickDemo && !demoPhase,
      });
      sessionId.current = session_id;
      await live.connect(session_id);
      setStage("live");
      // Loading the vision models takes a while; don't hold the greeting for it.
      void proctoring.connectWebSocket(session_id, camera);
    } catch (err) {
      live.stop();
      release();
      setSetupError(errorMessage(err));
      setStage("setup");
    }
  };

  const end = async () => {
    setEnding(true);
    try {
      await endInterview(sessionId.current);
    } catch (err) {
      // 404: the server no longer has this interview, so there is nothing to
      // wait for. Otherwise the server still writes the report on its own once
      // the connection has been closed for a while.
      if (err instanceof ApiError && err.status === 404) {
        live.stop();
        release();
        setEnding(false);
        setSetupError("This interview was lost before it could be scored. Please start a new one.");
        setStage("setup");
        return;
      }
    }
    live.stop();
    release();
    router.push(`/report/${sessionId.current}`);
  };

  const reconnect = () =>
    live
      .openMic()
      .then(() => live.connect(sessionId.current))
      .catch((err) => setSetupError(errorMessage(err)));

  const fatal = live.error?.fatal ? live.error.message : "";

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
        violations={proctoring.violations}
        flagged={proctoring.sessionFlagged}
        ending={ending}
        getLevel={live.getLevel}
        onToggleMute={live.toggleMute}
        onAnswer={live.sendAnswer}
        onEditorChange={live.sendEditor}
        onEnd={end}
      />
    );
  }

  if (stage === "live") {
    return (
      <AppShell>
        <div className="space-y-6">
          <PageHeader title="The interview was interrupted" description={fatal} />
          <div className="flex flex-wrap gap-3">
            <Button onClick={reconnect}>Reconnect</Button>
            <Button variant="secondary" onClick={end} loading={ending}>
              Finish and see my report
            </Button>
          </div>
          {setupError && <Alert>{setupError}</Alert>}
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[26px] font-light tracking-[-0.03em] text-[#1a1a1a] sm:text-[30px]">
            {demoPhase ? (
              `${PHASE_LABELS[demoPhase]} practice`
            ) : (
              <>
                New <span className="font-serif italic">mock interview</span>
              </>
            )}
          </h1>
          <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-neutral-500">
            {demoPhase
              ? "A few questions from this round only, then a report. Takes about five minutes."
              : quickDemo
                ? "Quick demo: every round, with one question and at most one follow-up in each."
                : "A spoken interview of up to 45 minutes, followed by a scored report. Use headphones in a quiet room if you can."}
          </p>
        </div>
        {!demoPhase && stage === "setup" && (
          <div className="flex shrink-0 items-center gap-4">
            <button
              type="button"
              onClick={() => setQuickDemo(!quickDemo)}
              aria-pressed={quickDemo}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                quickDemo
                  ? "border-bodhi-clay/30 bg-bodhi-clay/10 text-[#9a4524]"
                  : "border-transparent text-neutral-500 hover:text-[#1a1a1a]",
              )}
            >
              <SparkleIcon size={15} />
              Just demo
            </button>
            <Link
              href="/interview/demo"
              className="flex items-center gap-1.5 text-sm font-medium text-neutral-500 transition-colors hover:text-[#1a1a1a]"
            >
              <PlayIcon size={15} />
              Try phase demos
            </Link>
          </div>
        )}
      </div>

      {setupError && (
        <div className="mt-6">
          <Alert>{setupError}</Alert>
        </div>
      )}

      {stage === "preparing" && (
        <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
          <Spinner className="py-4" />
          <h2 className="mt-2 text-lg font-semibold text-[#1a1a1a]">Setting up your session…</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Preparing your questions. Allow the microphone if your browser asks.
          </p>
        </div>
      )}
      {/* Hidden rather than unmounted, so a failed start keeps what was typed. */}
      <Card className={cn("mt-6 p-6 sm:p-8", stage === "preparing" && "hidden")}>
        <InterviewSetupForm
          onSubmit={start}
          loading={stage === "preparing"}
          demo={Boolean(demoPhase)}
          fromResume={!demoPhase && params.get("mode") === "option_a"}
        />
      </Card>
    </AppShell>
  );
}
