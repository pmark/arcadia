/**
 * Turns a loop rail's refusal into words the coordinator can act on.
 *
 * The rails (src/loop/rails.ts, src/spend/spendGuard.ts) speak to someone at a
 * shell: "Run arcadia spend check ... and fix what it names". The operator
 * reads Rowan on a phone and shouldn't be handed commands. So a spend refusal
 * is rewritten here into what went wrong, in plain words, and what Rowan does
 * next: try once more when the cause can be a one-off, otherwise tell the
 * operator the one thing to change. Other refusals pass through unchanged,
 * with the same reminder not to hand out commands.
 */

const SPEND_REFUSAL = /the spend check for (\w+) (could spend money \(([^)]*)\)|could not be proven free of spend \(unknown: ([^)]*)\))/;

/** What each probe failure means on the operator's machine, in plain words. */
const UNKNOWN_PLAIN: Record<string, string> = {
  "not_subscription_auth:probe_failed": "the check that asks Claude Code whether it is signed in failed or timed out",
  "not_subscription_auth:unreadable": "Claude Code's answer to the sign-in check couldn't be read",
  "not_subscription_auth:binary_missing": "the app can't find Claude Code on this machine (it isn't on the app's PATH)",
  "extra_usage_enabled:source_missing": "Claude Code's account file (~/.claude.json) is missing, so extra usage can't be checked",
  "extra_usage_enabled:unreadable": "Claude Code's account file doesn't say whether extra usage is on (opening Claude Code once refreshes it)",
  "api_key_helper:unreadable": "one of Claude Code's settings files doesn't parse"
};

const RISK_PLAIN: Record<string, string> = {
  api_key_in_launch_env: "an API key is set in the app's environment, so work could bill the API",
  third_party_provider: "the app's environment routes Claude to another provider (Bedrock, Vertex or a custom base URL)",
  api_key_helper: "a Claude Code settings file names an apiKeyHelper, so work could bill the API",
  not_subscription_auth: "Claude Code on this machine isn't signed in with the subscription",
  extra_usage_enabled: "extra usage is on in the Claude account, so work could be billed beyond the plan",
  purchased_credits_available: "the Codex account has purchased credits that work could spend",
  paid_model_route: "the chosen model goes through a paid route"
};

/** A probe failure that can pass on a second try. */
const ONE_OFF = /:(probe_failed|unreadable)$/;

export interface PlainRefusal {
  /** What Rowan reads as the verb's result. */
  text: string;
  /** True when trying once more may work. */
  retry: boolean;
}

export function plainRefusal(reason: string): PlainRefusal {
  const match = SPEND_REFUSAL.exec(reason);
  if (!match) {
    return { text: `${reason} (Tell the operator why in plain words; never hand them a shell command.)`, retry: false };
  }
  const provider = match[1];
  if (match[3] !== undefined) {
    const codes = match[3].split(",").map((code) => code.trim()).filter(Boolean);
    const why = codes.map((code) => RISK_PLAIN[code] ?? code).join("; ");
    return {
      text: `The spend guard stopped it: ${why}. Arcadia only starts ${provider} work that can't spend money. Tell the operator that in one plain sentence and the one setting to change; don't hand them a command, and don't try again until they say it's changed.`,
      retry: false
    };
  }
  const probes = (match[4] ?? "").split(",").map((probe) => probe.trim()).filter(Boolean);
  const why = probes.map((probe) => UNKNOWN_PLAIN[probe] ?? `the ${probe.split(":")[0].replace(/_/g, " ")} check couldn't run`).join("; ") || "a check didn't answer";
  const retry = probes.length > 0 && probes.every((probe) => ONE_OFF.test(probe));
  const signInOnly = probes.every((probe) => probe.startsWith("not_subscription_auth:"));
  return {
    text: retry
      ? `The spend guard couldn't confirm the work is free of spend: ${why}. This is usually a one-off. Call the same tool once more now, with the same words. If it's refused again, tell the operator in one plain sentence what it says then, and ${signInOnly ? "that opening Claude Code on that machine and checking it's signed in usually fixes it" : "the one thing to fix on that machine"}; never hand them a command.`
      : `The spend guard couldn't confirm the work is free of spend: ${why}. Tell the operator that in one plain sentence and the one thing to do on their machine; never hand them a command.`,
    retry
  };
}
