/**
 * What the matching rules read out of a posting's own words: which kind of work its title names, which of a
 * person's skills it mentions, where a remote job may be done from, and how many years it asks for. Pure functions
 * over the text: nothing is inferred that is not written there.
 */

// ---------------------------------------------------------------- the kind of work

/** The kinds of work a job title can name. A title can name more than one ("Data Platform Engineer"). */
const FIELDS: [string, RegExp][] = [
  [
    'software',
    /\b(software|full ?stack|front ?end|back ?end|web|mobile|android|ios|developer|programmer|react|node|typescript|javascript|python|java|php|golang|ruby|rust|laravel|django|odoo|erp|wordpress|salesforce|api)\b|\.net\b/,
  ],
  [
    'platform',
    /\b(devops|devsecops|sre|site reliability|platform|infrastructure|cloud|kubernetes|sysadmin|systems? (engineer|administrator|admin)|network (engineer|administrator))\b/,
  ],
  ['architecture', /\b(architect|architecture)\b/],
  [
    'data',
    /\b(data|machine learning|ml|ai|artificial intelligence|analytics|deep learning|nlp|llm|business intelligence|bi)\b/,
  ],
  ['security', /\b(security|cyber|cybersecurity|infosec|penetration)\b/],
  ['testing', /\b(qa|quality assurance|sdet|tester|test (engineer|automation|analyst))\b/],
  ['it', /\b(it|ict|information technology|help ?desk|technical support|support engineer)\b/],
  ['design', /\b(designer|design|ux|ui|illustrator|graphic|animator|art director)\b/],
  [
    'product',
    /\b(product (manager|owner|lead)|scrum master|project manager|program(me)? manager|business analyst|delivery manager)\b/,
  ],
  ['engineering management', /\b(engineering manager|head of engineering|vp engineering|cto)\b/],
  ['customer support', /\b(customer (support|success|service|care|experience)|call cent(er|re))\b/],
  [
    'sales',
    /\b(sales|account (executive|manager)|business development|sdr|bdr|pre ?sales|sales engineer)\b/,
  ],
  [
    'marketing',
    /\b(marketing|seo|content|copywriter|social media|growth|brand|communications?|public relations|editor|writer|journalist)\b/,
  ],
  [
    'finance',
    /\b(accountant|accounting|accounts?|finance|financial|auditor|audit|payroll|cashier|bookkeeper|treasury|tax|bank|banking|loan|credit)\b/,
  ],
  [
    'people',
    /\b(recruiter|recruiting|recruitment|talent|human resources?|hr|people (partner|operations))\b/,
  ],
  [
    'supply and logistics',
    /\b(logistics?|supply chain|procurement|purchas(er|ing)|warehouse|store ?keeper|inventory|driver|dispatcher|fleet|import|export)\b/,
  ],
  [
    'health',
    /\b(nurse|nursing|doctor|physician|pharmac(y|ist)|clinic(al)?|medical|health|midwife|dentist|therapist|laborator(y|ian)|nutrition)\b/,
  ],
  ['teaching', /\b(teacher|teaching|tutor|lecturer|instructor|professor|school|education)\b/],
  ['law', /\b(lawyer|legal|attorney|counsel|paralegal|compliance)\b/],
  [
    'physical engineering',
    /\b(electrical|electronics?|mechanical|civil|embedded|hardware|firmware|construction|structural|chemical|maintenance|technician|electrician|surveyor)\b/,
  ],
  [
    'office work',
    /\b(secretary|administrative|office|receptionist|clerk|executive assistant|virtual assistant|data entry)\b/,
  ],
  [
    'hospitality and trades',
    /\b(chef|cook|waiter|waitress|hotel|housekeep(er|ing)|cleaner|security guard|guard|tailor|barista|welder)\b/,
  ],
  [
    'operations',
    /\b(operations|coordinator|general manager|country director|monitoring and evaluation|humanitarian|field officer)\b/,
  ],
];

/** Kinds of work whose people often move between them, and how near they are. Anything not listed is far. */
const NEAR: [string, string, number][] = [
  ['software', 'architecture', 75],
  ['software', 'platform', 60],
  ['platform', 'architecture', 65],
  ['platform', 'security', 50],
  ['platform', 'it', 55],
  ['software', 'engineering management', 50],
  ['architecture', 'engineering management', 55],
  ['software', 'testing', 45],
  ['software', 'data', 45],
  ['software', 'it', 40],
  ['software', 'security', 40],
  ['platform', 'data', 40],
  ['software', 'design', 25],
  ['design', 'marketing', 40],
  ['software', 'product', 25],
  ['sales', 'marketing', 45],
  ['sales', 'customer support', 45],
  ['finance', 'office work', 30],
  ['people', 'office work', 35],
  ['operations', 'office work', 40],
  ['operations', 'supply and logistics', 55],
  ['operations', 'product', 35],
];

