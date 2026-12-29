# ADR-008: EXECUTE and MCP Tasks Interoperability

**Status:** Proposed
**Date:** 2026-12-29

## Context

A client that understands [MCP Tasks](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md) can follow a long-running tool call without learning an adapter's status and cancellation operations. The server already decides when an [EXECUTE](ADR-001-crude-pattern.md) operation starts and ends. It can also decide whether to return a task handle.

The two lifetimes can differ. A successful `execute_agent` call ends as soon as the driver receives its `execution_id`. The monitored execution still has every step ahead of it. Delaying that result until the execution finishes would prevent the first `record_execution_step`. Treating a task update as approval would also let the executing agent answer its own confirmation request.

## Decision

Keep EXECUTE as the primary interface. Adopt the [optional bridge in §10.3.4](../versions/v1.0.0-draft.md#1034-mcp-tasks-bridge) for calls whose result can wait for one execution attempt to finish. The driver retains the native handle, reports steps and follows every `AutonomyDirective`. A generic Tasks client can observe the same work with `tasks/get` and request `abort_execution` with `tasks/cancel`. The adapter makes one decision about cancellation and records the same audit and handoff information whichever interface initiated it.

### Human review

Use [`working` with a short explanation](../versions/v1.0.0-draft.md#846-mcp-tasks-state-mapping) while the host seeks a human decision. MCP `input_required` would invite a client to answer through `tasks/update`. This bridge has no such inputs. The operator uses the [native confirmation or verification channel](../security/execution-safety-loop.md#35-supervision-during-task-polling). If the host cannot deliver the required handle, directive or review prompt independently, keep the ordinary tool response.

### Caller isolation

[MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) removed blocking `tasks/result` in favor of polling with inline results. It also removed `tasks/list`. As [SEP-2663 explains](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2663-tasks-extension.md#motivation), without a protocol session a server cannot infer which unrelated tasks belong together. Even a list of IDs could disclose another caller's work.

Use the same boundary as [caller-bound handles](../versions/v1.0.0-draft.md#232-session-boundaries) and [confirmation tokens](../security/confirmation-tokens.md#32-scope-binding). Resolve one server-issued ID under the original caller and authorization context on every request. A task ID identifies an attempt. A confirmation additionally binds the exact operation, effective arguments and pending action to a separately authorized decision. Knowing an ID, sharing an HTTP connection or forwarding a task during handoff satisfies none of those approval checks.

## Consequences

- Generic clients can poll for the original [tool result](ADR-006-discriminated-responses.md) and request cancellation. Existing clients keep the same tools, safety checks and operation results.
- The adapter must retain a durable, expiring association across HTTP workers. A retry needs a fresh task ID so a delayed cancellation cannot target the new attempt.
- A Tasks-only client can display a pause but cannot resolve it. Monitored work still needs an MCP-AQL driver and an independent review path.
- Clients must retain their own task IDs. The bridge offers no enumeration or recovery by agent name.

## References

- [MCP Integration §1.8 — Example exchange](../mcp-integration.md#18-mcp-tasks-bridge)
- [MCP-AQL §10.3.3 — Supervised execution](../versions/v1.0.0-draft.md#1033-supervised-execution)
- [GitHub Issue #271](https://github.com/MCPAQL/spec/issues/271)
