"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useAuth } from "@clerk/nextjs"
import { socketUrl } from "@/lib/api"
import { PcmPlayer } from "@/lib/pcm-player"

export type LiveStatus =
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "reconnecting"
  | "ended"

export interface Turn {
  speaker: "user" | "bodhi"
  text: string
}

export interface SpeechMetrics {
  emotion: string
  speaking_rate_wpm: number
  filler_rate: number
  confidence_score: number
  flags: string[]
}

export interface LiveError {
  message: string
  fatal: boolean
}

type ServerEvent = {
  type: "control"
  event: string
  text?: string
  phase?: string
  sample_rate?: number
  should_end?: boolean
  sentiment?: Partial<SpeechMetrics>
  messages?: { role: "user" | "assistant"; content: string }[]
  message?: string
  code?: string
  fatal?: boolean
}

// Talking over the interviewer. The bar is higher than for ordinary speech so
// that echo from the speakers doesn't cut the interviewer off.
const BARGE_IN_LEVEL = 0.04
const BARGE_IN_FRAMES = 5 // x 64 ms
const RETRY_SECONDS = [1, 2, 4, 8, 15, 30] // stays inside the server's 2-minute grace period
const CLOSE_POLICY = 1008
const CLOSE_REPLACED = 4000

function micErrorMessage(err: unknown) {
  const name = err instanceof DOMException ? err.name : ""
  if (name === "NotAllowedError") {
    return "Bodhi needs your microphone. Allow it from the icon in your browser's address bar, then try again."
  }
  if (name === "NotFoundError") return "No microphone found. Connect one and try again."
  if (name === "NotReadableError") return "Another app is using your microphone. Close it and try again."
  return "Your microphone could not be started. Check it and try again."
}

