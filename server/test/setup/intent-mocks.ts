import { MockGitHubClient, MockLLMProvider, MockWebFetchClient } from '../../src/adapters/mocks.js';
import type { IntentClassification } from '../../src/modules/intent/prompt.js';

/**
 * Review runs classify the PR intent first (default model: openrouter). A test that
 * starts a run passes these mocks so that step never reaches a provider, GitHub or the web.
 */
export const INTENT_FIXTURE: IntentClassification = {
  intent: 'Add rate limiting to the payments API.',
  in_scope: ['rate limiting'],
  out_of_scope: [],
  confidence: 'medium',
  missing_context: [],
};

export function intentMocks() {
  return {
    openrouter: new MockLLMProvider('openrouter', { structuredBySchema: { pr_intent: INTENT_FIXTURE } }),
    github: new MockGitHubClient(),
    web: new MockWebFetchClient(),
  };
}
