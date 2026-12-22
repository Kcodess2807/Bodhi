"""Chat LLM factory: OpenRouter and/or Gemini, whichever keys are set.

With both, Gemini answers whenever OpenRouter fails (no credits, outage). A
second Gemini model answers when the first is rate limited.
"""

import contextvars
import json
import logging
import os
import re
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.runnables import Runnable

log = logging.getLogger("bodhi.llm")

# Bound every LLM call so a hung upstream can't block a turn forever.
LLM_TIMEOUT_SEC = float(os.getenv("LLM_TIMEOUT_SEC", "90"))
LLM_MAX_RETRIES = int(os.getenv("LLM_MAX_RETRIES", "2"))
# OpenRouter reserves credit for the whole allowance up front, so leaving this
# unset (64k) gets requests refused on a small balance.
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "2000"))

GEMINI_DEFAULT_MODEL = "gemini-3.1-flash-lite"
GEMINI_BACKUP_MODEL = "gemini-2.5-flash"  # Google's rate limits are per model
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"


class _LogErrors(BaseCallbackHandler):
    """with_fallbacks raises only the first error; log each provider's own."""

    def on_llm_error(self, error, **_kwargs) -> None:
        log.warning("LLM call failed: %s: %s", type(error).__name__, str(error)[:300])


def create_llm(api_key: str = "", model: str | None = None) -> Runnable:
    """Create the chat model. `api_key` and `model` apply to Gemini only."""
    gemini_key = api_key or os.getenv("GOOGLE_API_KEY", "")
    openrouter_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if openrouter_key:
        from langchain_openai import ChatOpenAI

        openrouter = ChatOpenAI(
            model=os.getenv("OPENROUTER_MODEL", "").strip() or "google/gemini-2.5-flash",
            api_key=openrouter_key,
            base_url=OPENROUTER_BASE_URL,
            temperature=0.7,
            timeout=LLM_TIMEOUT_SEC,
            max_retries=LLM_MAX_RETRIES,
            max_tokens=LLM_MAX_TOKENS,
            callbacks=[_LogErrors()],
        )
        if not gemini_key:
            return openrouter

    from langchain_google_genai import ChatGoogleGenerativeAI

    gemini, backup = (
        ChatGoogleGenerativeAI(
            model=name,
            google_api_key=gemini_key,
            temperature=0.7,
            timeout=LLM_TIMEOUT_SEC,
            max_retries=1,  # the next model is the retry
            callbacks=[_LogErrors()],
        )
        for name in (
            model or os.getenv("GEMINI_MODEL", "").strip() or GEMINI_DEFAULT_MODEL,
            GEMINI_BACKUP_MODEL,
        )
    )
    if openrouter_key:
        return openrouter.with_fallbacks([gemini, backup])
    return gemini.with_fallbacks([backup])


_pool = ThreadPoolExecutor(max_workers=64, thread_name_prefix="llm")


def invoke_live(model, messages, *, patience: float = 3.0, attempts: int = 3):
    """model.invoke for when someone is waiting on the answer.

    Providers now and then stall a request for a minute that normally takes a
    second. After each `patience` seconds of silence, or on an error, ask again
    alongside; the first answer wins. Slow turns cost an extra call.
    """
    pending, error = set(), None
    for attempt in range(attempts):
        if attempt:
            log.warning("LLM slow or failing, asking again (attempt %d)", attempt + 1)
        # A fresh context each: LangChain keeps its run config in contextvars.
        pending.add(_pool.submit(contextvars.copy_context().run, model.invoke, messages))
        last = attempt == attempts - 1
        while pending:
            done, pending = wait(
                pending, timeout=None if last else patience, return_when=FIRST_COMPLETED
            )
            for future in done:
                if (error := future.exception()) is None:
                    return future.result()
            if not last:
                break
    raise error


def _extract_text(content) -> str:
    """Normalize list-of-parts and plain-string model content to plain text."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and "text" in item:
                parts.append(item["text"])
            elif isinstance(item, str):
                parts.append(item)
        return " ".join(parts) if parts else ""
    return str(content)


# Models sometimes write a tool call out as text: end_interview(summary="...").
_WRITTEN_TOOL_CALL = re.compile(
    r"""`*\b(?:transition_phase|score_answer|adjust_difficulty|end_interview)\s*"""
    r"""\((?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^()"'])*\)`*"""
)


def spoken_text(content) -> str:
    """The part of a reply meant for the candidate's ears."""
    text = _extract_text(content).replace("[END_INTERVIEW]", "")
    return _WRITTEN_TOOL_CALL.sub("", text).strip()


def parse_json_object(text: str) -> dict:
    """Parse the JSON object in an LLM reply, tolerating fences and preamble.

    Raises ValueError when there is no valid object.
    """
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        raise ValueError("no JSON object in LLM reply")
    return json.loads(match.group(0))
