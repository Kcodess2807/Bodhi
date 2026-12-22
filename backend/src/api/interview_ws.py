"""Live interview socket: microphone PCM in, interviewer speech out.

Client -> server
  binary                      PCM-16 mono 16 kHz microphone audio
  {type: "answer", text}      a typed answer
  {type: "editor", content}   current contents of the code editor
  {type: "interrupt"}         the candidate talked over the interviewer
  {type: "proctor_alert"}     many recent violations; reassure the candidate
  {type: "ping"}

Server -> client
  binary                      PCM-16 mono interviewer speech
  {type: "control", event}    session_config, resumed, greeting_start,
                              greeting_complete, interim_transcript, transcript,
                              text_chunk, reply_complete, interrupted,
                              reassurance, error, pong
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from contextlib import aclosing

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from langchain_core.messages import AIMessage, HumanMessage, RemoveMessage

from src.api.auth import authenticate_websocket, owns
from src.api.deps import get_cache, get_deepgram_key, get_graph, get_sarvam_key, get_storage
from src.api.limits import MAX_EDITOR_CHARS
from src.cache import BodhiCache
from src.services.behavioral import compute_speech_behavioral
from src.services.finalize import CONTINUE_MESSAGE, finalize_later, spoken_messages
from src.services.interview_setup import OPENING_MESSAGE
from src.services.llm import _extract_text
from src.services.stt_deepgram import DeepgramStreamingSTT
from src.services.tts import DeepgramTTSStream, SarvamTTSStream, TTSError, split_sentences
from src.storage import BodhiStorage

router = APIRouter(prefix="/api/interviews", tags=["interviews"])
log = logging.getLogger("bodhi.api.live")

MAX_AUDIO_FRAME_BYTES = 64 * 1024
MAX_ANSWER_CHARS = 8_000
REASSURE_COOLDOWN_SEC = 60.0
REASSURE_LINES = (
    "No rush at all. Take a breath, you're doing fine.",
    "Take your time and stay relaxed. There's no pressure here.",
    "Take a moment if you need it. We can go at your pace.",
)
# How long a dropped candidate has to come back before we write their report.
RECONNECT_GRACE_SEC = float(os.getenv("RECONNECT_GRACE_SEC", "120"))

# ponytail: per-process maps; sessions are pinned to one worker by the in-memory
# graph state anyway. Move both to Redis if that changes.
_live: dict[str, "LiveInterview"] = {}
_abandoned: dict[str, asyncio.Task] = {}


class LiveInterview:
    def __init__(self, ws: WebSocket, session_id: str, graph, storage, cache, voices, stt):
        self.ws = ws
        self.session_id = session_id
        self.graph = graph
        self.config = {"configurable": {"thread_id": session_id}}
        self.storage: BodhiStorage = storage
        self.cache: BodhiCache = cache
        self.voices: list[SarvamTTSStream | DeepgramTTSStream] = voices  # in order of preference
        self.stt: DeepgramStreamingSTT = stt
        self.sample_rate = voices[0].sample_rate
        self.talking = False  # the candidate is mid-answer

        self.turn: asyncio.Task | None = None
        self.thinking: asyncio.Task | None = None
        self.unsent: list[str] = []  # answers no LLM call has consumed yet
        self.reply_heard = True
        self.ending = False
        self.editor = ""
        self.editor_seen = ""
        self.last_reassured = float("-inf")
        self.reassurances = 0

    # ── Outgoing ────────────────────────────────────────────────────────────

    async def event(self, name: str, **fields) -> None:
        await self.ws.send_json({"type": "control", "event": name, **fields})

    async def speak(self, text: str) -> None:
        """Stream speech, moving to the next voice if one fails.

        The last voice is kept: a passing outage costs one reply's audio, not
        the rest of the interview's.
        """
        async def sentences():
            for sentence in split_sentences(text):
                if sentence.strip():
                    yield sentence

        while True:
            voice, started = self.voices[0], False
            try:
                # aclosing: on barge-in the generator must clean up its socket
                # now, not whenever it is garbage collected.
                async with aclosing(voice.stream_tts(sentences())) as audio:
                    async for chunk in audio:
                        if not started and voice.sample_rate != self.sample_rate:
                            self.sample_rate = voice.sample_rate
                            await self.event("session_config", sample_rate=self.sample_rate)
                        started = True
                        await self.ws.send_bytes(chunk)
                return
            except TTSError as e:
                log.error("Voice failed for %s: %s", self.session_id, e)
                if len(self.voices) == 1:
                    break
                await self.voices.pop(0).close()
                if started:
                    return  # restarting would repeat what was already heard
        await self.event("error", code="tts", fatal=False,
                         message="Voice is unavailable right now. Read this reply on screen.")

    # ── The interviewer ─────────────────────────────────────────────────────

    def _invoke(self, payload: dict) -> dict:
        """One blocking graph run. Always returns a state with something to say."""
        if not self.reply_heard:
            self._drop_unheard_reply()
        self.reply_heard = False
        result = self.graph.invoke(payload, self.config)
        if not self._reply_text(result) and not result.get("should_end"):
            # Models sometimes stop after a tool call without speaking.
            result = self.graph.invoke(
                {"messages": [HumanMessage(content=CONTINUE_MESSAGE)]}, self.config
            )
        return result

    def _drop_unheard_reply(self) -> None:
        """Forget a reply that was never delivered, so the model doesn't assume
        the candidate heard it."""
        messages = self.graph.get_state(self.config).values.get("messages") or []
        if messages and isinstance(messages[-1], AIMessage) and not messages[-1].tool_calls:
            self.graph.update_state(
                self.config,
                {"messages": [RemoveMessage(id=messages[-1].id)]},
                as_node="interviewer",
            )

    @staticmethod
    def _reply_text(state: dict) -> str:
        last = state["messages"][-1]
        if not isinstance(last, AIMessage):
            return ""
        return _extract_text(last.content).replace("[END_INTERVIEW]", "").strip()

    async def think(self) -> dict:
        """Answer everything the candidate has said so far.

        A thread can't be cancelled, so a superseded call is left to finish and
        the next one waits for it: two runs on one thread would corrupt state.
        """
        if self.thinking and not self.thinking.done():
            await asyncio.wait({self.thinking})
        text = " ".join(self.unsent)
        self.unsent.clear()
        if self.editor.strip() and self.editor != self.editor_seen:
            text += f"\n\n[Code Editor Content]\n{self.editor}"
            self.editor_seen = self.editor
        self.thinking = asyncio.create_task(
            asyncio.to_thread(self._invoke, {"messages": [HumanMessage(content=text)]})
        )
        return await asyncio.shield(self.thinking)

    async def run_turn(self, metrics: dict) -> None:
        try:
            state = await self.think()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Interviewer failed for %s", self.session_id)
            await self.event("error", code="llm", fatal=False,
                             message="The interviewer lost their train of thought. Please say that again.")
            return

        reply = self._reply_text(state)
        # From here on, interruptions are ignored so the interview can finish.
        self.ending = bool(state.get("should_end")) or "[END_INTERVIEW]" in _extract_text(
            state["messages"][-1].content
        )
        if not reply:
            reply = (
                "That's everything from me. Thank you for your time, your report is on its way."
                if self.ending else "Sorry, could you say that once more?"
            )
        if self.ending:
            # Started before speaking: hanging up on the goodbye must not cost
            # the candidate their report.
            finalize_later(self.session_id, state, self.storage, self.cache, self.graph)

        self.reply_heard = True
        await self.event("text_chunk", text=reply)
        await self.speak(reply)
        await self.event(
            "reply_complete", text=reply, phase=state.get("current_phase", "intro"),
            should_end=self.ending, sentiment=metrics,
        )
        if self.ending:
            await self.ws.close()

    async def stop_turn(self) -> None:
        if self.turn and not self.turn.done():
            self.turn.cancel()
            await asyncio.wait({self.turn})

    # ── Incoming ────────────────────────────────────────────────────────────

    async def on_interim(self, text: str) -> None:
        self.talking = True
        await self.event("interim_transcript", text=text)

    async def on_utterance(self, text: str, seconds: float) -> None:
        self.talking = False
        await self.answer(text, compute_speech_behavioral(text, seconds))

    async def answer(self, text: str, metrics: dict | None = None) -> None:
        text = text.strip()
        if not text or self.ending:
            return
        await self.stop_turn()
        if self.ending:  # the turn we just waited on may have been the last one
            return
        self.unsent.append(text)
        await self.event("transcript", text=text)
        self.turn = asyncio.create_task(self.run_turn(metrics or {}))
        if metrics:
            try:
                await asyncio.to_thread(
                    self.storage.save_sentiment_data, self.session_id,
                    emotion=metrics["emotion"],
                    sentiment=metrics["sentiment"],
                    confidence_score=metrics["confidence_score"],
                    speaking_rate_wpm=metrics["speaking_rate_wpm"],
                    filler_rate=metrics["filler_rate"],
                    flags=metrics["flags"] or None,
                )
            except Exception:
                log.warning("Could not save speech metrics", exc_info=True)

    async def on_stt_lost(self) -> None:
        await self.event("error", code="stt", fatal=False,
                         message="Speech recognition is unavailable. You can type your answers instead.")

    async def reassure(self) -> None:
        now = asyncio.get_running_loop().time()
        busy = self.talking or (self.turn and not self.turn.done())
        if busy or self.ending or now - self.last_reassured < REASSURE_COOLDOWN_SEC:
            return
        self.last_reassured = now
        line = REASSURE_LINES[self.reassurances % len(REASSURE_LINES)]
        self.reassurances += 1

        async def say():
            await self.event("reassurance", text=line)
            await self.speak(line)
            await self.event("greeting_complete")

        # Runs as the current turn so an answer or barge-in can stop it.
        self.turn = asyncio.create_task(say())

    async def on_control(self, raw: str) -> None:
        if len(raw) > MAX_EDITOR_CHARS * 2:
            return
        try:
            data = json.loads(raw)
        except ValueError:
            return
        if not isinstance(data, dict):
            return
        kind = data.get("type")
        if kind == "answer":
            await self.answer(str(data.get("text") or "")[:MAX_ANSWER_CHARS])
        elif kind == "editor":
            self.editor = str(data.get("content") or "")[:MAX_EDITOR_CHARS]
        elif kind == "interrupt" and not self.ending:
            self.talking = True  # recognised words follow seconds later
            await self.stop_turn()
            await self.event("interrupted")
        elif kind == "proctor_alert":
            await self.reassure()
        elif kind == "ping":
            await self.event("pong")

    # ── Lifecycle ───────────────────────────────────────────────────────────

    async def connect_stt(self) -> None:
        try:
            await self.stt.connect(
                on_interim=self.on_interim,
                on_utterance_end=self.on_utterance,
                on_lost=self.on_stt_lost,
            )
        except Exception:
            log.exception("Speech recognition unavailable for %s", self.session_id)
            await self.on_stt_lost()

    async def start(self, initial_state: dict) -> None:
        """Greet the candidate, or pick up where a dropped connection left off."""
        await self.event("session_config", sample_rate=self.sample_rate)
        existing = (await asyncio.to_thread(self.graph.get_state, self.config)).values
        history = spoken_messages(existing) if existing else []
        if any(m["role"] == "assistant" for m in history):
            await self.connect_stt()
            await self.event("resumed", phase=existing["current_phase"], messages=history)
            return

        opening = {**initial_state, "messages": [HumanMessage(content=OPENING_MESSAGE)]}
        self.thinking = asyncio.create_task(asyncio.to_thread(self._invoke, opening))
        state, _ = await asyncio.gather(asyncio.shield(self.thinking), self.connect_stt())
        greeting = self._reply_text(state) or "Hi, welcome. Tell me a little about yourself."
        phase = state["current_phase"]
        self.reply_heard = True
        await self.event("greeting_start", text=greeting, phase=phase)

        async def greet():
            await self.speak(greeting)
            await self.event("greeting_complete", phase=phase)

        self.turn = asyncio.create_task(greet())

    async def listen(self) -> None:
        while True:
            message = await self.ws.receive()
            if message["type"] == "websocket.disconnect":
                return
            if (audio := message.get("bytes")) is not None:
                if len(audio) <= MAX_AUDIO_FRAME_BYTES:
                    await self.stt.send_audio(audio)
            elif message.get("text"):
                await self.on_control(message["text"])

    async def close(self) -> None:
        await self.stop_turn()
        await self.stt.close()
        for voice in self.voices:
            await voice.close()


async def _finalize_if_abandoned(live: LiveInterview) -> None:
    """Write the report for a candidate who left and didn't come back."""
    await asyncio.sleep(RECONNECT_GRACE_SEC)
    _abandoned.pop(live.session_id, None)
    if live.thinking and not live.thinking.done():
        await asyncio.wait({live.thinking})
    state = (await asyncio.to_thread(live.graph.get_state, live.config)).values
    if state and any(m["role"] == "user" for m in spoken_messages(state)):
        finalize_later(live.session_id, state, live.storage, live.cache, live.graph)


