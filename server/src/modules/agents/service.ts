import type { Container } from '../../platform/container.js';
import type {
  Agent,
  AgentContextList,
  AgentListItem,
  AgentSkillLink,
  AgentVersion,
  CiFailOn,
  ModelInfo,
  Provider,
  ReviewStrategy,
} from '@devdigest/shared';
import { ValidationError } from '../../platform/errors.js';
import { AgentsRepository, type SkillLinkInput } from './repository.js';
import { inheritedDocs } from '../_shared/context-lists.js';
import { toAgentDto, toAgentListItemDto, toAgentVersionDto } from './helpers.js';

/**
 * A2 — agents service. Business logic for the Agents tab + Agent Editor.
 * Provider/model selection uses the LLM adapter's dynamic model list.
 *
 * An Agent = provider + model + system_prompt + linked skills + output_schema +
 * enabled. Config changes are versioned via `agent_versions` (repository).
 */

// Re-exported for backwards compatibility; implementation lives in ./helpers.
export { toAgentDto } from './helpers.js';

export interface CreateAgentInput {
  name: string;
  description?: string;
  provider: Provider;
  model: string;
  system_prompt: string;
  output_schema?: unknown;
  strategy?: ReviewStrategy;
  ci_fail_on?: CiFailOn;
  repo_intel?: boolean;
  enabled?: boolean;
}

export interface UpdateAgentInput {
  name?: string;
  description?: string;
  provider?: Provider;
  model?: string;
  system_prompt?: string;
  output_schema?: unknown;
  strategy?: ReviewStrategy;
  ci_fail_on?: CiFailOn;
  repo_intel?: boolean;
  enabled?: boolean;
}

export class AgentsService {
  private repo: AgentsRepository;

  constructor(private container: Container) {
    this.repo = new AgentsRepository(container.db);
  }

  /** Every agent of the workspace with its skill count (one query, no N+1). */
  async list(workspaceId: string): Promise<AgentListItem[]> {
    const rows = await this.repo.listWithSkillCounts(workspaceId);
    return rows.map((r) => toAgentListItemDto(r.agent, r.skillCount));
  }

  async get(workspaceId: string, id: string): Promise<Agent | undefined> {
    const row = await this.repo.getById(workspaceId, id);
    return row ? toAgentDto(row) : undefined;
  }

  /** Delete an agent (and its versions/skill-links, via cascade). */
  async delete(workspaceId: string, id: string): Promise<boolean> {
    return this.repo.deleteById(workspaceId, id);
  }

  async create(workspaceId: string, input: CreateAgentInput, userId?: string): Promise<Agent> {
    const row = await this.repo.insert({
      workspaceId,
      name: input.name,
      description: input.description,
      provider: input.provider,
      model: input.model,
      systemPrompt: input.system_prompt,
      outputSchema: input.output_schema,
      ...(input.strategy !== undefined ? { strategy: input.strategy } : {}),
      ...(input.ci_fail_on !== undefined ? { ciFailOn: input.ci_fail_on } : {}),
      ...(input.repo_intel !== undefined ? { repoIntel: input.repo_intel } : {}),
      enabled: input.enabled,
      createdBy: userId ?? null,
    });
    return toAgentDto(row);
  }

  async update(
    workspaceId: string,
    id: string,
    patch: UpdateAgentInput,
  ): Promise<Agent | undefined> {
    const row = await this.repo.update(workspaceId, id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
      ...(patch.model !== undefined ? { model: patch.model } : {}),
      ...(patch.system_prompt !== undefined ? { systemPrompt: patch.system_prompt } : {}),
      ...(patch.output_schema !== undefined ? { outputSchema: patch.output_schema } : {}),
      ...(patch.strategy !== undefined ? { strategy: patch.strategy } : {}),
      ...(patch.ci_fail_on !== undefined ? { ciFailOn: patch.ci_fail_on } : {}),
      ...(patch.repo_intel !== undefined ? { repoIntel: patch.repo_intel } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    });
    return row ? toAgentDto(row) : undefined;
  }

