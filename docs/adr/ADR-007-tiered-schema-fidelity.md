# ADR-007: Tiered Schema Fidelity under JSON Schema 2020-12

**Status:** Accepted
**Date:** 2026-12-29

## Context

MCP 2026-07-28 supports JSON Schema 2020-12 for tool inputs and outputs. With `oneOf`, `anyOf`, `allOf`, `$ref` and `if`/`then`/`else`, an adapter can describe every operation and its parameters in the five CRUDE tools.

Putting a `oneOf` branch per operation in each family's `inputSchema` would bring the entire catalog back into the model's context. A model choosing one READ would also receive the constraints for every unrelated operation. Local references can share common definitions, but each distinct operation still costs tokens. A fresh [`tools/list` cache entry](../mcp-integration.md#16-result-caching) saves a wire fetch. Its `ttlMs` cannot shrink the schema in the prompt.

## Decision

Derive three representations from the same [operation definitions](ADR-004-schema-driven-operations.md).

1. **Model-facing tier (always in context)** — Keep the flat [`{operation, params}` envelope](../../schemas/operation-input.schema.json) with only `operation` required. Tools MUST NOT inline the catalog as a union of operation schemas. A stable endpoint MAY use an `enum` on `operation` to catch unknown names without listing parameter constraints. For dynamic catalogs, adapters SHOULD leave `operation` as a string and expose names through introspection. Changing an `enum` invalidates the prompt cache from that tool onward (MCP Integration [§3.3](../mcp-integration.md#33-dynamic-operation-enumeration) and [§7.2](../mcp-integration.md#72-should-requirements)).
2. **On-demand tier** — A named [introspection query](ADR-005-introspection-system.md) MAY return a self-contained JSON Schema 2020-12 fragment in `data.operation.params_schema` alongside the required `parameters` array. It describes just that operation's resolved parameters, including the [nested UPDATE input](ADR-002-graphql-style-input.md). Metadata-only responses remain valid.
3. **Offline tier** — Generators MAY build a full `oneOf` union for conformance suites, generated client SDKs and gateway validation. Each branch fixes `operation` with `const` and constrains the matching `params`. Hosts MUST NOT inject these artifacts into model context.

Tools SHOULD declare a shared `outputSchema` for the [discriminated response](ADR-006-discriminated-responses.md). Its two branches depend only on `success`, so adding an operation leaves the envelope unchanged. In every tier, implementations MUST keep `$defs` internal, MUST NOT dereference external URIs and MUST [bound reference depth and validation work](../versions/v1.0.0-draft.md#94-schema-reference-resolution).

## Consequences

### Positive

- **Stable tool definitions** — Changes to parameter constraints can leave the prompt prefix intact.
- **Reusable validation** — Clients can validate one operation with a standard validator while existing clients continue to use parameter metadata.

### Negative

- **Discovery cost** — A client may need an extra call before it can construct valid parameters.
- **Consistency** — Adapters must keep both detail formats and generated artifacts in sync with the registry.

## References

- [MCP-AQL Specification §7.3.1 — Parameter Schemas](../versions/v1.0.0-draft.md#731-parameter-schemas)
- [MCP Integration §2.5 — Output Schema](../mcp-integration.md#25-output-schema)
- [MCP 2026-07-28 — JSON Schema Usage](https://modelcontextprotocol.io/specification/2026-07-28/basic/index#json-schema-usage)
- [GitHub Issue #269](https://github.com/MCPAQL/spec/issues/269)
