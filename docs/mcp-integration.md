# MCP Integration Specification

**Version:** 1.0.0-draft
**Status:** Draft
**Last Updated:** 2026-12-29

## Abstract

This document specifies how MCP-AQL adapters integrate with the Model Context Protocol (MCP). It covers CRUDE extension negotiation, tool registration, input and output schemas, error mapping, notifications and multi-adapter deployment.

---

## Table of Contents

1. [Introduction](#1-introduction)
   - [CRUDE Extension Negotiation](#17-crude-extension-negotiation)
   - [MCP Tasks Bridge](#18-mcp-tasks-bridge)
2. [Tool Registration](#2-tool-registration)
3. [Input Schema Composition](#3-input-schema-composition)
4. [Error Mapping](#4-error-mapping)
5. [Notifications](#5-notifications)
6. [Multi-Adapter Deployment](#6-multi-adapter-deployment)
7. [Conformance Requirements](#7-conformance-requirements)

---

## 1. Introduction

### 1.1 Purpose

MCP-AQL is a protocol layer that sits atop the Model Context Protocol. This specification defines the integration semantics between the two protocols, ensuring that:

- Clients can discover MCP-AQL operations through standard MCP tool registration
- Error handling is consistent across both protocol layers
- Multiple MCP-AQL adapters can coexist in one host

### 1.2 The Bootstrap Problem

Clients need to find the tool that accepts `introspect` before they can discover operations. The optional [CRUDE extension](#17-crude-extension-negotiation) identifies it directly. [Tool descriptions](#21-tool-description-requirements) provide the same starting point to every MCP client.

### 1.3 Scope

This specification covers:
- MCP tool description templates
- [Streamable HTTP routing](#15-streamable-http-routing) and [result caching](#16-result-caching)
- Input schema composition, [output schemas](#25-output-schema) and [safe reference resolution](#26-schema-reference-resolution)
- Error code mapping between MCP-AQL and MCP
- Progress notification integration for EXECUTE operations
- [Tool list changes](#57-tool-list-changes) on wrapped MCP servers
- Multi-adapter deployment patterns

### 1.4 Relationship to MCP

MCP-AQL adapters are MCP servers that expose operations through semantic endpoint families or a single unified endpoint. The standard CRUDE profile is one semantic-endpoint pattern, but adapters MAY define alternate semantic endpoint families that better match the target domain. All MCP transport and lifecycle requirements apply. This specification defines additional requirements specific to MCP-AQL tool registration and error handling.

Under [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning), each request declares its version and client capabilities in JSON-RPC `params._meta`. There is no `initialize` / `notifications/initialized` handshake. These declarations govern protocol negotiation only. Adapters MUST NOT use client-supplied `params._meta` or `params.arguments._meta` for [identity, authorization, handle validation, approval or any other security decision](./versions/v1.0.0-draft.md#235-session-identification).

For [cross-call state](./versions/v1.0.0-draft.md#232-session-boundaries), send the server-issued handle as a tool argument. For example, send `params.arguments.params.execution_id` on a later `tools/call` POST. The server checks the handle against the authenticated caller, current permissions and expiry on that request. A legacy handshake or a persistent stdio channel can bound local state without granting permissions.

[MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) formally deprecates Roots, Sampling, and MCP Logging. MCP-AQL has no normative dependency on any of the three. Adapters can omit them and still meet all MCP-AQL requirements, including audit logging.

### 1.5 Streamable HTTP Routing

For every JSON-RPC request sent by POST over [MCP 2026-07-28 Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), clients MUST set `Mcp-Method` to the JSON-RPC `method`. They MUST also send `Mcp-Name` for the named methods below. The required `MCP-Protocol-Version: 2026-07-28` header mirrors `params._meta["io.modelcontextprotocol/protocolVersion"]`.

| `Mcp-Method` | Required `Mcp-Name` value |
|--------------|---------------------------|
| `tools/call` | `params.name`, the registered tool name including any adapter prefix |
| `prompts/get` | `params.name`, the prompt name |
| `resources/read` | `params.uri`, the resource URI |
| `tasks/get`, `tasks/cancel`, `tasks/update` ([Tasks extension](#18-mcp-tasks-bridge)) | `params.taskId`, the task ID |
| `tools/list`, `server/discover` and other methods | Omit `Mcp-Name` |

For example, an `introspect` call through the READ endpoint sends `Mcp-Method: tools/call` and `Mcp-Name: mcp_aql_read`. A gateway can route or rate-limit that endpoint without parsing JSON. The inner `params.arguments.operation` still requires [endpoint validation](./versions/v1.0.0-draft.md#62-operation-routing) and authorization at dispatch. An adapter calling a wrapped MCP server MUST derive the headers from the outgoing request, since the upstream tool may have a different name.

Use MCP's `=?base64?...?=` encoding for names or URIs that are unsafe as plain ASCII header values or already match that pattern. Servers processing the body MUST compare decoded values case-sensitively against the corresponding JSON fields. They MUST reject missing, malformed or mismatched required headers before dispatch with HTTP 400 and JSON-RPC `-32020` (`HeaderMismatch`). These headers do not apply to stdio.

### 1.6 Result Caching

Under the [MCP 2026-07-28 caching rules](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching), servers MUST include both `ttlMs` and `cacheScope` directly on each complete result of `server/discover`, `tools/list`, `prompts/list`, `resources/list`, `resources/templates/list` and `resources/read`. For example, a final `tools/list` page can return this JSON-RPC `result` object.

```json
{
  "resultType": "complete",
  "tools": [],
  "ttlMs": 30000,
  "cacheScope": "private"
}
```

MCP excludes `tools/call` from that list. For successful `introspect` queries and list-shaped READ operations, MCP-AQL adopts the same pair in the [operation result's `_meta`](./versions/v1.0.0-draft.md#54-cache-metadata), alongside `data` inside the serialized `CallToolResult` content. This lets an MCP-AQL client reuse a catalog independently of the endpoint definitions in `tools/list`. A generic proxy cannot infer that a tool call is cacheable from its name.

- `ttlMs` is a nonnegative integer in milliseconds from receipt. At expiry, refetch on next use. Zero means immediately stale.
- `cacheScope` is `"private"` for results restricted to the same authorization context. Use `"public"` only when any caller may see the same result. Shared caches may serve public results even if the original request was authenticated.
- Key entries by server, method and all result-affecting parameters, including the cursor. Each page has its own TTL. Servers MUST use the same scope across pages. A relevant change notification invalidates cached results immediately, even within the TTL.
- Never cache interim `input_required` results or results of retries carrying `inputResponses` or `requestState`.

For MCP-AQL results, clients MAY reuse a fresh entry in their own cache for the same adapter, endpoint, operation, result-affecting arguments and authorization context. The [client cache lifetime](./versions/v1.0.0-draft.md#233-session-scoped-state) depends on the transport.

| Transport | When clients MUST discard entries |
|-----------|-----------------------------------|
| Stateful (stdio or pre-2026-07-28 MCP sessions) | When the connection or transport session ends, even on an immediate reconnect |
| Stateless MCP 2026-07-28 Streamable HTTP | When the application conversation ends or the client process exits, whichever comes first |

On stateless Streamable HTTP, clients MAY reuse matching entries across independent HTTP POST requests. Completing a single request does not invalidate an entry.

On both transports, clients MUST discard affected entries as soon as `ttlMs` expires, their authorization context or credentials change, or they receive a relevant notification. Receiving `notifications/tools/list_changed` or observing a different [`operation_set_version`](./introspection.md#412-operation-set-version) for the same catalog immediately invalidates all previous operation and type lists and details.

These hints reduce wire traffic and refetch costs. They do not change schema fidelity or the number of tokens needed to present a schema to the model. See [introspection caching](./introspection.md#73-caching-recommendations) and [prompt caching](#572-client-notifications-and-prompt-caching).

### 1.7 CRUDE Extension Negotiation

MCP-AQL defines `org.mcpaql.crude` as an optional third-party [MCP extension](https://modelcontextprotocol.io/extensions/overview). Its wire key is `org.mcpaql/crude`, formed by reversing `mcpaql.org` and appending `/crude`. [Section 10.3 of the draft](./versions/v1.0.0-draft.md#103-extensions) defines the settings and fallback rules.

#### 1.7.1 Server Declaration

On MCP 2026-07-28, a client can send `server/discover` with an empty `io.modelcontextprotocol/clientCapabilities` object. A supporting server returns its own declaration alongside the normal `tools` capability. This example shows the JSON-RPC result for one prefixed adapter.

```json
{
  "resultType": "complete",
  "supportedVersions": ["2026-07-28"],
  "capabilities": {
    "tools": {},
    "extensions": {
      "org.mcpaql/crude": {
        "revision": "1.1.0",
        "safety": {
          "gatekeeper_profiles": ["production"],
          "execution_safety_loop": "enforcing",
          "confirmation_tokens": "single_use",
          "per_agent_hard_blocks": true,
          "reserved_operations": true
        },
        "adapters": [
          {
            "create": "github_mcp_aql_create",
            "read": "github_mcp_aql_read",
            "update": "github_mcp_aql_update",
            "delete": "github_mcp_aql_delete",
            "execute": "github_mcp_aql_execute"
          }
        ]
      }
    }
  },
  "ttlMs": 30000,
  "cacheScope": "private"
}
```

The extension's `revision` changes independently of MCP's `supportedVersions`. Each entry in `adapters` gives one complete set of registered names. Single-only and alternate deployments without that set continue to use tool descriptions. The [cache fields](#16-result-caching) apply to the discovery result itself. They do not set a lifetime for the tool list, operation catalog or execution handles.

Here the server also declares [supervised execution](./versions/v1.0.0-draft.md#1033-supervised-execution). A gateway can discover this directly from `server/discover` before calling any tools. The optional `safety` object sits alongside `adapters` and covers every listed group. A gateway aggregating groups with different guarantees can omit `safety` and still advertise their bindings. Use private discovery results for caller-specific profiles.

The profile name `production` identifies a policy the server enforces. Clients cannot choose a profile, supply a safety declaration or start a monitored execution through metadata. To start one, obtain approval for `execute_agent` and use the resulting [execution handle](./versions/v1.0.0-draft.md#862-enforcement-boundary-property) for subsequent steps.

#### 1.7.2 Client Declaration

An extension-aware client advertises its own `revision` on each request using the extension, including `server/discover` if participating from the outset. It uses the server's `read` binding for this `tools/call` request.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": {
          "org.mcpaql/crude": { "revision": "1.0.0" }
        }
      }
    },
    "name": "github_mcp_aql_read",
    "arguments": { "operation": "introspect", "params": { "query": "operations" } }
  }
}
```

For [Streamable HTTP](#15-streamable-http-routing), send `MCP-Protocol-Version: 2026-07-28` on both POSTs. Discovery sends `Mcp-Method: server/discover` without `Mcp-Name`. The call sends `Mcp-Method: tools/call` and `Mcp-Name: github_mcp_aql_read`. The extension adds no header, method or tool argument. A later call still supplies any required handle in `params.arguments.params`.

#### 1.7.3 Compatibility

Use the extension when both sides declare a supported common major revision. If the client omits the entry on the next request, the server MUST process that request without the extension. An absent, unknown or incompatible entry (for example `"2.0.0"` against `"1.0.0"`) MUST leave the five standard tools usable through `tools/list` and `tools/call`. An unaware MCP 2026-07-28 client can send `"io.modelcontextprotocol/clientCapabilities": {}`. The required [MCP request metadata](https://modelcontextprotocol.io/specification/2026-07-28/basic) still applies.

Clients on earlier MCP revisions can follow their usual lifecycle and the instructions in `tools/list`. With or without negotiation, use `introspect` to learn operation names, parameters and [adapter flags](./introspection.md#411-protocol-metadata). For example, a compatible extension revision says nothing about batching support.

A 1.0 client can ignore the new setting on a 1.1 server. A server may omit it even at 1.1. If a workflow requires supervised execution, check the entire [declaration](../schemas/crude-extension.schema.json), the required profile names and the current tool bindings. If an operations list contradicts discovery, discard the claim and refresh before continuing. Fallback to ordinary tools never disables enforcement or satisfies a requirement for supervision by itself.

### 1.8 MCP Tasks Bridge

The [optional bridge](./versions/v1.0.0-draft.md#1034-mcp-tasks-bridge) uses the [MCP 2026-07-28 Tasks extension](https://github.com/modelcontextprotocol/ext-tasks/blob/main/specification/2026-07-28/tasks.md). A supporting server adds `"io.modelcontextprotocol/tasks": {}` to `result.capabilities.extensions` in `server/discover`. The client includes the same entry on each participating request. Tasks and `org.mcpaql/crude` are separate entries. Neither implies the other or a `safety` claim.

#### 1.8.1 Server-directed creation

In this example, the adapter's `execute_workflow` operation runs a supervised workflow to completion. A server-side worker uses `execution_id` to report steps through the [execution safety loop](./security/execution-safety-loop.md#31-loop-protocol). The host has a separate path for human review. A generic client can submit the following call.

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "tools/call",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": { "io.modelcontextprotocol/tasks": {} }
      }
    },
    "name": "mcp_aql_execute",
    "arguments": { "operation": "execute_workflow", "params": { "name": "review" } }
  }
}
```

The server can return an ordinary `CallToolResult`. After authorization and start approval, it can instead return a `CreateTaskResult` once the binding to the execution is durable. The client must handle both responses. There is no `task` argument. A missing declaration on `tools/call` always selects the ordinary path, even after a previous opt-in.

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "result": {
    "resultType": "task",
    "taskId": "a2811465-43d8-4d26-a446-afeade7812a1",
    "status": "working",
    "createdAt": "2026-12-29T10:00:00Z",
    "lastUpdatedAt": "2026-12-29T10:00:00Z",
    "ttlMs": 600000,
    "pollIntervalMs": 5000
  }
}
```

#### 1.8.2 Polling and cancellation

Keep the task ID with the issuing server and caller context. Respect `pollIntervalMs`. The task's `ttlMs` limits handle lifetime from `createdAt` and grants no [cache freshness](#16-result-caching). On a new POST, repeat the version and capability metadata. For this poll, send `Mcp-Method: tasks/get` and `Mcp-Name: a2811465-43d8-4d26-a446-afeade7812a1` under [§1.5](#15-streamable-http-routing).

```json
{
  "jsonrpc": "2.0",
  "id": 11,
  "method": "tasks/get",
  "params": {
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {
        "extensions": { "io.modelcontextprotocol/tasks": {} }
      }
    },
    "taskId": "a2811465-43d8-4d26-a446-afeade7812a1"
  }
}
```

The poll completes while the execution waits. The worker has received `continue: false`. Only the native review flow can resolve the confirmation.

```json
{
  "jsonrpc": "2.0",
  "id": 11,
  "result": {
    "resultType": "complete",
    "taskId": "a2811465-43d8-4d26-a446-afeade7812a1",
    "status": "working",
    "statusMessage": "Awaiting confirmation",
    "createdAt": "2026-12-29T10:00:00Z",
    "lastUpdatedAt": "2026-12-29T10:00:04Z",
    "ttlMs": 600000,
    "pollIntervalMs": 5000
  }
}
```

Follow the [state mapping](./versions/v1.0.0-draft.md#846-mcp-tasks-state-mapping) on subsequent polls. At `completed`, read `result.result` in the JSON-RPC response as the original `CallToolResult`, including [`structuredContent`](#25-output-schema) and [`isError`](#41-mcp-aql-to-mcp-error-mapping). Inspect the inner `success` field for the operation outcome.

To request cancellation, send `tasks/cancel` with a fresh request ID, the same `params` and `Mcp-Method: tasks/cancel`. The empty acknowledgement `{"resultType":"complete"}` confirms receipt. Work can finish before the authorized `abort_execution` takes effect. If the abort needs [independent confirmation](./security/execution-safety-loop.md#35-supervision-during-task-polling), complete it through MCP-AQL. Closing a poll or sending `notifications/cancelled` cannot abort the execution.

| Request | Bridge response |
|---------|-----------------|
| `tasks/get`, `tasks/cancel` or `tasks/update` without the Tasks declaration | JSON-RPC `-32021` with `error.data.requiredCapabilities.extensions["io.modelcontextprotocol/tasks"]` set to `{}` |
| Invalid or inaccessible `taskId`, including a different tenant or expired execution | Same generic `-32602` for all three methods, with no task details |
| `tasks/update` for a bridged execution | Unsupported (`-32602`). There are no outstanding input keys. Never dispatch supplied values as operations or approvals. |
| Blocking `tasks/result` or `tasks/list` | Method not found (`-32601`). Both were [removed](https://modelcontextprotocol.io/specification/2026-07-28/changelog). |

These are protocol errors on the task request. [MCP-AQL errors](#41-mcp-aql-to-mcp-error-mapping) such as `PERMISSION_DENIED` stay in the tool layer.

---

## 2. Tool Registration

### 2.1 Tool Description Requirements

MCP-AQL adapters MUST include the `introspect` operation in their tool descriptions. Use the actual registered tool name, including any prefix, wherever a template points to the introspection tool.

For dynamic operation sets, adapters SHOULD replace the operation lists and changing examples in the templates below with stable discovery guidance such as “Use `introspect` with `query: "operations"` to list current operations.” Updating the description changes the MCP tool definition even if the input schema stays the same.

#### 2.1.1 Semantic Endpoint Mode Tool Descriptions

In semantic endpoint mode, each exposed endpoint family registers as a separate MCP tool. Tool descriptions MUST follow one of the semantic-endpoint patterns below.

**Standard CRUDE Profile:**

When the adapter exposes the standard CRUDE profile, tool descriptions SHOULD follow these templates:

**CREATE Endpoint:**
```
[Semantic category description].

Supported operations: [operation_list]

[Element types if applicable]

These operations add new data without removing or overwriting existing content.

Quick start examples:
{ operation: "[example_op]", params: { [example_params] } }

Discover required parameters via mcp_aql_read:
{ operation: "introspect", params: { query: "operations", name: "[operation_name]" } }
```

**READ Endpoint:**
```
Safe, read-only operations.

Supported operations: [operation_list]

[Element types if applicable]

These queries only read data and never modify server state.

Quick start examples:
{ operation: "list_elements", element_type: "[type]" }
{ operation: "get_active_elements", element_type: "[type]" }
{ operation: "search_elements", params: { query: "[search_term]" } }

Discover all operations and parameters:
{ operation: "introspect", params: { query: "operations" } }
```

**UPDATE Endpoint:**
```
Modifying operations that overwrite data.

Supported operations: [operation_list]

[Element types if applicable]

These operations modify existing data, potentially overwriting previous values.

Quick start example:
{ operation: "[example_op]", params: { [example_params] } }

Discover required parameters via mcp_aql_read:
{ operation: "introspect", params: { query: "operations", name: "[operation_name]" } }
```

**DELETE Endpoint:**
```
Destructive operations that remove data.

Supported operations: [operation_list]

[Element types if applicable]

These operations remove data. Use with caution.

Quick start examples:
{ operation: "[example_op]", params: { [example_params] } }

Discover required parameters via mcp_aql_read:
{ operation: "introspect", params: { query: "operations", name: "[operation_name]" } }
```

**EXECUTE Endpoint:**
```
Execution lifecycle operations for [executable element types].

Supported operations: [operation_list]

These operations manage runtime execution state. Unlike CRUD operations (which manage definitions), Execute operations handle the execution lifecycle:
- [operation]: [description]

IMPORTANT: Execute operations are potentially destructive and non-idempotent.

Quick start examples:
{ operation: "[example_op]", params: { [example_params] } }

Discover required parameters via mcp_aql_read:
{ operation: "introspect", params: { query: "operations", name: "[operation_name]" } }
```

**Alternative Semantic Endpoint Profiles:**

When the adapter exposes custom semantic endpoint families, each tool description SHOULD follow this template:

```
[Endpoint family purpose].

Primary semantic categories: [category_list]

Supported operations: [operation_list]

[Domain notes if applicable]

Quick start example:
{ operation: "[example_op]", params: { [example_params] } }

Discover all operations and parameters via [introspection_tool]:
{ operation: "introspect", params: { query: "operations" } }
```

Adapters SHOULD describe both the family purpose and the kinds of operations it contains so agents can choose between families before calling introspection details.

**Concrete Example (`mcp_aql_query`):**

```text
Query-oriented operations for retrieval, filtering, aggregation, and field selection.

Primary semantic categories: READ

Supported operations: list_datasets, get_dataset, search_datasets, introspect

Use this endpoint when the task is to look up, inspect, search, or summarize existing data.

Quick start example:
{ operation: "search_datasets", params: { query: "pricing", limit: 10 } }

Discover all operations and parameters:
{ operation: "introspect", params: { query: "operations" } }
```

#### 2.1.2 Single Mode Tool Description

In Single mode, a single MCP tool is registered with this template:

```
MCP-AQL [domain] adapter. All operations through unified entry point.

Operations are automatically routed based on their documented semantic category and endpoint-family mapping.

Supported operation categories:
- Create: [brief list]
- Read: [brief list]
- Update: [brief list]
- Delete: [brief list]
- Execute: [brief list]

Quick start:
{ operation: "introspect", params: { query: "operations" } }

Use introspection to discover all available operations and their parameters.
```

### 2.2 Tool Naming

#### 2.2.1 Standard Tool Names

Implementations SHOULD use these standard tool names:

**Standard CRUDE Profile:**
| Tool Name | Purpose |
|-----------|---------|
| `mcp_aql_create` | CREATE operations |
| `mcp_aql_read` | READ operations |
| `mcp_aql_update` | UPDATE operations |
| `mcp_aql_delete` | DELETE operations |
| `mcp_aql_execute` | EXECUTE operations |

> [!WARNING]
> **Do NOT dispatch by operation name alone.** The endpoint the call arrived on MUST be validated against the operation's category before execution. In any semantic profile, the server MUST [reject a mismatched call](./operations.md#63-endpoint-routing-enforcement) without invoking the handler.

**Alternative Semantic Endpoint Profiles:**

Adapters MAY use semantically explicit tool names such as `mcp_aql_discover`, `mcp_aql_query`, `mcp_aql_manage`, or `mcp_aql_operate`. These names SHOULD remain stable within an adapter and MUST be discoverable via introspection.

**Single Mode:**
| Tool Name | Purpose |
|-----------|---------|
| `mcp_aql` | All operations |

#### 2.2.2 Custom Tool Name Prefixes

When a host exposes multiple adapters in one tool list, it MUST disambiguate their names. See [Section 6](#6-multi-adapter-deployment) for details.

### 2.3 MCP Tool Annotations

Adapters SHOULD include MCP tool annotations to provide permission hints:

**Standard CRUDE Profile Annotations:**
```json
{
  "name": "mcp_aql_read",
  "annotations": {
    "readOnlyHint": true,
    "destructiveHint": false
  }
}

{
  "name": "mcp_aql_create",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": false
  }
}

{
  "name": "mcp_aql_update",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}

{
  "name": "mcp_aql_delete",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}

{
  "name": "mcp_aql_execute",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}
```

**Alternative Semantic Endpoint Annotations:**
```json
{
  "name": "mcp_aql_control",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}
```

Semantic endpoint families SHOULD set annotations conservatively based on the riskiest operation the family exposes.

**Single Mode Annotations:**
```json
{
  "name": "mcp_aql",
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}
```

> **Note:** Single mode uses `destructiveHint: true` because the unified endpoint can route to destructive operations. Clients cannot determine safety from the endpoint alone.

### 2.4 Local High-Privilege MCP Servers

When gating a local high-privilege server, register only the adapter with the MCP client and pin the upstream to an exact version or commit. The adapter MUST classify each operation by its effects. A READ that contacts a device or the network requires confirmation even when `destructiveHint` is `false`. The adapter MUST deny EXECUTE by default and require confirmation for each invocation once the deployment explicitly enables it.

The host MUST enforce the same policy on shell tools and MCP configuration changes that could bypass the adapter. See [Gatekeeper Section 8](./security/gatekeeper.md#8-local-high-privilege-mcp-servers) for endpoint permissions, deny patterns, and isolation requirements.

### 2.5 Output Schema

Adapters SHOULD declare [`outputSchema`](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema) on each MCP-AQL tool. For single calls, use the two branches of [`operation-result.schema.json`](../schemas/operation-result.schema.json) from [ADR-006](./adr/ADR-006-discriminated-responses.md). The discriminator is `success`. A success carries `data` and may include `warnings`. A failure carries `error` with at least `code` and `message`. The number of branches stays constant as operations change.

For example, a tool that accepts only single calls can use a locally bundled schema and omit the documentation examples from registration.

```javascript
import operationResult from "../schemas/operation-result.schema.json" with { type: "json" };

const { examples, ...outputSchema } = operationResult;
function readToolDefinition(description, inputSchema) {
  return { name: "mcp_aql_read", description, inputSchema, outputSchema };
}
```

For tools that also accept batches, include the [batch response shapes](./operations.md#72-batch-response-format), including halted batches, in the declared schema. Bundle the relevant definitions locally and preserve the targets of internal references.

When `outputSchema` is present, the adapter MUST put the [complete MCP-AQL envelope](./versions/v1.0.0-draft.md#51-discriminated-union) in `CallToolResult.structuredContent` and it MUST validate against that schema. Clients SHOULD validate this value. Adapters SHOULD also return the same JSON as text for older clients. The outer MCP fields, including [`isError`](#41-mcp-aql-to-mcp-error-mapping), sit outside the schema. For example, a recoverable failure can have `isError: false`.

```json
{
  "resultType": "complete",
  "structuredContent": {
    "success": false,
    "error": { "code": "NOT_FOUND_RESOURCE", "message": "Item not found" }
  },
  "content": [
    { "type": "text", "text": "{\"success\":false,\"error\":{\"code\":\"NOT_FOUND_RESOURCE\",\"message\":\"Item not found\"}}" }
  ],
  "isError": false
}
```

### 2.6 Schema Reference Resolution

Apply the [normative reference limits](./versions/v1.0.0-draft.md#94-schema-reference-resolution) before compiling or validating any `inputSchema`, `outputSchema` or introspection fragment, including schemas received from an upstream server.

- Keep all `$defs` internal. A reference such as `#/$defs/Item` MUST resolve inside the same schema. Implementations MUST NOT dereference external URIs, including `http:`, `https:` and `file:`. Disable external loaders even for relative paths such as `item.json` under an HTTPS `$id`.
- Implementations MUST bound reference depth and total validation work. A depth limit alone cannot prevent amplification by many `oneOf` branches that refer to the same definition. Reject unresolved references, cycles without progress and exhausted budgets. Never substitute an unconstrained schema.

---

## 3. Input Schema Composition

### 3.1 Standard Input Schema

All MCP-AQL tools MUST use the [flat input envelope](../schemas/operation-input.schema.json) for single calls. Under [ADR-007](./adr/ADR-007-tiered-schema-fidelity.md), adapters MUST NOT inline a per-operation union in the model-facing tool definition. Discover [parameter schemas](./introspection.md#331-parameter-schemas) for individual operations on demand.

The base `inputSchema` uses MCP's default JSON Schema 2020-12 dialect.

```json
{
  "type": "object",
  "properties": {
    "operation": {
      "type": "string",
      "description": "Operation name to execute"
    },
    "params": {
      "type": "object",
      "description": "Operation parameters",
      "additionalProperties": true
    }
  },
  "required": ["operation"]
}
```

### 3.2 Extended Input Schema

Adapters MAY extend the base schema with additional top-level properties for common cross-cutting concerns:

```json
{
  "type": "object",
  "properties": {
    "operation": {
      "type": "string",
      "description": "Operation name to execute"
    },
    "element_type": {
      "type": "string",
      "description": "Target element type (optional)"
    },
    "params": {
      "type": "object",
      "description": "Operation parameters",
      "additionalProperties": true
    }
  },
  "required": ["operation"]
}
```

### 3.3 Dynamic Operation Enumeration

Adapters MAY use dynamic `enum` generation for the `operation` property to provide client-side validation and autocompletion:

```json
{
  "type": "object",
  "properties": {
    "operation": {
      "type": "string",
      "description": "Operation name to execute",
      "enum": ["list_elements", "get_element", "search_elements", "introspect"]
    },
    "params": {
      "type": "object",
      "description": "Operation parameters"
    }
  },
  "required": ["operation"]
}
```

Enumeration increases registration cost. Every addition, removal, or rename in the enumerated set also changes the endpoint's `inputSchema`, triggering a [tool list notification](#57-tool-list-changes) and invalidating the prompt cache from the changed definition onward. This applies equally to the per-family schemas in [Section 3.4](#34-semantic-endpoint-mode-schema-composition).

For dynamic upstream tool lists, adapters SHOULD keep `operation` a string as in [Section 3.1](#31-standard-input-schema) and expose operation names through introspection alone. Validate names against the current registry at dispatch.

### 3.4 Semantic Endpoint Mode Schema Composition

In semantic endpoint mode, each exposed endpoint family MAY have a schema that enumerates only operations valid for that family:

```json
{
  "name": "mcp_aql_query",
  "inputSchema": {
    "type": "object",
    "properties": {
      "operation": {
        "type": "string",
        "description": "Query-family operation to execute",
        "enum": ["list_elements", "get_element", "search_elements", "introspect"]
      },
      "params": {
        "type": "object"
      }
    },
    "required": ["operation"]
  }
}
```

This approach:
- Helps clients choose the right endpoint but cannot replace server-side validation
- Provides endpoint-specific autocompletion
- Increases token cost proportionally to operation count

---

## 4. Error Mapping

### 4.1 MCP-AQL to MCP Error Mapping

MCP-AQL errors are returned as `CallToolResult` content, not as MCP JSON-RPC errors. The `isError` flag on `CallToolResult` indicates whether the client should treat the response as an error condition.

#### 4.1.1 Mapping Table

| MCP-AQL Response | MCP `isError` | Rationale |
|------------------|---------------|-----------|
| `success: true` | `false` | Normal success |
| `success: false`, recoverable error | `false` | Domain-level error; agent should interpret and recover |
| `success: false`, unrecoverable error | `true` | Protocol failure; agent cannot recover without intervention |

#### 4.1.2 Recoverable vs Unrecoverable Errors

**Recoverable errors** (`isError: false`):
- `NOT_FOUND_RESOURCE` - Resource doesn't exist; agent can try different resource
- `NOT_FOUND_OPERATION` - Unknown name. Discover valid names through introspection.
- `NOT_FOUND_OPERATION_REMOVED` - Previously available operation. Refresh the cached catalog before choosing another operation.
- `VALIDATION_MISSING_PARAM` - Missing parameter; agent can add parameter
- `VALIDATION_INVALID_TYPE` - Wrong type; agent can fix type
- [`VALIDATION_ENDPOINT_MISMATCH`](./error-codes.md#414-validation_endpoint_mismatch) - Check the operation's endpoint via introspection before retrying
- `VALIDATION_AMBIGUOUS_REQUEST` - Choose a single call or a batch
- `VALIDATION_BATCH_NOT_ALLOWED` - Send individual calls to this endpoint
- `VALIDATION_BATCH_SIZE` - Send a nonempty batch within the advertised limit
- `PERMISSION_DENIED` - Access denied; agent can inform user or try alternative
- `RATE_LIMIT_EXCEEDED` - Rate limited; agent can wait and retry
- `CONFIRMATION_REQUIRED` - Needs confirmation; agent can request user confirmation

Both [batch halt variants](./operations.md#752-batch-halting-recommended) return `success: true` and map to `isError: false`. Clients inspect `halted_at.result.error.code` to distinguish token confirmation from `VALIDATION_SINGLE_CALL_REQUIRED`.

**Unrecoverable errors** (`isError: true`):
- MCP request schema failures that prevent dispatch
- Unknown operations with no recovery path
- Internal server errors
- Transport failures

#### 4.1.3 Implementation Guidance

```typescript
function toCallToolResult(response: OperationResult): CallToolResult {
  const result = {
    resultType: "complete" as const,
    structuredContent: response,
    content: [{ type: "text" as const, text: JSON.stringify(response) }]
  };

  if (response.success) {
    return { ...result, isError: false };
  }

  // Determine if error is recoverable
  const recoverableErrors = [
    "NOT_FOUND_RESOURCE",
    "NOT_FOUND_OPERATION",
    "NOT_FOUND_OPERATION_REMOVED",
    "VALIDATION_MISSING_PARAM",
    "VALIDATION_INVALID_TYPE",
    "VALIDATION_ENDPOINT_MISMATCH",
    "VALIDATION_INVALID_VALUE",
    "VALIDATION_AMBIGUOUS_REQUEST",
    "VALIDATION_BATCH_NOT_ALLOWED",
    "VALIDATION_BATCH_SIZE",
    "BATCH_VALIDATION_ERROR", // Legacy empty-batch response
    "PERMISSION_DENIED",
    "RATE_LIMIT_EXCEEDED",
    "RATE_LIMIT_QUOTA_PAUSE",
    "CONFIRMATION_REQUIRED"
  ];

  const isRecoverable = recoverableErrors.includes(response.error.code);

  return {
    ...result,
    isError: !isRecoverable
  };
}
```

### 4.2 MCP JSON-RPC Error Codes

[JSON-RPC 2.0](https://www.jsonrpc.org/specification) reserves `-32768` through `-32000` for predefined errors, including a server-error range that [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/index) divides into two blocks. MCP-AQL adapters MUST NOT use these codes for domain errors.

| JSON-RPC Code | Description | When Used |
|---------------|-------------|-----------|
| `-32700` | Parse error | Invalid JSON |
| `-32600` | Invalid request | Malformed JSON-RPC request |
| `-32601` | Method not found | Unknown MCP method |
| `-32602` | Invalid params | Invalid MCP method parameters, including a missing resource on `resources/read` since MCP 2026-07-28 |
| `-32603` | Internal error | MCP server internal error |
| `-32099` through `-32020` | MCP reserved | Protocol-defined errors such as [`HeaderMismatch`](#15-streamable-http-routing) |
| `-32019` through `-32000` | Legacy server errors | No new allocations. Earlier MCP revisions used `-32002` for a missing resource. |

MCP 2026-07-28 servers MUST NOT emit `-32002`. For [MCP resource reads](https://modelcontextprotocol.io/specification/2026-07-28/server/resources), clients SHOULD still accept that historical code from older servers. Use the originating method and error details to interpret `-32602`. That code alone cannot distinguish an unknown URI from malformed parameters.

MCP-AQL never assigned `-32002` to a domain error, so the change requires no migration. Under [ADR-006](./adr/ADR-006-discriminated-responses.md) and [Section 4.1](#41-mcp-aql-to-mcp-error-mapping), adapters MUST return domain errors in-band as `CallToolResult` content with `success: false` and a string code such as [`NOT_FOUND_RESOURCE`](./error-codes.md#49-not_found_resource).

### 4.3 HTTP Status to MCP-AQL Error Mapping

When adapters wrap HTTP APIs, HTTP status codes SHOULD be mapped to MCP-AQL error codes:

| HTTP Status | MCP-AQL Error Code | Notes |
|-------------|-------------------|-------|
| 400 | `VALIDATION_INVALID_TYPE` | Bad request |
| 401 | `PERMISSION_DENIED` | Authentication required |
| 403 | `PERMISSION_DENIED` | Forbidden |
| 404 | `NOT_FOUND_RESOURCE` | Not found |
| 409 | `CONFLICT_ALREADY_EXISTS` | Conflict |
| 422 | `VALIDATION_INVALID_TYPE` | Unprocessable entity |
| 429 | `RATE_LIMIT_EXCEEDED` | Rate limited |
| 500+ | `INTERNAL_ERROR` | Server errors |

See [Structured Error Codes Specification](./error-codes.md) for the complete error code taxonomy.

---

## 5. Notifications

### 5.1 MCP Progress Protocol

For a [bridged task](#18-mcp-tasks-bridge), use `tasks/get`. The Tasks extension does not support `notifications/progress` or `notifications/message` for the task. The following guidance applies to ordinary in-flight calls.

MCP supports progress notifications for long-running operations via the `notifications/progress` method. MCP-AQL EXECUTE operations SHOULD emit progress notifications when:

- The operation will take significant time (> 1 second)
- The operation has measurable progress stages
- The client provided a progress token

### 5.2 Progress Token Handling

Clients MAY include `params._meta.progressToken` in an MCP request to receive progress updates. It correlates notifications for that request only. Use the [execution handle](./versions/v1.0.0-draft.md#843-state-response-format) for later calls. This example shows the JSON-RPC `params` of a `tools/call` request.

```json
{
  "name": "mcp_aql_execute",
  "arguments": {
    "operation": "execute_agent",
    "params": {
      "element_name": "MyAgent",
      "parameters": { "goal": "Review code" }
    }
  },
  "_meta": {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
    "progressToken": "progress_abc123"
  }
}
```

Adapters receiving a progress token SHOULD emit progress notifications during EXECUTE operations.

### 5.3 Progress Notification Format

Progress notifications MUST follow the MCP progress notification format:

```json
{
  "jsonrpc": "2.0",
  "method": "notifications/progress",
  "params": {
    "progressToken": "progress_abc123",
    "progress": 50,
    "total": 100,
    "message": "Processing step 5 of 10"
  }
}
```

### 5.4 EXECUTE Operation Progress Mapping

For EXECUTE operations with defined state machines, map states to progress:

| EXECUTE State | Progress Range | Description |
|---------------|----------------|-------------|
| Initializing | 0-10% | Setting up execution context |
| Running | 10-90% | Main execution phase |
| Completing | 90-100% | Finalizing and cleaning up |

**Example mapping:**
```typescript
function mapExecutionStateToProgress(state: ExecutionState): number {
  switch (state.status) {
    case "pending": return 0;
    case "initializing": return 5;
    case "running":
      // Calculate progress within running phase
      const runningProgress = state.stepsCompleted / state.totalSteps;
      return 10 + (runningProgress * 80);
    case "completing": return 95;
    case "completed": return 100;
    default: return 0;
  }
}
```

### 5.5 Progress for Non-EXECUTE Operations

READ, CREATE, UPDATE, and DELETE operations MAY emit progress notifications for long-running operations such as:

- Bulk imports (CREATE)
- Large search queries (READ)
- Batch updates (UPDATE)
- Bulk deletions (DELETE)

### 5.6 Batch Progress

Use the request's `progressToken` for the [entire batch](./operations.md#76-batch-progress). For N operations, adapters SHOULD keep `total` fixed at N. The [MCP progress specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/progress) requires each notification for that token to increase `progress` strictly. Forwarding per-operation percentages that reset at the next operation violates this rule.

For finer updates, add the fraction of the current operation completed to the count of completed operations. For example, halfway through the second operation, report `progress: 1.5`. Suppress any update that would repeat or decrease the last value.

### 5.7 Tool List Changes

An adapter acts as a client of the wrapped server and as a server to its own clients. Each server advertises its own [MCP tools capability](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). In MCP 2026-07-28, clients opt in to tool list changes via `subscriptions/listen`. The [dynamic operation set rules](./versions/v1.0.0-draft.md#74-dynamic-operation-sets) apply on both sides of the adapter.

#### 5.7.1 Upstream Refresh

When a wrapped server advertises `capabilities.tools.listChanged: true` and sends `notifications/tools/list_changed`, the adapter MUST re-fetch `tools/list` from the first page through the last. The notification carries no tool definitions. The adapter MUST rebuild the operation registry and introspection catalog and publish them atomically with the [operation set version](./introspection.md#412-operation-set-version), if provided.

Keep serving the last complete snapshot if a page or rebuild fails. If another notification arrives during the refresh, schedule a fresh pass so an earlier response cannot overwrite a later update. Hosts that generate adapters can [reuse a cached adapter](./adapter/generator.md#54-caching-generated-adapters) keyed by the canonical hash of the complete upstream tool list.

An in-flight call keeps the binding it resolved before the swap. Return its actual result, including any upstream failure, without replaying the call. A later invocation of a removed operation MUST return [`NOT_FOUND_OPERATION_REMOVED`](./error-codes.md#413-not_found_operation_removed) without dispatch if the name was visible to this caller in the same [application context](./versions/v1.0.0-draft.md#233-session-scoped-state). Track removed names until they reappear or that context ends. Check for removal before reporting an unknown name or an `enum` mismatch on calls that reach the adapter.

#### 5.7.2 Client Notifications and Prompt Caching

Adapters SHOULD NOT forward upstream `notifications/tools/list_changed` when their own tool definitions are unchanged. An adapter whose definitions can change MUST advertise its own `capabilities.tools.listChanged: true`. It MUST emit `notifications/tools/list_changed` to the client if and only if its exposed MCP tool definitions change. Publish the new definitions through `tools/list` before sending the notification.

| Change | Client notification |
|--------|---------------------|
| Add `list_issues` behind the existing `mcp_aql_read` tool with discovery through `introspect` alone | No |
| Change a parameter documented only by introspection | No |
| Add `list_issues` to the tool's [`operation` enum](#33-dynamic-operation-enumeration) or description | Yes |
| Add, remove, or rename an endpoint, or change its schemas or annotations | Yes |

When a host places discrete MCP tools at the start of a prompt, changing one definition can force the model to process the entire following context again. With fixed CRUDE endpoints, the host can keep the tool definitions and their order byte-for-byte identical. The updated catalog arrives in an introspection result later in the conversation, preserving eligibility for a full cache hit on the unchanged prompt prefix.

---

## 6. Multi-Adapter Deployment

### 6.1 The Collision Problem

When a host uses multiple MCP-AQL adapters, tool names may collide. Two adapters both registering `mcp_aql_read` or `mcp_aql_query` creates ambiguity.

### 6.2 Tool Name Prefixing

Implementations SHOULD support a tool name prefix to keep registered names distinct, including for legacy clients. With the standard profile, this configuration prefixes all five names.

**Environment Variable:**
```
MCP_AQL_TOOL_PREFIX=github_
```

**Result:**
```
github_mcp_aql_create
github_mcp_aql_read
github_mcp_aql_update
github_mcp_aql_delete
github_mcp_aql_execute
```

### 6.3 Configuration Methods

Adapters SHOULD support prefix configuration via:

1. Environment variable: `MCP_AQL_TOOL_PREFIX`
2. Configuration file
3. Programmatic API

**Priority order:** Environment variable > Configuration file > Default (no prefix)

### 6.4 Prefix Format Requirements

Tool name prefixes:
- MUST contain only lowercase letters, numbers, and underscores
- MUST end with an underscore
- SHOULD be short (< 20 characters)
- SHOULD be descriptive of the adapter's domain

**Examples:**
- `github_` for GitHub API adapter
- `jira_` for Jira adapter
- `slack_` for Slack adapter
- `db_` for database adapter

### 6.5 Client-Side Disambiguation

Scope discovery to the configured MCP server and caller. Two independent servers can use the same extension identifier and tool names. When a gateway exposes both adapters on one server, it publishes one [extension declaration](#171-server-declaration) with both groups in `adapters`. For example, its `capabilities.extensions` map can contain the following bindings.

```json
{
  "org.mcpaql/crude": {
    "revision": "1.0.0",
    "adapters": [
      {
        "create": "github_mcp_aql_create",
        "read": "github_mcp_aql_read",
        "update": "github_mcp_aql_update",
        "delete": "github_mcp_aql_delete",
        "execute": "github_mcp_aql_execute"
      },
      {
        "create": "jira_mcp_aql_create",
        "read": "jira_mcp_aql_read",
        "update": "jira_mcp_aql_update",
        "delete": "jira_mcp_aql_delete",
        "execute": "jira_mcp_aql_execute"
      }
    ]
  }
}
```

Use the declared groups directly. Check names against the complete `tools/list` for that server and caller. If names collide or a binding is stale, discard the affected mapping and refresh discovery. Never guess a replacement for a missing tool.

Without a usable declaration, clients can group tools by the prefix configured with `MCP_AQL_TOOL_PREFIX` and follow their descriptions. A matching name alone proves neither extension support nor permission to call a tool.

### 6.6 Introspection Disambiguation

Each adapter's introspection returns only its own operations. Clients discover the full operation space by querying each adapter:

```javascript
// tools/call name: github_mcp_aql_read
{ operation: "introspect", params: { query: "operations" } }
// Returns: list_repos, get_repo, create_issue, etc.

// tools/call name: jira_mcp_aql_read
{ operation: "introspect", params: { query: "operations" } }
// Returns: list_projects, get_issue, create_ticket, etc.
```

---

## 7. Conformance Requirements

### 7.1 MUST Requirements

Conforming implementations MUST:

1. Include `introspect` operation reference in tool descriptions
2. Use the standard input schema structure (`operation`, `params`)
3. Return domain errors as `CallToolResult` content, not JSON-RPC errors
4. Map `success: false` responses to `CallToolResult` with appropriate `isError` flag
5. Use unique tool names when multiple adapters share a tool list
6. Refresh [dynamic operation sets](#571-upstream-refresh) atomically and preserve in-flight calls
7. Notify clients [if and only if the adapter's tool definitions change](#572-client-notifications-and-prompt-caching)
8. Follow the [POST header](#15-streamable-http-routing) and [native result caching](#16-result-caching) requirements when using the corresponding MCP 2026-07-28 transport and methods
9. Follow the [cache lifetime and invalidation rules](#16-result-caching) when caching MCP-AQL results
10. Return conforming [`structuredContent`](#25-output-schema) when declaring `outputSchema`
11. Keep [schema references local and validation bounded](#26-schema-reference-resolution)
12. Follow [CRUDE declaration and fallback rules](#17-crude-extension-negotiation) when implementing the extension and keep standard tools usable without negotiation

### 7.2 SHOULD Requirements

Conforming implementations SHOULD:

1. Use the standard tool names (`mcp_aql_create`, etc.) when exposing the CRUDE profile
2. Include MCP tool annotations for permission hints
3. Support the `MCP_AQL_TOOL_PREFIX` environment variable
4. Emit progress notifications for long-running EXECUTE operations
5. Map HTTP errors to MCP-AQL error codes consistently
6. Use [introspection-only discovery](#33-dynamic-operation-enumeration) for dynamic operation names
7. Include both [`ttlMs` and `cacheScope`](./versions/v1.0.0-draft.md#54-cache-metadata) on successful standalone introspection and list-shaped READ results
8. Compare [operation set versions](./versions/v1.0.0-draft.md#75-operation-set-version) for equality when refreshing a cached catalog
9. Declare the [discriminated output schema](#25-output-schema) and include a text copy of structured results

### 7.3 MAY Requirements

Conforming implementations MAY:

1. Use dynamic `enum` generation for operation names
2. Extend the input schema with additional top-level properties
3. Emit progress notifications for non-EXECUTE operations
4. Support additional prefix configuration methods

---

## References

- [MCP-AQL Specification v1.0.0-draft](versions/v1.0.0-draft.md)
- [Endpoint Modes Specification](endpoint-modes.md)
- [Operations Specification](operations.md)
- [Structured Error Codes Specification](error-codes.md)
- [Model Context Protocol Specification](https://modelcontextprotocol.io/specification/2026-07-28)
