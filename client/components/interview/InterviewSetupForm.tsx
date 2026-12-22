"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useUser } from "@clerk/nextjs";
import { CheckIcon, CompanyIcon, ResumeIcon } from "@/components/app/ui/icons";
import { Button } from "@/components/app/ui/button";
import { Chip } from "@/components/app/ui/chip";
import { Alert } from "@/components/app/ui/feedback";
import { Field, Input, LABEL, Select, Textarea } from "@/components/app/ui/form";
import {
  type CandidateProfile,
  type CompanyProfile,
  errorMessage,
  getCurrentUserStatus,
  getResumeProfile,
  getUserProfile,
  listCompanies,
  uploadResume,
} from "@/lib/api";
import { cn } from "@/lib/utils";

export interface InterviewFormData {
  candidate_name: string;
  company: string;
  role: string;
  experience_level: string;
  mode: "standard" | "option_a" | "option_b";
  user_id: string;
  jd_text: string;
  interviewer_persona: "bodhi" | "riya";
}

const LEVELS = ["Intern", "Junior", "Mid-Level", "Senior"];

export function InterviewSetupForm({
  onSubmit,
  loading,
  demo,
  fromResume,
}: {
  onSubmit: (data: InterviewFormData) => void;
  loading: boolean;
  demo: boolean;
  fromResume: boolean;
}) {
  const { user } = useUser();
  const [basis, setBasis] = useState<"company" | "resume">(fromResume ? "resume" : "company");
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("Software Engineer");
  const [level, setLevel] = useState("Mid-Level");
  const [jd, setJd] = useState("");
  const [persona, setPersona] = useState<"bodhi" | "riya">("bodhi");
  const [companies, setCompanies] = useState<CompanyProfile[]>([]);
  const [resumeId, setResumeId] = useState(""); // profile id, set once a resume is on file
  const [resume, setResume] = useState<CandidateProfile | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  // Prefill from the account. Every field works without it, so failures are quiet.
  useEffect(() => {
    if (!user) return;
    if (user.fullName) setName((current) => current || user.fullName!);
    getUserProfile()
      .then((profile) => {
        if (profile.full_name) setName(profile.full_name);
        if (profile.experience_level && LEVELS.includes(profile.experience_level)) {
          setLevel(profile.experience_level);
        }
      })
      .catch(() => {});
    getCurrentUserStatus()
      .then(async (status) => {
        if (!status.has_resume) return;
        setResumeId(status.user_id);
        setResume(await getResumeProfile(status.user_id));
      })
      .catch(() => {});
    listCompanies().then(setCompanies).catch(() => {});
  }, [user]);

  const pickCompany = (value: string) => {
    setCompany(value);
    const known = companies.find((c) => c.company_name.toLowerCase() === value.trim().toLowerCase());
    if (!known) return;
    if (known.role !== "general") setRole(known.role);
    if (LEVELS.includes(known.experience_level)) setLevel(known.experience_level);
  };

  const upload = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const uploaded = await uploadResume(file);
      setResumeId(uploaded.user_id);
      setResume(uploaded.profile);
      setReplacing(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const needsResume = !demo && basis === "resume" && (!resumeId || replacing);
  // A job description plus a resume gets a gap analysis between the two.
  const tailored = !demo && Boolean(jd.trim() && resumeId);

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          candidate_name: name.trim(),
          company: basis === "company" && company.trim() ? company.trim() : "General",
          role: role.trim() || "Software Engineer",
          experience_level: level,
          mode: tailored ? "option_b" : basis === "resume" && !demo ? "option_a" : "standard",
          user_id: !demo && (basis === "resume" || tailored) ? resumeId : "",
          jd_text: demo ? "" : jd.trim(),
          interviewer_persona: persona,
        });
      }}
    >
      {error && <Alert>{error}</Alert>}

      {!demo && (
        <Choices
          legend="Interview mode"
          value={basis}
          onChange={setBasis}
          options={[
            {
              value: "company",
              title: "Job based",
              detail: "A role, at any company you like",
              mark: <CompanyIcon size={18} />,
            },
            {
              value: "resume",
              title: "Resume based",
              detail: "Your own experience",
              mark: <ResumeIcon size={18} />,
            },
          ]}
        />
      )}

      {!demo && basis === "resume" && (needsResume ? (
        <Field label="Upload resume" required hint="PDF or DOCX, up to 10 MB">
          <input
            type="file"
            accept=".pdf,.docx"
            disabled={uploading}
            onChange={(e) => upload(e.target.files?.[0])}
            className="w-full cursor-pointer rounded-lg border border-bodhi-line bg-bodhi-surface px-3.5 py-3 text-sm text-neutral-600 file:mr-3 file:rounded-md file:border-0 file:bg-[#1a1a1a] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-bodhi-clay/20 disabled:opacity-50"
          />
          {uploading && (
            <span role="status" className="block text-sm text-neutral-500">
              Reading your resume…
            </span>
          )}
        </Field>
      ) : (
        <ResumeSummary profile={resume} onReplace={() => setReplacing(true)} />
      ))}

      <Field label="Your name" required>
        <Input required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>

      {!demo && basis === "company" && (
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="Role" required>
            <Input required maxLength={120} value={role} onChange={(e) => setRole(e.target.value)} />
          </Field>
          <Field label="Company (optional)">
            <Input
              list="companies"
              maxLength={120}
              value={company}
              placeholder="Any company"
              onChange={(e) => pickCompany(e.target.value)}
            />
            <datalist id="companies">
              {[...new Set(companies.map((c) => c.company_name))].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
        </div>
      )}

      {!demo && (
        <>
          <Field label="Experience level" required>
            <Select value={level} onChange={(e) => setLevel(e.target.value)}>
              {LEVELS.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="Job description (optional)"
            hint={tailored ? "Your resume will be compared with this job description." : undefined}
          >
            <Textarea
              rows={4}
              maxLength={20_000}
              value={jd}
              onChange={(e) => setJd(e.target.value)}
              placeholder="Paste it here to focus the questions"
              className="resize-y"
            />
          </Field>
        </>
      )}

      <div className="border-t border-bodhi-line pt-6">
        <Choices
          legend="Choose interviewer"
          value={persona}
          onChange={setPersona}
          options={[
            { value: "bodhi", title: "Bodhi", detail: "Tough but fair", mark: "B" },
            { value: "riya", title: "Riya", detail: "Supportive, thorough", mark: "R" },
          ]}
        />
      </div>

      <Button type="submit" fullWidth loading={loading} disabled={needsResume || uploading}>
        Start interview
      </Button>
      <p className="text-xs leading-relaxed text-neutral-500">
        Your browser will ask for your microphone and camera. Your voice is sent to a speech service to be
        transcribed. The camera is optional: it is checked on your device for attention and proctoring, and
        the video is never uploaded.
      </p>
    </form>
  );
}

