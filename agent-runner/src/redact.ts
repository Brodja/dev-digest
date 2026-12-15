/** Env vars that hold credentials in CI. Their values never leave the process. */
const SECRET_ENV_KEYS = ['OPENROUTER_API_KEY', 'GITHUB_TOKEN'] as const;

/** Shorter fragments are not secrets and would blank out ordinary words. */
const MIN_FRAGMENT_LENGTH = 8;

/**
 * Replace secret values in a text that is about to be logged or returned.
 *
 * Needed because error texts come from outside: `fetch` rejects a token with a
 * line break in it with `Headers.append: "Bearer <token>" is an invalid header
 * value`, and an upstream API may echo the key it was sent. Each whitespace-free
 * fragment is replaced on its own, so a multi-line secret is covered even when
 * the text escapes or drops the line break.
 */
export function redactSecrets(text: string, env: Record<string, string | undefined>): string {
  return SECRET_ENV_KEYS.flatMap((key) => (env[key] ?? '').split(/\s+/))
    .filter((fragment) => fragment.length >= MIN_FRAGMENT_LENGTH)
    .reduce((out, fragment) => out.replaceAll(fragment, '***'), text);
}
