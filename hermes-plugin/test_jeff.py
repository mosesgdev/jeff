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


if __name__ == "__main__":
    unittest.main()
