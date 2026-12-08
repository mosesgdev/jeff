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
        "description": "Jeff's Bereiche and which repo a T3 session works in for each (acme-app for acme, client, …). Use the id as `area` in jeff_start_session.",
        "parameters": {"type": "object", "properties": {}},
    },
    "jeff_start_session": {
        "name": "jeff_start_session",
        "description": (
            "Start a sub-session that works for this session. runner 't3' (default): a T3 Code coding session on Alex' MacBook "
            "in the Bereich's repo, in its own worktree (acme-app: branch from dev, PR to dev, never merges). runner 'hermes': a "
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
        "description": "The sub-sessions this session started, with their state (running, waiting, replied, failed, done), PR/branch line and last answer.",
        "parameters": {"type": "object", "properties": {}},
    },
    "jeff_session_status": {
        "name": "jeff_session_status",
        "description": "State, PR/branch line, open question and last answer of one sub-session this session started.",
        "parameters": {"type": "object", "properties": {"session": {"type": "string", "description": "the sub-session id (e.g. t3-mac~…)"}}, "required": ["session"]},
    },
    "jeff_session_send": {
        "name": "jeff_session_send",
        "description": "Send a follow-up or an answer to one of this session's sub-sessions (its next turn). Its next answer comes back here by itself.",
        "parameters": {"type": "object", "properties": {"session": {"type": "string"}, "text": {"type": "string", "description": "what to tell it, self-contained"}}, "required": ["session", "text"]},
    },
    "jeff_publish_artifact": {
        "name": "jeff_publish_artifact",
        "description": (
            "Publish a self-contained HTML file as a real Claude artifact (claude.ai, private to Alex' account) and get its link. "
            "Write the file to ~/.hermes/cache/artifacts/ first: all CSS/JS inline, a <title> (it names the artifact), a plain file "
            "name (letters, digits, - _ .), e.g. angebot-muster.html. For a new version of an artifact pass its url "
            "(updates it in place, same link). Returns url and updated. Then put ::artifact{url=\"<url>\" title=\"<title>\" updated=\"<updated>\"} under your answer: Jeff shows it "
            "as a card that opens in the browser pane. Takes up to three minutes; one publish at a time (busy = try again shortly)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "absolute path of the .html file, inside ~/.hermes/cache/artifacts/"},
                "icon": {"type": "string", "enum": ["document", "chart", "calendar", "map", "code", "image", "table", "slides", "mail", "web"]},
                "url": {"type": "string", "description": "the artifact's claude.ai link, only to update an existing artifact"},
            },
            "required": ["path"],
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
    return _out(_call("GET", "/api/agent/sessions?" + urllib.parse.urlencode({"caller": caller})))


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
    return _out(_call("POST", f"/api/agent/sessions/{sid}/send", {"caller": caller, "text": args.get("text", "")}))


def jeff_publish_artifact(args: dict, **kwargs) -> str:
    body = {k: args.get(k) for k in ("path", "icon", "url") if args.get(k)}
    return _out(_call("POST", "/api/agent/artifacts/publish", body, timeout=240))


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
    "jeff_publish_artifact": jeff_publish_artifact,
    "jeff_whatsapp_chats": jeff_whatsapp_chats,
    "jeff_whatsapp_read": jeff_whatsapp_read,
}


def register(ctx) -> None:
    for name, schema in SCHEMAS.items():
        ctx.register_tool(name, TOOLSET, schema, HANDLERS[name], description=schema["description"])
