import { describe, expect, it } from 'vitest';
import { searchLinks } from './search-links';

describe('searchLinks', () => {
  it('fills in each site’s own search, and offers nothing until there is something to search for', () => {
    expect(searchLinks('  ', 'Ethiopia')).toEqual([]);
    const by = Object.fromEntries(
      searchLinks('C# & .NET developer', 'Addis Ababa').map((l) => [l.site, new URL(l.href)]),
    );
    expect(Object.keys(by)).toEqual(['LinkedIn', 'Indeed', 'Glassdoor', 'Bayt']);
    expect(by['LinkedIn']!.searchParams.get('keywords')).toBe('C# & .NET developer');
    expect(by['LinkedIn']!.searchParams.get('location')).toBe('Addis Ababa');
    expect(by['Indeed']!.searchParams.get('l')).toBe('Addis Ababa');
    expect(by['Glassdoor']!.searchParams.get('sc.keyword')).toBe('C# & .NET developer Addis Ababa');
    expect(by['Bayt']!.pathname).toBe('/en/international/jobs/c-net-developer-jobs/');
  });
});
