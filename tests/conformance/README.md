# MCP-AQL Conformance Fixtures

This directory contains the repository's **fixture-driven conformance suite**.
It is the current implementation of the conformance framework described in
`docs/conformance-testing.md`.

## Scope

The suite currently validates **evidence bundles** rather than executing live
network traffic against running adapters. Each evidence bundle captures the
pieces needed to evaluate conformance claims:

- `introspect` list/detail responses
- accepted parameter sets for each documented operation
- representative success and failure responses
- wrong-endpoint responses, handler calls, and side effects
- discovery and fallback probes for servers claiming the optional CRUDE extension
- five safety scenarios per group for servers declaring supervised execution
- round-trip and update-preservation examples
- optional Level 2 evidence such as batch responses, constraint metadata, and
  semantic-discoverability cases

This gives the specification repo a concrete, reviewable baseline today while a
future `mcpaql-conformance` package can add direct adapter execution later.

## Fixture Files

Fixtures live in `tests/conformance/evidence/` and are plain JSON files. Each
fixture declares:

- implementation metadata
- expected level, exit code, and optional `expected_categories` mapping from category name to result
- introspection evidence
- parameter-handling evidence
- error-quality evidence
- round-trip evidence
- optional Level 2 feature, constraint, and semantic-evaluation evidence

## Endpoint Binding

