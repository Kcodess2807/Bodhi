import { redirect } from "next/navigation"

export default async function DemoPhaseRedirect({ params }: { params: Promise<{ phase: string }> }) {
  const { phase } = await params
  redirect(`/interview?demo=true&phase=${encodeURIComponent(phase)}`)
}
