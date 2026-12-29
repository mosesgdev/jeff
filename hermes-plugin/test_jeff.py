"""Tests for the Hermes plugin jeff (no Hermes, no server): python3 -m unittest discover -s hermes-plugin"""
import json
import unittest
from unittest import mock

import jeff


class SessionSend(unittest.TestCase):
    def run_send(self, replies):
        calls = []

        def fake(method, path, body=None, timeout=150):
            calls.append((method, path, body))
            return replies[len(calls) - 1]

        with mock.patch.object(jeff, "_call", fake):
            out = json.loads(jeff.jeff_session_send({"session": "t3-mac~a", "text": "hi"}, session_id="orch"))
        return calls, out

    def test_own_child_is_sent_directly(self):
        calls, out = self.run_send([{"ok": True, "id": "t3-mac~a"}])
        self.assertEqual([c[1] for c in calls], ["/api/agent/sessions/t3-mac~a/send"])
        self.assertNotIn("result", out)

    def test_foreign_session_falls_back_to_relay(self):
        calls, out = self.run_send([{"error": "nicht gestartet", "status": 403}, {"ok": True, "relayed": True, "id": "t3-mac~a"}])
        self.assertEqual([c[1] for c in calls], ["/api/agent/sessions/t3-mac~a/send", "/api/agent/sessions/t3-mac~a/relay"])
        self.assertEqual(calls[1][2], {"caller": "orch", "text": "hi"})
        self.assertIn("Antwort kommt nicht hierher", out["result"])

    def test_other_errors_do_not_relay(self):
        calls, out = self.run_send([{"error": "unknown session", "status": 404}])
        self.assertEqual(len(calls), 1)
        self.assertEqual(out["status"], 404)

    def test_relay_error_is_passed_on(self):
        calls, out = self.run_send([{"error": "x", "status": 403}, {"error": "archiviert", "status": 409}])
        self.assertEqual(out["status"], 409)
        self.assertNotIn("result", out)


class ProjectAsk(unittest.TestCase):
    def test_asks_read_only_with_the_calling_session(self):
        calls = []

        def fake(method, path, body=None, timeout=150):
            calls.append((method, path, body))
            return {"found": True, "say": "ok"}

        with mock.patch.object(jeff, "_call", fake):
            out = json.loads(jeff.jeff_project_ask({"project": "Mobile", "question": "Was ist für Prod live?"}, session_id="orch"))
            jeff.HANDLERS["jeff_project_ask"]({"project": "Mobile", "question": "x", "area": "immo"})
        self.assertEqual(out["say"], "ok")
        self.assertEqual(calls[0], ("GET", "/api/agent/projects/ask?project=Mobile&question=Was+ist+f%C3%BCr+Prod+live%3F&caller=orch", None))
        self.assertEqual(calls[1][1], "/api/agent/projects/ask?project=Mobile&question=x&area=immo")

    def test_the_rule_is_in_the_description(self):
        d = jeff.SCHEMAS["jeff_project_ask"]["description"]
        for x in ("Frag Projekt X", "HERE", "source and date", "newer one counts", "Never send a message", "never guess"):
            self.assertIn(x, d)


class WhatsAppSend(unittest.TestCase):
    def run_tool(self, fn, args, reply, **kw):
        calls = []

        def fake(method, path, body=None, timeout=150):
            calls.append((method, path, body))
            return reply

        with mock.patch.object(jeff, "_call", fake):
            out = json.loads(fn(args, **kw))
        return calls, out

    def test_send_passes_alex_release_verbatim_with_the_calling_session(self):
        reply = {"id": "abc123", "status": "sent", "message": {"id": "3EB0X", "type": "document"}}
        calls, out = self.run_tool(jeff.jeff_whatsapp_send, {"chat": "491626863252@s.whatsapp.net", "text": "Hier das Update", "file_path": "/Users/x/.hermes/cache/canngo/CannGo-Update.bat", "approval_quote": "Ja, schick"}, reply, session_id="orch")
        self.assertEqual(len(calls), 1)
        method, path, body = calls[0]
        self.assertEqual((method, path), ("POST", "/api/agent/wa/send"))
        self.assertEqual(body["caller"], "orch")
        self.assertEqual(body["chat"], "491626863252@s.whatsapp.net")
        self.assertEqual(body["text"], "Hier das Update")
        self.assertEqual(body["file_path"], "/Users/x/.hermes/cache/canngo/CannGo-Update.bat")
        self.assertEqual(body["approval_quote"], "Ja, schick")
        self.assertNotIn("quoted", body)
        self.assertNotIn("card", body)
        self.assertEqual(out["status"], "sent")

    def test_card_only_when_asked(self):
        calls, _ = self.run_tool(jeff.jeff_whatsapp_send, {"chat": "Ben", "text": "x", "card": True}, {"id": "1", "status": "pending"}, session_id="orch")
        self.assertIs(calls[0][2]["card"], True)
        self.assertNotIn("approval_quote", calls[0][2])

    def test_tilde_path_is_expanded_and_quote_passed(self):
        calls, _ = self.run_tool(jeff.jeff_whatsapp_send, {"chat": "Ben", "text": "x", "file_path": "~/.hermes/cache/a.pdf", "quoted": "M1"}, {"id": "1"}, session_id="orch")
        body = calls[0][2]
        self.assertTrue(body["file_path"].endswith("/.hermes/cache/a.pdf") and not body["file_path"].startswith("~"))
        self.assertEqual(body["quoted"], "M1")

    def test_without_session_still_prepares_but_reports_nowhere(self):
        calls, _ = self.run_tool(jeff.jeff_whatsapp_send, {"chat": "Ben", "text": "x"}, {"id": "1"})
        self.assertNotIn("caller", calls[0][2])

    def test_status_reads_back_message_id_and_ack(self):
        reply = {"id": "abc", "status": "sent", "message": {"id": "3EB0X", "type": "document", "filename": "CannGo-Update.bat", "ack": 2}}
        calls, out = self.run_tool(jeff.jeff_whatsapp_send_status, {"id": "abc"}, reply)
        self.assertEqual(calls[0][:2], ("GET", "/api/agent/wa/send/abc"))
        self.assertEqual(out["message"]["id"], "3EB0X")

    def test_registered_and_listed(self):
        import pathlib
        manifest = (pathlib.Path(jeff.__file__).parent / "plugin.yaml").read_text()
        for name in ("jeff_whatsapp_send", "jeff_whatsapp_send_status"):
            self.assertIn(name, jeff.SCHEMAS)
            self.assertIn(name, jeff.HANDLERS)
            self.assertIn(f"  - {name}", manifest)
        d = jeff.SCHEMAS["jeff_whatsapp_send"]
        self.assertIn("approval_quote", d["parameters"]["properties"])
        self.assertIn("Without approval_quote nothing is sent", d["description"])


if __name__ == "__main__":
    unittest.main()