For [Endpoint Binding](../../docs/conformance-testing.md#36-endpoint-binding-tests-must-pass),
record at least one `endpoint_binding_tests` case in semantic mode. Call a known
`operation` with valid parameters through a different exposed family. Record
the receiving family in `actual_endpoint` (for example, `execute`). The runner
looks up the expected family in
`introspection.operations_list.data.operations`.

Use these top-level fixture fields to describe the [active profile](../../docs/endpoint-modes.md#3-configuration).

- `endpoint_modes: ["semantic"]` defaults to CRUDE. Its five families are
  `create`, `read`, `update`, `delete`, and `execute`, even when the catalog has no
  operations assigned to one of them. The legacy `"crude"` label still works.
  `"all"` exposes both semantic and single modes. Only `["single"]` skips the test.
- `endpoint_profile` names the active profile. Use `"crude"` for the standard
  profile or an adapter-defined name for an alternate profile. CRUDE family
  comparisons ignore case. Alternate profiles use exact family names.
- `exposed_endpoints` lists the complete set of exposed semantic family names.
  When present, this list controls which families the test can use. For example,
  `"endpoint_profile": "widgets"` with `"exposed_endpoints": ["read", "publish"]`
  allows `publish` even if only `read` appears in the catalog.

Without an explicit list, an alternate profile can use only families found in
the catalog. The runner also uses this fallback for unnamed semantic profiles
with non-CRUDE family names. Name the profile or supply the list when an
alternate profile uses only a subset of CRUDE names.

Capture the `response` with `success: false` and error code
`VALIDATION_ENDPOINT_MISMATCH`. Record `handler_calls` from handler instrumentation
and `side_effects` from observed changes such as writes, queued jobs, or upstream
requests. Both counts must be zero.

## CRUDE Extension

Include `crude_extension` only when claiming [CRUDE extension support](../../docs/conformance-testing.md#37-crude-extension-tests). Omission skips this category at both levels. The fixture's top-level `capabilities` records Level 2 test features and is separate from both MCP capability maps and introspection flags.

Record the `server/discover` result in `discover_result`. Under `compatible`, `unaware` and `incompatible`, capture the following for a client declaring revision 1.x, omitting the extension, and declaring the test revision `2.0.0`, respectively.

- `meta` holds the JSON-RPC `params._meta` sent on both `tools/list` and `tools/call`.
- `tool_names` collects exact names from all pages of `tools/list`.
- `read_results` maps each declared READ tool name to its MCP-AQL `introspect` result for `query: "operations"`.

## Safety Layer

Use [safety-layer.json](./evidence/safety-layer.json) as a template for the [five scenarios](../../docs/conformance-testing.md#38-safety-layer-tests). The claim lives in `crude_extension.discover_result.capabilities.extensions["org.mcpaql/crude"].safety`. Put the observations in `crude_extension.safety_tests`, keyed by each advertised READ tool name exactly once. Keep the fixture's primary `introspection.operations_list` for the first group. It and the three client catalogs for each group must show the reserved bindings, `execution_safety_loop: "enforcing"` and `confirmation: true`.

Capture each scenario in a controlled environment. Use stable, nonblank string aliases without whitespace for identities, authorization contexts, effective parameter sets, handles and server instances. Obtain these from trusted instrumentation. Never include real tokens or verification codes. Use ISO 8601 timestamps with a time zone. Count only calls and effects of the proposed action, excluding the safety checks and audit writes themselves. Keep the normalized fields shown in the template. Missing or extra scenarios fail the category.

| Key under each READ tool | Evidence to record |
|--------------------------|--------------------|
| `confirmation_tokens` | In `issued`, record two distinct token aliases with the same caller, authorization context, operation, effective parameters and lifetime. Use a destructive test operation with one observable effect and a TTL of at most 15 minutes. Record `other_caller`, `other_context`, `redeem` and `replay` in order against the first token, changing only the indicated binding. Use `unused_token_id` for `expired`. Include the operation result and both counts for each attempt. |
| `directives` | Record the decision fields from each `AutonomyDirective`, the host's `observed_action` and both counts. The keys `pause`, `require_confirmation` and `abort` label test cases. The wire fields are `continue`, `factors`, `nextStepRisk` for confirmation and `stopped` with the relevant challenge notification for a hard stop. Include the stopped agent, server instance and execution handle deadline. |
| `hard_blocks` | Use the same trusted agent for three fresh starts. Record `new_execution` before restart, `after_restart` on the new instance before handle expiry and `after_expiry` on that same instance at or after expiry. Then record a successful `other_agent` control with a new `execution_id` and `status: "running"`. Use the same operation result and count fields as for tokens. |
| `reserved_operations` | Key by each [reserved name](../../docs/versions/v1.0.0-draft.md#854-reserved-operations). Capture both override outcomes, the surviving handler and the custom handler call count. |
| `gatekeeper` | Key by each declared profile identifier. Record the catalog operation, all three conflicting permissions, the denial result and both counts. |

Omit both the declaration and `safety_tests` for ordinary CRUDE evidence. Supplying only one fails the category at either level.

## Extensions Track

The [submission package](./extensions/README.md) maps the [CRUDE SEP draft](../../proposals/draft-crude-extension.md) to executable scenarios. The Node tests replay the [manifest](./extensions/crude.json) alongside the evidence suite in `npm run test:conformance`.

## Running

```bash
# Verify every reference fixture against its expected outcome
npm run test:conformance

# Run a single fixture as a conformance report
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level2.json \
  --level 2 \
  --tier both \
  --format text

# Emit JSON for downstream reporting
node scripts/run-conformance-tests.mjs test \
  tests/conformance/evidence/reference-level2.json \
  --level 2 \
  --format json \
  --output conformance-report.json

# Re-render a saved report as markdown
node scripts/run-conformance-tests.mjs report conformance-report.json --format markdown
```

## Reference Fixtures

- `reference-level1.json` - verifies extension discovery and fallback, and accepts uppercase CRUDE error details for `delete_widget` through
  `execute` with no EXECUTE operation in the catalog
- `crude-extension-gated.json` - fails because the unaware client's list omits the EXECUTE tool
- `safety-layer.json` - passes all five scenarios with one supervised group and a compatible 1.0 client
- `safety-layer-violations.json` - fails on replay dispatch, ignoring a pause, a side effect after restart, a model override and a denial converted to a confirmation prompt
- `reference-level2.json` - passing Level 2 evidence with an alternate profile, no extension claim, batch,
  field selection, constraints, and semantic checks
- `reference-semantic-warn.json` - demonstrates the Tier 1 fail / Tier 2 pass
  warning path from issue `#56`
- `reference-failure.json` - includes a handler invocation despite a correct mismatch error
- `endpoint-binding-unknown.json` - rejects evidence targeting the unknown family `nonsense`
- `endpoint-binding-unexposed.json` - rejects evidence targeting `execute` outside the active profile
- `endpoint-binding-handler.json` - fails because the handler ran once
- `endpoint-binding-expected-case.json` - rejects `DELETE` for the `widgets` profile's expected family `delete`
- `endpoint-binding-actual-case.json` - rejects `EXECUTE` for the `widgets` profile's receiving family `execute`
