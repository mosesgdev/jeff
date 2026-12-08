"""Session titles in Hermes' state.db, for the one-time title backfill (scripts/backfill-titles.ts).

Run by server/hermes/runtime.ts with Hermes' own Python (HERMES_HOME set for a profile). Only Hermes' own
storage (its storage interface, or SessionDB on older Hermes) touches the database, never raw SQL.

  titles.py read  <ids.json>    -> {"sessions": {id: {title, source, first}}}   (read-only)
  titles.py apply <plan.json>   -> {"results": {id: "set" | "done" | "changed" | "missing" | "error: …"}}

apply takes [{id, old, title}]: a title is replaced only while Hermes still holds `old` (Jeff's placeholder,
stored as the user's because Jeff sent it at session.create). It then holds `title` with source llm, so
Hermes' own precedence (derived < llm < user) treats it as a model's title. A second run reports "done".
"""
import json
import sys


def out(obj):
    print(json.dumps(obj, ensure_ascii=False))


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(p.get("text", "") for p in content if isinstance(p, dict))
    return ""


def first_user(db, sid):
    for m in db.get_messages(sid, limit=20):
        if m.get("role") == "user" and not m.get("display_kind"):
            t = text_of(m.get("content")).strip()
            if t:
                return t
    return ""


class _TitleStore:
    """Title reads and writes through Hermes' own storage: the storage interface (persistence_assembly) where
    Hermes has it, else the older SessionDB methods. Never raw SQL."""

    def __init__(self):
        self._close = None
        try:
            from persistence_assembly import open_persistence, profile_scope
            from persistence.conversation.sessions import TitleSource
            p = open_persistence(profile_scope())
            s, self._close = p.sessions, p.close
            self.exists = lambda sid: s.get(sid) is not None
            self.title = s.get_title
            self.source = lambda sid: (lambda v: v.value if v is not None else None)(s.get_title_source(sid))
            self.set_source = lambda sid, src: s.set_title_source(sid, TitleSource(src))
            self.set_llm = lambda sid, t: bool(s.set_auto_title(sid, t, source=TitleSource.LLM))
        except ImportError:
            from hermes_state import SessionDB
            db = SessionDB()
            self.exists = lambda sid: db.get_session(sid) is not None
            self.title = lambda sid: (db.get_session(sid) or {}).get("title")
            self.source = db.get_session_title_source
            self.set_source = db.set_session_title_source
            self.set_llm = lambda sid, t: bool(db.set_auto_title(sid, t, source="llm"))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        if self._close:
            self._close()


def _title_store():
    return _TitleStore()


def main() -> int:
    from hermes_state import SessionDB

    cmd, path = sys.argv[1], sys.argv[2]
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if cmd == "read":
        db = SessionDB(read_only=True)
        res = {}
        for sid in data:
            row = db.get_session(sid)
            if row:
                res[sid] = {"title": row.get("title"), "source": row.get("title_source"), "first": first_user(db, sid)[:4000]}
        out({"sessions": res})
        return 0
    if cmd == "apply":
        res = {}
        with _title_store() as store:
            for item in data:
                sid, old, new = item["id"], item["old"], item["title"]
                try:
                    cur, src = store.title(sid), store.source(sid)
                    if cur is None and not store.exists(sid):
                        res[sid] = "missing"
                        continue
                    if cur == new and src == "llm":
                        res[sid] = "done"
                        continue
                    if cur != old:
                        res[sid] = "changed"
                        continue
                    # Demote Jeff's placeholder to what it is (derived), then write the model's title as llm.
                    store.set_source(sid, "derived")
                    ok = False
                    try:
                        ok = store.set_llm(sid, new)
                    finally:
                        if not ok and src:
                            store.set_source(sid, src)
                    res[sid] = "set" if ok else "changed"
                except Exception as e:  # a title already used by another session, validation
                    res[sid] = f"error: {e}"
        out({"results": res})
        return 0
    out({"error": f"unknown command {cmd}"})
    return 1


if __name__ == "__main__":
    sys.exit(main())
