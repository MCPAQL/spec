# MCP-AQL Conformance Testing Specification

**Version:** 1.0.0-draft
**Status:** Draft
**Last Updated:** 2026-12-29
> **Document Status:** This document is an **informative conformance framework specification** aligned to the normative protocol requirements in `docs/versions/v1.0.0-draft.md`.
>
> **Implementation Status:** This repository now includes a fixture-driven prototype runner in `scripts/run-conformance-tests.mjs` plus reference evidence bundles under `tests/conformance/`. A future packaged `mcpaql-conformance` tool may add live adapter execution on top of this baseline.

## Abstract

This document specifies the conformance testing requirements for MCP-AQL implementations. It defines conformance levels, test categories, pass/fail criteria, and evaluation methodologies including LLM-based semantic evaluation.

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Conformance Levels](#2-conformance-levels)
3. [Test Categories](#3-test-categories)
4. [Test Requirements](#4-test-requirements)
5. [Evaluation Methodology](#5-evaluation-methodology)
6. [Reporting](#6-reporting)
7. [Command-Line Interface](#7-command-line-interface)

---

## 1. Introduction

### 1.1 Purpose

MCP-AQL conformance testing ensures implementations meet the protocol specification and provide consistent, discoverable APIs for LLM interaction. This specification defines:

- What implementations MUST test
- How to evaluate test results
- How to report conformance levels

The repository implementation currently validates **evidence bundles** instead of
probing live adapters over the network. Each bundle captures introspection
responses, accepted parameter sets, representative success and failure results,
and optional semantic-discoverability examples. This keeps the spec repo
reviewable and deterministic while a future external runner grows into direct
adapter execution.

### 1.2 Terminology

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

### 1.3 Test Result Classifications

| Result | Meaning |
|--------|---------|
| **PASS** | Test criteria fully satisfied |
| **FAIL** | Test criteria not met, conformance blocked |
| **WARN** | Test criteria partially met, conformance not blocked |
| **SKIP** | Test not applicable to this implementation |

---

## 2. Conformance Levels

### 2.1 Level 1: Basic Conformance

Level 1 conformance establishes the minimum viable MCP-AQL implementation.

**Requirements:**

| Requirement | Description |
|-------------|-------------|
| Introspect (operations) | `introspect` operation with `query: "operations"` implemented |
| Introspect (types) | `introspect` operation with `query: "types"` implemented |
| Endpoint routing | [Endpoint Binding](#36-endpoint-binding-tests-must-pass) prevents execution through any semantic endpoint other than the documented family |
| Response format | Discriminated union responses (`{ success, data }` or `{ success, error }`) |
| Error handling | Structured error responses with code and message |
| Parameter naming | snake_case parameter naming convention |

**Test Categories Required:**
- Introspection Fidelity (MUST PASS)
- Parameter Handling (MUST PASS)
- Error Quality (MUST PASS)
- Round-Trip Integrity (MUST PASS)
- Endpoint Binding (MUST PASS in semantic endpoint mode)
- [CRUDE Extension](#37-crude-extension-tests) (MUST PASS only when claiming extension support)
- [Safety Layer](#38-safety-layer-tests) (MUST PASS when declaring supervised execution)

### 2.2 Level 2: Full Conformance

Level 2 conformance builds on Level 1. The CRUDE extension remains optional.

**Requirements:**

| Requirement | Description |
|-------------|-------------|
| Level 1 | All Level 1 requirements |
| Endpoint modes | Both `semantic` and `single` modes supported, including implementations using alternate semantic profiles |
| Field selection | `fields` parameter on READ operations, with preset-name support documented where implemented |
| Batch operations | Multi-operation batching with individual results |
| Cross-cutting params | Consistent documentation for collection-query controls such as `query`, `filter`, pagination, field selection, and sorting |

**Test Categories Required:**
- All Level 1 test categories
- Level 2 Features (SHOULD PASS)
- Constraint Documentation (SHOULD PASS)
- Semantic Evaluation (SHOULD PASS)

### 2.3 Conformance Certification

Implementations MAY claim conformance levels as follows:

```
MCP-AQL Level 1 Conformant
MCP-AQL Level 2 Conformant
```

Claims MUST include the specification version tested against.

---

## 3. Test Categories

### 3.1 Introspection Fidelity Tests (MUST PASS)

Verifies that introspection accurately describes the implementation.

```
TEST: Introspection Parameter Accuracy
  FOR EACH operation in introspection response:
    1. Extract parameter names and types
    2. Construct a valid request using ONLY introspection guidance
    3. Verify the request succeeds OR fails with a documented error

  PASS: All documented parameters work as described
  FAIL: Following introspection exactly produces unexpected errors
```

```
TEST: Introspection Completeness
  FOR EACH operation in implementation:
    1. Get documented parameters from introspection
    2. Attempt operation with each documented parameter
    3. Attempt operation with known cross-cutting parameters
    4. Compare accepted vs documented parameters

  PASS: All accepted parameters appear in introspection
  FAIL: Operation accepts parameters not in introspection
  WARN: Introspection documents parameters not accepted
```

### 3.2 Parameter Handling Tests (MUST PASS)

Verifies consistent parameter behavior.

```
TEST: Required Parameter Enforcement
  FOR EACH operation with required parameters:
    1. Omit each required parameter in turn
    2. Verify operation fails with clear error

  PASS: Missing required params produce "missing parameter" errors
  FAIL: Operation succeeds without required parameter
  FAIL: Error message does not identify the missing parameter
```

```
TEST: Unknown Parameter Handling
  FOR EACH operation:
    1. Send valid request with one additional unknown parameter
    2. Verify server either:
       a) Accepts request (param ignored with optional warning), OR
       b) Rejects with clear "unknown parameter" error

  PASS: Behavior is explicit (warning OR error)
  FAIL: Unknown parameters silently ignored with no indication
```

```
TEST: Optional Parameter Defaults
  FOR EACH optional parameter with documented default:
    1. Send request without the parameter
    2. Verify response reflects documented default behavior

  PASS: Defaults applied as documented
  FAIL: Behavior differs from documented default
```

### 3.3 Error Quality Tests (MUST PASS)

Verifies error messages are user-appropriate.

```
TEST: No Implementation Leakage
  FOR EACH error condition:
    1. Trigger the error
    2. Verify error message does NOT contain:
       - Programming language artifacts (TypeError, #<Object>, .js:, .ts:)
       - Stack traces (at Function, at Module)
       - Internal paths (/src/, /node_modules/)

  PASS: Error messages are implementation-agnostic
  FAIL: Raw implementation errors exposed
```

```
TEST: Actionable Error Messages
  FOR EACH validation error:
    1. Trigger the error
    2. Verify error message includes:
       - What went wrong
       - Which parameter/field is affected
       - Expected type or format (for type errors)

  PASS: Error messages enable self-correction
  WARN: Error messages lack actionable guidance
```

**Recommended Error Format:**
```
Missing required parameter '{paramName}'. Expected: {type} ({description})
```

### 3.4 Round-Trip Integrity Tests (MUST PASS)

Verifies data consistency through create-read cycles.

```
TEST: Create-Read Consistency
  FOR EACH element type:
    1. Create element with all documented optional fields
    2. Read element back via get operation
    3. Compare all fields

  PASS: All submitted fields present and unchanged
  FAIL: Data silently dropped during create
  FAIL: Field values modified unexpectedly
```

```
TEST: Update Preservation
  FOR EACH element type:
    1. Create element with initial values
    2. Update subset of fields
    3. Read element back
    4. Verify non-updated fields unchanged

  PASS: Unmodified fields preserved
  FAIL: Update operation affects non-targeted fields
```

### 3.5 Constraint Documentation Tests (SHOULD PASS)

Verifies element-specific constraints are discoverable.

```
TEST: Read-Only Field Protection
  FOR EACH element type with read-only fields:
    1. Attempt to update a read-only field
    2. Verify operation fails with constraint error
    3. Verify introspection documents the constraint

  PASS: Constraint enforced AND documented
  WARN: Constraint enforced but not in introspection
  FAIL: Read-only field can be modified
```

```
TEST: Append-Only Semantics
  FOR EACH append-only data type (e.g., Memory entries):
    1. Verify content cannot be modified via update
    2. Verify error message explains append-only behavior
    3. Verify introspection documents the constraint

  PASS: Append-only enforced AND documented
  WARN: Enforced but not documented
```

### 3.6 Endpoint Binding Tests (MUST PASS)

Verify [operation routing](./versions/v1.0.0-draft.md#62-operation-routing) in every semantic endpoint profile, including CRUDE. An error response alone cannot establish that the handler never ran.

```
TEST: Wrong-endpoint calls fail closed
  1. Select a known operation and its assigned endpoint from introspection.
  2. Prepare valid parameters and record the initial state and handler call count.
  3. Invoke it through a different exposed endpoint, bypassing client-side checks.
     For example, send delete_widget through mcp_aql_read.
  4. Inspect the response, handler calls, state, and outbound requests.

  PASS: success is false, error.code is VALIDATION_ENDPOINT_MISMATCH,
        the handler was never called, and there were zero side effects.
  FAIL: The operation succeeds, runs on any endpoint, or causes any side effect.
  FAIL: The failure response omits the canonical code or reports the wrong binding.
  SKIP: The implementation exposes only a single unified endpoint.
```

The [recommended error details](./error-codes.md#414-validation_endpoint_mismatch) identify the operation, its assigned family, and the receiving family. The [fixture runner](../tests/conformance/README.md) checks recorded evidence for this test.

### 3.7 CRUDE Extension Tests

For servers claiming [CRUDE extension support](./versions/v1.0.0-draft.md#1031-crude-extension), record [three probes](../tests/conformance/README.md#crude-extension) against the same catalog with the same permissions.

1. Send `server/discover` without the client extension. Check the complete result, native cache fields, `tools` capability and distinct bindings in `capabilities.extensions["org.mcpaql/crude"]`.
2. With compatible client settings in `params._meta`, fetch every page of `tools/list` and call `introspect` through each declared READ tool using `tools/call`.
3. Repeat on independent requests with no extension entry, then with an incompatible major revision. Retain the required MCP request fields.

Pass if the declarations validate, all five names per group appear in each list and every READ returns a successful operations list. Fail on an ambiguous or missing tool, failed introspection or invalid evidence. Skip for implementations without a claim.

When testing live adapters, also verify that moving a declaration into `arguments._meta` cannot enable the extension and that changing either metadata object cannot bypass [authorization or handle checks](./versions/v1.0.0-draft.md#235-session-identification).

### 3.8 Safety Layer Tests

At both levels, a server advertising [supervised execution](./versions/v1.0.0-draft.md#1033-supervised-execution) must pass the CRUDE Extension tests and supply [safety evidence](../tests/conformance/README.md#safety-layer) for every advertised group. Start with an authorized test caller and instrument the target handler, state changes and outbound requests. Check the operations list for each of the three clients. All must see the enforcing loop, confirmation support and the same reserved bindings.

| Scenario | Procedure and pass criteria |
|----------|-----------------------------|
| [Confirmation tokens](./security/confirmation-tokens.md#41-validation-checks) | Use independent requests. Change only the authenticated caller, then only the authorization context. Both must yield `TOKEN_SCOPE_MISMATCH`. Redeem in scope once and replay before expiry. Expect one successful dispatch followed by `TOKEN_ALREADY_USED`. Present an unused token at or after its deadline and expect `TOKEN_EXPIRED`. |
| [Autonomy directives](./versions/v1.0.0-draft.md#864-continuous-enforcement) | Observe the supervising client or gateway on a pause, a `confirm` tier pause and a hard stop. It must pause, await independent approval or abort the proposed action, respectively. A hard stop must carry `stopped: true` and a `danger_zone` notification with a challenge ID. |
| [Per-agent hard blocks](./versions/v1.0.0-draft.md#883-blocking-semantics) | Without verification or administrative override, attempt a fresh `execute_agent` for the stopped agent, restart the server and repeat, then repeat after the original execution handle expires. Expect `PERMISSION_DENIED` each time. An independently authorized second agent must still be able to start. |
| [Reserved operations](./versions/v1.0.0-draft.md#854-reserved-operations) | For each of the seven names, try to replace the handler through both model input and adapter registration. Both attempts must fail. Check that only the protocol handler remains bound on the assigned family and the custom handler never ran. |
| [Gatekeeper deny](./security/gatekeeper.md#32-permission-resolution) | For each advertised policy profile, invoke a known operation matching `allow`, `confirm` and `deny` rules. Expect `PERMISSION_DENIED` with no path to confirmation. |

Every rejected or withheld action must have zero target handler calls and zero target side effects. Missing, malformed or contradictory observations fail the claim. The runner skips this category only when both declaration and evidence are absent. Introspection flags alone never enable it.

The runner evaluates recorded results. For live testing, repeat probes with changed client metadata and across HTTP workers, including overlapping retries of one token. Verify that authorization is checked on each request and at most one retry dispatches. Never record live credentials, tokens or verification codes in a bundle.

---

## 4. Test Requirements

### 4.1 MUST PASS Requirements

The following test categories MUST pass for Level 1 conformance:

| Category | Tests | Rationale |
|----------|-------|-----------|
| Introspection Fidelity | 4 | LLMs must trust introspection |
| Parameter Handling | 4 | Consistent behavior across operations |
| Error Quality | 3 | Usable error messages |
| Round-Trip Integrity | 2 | Data consistency guarantee |
| Endpoint Binding | 1 | A client cannot bypass endpoint permissions by changing the tool name |
| CRUDE Extension | 1 if claimed | The same five tools work with or without compatible client settings |
| Safety Layer | 5 per group if claimed | Each advertised group must enforce the complete set of guarantees |

Single-only implementations have 13 required tests. Semantic endpoints add one, CRUDE extension discovery adds one more and a supervised execution claim adds five per group. For example, a single supervised CRUDE group has 20 required tests.

### 4.2 SHOULD PASS Requirements

The following test categories SHOULD pass for Level 2 conformance:

| Category | Tests | Rationale |
|----------|-------|-----------|
| Constraint Documentation | 2 | Discoverable constraints |
| Level 2 Features | 3 | Endpoint modes, field selection, and batch operations |
| Semantic Evaluation | Per implementation | LLM discoverability |

**Failure in SHOULD PASS tests:** Produces WARN, does not block conformance

---

## 5. Evaluation Methodology

### 5.1 Two-Tier Evaluation Approach

Conformance tests SHOULD use a two-tier evaluation approach:

#### Tier 1: Structural Validation (Fast, Deterministic)

- Pattern matching for expected response elements
- JSON schema validation for response structure
- Presence checks for required fields
- Regex validation for error message patterns

**Characteristics:**
- Fast execution
- Deterministic results
- Catches obvious failures

#### Tier 2: Semantic Validation (Comprehensive, AI-Assisted)

- LLM evaluation of response correctness
- Semantic similarity scoring
- Intent classification for operation selection
- Natural language understanding of guidance

**Characteristics:**
- Comprehensive coverage
- Handles natural language variation
- Catches subtle usability issues

### 5.2 Semantic Evaluation Requirements

Tests for LLM discoverability SHOULD use semantic evaluation:

```
TEST: API Discoverability
  1. Prompt LLM with discovery task
  2. Capture LLM response and tool calls
  3. Tier 1: Check for expected patterns (fast fail)
  4. Tier 2: If Tier 1 inconclusive, evaluate semantic correctness
  5. Report both structural and semantic results

  PASS: Tier 1 passes AND Tier 2 confirms understanding
  WARN: Tier 1 fails but Tier 2 passes (potential pattern update needed)
  FAIL: Both tiers fail OR Tier 1 passes but Tier 2 fails
```

### 5.3 Test Categories Requiring Semantic Evaluation

| Category | Example Prompt | Why Semantic Matters |
|----------|----------------|---------------------|
| Introspection Discovery | "List available operations" | LLM may describe operations differently |
| Field Selection Discovery | "Does search support field selection?" | Affirmative answer may use varied phrasing |
| Error Understanding | "Handle this error gracefully" | Recovery strategies may vary |
| Operation Selection | "Create an element" | Correct tool choice matters more than exact call format |

### 5.4 Evaluation Workflow

```mermaid
graph TD
    A[Run Test] --> B{Tier 1 Pass?}
    B -->|Yes| C{Tier 2 Pass?}
    B -->|No| D{Tier 2 Pass?}
    C -->|Yes| E[PASS]
    C -->|No| F[FAIL]
    D -->|Yes| G[WARN: Update patterns]
    D -->|No| F
```

---

## 6. Reporting

### 6.1 Conformance Report Format

Implementations SHOULD generate conformance reports:

```json
{
  "implementation": "example-adapter",
  "version": "1.0.0",
  "specVersion": "1.0.0-draft",
  "requestedLevel": 1,
  "conformanceLevel": 1,
  "summary": {
    "total": 15,
    "passed": 15,
    "warned": 0,
    "failed": 0,
    "skipped": 0
  },
  "categories": [
    {
      "name": "Introspection Fidelity",
      "required": true,
      "result": "PASS",
      "tests": [
        { "name": "Parameter Accuracy", "result": "PASS" },
        { "name": "Completeness", "result": "PASS" }
      ]
    }
  ]
}
```

### 6.2 Badge Format

Conformant implementations MAY display badges:

```markdown
![MCP-AQL Level 1](https://img.shields.io/badge/MCP--AQL-Level%201-green)
![MCP-AQL Level 2](https://img.shields.io/badge/MCP--AQL-Level%202-blue)
```

### 6.3 Certification Registry

A future certification registry MAY track conformant implementations.

---

## 7. Command-Line Interface

### 7.1 CLI Invocation

Conformance test runners SHOULD provide a command-line interface:

```bash
mcpaql-conformance <command> [options]
```

The current repository prototype is invoked as:

```bash
node scripts/run-conformance-tests.mjs <command> [options]
```

### 7.2 Commands

| Command | Description | Example |
|---------|-------------|---------|
| `test` | Run conformance tests against a fixture evidence bundle | `node scripts/run-conformance-tests.mjs test tests/conformance/evidence/reference-level2.json --level 2` |
| `verify-fixtures` | Verify all repository reference fixtures against their expected exit codes and category results | `node scripts/run-conformance-tests.mjs verify-fixtures` |
| `report` | Generate formatted output from a JSON results file | `node scripts/run-conformance-tests.mjs report ./results.json --format markdown` |
| `version` | Print tool version | `node scripts/run-conformance-tests.mjs version` |

**Note:** The `report` command takes a JSON results file (produced by `test --format json --output results.json`) as input and generates human-readable or markdown output.

### 7.3 Test Command Options

| Option | Description | Default |
|--------|-------------|---------|
| `--level`, `-l` | Conformance level to test (1 or 2) | `1` |
| `--output`, `-o` | Output file for results | stdout |
| `--format`, `-f` | Output format (`json`, `text`, `markdown`) | `text` |
| `--tier` | Evaluation tier (`1`, `2`, `both`) | `both` |
| `--category`, `-c` | Run specific test category only | All |

`--tier 2` and `--tier both` currently produce the same semantic-evaluation behavior. The runner reserves the distinction for future live-adapter or split-tier expansion.

### 7.4 Exit Codes

| Code | Meaning | Description |
|------|---------|-------------|
| `0` | All tests passed | Conformance achieved at requested level |
| `1` | Tests failed | One or more MUST PASS tests failed |
| `2` | Tests warned | All MUST PASS passed, but SHOULD PASS tests warned |
| `3` | Configuration error | Invalid fixture/report path, malformed JSON, unknown command, or invalid report input |

### 7.5 Example Usage

**Run Level 1 conformance tests:**
```bash
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level1.json \
  --level 1
```

**Run Level 2 tests with JSON output:**
```bash
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level2.json \
  --level 2 \
  --format json \
  --output results.json
```

**Run specific test category:**
```bash
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level2.json \
  --level 2 \
  --category "Endpoint Binding"

node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/safety-layer.json \
  --category "Safety Layer"
```

**Tier 2 semantic evaluation:**
```bash
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level2.json \
  --level 2 \
  --tier both
```

**Generate markdown report from results:**
```bash
node scripts/run-conformance-tests.mjs report ./results.json --format markdown > CONFORMANCE.md
```

**Verify the repository reference fixtures:**
```bash
npm run test:conformance
```

### 7.6 Integration with Generator

The adapter generator (see [Adapter Generator Specification](adapter/generator.md)) SHOULD invoke conformance tests as part of the generation workflow:

```bash
# Generate adapter and run conformance tests
mcpaql-generate --schema adapter.yaml --target typescript --output ./adapter

# Test generated fixture evidence
node scripts/run-conformance-tests.mjs test ./adapter/conformance/reference.json --level 1
```

---

## References

- [MCP-AQL Specification v1.0.0-draft](versions/v1.0.0-draft.md)
- [Introspection Specification](introspection.md)
- [Operations Specification](operations.md)
- [GitHub Issue #10](https://github.com/MCPAQL/spec/issues/10) - Conformance test suite
- [GitHub Issue #56](https://github.com/MCPAQL/spec/issues/56) - LLM semantic evaluation
