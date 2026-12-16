export const FIXED_TRIGGERS = ["pull_request:opened", "pull_request:synchronize"] as const;
export const REOPENED_TRIGGER = "pull_request:reopened";

/** Identifiers, not messages. */
export const SECRETS = ["OPENROUTER_API_KEY", "GITHUB_TOKEN"] as const;

export const POST_AS_KEYS = {
  github_review: "githubReview",
  pr_comment: "prComment",
  none: "none",
} as const;
