import Link from "next/link"
import { ArrowRight } from "lucide-react"
import Navbar from "@/components/Navbar"
import PageBackdrop from "@/components/PageBackdrop"

const ROUNDS = [
  ["Introduction", "Your background, and what you're looking for."],
  ["Technical", "Concepts and design for the role, with follow-ups when an answer is thin."],
  ["Behavioral", "Specific situations: what you did, why, and how it turned out."],
  ["Coding", "Talk through a problem and write code the interviewer can read."],
  ["Projects", "Decisions and trade-offs in work you've actually done."],
  ["Wrap-up", "Your questions, and a short summary."],
]

const REPORT = [
  ["A grade for each round", "Accuracy, depth, communication and confidence, scored answer by answer."],
  ["What to fix first", "Strengths and gaps drawn from what you said, not generic advice."],
  ["How you came across", "Speaking pace, filler words, and how often you looked away."],
]

const FAQ = [
  ["Do I need to type anything?", "No. You speak and the interviewer speaks back. If your microphone fails, or you'd rather type, there's a text box in every interview."],
  ["Can I interrupt?", "Yes. Start talking and the interviewer stops to listen."],
  ["How long does it take?", "A full interview runs up to 45 minutes. A single practice round takes about five. You can end early and still get a report."],
  ["Can it use my resume or a job description?", "Both. Upload a resume to be asked about your own work, or paste a job description to focus on what that job needs."],
  ["Is my camera recorded?", "No. The camera is optional. It is checked on your device, and only the results, such as looking away, are saved to your report."],
]

const PRIMARY =
  "inline-flex items-center gap-2 h-12 px-7 rounded-full bg-[#37322F] text-white text-[15px] font-semibold transition-colors hover:bg-[#1F1C1A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#37322F]"

export default function LandingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#F7F5F3] text-[#37322F] font-sans">
      <PageBackdrop />
      <Navbar />
      <main className="relative mx-auto max-w-5xl px-5 sm:px-8">
        <section className="pt-36 sm:pt-44 text-center">
          <h1 className="font-serif text-5xl sm:text-7xl leading-[1.05] tracking-tight text-balance">
            Practice the interview out loud
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-[#37322F]/80 text-pretty">
            Bodhi is a voice interviewer. It asks, listens, follows up on weak answers, and gives you a
            scored report when you&apos;re done.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
            <Link prefetch={false} href="/interview" className={PRIMARY}>
              Start an interview <ArrowRight className="size-4" />
            </Link>
            <Link prefetch={false} href="/interview/demo" className="text-[15px] font-medium underline underline-offset-4 decoration-[#37322F]/30 hover:decoration-[#37322F]">
              Try one round first
            </Link>
          </div>
        </section>

        <Preview />

        <section className="py-20 sm:py-28 border-t border-[#37322F]/10">
          <h2 className="font-serif text-4xl sm:text-5xl text-balance">Six rounds, like the real thing</h2>
          <ol className="mt-12 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {ROUNDS.map(([title, detail]) => (
              <li key={title} className="border-t-2 border-[#37322F] pt-4">
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-[#37322F]/75">{detail}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="py-20 sm:py-28 border-t border-[#37322F]/10 grid gap-12 lg:grid-cols-2">
          <h2 className="font-serif text-4xl sm:text-5xl text-balance">Then a report you can act on</h2>
          <dl className="space-y-8">
            {REPORT.map(([title, detail]) => (
              <div key={title}>
                <dt className="text-lg font-semibold">{title}</dt>
                <dd className="mt-1 leading-relaxed text-[#37322F]/75">{detail}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="py-20 sm:py-28 border-t border-[#37322F]/10 grid gap-12 lg:grid-cols-2">
          <h2 className="font-serif text-4xl sm:text-5xl">Questions</h2>
          <div className="divide-y divide-[#37322F]/10">
            {FAQ.map(([question, answer]) => (
              <details key={question} className="group py-4 first:pt-0">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                  {question}
                  <span aria-hidden className="text-xl leading-none transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 pr-8 leading-relaxed text-[#37322F]/75">{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="py-24 border-t border-[#37322F]/10 text-center">
          <h2 className="font-serif text-4xl sm:text-5xl text-balance">Your next answer could be a practiced one</h2>
          <Link prefetch={false} href="/interview" className={`${PRIMARY} mt-8`}>
            Start an interview <ArrowRight className="size-4" />
          </Link>
        </section>
      </main>
      <footer className="relative border-t border-[#37322F]/10 px-5 py-8 text-center text-sm text-[#37322F]/70">
        Bodhi, a voice-first mock interviewer
      </footer>
    </div>
  )
}

/** A still of the live screen. */
function Preview() {
  return (
    <figure className="my-16 sm:my-20 overflow-hidden rounded-3xl border border-[#37322F]/10 bg-white shadow-[0_32px_80px_-32px_rgba(55,50,47,0.35)] grid md:grid-cols-[1fr_1fr]">
      <div className="flex flex-col items-center justify-center gap-5 bg-[#F7F5F3] px-8 py-12 text-center">
        <div
          aria-hidden
          className="size-36 rounded-full animate-float shadow-[0_24px_60px_-16px_rgba(55,50,47,0.55),inset_0_2px_12px_rgba(255,255,255,0.35)]"
          style={{ background: "radial-gradient(circle at 32% 26%, #F3E3CF 0%, #C99A6B 32%, #7A5540 62%, #37322F 100%)" }}
        />
        <p className="text-sm font-medium text-[#37322F]/70">Bodhi is speaking</p>
        <p className="max-w-xs font-serif text-2xl leading-snug">
          You said the cache fixed it. What happens when that entry goes stale?
        </p>
      </div>
      <div className="space-y-5 p-7 text-[15px] leading-relaxed">
        {[
          ["Bodhi", "Tell me about a time you made something faster."],
          ["You", "Our product page was slow because every view hit the database, so I put a cache in front of it. It went from about two seconds to under two hundred milliseconds."],
          ["Bodhi", "You said the cache fixed it. What happens when that entry goes stale?"],
        ].map(([speaker, text]) => (
          <div key={text}>
            <p className="text-xs font-semibold text-[#37322F]/60">{speaker}</p>
            <p className="mt-1">{text}</p>
          </div>
        ))}
      </div>
      <figcaption className="sr-only">Example of a live interview, with an invented conversation</figcaption>
    </figure>
  )
}
