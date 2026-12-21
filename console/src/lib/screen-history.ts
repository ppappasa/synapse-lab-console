import { useCallback, useEffect, useRef } from "react";

/** The field of `history.state` the console's own entries carry. */
const FIELD = "synapseConsole";

interface Entry<S> {
  key: string;
  screen: S;
}

/**
 * Puts the console's screens in the browser history, so back and forward move between them
 * (issue #113). The URL never changes. An entry names its screen only; what was on it (filters,
 * page, chosen row) stays in memory, as a search may hold a name or an address. After a reload or
 * a new sign-in an entry therefore opens its screen afresh.
 */
export function useScreenHistory<S>(options: {
  /** Someone is signed in; before that the history is left alone. */
  active: boolean;
  /** The screen on display. */
  screen: S;
  /** What the screen on display needs to look the same again. */
  capture: () => unknown;
  /** Back or forward landed on `screen`; `view` is what `capture` gave when it was left. */
  onReturn: (screen: S, view: unknown) => void;
}) {
  const latest = useRef(options);
  latest.current = options;
  // Keys of one sign-in never meet those of another.
  const run = useRef(Math.random().toString(36).slice(2));
  const count = useRef(0);
  const key = useRef(`${run.current}:0`);
  const views = useRef(new Map<string, unknown>());

  const { active } = options;
  useEffect(() => {
    if (!active) return;
    // The entry the console opened on names the first screen.
    const entry: Entry<S> = { key: key.current, screen: latest.current.screen };
    window.history.replaceState({ [FIELD]: entry }, "");
    const onPopState = (event: PopStateEvent) => {
      const target = (event.state as Record<string, Entry<S> | undefined> | null)?.[FIELD];
      if (!target) return;
      views.current.set(key.current, latest.current.capture());
      key.current = target.key;
      latest.current.onReturn(target.screen, views.current.get(target.key));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [active]);

  /** Records a move to another screen; call it before the screen changes. */
  return useCallback((screen: S) => {
    views.current.set(key.current, latest.current.capture());
    count.current += 1;
    key.current = `${run.current}:${count.current}`;
    const entry: Entry<S> = { key: key.current, screen };
    window.history.pushState({ [FIELD]: entry }, "");
  }, []);
}
