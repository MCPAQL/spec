# CRUDE submission inventory and gap matrix

The [Extensions Track draft](../../../proposals/draft-crude-extension.md) targets MCP `2026-07-28`. This inventory compares [MCPAQL/spec at 8c3d8d7](https://github.com/MCPAQL/spec/tree/8c3d8d7bc89d9a1701b180ebc3095e19eb35484d) with [MCPAQL/tools at 6f4fc8d](https://github.com/MCPAQL/tools/tree/6f4fc8dd009df1a402a5a293bb01bb614e124fa7) on `feat/parity-runner`. The sibling checkout is read-only and has no role in spec CI.

## Running the package

Run `npm test` from the spec root for schema validation and conformance, or `npm run test:conformance` for the evidence runner and Node tests. To run just the submission checks, use `node --test tests/conformance/extensions.test.mjs`.

[crude.json](./crude.json) is a local scenario manifest. Each `requirements` entry pairs a stable `check` with the draft's exact `text`, a repository-relative `source` and replay `steps`. Inputs name [evidence files](../evidence/) or provide test vectors. For paired controls, the named category must pass on `pass` and fail on `fail`. Boolean `expect` values mean extension active, envelope valid or claim usable in their respective scenarios. The handle probes refer to normalized observations by name. Times are elapsed milliseconds from issuance. The sample denial message is specific to this fixture.

The [Node tests](../extensions.test.mjs) compile the [manifest schema](./scenarios.schema.json) with local schemas, resolve requirement anchors, compare the SEP table with executable IDs and replay the inputs. The fixture runner evaluates recorded server evidence. Client decisions and handle checks use deterministic test inputs. No external adapter, real identity or live HTTP connection is involved.

## Validator inventory

| Entry point | What it actually checks |
|---|---|
| [Spec schema validator](../../../scripts/validate-schema-examples.mjs) | Ajv 2020-12 with formats checks examples and [positive and negative fixtures](../../schema/README.md), including server settings, client metadata, operation input/result, protocol capabilities and introspection. CI also compiles schemas. |
| [Spec conformance runner](../../../scripts/run-conformance-tests.mjs) | Scores introspection, accepted parameters, errors, round trips, endpoint binding and optional extension evidence. Level 2 adds feature, constraint and semantic checks. `verify-fixtures` compares exits and declared category results. |
| [Safety evaluator](../../../scripts/safety-layer.mjs) and [regression tests](../safety-layer.test.mjs) | Evaluate scoped tokens, directives, persistent blocks, reserved handlers and deny precedence across groups. [CRUDE tests](../crude-extension.test.mjs) also exercise endpoint profiles and tool names. |
| `mcpaql-conformance` in [tools/src/conformance.ts](https://github.com/MCPAQL/tools/blob/6f4fc8dd009df1a402a5a293bb01bb614e124fa7/src/conformance.ts) | Over stdio, checks one listing for `mcp_aql_read`, validates an operations query and validates the first text payload against both result and introspection schemas. Inspect the report's `passed` field. The CLI sets a failure exit on exceptions. |
| `mcpaql-diff` in [tools/src/differential.ts](https://github.com/MCPAQL/tools/blob/6f4fc8dd009df1a402a5a293bb01bb614e124fa7/src/differential.ts) | Compares stdio introspection with a discovery bundle or adapter schema for missing and extra operations, endpoints, conventional tool names and parameter names. |
| `mcpaql-interrogate`, `mcpaql-parity` and `mcpaql-sdef-interrogate` in [tools/src](https://github.com/MCPAQL/tools/tree/6f4fc8dd009df1a402a5a293bb01bb614e124fa7/src) | Respectively collect paginated HTTP tool metadata, compare normalized upstream and adapter payloads, and parse local scripting definitions. [Tools tests](https://github.com/MCPAQL/tools/tree/6f4fc8dd009df1a402a5a293bb01bb614e124fa7/test) cover discovery and scripting definitions. These provide inputs and comparisons, without SEP assertions. |

## Coverage and remaining gaps

| Area and check | Existing spec evidence | Sibling tools coverage | Local submission check | Remaining live or upstream work |
|---|---|---|---|---|
| Negotiation `crude-negotiate` | [Declaration schema](../../../schemas/crude-extension.schema.json), CRUDE Extension category | HTTP listing only, no discovery pair | Match complete groups against names and request metadata. Reject duplicate bindings, case changes and client safety claims. Ignore future settings. | Capture discovery and successive requests on one connection to detect sticky opt-in. Test multiple caller views and pagination. |
| Graceful degradation `crude-fallback` | [Level 1](../evidence/reference-level1.json) and [gated control](../evidence/crude-extension-gated.json) | One conventional READ call | Compare catalogs and tool availability for compatible, unaware and incompatible clients. Detect hidden EXECUTE. | Call each family with safe fixtures without prior discovery. Compare access decisions and effects. |
| Envelope `crude-envelope` | [Result schema](../../../schemas/operation-result.schema.json), error quality and endpoint binding | Text JSON validation, normalized parity | Check success, recoverable failure and invalid mixed branches within `structuredContent`. | Exercise declared output schemas, text parity, unrecoverable errors and batch results on the wire. |
| Introspection `crude-introspect` | [Response schema](../../../schemas/introspection-response.schema.json), list, types and detail evidence | Operations query and differential detail comparison | Require a matching detail per operation in the reference group and reconcile tool, endpoint and accepted parameters. | Probe actual parameter acceptance, catalog changes and per-caller filtering. |
| Stateless handles `crude-handles` | [Session rules](../../../docs/versions/v1.0.0-draft.md#232-session-boundaries), related token and block fixtures | HTTP discovery only | Check cross-worker resume plus seven independent rejection cases for caller, context, permission, absence, unknown ID, revocation and expiry. | Instrument real POSTs, routing headers, issuer and purpose isolation, forged metadata, clock boundaries and protected state access. |
| Safety `crude-safety` and `crude-supervision` | [Passing](../evidence/safety-layer.json) and [violating](../evidence/safety-layer-violations.json) 1.1.0 evidence | No safety probes | Score each guarantee. Withhold reliance on stale or invalid claims, missing profiles and catalog contradictions. | Observe policy enforcement during fallback, concurrent token redemption, durable restart and actual host refusal to start. |

## Upstream handoff

[SEP-2484](https://modelcontextprotocol.io/seps/2484-conformance-tests-required-for-final-seps) gates Final for Standards Track changes with observable behavior. [SEP-3392](https://modelcontextprotocol.io/seps/3392-extension-lifecycle) extends that gate to the Stable promotion SEP. This package prepares the Beta proposal and local evidence. It makes no upstream pass claim.

1. After number assignment, port the checks to TypeScript scenarios in [MCP conformance](https://github.com/modelcontextprotocol/conformance). Tag them with the SEP number and upcoming draft protocol version. Ensure both peers negotiate that version, then update the tag at release. The local vectors deliberately exercise the dated baseline.
2. Produce `sep-NNNN.yaml` with numeric `sep`, published `spec_url` and `requirements`. Map each normative statement to its `check` and `text` or supply an `excluded` reason. Link an issue for observable framework gaps. Treat SHOULD-level failures as warnings. Review referenced obligations separately when expanding the draft.
3. Run against the official SDK reference, publish results and merge the scenarios and traceability file upstream. Have the sponsor verify coverage. Record independent client/server interoperation and Beta feedback before requesting Stable.
