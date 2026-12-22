<div align="center">
  <h1>🎙️ Bodhi</h1>
  <p><strong>A Voice-First, Low-Latency AI Mock Interviewer</strong></p>
  <p>Experience structured, hyper-realistic mock interviews conducted entirely by voice. Bodhi listens, evaluates, and dynamically adapts to your answers in real-time.</p>
</div>

---

## 🚀 See Bodhi in Action (Demo)

*Watch the end-to-end interview flow, from introduction to the final technical deep-dive.*

> **[🎥 Insert Primary Demo Video Here]**
> *(Placeholder: `assets/demo_video.mp4`)*

---

## 🏗️ How It Works (Architecture)

Bodhi is built for ultra-low latency and stateful conversations. It is orchestrated via LangGraph, streams real-time voice using Sarvam AI, and perfectly handles edge cases through a custom context-memory pipeline.

![Bodhi System Architecture](assets/bodhi.png)

---

## ✨ Core Features & Showcase

Bodhi isn't just a chatbot; it's a fully integrated interview environment. 

### 1. Integrated Code Editor
When Bodhi asks a coding or Data Structures/Algorithms (DSA) question, an interactive text editor dynamically opens, allowing you to write code while explaining your thought process naturally.

> **[🎥 Insert Text Editor Snippet Here]**
> *(Placeholder: `assets/feature_editor.gif`)*

### 2. Real-Time Proctoring & Behavioral Analysis
Face tracking runs in the browser, so video never leaves the device. Looking away, leaving the frame, using a phone or switching tabs is noted and appears in the report.

> **[🎥 Insert Proctoring Snippet Here]**
> *(Placeholder: `assets/feature_proctoring.gif`)*

### 3. Dynamic Interview Flow & Cross-Questioning
Bodhi isn't scripted. It gracefully transitions between Intro, Technical, Behavioral, and DSA phases. If an answer is vague, the AI actively challenges the candidate with targeted follow-up questions.

> **[🎥 Insert Dynamic Flow Snippet Here]**
> *(Placeholder: `assets/feature_flow.gif`)*

---

## 📊 Comprehensive Evaluation Report

At the end of the session, Bodhi generates a rigorous, multi-dimensional performance report. It grades candidates across four axes: Accuracy, Depth, Communication, and Confidence, culminating in an agentic hiring recommendation.

> **[🖼️ Insert Final Report Image Here]**
> *(Placeholder: `assets/report_sample.png`)*

---

## ⚙️ Capabilities at a Glance

*   **Resume Parsing & Gap Analysis:** Upload a resume and Job Description. Bodhi automatically finds the gaps and tailors the interview questions to probe specific weak points.
*   **RAG-Powered Context:** Ingests Company and Role profiles to ground the AI's questioning in real-world, company-specific contexts.
*   **Phase Memory Compaction:** As the interview progresses, Bodhi summarizes previous phases, allowing it to naturally reference earlier answers (e.g., *"Earlier you mentioned caching, how would that apply here?"*).
*   **Real-Time Audio Streaming:** The browser streams your microphone to Deepgram and plays speech back as it is generated. You can interrupt Bodhi mid-sentence, or type an answer instead.
*   **Keeps Going:** If the main voice or LLM provider fails, a backup takes over. A dropped connection resumes the same interview.

---

## 🧑‍💻 Run It Locally

You need Python 3.10+, Node 20+, a Postgres database with `pgvector`, a Clerk app, and Deepgram, Sarvam and Gemini (or OpenRouter) keys. Redis is optional.

```bash
# API, on http://localhost:8000
cd backend
cp .env.example .env            # fill in the keys
pip install -r requirements.hf.txt   # requirements.txt adds the heavy server-side vision models
uvicorn src.api.app:app --port 8000

# Web app, on http://localhost:3000
cd client                       # needs .env.local with NEXT_PUBLIC_API_URL and the Clerk keys
npm install
npm run dev
```

Set `PROCTORING_ENABLED=false` when you install `requirements.hf.txt`; proctoring runs in the browser.

Tests use fake providers and need no keys or database: `pip install pytest pytest-asyncio`, then `cd backend && python -m pytest tests`.

---
*Built to redefine technical and behavioral screening.*
