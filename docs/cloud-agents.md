# Cloud coding agents (template maintainers)

This page is for SourceMedium's maintainers of this template. To set up a cloud
agent for your own app, see [managed.md](managed.md#cloud-agents).

Run `python3 scripts/agent_env.py bootstrap observer --dry-run` to inspect
setup, then repeat without `--dry-run`. `.agent-env.json` owns bootstrap and
checks, and `.agent-operations.json` owns server-side operations. Use a
published Observer or Operator environment with dedicated federated
credentials, never user ADC, service-account keys or production env files, and
never a generic staff or operator token in an Observer.
`python3 scripts/agent_env.py check observer --live` (or `operator`) proves live
access; local readiness alone does not.

`python3 scripts/agent_env.py catalog` lists the actions. Only an Operator
submits one, and only when the task authorizes it. Reuse the printed request ID
when inspecting or repeating an uncertain submission, and never bypass the owning
component's release evidence or confirmation rules.
