-- The currency a posting's pay is in, when it says so: figures in different currencies must not be compared.
ALTER TABLE "jobs" ADD COLUMN "salary_currency" text;
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_salary_currency" CHECK ("salary_currency" is null or "salary_currency" ~ '^[A-Z]{3}$');
--> statement-breakpoint

-- EthioJobs no longer embeds its listing in the page the old settings read. Sources added from the catalog are moved
-- to the site's own list of job pages, and are tried again at once. The door is the one the scheduler uses (0008).
SELECT set_config('app.dispatcher', 'on', true);
--> statement-breakpoint
UPDATE "job_sources" SET
  "type" = 'STRUCTURED_DATA',
  "preset_id" = 'ethiojobs',
  "config" = '{"url":"https://ethiojobs.net/sitemap-jobs.xml","mode":"sitemap","pathContains":"/job/","companyName":"EthioJobs","maxPages":"60"}'::jsonb,
  "next_run_at" = NULL,
  "consecutive_failures" = 0,
  "version" = "version" + 1
WHERE "type" = 'JSON_API' AND "config"->>'url' = 'https://ethiojobs.net/jobs';
--> statement-breakpoint
SELECT set_config('app.dispatcher', '', true);
