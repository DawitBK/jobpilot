'use client';

import { useSyncExternalStore } from 'react';
import { formatDateTime } from '@/lib/format';

const never = () => () => {};

/**
 * A moment shown in the reader's own time zone. The server does not know that zone, so the first paint says the
 * time in UTC, marked as such, and the browser replaces it with local time.
 */
export function LocalTime({ iso }: { iso: string | null | undefined }) {
  const shown = useSyncExternalStore(
    never,
    () => formatDateTime(iso),
    () => formatDateTime(iso, 'UTC'),
  );
  if (!iso) return <>{shown}</>;
  return <time dateTime={iso}>{shown}</time>;
}
