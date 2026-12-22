"""End-to-end interview over the real HTTP app, socket, graph and report code.
Only the edges are faked: the LLM, Postgres, and the two speech providers."""

import asyncio
import copy
import json
import time
from contextlib import asynccontextmanager

import httpx
import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import MemorySaver
from starlette.websockets import WebSocketDisconnect

from src.api import interview_ws
from src.api.app import app
from src.cache import BodhiCache, _LocalStore
from src.graph import build_interview_graph
from src.services.llm import invoke_live
from src.services.tts import TTSError


class ScriptedLLM:
    """Plays back replies; records every prompt it was given."""

    def __init__(self, *replies):
        self.replies, self.prompts, self.delay = list(replies), [], 0
        self.skips_rounds = False  # leave each new round at once, if tools allow it

    def bind_tools(self, _tools, tool_choice=None):
        if not tool_choice:
            return self
        if tool_choice == "none":
            no_tools = copy.copy(self)  # same script, same record
            no_tools.skips_rounds = False
            return no_tools
        forced = score() if tool_choice == "score_answer" else (tool_choice, {})
        return ScriptedLLM(*[calls(forced)] * 9)

    def invoke(self, messages, *_a, **_k):
        self.prompts.append(messages)
        if self.skips_rounds and "JUST STARTED" in messages[-1].content:
            return calls(("transition_phase", {"next_phase": "wrapup"}))
        reply = self.replies.pop(0) if self.replies else "Next question?"
        time.sleep(self.delay)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, AIMessage) else AIMessage(reply)


def calls(*tools):
    return AIMessage("", tool_calls=[
        {"name": name, "args": args, "id": f"{name}{i}"} for i, (name, args) in enumerate(tools)
    ])


def score(feedback="ok", **extra):
    return ("score_answer", dict(accuracy=4, depth=4, communication=4, confidence=4,
                                 feedback=feedback, **extra))


class FakeStorage:
    def __init__(self):
        self.sessions, self.reports, self.sentiment, self.saves = {}, {}, [], 0

    def create_session(self, sid, *_a, clerk_user_id=None, **_k):
        self.sessions[sid] = {"clerk_user_id": clerk_user_id}

    def get_session_info(self, sid): return self.sessions.get(sid)
    def get_session_report_data(self, sid): return self.reports.get(sid)

    def end_session(self, sid, overall_score, summary, report_data):
        self.saves += 1
        self.reports[sid] = report_data
        self.score = overall_score

    def save_sentiment_data(self, sid, **row): self.sentiment.append(row)
    def get_sentiment_data(self, _sid): return self.sentiment
    def save_transcript_batch(self, _sid, messages, _phase): self.transcript = messages
    def get_proctoring_violations(self, _sid): return []
    def get_user_profile_id_by_clerk_user_id(self, _u): return None
    def get_company_profiles(self, _c): return []
    def get_entity(self, _c): return None
    def get_role(self, _r): return None


class FakeSTT:
    def __init__(self, **_k): pass
    async def connect(self, **callbacks): self.cb = callbacks
    async def send_audio(self, pcm): await self.cb["on_utterance_end"](pcm.decode(), 2.0)
    async def close(self): pass


class FakeTTS:
    sample_rate = 24000
    def __init__(self, **_k): pass
    async def close(self): pass

    async def stream_tts(self, sentences):
        async for s in sentences:
            yield b"\0\0" * len(s)


class BrokenTTS(FakeTTS):
    async def stream_tts(self, sentences):
        raise TTSError("no credits")
        yield


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setattr(interview_ws, "DeepgramStreamingSTT", FakeSTT)
    monkeypatch.setattr(interview_ws, "SarvamTTSStream", FakeTTS)
    monkeypatch.setattr(interview_ws, "DeepgramTTSStream", FakeTTS)
    monkeypatch.setattr("src.services.interview_setup.create_llm", lambda *a, **k: ScriptedLLM("{}"))
    monkeypatch.setattr("src.agents.report_agent.create_llm", lambda *a, **k: ScriptedLLM("not json"))
    monkeypatch.setattr("src.rag.retrieve_context", lambda *a, **k: "")
    monkeypatch.setattr("src.graph.create_llm", lambda *a, **k: ScriptedLLM("{}"))

    class World:
        storage, llm = FakeStorage(), ScriptedLLM()

        def script(self, *replies): self.llm.replies = list(replies)
        def state(self, sid):
            return app.state.graph.get_state({"configurable": {"thread_id": sid}}).values

    w = World()
    app.state.storage, app.state.llm = w.storage, w.llm
    app.state.cache = BodhiCache(client=_LocalStore())
    app.state.graph = build_interview_graph(w.llm, checkpointer=MemorySaver())
    app.state.sarvam_key = app.state.deepgram_key = "k"

    @asynccontextmanager
    async def no_startup(_app):  # the real one connects to Postgres and Redis
        yield

    monkeypatch.setattr(app.router, "lifespan_context", no_startup)
    # `with` keeps one event loop for the whole test, so background tasks live on.
    with TestClient(app) as w.client:
        yield w


