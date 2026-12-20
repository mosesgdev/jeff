// The voice glow's pixels (Design/VoiceGlow.swift computes everything per frame on the CPU, this only paints):
// soft elliptical lobes along the bottom edge, composited and cut to the ceiling the glow rises in. Look after
// libraries.dev "Voice Glow" (MIT, Jakub Antalik), written fresh for Jeff.
#include <metal_stdlib>
using namespace metal;

// lobes: 8 floats each, cx, cy, rx, ry (pt), r, g, b (0…1), a.
// ceiling: cx, cy, rx, ry of the ellipse the glow is masked to.
// look: opacity, 0, 0, 0. Lobes are painted over each other, the first on top (adding them up greys the hues).
[[ stitchable ]] half4 jeffVoiceGlow(float2 position, half4 color, float2 size,
                                     device const float *lobes, int count, float4 ceiling, float4 look) {
  float2 cd = (position - ceiling.xy) / max(ceiling.zw, float2(1.0));
  float m = 1.0 - smoothstep(0.45, 1.0, length(cd));
  if (m <= 0.0 || look.x <= 0.0) return half4(0);

  float4 col = float4(0);
  int n = count / 8;
  for (int i = n - 1; i >= 0; i--) {
    device const float *l = lobes + i * 8;
    float2 d = (position - float2(l[0], l[1])) / max(float2(l[2], l[3]), float2(1.0));
    float a = l[7] * exp(-1.9 * dot(d, d));
    if (a < 0.002) continue;
    float4 src = float4(l[4], l[5], l[6], 1.0) * a;
    col = src + col * (1.0 - src.a);
  }
  return half4(col * (m * look.x));
}
