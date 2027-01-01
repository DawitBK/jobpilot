/**
 * Links to the sites' own search pages, for a person to open. These are searches, never jobs: JobPilot does not
 * read what they show.
 */
export function searchLinks(words: string, place: string): { site: string; href: string }[] {
  const q = words.trim();
  const where = place.trim();
  if (!q) return [];
  const link = (base: string, params: Record<string, string>) => {
    const url = new URL(base);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    return url.toString();
  };
  return [
    {
      site: 'LinkedIn',
      href: link('https://www.linkedin.com/jobs/search/', { keywords: q, location: where }),
    },
    { site: 'Indeed', href: link('https://www.indeed.com/jobs', { q, l: where }) },
    {
      // Glassdoor's search takes no free-text place, so the place goes with the words.
      site: 'Glassdoor',
      href: link('https://www.glassdoor.com/Job/jobs.htm', {
        'sc.keyword': [q, where].filter(Boolean).join(' '),
      }),
    },
    {
      site: 'Bayt',
      href: `https://www.bayt.com/en/international/jobs/${encodeURIComponent(
        q
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, ''),
      )}-jobs/`,
    },
  ];
}
