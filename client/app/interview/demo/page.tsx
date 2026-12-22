import Link from "next/link"
import { ArrowRight } from "lucide-react"
import Navbar from "@/components/Navbar"
import PageBackdrop from "@/components/PageBackdrop"

const ROUNDS = [
  { phase: "intro", title: "Introduction", description: "Introduce yourself and talk about your background" },
  { phase: "technical", title: "Technical", description: "Concepts, language internals and system design" },
  { phase: "behavioral", title: "Behavioral", description: "Teamwork, conflict and ownership, with specifics" },
  { phase: "dsa", title: "Coding", description: "Solve a problem out loud, with a code editor" },
  { phase: "project", title: "Projects", description: "Decisions and trade-offs in something you built" },
]

export default function PracticePage() {
  return (
    <div className="min-h-screen bg-[#F7F5F3] text-[#37322F] relative overflow-hidden font-sans">
      <PageBackdrop />
      <Navbar />
      <main className="relative mx-auto max-w-2xl px-4 pt-32 pb-16">
        <h1 className="font-serif text-4xl sm:text-5xl">Practice one round</h1>
        <p className="mt-3 text-[#37322F]/75 leading-relaxed">
          Three to five questions, about five minutes, and the same scored report as a full interview.
          Questions are for a software engineer role.
        </p>
        <ul className="mt-10 border-t border-[#37322F]/15">
          {ROUNDS.map((round) => (
            <li key={round.phase} className="border-b border-[#37322F]/15">
              <Link
                href={`/interview?demo=true&phase=${round.phase}`}
                className="group flex items-center gap-6 py-5 focus-visible:outline-2 focus-visible:outline-[#37322F]"
              >
                <span className="flex-1">
                  <span className="block text-lg font-semibold">{round.title}</span>
                  <span className="mt-0.5 block text-[15px] text-[#37322F]/75">{round.description}</span>
                </span>
                <ArrowRight aria-hidden className="size-5 transition-transform group-hover:translate-x-1" />
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/interview" className="mt-8 inline-block text-sm underline underline-offset-4">
          Set up a full interview instead
        </Link>
      </main>
    </div>
  )
}
