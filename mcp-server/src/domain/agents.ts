import type { AgentListItem } from '@devdigest/shared';
import { MAX_DESCRIPTION, truncate } from './constants.js';

export interface AgentView {
  id: string;
  name: string;
  enabled: boolean;
  model: string;
  description: string;
  skills: number;
}

export interface AgentsView {
  agents: AgentView[];
}

/** No system prompt; `skills` is the skill count, not the names. */
export function formatAgents(agents: readonly AgentListItem[]): AgentsView {
  return {
    agents: agents.map((a) => ({
      id: a.id,
      name: a.name,
      enabled: a.enabled,
      model: a.model,
      description: truncate(a.description, MAX_DESCRIPTION),
      skills: a.skill_count,
    })),
  };
}