@router.websocket("/{session_id}/ws")
async def interview_websocket(
    ws: WebSocket,
    session_id: str,
    graph=Depends(get_graph),
    storage: BodhiStorage = Depends(get_storage),
    cache: BodhiCache = Depends(get_cache),
    sarvam_key: str = Depends(get_sarvam_key),
    deepgram_key: str = Depends(get_deepgram_key),
):
    user_id = await authenticate_websocket(ws)
    if user_id is None:
        await ws.close(code=1008, reason="Authentication required")
        return
    await ws.accept()

    initial_state = await asyncio.to_thread(cache.get_initial_state, session_id)
    # Same answer for "missing" and "not yours", so ids can't be probed.
    if not initial_state or not owns(initial_state.get("clerk_user_id"), user_id):
        await ws.close(code=1008, reason="Interview not found or already finished")
        return

    if timer := _abandoned.pop(session_id, None):
        timer.cancel()
    if previous := _live.pop(session_id, None):
        # A second tab or a reconnect that beat the old socket's timeout.
        await previous.close()
        try:
            await previous.ws.close(code=4000, reason="Interview opened elsewhere")
        except RuntimeError:
            pass  # already closed

    sample_rate = getattr(ws.app.state, "tts_sample_rate", 24000)
    riya = initial_state.get("interviewer_persona") == "riya"
    live = LiveInterview(
        ws, session_id, graph, storage, cache,
        voices=[
            SarvamTTSStream(
                api_key=sarvam_key, voice="shreya" if riya else "shubh", sample_rate=sample_rate
            ),
            DeepgramTTSStream(
                api_key=deepgram_key, voice="aura-2-thalia-en" if riya else "aura-2-orion-en"
            ),
        ],
        stt=DeepgramStreamingSTT(api_key=deepgram_key),
    )
    if previous:
        live.thinking = previous.thinking
        live.reply_heard = previous.reply_heard
        live.unsent = previous.unsent
        live.editor = live.editor_seen = previous.editor
        if live.thinking and not live.thinking.done():
            await asyncio.wait({live.thinking})
    _live[session_id] = live
    try:
        await live.start(initial_state)
        await live.listen()
    except WebSocketDisconnect:
        pass
    except Exception:
        log.exception("Live interview %s failed", session_id)
        try:
            await live.event("error", code="internal", fatal=True,
                             message="The interview hit a problem. Reconnecting may fix it.")
            await ws.close(code=1011)
        except Exception:
            pass  # the client is already gone
    finally:
        await live.close()
        if _live.get(session_id) is live:
            del _live[session_id]
            if not live.ending:
                _abandoned[session_id] = asyncio.create_task(_finalize_if_abandoned(live))
