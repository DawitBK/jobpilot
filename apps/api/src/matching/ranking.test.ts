import { describe, expect, it } from 'vitest';
import { normalizePosting } from '../jobs/normalize.js';
import { fieldsOf, remoteLimit, roleFit, skillsNamedIn, yearsAsked } from './read-job.js';
import { scoreJob, type CandidateFacts } from './score.js';

/**
 * A small judged market: postings written the way real ones read, each graded by hand for two people before the
 * rules were changed (3 apply today, 2 worth a look, 1 a stretch, 0 not for them). It measures ranking, not wording.
 */
const engineer: CandidateFacts = {
  skills:
    'Node.js,NestJS,Express,TypeScript,React,Next.js,Tailwind CSS,PostgreSQL,MySQL,MongoDB,Redis,BullMQ,RabbitMQ,Docker,GitHub Actions,AWS,Azure,Linux,Odoo,Python,OpenID Connect,Keycloak'.split(
      ',',
    ),
  roles: ['Full-Stack Engineer', 'Backend Engineer', 'Solutions Architect', 'DevOps Engineer'],
  yearsExperience: 4,
  remotePref: 'FLEXIBLE',
  relocationOk: true,
  targetLocations: ['Addis Ababa', 'Ethiopia', 'Remote'],
  salaryMin: 20_000,
  salaryMax: null,
  workAuthStatus: 'OTHER',
};
const accountant: CandidateFacts = {
  skills: ['Peachtree', 'Excel', 'IFRS', 'Payroll', 'Tax', 'Bank reconciliation', 'QuickBooks'],
  roles: ['Senior Accountant', 'Finance Officer'],
  yearsExperience: 6,
  remotePref: 'ONSITE',
  relocationOk: false,
  targetLocations: ['Addis Ababa'],
  salaryMin: null,
  salaryMax: null,
  workAuthStatus: 'CITIZEN',
};

const ABOUT =
  ' We are a growing company with people in many places. We offer paid time off, a yearly learning budget and a friendly team. Send your CV and a short note about why this role suits you.';
