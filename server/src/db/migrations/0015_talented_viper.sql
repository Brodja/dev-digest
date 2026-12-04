CREATE TABLE "skill_context_docs" (
	"skill_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "skill_context_docs_skill_id_position_pk" PRIMARY KEY("skill_id","position"),
	CONSTRAINT "skill_context_docs_skill_id_path_unique" UNIQUE("skill_id","path")
);
--> statement-breakpoint
ALTER TABLE "skill_context_docs" ADD CONSTRAINT "skill_context_docs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;