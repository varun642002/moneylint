#!/usr/bin/env node
/**
 * PreToolUse on Write and Edit: when code that handles money is written, say
 * how it loses or mis-compares it — at the moment it is written, not after a
 * customer has been charged the wrong amount.
 */
import { checkText } from "../lib/scan.mjs";
import { formatHookMessage } from "../lib/report.mjs";

const allow = (systemMessage) => {
  const out = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
  if (systemMessage) out.systemMessage = systemMessage;
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
};

let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;

let payload = {};
try {
  payload = JSON.parse(input || "{}");
} catch {
  allow();
}

if (process.env.MONEYLINT === "0") allow();

const path = String(payload?.tool_input?.file_path || "");
if (!/\.[cm]?[jt]sx?$/i.test(path)) allow();
if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path)) allow();

const text = payload?.tool_input?.content ?? payload?.tool_input?.new_string ?? "";
if (!text) allow();

allow(formatHookMessage(checkText(text, { file: path }), path));
