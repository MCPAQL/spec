# Proposal: CRUDE tool discovery for MCP-AQL

**Number:** TBD
**Type:** Extensions Track
**Author:** MCP-AQL specification editors
**Status:** Draft for local review, upstream sponsor pending
**Created:** 2026-12-29
**Updated:** 2026-12-29
**Target:** Experimental to official Beta, with Stable as the intended destination
**Identifier:** `org.mcpaql/crude` for MCP `2026-07-28`

## Abstract

Let a client find the five Create, Read, Update, Delete and Execute (CRUDE) tools belonging to one adapter, even when a gateway renames them or hosts several adapters. The optional extension binds names in discovery to ordinary MCP tools. Revision `1.1.0` adds a server claim for supervised execution. The operation catalog remains available through READ.

## Motivation

A gateway might expose two READ tools called `issues_read` and `inventory_read`. Guessing a prefix from a description can pair the first tool with the second adapter's DELETE endpoint. A client needs a binding it can check against the caller's visible tools before choosing a route. A host that requires supervision also needs to know whether the same guarantees cover every advertised group, including after a change of worker or permissions.

## Specification

This draft incorporates [MCPAQL/spec at the reviewed revision](https://github.com/MCPAQL/spec/blob/8c3d8d7bc89d9a1701b180ebc3095e19eb35484d/docs/versions/v1.0.0-draft.md#103-extensions), especially §§2.3, 4–6, 8 and 10.3.1–3. The [working specification](../docs/versions/v1.0.0-draft.md), [MCP binding](../docs/mcp-integration.md#17-crude-extension-negotiation) and linked schemas describe the wire contract. The following requirements use RFC 2119 terms and identify the corresponding [executable checks](../tests/conformance/extensions/crude.json).

| Check and source | Requirement |
|---|---|
| [crude-negotiate](../docs/versions/v1.0.0-draft.md#1031-crude-extension) | Peers MUST activate CRUDE only for the current request with compatible declarations and unambiguous listed bindings. |
| [crude-fallback](../docs/versions/v1.0.0-draft.md#1032-negotiation-and-fallback) | Servers MUST preserve the five listed tools and READ introspection for unaware and incompatible clients. |
| [crude-envelope](../docs/mcp-integration.md#25-output-schema) | Single calls with the shared output schema MUST return the complete discriminated envelope in structuredContent. |
| [crude-introspect](../docs/conformance-testing.md#31-introspection-fidelity-tests-must-pass) | READ introspection MUST expose the catalog and accurate operation details including accepted parameters. |
| [crude-handles](../docs/versions/v1.0.0-draft.md#232-session-boundaries) | Adapters MUST reject missing, unknown, expired, revoked or unauthorized execution handles before disclosure or dispatch. |
| [crude-safety](../docs/conformance-testing.md#38-safety-layer-tests) | Servers claiming safety at revision 1.1.0 MUST enforce all five guarantees for every declared group. |
| [crude-supervision](../docs/versions/v1.0.0-draft.md#1033-supervised-execution) | Clients requiring supervision MUST NOT proceed on absent, stale, invalid or contradicted safety evidence. |

### Request Format

Support is opt-in. On each participating request, put the MCP date in `params._meta["io.modelcontextprotocol/protocolVersion"]` and the following value in `params._meta["io.modelcontextprotocol/clientCapabilities"]`.

```json
{ "extensions": { "org.mcpaql/crude": { "revision": "1.1.0" } } }
```

The client supplies neither `adapters` nor `safety`. Use [Streamable HTTP routing](../docs/mcp-integration.md#15-streamable-http-routing) on independent POSTs. For example, call the listed READ name with [arguments](../schemas/operation-input.schema.json) `{"operation":"introspect","params":{"query":"operations"}}`. No new method, handshake or extension header is needed.

### Response Format

A supporting server returns `capabilities.tools` and a [declaration](../schemas/crude-extension.schema.json) in `server/discover` even for an unaware caller with a visible complete group. The value at `result.capabilities.extensions["org.mcpaql/crude"]` can be as small as

```json
{
  "revision": "1.0.0",
  "adapters": [
    { "create": "add", "read": "list", "update": "edit", "delete": "remove", "execute": "run" }
  ]
}
```

Only complete groups qualify. Omit the entry if none are visible. Check names for exact case, uniqueness across groups and membership across all listing pages for this caller. Use [introspection](../docs/introspection.md#4-operation-discovery) for operation names, parameters, limits and capabilities. Use the [result schema](../schemas/operation-result.schema.json) for the inner envelope.

At `1.1.0` an optional [safety claim](../docs/versions/v1.0.0-draft.md#1033-supervised-execution) covers every group. It combines enforced Gatekeeper profiles, the enforcing execution loop, single-use confirmation tokens, persistent per-agent hard blocks and reserved operations. Omit the entire claim if any guarantee is unavailable. Check the required profile and current catalog flags (`confirmation: true` and `execution_safety_loop: "enforcing"`) before relying on it.

### Error Handling

Follow the [error mapping](../docs/mcp-integration.md#41-mcp-aql-to-mcp-error-mapping). A recoverable tool failure such as `NOT_FOUND_RESOURCE` carries `success: false` and an error code and message, with outer `isError: false`. A wrong endpoint yields `VALIDATION_ENDPOINT_MISMATCH` before any handler runs. A routing header mismatch fails earlier with HTTP 400 and JSON-RPC `-32020`.

## Rationale

The group is small enough to cache with the discovery result. Keeping details behind READ lets a gateway change the catalog without revising the extension. Binding explicit names supports custom prefixes and keeps existing endpoint checks intact.

## Drawbacks

Clients incur a discovery lookup and a listing comparison. A gateway mixing supervised and ordinary groups cannot make a single supervision claim for that view. Discovery freshness and operation catalog freshness need separate tracking.

## Alternatives

Name inference fails for custom names. Publishing every operation as its own tool expands listings as the catalog grows. A mandatory core method would require unrelated MCP implementations to change.

## Backwards Compatibility

### Graceful degradation

Re-evaluate each request, including immediately after a compatible one. Use known settings shared by both peers in the same supported major. Ignore unknown optional settings. Missing, malformed, unknown or incompatible declarations and ambiguous or stale bindings leave only ordinary tool discovery. Use `tools/list`, follow the description to READ and call `introspect`. Earlier clients can follow their existing transport lifecycle. Listing, calling all five tools, authorization and safety enforcement remain available without discovery or opt-in.

A 1.0 client can ignore a 1.1 claim. A host requiring supervision stops the protected action if the claim is missing, expired, incomplete or inconsistent. Refresh discovery and introspection before reconsidering. Ordinary discovery remains safe to use within the caller's permissions.

### Independent versioning

Apply [the project's version increment rules](../docs/process/versioning.md#version-increment-rules) to the extension's own `revision`. Both `1.0.0` (bindings) and `1.1.0` (optional safety) target MCP `2026-07-28`. Increment MAJOR for incompatible semantics, MINOR for compatible additions and PATCH for compatible corrections. An unsupported major falls back. Require the explicit three-part release on the wire. Publication tags such as `-draft` or `-rc.1`, `SPEC_VERSION`, adapter versions, catalog hashes and MCP dates do not select this value.

During Beta, announce breaking changes to the group, batch them and record the introducing revision in the changelog. Keep the identifier across stages. At Stable, freeze behavior for each MCP date and publish changed behavior only in a new protocol revision's snapshot. Record the supported MCP dates with each extension release.

## Security Considerations

Treat both metadata locations as untrusted. A declared capability grants no authority. Bind an execution handle to its issuer, authenticated caller, authorization context, purpose and finite lifetime. Recheck permissions and revocation on each use of `params.arguments.params.execution_id`, even on a new connection. A discovery TTL cannot prolong the handle. Denial overrides confirmation and allowance. A blocked agent stays blocked across restarts and expiry. [ADR-008](../docs/adr/ADR-008-execute-mcp-tasks-interop.md) keeps optional Tasks negotiation separate. A task ID cannot replace an execution handle or human approval.

## Implementation

### Conformance scenarios

Run `npm run test:conformance`. The [inventory and gap matrix](../tests/conformance/extensions/README.md) explains each check and its limits. The [manifest](../tests/conformance/extensions/crude.json) pairs the requirements above with ordered steps, inputs and expected outcomes.

1. Discover 1.0 bindings from a 1.1 client. Remove support on the next request and try 2.0. Both fallback clients see all five names and the same READ catalog. Hiding EXECUTE fails the control.
2. Retrieve a widget and request a missing widget. Accept both envelopes and reject a mixed success/error. Match each catalog detail to the declared tool and accepted parameters.
3. Read a running job from a second worker. Change the caller, context, permission, handle, revocation or clock independently. Each invalid read fails without disclosing state or invoking the handler.
4. Replay the five safety probes for each group, including a 1.0 client. Reject each violation. Separately test a 1.1 host requiring a fresh, valid production profile.

### Repository and delegation

Follow [SEP-2133](https://modelcontextprotocol.io/seps/2133-extensions) and the subsequent [SEP-3392 lifecycle](https://modelcontextprotocol.io/seps/3392-extension-lifecycle). These are recommendations pending MCP approval.

1. Propose a CRUDE Working Group with MCP-AQL editors and independent client and adapter implementers. Incubate in `modelcontextprotocol/experimental-ext-mcpaql`, clearly marking the repository and packages experimental. Confirm the identifier before creation.
2. Ask Core Maintainers to appoint the group lead and an independent SDK implementer as Extension Maintainers. Record consenting individuals in `MAINTAINERS.md`. Delegate specification review, schema and scenario maintenance, releases and issue triage to them. Core Maintainers retain oversight and approve stage changes.
3. Secure a sponsor and link a reference implementation in an official SDK before review. Submit an Extensions Track SEP to the main MCP repository. On acceptance, have an Extension Maintainer propose the move to `modelcontextprotocol/ext-mcpaql` under `specification/beta/crude/`. Publish the stage and intended destination in the MCP extension listing.
4. Track implementations and feedback publicly. For Stable, submit a second Extensions Track SEP with interoperating independent client and server implementations and [SEP-2484 evidence](https://modelcontextprotocol.io/seps/2484-conformance-tests-required-for-final-seps). On Final, publish under `specification/stable/crude/<protocol-revision>/`.

## Open Questions

- Will Core Maintainers accept the existing third-party identifier given the official `io.modelcontextprotocol` prefix convention? Resolve any migration before incubation. This draft makes no alias or namespace claim.
- Who will sponsor the SEP, accept the appointments and provide the official SDK reference? The implementations mentioned in [issue #272](https://github.com/MCPAQL/spec/issues/272) are candidates for interoperation testing.
- Which materials can be contributed under MCP's Apache 2.0 and contributor terms? Review [the split licensing](../LICENSING.md) with rights holders before transferring text, schemas or tests. This proposal changes no licenses.

## References

- [Extensions overview and submission process](https://modelcontextprotocol.io/extensions/overview)
- [MCP-AQL conformance framework](../docs/conformance-testing.md#37-crude-extension-tests)
- [Introspection response schema](../schemas/introspection-response.schema.json)

## Changelog

| Date | Change |
|---|---|
| 2026-12-29 | Initial local Extensions Track draft for #272. |
