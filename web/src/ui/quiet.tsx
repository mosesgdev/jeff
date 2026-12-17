// A big part of the page that renders again only when its data changes, not whenever the Frame renders.
// The Frame passes fresh callbacks and freshly built arrays and Sets each time; `quiet` hands the part
// stable stand-ins for the callbacks (they always call the latest one) and compares arrays element by
// element and Sets by content, so an unrelated state change in the Frame leaves the part alone.
import { type ComponentType, memo, useRef } from "react";

type Fn = (...a: unknown[]) => unknown;

function same(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((x) => b.has(x));
  return false;
}
const sameProps = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => same(a[k], b[k]));
};

export function quiet<P extends object>(C: ComponentType<P>) {
  const Inner = memo(C, (a, b) => sameProps(a as Record<string, unknown>, b as Record<string, unknown>));
  function Quiet(p: P) {
    const latest = useRef(p);
    latest.current = p;
    const stand = useRef<Record<string, Fn>>({});
    const q: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p)) {
      if (typeof v !== "function") q[k] = v;
      else q[k] = stand.current[k] ??= (...a: unknown[]) => ((latest.current as Record<string, unknown>)[k] as Fn | undefined)?.(...a);
    }
    return <Inner {...(q as P)} />;
  }
  Quiet.displayName = `quiet(${C.displayName ?? C.name})`;
  return Quiet;
}