function ResumeSummary({ profile, onReplace }: { profile: CandidateProfile | null; onReplace: () => void }) {
  return (
    <div className="rounded-lg border border-bodhi-line bg-bodhi-bg/60 p-4">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-[#1a1a1a]">
          <CheckIcon size={15} className="text-emerald-600" />
          Resume ready
        </p>
        <button
          type="button"
          onClick={onReplace}
          className="text-xs text-neutral-500 underline underline-offset-4 transition-colors hover:text-[#1a1a1a]"
        >
          Replace
        </button>
      </div>
      {profile && (
        <>
          <p className="mt-1.5 text-sm text-[#1a1a1a]">{profile.name}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {profile.skills.slice(0, 5).map((skill) => (
              <Chip key={skill}>{skill}</Chip>
            ))}
            {profile.skills.length > 5 && (
              <span className="text-xs text-neutral-500">+{profile.skills.length - 5}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Choices<T extends string>({
  legend,
  value,
  onChange,
  options,
}: {
  legend: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; title: string; detail: string; mark: ReactNode }[];
}) {
  return (
    <fieldset>
      <legend className={cn(LABEL, "mb-2")}>{legend}</legend>
      <div className="grid grid-cols-2 gap-3">
        {options.map((option) => (
          <label
            key={option.value}
            className="group flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-bodhi-line bg-bodhi-surface p-5 text-center text-[#1a1a1a] transition-all hover:border-neutral-300 has-checked:border-[#1a1a1a] has-checked:bg-[#1a1a1a] has-checked:text-white has-checked:shadow-[0_8px_20px_-6px_rgba(26,26,26,0.35)] has-focus-visible:ring-4 has-focus-visible:ring-bodhi-clay/30"
          >
            <input
              type="radio"
              name={legend}
              className="sr-only"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span
              aria-hidden
              className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-sm font-semibold text-neutral-600 group-has-checked:bg-white/15 group-has-checked:text-white"
            >
              {option.mark}
            </span>
            <span className="text-sm font-semibold">{option.title}</span>
            <span className="text-[11px] text-neutral-500 group-has-checked:text-white/75">{option.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
