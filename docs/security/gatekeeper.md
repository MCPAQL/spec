# Security Model: Gatekeeper Specification

**Version:** 1.0.0-draft
**Status:** Draft
**Last Updated:** 2026-12-29

## Abstract

This document specifies an optional security model for MCP-AQL adapters, providing multi-layer access control, confirmation requirements, and audit capabilities.

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Security Layers](#2-security-layers)
3. [Permission Model](#3-permission-model)
4. [Confirmation System](#4-confirmation-system)
5. [Audit Logging](#5-audit-logging)
6. [Implementation Requirements](#6-implementation-requirements)
7. [Autonomy Evaluator Integration](#7-autonomy-evaluator-integration)
8. [Local High-Privilege MCP Servers](#8-local-high-privilege-mcp-servers)

---

## 1. Introduction

### 1.1 Purpose

A security layer (called "Gatekeeper" in this specification) provides centralized security enforcement for MCP-AQL operations, ensuring:

- **Authorization** - Operations are permitted for the caller
- **Safety classification** - Operations categorized by risk
- **Confirmation gates** - Destructive operations require acknowledgment
- **Audit trail** - Security-relevant events are logged

### 1.2 Status

The Gatekeeper is an **optional** feature. All adapters exposing semantic endpoints MUST enforce [endpoint binding](../versions/v1.0.0-draft.md#62-operation-routing), even without a Gatekeeper.

Servers that meet the [supervised execution requirements](../versions/v1.0.0-draft.md#1033-supervised-execution) can publish `safety.gatekeeper_profiles` in the `org.mcpaql/crude` settings of `server/discover`. Each identifier names a documented set of rules already in force across the listed groups. For example, a `production` profile might deny publishing and require confirmation for deletion. A client cannot select a less restrictive profile through either form of [request metadata](../versions/v1.0.0-draft.md#235-session-identification).

### 1.3 Core Principle

> "LLM instructions are suggestions. Adapter policies are enforcement."

Security is enforced server-side by the adapter, not by client behavior. Clients cannot bypass security through endpoint selection or parameter manipulation.

### 1.4 Relationship to the Execution Safety Loop

The Gatekeeper can operate as a standalone security layer for individual operations, or as part of the [Execution Safety Loop](execution-safety-loop.md) — a continuous monitoring pattern where the LLM reports every intended action for safety evaluation. When deployed as a safety dongle (see [Section 2 of the Execution Safety Loop specification](execution-safety-loop.md#2-the-safety-dongle-deployment-model)), the Gatekeeper evaluates `nextActionHint` strings against configured policies, providing go/no-go directives for actions across all connected MCP servers.

---

## 2. Security Layers

### 2.1 Defense in Depth

```
┌────────────────────────────────────────────────────────┐
│                    REQUEST                             │
└────────────────────────┬───────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────┐
│  Layer 1: Route Validation                             │
│  - Operation exists?                                   │
│  - Correct semantic endpoint family?                   │
└────────────────────────┬───────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────┐
│  Layer 2: Safety Tier                                  │
│  - Endpoint permissions (readOnly, destructive)        │
└────────────────────────┬───────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────┐
│  Layer 3: Operation Policy                             │
│  - Per-operation access rules                          │
│  - Parameter-based restrictions                        │
└────────────────────────┬───────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────┐
│  Layer 4: Confirmation                                 │
│  - Explicit approval when required by policy           │
└────────────────────────┬───────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────┐
│                    EXECUTE                             │
└────────────────────────────────────────────────────────┘
```

### 2.2 Layer 1: Route Validation

Validates operation routing before any processing.

**Checks:**
- Operation name is recognized
- Operation is sent to its assigned family in semantic endpoint mode
- Required parameters are present

For example, the server MUST reject `create_user` on `mcp_aql_read` without executing it. It SHOULD return [`VALIDATION_ENDPOINT_MISMATCH`](../error-codes.md#414-validation_endpoint_mismatch).

### 2.3 Layer 2: Safety Tier

Applies endpoint-level safety classification.

**Endpoint Safety Matrix:**

| Endpoint | readOnly | destructive | Description |
|----------|----------|-------------|-------------|
| CREATE | false | false | Additive only |
| READ | true | false | No state changes |
| UPDATE | false | true | May overwrite data |
| DELETE | false | true | Removes data permanently |
| EXECUTE | false | true | May have external effects |

### 2.4 Layer 3: Operation Policy

Per-operation access control rules.

**Policy Structure:**
```typescript
interface OperationPolicy {
  operation: string;
  permission: Permission;
  conditions?: Condition[];
}

type Permission = 'allow' | 'deny' | 'confirm';
```

### 2.5 Layer 4: Confirmation

Final gate for operations that require explicit approval under the applicable policy.

---

## 3. Permission Model

### 3.1 Permission Types

| Permission | Behavior |
|------------|----------|
| `allow` | Operation proceeds without additional checks |
| `deny` | Operation rejected with error |
| `confirm` | Operation requires explicit confirmation |

### 3.2 Permission Resolution

When multiple policies apply, most restrictive wins:

```
deny > confirm > allow
```

For a matching `deny`, return [`PERMISSION_DENIED`](../error-codes.md#410-permission_denied) before invoking a handler, queuing work or contacting the upstream service. A confirmation token cannot override a denial. The [Safety Layer tests](../conformance-testing.md#38-safety-layer-tests) exercise conflicting rules for each declared profile.

---

## 4. Confirmation System

This section provides an overview of the confirmation system. For detailed token generation, validation, and lifecycle requirements, see the [Confirmation Token Specification](./confirmation-tokens.md).

### 4.1 Confirmation Request

When confirmation is required:

```javascript
{
  success: false,
  error: {
    code: "CONFIRMATION_REQUIRED",
    message: "This operation requires confirmation"
  },
  confirmation: {
    message: "Are you sure you want to delete user 'alice'? This cannot be undone.",
    token: "conf_abc123",
    expires_at: "2026-12-29T12:05:00Z"
  }
}
```

### 4.2 Confirming Operations

Client confirms by including the token:

```javascript
{
  operation: "delete_user",
  params: {
    user_id: "alice",
    _confirmation: "conf_abc123"
  }
}
```

### 4.3 Session-Scoped Confirmations

The Gatekeeper checks the [server-issued token](./confirmation-tokens.md#54-session-scoped-tokens) against the authenticated caller, authorization context, operation, parameters and expiry on each retry. An independent HTTP POST can redeem a valid token. Closing a bound stdio connection or legacy session invalidates confirmations scoped to it. A client-supplied session label cannot authorize a retry.

---

## 5. Audit Logging

### 5.1 Security Events

Adapters implementing security SHOULD log:

| Event | Logged Data |
|-------|-------------|
| `OPERATION_DENIED` | Operation, reason |
| `CONFIRMATION_REQUIRED` | Operation, token |
| `CONFIRMATION_GRANTED` | Operation, token |

### 5.2 Audit Log Format

```typescript
interface AuditEntry {
  timestamp: string;
  event: string;
  operation: string;
  endpoint: CRUDEndpoint;
  result: 'allowed' | 'denied' | 'confirmed';
  reason?: string;
}
```

---

## 6. Implementation Requirements

### 6.1 MUST Requirements

Adapters implementing security MUST:

1. Enforce endpoint routing validation
2. Apply safety tier classifications
3. Return proper error codes for security failures
4. Protect against parameter manipulation

### 6.2 SHOULD Requirements

Adapters implementing security SHOULD:

1. Implement confirmation system for destructive operations
2. Maintain audit logs
3. Support policy configuration

### 6.3 MAY Requirements

Adapters implementing security MAY:

1. Support authenticated callers with different permissions
2. Provide policy administration API
3. Implement rate limiting

---

## 7. Autonomy Evaluator Integration

When the Gatekeeper operates within the [Execution Safety Loop](execution-safety-loop.md), it integrates with the Autonomy Evaluator (Section 8.7 of the core spec) to provide continuous per-action safety evaluation:

### 7.1 Gatekeeper Blocks as Notifications

When the Gatekeeper requires confirmation during execution, the next `AutonomyDirective` carries a `permission_pending` notification. A bridge can relay that request to a human operator. An outright policy denial has no approval path. A [`deny` pattern on an intended action](../versions/v1.0.0-draft.md#872-evaluation-pipeline) also triggers an agent-level hard stop in enforcing mode.

### 7.2 Policy Evaluation for `nextActionHint`

In safety dongle deployments, the Gatekeeper's Layer 3 (Operation Policy) evaluates `nextActionHint` strings against configured patterns rather than operation names. The same deny/confirm/allow semantics apply, but the input is the LLM's stated intent rather than a formal operation identifier.

### 7.3 Confirmation Flow During Execution

When the Gatekeeper returns `CONFIRMATION_REQUIRED` during an execution safety loop:

1. The `AutonomyDirective` returns `continue: false` with a `permission_pending` notification
2. The agent (or its bridge) presents the confirmation request to a human operator
3. The human approves via `confirm_operation`
4. The next `record_execution_step` call clears the notification and evaluation continues

---

## 8. Local High-Privilege MCP Servers

This section applies when an adapter uses Gatekeeper to wrap a local, high-privilege MCP server. Reverse-engineering, instrumentation, and device-control servers such as REA can launch a target process, run scripts in it, or control an attached device.

### 8.1 Classify Operations by Effect

Adapters MUST use upstream effect flags for process launch, network access, filesystem mutation, and device or UI control when classifying operations. They MUST NOT infer safety from the verb in a tool name or from [MCP tool annotations](../mcp-integration.md#23-mcp-tool-annotations) such as `destructiveHint` alone. For example, a `get_trace` tool that launches the target belongs on EXECUTE.

In REA 6.5.0, only 31 of 207 tools set `destructiveHint` to `true`, while 82 launch processes and 58 access the network (#277).

Adapters SHOULD deny operations with missing or ambiguous effect flags until the deployment verifies their effects. When parameters affect classification, the adapter MUST evaluate the resolved values before dispatch.

### 8.2 Endpoint Permissions

Adapters MUST apply the following permissions by semantic category, including in single mode and alternate endpoint families. A [more restrictive policy](#32-permission-resolution) takes precedence.

| Semantic Category | Default Permission | Example |
|-------------------|--------------------|---------|
| READ without device or network access | `allow` | Inspect a saved trace |
| READ with device or network access | `confirm` | Query an attached device or fetch remote symbols |
| CREATE, UPDATE, DELETE | `confirm` | Create, overwrite, or remove a file |
| EXECUTE | `deny` until explicitly enabled, then `confirm` per invocation | Launch a target or drive its UI |

Enabling EXECUTE permits the adapter to request confirmation. The adapter MUST NOT reuse [session-scoped confirmation](#43-session-scoped-confirmations) or [batch approval](../operations.md#75-confirmation-gated-batch-operations) to authorize an EXECUTE invocation.

### 8.3 Preventing Shell Bypass

An adapter gates only calls through its own MCP interface. Even when the adapter launches the upstream with [`shell: false`](../adapter/element-type.md#56-stdio), an agent with a separate shell tool can invoke the upstream CLI directly.

The host MUST deny those invocations in the same Gatekeeper policy. It MUST also deny attempts by the agent to register the raw server, including direct edits to MCP client configuration files such as `.mcp.json` through shell or file tools.

These illustrative deny patterns use REA's package and executable names. Adjust them for the upstream and the host's pattern syntax.

```text
npx * rea-agents*
npx rea-agents*
bunx rea-agents*
pnpm dlx rea-agents*
rea *
node */rea-agents/scripts/rea.mjs*
claude mcp add * rea*
```

The host MUST check the actual executable, arguments, and configuration writes before allowing them. Matching an agent's [`nextActionHint`](#72-policy-evaluation-for-nextactionhint) alone cannot prevent a bypass. If the host cannot restrict shell access reliably, it SHOULD disable the shell tool for that agent.

### 8.4 Installation and Isolation

- Deployments MUST pin the upstream to an exact version or full commit ID at registration. They MUST NOT use `@latest`, version ranges, or floating tags.
- Operators SHOULD omit upstream skill files and agent instructions during installation. Before enabling any such files, operators MUST review them and remove directions to invoke the raw CLI, such as `npx <pkg>@latest`.
- Deployments SHOULD run the upstream in a disposable VM or container. Grant access only to the files, devices, and network destinations required for the task. The [local transport requirements](../plugin-contracts.md#43-local-transports) still apply.

### 8.5 Untrusted Target Output

Adapters and hosts MUST treat all target-derived output as untrusted data. Strings in a trace, file paths, and UI text can carry prompt injection. An instruction embedded in a trace MUST NOT trigger or authorize another tool call.

When chaining calls, validate the next operation's [parameters](../operations.md#54-parameter-validation) and apply its policy independently. Result references MUST NOT populate EXECUTE parameters, even if confirmation follows. Show the fully resolved parameters to the user before confirmation. See the proposed chaining safety rules in #276 and the [channel separation requirements](../versions/v1.0.0-draft.md#884-channel-separation-requirements) for out-of-band verification.

---

## References

- [MCP-AQL Specification](../versions/v1.0.0-draft.md)
- [CRUDE Pattern Specification](../crude-pattern.md)
- [Confirmation Token Specification](./confirmation-tokens.md)
- [Execution Safety Loop Specification](./execution-safety-loop.md)
- [Danger Levels Specification](../adapter/danger-levels.md)
- [Operations Guide](../operations.md)
- [#276 — Result-reference chaining and safety rules](https://github.com/MCPAQL/spec/issues/276)
- [#277 — Gating adapters over local high-privilege servers](https://github.com/MCPAQL/spec/issues/277)
