// What the redesign lends the existing pages while it is mounted (features.redesign): a flag and a few
// render slots (the 3D Jeff), so an old component can look like the redesign without importing it.
// Outside the redesign the context is off and the old components render exactly as before.
import { createContext, useContext, type ReactNode } from "react";

export interface RedesignSlots {
  on: boolean;
  /** The Jeff avatar at a size, for headers and empty states. */
  jeff?: (size: number, key: string) => ReactNode;
}
export const RedesignCtx = createContext<RedesignSlots>({ on: false });
export const useRedesign = () => useContext(RedesignCtx);