export function useLiveInterview(onEnded: (sessionId: string) => void) {
  const { getToken } = useAuth()
  const [status, setStatus] = useState<LiveStatus>("connecting")
  const [turns, setTurns] = useState<Turn[]>([])
  const [interim, setInterim] = useState("")
  const [phase, setPhase] = useState("intro")
  const [metrics, setMetrics] = useState<SpeechMetrics | null>(null)
  const [error, setError] = useState<LiveError | null>(null)
  const [muted, setMuted] = useState(false)
  const [speechAvailable, setSpeechAvailable] = useState(true)

  const ctx = useRef<AudioContext | null>(null)
  const mic = useRef<MediaStream | null>(null)
  const player = useRef<PcmPlayer | null>(null)
  const ws = useRef<WebSocket | null>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const micLevel = useRef(0)
  const replying = useRef(false) // interviewer audio is arriving or playing
  const dropAudio = useRef(false) // between our interrupt and the server's reply to it
  const closed = useRef(true)
  const ending = useRef(false)
  const onEndedRef = useRef(onEnded)
  useEffect(() => {
    onEndedRef.current = onEnded
  }, [onEnded])

  const send = useCallback((message: Record<string, unknown>) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(message))
  }, [])

  const stop = useCallback(() => {
    closed.current = true
    clearTimeout(retryTimer.current)
    ws.current?.close()
    ws.current = null
    player.current?.stop()
    player.current = null
    mic.current?.getTracks().forEach((track) => track.stop())
    mic.current = null
    if (ctx.current?.state !== "closed") void ctx.current?.close()
    ctx.current = null
  }, [])
  useEffect(() => stop, [stop])

  /** Must run from a click: browsers only allow audio to start from one. */
  const openMic = useCallback(async () => {
    stop()
    try {
      const context = new AudioContext()
      ctx.current = context
      await context.resume()
      mic.current = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      await context.audioWorklet.addModule("/mic-worklet.js")
      const node = new AudioWorkletNode(context, "mic", { numberOfOutputs: 0 })
      context.createMediaStreamSource(mic.current).connect(node)
      player.current = new PcmPlayer(context)

      let loudFrames = 0
      let recent: ArrayBuffer[] = []
      node.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
        micLevel.current = data.level
        const socket = ws.current
        if (socket?.readyState !== WebSocket.OPEN) return
        if (!replying.current) {
          socket.send(data.pcm)
          return
        }
        // While the interviewer talks, hold the mic back so their voice isn't
        // transcribed as an answer, but keep the last moments in case the
        // candidate has started talking over them.
        recent = [...recent, data.pcm].slice(-BARGE_IN_FRAMES * 2)
        loudFrames = data.level > BARGE_IN_LEVEL ? loudFrames + 1 : 0
        if (loudFrames < BARGE_IN_FRAMES || ending.current || !player.current?.playing) return
        loudFrames = 0
        replying.current = false
        dropAudio.current = true
        player.current.stop()
        socket.send(JSON.stringify({ type: "interrupt" }))
        recent.forEach((frame) => socket.send(frame))
        recent = []
        setStatus("listening")
      }
    } catch (err) {
      stop()
      throw new Error(micErrorMessage(err))
    }
  }, [stop])

  const connect = useCallback(
    async (sessionId: string) => {
      closed.current = false
      ending.current = replying.current = dropAudio.current = false
      setTurns([])
      setInterim("")
      setMetrics(null)
      setError(null)
      setMuted(false)
      setSpeechAvailable(true)
      setStatus("connecting")
      let attempt = 0

      const finishReply = (then: () => void) =>
        player.current?.whenDrained(() => {
          replying.current = false
          then()
        })

      const handle = (msg: ServerEvent) => {
        switch (msg.event) {
          case "session_config":
            if (player.current && msg.sample_rate) player.current.sampleRate = msg.sample_rate
            break
          case "resumed":
            setTurns(
              (msg.messages ?? []).map((m) => ({
                speaker: m.role === "user" ? "user" : "bodhi",
                text: m.content,
              }))
            )
            if (msg.phase) setPhase(msg.phase)
            setStatus("listening")
            break
          case "greeting_start":
          case "reassurance":
          case "text_chunk":
            replying.current = true
            setTurns((prev) => [...prev, { speaker: "bodhi", text: msg.text ?? "" }])
            if (msg.phase) setPhase(msg.phase)
            setStatus("speaking")
            break
          case "greeting_complete":
            finishReply(() => setStatus("listening"))
            break
          case "interim_transcript":
            setInterim(msg.text ?? "")
            break
          case "transcript":
            setInterim("")
            setError(null)
            setTurns((prev) => [...prev, { speaker: "user", text: msg.text ?? "" }])
            setStatus("thinking")
            break
          case "reply_complete":
            if (msg.phase) setPhase(msg.phase)
            if (msg.sentiment?.speaking_rate_wpm !== undefined) {
              setMetrics(msg.sentiment as SpeechMetrics)
            }
            if (msg.should_end) {
              ending.current = true
              finishReply(() => {
                setStatus("ended")
                onEndedRef.current(sessionId)
              })
            } else {
              finishReply(() => setStatus("listening"))
            }
            break
          case "interrupted":
            dropAudio.current = false
            break
          case "error":
            if (msg.code === "stt") setSpeechAvailable(false)
            if (msg.code === "llm") setStatus("listening")
            setError({ message: msg.message ?? "Something went wrong.", fatal: Boolean(msg.fatal) })
            break
        }
      }

      const open = async () => {
        const url = socketUrl(`/api/interviews/${sessionId}/ws`, await getToken())
        if (closed.current) return
        const socket = new WebSocket(url)
        socket.binaryType = "arraybuffer"
        ws.current = socket
        socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
          if (typeof data === "string") {
            attempt = 0
            handle(JSON.parse(data))
          } else if (!dropAudio.current) {
            player.current?.push(data)
          }
        }
        socket.onclose = ({ code, reason }) => {
          // Once ending, the last audio may still be playing; let it finish.
          if (closed.current || ending.current || ws.current !== socket) return
          player.current?.stop()
          replying.current = dropAudio.current = false
          if (code === CLOSE_POLICY || code === CLOSE_REPLACED || attempt >= RETRY_SECONDS.length) {
            setError({
              message: reason || "The connection was lost and could not be restored.",
              fatal: true,
            })
            return
          }
          setStatus("reconnecting")
          retryTimer.current = setTimeout(() => {
            // A rejected token fetch counts as another failed attempt.
            open().catch(() => socket.onclose?.(new CloseEvent("close")))
          }, RETRY_SECONDS[attempt++] * 1000)
        }
      }
      await open()
    },
    [getToken]
  )

  const toggleMute = useCallback(() => {
    // A disabled track keeps sending silence, which is what tells the server
    // the sentence is over.
    const track = mic.current?.getAudioTracks()[0]
    if (!track) return
    track.enabled = !track.enabled
    setMuted(!track.enabled)
  }, [])

  const sendAnswer = useCallback(
    (text: string) => {
      if (replying.current) {
        replying.current = false
        dropAudio.current = true
        player.current?.stop()
        send({ type: "interrupt" })
      }
      send({ type: "answer", text })
    },
    [send]
  )

  const sendEditor = useCallback((content: string) => send({ type: "editor", content }), [send])
  const sendProctorAlert = useCallback(() => send({ type: "proctor_alert" }), [send])

  /** Loudness of whoever is talking, for the visualiser. Read per frame, not state. */
  const getLevel = useCallback(
    () => (player.current?.playing ? player.current.level : micLevel.current),
    []
  )

  return {
    status, turns, interim, phase, metrics, error, muted, speechAvailable,
    openMic, connect, stop, toggleMute, sendAnswer, sendEditor, sendProctorAlert, getLevel,
  }
}
