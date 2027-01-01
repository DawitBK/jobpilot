import { describe, expect, it } from 'vitest';
import { closedSite, readPasted } from './pasted.js';

describe('jobs read from pasted text', () => {
  it('reads each job of a LinkedIn alert: title, company, place, and a link with nothing personal in it', () => {
    const jobs = readPasted(`Hi Sam,
Your job alert for software engineer in Ethiopia
2 new jobs match your preferences.

Full Stack Engineer
Acme Ltd
Addis Ababa, Ethiopia
Actively recruiting
View job: https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=x%3D&midToken=AQ&otpToken=secret

---------------------------------------------------------
Backend Developer
Globex · Nairobi, Kenya (Remote)
View job: https://www.linkedin.com/comm/jobs/view/4099999999/?trackingId=y

See all jobs https://www.linkedin.com/comm/jobs/search?keywords=x
Unsubscribe: https://www.linkedin.com/comm/psettings/email-unsubscribe?token=z`);
    expect(jobs.map((j) => j.posting)).toEqual([
      expect.objectContaining({
        title: 'Full Stack Engineer',
        company: 'Acme Ltd',
        location: 'Addis Ababa, Ethiopia',
        url: 'https://www.linkedin.com/jobs/view/4012345678/',
      }),
      expect.objectContaining({
        title: 'Backend Developer',
        company: 'Globex',
        location: 'Nairobi, Kenya (Remote)',
        url: 'https://www.linkedin.com/jobs/view/4099999999/',
      }),
    ]);
  });

  it('keeps the part of an Indeed or Glassdoor address that names the job, and only that', () => {
    const [indeed, glassdoor] = readPasted(
      'Data Analyst\nInitech\nhttps://www.indeed.com/rc/clk/dl?jk=abc123&from=ja&tk=private\n\n' +
        'QA Engineer\nHooli\nhttps://www.glassdoor.com/partner/jobListing.htm?pos=1&jobListingId=77&uido=me',
    );
    expect(indeed!.posting!.url).toBe('https://www.indeed.com/rc/clk/dl?jk=abc123');
    expect(glassdoor!.posting!.url).toBe(
      'https://www.glassdoor.com/partner/jobListing.htm?jobListingId=77',
    );
  });

  it('a link with no words around it is reported unread, never filled in', () => {
    const jobs = readPasted(
      'https://www.linkedin.com/jobs/view/1\nNice one\n\nhttps://www.linkedin.com/jobs/view/2',
    );
    expect(jobs).toHaveLength(2);
    expect(jobs.every((j) => j.posting === null)).toBe(true);
  });

  it('reads "Title at Company" on one line, and lines set apart by empty ones', () => {
    expect(
      readPasted('Platform Engineer at Acme\nhttps://www.linkedin.com/jobs/view/5')[0]!.posting,
    ).toMatchObject({ title: 'Platform Engineer', company: 'Acme', location: null });
    expect(
      readPasted('SRE\n\nAcme\n\nBerlin\n\nhttps://www.linkedin.com/jobs/view/6')[0]!.posting,
    ).toMatchObject({ title: 'SRE', company: 'Acme', location: 'Berlin' });
  });

  it('a job linked twice in an email is one job', () => {
    const jobs = readPasted(
      'https://www.linkedin.com/jobs/view/8?a=1\nSRE\nAcme\nhttps://www.linkedin.com/jobs/view/8?a=1',
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.posting).toMatchObject({ title: 'SRE' });
  });

  it('knows the closed sites by their real host only', () => {
    expect(closedSite('https://et.linkedin.com/jobs/view/1')).toBe('LinkedIn');
    expect(closedSite('https://uk.indeed.com/viewjob?jk=1')).toBe('Indeed');
    expect(closedSite('https://www.glassdoor.co.uk/job-listing/x')).toBe('Glassdoor');
    expect(closedSite('https://www.bayt.com/en/jobs/x-1/')).toBe('Bayt');
    expect(closedSite('https://linkedin.com.example.org/jobs/view/1')).toBeNull();
    expect(closedSite('https://notbayt.com/')).toBeNull();
  });
});
