import type { RawPosting } from './normalize.js';

/**
 * Jobs read from text a person pasted, for the sites whose terms forbid automated reading. Nothing here touches
 * the network: the title, company and place are the lines the person pasted, and the link is the one in the text.
 * What the text does not say is left out, never filled in.
 */

interface ClosedSite {
  name: string;
  host: RegExp;
  /** A link to one job, as opposed to a search, a company page, or "manage your alerts". */
  job: (u: URL) => boolean;
  /** The only parts of the address that say which job it is. The rest tracks the person, or signs them in. */
  keep: string[];
}

const SITES: ClosedSite[] = [
  {
    name: 'LinkedIn',
    host: /(^|\.)linkedin\.com$/i,
    job: (u) => /^\/(comm\/)?jobs\/view\//.test(u.pathname),
    keep: [],
  },
  {
    name: 'Indeed',
    host: /(^|\.)indeed\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i,
    job: (u) => u.searchParams.has('jk') || /^\/(viewjob|rc\/clk|pagead\/clk)/.test(u.pathname),
    keep: ['jk'],
  },
  {
    name: 'Glassdoor',
    host: /(^|\.)glassdoor\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/i,
    job: (u) => /^\/(job-listing|partner\/jobListing)/i.test(u.pathname),
    keep: ['jl', 'jobListingId'],
  },
  {
    name: 'Bayt',
    host: /(^|\.)bayt\.com$/i,
    job: (u) => /\/jobs\/[^/]*-\d+\/?$/.test(u.pathname),
    keep: [],
  },
];

/** The site's name when a link belongs to one that must not be read automatically, else null. */
export function closedSite(raw: string): string | null {
  const host = URL.parse(raw)?.hostname;
  return (host && SITES.find((s) => s.host.test(host))?.name) || null;
}

const MAX_LINE = 160;
const SEPARATOR = /^[\s\-_=*·•]+$/;
/** Lines of an alert email that are buttons, badges or greetings rather than facts about a job. */
const NOISE =
  /^(view( the)? job|see( the| all)? jobs?|apply( now| here| with.*)?|easy(ily)? apply|easily apply|new|promoted|actively (hiring|recruiting)|be an early applicant|save( job)?|link|url|open|your job alert.*|new jobs? (for|match).*|hi\b.*|hello\b.*|\d+ (new )?jobs?.*|posted .*|\d+ (minutes?|hours?|days?|weeks?) ago.*|just posted|fast growing|this company is .*|\d+ .*(connections?|alumni|applicants?).*|\d(\.\d)?\s*★?)\s*:?$/i;

export interface PastedJob {
  /** The link as pasted, so the person can find it in their text. */
  pasted: string;
  /** Null when the text around the link does not give both a title and a company. */
  posting: RawPosting | null;
  site: string;
}

const LINK = /https:\/\/[^\s<>"')\]]+/gi;

const trimLink = (u: string) => u.replace(/[.,;:!?]+$/, '');

/**
 * Every job link of a closed site in the text, with the lines just above it read as an alert email lays them out:
 * the title, then the company, then the place ("Company · Place" on one line also works).
 */
export function readPasted(text: string): PastedJob[] {
  const out: PastedJob[] = [];
  const seen = new Set<string>();
  // The lines since the last link, in paragraphs.
  let block: string[][] = [[]];
  for (const line of text.split(/\r?\n/)) {
    const links = (line.match(LINK) ?? []).map(trimLink);
    const words = line
      .replace(LINK, ' ')
      .replace(/<\s*>|\(\s*\)|\[\s*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (SEPARATOR.test(line) && line.trim().length >= 3) block = [[]];
    if (!line.trim() && block.at(-1)!.length > 0) block.push([]);
    if (words && !SEPARATOR.test(words) && !NOISE.test(words) && words.length <= MAX_LINE)
      block.at(-1)!.push(words.replace(/\s*[:|–-]$/, ''));
    for (const pasted of links) {
      const url = new URL(pasted);
      const site = SITES.find((s) => s.host.test(url.hostname));
      if (!site) continue;
      if (!site.job(url)) continue;
      const clean = new URL(url.origin + url.pathname.replace(/^\/comm\//, '/'));
      for (const k of site.keep)
        if (url.searchParams.has(k)) clean.searchParams.set(k, url.searchParams.get(k)!);
      const address = clean.toString();
      const posting = postingFrom(block, address);
      // An email often links the same job twice (its title and a button): the first that can be read counts.
      const already = out.find((j) => j.posting?.url === address);
      if (!already && !(seen.has(address) && !posting)) {
        const unread = out.findIndex((j) => !j.posting && j.pasted === pasted);
        if (unread >= 0) out.splice(unread, 1);
        out.push({ pasted, posting, site: site.name });
      }
      seen.add(address);
    }
    if (links.length > 0) block = [[]];
  }
  return out;
}

function postingFrom(block: string[][], url: string): RawPosting | null {
  const pieces = (lines: string[]) =>
    lines
      .slice(-3)
      .flatMap((l) => l.split(/\s+[·•|]\s+/))
      .map((p) => p.trim())
      .filter(Boolean);
  // Only the lines next to the link belong to it: its own paragraph, or the last lines when each is its own.
  const last = pieces(block.filter((p) => p.length > 0).at(-1) ?? []);
  let found = last.length >= 2 ? last : pieces(block.flat());
  const at = found.length === 1 ? /^(.+\S)\s+at\s+(\S.*)$/i.exec(found[0]!) : null;
  if (at) found = [at[1]!, at[2]!];
  const [title, company, ...place] = found;
  if (!title || !company) return null;
  return {
    externalId: url,
    title,
    company,
    location: place.join(', ') || null,
    description: '',
    url,
    postedAt: null,
  };
}
