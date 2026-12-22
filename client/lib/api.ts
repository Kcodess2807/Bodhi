const BASE = process.env.NEXT_PUBLIC_API_URL ?? "";

declare global {
  interface Window {
    Clerk?: { session?: { getToken(): Promise<string | null> } | null };
  }
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** The message to show a person for any thrown value. */
export const errorMessage = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong. Please try again.";

/** Build a WebSocket URL. Browsers can't set headers on one, so the token goes
 *  in the query string. */
export function socketUrl(path: string, token: string | null) {
  const base = (BASE || "http://localhost:8000").replace(/^http/, "ws");
  return `${base}${path}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

async function toApiError(res: Response): Promise<ApiError> {
  if (res.status === 401) return new ApiError(401, "Your session has expired. Sign in again.");
  if (res.status === 429) return new ApiError(429, "Too many requests. Wait a minute and try again.");
  const body = await res.json().catch(() => null);
  // `detail` is a string for our own errors and a list for validation errors.
  const detail = Array.isArray(body?.detail)
    ? body.detail.map((d: { loc: string[]; msg: string }) => `${d.loc.at(-1)}: ${d.msg}`).join(". ")
    : body?.detail;
  return new ApiError(res.status, detail || "The server had a problem. Please try again.");
}

async function send(path: string, init?: RequestInit, authToken?: string): Promise<Response> {
  const headers = authToken
    ? new Headers({ ...init?.headers, Authorization: `Bearer ${authToken}` })
    : await getAuthHeaders(init?.headers);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function getAuthHeaders(initHeaders?: HeadersInit): Promise<Headers> {
  const headers = new Headers(initHeaders);
  if (typeof window !== "undefined") {
    try {
      const token = await window.Clerk?.session?.getToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    } catch {
      // Silently continue — anonymous request
    }
  }
  return headers;
}

async function request<T>(
  path: string,
  init?: RequestInit,
  authToken?: string
): Promise<T> {
  const res = await send(path, init, authToken);
  if (res.status === 204) return undefined as unknown as T;
  return res.json();
}

// ── Users ───────────────────────────────────────────────

export interface UserSyncResponse {
  user_id: string;
  clerk_user_id: string;
}

export interface UserStatusResponse {
  user_id: string;
  clerk_user_id: string;
  has_resume: boolean;
}

export const upsertCurrentUser = (authToken?: string) =>
  request<UserSyncResponse>(
    "/api/users/me",
    {
      method: "POST",
    },
    authToken
  );

export const getCurrentUserStatus = (authToken?: string) =>
  request<UserStatusResponse>("/api/users/me/status", undefined, authToken);

export interface InterviewHistoryItem {
  session_id: string;
  target_company: string;
  target_role: string;
  overall_score: number | null;
  started_at: string;
  ended_at: string | null;
}

export interface UserProfileResponse {
  clerk_user_id: string;
  has_resume: boolean;
  resume_data: CandidateProfile | null;
  resume_file_name: string | null;
  interview_history: InterviewHistoryItem[];
  full_name: string | null;
  experience_level: string | null;
}

export const getUserProfile = async (authToken?: string): Promise<UserProfileResponse> => {
  const user = await request<Omit<UserProfileResponse, "resume_data"> & { resume_data: ParsedResume | null }>(
    "/api/users/me/profile", undefined, authToken
  );
  return { ...user, resume_data: user.resume_data && toCandidateProfile(user.resume_data) };
};

export const updateUserName = (full_name: string) => putJson("/api/users/me/name", { full_name });

export const updateUserExperience = (experience_level: string) =>
  putJson("/api/users/me/experience", { experience_level });

const putJson = (path: string, body: unknown) =>
  request<void>(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const downloadResume = async (filename: string | null) =>
  saveBlob(await (await send("/api/users/me/resume/download")).blob(), filename || "resume.pdf");

// ── Roles ────────────────────────────────────────────────

export interface Role {
  id: number;
  role_name: string;
  description: string;
  focus_areas: string;
  typical_topics: string;
  created_at: string;
  updated_at: string;
}

export const listRoles = () => request<Role[]>("/api/roles");

export const createRole = (data: {
  role_name: string;
  description?: string;
  focus_areas?: string;
  typical_topics?: string;
}) =>
  request<Role>("/api/roles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const deleteRole = (name: string) =>
  request<void>(`/api/roles/${encodeURIComponent(name)}`, { method: "DELETE" });

// ── Companies ────────────────────────────────────────────

export interface CompanyProfile {
  id: number;
  company_name: string;
  role: string;
  experience_level: string;
  description: string | null;
  hiring_patterns: string | null;
  tech_stack: string | null;
  contributed_by: string | null;
  updated_at: string;
  custom_metrics?: string[] | null;
}

export const listCompanies = () => request<CompanyProfile[]>("/api/companies");

export const createCompany = (data: {
  company_name: string;
  role?: string;
  experience_level?: string;
  description?: string;
  hiring_patterns?: string;
  tech_stack?: string;
}) =>
  request<CompanyProfile>("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const deleteCompany = (name: string, role: string, experience_level: string) =>
  request<void>(
    `/api/companies/${encodeURIComponent(name)}/${encodeURIComponent(role)}/${encodeURIComponent(experience_level)}`,
    { method: "DELETE" }
  );

// ── Documents ────────────────────────────────────────────

export interface IngestResponse {
  chunks_ingested: number;
}
export interface UploadResponse {
  chunks_ingested: number;
  topics_extracted: string[];
}
export interface SearchResult {
  chunk_text: string;
  similarity: number;
}
export interface TopicsResponse {
  company: string;
  role: string;
  topics: string[];
}

export const ingestText = (data: {
  company: string;
  role?: string;
  text: string;
  source_label?: string;
}) =>
  request<IngestResponse>("/api/documents/ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const uploadFile = (company: string, role: string, file: File) => {
  const form = new FormData();
  form.append("company", company);
  form.append("role", role);
  form.append("file", file);
  return request<UploadResponse>("/api/documents/upload", {
    method: "POST",
    body: form,
  });
};

export const searchDocs = (params: {
  company: string;
  role?: string;
  query: string;
  top_k?: number;
}) => {
  const sp = new URLSearchParams({
    company: params.company,
    role: params.role ?? "general",
    query: params.query,
  });
  if (params.top_k) sp.set("top_k", String(params.top_k));
  return request<SearchResult[]>(`/api/documents/search?${sp}`);
};

export const getTopics = (company: string, role: string) =>
  request<TopicsResponse>(
    `/api/documents/topics?company=${encodeURIComponent(company)}&role=${encodeURIComponent(role)}`
  );

// ── Resumes ──────────────────────────────────────────────

export interface CandidateProfile {
  name: string;
  email: string | null;
  phone: string | null;
  summary: string | null;
  skills: string[];
  experience: Array<{
    title: string;
    company: string;
    duration: string;
    description: string;
  }>;
  education: Array<{
    degree: string;
    institution: string;
    year: string;
  }>;
}

/** What the resume parser stores. The model fills it in, so anything can be missing. */
interface ParsedResume {
  full_name?: string;
  professional_summary?: string;
  contact?: { email?: string | null; phone?: string | null };
  technical_skills?: string[];
  work_experience?: Array<{
    title?: string; company?: string; start_date?: string | null; end_date?: string | null; highlights?: string[];
  }>;
  education?: Array<{
    degree?: string; field?: string | null; institution?: string; graduation_year?: string | null;
  }>;
}

const toCandidateProfile = (resume: ParsedResume): CandidateProfile => ({
  name: resume.full_name ?? "",
  email: resume.contact?.email ?? null,
  phone: resume.contact?.phone ?? null,
  summary: resume.professional_summary ?? null,
  skills: resume.technical_skills ?? [],
  experience: (resume.work_experience ?? []).map((job) => ({
    title: job.title ?? "",
    company: job.company ?? "",
    duration: [job.start_date, job.end_date].filter(Boolean).join(" – "),
    description: (job.highlights ?? []).join(" "),
  })),
  education: (resume.education ?? []).map((school) => ({
    degree: [school.degree, school.field].filter(Boolean).join(", "),
    institution: school.institution ?? "",
    year: school.graduation_year ?? "",
  })),
});

export interface ResumeUploadResponse {
  user_id: string;
  profile: CandidateProfile;
}

export const uploadResume = async (file: File, authToken?: string): Promise<ResumeUploadResponse> => {
  const form = new FormData();
  form.append("file", file);
  const { user_id, profile } = await request<{ user_id: string; profile: ParsedResume }>(
    "/api/resumes/upload",
    {
      method: "POST",
      body: form,
    },
    authToken
  );
  return { user_id, profile: toCandidateProfile(profile) };
};

export const getResumeProfile = async (userId: string) =>
  toCandidateProfile(
    (await request<{ professional_summary: ParsedResume }>(`/api/resumes/${userId}`)).professional_summary
  );

// ── Interviews ───────────────────────────────────────────

export const DEMO_PHASES = ["intro", "technical", "behavioral", "dsa", "project"] as const;
export type DemoPhase = (typeof DEMO_PHASES)[number];

/** Interviews without a company are stored under this name. */
export const companyLabel = (company: string | null | undefined) =>
  company && company !== "General" ? company : "";

export interface SessionState {
  session_id: string;
  phase: string;
  difficulty_level: number;
  phase_scores: Record<string, unknown>;
  company: string;
  role: string;
}

export interface InterviewPrepare {
  session_id: string;
}

export const prepareInterview = (data: {
  candidate_name?: string;
  company?: string;
  role?: string;
  experience_level?: string;
  mode?: "standard" | "option_a" | "option_b";
  user_id?: string;
  jd_text?: string;
  interviewer_persona?: "bodhi" | "riya";
  demo_phase?: DemoPhase;
  /** Every round, but one question each. */
  quick_demo?: boolean;
}) =>
  request<InterviewPrepare>("/api/interviews/prepare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

export const endInterview = (sessionId: string) =>
  request<void>(`/api/interviews/${sessionId}/end`, { method: "POST" });

// ── Interview Reports ────────────────────────────────────

export interface InterviewReport {
  overall_grade: string;
  overall_score_pct: number;
  total_questions: number;
  phase_breakdown: Record<string, {
    score_pct: number;
    grade: string;
    questions_asked: number;
    avg_composite: number;
    metrics: {
      accuracy: number;
      depth: number;
      communication: number;
      confidence: number;
    };
    strengths: string[];
    improvements: string[];
    feedback: string[];
  }>;
  top_strengths: string[];
  top_improvements: string[];
  cross_section_insights: string[];
  proctoring_summary: {
    total_violations: number;
    session_flagged: boolean;
    high_severity_count: number;
    medium_severity_count: number;
    low_severity_count: number;
    violation_types: Record<string, number>;
    timeline: Array<{
      type: string;
      severity: string;
      message: string;
      timestamp: string;
    }>;
  };
  behavioral_summary: {
    avg_confidence_score: number;
    avg_speaking_rate: number;
    avg_filler_rate: number;
    dominant_emotion: string;
    dominant_sentiment: string;
    posture_issues: number;
    gaze_issues: number;
    behavioral_flags: string[];
    total_data_points: number;
  };
  hiring_recommendation: string;
  custom_metric_scores?: Record<string, string>;
  session_info: {
    candidate_name: string;
    target_company: string;
    target_role: string;
    session_id: string;
  };
}

export const getInterviewReport = (sessionId: string) =>
  request<InterviewReport>(`/api/interviews/${sessionId}/report`);

export const downloadReportPDF = async (sessionId: string) =>
  saveBlob(
    await (await send(`/api/interviews/${sessionId}/report/pdf`)).blob(),
    `interview_report_${sessionId}.pdf`
  );
