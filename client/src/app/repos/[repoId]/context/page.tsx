/* Project Context — /repos/:repoId/context (specs/2026-12-03-project-context.md):
   the specs, docs and insights found in the repo's clone, with a Markdown preview. */
"use client";

import { useParams } from "next/navigation";
import { ProjectContextView } from "./_components/ProjectContextView";

export default function ProjectContextPage() {
  const { repoId } = useParams<{ repoId: string }>();
  return <ProjectContextView repoId={repoId} />;
}
