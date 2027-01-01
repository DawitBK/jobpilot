'use client';

import { CheckCircle2, X } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';

export interface Toast {
  text: string;
  /** Where to see what was saved. */
  href?: string;
}

/** One short message at a time, kept outside the page so it outlives the dialog that caused it. */
let current: (Toast & { id: number }) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let count = 0;
const listeners = new Set<() => void>();
const set = (next: typeof current) => {
  current = next;
  for (const l of listeners) l();
};

export function toast(message: Toast): void {
  clearTimeout(timer);
  count += 1;
  set({ ...message, id: count });
  timer = setTimeout(() => set(null), 8_000);
}

export function Toaster() {
  const shown = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
  // The region is always there, so a screen reader announces what appears in it.
  return (
    <div
      aria-live="polite"
      data-testid="toaster"
      className="no-print pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
    >
      {shown ? (
        <div
          key={shown.id}
          className="card fade-up pointer-events-auto flex max-w-md items-center gap-3 px-4 py-3 text-sm"
          style={{ boxShadow: 'var(--shadow-lg)' }}
        >
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-good" />
          <span className="min-w-0 break-words">{shown.text}</span>
          {shown.href ? (
            <Link className="shrink-0 font-medium text-brand hover:underline" href={shown.href}>
              Open
            </Link>
          ) : null}
          <button
            type="button"
            className="shrink-0 text-subtle hover:text-ink"
            aria-label="Dismiss message"
            onClick={() => set(null)}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
