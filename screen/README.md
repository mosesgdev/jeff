# Jeff Bildschirm

A small menu bar program for the MacBook: it shows the Mac's screen to Alex's own iPad and iPhone in Jeff as a video stream, and takes
their pointer and keys. MIT, like the rest of Jeff (`mac/` is AGPL: nothing is taken from there). macOS Screen Sharing is untouched and
stays the way back. Rules: `../PRODUCT.md` §6 and `../DESIGN.md` §12 "MacBook-Bildschirm".

`scripts/make-screen.sh` builds it, signs it and puts it into `~/Applications`. It never starts it.

## How it works

- **Pictures:** `Core/ScreenSource` (ScreenCaptureKit, only the part on the glass, scaled by the system) → `Core/Encoder` (HEVC, else H.264,
  low latency, in hardware) → `Core/StreamServer`. TCP loses nothing, so there is a whole picture only at the start and after a change of size.
- **The way:** the device answers every frame. `ios/Jeff/Remote/Stream/StreamPace` makes from that the delay, the queue and the bitrate (0.3 to
  25 Mbit/s); a frame is made only when the way has room, so what is shown is new. The encoder is always told a thirtieth of a second went
  by: by the real time it makes one huge picture after a gap. On a still screen the last picture is sent again until it is sharp.
- **Input:** `Core/Hands` (CGEvent), `Core/KeyTable` for the keyboard layout that is on.
- **Locked, asleep at the login window, or a permission missing:** nothing is captured, no input is taken, held keys are let go, and the
  device is told; it goes over to Screen Sharing.

## Who gets in

- It listens on port 4790 of this Mac's Tailscale address only (100.64.0.0/10 on a `utun`), never on all interfaces, and not at all without
  one. Every connection is checked again for both ends. Other people's devices are in the tailnet too, so that is only the first door.
- **Noise_XX_25519_ChaChaPoly_SHA256** (`ios/Jeff/Remote/Stream/Noise.swift`, CryptoKit's primitives, checked against public vectors). Both sides prove
  their long-lived key; each connection has fresh ones.
- **Pairing:** only while he opened it on the Mac (three minutes, one device, one try). The Mac commits to a random number before it sees the
  device's, both show six digits of all of it, and both have to be confirmed. Somebody in between has one try in a million.
- The Mac's key and the list are one item in the login keychain, the device's key is in its keychain behind Face ID or Touch ID.
  Taking a device off the list ends its stream at once.
- No log of any kind.

## Permissions

"Bildschirm- & Systemaudioaufnahme" and "Bedienungshilfen", given by Alex in the system's settings after a click in the program's window; until
then it only looks whether they are there, which shows nothing. No admin rights, no helper. macOS ties them to the signature, so the
script always signs with the same Developer ID and refuses to replace a copy whose signature differs.

## Testing

- `screen/test.sh`: the real server, encoder, encryption, client and decoder on 127.0.0.1 with made-up pictures. `screen/test.sh tempo [0…4]` measures
  slow ways. No permission, no window.
- `screen/pictures.sh <folder>`: the window as pictures without opening it, and the key table against the German and US layouts.
- `ios/JeffTests/Remote/StreamTests.swift`: the same server against the app's `RemoteSession`.
- Only on the real Mac, once he gave the permissions: `ScreenSource`, `Hands`, the locked screen, the sign on the screen.
