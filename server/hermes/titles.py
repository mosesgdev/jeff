"""Session titles in Hermes' state.db, for the one-time title backfill (scripts/backfill-titles.ts).

Run by server/hermes/runtime.ts with Hermes' own Python (HERMES_HOME set for a profile). Only Hermes' own
SessionDB methods touch the database, never raw SQL.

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
        db = SessionDB()
        res = {}
        for item in data:
            sid, old, new = item["id"], item["old"], item["title"]
            try:
                row = db.get_session(sid)
                if not row:
                    res[sid] = "missing"
                    continue
                cur, src = row.get("title"), db.get_session_title_source(sid)
                if cur == new and src == "llm":
                    res[sid] = "done"
                    continue
                if cur != old:
                    res[sid] = "changed"
                    continue
                # Demote Jeff's placeholder to what it is (derived), then write the model's title as llm.
                db.set_session_title_source(sid, "derived")
                try:
                    ok = db.set_auto_title(sid, new, source="llm")
                except Exception:
                    ok = False
                    raise
                finally:
                    if not ok and src:
                        db.set_session_title_source(sid, src)
                res[sid] = "set" if ok else "changed"
            except Exception as e:  # a title already used by another session, validation
                res[sid] = f"error: {e}"
        out({"results": res})
        return 0
    out({"error": f"unknown command {cmd}"})
    return 1


if __name__ == "__main__":
    sys.exit(main())