const tidy = (s: string) =>
  s
    .toLowerCase()
    .replace(/full[\s-]?stack/g, 'full stack')
    .replace(/front[\s-]?end/g, 'front end')
    .replace(/back[\s-]?end/g, 'back end')
    .replace(/[^\p{L}\p{N}.+#]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Words of a role that say how senior or what kind of post it is, not what the work is. */
const GENERIC = new Set(
  'senior sr junior jr lead principal staff mid level entry head chief intern trainee graduate associate i ii iii iv the of and for in a an to at with remote hybrid engineer developer specialist expert consultant manager officer'.split(
    ' ',
  ),
);
const coreWords = (role: string) =>
  tidy(role)
    .split(' ')
    .filter((w) => w && !GENERIC.has(w));

export function fieldsOf(title: string): string[] {
  const t = tidy(title);
  // "Security guard" is not security work of the other kind, and "sales engineer" is sales.
  if (/\bguard\b/.test(t)) return ['hospitality and trades'];
  const found = FIELDS.filter(([, re]) => re.test(t)).map(([name]) => name);
  return found.includes('sales') ? ['sales'] : found;
}

/** How near a job's title is to the roles a person is after, or null when there are no roles to compare with. */
export function roleFit(roles: string[], title: string): { score: number; reason: string } | null {
  const wanted = roles.map((r) => r.trim()).filter(Boolean);
  if (wanted.length === 0) return null;
  const words = new Set(tidy(title).split(' '));
  const theirs = fieldsOf(title);
  let best = { score: -1, role: wanted[0]! };
  let known = false;
  for (const role of wanted) {
    const core = coreWords(role);
    const mine = fieldsOf(role);
    let score = -1;
    if (core.length > 0 && core.every((w) => words.has(w))) score = 100;
    else if (mine.length > 0 && theirs.length > 0) {
      for (const a of mine)
        for (const b of theirs) {
          const near = NEAR.find(([x, y]) => (x === a && y === b) || (x === b && y === a));
          score = Math.max(score, a === b ? 80 : (near?.[2] ?? 0));
        }
    }
    if (score >= 0) known = true;
    if (score > best.score) best = { score, role };
  }
  if (!known)
    return { score: 35, reason: 'The title does not say clearly what kind of work it is' };
  if (best.score >= 80)
    return { score: best.score, reason: `The title fits a role you are after: ${best.role}` };
  if (best.score >= 25)
    return {
      score: best.score,
      reason: `Near a role you are after (${best.role}), not the same work`,
    };
  return { score: 0, reason: 'A different kind of work from the roles you are after' };
}

// ---------------------------------------------------------------- the person's skills in the posting's words

/** Skill names that are also everyday words: they count only when written the way the technology is. */
const EVERYDAY = new Set([
  'go',
  'rest',
  'express',
  'spring',
  'swift',
  'rust',
  'flask',
  'git',
  'r',
  'c',
]);

export function skillsNamedIn(text: string, skills: string[]): string[] {
  const out: string[] = [];
  for (const skill of skills) {
    const s = skill.trim();
    if (s.length === 0) continue;
    const exact = EVERYDAY.has(s.toLowerCase());
    const written = exact ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s;
    const escaped = written.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
    // "Express" alone is a word; "Express," or "Express.js" in a list of technologies is the technology.
    const after = exact ? '(?=\\.js|js\\b|\\s*[,/;)]|\\s+(?:and|or)\\s+[A-Z])' : '(?![\\w])';
    if (new RegExp(`(?<![\\w.+#])${escaped}${after}`, exact ? '' : 'i').test(text)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- where a remote job may be done from

const AFRICA =
  'algeria|angola|benin|botswana|burkina faso|burundi|cameroon|chad|congo|egypt|eritrea|ethiopia|gabon|gambia|ghana|guinea|kenya|lesotho|liberia|libya|madagascar|malawi|mali|mauritius|morocco|mozambique|namibia|niger|nigeria|rwanda|senegal|sierra leone|somalia|south africa|sudan|tanzania|togo|tunisia|uganda|zambia|zimbabwe';
const EUROPE =
  'albania|austria|belgium|bulgaria|croatia|cyprus|czech|denmark|estonia|finland|france|germany|greece|hungary|iceland|ireland|italy|latvia|lithuania|luxembourg|malta|netherlands|norway|poland|portugal|romania|serbia|slovakia|slovenia|spain|sweden|switzerland|ukraine|united kingdom|uk';
const MIDDLE_EAST =
  'bahrain|iraq|israel|jordan|kuwait|lebanon|oman|qatar|saudi arabia|turkey|united arab emirates|uae|yemen';
const ASIA_PACIFIC =
  'australia|bangladesh|china|hong kong|india|indonesia|japan|malaysia|new zealand|pakistan|philippines|singapore|south korea|sri lanka|taiwan|thailand|vietnam';
const AMERICAS =
  'argentina|bolivia|brazil|canada|chile|colombia|costa rica|ecuador|guatemala|mexico|panama|peru|united states|usa|uruguay|venezuela';

const REGIONS: [RegExp, RegExp][] = [
  [/\bafrica\b(?<!south africa)/, new RegExp(`\\b(${AFRICA})\\b`)],
  [/\b(europe|eu|european union)\b/, new RegExp(`\\b(${EUROPE})\\b`)],
  [/\b(emea)\b/, new RegExp(`\\b(${AFRICA}|${EUROPE}|${MIDDLE_EAST})\\b`)],
  [/\bmiddle east\b/, new RegExp(`\\b(${MIDDLE_EAST})\\b`)],
  [/\b(apac|asia)\b/, new RegExp(`\\b(${ASIA_PACIFIC})\\b`)],
  [/\b(americas|latam|latin america|north america)\b/, new RegExp(`\\b(${AMERICAS})\\b`)],
];
const ANYWHERE = /\b(worldwide|anywhere|global(ly)?|international|all countries|any location)\b/;
const COUNTRY = new RegExp(
  `\\b(${[AFRICA, EUROPE, MIDDLE_EAST, ASIA_PACIFIC, AMERICAS].join('|')}|us|u\\.s\\.|africa|europe|eu|emea|apac|asia|americas|latam|middle east)\\b`,
);
const ONLY_IN_TEXT = [
  /\b(US|USA|U\.S\.|UK|EU|Canada|Europe|United States|United Kingdom)[- ](?:based )?only\b/,
  /\b(?:must|need to|have to|only)\b[^.\n]{0,40}\b(?:based|located|reside|residing|live|living)\b[^.\n]{0,12}\b(?:in|within)\s+(?:the\s+)?(US|USA|U\.S\.|United States|UK|United Kingdom|EU|Europe|Canada)\b/,
  /\bauthori[sz]ed to work in\s+(?:the\s+)?(US|USA|U\.S\.|United States|UK|United Kingdom|EU|Canada)\b/,
];

/**
 * The places a remote job is limited to, when the posting names some and the person is in none of them; else null.
 * Nothing is said when the person gave no place of their own, or the posting's place is not one this knows.
 */
export function remoteLimit(
  job: { location: string | null; description: string },
  places: string[],
): string | null {
  const mine = places
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p && !/^(remote|anywhere|worldwide)$/.test(p));
  if (mine.length === 0) return null;
  const inside = (where: string) => {
    const w = where.toLowerCase();
    return (
      mine.some((p) => w.includes(p)) ||
      REGIONS.some(([name, countries]) => name.test(w) && mine.some((p) => countries.test(p)))
    );
  };
  const line = (job.location ?? '')
    .replace(/\(?\bremote\b\)?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (line && ANYWHERE.test(line.toLowerCase())) return null;
  if (line && COUNTRY.test(line.toLowerCase())) return inside(line) ? null : line;
  for (const re of ONLY_IN_TEXT) {
    const m = re.exec(job.description);
    if (m && !inside(m[1]!)) return m[1]!;
  }
  return null;
}

// ---------------------------------------------------------------- years of experience

/** The fewest years of experience the posting asks for, or null. "3-5 years of experience" is 3. */
export function yearsAsked(text: string): number | null {
  const found = [
    ...text.matchAll(
      /\b(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b[^.\n]{0,60}\bexperience\b/gi,
    ),
    ...text.matchAll(/\bexperience\b[^.\n\d]{0,40}\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/gi),
  ]
    // "We have 15 years of experience" is about the company.
    .filter((m) => !/\b(we|our|us|company|firm|team)\b[^.\n]{0,40}$/i.test(text.slice(0, m.index)))
    .map((m) => Number(m[1]))
    .filter((n) => n > 0 && n <= 15);
  // A posting often lists several ("5 years with X, 2 with Y"): the largest is what the post as a whole needs.
  return found.length ? Math.max(...found) : null;
}
