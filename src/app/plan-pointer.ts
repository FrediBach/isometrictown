import { useState, useSyncExternalStore } from 'react';

/** What the Plan view points at: the sheet position under the cursor (mm), and the zone the legend picks out, hovered or held. */
export type Pointed = { at: [number, number] | null; row: number | null; held: number | null };

/**
 * The Plan view's pointer, shared by the layer on the sheet and the legend on the stage. It lives
 * outside React state so that moving the cursor over the drawing redraws only the legend.
 */
export class PlanPointer {
  private state: Pointed = { at: null, row: null, held: null };
  private subs = new Set<() => void>();
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };
  get = () => this.state;
  set(next: Partial<Pointed>): void {
    this.state = { ...this.state, ...next };
    for (const f of this.subs) f();
  }
}

/** One pointer for the life of the preview. */
export function usePlanPointer(): PlanPointer {
  return useState(() => new PlanPointer())[0];
}

/** What the pointer points at, redrawn whenever it moves. */
export const usePointed = (p: PlanPointer) => useSyncExternalStore(p.subscribe, p.get);
