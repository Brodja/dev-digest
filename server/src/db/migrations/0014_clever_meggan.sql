CREATE TABLE "agent_context_docs" (
	"agent_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "agent_context_docs_agent_id_position_pk" PRIMARY KEY("agent_id","position"),
	CONSTRAINT "agent_context_docs_agent_id_path_unique" UNIQUE("agent_id","path")
);
--> statement-breakpoint
ALTER TABLE "agent_context_docs" ADD CONSTRAINT "agent_context_docs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;