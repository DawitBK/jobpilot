'use client';

import { ExternalLink, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field, useMutation } from '@/components/form';
import { Notice } from '@/components/ui';
import { searchLinks } from '@/lib/search-links';
import type { CatalogEntry, Source } from '@/lib/types';

/** One press adds the open feeds that suit most searches, each at the pace its site asks for. */
export function StarterSet({ entries, have }: { entries: CatalogEntry[]; have: string[] }) {
  const router = useRouter();
  const m = useMutation();
  const [working, setWorking] = useState(false);
  const missing = entries.filter((e) => e.starter !== null && !have.includes(e.id));
  if (missing.length === 0) return null;
  return (
    <section className="card mb-5 flex flex-wrap items-center gap-4 p-4" aria-label="Recommended">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">Recommended sources</h2>
        <p className="mt-1 text-sm text-muted">
          {missing.map((e) => e.name).join(', ')}. Open feeds of real jobs, each read no more often
          than its site asks.
        </p>
        {m.error ? (
          <div className="mt-2">
            <Notice tone="bad">{m.error}</Notice>
          </div>
        ) : null}
      </div>
      <button
        className="btn btn-primary"
        disabled={working}
        onClick={async () => {
          setWorking(true);
          for (const e of missing) {
            const r = await m.run<Source>(
              'POST',
              '/sources/from-catalog',
              {
                presetId: e.id,
                values: e.starter,
                pollIntervalMinutes: Math.max(60, e.minPollMinutes),
              },
              { refresh: false },
            );
            // The plan may be full: stop at the first refusal, and say why.
            if (!r.ok) {
              setWorking(false);
              router.refresh();
              return;
            }
          }
          router.push('/sources');
          router.refresh();
        }}
      >
        <Sparkles aria-hidden="true" className="h-4 w-4" />
        {working ? 'Adding…' : `Add these ${missing.length}`}
      </button>
    </section>
  );
}

/** For the sites nobody may read automatically: open their own search in a new tab, already filled in. */
export function SearchElsewhere() {
  const [words, setWords] = useState('');
  const [place, setPlace] = useState('');
  const links = searchLinks(words, place);
  return (
    <div className="card mb-3 p-4">
      <p className="text-sm text-muted">
        Search these sites yourself, in your own browser. When you find a job, paste it into “Add
        jobs from links”.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Job title or words">
          <input
            className="input"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            placeholder="Full stack engineer"
          />
        </Field>
        <Field label="Place">
          <input
            className="input"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
            placeholder="Ethiopia"
          />
        </Field>
      </div>
      {links.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {links.map((l) => (
            <a
              key={l.site}
              className="btn btn-sm"
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" /> Search {l.site}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
