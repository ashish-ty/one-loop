# The model proxy meters the provider's own charge, which outranks the Harness's estimate

ADR 0004 took cost from the Harness's cumulative ACP `usage_update`. Claude Code works that figure out from its own Claude price list, so for any other model, such as `deepseek/deepseek-v4-flash` on OpenRouter, it is many times the real charge: a Grilling session showed $2.68 where OpenRouter charged about $0.15, hit its cap far too early, and Claude Code's native `maxBudgetUsd` refused turns on the same inflated figure. OpenRouter reports what each response cost as `usage.cost` in USD, on its Anthropic-style and OpenAI-style endpoints, streamed or not, with no opt-in. So the model proxy (ADR 0019) now reads that field as the response streams through, without slowing it, and adds it to the token owner's cost under a `proxy` entry in its `sessionCosts`. Once a Run or Conversation has a metered charge, that is its cost of record and the Harness's figures are kept but no longer counted; a provider that reports no cost (Anthropic itself, for instance) leaves the Harness's figure in force. Claude Code's native budget is passed only for Claude models, where its estimate is right; for other models it would stop turns early, and one-loop's own cap, with the proxy refusing the token, still holds.

## Considered Options

- **Price tokens from OpenRouter's public model list:** no response parsing, but OpenRouter routes to providers that charge more than the list price (a live call was billed at $0.14/M input against a listed $0.091/M), so it would undercount.
- **Ask OpenRouter's generation endpoint after each response:** exact, but an extra call per response, and the figure arrives late.
- **Let an Admin set prices per model:** works for any provider, but one more thing to keep up to date, and still an estimate.

## Consequences

- Cost now arrives on two paths, the Harness's `usage_update` and the proxy's meter, and both go through the same serialized update that checks the cap or the cost Stop rule.
- Spend recorded before this change stays as the Harness estimated it, until the Run or Conversation carries on: from its first metered response, its cost is only what was metered, so the earlier estimate stops counting. Metering only from the upgrade on undercounts that work's true total; that was preferred to carrying an inflated estimate into a cap that the real charges would then be measured against.
- A Run or Conversation on a non-Claude model has no native budget backstop in Claude Code; its caps rest on one-loop's cancel and the proxy's token refusal.
