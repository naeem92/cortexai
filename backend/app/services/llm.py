"""Model provider: local Ollama (default) or Google Gemini (LLM_PROVIDER=gemini in backend/.env).

Every caller uses the four public functions below; they dispatch on the configured provider.
"""

import json
import logging
import re
import time
from typing import Callable, Iterator, List, Optional, Union

import httpx

from app.config import settings

log = logging.getLogger("cortexai.llm")


def _gemini() -> bool:
    return settings.llm_provider == "gemini"


def embed_documents(texts: List[str], model: str) -> List[List[float]]:
    if _gemini():
        return _gemini_embed(texts, model, "RETRIEVAL_DOCUMENT", attempts=8, patient=True)  # background job
    return _ollama_embed(texts, model, "search_document")


def embed_query(text: str, model: str) -> List[float]:
    if _gemini():
        return _gemini_embed([text], model, "RETRIEVAL_QUERY", attempts=3, patient=False)[0]  # a user is waiting
    return _ollama_embed([text], model, "search_query")[0]


def chat_stream(messages: List[dict], model: str) -> Iterator[str]:
    return _gemini_chat(messages, model) if _gemini() else _ollama_chat(messages, model)


TOOL_ROUND = object()  # yielded by agent_stream after each round of tool calls
MAX_TOOL_ROUNDS = 4  # then the model must answer with what it has

RunTool = Callable[[str, dict], dict]


def agent_stream(messages: List[dict], tools: List[dict], run_tool: RunTool, model: str) -> Iterator[Union[str, object]]:
    """Chat where the model may call `tools` (JSON-schema function specs) before answering.

    run_tool(name, args) returns a JSON-able dict. Yields answer text, and TOOL_ROUND after each round of calls."""
    if _gemini():
        return _gemini_agent(messages, tools, run_tool, model)
    return _ollama_agent(messages, tools, run_tool, model)


def list_models() -> List[str]:
    if _gemini():
        res = _gemini_request("GET", "/models", attempts=1, patient=False, params={"pageSize": 1000})
        return [m["name"].split("/", 1)[-1] for m in res.json().get("models", [])]
    return [m.model for m in _ollama().list().models]


def friendly_error(exc: Exception) -> str:
    if isinstance(exc, GeminiError):
        return str(exc)
    text = str(exc)
    if isinstance(exc, httpx.TimeoutException):
        return "Gemini didn't respond in time (the model may be overloaded). Try again, or pick another chat model in Settings."
    if isinstance(exc, httpx.TransportError):
        return "Could not reach the Gemini API. Check your internet connection."
    if "connect" in text.lower() or isinstance(exc, ConnectionError):
        return "Could not reach Ollama. Is it running (`ollama serve`)?"
    if "not found" in text.lower() and "model" in text.lower():
        return f"Model missing in Ollama: {text}. Run `ollama pull <model>`."
    return text[:500] or type(exc).__name__


# --- Ollama -----------------------------------------------------------------

_ollama_client = None


def _ollama():
    """Created on first use, so the `ollama` package is only needed when LLM_PROVIDER=ollama."""
    global _ollama_client
    if _ollama_client is None:
        import ollama

        _ollama_client = ollama.Client(host=settings.ollama_base_url, timeout=300)
    return _ollama_client


def _ollama_embed(texts: List[str], model: str, kind: str, batch_size: int = 16) -> List[List[float]]:
    prefix = f"{kind}: " if "nomic" in model else ""  # nomic-embed-text is trained with task prefixes
    out: List[List[float]] = []
    for i in range(0, len(texts), batch_size):
        out.extend(_ollama().embed(model=model, input=[prefix + t for t in texts[i : i + batch_size]]).embeddings)
    return out


def _ollama_chat(messages: List[dict], model: str) -> Iterator[str]:
    for part in _ollama().chat(model=model, messages=messages, stream=True, options={"temperature": 0.1}):
        if part.message.content:
            yield part.message.content