// [title, place, description, grade for the engineer, grade for the accountant]
const ADS: [string, string, string, number, number][] = [
  [
    'Full Stack Engineer (TypeScript)',
    'Worldwide (Remote)',
    'Build features end to end with TypeScript, React, Node.js and PostgreSQL. You deploy with Docker and GitHub Actions. 3+ years of experience.',
    3,
    0,
  ],
  [
    'Backend Engineer, Node.js',
    'Worldwide (Remote)',
    'Own our NestJS services, Redis queues with BullMQ and a PostgreSQL database. 4 years of experience with Node.',
    3,
    0,
  ],
  [
    'Full-stack Developer',
    'Addis Ababa, Ethiopia',
    'Develop web applications using React, Node.js, Express and MongoDB for local clients. Minimum 2 years experience.',
    3,
    0,
  ],
  [
    'Odoo Developer',
    'Africa (Remote)',
    'Write custom Odoo addons in Python, with PostgreSQL and Docker. Three or more years with ERP projects.',
    3,
    0,
  ],
  [
    'Senior Full Stack Engineer',
    'EMEA (Remote)',
    'Next.js, TypeScript, AWS and PostgreSQL. You lead features and review code. 5+ years of experience.',
    3,
    0,
  ],
  [
    'DevOps Engineer',
    'Worldwide (Remote)',
    'Run our platform on AWS with Docker, Terraform and Linux; CI/CD in GitHub Actions. 3 years of experience.',
    2,
    0,
  ],
  [
    'Solutions Architect',
    'Nairobi, Kenya (Remote)',
    'Design integrations for enterprise clients: OpenID Connect, event-driven systems, PostgreSQL and AWS. 5 years of experience.',
    2,
    0,
  ],
  [
    'Frontend Engineer',
    'Worldwide (Remote)',
    'React, Next.js, TypeScript and Tailwind. You care about accessible interfaces. 3+ years of experience.',
    2,
    0,
  ],
  [
    'Software Engineer',
    'Addis Ababa, Ethiopia',
    'Work on internal systems of a bank. Java and SQL are used daily. 2 years of experience.',
    2,
    0,
  ],
  [
    'Backend Engineer',
    'Berlin, Germany',
    'Node.js, TypeScript and Kafka for a logistics product. Visa sponsorship is available. 4+ years of experience.',
    2,
    0,
  ],
  [
    'Full Stack Engineer',
    'USA (Remote)',
    'React, Node.js, TypeScript and PostgreSQL. You must be authorized to work in the United States.',
    1,
    0,
  ],
  [
    'Senior Backend Engineer',
    'United States (Remote)',
    'TypeScript, Node.js, AWS, PostgreSQL. US-only role with quarterly travel. 6+ years of experience.',
    1,
    0,
  ],
  [
    'Ruby on Rails Developer',
    'Worldwide (Remote)',
    'Rails, PostgreSQL, Redis, Sidekiq. Five years with Ruby. 5+ years of experience.',
    1,
    0,
  ],
  [
    'Staff Software Engineer',
    'Canada (Remote)',
    'Go, Kubernetes, GraphQL at scale; set technical direction for forty engineers. 10+ years of experience.',
    1,
    0,
  ],
  [
    'iOS Developer',
    'Worldwide (Remote)',
    'Swift and SwiftUI for a health app used every day by two million people. 4 years of experience.',
    1,
    0,
  ],
  [
    'Data Engineer',
    'Worldwide (Remote)',
    'Python, SQL, Airflow and dbt pipelines on Google Cloud. 4 years of experience.',
    1,
    0,
  ],
  [
    'QA Automation Engineer',
    'Worldwide (Remote)',
    'Playwright tests in TypeScript, run in GitHub Actions. 3 years of experience.',
    1,
    0,
  ],
  [
    'IT Support Officer',
    'Addis Ababa, Ethiopia',
    'Help staff with laptops, printers, Windows accounts and the network. 1 year of experience.',
    1,
    0,
  ],
  [
    'Senior Accountant',
    'Addis Ababa, Ethiopia',
    'Monthly closing, IFRS reports, tax declarations and payroll in Peachtree. BA in Accounting and 5 years of experience.',
    0,
    3,
  ],
  [
    'Finance Officer',
    'Addis Ababa, Ethiopia',
    'Bank reconciliation, donor reports and budgets for an NGO; strong Excel. 4 years of experience.',
    0,
    3,
  ],
  [
    'Internal Auditor',
    'Addis Ababa, Ethiopia',
    'Audit branches against policy and IFRS, and report to the board. 5 years of experience.',
    0,
    2,
  ],
  [
    'Junior Accountant',
    'Addis Ababa, Ethiopia',
    'Record daily transactions in QuickBooks and file receipts. 1 year of experience.',
    0,
    2,
  ],
  [
    'Accountant',
    'Hawassa, Ethiopia',
    'Cost accounting for a factory, Peachtree, stock counts. 3 years of experience.',
    0,
    1,
  ],
  [
    'Sales Manager',
    'Worldwide (Remote)',
    'Grow revenue in new markets, manage the pipeline and coach five account executives.',
    0,
    0,
  ],
  [
    'Customer Support Specialist',
    'Worldwide (Remote)',
    'Answer customers by chat and email in a friendly tone, and write help articles.',
    0,
    0,
  ],
  [
    'Content Marketing Manager',
    'Worldwide (Remote)',
    'Plan our blog and newsletter, work with freelancers, and measure what people read.',
    0,
    0,
  ],
  [
    'Senior Product Designer',
    'Worldwide (Remote)',
    'Design flows in Figma with our product team, from research to polished screens.',
    0,
    0,
  ],
  [
    'Registered Nurse',
    'Addis Ababa, Ethiopia',
    'Care for patients in the surgical ward, in shifts. Licence required. 2 years of experience.',
    0,
    0,
  ],
  [
    'Executive Assistant',
    'Worldwide (Remote)',
    'Manage calendars, travel and expenses for two founders across time zones.',
    0,
    0,
  ],
  [
    'Enterprise Account Executive, Cloud',
    'EMEA (Remote)',
    'Sell our cloud platform to large companies. You know AWS and Azure buyers. 5 years of experience in software sales.',
    0,
    0,
  ],
  [
    'Recruiter, Engineering',
    'Worldwide (Remote)',
    'Hire software engineers: React, Node.js and Python roles. 3 years of experience in recruiting.',
    0,
    0,
  ],
  [
    'Driver',
    'Addis Ababa, Ethiopia',
    'Drive a company vehicle safely within the city and keep its log. 3 years of experience.',
    0,
    0,
  ],
  [
    'Civil Engineer',
    'Addis Ababa, Ethiopia',
    'Supervise road construction sites and check materials. 5 years of experience.',
    0,
    0,
  ],
  [
    'Technical Writer',
    'Worldwide (Remote)',
    'Document a REST API for developers; read TypeScript and Python examples. 2 years of experience.',
    0,
    0,
  ],
];

const jobs = ADS.map(([title, location, description]) =>
  normalizePosting({
    externalId: null,
    title,
    company: 'Acme',
    location,
    description: description + ABOUT,
    url: null,
    postedAt: null,
  }),
);

function judge(
  who: CandidateFacts,
  grade: 3 | 4,
  score: (
    c: CandidateFacts,
    j: (typeof jobs)[number],
  ) => { overallScore: number; recommendation: string },
) {
  const rows = jobs
    .map((job, i) => ({ title: job.title, grade: ADS[i]![grade], ...score(who, job) }))
    .sort((a, b) => b.overallScore - a.overallScore);
  const dcg = (g: number[]) =>
    g.slice(0, 10).reduce((s, x, i) => s + (2 ** x - 1) / Math.log2(i + 2), 0);
  return {
    ndcg10: dcg(rows.map((r) => r.grade)) / dcg(rows.map((r) => r.grade).sort((a, b) => b - a)),
    /** Jobs that are not for this person and would still open an application. */
    wrong: rows.filter((r) => r.grade === 0 && r.recommendation !== 'SKIP').map((r) => r.title),
    /** Jobs to apply to today that were skipped. */
    missed: rows.filter((r) => r.grade === 3 && r.recommendation === 'SKIP').map((r) => r.title),
    rows,
  };
}

