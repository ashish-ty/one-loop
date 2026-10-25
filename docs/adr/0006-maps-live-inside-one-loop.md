# Maps live inside one-loop, not as git-host issues

A Map and its Tickets are one-loop records, with blocking, the frontier, and claims handled by one-loop itself. They are not GitHub or GitLab issues. The obvious alternative was to reuse the git host's issue tracker, the way this repo's own planning map does. We didn't, for two reasons. First, one-loop treats GitHub and GitLab the same, and the two trackers differ: GitLab's free tier has no blocking links, for example, so Maps would behave differently by host. Second, a Map's Tickets drive one-loop's own behaviour: Grilling sessions, research Runs, Inbox items, and Briefs. Keeping them in one-loop's database makes the Map a native part of the product, not a sync target.

## Considered Options

- **Git-host issues:** visible where developers already look, but it needs two provider implementations with uneven features, and one-loop state would depend on an external tracker.
- **one-loop records mirrored out to issues:** the best of both, but more v1 work and sync edge cases. Mirroring can be added later without changing this decision.

## Consequences

- Maps are visible only in one-loop's UI in v1.
