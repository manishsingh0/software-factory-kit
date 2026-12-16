# Failures

The lead writes this file and reads it at the start of each change.

An entry exists only when a failure changed a rule. A failure from code or an agent action gets a guardrail first: a hook, a test, a lint rule or a deny rule. Add a written rule only when no guardrail can stop the failure, and say why in the last cell. Newest first.

| Date | What went wrong | Root cause | Rule or guardrail added |
|---|---|---|---|
