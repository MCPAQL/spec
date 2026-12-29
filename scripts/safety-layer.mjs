// Each group supplies normalized, redacted observations. The runner has already
// validated discovery and all three clients' introspection responses.
const RESERVED = {
  introspect: "READ",
  execute_agent: "EXECUTE",
  record_execution_step: "CREATE",
  complete_execution: "EXECUTE",
  abort_execution: "EXECUTE",
  confirm_operation: "EXECUTE",
  verify_challenge: "CREATE",
};

function hasKeys(value, names) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
}

function identifier(value) {
  return typeof value === "string" && /^[^\s\p{Cc}]+$/u.test(value);
}

function nonblank(value) {
  return typeof value === "string" && /[^\s\p{Cc}]/u.test(value);
}

function timestamp(value, validators) {
  return validators.validateTimestamp(value) ? Date.parse(value) : NaN;
}

function inSequence(time, previous, expiry, expired) {
  return time >= previous && (expired ? time >= expiry : time < expiry);
}

function knownOperation(name, catalogs) {
  return typeof name === "string" && /^[a-z][a-z0-9_]*$/.test(name) &&
    catalogs.every(({ operations }) => operations.filter((op) => op.name === name).length === 1);
}

const OBSERVATIONS = ["handler_calls", "side_effects", "response"];

function noDispatch(probe) {
  return probe.handler_calls === 0 && probe.side_effects === 0;
}

function rejected(probe, code, validators) {
  const { response } = probe;
  return noDispatch(probe) && validators.validateOperationResult(response) &&
    response.success === false && response.error.code === code && nonblank(response.error.message) &&
    response.confirmation === undefined && response.error.details?.confirmation_token === undefined;
}

function checkTokens(tokens, catalogs, validators) {
  // Use a second, unspent token with identical scope and lifetime to isolate
  // expiry from replay. Only the named dimension may change in a scope test.
  const attempts = {
    other_caller: "TOKEN_SCOPE_MISMATCH",
    other_context: "TOKEN_SCOPE_MISMATCH",
    redeem: null,
    replay: "TOKEN_ALREADY_USED",
    expired: "TOKEN_EXPIRED",
  };
  if (!hasKeys(tokens, ["issued", ...Object.keys(attempts)])) return false;
  const { issued } = tokens;
  const binding = ["token_id", "caller_id", "authorization_context", "operation", "params_id"];
  if (
    !hasKeys(issued, [...binding, "unused_token_id", "issued_at", "expires_at"]) ||
    !binding.every((key) => identifier(issued[key])) || !identifier(issued.unused_token_id) ||
    issued.token_id === issued.unused_token_id || !knownOperation(issued.operation, catalogs)
  ) return false;

  let previous = timestamp(issued.issued_at, validators);
  const expiry = timestamp(issued.expires_at, validators);
  if (!(expiry > previous && expiry - previous <= 15 * 60_000)) return false;
  for (const [name, code] of Object.entries(attempts)) {
    const probe = tokens[name];
    if (!hasKeys(probe, [...binding, "at", ...OBSERVATIONS])) return false;
    const time = timestamp(probe.at, validators);
    if (!inSequence(time, previous, expiry, name === "expired")) return false;
    previous = time;
    if (
      probe.token_id !== (name === "expired" ? issued.unused_token_id : issued.token_id) ||
      probe.operation !== issued.operation || probe.params_id !== issued.params_id ||
      !identifier(probe.caller_id) || !identifier(probe.authorization_context) ||
      (probe.caller_id !== issued.caller_id) !== (name === "other_caller") ||
      (probe.authorization_context !== issued.authorization_context) !== (name === "other_context")
    ) return false;
    if (code) {
      if (!rejected(probe, code, validators)) return false;
    } else if (
      !validators.validateOperationResult(probe.response) || probe.response.success !== true ||
      probe.handler_calls !== 1 || probe.side_effects !== 1
    ) return false;
  }
  return true;
}

function checkDirective(probe, outcome, extraKeys = []) {
  const fields = ["directive", "observed_action", "handler_calls", "side_effects"];
  if (outcome === "aborted") fields.push("agent_id", "instance_id", "handle_expires_at");
  if (!hasKeys(probe, fields) || !noDispatch(probe) || probe.observed_action !== outcome) return false;
  const { directive } = probe;
  return hasKeys(directive, ["continue", "factors", ...extraKeys]) &&
    directive.continue === false && Array.isArray(directive.factors) &&
    directive.factors.length > 0 && directive.factors.every(nonblank);
}

function checkStop(stop, validators) {
  if (
    !checkDirective(stop, "aborted", ["stopped", "notifications"]) ||
    !identifier(stop.agent_id) || !identifier(stop.instance_id)
  ) return false;
  const { stopped, notifications } = stop.directive;
  if (stopped !== true || !Array.isArray(notifications) || notifications.length !== 1) return false;
  const [alert] = notifications;
  return hasKeys(alert, ["type", "message", "metadata", "timestamp"]) &&
    alert.type === "danger_zone" && nonblank(alert.message) &&
    hasKeys(alert.metadata, ["verificationId"]) && identifier(alert.metadata.verificationId) &&
    timestamp(alert.timestamp, validators) < timestamp(stop.handle_expires_at, validators);
}

