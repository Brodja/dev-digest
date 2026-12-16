CREATE TABLE "ci_workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repo_id" uuid NOT NULL,
	"github_run_id" bigint NOT NULL,
	"run_attempt" integer NOT NULL,
	"finished" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ci_installations" ADD COLUMN "workflow_seen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "workflow_run_id" uuid;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "agent_run_id" uuid;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "agent" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "verdict" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "commit_sha" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "runner_version" text;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD COLUMN "agent_version" integer;--> statement-breakpoint
ALTER TABLE "ci_workflow_runs" ADD CONSTRAINT "ci_workflow_runs_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ci_workflow_runs_repo_run_uq" ON "ci_workflow_runs" USING btree ("repo_id","github_run_id");--> statement-breakpoint
ALTER TABLE "ci_runs" ADD CONSTRAINT "ci_runs_workflow_run_id_ci_workflow_runs_id_fk" FOREIGN KEY ("workflow_run_id") REFERENCES "public"."ci_workflow_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ci_runs" ADD CONSTRAINT "ci_runs_agent_run_id_agent_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ci_runs_workflow_run_slug_uq" ON "ci_runs" USING btree ("workflow_run_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "ci_runs_workflow_run_no_slug_uq" ON "ci_runs" USING btree ("workflow_run_id") WHERE "ci_runs"."slug" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ci_runs_agent_run_uq" ON "ci_runs" USING btree ("agent_run_id");--> statement-breakpoint
CREATE INDEX "ci_runs_agent_ran_at_idx" ON "ci_runs" USING btree ("agent_id","ran_at");