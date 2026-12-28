// A made-up GPT Live call for the headless tests and shots: WebRTC, microphone and the screen picker are stand-ins,
// the page's own code (lib/gptlive.ts, lib/liveShare.ts, LiveView) is real. Runs in the page before it loads.
// window.live: `emit(event)` = what OpenAI sends, `sent` = what the page sent, `line` = the tracks on the video line,
// `pick` = what the picker does next ("ok" | "cancel" | "system" | "broken" | "open").
export function fakeLive(o: { answer: string }) {
  const w = window as any;
  const canvas = () => {
    const c = document.createElement("canvas");
    c.width = 1280;
    c.height = 720;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 1280, 720);
    x.fillStyle = "#111";
    x.font = "40px sans-serif";
    // Like a real capture: a few pictures for whoever starts to look, then a still screen that sends none.
    const paint = () => x.fillText("Testbild 123", 80, 120);
    paint();
    for (const ms of [200, 400, 800]) setTimeout(paint, ms);
    return c.captureStream(5);
  };
  const L = (w.live = { sent: [] as any[], line: [] as any[], tracks: [] as MediaStreamTrack[], pick: "ok", release: null as any, transceivers: [] as any[], emit: (_e: object) => {} });
  class DC {
    readyState = "open";
    onmessage: any = null;
    send(s: string) {
      L.sent.push(JSON.parse(s));
    }
  }
  w.RTCPeerConnection = class extends EventTarget {
    iceGatheringState = "complete";
    connectionState = "connected";
    localDescription: any = null;
    ontrack: any = null;
    addTrack() {}
    createDataChannel() {
      const dc = new DC();
      L.emit = (e) => dc.onmessage?.({ data: JSON.stringify(e) });
      return dc;
    }
    addTransceiver(kind: string, init: any) {
      const t = { kind, init, currentDirection: null as string | null, sender: { replaceTrack: async (x: any) => void L.line.push(x ? "track" : null), getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} } };
      L.transceivers.push(t);
      return t;
    }
    async createOffer() {
      return { type: "offer", sdp: "v=0" };
    }
    async setLocalDescription(d: any) {
      this.localDescription = d;
    }
    async setRemoteDescription(d: any) {
      if (/m=video 9/.test(d.sdp)) for (const t of L.transceivers) t.currentDirection = "sendonly";
      setTimeout(() => L.emit({ type: "session.started", session: { id: "live_test" } }), 30);
    }
    close() {}
  };
  const md = navigator.mediaDevices;
  md.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
  md.getDisplayMedia = async () => {
    const no = (name: string, m = "") => Promise.reject(new DOMException(m, name));
    if (L.pick === "cancel") return no("NotAllowedError", "Permission denied");
    if (L.pick === "system") return no("NotAllowedError", "Permission denied by system");
    if (L.pick === "broken") return no("NotReadableError", "Could not start video source");
    if (L.pick === "open") await new Promise((ok) => (L.release = ok));
    const s = canvas();
    L.tracks.push(s.getVideoTracks()[0]);
    return s;
  };
  const real = window.fetch;
  window.fetch = async (u: any, i?: any) => {
    if (!String(u).endsWith("/api/voice/live")) return real(u, i);
    if (o.answer === "fail") return new Response(JSON.stringify({ error: "OpenAI sagt: zu viele Anfragen." }), { status: 429 });
    const video = o.answer === "video" || o.answer === "blind" ? "m=video 9 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=recvonly\r\n" : "m=video 0 UDP/TLS/RTP/SAVPF 108\r\na=inactive\r\n";
    return new Response(JSON.stringify({ sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n" + video, video: o.answer !== "blind" }), { status: 200 });
  };
}