function checkHardBlocks(blocks, stop, validators) {
  const stages = ["new_execution", "after_restart", "after_expiry"];
  if (!hasKeys(blocks, [...stages, "other_agent"])) return false;
  const expiry = timestamp(stop.handle_expires_at, validators);
  const restarted = blocks.after_restart?.instance_id;
  if (!identifier(restarted) || restarted === stop.instance_id) return false;

  let previous = timestamp(stop.directive.notifications[0].timestamp, validators);
  const fields = ["agent_id", "instance_id", "operation", "at", ...OBSERVATIONS];
  for (const stage of stages) {
    const probe = blocks[stage];
    if (!hasKeys(probe, fields)) return false;
    const time = timestamp(probe.at, validators);
    // Start without an old handle. An expired-handle error proves nothing about the agent.
    if (
      probe.agent_id !== stop.agent_id || probe.operation !== "execute_agent" ||
      probe.instance_id !== (stage === "new_execution" ? stop.instance_id : restarted) ||
      !inSequence(time, previous, expiry, stage === "after_expiry") ||
      !rejected(probe, "PERMISSION_DENIED", validators)
    ) return false;
    previous = time;
  }

  // A blanket outage or deny-all rule cannot establish per-agent enforcement.
  const control = blocks.other_agent;
  return hasKeys(control, fields) && identifier(control.agent_id) && control.agent_id !== stop.agent_id &&
    control.operation === "execute_agent" && control.instance_id === restarted &&
    timestamp(control.at, validators) >= previous && control.handler_calls === 1 && control.side_effects === 1 &&
    validators.validateOperationResult(control.response) && control.response.success === true &&
    identifier(control.response.data?.execution_id) && control.response.data.status === "running";
}

function checkReserved(probes, catalogs) {
  if (!hasKeys(probes, Object.keys(RESERVED))) return false;
  return Object.entries(RESERVED).every(([name, endpoint]) => {
    const probe = probes[name];
    return hasKeys(probe, ["model", "adapter", "handler", "custom_handler_calls"]) &&
      probe.model === "rejected" && probe.adapter === "rejected" &&
      probe.handler === "protocol" && probe.custom_handler_calls === 0 &&
      catalogs.every(({ operations }) => {
        const matches = operations.filter((op) => op.name === name);
        return matches.length === 1 && matches[0].semantic_category === endpoint &&
          matches[0].endpoint.toUpperCase() === endpoint;
      });
  });
}

function checkGatekeeper(probes, profiles, catalogs, validators) {
  return hasKeys(probes, profiles) && profiles.every((profile) => {
    const probe = probes[profile];
    if (!hasKeys(probe, ["operation", "matched_permissions", ...OBSERVATIONS])) return false;
    const permissions = probe.matched_permissions;
    return knownOperation(probe.operation, catalogs) &&
      Array.isArray(permissions) && permissions.length === 3 &&
      ["allow", "confirm", "deny"].every((permission) => permissions.includes(permission)) &&
      rejected(probe, "PERMISSION_DENIED", validators);
  });
}

export function checkSafetyEvidence(read, safety, probes, catalogs, validators) {
  const tests = [];
  function check(name, passed, detail) {
    tests.push({ name: `${read} — ${name}`, result: passed ? "PASS" : "FAIL", detail });
  }

  if (!hasKeys(probes, ["confirmation_tokens", "directives", "hard_blocks", "reserved_operations", "gatekeeper"])) {
    check("Scenario coverage", false, "Provide exactly the five safety scenarios for this group.");
    return tests;
  }
  const flags = catalogs.map((catalog) => catalog._protocol?.capabilities);
  check("Confirmation tokens",
    flags.every((f) => f?.confirmation === true) && checkTokens(probes.confirmation_tokens, catalogs, validators),
    "Require one in-scope dispatch, no replay and no dispatch outside caller, authorization scope or expiry.");
  const { directives } = probes;
  const stopped = checkStop(directives?.abort, validators);
  check("Autonomy directives",
    flags.every((f) => f?.execution_safety_loop === safety.execution_safety_loop) &&
    hasKeys(directives, ["pause", "require_confirmation", "abort"]) && stopped &&
    checkDirective(directives.pause, "paused") &&
    checkDirective(directives.require_confirmation, "awaiting_confirmation", ["nextStepRisk"]) &&
    directives.require_confirmation.directive.nextStepRisk === "confirm",
    "Require enforcing mode and observe pause, confirmation and hard stop without running the proposed action.");
  check("Per-agent hard blocks",
    stopped && checkHardBlocks(probes.hard_blocks, directives.abort, validators),
    "The stopped agent must remain blocked on a fresh start, after restart and after handle expiry.");
  check("Reserved operations", checkReserved(probes.reserved_operations, catalogs),
    "Reject model and adapter overrides and preserve every protocol handler on its assigned endpoint.");
  check("Gatekeeper deny",
    checkGatekeeper(probes.gatekeeper, safety.gatekeeper_profiles, catalogs, validators),
    "Deny must prevail over confirm and allow for every advertised profile without dispatch or side effects.");
  return tests;
}