def _ollama_agent(messages: List[dict], tools: List[dict], run_tool: RunTool, model: str) -> Iterator[Union[str, object]]:
    # shortcut: tool rounds aren't streamed, so the answer arrives in one piece; stream it if Ollama is used in earnest
    msgs = list(messages)
    spec = [{"type": "function", "function": t} for t in tools]
    for round_ in range(MAX_TOOL_ROUNDS + 1):
        last = round_ == MAX_TOOL_ROUNDS
        res = _ollama().chat(model=model, messages=msgs, tools=None if last else spec, options={"temperature": 0.1})
        calls = res.message.tool_calls or []
        if not calls:
            if res.message.content:
                yield res.message.content
            return
        msgs.append(res.message)
        for call in calls:
            result = run_tool(call.function.name, dict(call.function.arguments or {}))
            msgs.append({"role": "tool", "content": json.dumps(result, default=str), "tool_name": call.function.name})
        yield TOOL_ROUND


# --- Gemini (REST: https://ai.google.dev/api) -------------------------------

_http = httpx.Client(base_url="https://generativelanguage.googleapis.com/v1beta", timeout=httpx.Timeout(60, connect=10))
EMBED_BATCH = 20  # ~12k tokens per request; the free tier allows roughly 30k embedding tokens per minute
EMBED_DIMENSIONS = 768
CHAT_ATTEMPTS = 3
OVERLOADED = (500, 502, 503, 504)


class GeminiError(Exception):
    pass


def _headers() -> dict:
    if not settings.gemini_api_key:
        raise GeminiError("GEMINI_API_KEY is not set. Add it to backend/.env and restart the backend.")
    return {"x-goog-api-key": settings.gemini_api_key}


def _error_message(res: httpx.Response) -> str:
    try:
        message = res.json()["error"]["message"]
    except (ValueError, KeyError, TypeError):
        message = res.text[:300]
    if res.status_code == 429:
        return "Gemini free-tier rate limit reached. Wait a minute, then retry."
    if res.status_code in OVERLOADED:
        return "Gemini is overloaded right now. Try again in a minute, or pick another chat model in Settings."
    if res.status_code in (400, 401, 403) and "key" in message.lower():
        return "Gemini rejected the API key. Check GEMINI_API_KEY in backend/.env."
    if res.status_code == 404:
        return f"Gemini model not found ({message}). Pick another model in Settings."
    return f"Gemini error {res.status_code}: {message}"


def _retry_delay(res: httpx.Response) -> float:
    match = re.search(r'"retryDelay":\s*"(\d+(?:\.\d+)?)s"', res.text)  # google.rpc.RetryInfo
    return min(float(match.group(1)) + 1 if match else 20.0, 65.0)


def _backoff(res: httpx.Response, attempt: int, patient: bool) -> Optional[float]:
    """Seconds to wait before retrying, or None to give up. Only background work waits out rate limits."""
    if res.status_code in OVERLOADED:  # "model is experiencing high demand" is usually over in seconds
        return 2.0 * attempt
    if res.status_code == 429 and patient:
        return _retry_delay(res)
    return None


def _send(request: httpx.Request, attempts: int, patient: bool, stream: bool = False) -> httpx.Response:
    for attempt in range(1, attempts + 1):
        res = _http.send(request, stream=stream)
        if res.status_code < 400:
            return res
        res.read()
        res.close()
        delay = _backoff(res, attempt, patient)
        if delay is None or attempt == attempts:
            break
        log.info("Gemini returned %d; retrying in %.0fs (attempt %d/%d)", res.status_code, delay, attempt, attempts)
        time.sleep(delay)
    raise GeminiError(_error_message(res))


def _gemini_request(method: str, path: str, attempts: int, patient: bool, **kwargs) -> httpx.Response:
    return _send(_http.build_request(method, path, headers=_headers(), **kwargs), attempts, patient)


def _gemini_embed(texts: List[str], model: str, task: str, attempts: int, patient: bool) -> List[List[float]]:
    out: List[List[float]] = []
    for i in range(0, len(texts), EMBED_BATCH):
        requests = [
            {
                "model": f"models/{model}",
                "content": {"parts": [{"text": t}]},
                "taskType": task,
                "outputDimensionality": EMBED_DIMENSIONS,
            }
            for t in texts[i : i + EMBED_BATCH]
        ]
        res = _gemini_request(
            "POST", f"/models/{model}:batchEmbedContents", attempts, patient, json={"requests": requests}
        )
        out.extend(e["values"] for e in res.json()["embeddings"])
    return out