  /**
   * Config history for an agent, newest version first. Workspace-scoped: returns
   * undefined when the agent isn't in this workspace (the route maps that to 404)
   * so version snapshots can't be read across tenants.
   */
  async listVersions(workspaceId: string, agentId: string): Promise<AgentVersion[] | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    const rows = await this.repo.listVersions(agentId);
    return rows.map(toAgentVersionDto);
  }

  /**
   * A single config snapshot for an agent. Returns undefined when the agent isn't
   * in this workspace OR that version was never recorded (route → 404).
   */
  async getVersion(
    workspaceId: string,
    agentId: string,
    version: number,
  ): Promise<AgentVersion | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    const row = await this.repo.getVersion(agentId, version);
    return row ? toAgentVersionDto(row) : undefined;
  }

  /** Linked skills for an agent as AgentSkillLink[] (ordered, with the per-agent switch). */
  async skillLinks(agentId: string): Promise<AgentSkillLink[]> {
    const links = await this.repo.linkedSkills(agentId);
    return links.map((l) => ({
      agent_id: agentId,
      skill_id: l.skill.id,
      order: l.order,
      enabled: l.enabled,
    }));
  }

  /**
   * PUT /agents/:id/skills — replace the agent's whole skill set; array order =
   * prompt order. 422 on a duplicate id or a skill outside the agent's
   * workspace (the agent exists, the input is invalid). undefined → 404.
   */
  async replaceSkills(
    workspaceId: string,
    agentId: string,
    links: SkillLinkInput[],
  ): Promise<AgentSkillLink[] | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    await this.assertSkillsUsable(
      workspaceId,
      links.map((l) => l.skillId),
    );
    await this.repo.replaceSkillLinks(agentId, links);
    return this.skillLinks(agentId);
  }

  /**
   * Legacy POST { skill_ids } — set / reorder by ids. Goes through the same
   * replace path and KEEPS each existing link's enabled flag (new links on).
   */
  async setSkills(
    workspaceId: string,
    agentId: string,
    skillIds: string[],
  ): Promise<AgentSkillLink[] | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    const enabledById = new Map(
      (await this.repo.linkedSkills(agentId)).map((l) => [l.skill.id, l.enabled]),
    );
    return this.replaceSkills(
      workspaceId,
      agentId,
      skillIds.map((skillId) => ({ skillId, enabled: enabledById.get(skillId) ?? true })),
    );
  }

  /** Link a single skill (append or set order) — additive to existing links. */
  async linkSkill(
    workspaceId: string,
    agentId: string,
    skillId: string,
    order?: number,
  ): Promise<AgentSkillLink[] | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    await this.assertSkillsUsable(workspaceId, [skillId]);
    const existing = await this.repo.linkedSkills(agentId);
    const resolvedOrder = order ?? existing.length;
    await this.repo.linkSkill(agentId, skillId, resolvedOrder);
    return this.skillLinks(agentId);
  }

  /** 422 unless every id is unique and belongs to a skill of this workspace. */
  private async contextList(workspaceId: string, agentId: string): Promise<AgentContextList> {
    const paths = await this.repo.contextPaths(agentId);
    const links = await this.repo.enabledSkillLinks(agentId);
    const docs = await this.container.skillsRepo.activeContextDocs(
      workspaceId,
      links.map((l) => l.skillId),
    );
    return {
      agent_id: agentId,
      paths,
      inherited: inheritedDocs(paths, links, docs),
      budget_tokens: this.container.config.contextBudgetTokens,
    };
  }

  /** GET /agents/:id/context — the agent's own document list. undefined → 404. */
  async getContext(workspaceId: string, agentId: string): Promise<AgentContextList | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    return this.contextList(workspaceId, agentId);
  }

  /** PUT /agents/:id/context — replace the whole ordered list; no version bump. undefined → 404. */
  async replaceContext(
    workspaceId: string,
    agentId: string,
    paths: string[],
  ): Promise<AgentContextList | undefined> {
    const agent = await this.repo.getById(workspaceId, agentId);
    if (!agent) return undefined;
    await this.repo.replaceContextPaths(agentId, paths);
    return this.contextList(workspaceId, agentId);
  }

  private async assertSkillsUsable(workspaceId: string, skillIds: string[]): Promise<void> {
    const duplicates = [...new Set(skillIds.filter((id, i) => skillIds.indexOf(id) !== i))];
    if (duplicates.length > 0) {
      throw new ValidationError('A skill can be linked only once', { duplicate_skill_ids: duplicates });
    }
    const known = new Set(await this.repo.skillIdsInWorkspace(workspaceId, skillIds));
    const unknown = skillIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new ValidationError('Unknown skill for this workspace', { unknown_skill_ids: unknown });
    }
  }

  /**
   * Dynamic model list from the provider adapter's /models. Degrades gracefully
   * to [] if the provider key is not configured (the editor still renders).
   */
  async listModels(provider: Provider): Promise<ModelInfo[]> {
    try {
      const llm = await this.container.llm(provider);
      return await llm.listModels();
    } catch {
      return [];
    }
  }
}
