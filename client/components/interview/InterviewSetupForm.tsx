"use client"

import { useEffect, useState } from "react"
import { useUser } from "@clerk/nextjs"
import { Building2, Check, FileText } from "lucide-react"
import { FormInput } from "@/components/ui/form-input"
import { PrimaryButton } from "@/components/ui/primary-button"
import { StatusMessage } from "@/components/ui/status-message"
import {
  errorMessage, getCurrentUserStatus, getUserProfile, listCompanies, uploadResume,
  type CompanyProfile,
} from "@/lib/api"
import { cn } from "@/lib/utils"

export interface InterviewFormData {
  candidate_name: string
  company: string
  role: string
  experience_level: string
  mode: "standard" | "option_a" | "option_b"
  user_id: string
  jd_text: string
  interviewer_persona: "bodhi" | "riya"
}

const LEVELS = ["Intern", "Junior", "Mid-Level", "Senior"]
const FIELD =
  "w-full rounded-xl border-2 border-[#37322F]/[0.12] bg-white px-4 py-3 text-[15px] text-[#37322F] placeholder:text-[#37322F]/55 outline-none focus:border-[#37322F] focus:ring-4 focus:ring-[#37322F]/10"

export function InterviewSetupForm({ onSubmit, loading, demo, fromResume }: {
  onSubmit: (data: InterviewFormData) => void
  loading: boolean
  demo: boolean
  fromResume: boolean
}) {
  const { user } = useUser()
  const [basis, setBasis] = useState<"company" | "resume">(fromResume ? "resume" : "company")
  const [name, setName] = useState("")
  const [company, setCompany] = useState("")
  const [role, setRole] = useState("Software Engineer")
  const [level, setLevel] = useState("Mid-Level")
  const [jd, setJd] = useState("")
  const [persona, setPersona] = useState<"bodhi" | "riya">("bodhi")
  const [companies, setCompanies] = useState<CompanyProfile[]>([])
  const [resumeId, setResumeId] = useState("") // profile id, set once a resume is on file
  const [replacing, setReplacing] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")

  // Prefill from the account. Every field works without it, so failures are quiet.
  useEffect(() => {
    if (!user) return
    if (user.fullName) setName((current) => current || user.fullName!)
    getUserProfile()
      .then((profile) => {
        if (profile.full_name) setName(profile.full_name)
        if (profile.experience_level && LEVELS.includes(profile.experience_level)) {
          setLevel(profile.experience_level)
        }
      })
      .catch(() => {})
    getCurrentUserStatus()
      .then((status) => { if (status.has_resume) setResumeId(status.user_id) })
      .catch(() => {})
    listCompanies().then(setCompanies).catch(() => {})
  }, [user])

  const pickCompany = (value: string) => {
    setCompany(value)
    const known = companies.find((c) => c.company_name.toLowerCase() === value.trim().toLowerCase())
    if (!known) return
    if (known.role !== "general") setRole(known.role)
    if (LEVELS.includes(known.experience_level)) setLevel(known.experience_level)
  }

  const upload = async (file?: File) => {
    if (!file) return
    setUploading(true)
    setError("")
    try {
      setResumeId((await uploadResume(file)).user_id)
      setReplacing(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  const needsResume = !demo && basis === "resume" && (!resumeId || replacing)
  const tailored = basis === "company" && Boolean(jd.trim() && resumeId)

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit({
          candidate_name: name.trim(),
          company: basis === "company" && company.trim() ? company.trim() : "General",
          role: role.trim() || "Software Engineer",
          experience_level: level,
          mode: basis === "resume" ? "option_a" : tailored ? "option_b" : "standard",
          user_id: basis === "resume" || tailored ? resumeId : "",
          jd_text: basis === "company" ? jd.trim() : "",
          interviewer_persona: persona,
        })
      }}
    >
      {error && <StatusMessage message={error} type="error" />}

      {!demo && (
        <Choices
          legend="Base the questions on" value={basis} onChange={setBasis}
          options={[
            { value: "company", title: "A job", detail: "Role, company or job description", icon: <Building2 className="size-5" /> },
            { value: "resume", title: "My resume", detail: "Your own experience", icon: <FileText className="size-5" /> },
          ]}
        />
      )}

      <Field label="Your name">
        <FormInput required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>

      {!demo && basis === "company" && (
        <>
          <Field label="Role">
            <FormInput required maxLength={120} value={role} onChange={(e) => setRole(e.target.value)} />
          </Field>
          <Field label="Company" hint="optional">
            <FormInput
              list="companies" maxLength={120} value={company} placeholder="Any company"
              onChange={(e) => pickCompany(e.target.value)}
            />
            <datalist id="companies">
              {[...new Set(companies.map((c) => c.company_name))].map((c) => <option key={c} value={c} />)}
            </datalist>
          </Field>
          <Field label="Level">
            <select value={level} onChange={(e) => setLevel(e.target.value)} className={FIELD}>
              {LEVELS.map((l) => <option key={l}>{l}</option>)}
            </select>
          </Field>
          <Field label="Job description" hint="optional">
            <textarea
              value={jd} maxLength={20_000} rows={3} onChange={(e) => setJd(e.target.value)}
              placeholder="Paste it here to focus the questions" className={cn(FIELD, "resize-y")}
            />
          </Field>
          {tailored && (
            <p className="text-sm text-[#37322F]/70">Your resume will be compared with this job description.</p>
          )}
        </>
      )}

      {!demo && basis === "resume" && (needsResume ? (
        <Field label="Resume" hint="PDF or DOCX, up to 10 MB">
          <input
            type="file" accept=".pdf,.docx" disabled={uploading} onChange={(e) => upload(e.target.files?.[0])}
            className={cn(FIELD, "file:mr-4 file:rounded-full file:border-0 file:bg-[#37322F] file:px-4 file:py-1.5 file:text-xs file:font-semibold file:text-white")}
          />
          {uploading && <p role="status" className="mt-2 text-sm text-[#37322F]/70">Reading your resume…</p>}
        </Field>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-[#F7F5F3] px-4 py-3 text-sm">
          <Check className="size-4" /> Resume on file
          <button type="button" onClick={() => setReplacing(true)} className="ml-auto underline underline-offset-4">
            Replace
          </button>
        </p>
      ))}

      <Choices
        legend="Interviewer" value={persona} onChange={setPersona}
        options={[
          { value: "bodhi", title: "Bodhi", detail: "Tough but fair" },
          { value: "riya", title: "Riya", detail: "Supportive, thorough" },
        ]}
      />

      <PrimaryButton type="submit" fullWidth loading={loading} disabled={needsResume || uploading}>
        {loading ? "Preparing your questions…" : "Start interview"}
      </PrimaryButton>
      <p className="text-xs leading-relaxed text-[#37322F]/70">
        Your browser will ask for your microphone and camera. Your voice is sent to a speech service to
        be transcribed. The camera is optional: it is checked on your device for attention and
        proctoring, and the video is never uploaded.
      </p>
    </form>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-[#37322F]">
        {label} {hint && <span className="font-normal text-[#37322F]/70">({hint})</span>}
      </span>
      {children}
    </label>
  )
}

function Choices<T extends string>({ legend, value, onChange, options }: {
  legend: string
  value: T
  onChange: (value: T) => void
  options: { value: T; title: string; detail: string; icon?: React.ReactNode }[]
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-[#37322F]">{legend}</legend>
      <div className="grid grid-cols-2 gap-3">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer flex-col gap-0.5 rounded-xl border-2 border-[#37322F]/[0.12] p-4 text-[#37322F] transition-colors hover:border-[#37322F]/30 has-checked:border-[#37322F] has-checked:bg-[#37322F] has-checked:text-white has-focus-visible:ring-4 has-focus-visible:ring-[#37322F]/20"
          >
            <input
              type="radio" name={legend} className="sr-only" checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.icon}
            <span className="text-sm font-semibold">{option.title}</span>
            <span className="text-xs opacity-75">{option.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