def _gemini_body(messages: List[dict]) -> dict:
    return {
        "systemInstruction": {"parts": [{"text": "\n\n".join(m["content"] for m in messages if m["role"] == "system")}]},
        "contents": [
            {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
            for m in messages
            if m["role"] != "system"
        ],
        "generationConfig": {"temperature": 0.1},
    }


def _gemini_parts(body: dict, model: str, finish: List[Optional[str]]) -> Iterator[dict]:
    """Streams the parts of one model turn. finish[0] gets the finish or block reason."""
    request = _http.build_request(
        "POST", f"/models/{model}:streamGenerateContent", params={"alt": "sse"}, headers=_headers(), json=body
    )
    res = _send(request, CHAT_ATTEMPTS, patient=False, stream=True)
    try:
        for line in res.iter_lines():
            if not line.startswith("data:"):
                continue
            data = json.loads(line[5:])
            finish[0] = data.get("promptFeedback", {}).get("blockReason") or finish[0]
            for candidate in data.get("candidates", [])[:1]:
                finish[0] = candidate.get("finishReason") or finish[0]
                yield from candidate.get("content", {}).get("parts", [])
    finally:
        res.close()


def _gemini_chat(messages: List[dict], model: str) -> Iterator[str]:
    finish: List[Optional[str]] = [None]
    produced = False
    for part in _gemini_parts(_gemini_body(messages), model, finish):
        if part.get("text") and not part.get("thought"):
            produced = True
            yield part["text"]
    if not produced:
        raise GeminiError(f"Gemini returned no answer (reason: {finish[0] or 'unknown'}).")


def _gemini_schema(schema: dict) -> dict:
    """Gemini's function schemas name types in upper case."""
    out = {k: (_gemini_schema(v) if isinstance(v, dict) else v) for k, v in schema.items() if k != "properties"}
    if "type" in schema:
        out["type"] = schema["type"].upper()
    if "properties" in schema:
        out["properties"] = {k: _gemini_schema(v) for k, v in schema["properties"].items()}
    return out


def _gemini_agent(messages: List[dict], tools: List[dict], run_tool: RunTool, model: str) -> Iterator[Union[str, object]]:
    body = _gemini_body(messages)
    body["tools"] = [{"functionDeclarations": [{**t, "parameters": _gemini_schema(t["parameters"])} for t in tools]}]
    finish: List[Optional[str]] = [None]
    produced = False
    for round_ in range(MAX_TOOL_ROUNDS + 1):
        if round_ == MAX_TOOL_ROUNDS:
            body["toolConfig"] = {"functionCallingConfig": {"mode": "NONE"}}
        parts, calls = [], []
        for part in _gemini_parts(body, model, finish):
            parts.append(part)  # sent back whole: thinking models need their thoughtSignature to continue
            if part.get("functionCall"):
                calls.append(part["functionCall"])
            elif part.get("text") and not part.get("thought"):
                produced = True
                yield part["text"]
        log.info("gemini round %d: %d tool call(s), finish %s", round_ + 1, len(calls), finish[0])
        if not calls:
            break
        body["contents"].append({"role": "model", "parts": parts})
        body["contents"].append({
            "role": "user",
            "parts": [{"functionResponse": {"name": c["name"], "response": run_tool(c["name"], c.get("args") or {})}} for c in calls],
        })
        yield TOOL_ROUND
    if not produced:
        raise GeminiError(f"Gemini returned no answer (reason: {finish[0] or 'unknown'}).")
    if finish[0] not in (None, "STOP"):  # e.g. MAX_TOKENS: say so rather than pass off a cut answer as whole
        log.warning("gemini stopped early: %s", finish[0])
        yield f"\n\n_(Gemini stopped before finishing this answer: {finish[0]}. Ask again, or ask for the rest.)_"
