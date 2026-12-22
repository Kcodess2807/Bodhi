"use client"

import { useEffect, useRef, useState } from "react"
import { useAuth } from "@clerk/nextjs"
import { usePathname } from "next/navigation"
import { PrimaryButton } from "@/components/ui/primary-button"
import { StatusMessage } from "@/components/ui/status-message"
import { errorMessage, getCurrentUserStatus, uploadResume } from "@/lib/api"

const SKIPPED = "bodhi_skip_resume"

/** Offers a resume upload once after sign-in. Never appears over an interview. */
export default function ResumeUploadModal() {
  const { isSignedIn } = useAuth()
  const pathname = usePathname()
  const dialog = useRef<HTMLDialogElement>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")
  const allowed = isSignedIn && !pathname.startsWith("/interview") && !pathname.startsWith("/report")

  useEffect(() => {
    const el = dialog.current
    if (!allowed || localStorage.getItem(SKIPPED)) return
    let current = true
    getCurrentUserStatus()
      .then((status) => {
        if (current && !status.has_resume) el?.showModal()
      })
      .catch(() => {}) // only an offer; not worth an error
    return () => {
      current = false
      el?.close()
    }
  }, [allowed])

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get("file") as File
    setUploading(true)
    setError("")
    try {
      await uploadResume(file)
      dialog.current?.close()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  return (
    <dialog
      ref={dialog} aria-labelledby="resume-title" onCancel={() => localStorage.setItem(SKIPPED, "true")}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-[#37322F] shadow-2xl backdrop:bg-[#37322F]/40 backdrop:backdrop-blur-sm"
    >
      <h2 id="resume-title" className="font-serif text-3xl">Add your resume</h2>
      <p className="mt-2 text-sm leading-relaxed text-[#37322F]/75">
        Bodhi can then ask about your own experience. You can also add it later from the interview setup page.
      </p>
      <form onSubmit={submit} className="mt-5 space-y-5">
        {error && <StatusMessage message={error} type="error" />}
        <label className="block text-sm font-medium">
          PDF or DOCX, up to 10 MB
          <input
            type="file" name="file" accept=".pdf,.docx" required disabled={uploading}
            className="mt-2 block w-full rounded-xl border-2 border-[#37322F]/[0.12] p-3 text-sm file:mr-4 file:rounded-full file:border-0 file:bg-[#37322F] file:px-4 file:py-1.5 file:text-xs file:font-semibold file:text-white"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button" disabled={uploading}
            onClick={() => {
              localStorage.setItem(SKIPPED, "true")
              dialog.current?.close()
            }}
            className="h-12 rounded-xl px-5 text-sm font-medium hover:bg-[#37322F]/5"
          >
            Not now
          </button>
          <PrimaryButton type="submit" loading={uploading}>{uploading ? "Reading…" : "Upload"}</PrimaryButton>
        </div>
      </form>
    </dialog>
  )
}
