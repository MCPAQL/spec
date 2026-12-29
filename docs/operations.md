# MCP-AQL Operations Specification

**Version:** 1.0.0-draft
**Status:** Draft
**Last Updated:** 2026-12-29

> **Document Status:** This document is **informative**. For normative requirements, see [MCP-AQL Specification v1.0.0](./versions/v1.0.0-draft.md).

## Abstract

This document specifies how operations are defined, documented, and invoked in MCP-AQL adapters. It covers the operation input format, response format, parameter conventions, operation schemas, batch operations, and error handling patterns.

---

## Table of Contents

1. [Conformance Requirements](#1-conformance-requirements)
2. [Operation Input Format](#2-operation-input-format)
3. [Response Format](#3-response-format)
4. [Parameter Conventions](#4-parameter-conventions)
5. [Operation Schema Definition](#5-operation-schema-definition)
6. [Semantic Endpoint Assignment](#6-semantic-endpoint-assignment)
7. [Batch Operations](#7-batch-operations)
8. [Error Handling](#8-error-handling)
9. [The introspect Operation](#9-the-introspect-operation)

---

## 1. Conformance Requirements

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

An MCP-AQL adapter is conformant if it implements:

1. The operation input format as specified in Section 2
2. The discriminated response format as specified in Section 3
3. The `introspect` operation as specified in Section 9
4. Correct endpoint routing based on operation semantics (Section 6)

---

## 2. Operation Input Format

### 2.1 Standard Input Structure

In MCP `tools/call`, this input is the value of `params.arguments`. [CRUDE extension negotiation](./mcp-integration.md#172-client-declaration) takes place in the outer `params._meta`. Copying a declaration into `arguments._meta` has no protocol effect. Neither location can [authorize an operation or validate a handle](./versions/v1.0.0-draft.md#235-session-identification).

All operations MUST follow a consistent input structure:

```json
{
  "operation": "<operation_name>",
  "params": {
    // Operation-specific parameters
  }
}
```

### 2.2 Required Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `operation` | string | REQUIRED | The operation to perform |
| `params` | object | OPTIONAL | Operation-specific parameters |

The `operation` field MUST be a non-empty string matching a defined operation name.

> **Terminology Note:** The request field `params` (an object) carries runtime parameter values. The introspection field `parameters` (an array of `ParameterInfo`) describes the accepted parameter definitions. The keys of `params` correspond to the `name` field of each `ParameterInfo` entry. See [Introspection — OperationDetails](introspection.md#33-operationdetails-detail-response).

### 2.3 Parameter Resolution

Adapters MAY support parameter resolution from multiple locations. The RECOMMENDED resolution order is:

1. `params.<parameter_name>` (preferred)
2. Top-level `<parameter_name>` (convenience)

When the same parameter appears at multiple levels, the value in `params` takes precedence.

**Example - Equivalent Requests:**
```javascript
// Parameters in params object (RECOMMENDED)
{
  operation: "get_item",
  params: { item_id: "123" }
}

// Parameters at top level (also valid)
{
  operation: "get_item",
  item_id: "123"
}
```

### 2.4 Case Sensitivity

Operation names MUST be case-sensitive. Operation names MUST use snake_case (a lowercase letter followed by lowercase letters, digits, and underscores), matching the schema pattern `^[a-z][a-z0-9_]*$`.

---

## 3. Response Format

### 3.1 Discriminated Union Result

All operations MUST return a discriminated union response. The `success` field serves as the discriminator.

```typescript
type OperationResult = OperationSuccess | OperationFailure;

interface OperationSuccess {
  success: true;
  data: unknown;   // Operation-specific payload
  error?: never;   // MUST NOT be present
}

interface OperationFailure {
  success: false;
  error: ErrorDetail;  // Structured error information
  data?: never;        // MUST NOT be present
}

interface ErrorDetail {
  code: string;     // Machine-readable error code (e.g., "NOT_FOUND_RESOURCE")
  message: string;  // Human-readable error message
  details?: Record<string, unknown>;  // Optional contextual information
}
```

> **Note:** See [Structured Error Codes Specification](./error-codes.md) for the complete error code taxonomy.

### 3.2 Success Response

A successful operation MUST return:

- `success`: The boolean value `true`
- `data`: The operation result (type varies by operation)

```json
{
  "success": true,
  "data": {
    "id": "item_123",
    "name": "Example Item",
    "created_at": "2024-01-15T10:30:00Z"
  }
}
```

### 3.3 Failure Response

A failed operation MUST return:

- `success`: The boolean value `false`
- `error`: A structured error object with `code` and `message`

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND_RESOURCE",
    "message": "Item with ID 'item_999' not found",
    "details": {
      "resource_type": "item",
      "resource_id": "item_999"
    }
  }
}
```

### 3.4 Response Metadata

Implementations MAY include metadata in responses. For successful standalone `introspect` calls and READ operations returning collections, adapters SHOULD include [both cache hints](./versions/v1.0.0-draft.md#54-cache-metadata). For example, this list can be reused for 15 seconds within the same authorization context.

```json
{
  "success": true,
  "data": { "items": [{ "id": "item_1" }] },
  "_meta": {
    "request_id": "req_abc123",
    "duration_ms": 42,
    "ttlMs": 15000,
    "cacheScope": "private"
  }
}
```

Metadata fields MUST be prefixed with underscore (`_`) to distinguish them from the operation payload.

---

## 4. Parameter Conventions

### 4.1 Naming Convention

All public-facing parameter names MUST use **snake_case** (matching the pattern `^[a-z][a-z0-9_]*$`):

```javascript
// Correct
{ item_id: "123", created_after: "2024-01-01" }

// Non-conforming
{ itemId: "123", createdAfter: "2024-01-01" }
```

For backward compatibility, adapters MAY accept camelCase variants as aliases and normalize them to snake_case internally, but the canonical parameter names MUST be snake_case.

### 4.2 Common Parameter Patterns

Adapters SHOULD use consistent patterns for common functionality:

**Text Search:**
```javascript
{
  query: "api reviewer"
}
```

**Pagination (cursor-based):**
```javascript
{
  first: 25,
  after: "cursor_abc123"
}
```

**Pagination (offset-based compatibility style):**
```javascript
{
  limit: 25,
  offset: 50
}
```

**Filtering:**
```javascript
{
  filter: {
    status: "active",
    created_after: "2024-01-01"
  }
}
```

**Sorting:**
```javascript
{
  sort: {
    field: "created_at",
    order: "desc"  // "asc" or "desc"
  }
}
```

**Field Selection:**
```javascript
{
  fields: "minimal"  // Or ["id", "name", "email"]
}
```

**Aggregations:**
```javascript
{
  aggregate: {
    total: { count: true },
    by_status: { group_by: "status", count: true }
  }
}
```

### 4.3 Required vs Optional Parameters

Each parameter MUST be documented as either required or optional. The operation schema (Section 5) specifies this via the `required` attribute.

### 4.4 Cross-Cutting Parameters

Cross-cutting parameters are parameters that apply across multiple operations. To ensure consistent discoverability, implementations SHOULD define these parameters once and reference them consistently.

For the preferred collection-query contract that combines text search, filters, sorting, pagination, and field selection, see [Collection Querying](./features/collection-querying.md).
For summary-oriented server-side aggregation, see [Aggregations](./features/aggregations.md).
For adapter-declared derived values, see [Computed Fields](./features/computed-fields.md).
For graph traversal and relationship exploration, see [Relationship Queries](./features/relationship-queries.md).

#### 4.4.1 Standard Cross-Cutting Parameters

| Parameter | Type | Operations | Description |
|-----------|------|------------|-------------|
| `fields` | `string \| string[]` | All READ operations returning data | Field selection: preset name or array of field paths |
| `query` | `string \| object` | `search_*` and `query_*` collection operations | Free-text search input or documented structured query object |
| `filter` | `object` | List/search/query operations | Structured filtering criteria |
| `sort` | `object` | List/search/query operations | Sort object with `field` and `order` |
| `aggregate` | `object` | Collection READ operations with aggregation support | Named server-side summary expressions such as `count`, `group_by`, `sum`, `avg`, `min`, and `max` |
| `first`, `after`, `last`, `before` | `number` / `string` | Cursor-paginated collection operations | Cursor-based pagination parameters |
| `limit`, `offset`, `page`, `page_size` | `number` | Collection operations with adapter-specific pagination | Offset or page-based compatibility parameters when documented |
| `dry_run` | `boolean` | All mutating operations | Preview without executing. A [saved preview](./versions/v1.0.0-draft.md#93-request-concurrency) requires a handle on commit and grants no approval. |

#### 4.4.2 Shared Parameter Definitions

Implementations SHOULD use a shared definition mechanism to ensure consistency:

```yaml
shared_parameters:
  fields:
    name: "fields"
    type: "string | string[]"
    required: false
    description: "Field selection: preset ('minimal', 'standard', 'full') or array of field paths"

  filter:
    name: "filter"
    type: "object"
    required: false
    description: "Structured filtering criteria"

  sorting:
    name: "sort"
    type: "object"
    required: false
    description: "Sort object with 'field' and 'order'"

  cursor_pagination:
    - name: "first"
      type: "number"
      required: false
      description: "Maximum results to return from the start"
      default: 25
    - name: "after"
      type: "string"
      required: false
      description: "Opaque cursor to continue after"
    - name: "last"
      type: "number"
      required: false
      description: "Maximum results to return from the end"
    - name: "before"
      type: "string"
      required: false
      description: "Opaque cursor to continue before"

  offset_pagination:
    - name: "limit"
      type: "number"
      required: false
      description: "Maximum results to return"
      default: 25
    - name: "offset"
      type: "number"
      required: false
      description: "Number of results to skip"
      default: 0

  page_pagination:
    - name: "page"
      type: "number"
      required: false
      description: "Page number (1-indexed)"
      default: 1
    - name: "page_size"
      type: "number"
      required: false
      description: "Items per page"
      default: 25
```

These `shared_parameters` keys are illustrative rather than normative. Adapters that already expose `$ref` paths such as `#/shared_parameters/pagination` or legacy `sort`/`order` groups SHOULD preserve those existing references, or provide documented aliases, instead of renaming them silently.

#### 4.4.3 Pagination Response Structure

Operations returning paginated collections SHOULD include explicit pagination metadata in the response so clients can continue the query without reverse-engineering adapter-specific fields.

**Preferred cursor-based response:**
```json
{
  "success": true,
  "data": {
    "items": [
      { "name": "alice", "status": "active" },
      { "name": "bob", "status": "active" }
    ],
    "pageInfo": {
      "hasNextPage": true,
      "hasPreviousPage": false,
      "startCursor": "cursor_001",
      "endCursor": "cursor_002",
      "totalCount": 142
    }
  }
}
```

Cursor-paginated MCP-AQL-native operations SHOULD use the `pageInfo` connection-style metadata described in [Pagination](./features/pagination.md).

**Page-based compatibility response:**
```json
{
  "success": true,
  "data": {
    "items": [
      { "name": "alice", "status": "active" },
      { "name": "bob", "status": "active" }
    ],
    "pagination": {
      "page": 2,
      "page_size": 25,
      "total_items": 142,
      "total_pages": 6,
      "has_more": true
    }
  }
}
```

**Offset-based compatibility response:**
```json
{
  "success": true,
  "data": {
    "items": [
      { "name": "alice", "status": "active" },
      { "name": "bob", "status": "active" }
    ],
    "pagination": {
      "limit": 25,
      "offset": 50,
      "returned": 25,
      "total_items": 142,
      "has_more": true
    }
  }
}
```

Recommended metadata by pagination style:

| Style | Location | Recommended Fields |
|-------|----------|--------------------|
| Cursor | `data.pageInfo` | `hasNextPage`, `hasPreviousPage`, `startCursor`, `endCursor`, optional `totalCount` |
| Page-based | `data.pagination` | `page`, `page_size`, optional `total_items`, optional `total_pages`, optional `has_more` |
| Offset-based | `data.pagination` | `limit`, `offset`, optional `returned`, optional `total_items`, optional `has_more` |

If computing totals is expensive, adapters MAY omit `total_items`, `total_pages`, or `totalCount` and rely on `has_more`, `hasNextPage`, or `hasPreviousPage` instead.

Compatibility metadata examples use snake_case field names to align with MCP-AQL's public naming convention for adapter-facing request and response fields.

#### 4.4.4 Cross-Cutting Parameter Consistency (SHOULD)

When a parameter applies to multiple operations:

1. The parameter name SHOULD be identical across operations
2. The parameter type SHOULD be identical across operations
3. The parameter description SHOULD be semantically equivalent
4. Default values SHOULD be consistent where applicable

#### 4.4.5 Introspection Integration

When introspection is queried, shared parameters SHOULD be expanded inline with their full definitions. This ensures LLMs see consistent documentation regardless of which operation they query.

**Example - Operations referencing shared parameters:**
```yaml
operations:
  list_items:
    params:
      - $ref: "#/shared_parameters/fields"
      - $ref: "#/shared_parameters/filter"
      - $ref: "#/shared_parameters/cursor_pagination"

  search_items:
    params:
      - $ref: "#/shared_parameters/fields"
      - $ref: "#/shared_parameters/filter"
      - $ref: "#/shared_parameters/sorting"
      - $ref: "#/shared_parameters/cursor_pagination"
      - name: "query"
        type: "string"
        required: true
        description: "Search query"
```

**Example - Inline expansion returned to clients:**
```yaml
operations:
  search_items:
    params:
      - name: "fields"
        type: "string | string[]"
        required: false
        description: "Field selection: preset ('minimal', 'standard', 'full') or array of field paths"
      - name: "filter"
        type: "object"
        required: false
        description: "Structured filtering criteria"
      - name: "sort"
        type: "object"
        required: false
        description: "Sort object with 'field' and 'order'"
      - name: "first"
        type: "number"
        required: false
        description: "Maximum results to return from the start"
      - name: "after"
        type: "string"
        required: false
        description: "Opaque cursor to continue after"
      - name: "query"
        type: "string"
        required: true
        description: "Search query"
```

### 4.5 UPDATE Input Pattern

UPDATE operations SHOULD use a nested `input` object to separate identifier parameters from updateable fields. See [MCP-AQL Specification Section 4.5](./versions/v1.0.0-draft.md#45-update-input-pattern) for normative requirements including deep-merge semantics and field removal. See [ADR-002](./adr/ADR-002-graphql-style-input.md) for design rationale.

---

## 5. Operation Schema Definition

### 5.1 Schema Structure

Each operation MUST be defined by a schema that specifies its behavior, parameters, and routing. Conformant adapters MUST validate requests against operation schemas before execution.

**Schema Properties:**

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `semantic_category` | string | REQUIRED | Standard semantic category: CREATE, READ, UPDATE, DELETE, or EXECUTE |
| `endpoint` | string | REQUIRED in semantic endpoint mode | Exposed endpoint family that receives the operation |
| `description` | string | REQUIRED | Human-readable description |
| `params` | object | OPTIONAL | Parameter definitions |
| `handler` | string | OPTIONAL | Internal handler reference |
| `dangerous` | boolean | OPTIONAL | If true, operation has significant side effects |

### 5.2 Parameter Schema

Each parameter in the `params` object MUST include:

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `type` | string | REQUIRED | Data type: "string", "number", "boolean", "object", "array" |
| `required` | boolean | OPTIONAL | Whether parameter is required (default: false) |
| `description` | string | OPTIONAL | Human-readable description |
| `default` | any | OPTIONAL | Default value if not provided |

Additional properties MAY be included:

| Property | Type | Description |
|----------|------|-------------|
| `mapTo` | string | Internal parameter name mapping |
| `sources` | array | Ordered list of resolution paths |
| `enum` | array | Allowed values for string parameters |
| `minimum` | number | Minimum value for numeric parameters |
| `maximum` | number | Maximum value for numeric parameters |
| `pattern` | string | Regex pattern for string validation |

### 5.3 Example Schema Definition

```javascript
// Schema for a create operation
{
  create_item: {
    endpoint: "CREATE",
    description: "Create a new item in the system",
    params: {
      name: {
        type: "string",
        required: true,
        description: "Item name"
      },
      category: {
        type: "string",
        required: true,
        description: "Item category",
        enum: ["product", "service", "subscription"]
      },
      price: {
        type: "number",
        required: false,
        minimum: 0,
        description: "Item price in cents"
      },
      metadata: {
        type: "object",
        required: false,
        description: "Additional item metadata"
      }
    }
  }
}
```

### 5.4 Parameter Validation

Before executing an operation, adapters MUST:

1. Verify all required parameters are present
2. Validate parameter types match the schema
3. Reject unknown parameters not defined in the operation schema (see [MCP-AQL Specification Section 4.6](./versions/v1.0.0-draft.md#46-unknown-parameter-handling))
4. Apply any constraints (enum, minimum, maximum, pattern)
5. Apply default values for missing optional parameters

> **Note:** Unknown parameter rejection (step 3) occurs before applying defaults (step 5) to ensure that typos or hallucinated parameters are caught early, before any processing occurs.

Validation failures MUST return an error response (not throw exceptions).

---

## 6. Semantic Endpoint Assignment

### 6.1 Endpoint Semantics

Operations MUST be assigned to endpoints based on their semantics:

| Endpoint | Semantics | Characteristics |
|----------|-----------|-----------------|
| **CREATE** | Additive, non-destructive | Creates new resources; idempotent if duplicate detection enabled |
| **READ** | Safe, read-only | No side effects; cacheable; always safe to retry |
| **UPDATE** | Modifying | Changes existing resources; may be partially idempotent |
| **DELETE** | Destructive | Removes resources; potentially irreversible |
| **EXECUTE** | Lifecycle, non-idempotent | Triggers actions; manages runtime state |

The standard CRUDE profile is the default semantic-endpoint profile for these semantics, but semantic endpoint mode MAY expose alternate semantic-endpoint profiles when the endpoint names still communicate intent clearly to clients.

**Standard and Alternate Semantic-Endpoint Profiles**

| Profile | Endpoint Set | Typical Intent Split |
|---------|--------------|----------------------|
| **Standard CRUDE profile** | `create` / `read` / `update` / `delete` / `execute` | Direct alignment to the five standardized semantic categories |
| **Extended CRUDE-style profile** | `create` / `read` / `update` / `delete` / `execute` / `authorize` | Standard CRUDE plus a dedicated semantic endpoint for permissioning and approval workflows |
| **Alternative semantic profile** | `discover` / `query` / `manage` / `operate` | Discovery and inspection, retrieval and filtering, mutating and administrative changes, runtime and lifecycle actions |

These alternate profiles remain in-spec because the endpoints are still semantically legible to an LLM or client. What matters is not that every adapter uses CRUDE, but that the chosen endpoint set communicates where an operation belongs.

### 6.2 Common Verbs by Endpoint

Each endpoint has canonical verbs (shown in bold) that SHOULD be used for standard operations, plus additional verbs for domain-specific semantics. See [Section 8.5](versions/v1.0.0-draft.md#85-operation-naming-grammar) of the normative specification for naming requirements.

| Endpoint | Canonical | Additional Verbs |
|----------|-----------|------------------|
| CREATE | **create** | add, upload, register, import, insert |
| READ | **get**, **list** | search, find, export, count |
| UPDATE | **update** | edit, set, rename, move, patch, merge |
| DELETE | **delete** | remove, purge, unregister, clear, drop |
| EXECUTE | **execute**, **cancel** | run, start, stop, resume, trigger, invoke |

> **Note:** The `introspect` operation is a reserved protocol operation and is not listed as a common verb. See [Section 8.5.4](versions/v1.0.0-draft.md#854-reserved-operations) of the normative specification.

### 6.3 Endpoint Routing Enforcement

In semantic endpoint mode, adapters MUST compare the receiving endpoint with the operation's assigned endpoint family before dispatch. Use the server's [operation mapping](./versions/v1.0.0-draft.md#62-operation-routing), even when several families share a semantic category.

When an operation is routed to the wrong endpoint, adapters MUST reject the request and MUST NOT execute the operation. The canonical error code is [`VALIDATION_ENDPOINT_MISMATCH`](./error-codes.md#414-validation_endpoint_mismatch). Adapters SHOULD return the structured error shown below.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ENDPOINT_MISMATCH",
    "message": "Operation 'create_item' requires endpoint 'CREATE' but arrived on 'DELETE'",
    "details": {
      "operation": "create_item",
      "expected_endpoint": "CREATE",
      "actual_endpoint": "DELETE"
    }
  }
}
```

### 6.4 Dangerous Operation Classification

Operations with significant consequences SHOULD be marked with `dangerous: true` in their schema. This enables clients to:

- Display confirmation prompts
- Log operations with enhanced audit trails
- Apply additional authorization checks

Examples of dangerous operations:
- Bulk deletions
- Data truncation
- Irreversible state changes
- Operations affecting production data

### 6.5 EXECUTE and MCP Tasks

The [optional MCP Tasks bridge](./versions/v1.0.0-draft.md#1034-mcp-tasks-bridge) preserves operation classification. The `tasks/` methods are MCP methods outside the `{operation, params}` envelope. They add no operation names or endpoint families.

| Intent | MCP-AQL operation | Bridged request |
|--------|-------------------|-----------------|
| Inspect one execution | READ, for example an adapter's `get_execution_state` with `params.execution_id` | `tasks/get` with `params.taskId` performs the same access checks |
| Cancel one execution | EXECUTE `abort_execution` with `params.execution_id` | `tasks/cancel` with `params.taskId` requires the same permission and any required confirmation |
| Report a step, confirm, verify or complete | [Reserved operations on their assigned endpoints](./versions/v1.0.0-draft.md#854-reserved-operations) | Native calls only. `tasks/update` cannot perform these actions. |

The server resolves the task ID internally. Clients continue to supply `execution_id` on dependent MCP-AQL calls. A task ID cannot substitute for an execution handle, a confirmation token or a challenge. See the [wire example](./mcp-integration.md#18-mcp-tasks-bridge).

---

## 7. Batch Operations

### 7.1 Batch Request Format

Adapters MAY support batch operations. When supported, the format MUST be:

```json
{
  "operations": [
    { "operation": "create_item", "params": { "name": "Item A", "category": "product" } },
    { "operation": "create_item", "params": { "name": "Item B", "category": "service" } },
    { "operation": "create_item", "params": { "name": "Item C", "category": "product" } }
  ]
}
```

Adapters MUST reject a request containing both `operation` and `operations` at the top level with `VALIDATION_AMBIGUOUS_REQUEST`. An endpoint that does not accept batches (for example, EXECUTE) rejects a batch with `VALIDATION_BATCH_NOT_ALLOWED`. An empty batch or one exceeding `data._protocol.capabilities.batch_max_operations` returns `VALIDATION_BATCH_SIZE`.

These [batch validation errors](./error-codes.md#412-batch-validation) return `success: false` before any operation runs. Clients can check `batch_max_operations` and `batch_excluded_endpoints` in [introspection](./introspection.md#411-protocol-metadata) before submitting a batch.

### 7.2 Batch Response Format

Batch responses MUST include an individual result for each completed operation. A [halted batch](#75-confirmation-gated-batch-operations) reports the gated operation and the remaining operations separately.

```json
{
  "success": true,
  "data": null,
  "results": [
    { "index": 0, "operation": "create_item", "result": { "success": true, "data": { "id": "item_1" } } },
    { "index": 1, "operation": "create_item", "result": { "success": true, "data": { "id": "item_2" } } },
    { "index": 2, "operation": "create_item", "result": { "success": false, "error": { "code": "CONFLICT_ALREADY_EXISTS", "message": "Item with name 'Item C' already exists" } } }
  ],
  "summary": {
    "total": 3,
    "succeeded": 2,
    "failed": 1
  }
}
```

### 7.3 Batch Execution Semantics

Conformant batch implementations MUST follow these semantics:

1. Operations execute in array order
2. Failure of one operation MUST NOT prevent subsequent operations from executing
3. Each operation result is independent
4. The overall `success` is `true` if the batch completed processing (even with individual failures) or halted for approval under §7.5
5. The overall `success` is `false` only for batch-level errors (malformed request, authentication failure)

### 7.4 Cross-Endpoint Batching

When using semantic endpoint mode (separate endpoint families), batch operations SHOULD be constrained to a single endpoint family:

- All operations assigned to the same endpoint family together in one batch
- For the CRUDE profile, all CREATE operations together in one batch to the CREATE endpoint, all READ operations together in one batch to the READ endpoint, and so on

Adapters MAY reject a mixed batch up front. If they process it, they MUST apply [endpoint validation](#63-endpoint-routing-enforcement) to each operation against the endpoint that received the batch. A mismatched operation fails individually and MUST NOT be rerouted or executed.

### 7.5 Confirmation-Gated Batch Operations

A gated operation can require a confirmation token or the host's approval of a separate call. The code in `halted_at.result.error.code` tells the client how to continue.

#### 7.5.1 The Problem

Consider a batch on an endpoint that handles all three operations.

```json
{
  "operations": [
    { "operation": "update_user", "params": { "user_id": "alice", "input": { "active": false } } },
    { "operation": "delete_user", "params": { "user_id": "alice" } },
    { "operation": "send_notification", "params": { "user_id": "alice", "message": "Account deleted" } }
  ]
}
```

If `delete_user` requires confirmation, executing `send_notification` anyway would create inconsistent state (notification sent, but user not deleted).

#### 7.5.2 Batch Halting (RECOMMENDED)

The adapter SHOULD halt at the first operation that needs approval. It returns completed results in order, identifies the gated operation in `halted_at`, and leaves all later operations unexecuted in `pending_operations`. Indices refer to the original request and start at zero.

**Token-based confirmation**

When the gated operation returns `CONFIRMATION_REQUIRED`, the adapter includes the confirmation token in `halted_at.result.error.details.confirmation_token`.

```json
{
  "success": true,
  "data": null,
  "results": [
    { "index": 0, "operation": "update_user", "result": { "success": true, "data": { "id": "alice" } } }
  ],
  "halted_at": {
    "index": 1,
    "operation": "delete_user",
    "result": {
      "success": false,
      "error": {
        "code": "CONFIRMATION_REQUIRED",
        "message": "This operation requires confirmation",
        "details": {
          "operation": "delete_user",
          "danger_level": "destructive",
          "reasons": ["Permanently deletes user account and associated data"],
          "confirmation_token": "conf_abc123",
          "expires_at": "2026-02-04T12:05:00Z"
        }
      }
    }
  },
  "pending_operations": [
    { "index": 2, "operation": "send_notification", "params": { "user_id": "alice", "message": "Account deleted" } }
  ],
  "summary": {
    "total": 3,
    "succeeded": 1,
    "failed": 0,
    "halted": 1,
    "pending": 1
  }
}
```

**Pre-flight single-call halt**

Adapters that rely on the host's per-call approval, such as generated adapters, MAY use a pre-flight halt. The adapter MUST stop **before** invoking the gated operation and return `VALIDATION_SINGLE_CALL_REQUIRED` without issuing a confirmation token. Approval of the batch does not authorize the gated operation.

```json
{
  "success": true,
  "data": null,
  "results": [
    { "index": 0, "operation": "update_user", "result": { "success": true, "data": { "id": "alice" } } }
  ],
  "halted_at": {
    "index": 1,
    "operation": "delete_user",
    "result": {
      "success": false,
      "error": {
        "code": "VALIDATION_SINGLE_CALL_REQUIRED",
        "message": "Operation 'delete_user' requires a standalone call"
      }
    }
  },
  "pending_operations": [
    { "index": 2, "operation": "send_notification", "params": { "user_id": "alice", "message": "Account deleted" } }
  ],
  "summary": { "total": 3, "succeeded": 1, "failed": 0, "halted": 1, "pending": 1 }
}
```

#### 7.5.3 Continuation After Confirmation

Clients MUST use `halted_at.result.error.code` to select the continuation. Preserve the original parameters and skip all previously completed operations.

**`CONFIRMATION_REQUIRED`**

After the user confirms, submit a new batch starting with the halted operation and its confirmation token, followed by the pending operations. This can be a separate HTTP POST. The adapter MUST validate the [token's scope and expiry](./security/confirmation-tokens.md#54-session-scoped-tokens) for the halted operation alone.

```json
{
  "operations": [
    {
      "operation": "delete_user",
      "params": {
        "user_id": "alice",
        "confirmation_token": "conf_abc123"
      }
    },
    {
      "operation": "send_notification",
      "params": { "user_id": "alice", "message": "Account deleted" }
    }
  ]
}
```

**`VALIDATION_SINGLE_CALL_REQUIRED`**

1. Look up the original operation at `operations[halted_at.index]`. Send it as a standalone `operation` call so the host can approve it. Retrying it in `operations`, even as a one-item batch, would halt again.
2. Wait for the standalone call to succeed. If approval is denied or the call fails, stop the continuation.
3. If any operations remain, submit only the entries after `halted_at.index` in a new batch, in their original order. Clients using `pending_operations` should omit the response-only `index` from each entry. If the list is empty, the sequence is complete.

In the example, the client first sends `delete_user` for host approval.

```json
{ "operation": "delete_user", "params": { "user_id": "alice" } }
```

After it succeeds, only `send_notification` remains in the batch.

```json
{
  "operations": [
    { "operation": "send_notification", "params": { "user_id": "alice", "message": "Account deleted" } }
  ]
}
```

#### 7.5.4 Alternative: Skip and Continue (MAY)

Adapters MAY implement skip-and-continue behavior, where the gated operation is skipped and subsequent operations execute.

> **Mode Selection:** Whether an adapter uses halt-and-wait (recommended) or skip-and-continue is an adapter configuration decision, not a per-request option. Clients can detect which mode is in use by examining the response:
> - **Halt mode:** Response includes `halted_at` and `pending_operations`
> - **Skip mode:** Response includes results for all operations, with `status: "pending_confirmation"` on gated operations

```json
{
  "success": true,
  "data": null,
  "results": [
    { "index": 0, "operation": "update_user", "result": { "success": true, "data": { "id": "alice" } } },
    {
      "index": 1,
      "operation": "delete_user",
      "result": {
        "success": false,
        "error": {
          "code": "CONFIRMATION_REQUIRED",
          "message": "This operation requires confirmation",
          "details": { "confirmation_token": "conf_abc123" }
        }
      },
      "status": "pending_confirmation"
    },
    { "index": 2, "operation": "send_notification", "result": { "success": true, "data": {} } }
  ],
  "summary": { "total": 3, "succeeded": 2, "failed": 0, "pending_confirmation": 1 }
}
```

> **Warning:** Skip-and-continue risks inconsistent state when operations depend on each other. This approach is NOT RECOMMENDED unless operations are known to be independent.

#### 7.5.5 Semantics

For batch processing purposes:

- Neither `CONFIRMATION_REQUIRED` nor `VALIDATION_SINGLE_CALL_REQUIRED` increments `summary.failed`
- The batch overall `success` is `true` (batch processing succeeded; an operation requires confirmation)
- Halted batches include `halted_at` and `pending_operations` for continuation
- A halt counts exactly once in `summary.halted`. The gated operation appears only in `halted_at`
- `summary.pending` counts only the operations after the gated operation. A halt on the last operation leaves `pending_operations` empty and `summary.pending` zero

See [Confirmation Token Specification](./security/confirmation-tokens.md) for token lifecycle details and [CONFIRMATION_REQUIRED Error Code](./error-codes.md#54-confirmation_required) for the complete response format.

### 7.6 Batch Progress

When emitting [MCP progress notifications](./mcp-integration.md#56-batch-progress) for a batch of N operations, adapters SHOULD set `total = N` and report the number of completed operations, including individual failures. For the same progress token, each `progress` value MUST strictly increase across the batch. Never reset the counter when a new operation starts.

For example, a three-operation batch can report `1/3`, `2/3`, then `3/3`. If it halts before the second operation, progress stops at `1/3`. The standalone call and any continuation batch are separate requests.

---

## 8. Error Handling

### 8.1 Error Categories

Adapters MUST categorize errors using structured error codes. The table below shows error categories and their corresponding codes:

| Category | Error Code | Example Message |
|----------|------------|-----------------|
| Missing Parameter | `VALIDATION_MISSING_PARAM` | "Missing required parameter 'name'" |
| Invalid Type | `VALIDATION_INVALID_TYPE` | "Parameter 'price' expected 'number', got 'string'" |
| Endpoint Mismatch | `VALIDATION_ENDPOINT_MISMATCH` | "Operation 'create_item' requires endpoint 'CREATE' but arrived on 'DELETE'" |
| Resource Not Found | `NOT_FOUND_RESOURCE` | "Item 'item_999' not found" |
| Unknown Operation | `NOT_FOUND_OPERATION` | "Unknown operation: 'create_widget'" |
| Removed Operation | `NOT_FOUND_OPERATION_REMOVED` | "Operation 'list_issues' was removed. Use introspect to refresh the operation list." |
| Permission Denied | `PERMISSION_DENIED` | "Permission denied: requires 'admin' scope" |
| Rate Limited | `RATE_LIMIT_EXCEEDED` | "API rate limit exceeded" |
| Internal Error | `INTERNAL_ERROR` | "Internal error: database connection failed" |

See [Structured Error Codes Specification](./error-codes.md) for detailed error code definitions and usage.

### 8.2 Error Response Structure

All error responses MUST use structured error objects:

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND_RESOURCE",
    "message": "Item 'item_999' not found",
    "details": {
      "resource_type": "item",
      "resource_id": "item_999"
    }
  }
}
```

The `error` object:
- MUST include `code` - A machine-readable error code from the [error code taxonomy](./error-codes.md)
- MUST include `message` - A human-readable error message
- MAY include `details` - Additional contextual information for debugging

See [Structured Error Codes Specification](./error-codes.md) for the complete error code registry and usage guidelines.

### 8.3 Standard Error Codes

Adapters MUST use standardized error codes for programmatic handling. Common codes include:

| Code | Description |
|------|-------------|
| `VALIDATION_MISSING_PARAM` | Required parameter not provided |
| `VALIDATION_INVALID_TYPE` | Parameter type mismatch |
| [`VALIDATION_ENDPOINT_MISMATCH`](./error-codes.md#414-validation_endpoint_mismatch) | Operation sent to the wrong endpoint family |
| `NOT_FOUND_OPERATION` | Operation name not recognized |
| [`NOT_FOUND_OPERATION_REMOVED`](./error-codes.md#413-not_found_operation_removed) | Previously available operation has left the caller's catalog |
| `NOT_FOUND_RESOURCE` | Resource not found |
| `PERMISSION_DENIED` | Operation not permitted |
| `RATE_LIMIT_EXCEEDED` | Too many requests |
| `INTERNAL_ERROR` | Server error |

See [Structured Error Codes Specification](./error-codes.md) for the complete error code registry including Phase 1 robustness codes.

### 8.4 Error Message Guidelines

Error messages SHOULD be:

1. **Actionable**: Tell the user what to do to fix the problem
2. **Specific**: Include relevant identifiers and values
3. **Safe**: Never expose sensitive information (passwords, tokens, internal paths)

---

## 9. The introspect Operation

### 9.1 Required Implementation

Every MCP-AQL adapter MUST implement the `introspect` operation as a READ-category operation on a documented endpoint family. This operation enables runtime discovery of available operations and types.

### 9.2 Operation Schema

```javascript
{
  introspect: {
    endpoint: "READ",
    description: "Discover available operations and types",
    params: {
      query: {
        type: "string",
        required: true,
        enum: ["operations", "types"],
        description: "What to introspect"
      },
      name: {
        type: "string",
        required: false,
        description: "Specific operation or type name for detailed info"
      }
    }
  }
}
```

### 9.3 Query Types

**List all operations:**
```json
{ "operation": "introspect", "params": { "query": "operations" } }
```

**Get operation details:**
```json
{ "operation": "introspect", "params": { "query": "operations", "name": "create_item" } }
```

**List all types:**
```json
{ "operation": "introspect", "params": { "query": "types" } }
```

**Get type details:**
```json
{ "operation": "introspect", "params": { "query": "types", "name": "ItemCategory" } }
```

### 9.4 Operations Response

When `query` is `"operations"` without a `name`, the response includes the operations list and optional [protocol metadata](./introspection.md#411-protocol-metadata). With or without the CRUDE extension, clients can check `data._protocol.capabilities` for feature support and use the [operation set version](./introspection.md#412-operation-set-version) to detect a stale list.

```json
{
  "success": true,
  "data": {
    "_protocol": { "version": "1.0.0-alpha.1", "mode": "semantic" },
    "operations": [
      {
        "name": "create_item",
        "semantic_category": "CREATE",
        "endpoint": "manage",
        "description": "Create a new item"
      },
      {
        "name": "list_items",
        "semantic_category": "READ",
        "endpoint": "query",
        "description": "List all items"
      },
      {
        "name": "update_item",
        "semantic_category": "UPDATE",
        "endpoint": "manage",
        "description": "Update item properties"
      },
      {
        "name": "delete_item",
        "semantic_category": "DELETE",
        "endpoint": "manage",
        "description": "Delete an item"
      },
      {
        "name": "introspect",
        "semantic_category": "READ",
        "endpoint": "query",
        "description": "Discover available operations"
      }
    ]
  }
}
```

### 9.5 Operation Details Response

When `query` is "operations" with a `name`:

```json
{
  "success": true,
  "data": {
    "operation": {
      "name": "create_item",
      "semantic_category": "CREATE",
      "endpoint": "manage",
      "mcpTool": "mcp_aql_manage",
      "description": "Create a new item",
      "permissions": {
        "readOnly": false,
        "destructive": false
      },
      "parameters": [
        {
          "name": "name",
          "type": "string",
          "required": true,
          "description": "Item name"
        },
        {
          "name": "category",
          "type": "string",
          "required": true,
          "description": "Item category",
          "enum": ["product", "service", "subscription"]
        },
        {
          "name": "price",
          "type": "number",
          "required": false,
          "minimum": 0,
          "description": "Item price in cents"
        }
      ],
      "returns": {
        "name": "Item",
        "kind": "object",
        "description": "Newly created item"
      },
      "examples": [
        {
          "description": "Create a basic item",
          "request": {
            "operation": "create_item",
            "params": {
              "name": "Widget",
              "category": "product"
            }
          }
        }
      ]
    }
  }
}
```

### 9.6 Types Response

When `query` is "types":

```json
{
  "success": true,
  "data": {
    "types": [
      {
        "name": "ItemCategory",
        "kind": "enum",
        "values": ["product", "service", "subscription"]
      },
      {
        "name": "Item",
        "kind": "object",
        "fields": [
          { "name": "id", "type": "string" },
          { "name": "name", "type": "string" },
          { "name": "category", "type": "ItemCategory" },
          { "name": "price", "type": "number" }
        ]
      }
    ]
  }
}
```

---

## References

- [MCP-AQL Specification v1.0.0-draft](versions/v1.0.0-draft.md)
- [CRUDE Pattern Specification](crude-pattern.md)
- [Introspection Specification](introspection.md)
