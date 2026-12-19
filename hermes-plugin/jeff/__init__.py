"""Jeff (neu) tools for Hermes. Source: github.com/mosesgdev/jeff, hermes-plugin/jeff.

Every call goes to the Jeff server on this machine with its agent token. The calling session is the
``session_id`` Hermes passes to the handler, never a value from the model: a session started here is the
caller's child, and Jeff hands its answers, questions and failures back to the caller as a new message.
Nothing goes to Buzz.
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE = os.environ.get("JEFF_URL", "http://127.0.0.1:4410").rstrip("/")
TOKEN_FILE = Path(os.environ.get("JEFF_AGENT_TOKEN_FILE", str(Path.home() / "projects/mosesgdev/jeff/data/agent-token")))
TOOLSET = "jeff"


def _profile() -> str:
    m = re.search(r"/profiles/([\w.-]+)/?$", os.environ.get("HERMES_HOME", ""))
    return m.group(1) if m else "default"


def _call(method: str, path: str, body: dict | None = None, timeout: float = 150) -> dict:
    try:
        token = TOKEN_FILE.read_text().strip()
    except OSError:
        return {"error": f"Jeff agent token not readable at {TOKEN_FILE}"}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Authorization": f"Bearer {token}", **({"Content-Type": "application/json"} if data else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return {"error": json.loads(e.read()).get("error", str(e)), "status": e.code}
        except Exception:
            return {"error": str(e), "status": e.code}
    except Exception as e:  # server down, timeout
        return {"error": f"Jeff server not reachable at {BASE}: {e}"}


def _caller(kwargs: dict) -> str:
    return str(kwargs.get("session_id") or "").strip()


def _out(x: dict) -> str:
    return json.dumps(x, ensure_ascii=False, indent=1)


NO_SESSION = _out({"error": "This tool needs a Hermes session (Hermes did not name one)."})

SCHEMAS = {
    "jeff_areas": {
        "name": "jeff_areas",
        "description": "Jeff's Bereiche and which repo a T3 session works in for each (e.g. one repo per Bereich, as set in areas[].t3). Use the id as `area` in jeff_start_session.",
        "parameters": {"type": "object", "properties": {}},
    },
    "jeff_start_session": {
        "name": "jeff_start_session",
        "description": (
            "Start a sub-session that works for this session. runner 't3' (default): a T3 Code coding session on Alex' MacBook "
            "in the Bereich's repo, in its own worktree (per that repo's rules, e.g. branch from dev, PR to dev, never merges). runner 'hermes': a "
            "separate Hermes session in Jeff. Use this for all code work in a Bereich's repo instead of coding yourself. "
            "The result comes back into THIS session by itself as a message '[Rückmeldung aus Unter-Session] …' when the run "
            "answers, asks or fails: don't poll, don't ask Alex where to report, nothing goes to Buzz. Alex sees the run in "
            "Jeff under this session. Answer Alex in one or two sentences."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "short title, German, up to 8 words"},
                "prompt": {"type": "string", "description": "the complete, self-contained task (the sub-session does not see this conversation): goal, files, decisions, acceptance criteria"},
                "area": {"type": "string", "description": "Bereich id from jeff_areas (e.g. 'immo'); required for runner t3"},
                "runner": {"type": "string", "enum": ["t3", "hermes"], "description": "default t3"},
            },
            "required": ["title", "prompt"],
        },
    },
    "jeff_sessions": {
        "name": "jeff_sessions",
        "description": (
            "Without query: the sub-sessions this session started, with their state (running, waiting, replied, failed, done), "
            "PR/branch line and last answer. With query (a word of the title, a Bereich id, or '*' for all): every Jeff session "
            "you can send a message to (not archived), newest first, each with `own` (true = your sub-session)."
        ),
        "parameters": {"type": "object", "properties": {"query": {"type": "string", "description": "optional: find any session by title word or Bereich id; '*' = all"}}},
    },
    "jeff_session_status": {
        "name": "jeff_session_status",
        "description": "State, PR/branch line, open question and last answer of one sub-session this session started.",
        "parameters": {"type": "object", "properties": {"session": {"type": "string", "description": "the sub-session id (e.g. t3-mac~…)"}}, "required": ["session"]},
    },
    "jeff_session_send": {
        "name": "jeff_session_send",
        "description": (
            "Send a message to a Jeff session. Your own sub-session: a follow-up or an answer (its next turn); its next answer "
            "comes back here by itself. Any other session you found with jeff_sessions(query): the message arrives there with "
            "the header '[von Session <this session's title>]'; its answer does NOT come back here, and status/close stay with "
            "that session's own parent."
        ),
        "parameters": {"type": "object", "properties": {"session": {"type": "string", "description": "the session id (e.g. t3-mac~…)"}, "text": {"type": "string", "description": "what to tell it, self-contained"}}, "required": ["session", "text"]},
    },
    "jeff_session_close": {
        "name": "jeff_session_close",
        "description": (
            "Close one of this session's sub-sessions yourself once you have checked its result against the task "
            "and it is complete. A T3 sub-session is then also settled in T3 (same as Alex clicking 'Erledigt' in Jeff). "
            "Do NOT close while follow-up work is open or Alex still has to decide something (approval, PR, merge, deploy). "
            "A running or waiting sub-session is refused unless force is true (force stops a running turn)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "session": {"type": "string", "description": "the sub-session id (e.g. t3-mac~…)"},
                "note": {"type": "string", "description": "optional short closing reason, German, one line"},
                "force": {"type": "boolean", "description": "close even while running or waiting (stops it); default false"},
            },
            "required": ["session"],
        },
    },
    "jeff_whatsapp_chats": {
        "name": "jeff_whatsapp_chats",
        "description": "Find Alex' WhatsApp chats by name, number or group name (newest first). Read-only; Alex sends from Jeff himself.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string", "description": "empty = most recent"}, "limit": {"type": "integer"}}},
    },
    "jeff_whatsapp_read": {
        "name": "jeff_whatsapp_read",
        "description": "Read the last messages of one WhatsApp chat (chat id from jeff_whatsapp_chats). Read-only.",
        "parameters": {"type": "object", "properties": {"chat": {"type": "string"}, "limit": {"type": "integer", "description": "default 30"}}, "required": ["chat"]},
    },
}


def jeff_areas(args: dict, **kwargs) -> str:
    return _out(_call("GET", "/api/agent/areas"))


def jeff_start_session(args: dict, **kwargs) -> str:
    caller = _caller(kwargs)
    if not caller:
        return NO_SESSION
    return _out(_call("POST", "/api/agent/sessions/start", {
        "caller": caller, "profile": _profile(), "title": args.get("title", ""), "prompt": args.get("prompt", ""),
        "area": args.get("area") or None, "runner": args.get("runner") or "t3",
    }))


def jeff_sessions(args: dict, **kwargs) -> str:
    caller = _caller(kwargs)
    if not caller:
        return NO_SESSION
    q = {"caller": caller}
    query = str(args.get("query") or "").strip()
    if query == "*":
        q["all"] = "1"
    elif query:
        q["q"] = query
    return _out(_call("GET", "/api/agent/sessions?" + urllib.parse.urlencode(q)))


def jeff_session_status(args: dict, **kwargs) -> str:
    caller = _caller(kwargs)
    if not caller:
        return NO_SESSION
    sid = urllib.parse.quote(str(args.get("session", "")), safe="")
    return _out(_call("GET", f"/api/agent/sessions/{sid}?" + urllib.parse.urlencode({"caller": caller})))


def jeff_session_send(args: dict, **kwargs) -> str:
    caller = _caller(kwargs)
    if not caller:
        return NO_SESSION
    sid = urllib.parse.quote(str(args.get("session", "")), safe="")
    body = {"caller": caller, "text": args.get("text", "")}
    # The server decides: own sub-session = follow-up (answer comes back), any other = message with header.
    r = _call("POST", f"/api/agent/sessions/{sid}/send", body)
    if r.get("status") == 403:
        # An older Jeff server: the explicit route.
        r = _call("POST", f"/api/agent/sessions/{sid}/relay", body)
    if r.get("relayed"):
        r["result"] = "zugestellt mit Kopf 'von Session …' (fremde Session, Antwort kommt nicht hierher)"
    return _out(r)


def jeff_session_close(args: dict, **kwargs) -> str:
    caller = _caller(kwargs)
    if not caller:
        return NO_SESSION
    sid = urllib.parse.quote(str(args.get("session", "")), safe="")
    body = {"caller": caller, "force": args.get("force") is True}
    if args.get("note"):
        body["note"] = str(args["note"])
    return _out(_call("POST", f"/api/agent/sessions/{sid}/close", body))


def jeff_whatsapp_chats(args: dict, **kwargs) -> str:
    q = {"q": args.get("query") or "", "limit": str(args.get("limit") or 20)}
    return _out(_call("GET", "/api/agent/wa/chats?" + urllib.parse.urlencode(q), timeout=30))


def jeff_whatsapp_read(args: dict, **kwargs) -> str:
    q = {"id": args.get("chat") or "", "limit": str(args.get("limit") or 30)}
    return _out(_call("GET", "/api/agent/wa/messages?" + urllib.parse.urlencode(q), timeout=30))


HANDLERS = {
    "jeff_areas": jeff_areas,
    "jeff_start_session": jeff_start_session,
    "jeff_sessions": jeff_sessions,
    "jeff_session_status": jeff_session_status,
    "jeff_session_send": jeff_session_send,
    "jeff_session_close": jeff_session_close,
    "jeff_whatsapp_chats": jeff_whatsapp_chats,
    "jeff_whatsapp_read": jeff_whatsapp_read,
}


def register(ctx) -> None:
    for name, schema in SCHEMAS.items():
        ctx.register_tool(name, TOOLSET, schema, HANDLERS[name], description=schema["description"])
