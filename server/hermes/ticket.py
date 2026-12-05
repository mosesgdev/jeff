"""Prints one JSON line {url, protocols, profile} to dial a Hermes gateway WebSocket.

Run by server/hermes/runtime.ts with Hermes' own Python (so `hermes_cli` is importable and stays
in step with the installed Hermes). Uses Hermes' client helpers for discovery and the single-use
session ticket; the ticket is a short-lived local credential printed only to the parent process.

argv[1] (optional): a profile home (~/.hermes/profiles/<name>). Without it, the default profile.
"""
import json
import os
import sys


def out(obj):
    print(json.dumps(obj))


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1]:
        if not os.path.isdir(sys.argv[1]):
            out({"error": f"no such profile home: {sys.argv[1]}"})
            return 1
        os.environ["HERMES_HOME"] = sys.argv[1]

    from hermes_constants import get_hermes_home
    from hermes_cli.gateway_client import _session_ticket, gateway_ws_target
    from hermes_cli.gateway_runtime import attachable, ensure_gateway_runtime, gateway_profile_home

    home = gateway_profile_home(get_hermes_home())
    # Never spawn a throwaway gateway: the launchd-managed one owns the profile.
    runtime = ensure_gateway_runtime(home, idle_exit=False)
    if not attachable(runtime):
        out({"error": f"gateway {runtime.state}: {runtime.reason_code}"})
        return 1
    ticket = _session_ticket(home, runtime.endpoint)
    url, protocols = gateway_ws_target(runtime.endpoint, ticket)
    out({"url": url, "protocols": protocols, "profile": runtime.endpoint.profile_id})
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - the parent wants one JSON line, whatever happened
        out({"error": f"{type(exc).__name__}: {exc}"})
        sys.exit(1)
