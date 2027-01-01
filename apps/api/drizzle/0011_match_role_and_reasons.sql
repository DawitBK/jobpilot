-- Matching rules-2: how near a job's title is to the roles a person is after, and the reasons behind a score.
-- Scores saved before this keep their own version and stay as they were until a rescore.
ALTER TABLE "job_matches" ADD COLUMN "role_score" numeric(5, 2);
--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN "reasons" text[] DEFAULT '{}' NOT NULL;
