"use client"

import { useEffect, useRef } from "react"
import type { LiveStatus } from "@/hooks/useLiveInterview"

/** A sphere that swells with whoever is speaking. Purely decorative. */
export function VoiceOrb({ status, getLevel }: { status: LiveStatus; getLevel: () => number }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    let smooth = 0
    const draw = () => {
      // Speech sits around 0.02-0.2 RMS; the square root spreads the quiet end.
      const target = Math.min(1, Math.sqrt(getLevel()) * 1.8)
      smooth += (target - smooth) * (target > smooth ? 0.35 : 0.08)
      ref.current?.style.setProperty("--level", smooth.toFixed(3))
      frame = requestAnimationFrame(draw)
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) draw()
    return () => cancelAnimationFrame(frame)
  }, [getLevel])

  const busy = status === "thinking" || status === "connecting" || status === "reconnecting"
  return (
    <div ref={ref} aria-hidden className="relative grid place-items-center size-52 sm:size-64 [--level:0]">
      {[1.35, 1.18].map((scale) => (
        <div
          key={scale}
          className="absolute inset-6 rounded-full bg-[#37322F]/[0.06]"
          style={{ transform: `scale(calc(1 + var(--level) * ${scale - 1} * 2))` }}
        />
      ))}
      <div
        className={`absolute inset-10 rounded-full shadow-[0_24px_60px_-16px_rgba(55,50,47,0.55),inset_0_2px_12px_rgba(255,255,255,0.35)] transition-[filter,opacity] duration-500 ${
          busy ? "animate-pulse opacity-80" : ""
        } ${status === "listening" ? "saturate-50" : ""}`}
        style={{
          background:
            "radial-gradient(circle at 32% 26%, #F3E3CF 0%, #C99A6B 32%, #7A5540 62%, #37322F 100%)",
          transform: "scale(calc(1 + var(--level) * 0.16))",
        }}
      />
    </div>
  )
}
