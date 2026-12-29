# Confirmation Token Specification

**Version:** 1.0.0-draft
**Status:** Draft
**Last Updated:** 2026-12-29

## Abstract

This document specifies the confirmation token mechanism used by MCP-AQL adapters to gate dangerous operations and quota continuations. Confirmation tokens provide a secure, time-limited method for clients to acknowledge and proceed with operations that require explicit consent.

---

## Table of Contents

1. [Overview](#1-overview)
2. [Token Format](#2-token-format)
3. [Token Generation](#3-token-generation)
4. [Token Validation](#4-token-validation)
5. [Token Lifecycle](#5-token-lifecycle)
6. [Security Considerations](#6-security-considerations)
7. [Implementation Requirements](#7-implementation-requirements)

---

## 1. Overview

### 1.1 Purpose

Confirmation tokens are server-issued handles for pending decisions. They bind a retry to the request presented for approval. Possession alone does not establish identity or prove human consent. They are used in two primary contexts:

- **Dangerous operation confirmation** - Operations requiring explicit consent due to their danger level (see [Dangerous Operation Classification](../adapter/danger-levels.md))
- **Quota continuation** - Proceeding past soft quota limits (see [Rate Limiting Specification](../adapter/rate-limiting.md))

The optional [supervised execution declaration](../versions/v1.0.0-draft.md#1033-supervised-execution) in `server/discover` includes `safety.confirmation_tokens: "single_use"`. This strengthens the default below for covered operations. A client can discover that guarantee without seeing a token. Neither discovery nor the introspection flag `confirmation: true` proves consent.

### 1.2 Design Principles

1. **Single-use by default** - Tokens SHOULD be consumed upon successful use
2. **Time-bounded** - Tokens MUST have an expiration time
3. **Scope-bound** - Tokens are tied to the authenticated caller, authorization context, operation and parameters
4. **Tamper-resistant** - Tokens cannot be forged or modified by clients
5. **Auditable** - Token issuance and redemption are logged

### 1.3 Token Flow

```
Client Request
      │
      ▼
┌─────────────────┐
│ Gatekeeper      │
│ (confirmation   │
│  required)      │
└────────┬────────┘
         │
         ▼
┌─────────────────┐     Token + Expiry
│ Issue Token     │─────────────────────► Client
└─────────────────┘

Client Retry (with token)
      │
      ▼
┌─────────────────┐
│ Validate Token  │
│ (scope, expiry, │
│  single-use)    │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Execute         │
│ Operation       │
└─────────────────┘
```

---

## 2. Token Format

### 2.1 Token Structure

Tokens are opaque strings with a prefix indicating their purpose. Examples use shortened identifiers for readability. Generated tokens MUST meet the [entropy requirements](#31-entropy-requirements).

| Prefix | Purpose | Example |
|--------|---------|---------|
| `conf_` | Dangerous operation confirmation | `conf_a1b2c3d4e5f6g7h8` |
| `quota_continue_` | Quota pause continuation | `quota_continue_def456` |

### 2.2 Token Syntax

```
token = prefix "_" identifier
prefix = "conf" | "quota_continue"
identifier = 1*64(ALPHA / DIGIT / "_" / "-")
```

**Constraints:**
- Total token length: 8-80 characters
- Identifier: URL-safe characters only (alphanumeric, underscore, hyphen)
- Case-sensitive

### 2.3 Token Payload (Internal)

While tokens are opaque to clients, implementations SHOULD encode or reference:

```typescript
interface TokenPayload {
  /** Token identifier - the full token string including prefix (e.g., 'conf_abc123xyz789') */
  id: string;

  /** Purpose of the token */
  type: 'confirmation' | 'quota_continue';

  /** Operation this token gates */
  operation: string;

  /** Hash of bound parameters (prevents parameter tampering) */
  params_hash: string;

  /** Adapter that issued the token */
  adapter_name: string;

  /** Trusted identity and authorization scope of the original request */
  caller_id: string;
  authorization_context: string;

  /** Server-side references when confirming a monitored action */
  execution_id?: string;
  action_id?: string;

  /** Issuance timestamp (ISO 8601) */
  issued_at: string;

  /** Expiration timestamp (ISO 8601) */
  expires_at: string;

  /** Whether token has been used */
  consumed: boolean;

  /** Additional context for audit */
  context?: {
    danger_level?: string;
    quota_metric?: string;
    reasons?: string[];
  };
}
```

---

## 3. Token Generation

### 3.1 Entropy Requirements

Token identifiers MUST be generated with sufficient entropy to prevent guessing:

| Requirement | Specification |
|-------------|---------------|
| Minimum entropy | 128 bits |
| Recommended | 256 bits |
| Source | Cryptographically secure random number generator (CSPRNG) |

**Acceptable generation methods:**
- `crypto.randomBytes(16).toString('hex')` (Node.js)
- `secrets.token_hex(16)` (Python)

**Unacceptable methods:**
- Sequential counters
- Timestamps alone
- `Math.random()` or similar non-cryptographic PRNGs

### 3.2 Scope Binding

The adapter MUST cryptographically bind the token to its purpose, issuing adapter, authenticated caller, authorization context, operation, effective parameters and finite expiry. For a monitored action, include the execution and pending action in the binding. Use a cryptographically random lookup key for a protected server-side record or authenticate the complete payload as described in [Section 6.2](#62-token-tampering).

Resolve parameters and defaults before binding them. Exclude the confirmation token itself and unrelated transport metadata such as the JSON-RPC request ID. Include all arguments that affect the operation, including resource identifiers and flags such as `force` or `recursive`. The parameter hash MUST cover their canonical representation. Implementations SHOULD use SHA-256 or stronger.

```javascript
const token = {
  id: generateTokenId(),
  type: "confirmation",
  adapter_name: adapter.name,
  caller_id: principal.id,
  authorization_context: authorizationScope(principal),
  operation: "delete_repo",
  params_hash: sha256(canonicalize({ owner: "acme", repo: "widgets" })),
  issued_at: now.toISOString(),
  expires_at: new Date(now.getTime() + 300_000).toISOString(),
  consumed: false
};
tokenStore.insert(token);
```

### 3.3 Token Response Format

When issuing a confirmation token:

```json
{
  "success": false,
  "error": {
    "code": "CONFIRMATION_REQUIRED",
    "message": "This operation requires confirmation",
    "details": {
      "operation": "delete_repo",
      "danger_level": "destructive",
      "reasons": [
        "Permanently removes repository and all contents",
        "Cannot be recovered after grace period"
      ],
      "confirmation_message": "Delete repository 'acme/widgets'? This cannot be undone.",
      "confirmation_token": "conf_a1b2c3d4e5f6g7h8",
      "expires_at": "2026-01-28T12:05:00Z"
    }
  }
}
```

---

## 4. Token Validation

### 4.1 Validation Checks

Token validation MUST perform all of the following checks:

| Check | Error Code | Description |
|-------|------------|-------------|
| Token valid | `TOKEN_INVALID` | Unknown, revoked or invalid token |
| Not expired | `TOKEN_EXPIRED` | Current time at or after `expires_at` |
| Not consumed | `TOKEN_ALREADY_USED` | Token already redeemed |
| Caller and authorization context match | `TOKEN_SCOPE_MISMATCH` | Different principal, tenant or authorization scope |
| Purpose and context match | `TOKEN_SCOPE_MISMATCH` | Different token purpose, execution or pending action |
| Operation matches | `TOKEN_SCOPE_MISMATCH` | Token issued for different operation |
| Parameters match | `TOKEN_SCOPE_MISMATCH` | Effective parameters changed |
| Adapter matches | `TOKEN_SCOPE_MISMATCH` | Token issued by different adapter |

### 4.2 Validation Response (Failure)

```json
{
  "success": false,
  "error": {
    "code": "TOKEN_EXPIRED",
    "message": "Confirmation token has expired",
    "details": {
      "token": "conf_a1b2c3d4e5f6g7h8",
      "expired_at": "2026-01-28T12:05:00Z",
      "current_time": "2026-01-28T12:07:30Z"
    }
  }
}
```

### 4.3 Parameter Hash Verification

For a direct retry, derive the principal from authentication on the new request and repeat authorization before redemption. This example checks a server-side record against the resolved request inside the [redemption transaction](#52-single-use-enforcement).

```javascript
function validateToken(stored, request, principal) {
  if (!stored || stored.revoked) return { valid: false, code: 'TOKEN_INVALID' };

  if (stored.adapter_name !== adapter.name ||
      stored.type !== request.purpose ||
      stored.caller_id !== principal.id ||
      stored.authorization_context !== authorizationScope(principal) ||
      stored.execution_id !== request.execution_id ||
      stored.action_id !== request.action_id ||
      stored.operation !== request.operation) {
    return { valid: false, code: 'TOKEN_SCOPE_MISMATCH' };
  }

  // Recompute and compare parameter hash
  const currentHash = sha256(canonicalize(request.effectiveParams));
  if (stored.params_hash !== currentHash) {
    return { valid: false, code: 'TOKEN_SCOPE_MISMATCH' };
  }

  const expiryResult = checkTokenExpiry(stored);
  if (!expiryResult.valid) {
    return expiryResult;
  }

  // Check consumption
  if (stored.consumed) {
    return { valid: false, code: 'TOKEN_ALREADY_USED' };
  }

  return { valid: true };
}
```

---

## 5. Token Lifecycle

### 5.1 Expiration

Token expiration MUST be enforced:

| Context | Default TTL | Maximum TTL |
|---------|-------------|-------------|
| Dangerous operation (destructive/dangerous - levels 2-3) | 5 minutes | 15 minutes |
| Dangerous operation (forbidden - level 4) | 2 minutes | 5 minutes |
| Quota continuation | 5 minutes | 10 minutes |

Danger level values reference the danger level enum from [Dangerous Operation Classification](../adapter/danger-levels.md): safe (0), reversible (1), destructive (2), dangerous (3), forbidden (4).

**Expiration is a MUST requirement:**
- Tokens without expiration MUST be rejected
- Expired tokens MUST NOT be accepted under any circumstances
- Implementations MAY budget for clock skew at issuance within the maximum TTL

**Clock skew tolerance configurability:**

Implementations SHOULD allow operators to configure the clock skew tolerance value:

| Setting | Default | Range | Notes |
|---------|---------|-------|-------|
| `clock_skew_tolerance_seconds` | 30 | 0-300 | 0 disables tolerance (strictest mode) |

**Configuration guidance:**
- The default of 30 seconds accommodates typical NTP-synchronized systems
- Environments with known clock synchronization issues (e.g., air-gapped systems, certain IoT deployments) MAY need higher values
- Security-sensitive deployments MAY reduce this to 0-5 seconds
- Values above 60 seconds SHOULD trigger a warning in logs, as they significantly increase the window for replay attacks (see [Section 6.1](#61-replay-attack-prevention))

**Deployment environment recommendations:**

| Environment | Recommended Value | Rationale |
|-------------|-------------------|-----------|
| Typical (NTP-synced) | 30s (default) | Accommodates normal clock drift |
| Air-gapped systems | 60-120s | May have significant clock sync drift |
| IoT / embedded | 60-120s | Often lack reliable NTP access |
| High-security | 0-5s | Minimize replay attack window |
| Zero-trust | 0s | Strict timing, requires synchronized clocks |

**Example configuration:**
```javascript
const tokenConfig = {
  // Default: 30 seconds
  clock_skew_tolerance_seconds: 30,

  // Strict mode for high-security environments
  // clock_skew_tolerance_seconds: 5,

  // Relaxed mode for environments with clock sync issues
  // clock_skew_tolerance_seconds: 120,
};
```

**Enforcing the deadline**

Include any allowance in the bound `expires_at` at issuance, capped at the maximum TTL. Every worker enforces the same deadline. A retry never extends it.

```javascript
function checkTokenExpiry(stored) {
  const deadline = Date.parse(stored.expires_at);
  if (!Number.isFinite(deadline) || Date.now() >= deadline) {
    return { valid: false, code: 'TOKEN_EXPIRED' };
  }

  return { valid: true };
}
```

### 5.2 Single-Use Enforcement

Tokens SHOULD be single-use by default. The adapter MUST check and record redemption atomically before dispatch, even when two HTTP workers receive concurrent retries. The following example uses a transaction that locks the token record until commit.

```javascript
function redeemToken(tokenId, request, principal) {
  return tokenStore.transaction(tx => {
    const token = tx.getForUpdate(tokenId);
    const result = validateToken(token, request, principal);
    if (!result.valid) return result;
    tx.update({ ...token, consumed: true, consumed_at: new Date().toISOString() });
    return result;
  });
}
```

For supervised operations covered by `safety`, single use is REQUIRED. A second redemption within the original scope and lifetime MUST fail with `TOKEN_ALREADY_USED` without another dispatch. The [Safety Layer tests](../conformance-testing.md#38-safety-layer-tests) check caller and authorization context separately and use an unspent token for the expiry test.

Outside that guarantee, **multi-use tokens** MAY be supported for specific scenarios:
- Session-scoped confirmations (see Section 5.4)
- Batch operations with the same parameters

### 5.3 Revocation

Tokens MAY be revoked before expiration:

**Automatic revocation triggers:**
- End of the [application context](../versions/v1.0.0-draft.md#232-session-boundaries) to which the token is scoped
- User logout
- Adapter configuration change
- Security event detection

**Manual revocation:**
```javascript
{
  operation: "introspect",
  params: {
    query: "revoke_token",
    token: "conf_a1b2c3d4e5f6g7h8"
  }
}
```

### 5.4 Session-Scoped Tokens

The server-issued confirmation token is itself a [cross-call handle](../versions/v1.0.0-draft.md#233-session-scoped-state). On every transport the adapter MUST [cryptographically bind](#32-scope-binding) it to the authenticated caller, authorization context, operation, effective parameters and [finite TTL](#51-expiration). Validation MUST NOT rely on an MCP handshake, transport session ID, TCP connection or client-supplied `_meta` as proof of any binding.

For example, the client can receive the [Section 3.3](#33-token-response-format) response on one HTTP POST and, after approval, retry on another connection. Supply the original arguments and token using the adapter's documented parameter, such as `confirmation_token` below or [Gatekeeper's `_confirmation`](./gatekeeper.md#42-confirming-operations).

```json
{
  "operation": "delete_repo",
  "params": {
    "owner": "acme",
    "repo": "widgets",
    "confirmation_token": "conf_a1b2c3d4e5f6g7h8"
  }
}
```

The adapter MUST check the authenticated caller and current authorization context on the retry. For [`confirm_operation`](../versions/v1.0.0-draft.md#873-agent-notification-system), validate the original binding against the pending request and separately verify the human approver's identity and authority. The agent cannot approve its own request.

An adapter MAY further limit a token to one application context. It MUST invalidate such a token when that context ends, including on termination of a bound stdio connection or legacy session. Ending an individual stateless HTTP request has no such effect. If multi-use is explicitly enabled, enforce a finite use count atomically and require the same binding and original deadline on every use.

### 5.5 Storage Requirements

| Requirement | Specification |
|-------------|---------------|
| Persistence | At minimum, in-memory with TTL eviction |
| Cleanup | Expired tokens SHOULD be purged within 1 hour |
| Capacity | SHOULD support at least 1000 active tokens per adapter |

---

## 6. Security Considerations

### 6.1 Replay Attack Prevention

Tokens MUST NOT be replayable:

1. **Single-use enforcement** - Default behavior prevents replay
2. **Scope binding** - Token only valid for the original caller, authorization context, operation and parameters
3. **Time limits** - Short TTL reduces replay window
4. **Application context binding** - Optional additional limit on lifetime

Authenticated payloads still require shared redemption state to enforce single-use or bounded use across workers.

### 6.2 Token Tampering

Tokens MUST be tamper-resistant:

**Server-side storage (RECOMMENDED):**
- Token ID is a random lookup key
- All payload data stored server-side
- Client cannot modify scope or expiration

**Signed tokens (ALTERNATIVE):**
- If tokens encode payload, use HMAC-SHA256 or similar
- Signature covers all payload fields
- Signature key MUST NOT be exposed to clients

### 6.3 Information Disclosure

Token responses SHOULD limit information disclosure:

**DO:**
- Provide confirmation message explaining the action
- Include expiration time
- List reasons for confirmation requirement

**DO NOT:**
- Include internal system details in token
- Expose parameter values in error messages for failed validation
- Return different errors for "token not found" vs "token invalid"

### 6.4 Audit Requirements

All token operations MUST be logged:

```typescript
interface TokenAuditEntry {
  timestamp: string;
  event: 'TOKEN_ISSUED' | 'TOKEN_VALIDATED' | 'TOKEN_REJECTED' | 'TOKEN_REVOKED';
  token_id: string;
  operation: string;
  adapter_name: string;
  outcome: 'success' | 'failure';
  failure_reason?: string;
  client_context?: {
    session_id?: string;
    user_id?: string;
  };
}
```

### 6.5 Rate Limiting Token Requests

Implementations SHOULD rate limit token-related operations to prevent abuse:

- Token issuance: Limit repeated CONFIRMATION_REQUIRED responses
- Token validation: Limit failed validation attempts
- Token revocation: Limit revocation requests

---

## 7. Implementation Requirements

### 7.1 MUST Requirements

Implementations using confirmation tokens MUST:

1. Generate tokens with at least 128 bits of entropy from a cryptographically secure random source
2. Enforce expiration times on all tokens
3. Cryptographically bind tokens to the [full request scope and expiry](#32-scope-binding) and check current authorization on redemption
4. Reject tokens that fail any validation check
5. Log token issuance and redemption events
6. Return appropriate error codes for token failures

### 7.2 SHOULD Requirements

Implementations using confirmation tokens SHOULD:

1. Use single-use tokens by default
2. Store token state server-side (not in the token itself)
3. Purge expired tokens within 1 hour
4. Support token revocation
5. Rate limit token-related operations

### 7.3 MAY Requirements

Implementations using confirmation tokens MAY:

1. Support session-scoped tokens for improved UX
2. Support multi-use tokens for batch scenarios
3. Implement signed tokens for stateless validation
4. Provide introspection queries for token status

---

## References

- [Dangerous Operation Classification](../adapter/danger-levels.md) - Confirmation flows for danger levels
- [Rate Limiting Specification](../adapter/rate-limiting.md) - Quota continuation tokens
- [Security Model: Gatekeeper](./gatekeeper.md) - Overall security architecture
- [Error Codes Specification](../error-codes.md) - Error code registry