def prepare(w, **body):
    r = w.client.post("/api/interviews/prepare", json={"candidate_name": "Ada", **body})
    assert r.status_code == 201, r.text
    return r.json()["session_id"]


def until(ws, event):
    while True:
        msg = ws.receive()
        if msg["type"] == "websocket.close":
            raise WebSocketDisconnect(msg["code"])
        if msg.get("text"):
            data = json.loads(msg["text"])
            if data["event"] == event:
                return data


def next_event(ws):
    while not (text := ws.receive().get("text")):
        pass
    return json.loads(text)["event"]


def wait_for(check, seconds=3):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(0.02)
    return False


def test_whole_interview_produces_a_report(world):
    world.script(
        "Hi Ada, I'm Riya.",
        calls(score("good intro: clear"), ("transition_phase", {"next_phase": "technical"})),
        "How does a hash map work?",
        calls(score("solid"), ("end_interview", {"summary": "done"})),
        "Thanks Ada, goodbye.",
    )
    sid = prepare(world, interviewer_persona="riya")
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        assert until(ws, "greeting_start")["text"] == "Hi Ada, I'm Riya."
        until(ws, "greeting_complete")
        ws.send_bytes(b"I build backends")
        assert until(ws, "transcript")["text"] == "I build backends"
        reply = until(ws, "reply_complete")
        assert (reply["phase"], reply["should_end"]) == ("technical", False)
        ws.send_json({"type": "editor", "content": "print(1)"})
        ws.send_bytes(b"Buckets and hashing")
        assert until(ws, "reply_complete")["should_end"] is True

    assert wait_for(lambda: sid in world.storage.reports)
    report = world.client.get(f"/api/interviews/{sid}/report").json()
    # Both parallel tool calls counted: the intro score and the transition.
    assert report["phase_breakdown"]["technical"]["questions_asked"] == 1
    assert report["overall_score_pct"] == world.storage.score == 82  # weighted 4.1 of 5
    assert world.storage.sentiment[0]["emotion"]
    assert world.storage.sentiment[0]["speaking_rate_wpm"] == 90  # 3 words in 2 s
    assert "Riya" in world.llm.prompts[0][0].content
    spoken = [m["content"] for m in world.storage.transcript]
    assert not any("SCORE" in t or "TRANSITION" in t for t in spoken)
    assert any("[Code Editor Content]\nprint(1)" in t for t in spoken)
    pdf = world.client.get(f"/api/interviews/{sid}/report/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_speaking_while_the_model_thinks_keeps_both_answers(world):
    world.script("Hello.")
    sid = prepare(world)
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        until(ws, "greeting_complete")
        world.llm.delay = 0.4
        world.script("stale reply", "real reply")
        ws.send_bytes(b"first half")
        until(ws, "transcript")
        time.sleep(0.1)
        ws.send_bytes(b"second half")
        assert until(ws, "reply_complete")["text"] == "real reply"
        texts = [m.content for m in world.state(sid)["messages"]]
    assert "stale reply" not in texts
    assert texts[-3:] == ["first half", "second half", "real reply"]


def test_model_failure_is_reported_and_recoverable(world):
    world.script("Hello.", *[RuntimeError("upstream down")] * 3, "Back again.")
    sid = prepare(world)
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        until(ws, "greeting_complete")
        ws.send_bytes(b"an answer")
        assert until(ws, "error")["fatal"] is False
        ws.send_json({"type": "answer", "text": "typed answer"})
        assert until(ws, "reply_complete")["text"] == "Back again."


def test_voice_falls_back_then_degrades_to_text(world, monkeypatch):
    monkeypatch.setattr(interview_ws, "SarvamTTSStream", BrokenTTS)
    world.script("Hello.")
    with world.client.websocket_connect(f"/api/interviews/{prepare(world)}/ws") as ws:
        until(ws, "greeting_start")
        assert ws.receive().get("bytes")  # the backup voice spoke
    monkeypatch.setattr(interview_ws, "DeepgramTTSStream", BrokenTTS)
    world.script("Hello.")
    with world.client.websocket_connect(f"/api/interviews/{prepare(world)}/ws") as ws:
        assert until(ws, "error")["code"] == "tts"
        until(ws, "greeting_complete")  # and the interview carries on
        monkeypatch.setattr(BrokenTTS, "stream_tts", FakeTTS.stream_tts)  # outage over
        world.script("Next question?")
        ws.send_json({"type": "answer", "text": "My answer."})
        until(ws, "text_chunk")
        assert ws.receive().get("bytes")


def test_reassurance_never_talks_over_the_candidate(world):
    world.script("Hello.", "Next question?")
    with world.client.websocket_connect(f"/api/interviews/{prepare(world)}/ws") as ws:
        until(ws, "greeting_complete")
        ws.send_json({"type": "interrupt"})  # they started speaking
        until(ws, "interrupted")
        ws.send_json({"type": "proctor_alert"})
        ws.send_json({"type": "ping"})
        assert next_event(ws) == "pong"
        ws.send_bytes(b"answer")
        until(ws, "reply_complete")
        ws.send_json({"type": "proctor_alert"})
        until(ws, "reassurance")  # quiet again, so now it may


def test_silent_model_reply_is_retried(world):
    world.script("Hello.", "", "Here is my question.")
    sid = prepare(world)
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        until(ws, "greeting_complete")
        ws.send_bytes(b"an answer")
        assert until(ws, "reply_complete")["text"] == "Here is my question."


def test_reconnect_resumes_and_leaving_still_writes_a_report(world):
    world.script("Hello.", "Question one?")
    sid = prepare(world)
    url = f"/api/interviews/{sid}/ws"
    with world.client.websocket_connect(url) as ws:
        until(ws, "greeting_complete")
        ws.send_bytes(b"an answer")
        until(ws, "reply_complete")
    prompts = len(world.llm.prompts)
    with world.client.websocket_connect(url) as ws:
        resumed = until(ws, "resumed")
        assert [m["content"] for m in resumed["messages"]] == ["Hello.", "an answer", "Question one?"]
    assert len(world.llm.prompts) == prompts  # no second greeting
    assert not world.storage.reports
    assert wait_for(lambda: sid in world.storage.reports)  # after the grace period
    assert world.storage.saves == 1


def test_demo_stays_in_one_phase_and_stops_at_the_limit(world):
    world.script("Practice time.")  # and then never asks to score or to finish
    sid = prepare(world, demo_phase="dsa")
    assert sid.startswith("demo-dsa-")
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        assert until(ws, "greeting_start")["phase"] == "dsa"
        until(ws, "greeting_complete")
        ends = []
        for _ in range(3):
            ws.send_bytes(b"answer")
            ends.append(until(ws, "reply_complete")["should_end"])
    assert ends == [False, False, True]


def test_quick_demo_covers_every_phase_then_ends(world):
    world.script("Hi.")  # and then never asks to score or to move on
    world.llm.skips_rounds = True
    sid = prepare(world, quick_demo=True)
    seen = []
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        until(ws, "greeting_complete")
        for _ in range(11):
            ws.send_bytes(b"answer")
            reply = until(ws, "reply_complete")
            seen.append((reply["phase"], reply["should_end"]))
    assert [p for p, _ in seen] == [
        "intro", *["technical"] * 2, *["behavioral"] * 2, *["dsa"] * 2, *["project"] * 2,
        *["wrapup"] * 2,
    ]
    assert [end for _, end in seen] == [False] * 10 + [True]
    told = ["JUST STARTED" in prompt[-1].content for prompt in world.llm.prompts]
    assert told.count(True) == 5  # once per change of round


def test_job_description_questions_match_level_and_reach_the_interviewer(world, monkeypatch):
    asked = []

    def bank(topic, _storage, tier, limit):
        asked.append((topic, tier))
        return [f"What is {topic}?"]

    monkeypatch.setattr("src.rag.extract_jd_topics", lambda _jd: ["docker", "kafka"])
    monkeypatch.setattr("src.rag.get_topic_questions", bank)
    monkeypatch.setattr(world.storage, "get_user_profile", lambda _id: {
        "clerk_user_id": None, "professional_summary": {"seniority_level": "senior"},
    }, raising=False)
    monkeypatch.setattr("src.services.interview_setup.owns", lambda *_a: True)
    world.script(
        "{}",  # gap analysis
        "Hello.",
        calls(("transition_phase", {"next_phase": "technical"})),
        "What is Docker?",
    )
    sid = prepare(world, mode="option_b", user_id="p1", experience_level="Intern",
                  jd_text="Docker and Kafka at scale")
    assert sorted(asked) == [("docker", "conceptual"), ("kafka", "conceptual")]
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        until(ws, "greeting_complete")
        ws.send_bytes(b"I build backends")
        until(ws, "reply_complete")
    assert "What is docker?" in world.llm.prompts[-1][0].content


def test_strangers_cannot_open_or_read_a_session(world):
    sid = prepare(world)
    world.storage.sessions[sid]["clerk_user_id"] = "someone-else"
    assert world.client.get(f"/api/interviews/{sid}/report").status_code == 404
    state = app.state.cache.get_initial_state(sid)
    app.state.cache.save_initial_state(sid, {**state, "clerk_user_id": "someone-else"})
    with world.client.websocket_connect(f"/api/interviews/{sid}/ws") as ws:
        with pytest.raises(WebSocketDisconnect):
            until(ws, "greeting_start")


def test_pdf_survives_markup_in_llm_text():
    from src.services.report_pdf import generate_pdf_report
    nasty = "Used List<String> & <b>unclosed"
    pdf = generate_pdf_report({
        "hiring_recommendation": nasty, "top_strengths": [nasty], "top_improvements": [nasty],
        "cross_section_insights": [nasty], "custom_metric_scores": {nasty: nasty},
    })
    assert pdf.startswith(b"%PDF")


def test_stalled_model_call_is_asked_again():
    class Stalls:
        calls = 0

        def invoke(self, _messages):
            self.calls += 1
            if self.calls == 1:
                time.sleep(2)
                return "late"
            if self.calls == 2:
                raise RuntimeError("busy")
            return "quick"

    start = time.time()
    assert invoke_live(Stalls(), [], patience=0.1) == "quick"
    assert time.time() - start < 1


@pytest.mark.parametrize("drops, spoken", [(1, True), (2, False)])
def test_voice_retries_a_dropped_connection_once(drops, spoken):
    from src.services.tts import DeepgramTTSStream, TTSError

    tries = []

    def answer(request):
        tries.append(request)
        if len(tries) <= drops:
            raise httpx.RemoteProtocolError("dropped")
        return httpx.Response(200, content=b"pcm!")

    async def speak():
        tts = DeepgramTTSStream(api_key="k", voice="v")
        await tts.close()
        tts._http = httpx.AsyncClient(transport=httpx.MockTransport(answer))

        async def text():
            yield "Hello."

        return b"".join([chunk async for chunk in tts.stream_tts(text())])

    if spoken:
        assert asyncio.run(speak()) == b"pcm!"
    else:
        with pytest.raises(TTSError):
            asyncio.run(speak())
    assert len(tries) == 2


def test_tool_calls_written_as_text_are_never_spoken():
    from src.services.llm import spoken_text

    assert spoken_text('Great work.\nend_interview(summary="She said \\"hi\\" (twice). It\'s fine.")') == "Great work."
    assert spoken_text("score_answer(accuracy=2, needs_probing=true, probe_reason='vague')\n\nAnd then?") == "And then?"
    assert spoken_text("Call foo(bar) and say why (briefly).") == "Call foo(bar) and say why (briefly)."


def test_a_silent_reply_does_not_count_as_a_question():
    from langchain_core.messages import HumanMessage

    from src.graph import _at_limit
    from src.services.finalize import CONTINUE_MESSAGE

    state = {"quick_demo": True, "current_phase": "technical", "messages": [
        AIMessage("Q1"), HumanMessage("A1"), AIMessage(""), HumanMessage(CONTINUE_MESSAGE),
    ]}
    assert not _at_limit(state)
    state["messages"] += [AIMessage("Q2"), HumanMessage("A2")]
    assert _at_limit(state)