const show = (rows: { title: string; grade: number; overallScore: number }[]) => {
  if (process.env['SHOW_RANKING'])
    process.stdout.write(
      `${rows.map((r) => `${r.overallScore}\tgrade ${r.grade}\t${r.title}`).join('\n')}\n`,
    );
};

describe('ranking on a judged set of postings', () => {
  it('puts an engineer’s jobs first and opens no application for other people’s work', () => {
    const r = judge(engineer, 3, scoreJob);
    show(r.rows);
    expect(r.ndcg10).toBeGreaterThan(0.95);
    expect(r.wrong).toEqual([]);
    expect(r.missed).toEqual([]);
  });

  it('does the same for an accountant, whose skills no list of technologies knows', () => {
    const r = judge(accountant, 4, scoreJob);
    show(r.rows);
    expect(r.ndcg10).toBeGreaterThan(0.95);
    expect(r.wrong).toEqual([]);
    expect(r.missed).toEqual([]);
  });
});

describe('what is read from a posting', () => {
  it('names the kind of work in a title, whatever way it is written', () => {
    expect(fieldsOf('Full-Stack Engineer')).toContain('software');
    expect(fieldsOf('Fullstack developer')).toContain('software');
    expect(fieldsOf('Site Reliability Engineer')).toContain('platform');
    expect(fieldsOf('Sales Engineer, Cloud')).toEqual(['sales']);
    expect(fieldsOf('Security Guard')).toEqual(['hospitality and trades']);
    expect(fieldsOf('Chief Happiness Person')).toEqual([]);
  });

  it('compares a title with the roles someone is after, and says nothing when there are none', () => {
    expect(roleFit([], 'Backend Engineer')).toBeNull();
    expect(roleFit(['Backend Engineer'], 'Senior Backend Engineer, Ledger')).toMatchObject({
      score: 100,
      reason: 'The title fits a role you are after: Backend Engineer',
    });
    expect(roleFit(['Nurse'], 'Backend Engineer')!.score).toBe(0);
    expect(roleFit(['Backend Engineer'], 'Wizard of Light')!.score).toBe(35);
  });

  it('finds the person’s own skills, and does not take everyday words for technologies', () => {
    const skills = ['Odoo', 'Go', 'Express', 'OpenID Connect', 'C++', 'Bank reconciliation'];
    expect(skillsNamedIn('Odoo with OpenID-Connect, C++ and bank reconciliation', skills)).toEqual([
      'Odoo',
      'OpenID Connect',
      'C++',
      'Bank reconciliation',
    ]);
    expect(skillsNamedIn('Express your ideas and go further', skills)).toEqual([]);
    expect(skillsNamedIn('Go, Express and Redis', skills)).toEqual(['Go', 'Express']);
  });

  it('says where a remote job is limited to, only when the posting names a place the person is not in', () => {
    const limit = (location: string | null, places: string[], description = '') =>
      remoteLimit({ location, description }, places);
    expect(limit('USA (Remote)', ['Ethiopia'])).toBe('USA');
    expect(limit('Kenya, Ethiopia (Remote)', ['Ethiopia'])).toBeNull();
    expect(limit('Africa (Remote)', ['Ethiopia'])).toBeNull();
    expect(limit('EMEA (Remote)', ['Ethiopia'])).toBeNull();
    expect(limit('South Africa (Remote)', ['Ethiopia'])).toBe('South Africa');
    expect(limit('Worldwide (Remote)', ['Ethiopia'])).toBeNull();
    expect(limit('USA (Remote)', ['Remote'])).toBeNull(); // the person gave no place
    expect(limit(null, ['Ethiopia'], 'Applicants must be based in the US.')).toBe('US');
    expect(limit(null, ['Ethiopia'], 'Our customers live in the US.')).toBeNull();
  });

  it('reads the years asked for, not the age of the company', () => {
    expect(yearsAsked('3-5 years of experience with Node')).toBe(3);
    expect(yearsAsked('5+ years of professional experience, 2 years of experience with AWS')).toBe(
      5,
    );
    expect(yearsAsked('Experience: 4 years')).toBe(4);
    expect(yearsAsked('We have 12 years of experience in retail')).toBeNull();
    expect(yearsAsked('A small team')).toBeNull();
  });

  it('does not compare pay in another currency, and says so', () => {
    const job = jobs[0]!;
    const paid = { ...job, salaryMin: 10_000, salaryMax: 12_000 };
    expect(scoreJob(engineer, { ...paid, salaryCurrency: 'USD' }).salaryScore).toBe(0);
    const euros = scoreJob(engineer, { ...paid, salaryCurrency: 'EUR' });
    expect(euros.salaryScore).toBe(70);
    expect(euros.reasons).toContain('Pay is in EUR, so it is not compared with yours');
  });
});
