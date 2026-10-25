# Loops are straight lines with repeating steps, not kinds or graphs

The reference product has three Loop kinds (Pipeline, Until done, Watch). We dropped the kind field. Every Loop is a straight line of steps. A step, or a run of adjacent steps, can repeat in passes until its Proof passes, bounded by stop rules. Steps can be skipped only by deterministic conditions on inputs or earlier outputs. A different path is a different Loop, reached by a hand-off. This keeps the no-code builder simple and Runs predictable, and lets a Loop repeat only the part that needs it (Implement + Verify, not Plan).

## Considered Options

- **Pipeline / Until done kinds:** Until done repeats the whole Loop each pass, so Plan re-runs needlessly, or the Loop has to be split.
- **Full graph:** the most expressive, but the builder becomes a flowchart editor and Runs get hard to predict.
- **Watch kind:** v1 has no git-host event triggers, so it adds nothing beyond a webhook Trigger.
