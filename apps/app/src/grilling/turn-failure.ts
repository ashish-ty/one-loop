/** The provider's error as a Harness streams it, e.g. "API Error: 403 Key limit exceeded …". */
const PROVIDER_ERROR = /API Error: [^\n]+/;
/** What a Harness says when the provider refused the request (a 401 or 403). */
const AUTH_FAILED = /authentication required|authentication_failed|invalid api key/i;

/**
 * The note for a failed Grilling turn. Harnesses often boil a provider's refusal down to
 * "Authentication required"; the provider's own words, when streamed, say what's actually wrong.
 */
export function turnFailure(error: string, streamed: string): string {
  const provider = PROVIDER_ERROR.exec(streamed)?.[0];
  if (provider) return `Grilling's turn failed: ${provider.trim()}`;
  if (AUTH_FAILED.test(error)) {
    return `Grilling's turn failed: ${error.replace(/\.?$/, ".")} The model provider refused the request: its key may be wrong or revoked, or past its credit or spending limit. An Admin can check it in Admin → Harnesses and models.`;
  }
  return `Grilling's turn failed: ${error}`;
}
