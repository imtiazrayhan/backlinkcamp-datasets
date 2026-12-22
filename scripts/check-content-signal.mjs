#!/usr/bin/env node
/**
 * Audit Content-Signal preferences across /robots.txt and HTTP response headers
 * (both Accept: text/html and Accept: text/markdown) and compare them against
 * RFC 9309 Disallow rules for GPTBot, OAI-SearchBot, ClaudeBot, Claude-SearchBot,
 * and PerplexityBot. Node 20+, zero packages.
 *
 *   node check-content-signal.mjs https://example.com/
 *   node check-content-signal.mjs --json https://a.example/ https://b.example/
 *
 * Exit 0: valid Content-Signal found with no contradiction against robots.txt.
 * Exit 1: missing Content-Signal, malformed directive, conflict, or non-200 origin.
 * Exit 2: invalid input.
 *
 * See https://www.backlinkcamp.com/blog/content-signal-headers-and-ai-robots-directives
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_UA =
  "BacklinkCampResearch/1.0 (+https://www.backlinkcamp.com/blog/content-signal-headers-and-ai-robots-directives)";
const TIMEOUT_MS = 12000;
const VALID_KEYS = new Set(["ai-train", "search", "ai-input"]);
const VALID_VALS = new Set(["yes", "no"]);

export function parseContentSignalValue(raw) {
  if (!raw || !raw.trim()) return { present: false, directives: {}, malformed: [] };
  const directives = {};
  const malformed = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = /^([a-z0-9-]+)\s*=\s*([a-z0-9-]+)$/i.exec(trimmed);
    if (!m) {
      malformed.push(trimmed);
      continue;
    }
    const key = m[1].toLowerCase();
    const val = m[2].toLowerCase();
    if (!VALID_KEYS.has(key) || !VALID_VALS.has(val)) {
      malformed.push(trimmed);
    } else {
      directives[key] = val;
    }
  }
  return { present: true, directives, malformed };
}

export function parseRobotsContentSignals(text) {
  const lines = text.split(/\r?\n/);
  const signals = [];
  const botBlocks = new Set();
  const botGroups = {};
  let currentAgents = [];
  let seenRule = false;
  let hasUsageAiTraining = false;

  for (const raw of lines) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const ua = /^user-agent\s*:\s*(.+)$/i.exec(line);
    if (ua) {
      const token = ua[1].trim().toLowerCase();
      if (token === "__usage_ai-training") hasUsageAiTraining = true;
      if (seenRule) {
        currentAgents = [];
        seenRule = false;
      }
      currentAgents.push(token);
      continue;
    }
    const cs = /^content-signal\s*:\s*(.+)$/i.exec(line);
    if (cs) {
      signals.push({
        agents: currentAgents.length ? [...currentAgents] : ["(global)"],
        raw: cs[1].trim(),
        parsed: parseContentSignalValue(cs[1].trim()),
      });
      continue;
    }
    const rule = /^(allow|disallow)\s*:\s*(.*)$/i.exec(line);
    if (rule) {
      seenRule = true;
      const type = rule[1].toLowerCase();
      const target = rule[2].trim();
      for (const a of currentAgents) {
        if (!botGroups[a]) botGroups[a] = [];
        botGroups[a].push({ type, target });
      }
    }
  }

  for (const bot of ["gptbot", "oai-searchbot", "claudebot", "claude-searchbot", "perplexitybot"]) {
    const rules = botGroups[bot];
    if (!rules) continue;
    const blockedRoot = rules.some((r) => r.type === "disallow" && r.target === "/");
    const allowedRoot = rules.some((r) => r.type === "allow" && r.target === "/");
    if (blockedRoot && !allowedRoot) botBlocks.add(bot);
  }

  return {
    signals,
    hasUsageAiTraining,
    blockedBots: [...botBlocks].sort(),
  };
}

async function fetchOne(url, accept, ua) {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": ua, accept },
    });
    const text = accept === "text/plain" ? await res.text() : "";
    if (accept !== "text/plain") await res.body?.cancel().catch(() => {});
    return {
      status: res.status,
      finalUrl: res.url,
      contentType: (res.headers.get("content-type") || "").toLowerCase(),
      contentSignal: res.headers.get("content-signal") || "",
      vary: res.headers.get("vary") || "",
      text,
      error: "",
    };
  } catch (e) {
    return {
      status: 0,
      finalUrl: "",
      contentType: "",
      contentSignal: "",
      vary: "",
      text: "",
      error: e?.cause?.code || e?.name || "error",
    };
  }
}

export async function probeContentSignal(url, ua = DEFAULT_UA) {
  const origin = new URL(url).origin;
  const htmlRes = await fetchOne(url, "text/html,application/xhtml+xml,*/*;q=0.8", ua);
  const mdRes = await fetchOne(url, "text/markdown", ua);
  const robRes = await fetchOne(`${origin}/robots.txt`, "text/plain", ua);

  const htmlCs = parseContentSignalValue(htmlRes.contentSignal);
  const mdCs = parseContentSignalValue(mdRes.contentSignal);
  const rob = robRes.status === 200 ? parseRobotsContentSignals(robRes.text) : { signals: [], hasUsageAiTraining: false, blockedBots: [] };

  const robFirst = rob.signals[0]?.parsed ?? { present: false, directives: {}, malformed: [] };
  const robRaw = rob.signals.map((s) => `${s.agents.join("+")}: ${s.raw}`).join(" | ");
  const hasAnySignal = htmlCs.present || mdCs.present || rob.signals.length > 0;
  const malformed = [...htmlCs.malformed, ...mdCs.malformed, ...rob.signals.flatMap((s) => s.parsed.malformed)];

  // Check contradictions: robots.txt says ai-train=yes while Disallow: / blocks GPTBot or ClaudeBot;
  // or Content-Signal ai-train=no while HTML/MD header says ai-train=yes.
  const conflicts = [];
  const primaryTrain = robFirst.directives["ai-train"] ?? htmlCs.directives["ai-train"] ?? mdCs.directives["ai-train"] ?? "";
  if (primaryTrain === "yes" && (rob.blockedBots.includes("gptbot") || rob.blockedBots.includes("claudebot"))) {
    conflicts.push("ai-train=yes-vs-blocked-training-bot");
  }
  if (robFirst.directives["ai-train"] && mdCs.directives["ai-train"] && robFirst.directives["ai-train"] !== mdCs.directives["ai-train"]) {
    conflicts.push("robots-vs-markdown-ai-train-mismatch");
  }
  if (robFirst.directives["ai-train"] && htmlCs.directives["ai-train"] && robFirst.directives["ai-train"] !== htmlCs.directives["ai-train"]) {
    conflicts.push("robots-vs-html-ai-train-mismatch");
  }
  if (robFirst.directives["search"] === "yes" && (rob.blockedBots.includes("oai-searchbot") || rob.blockedBots.includes("claude-searchbot") || rob.blockedBots.includes("perplexitybot"))) {
    conflicts.push("search=yes-vs-blocked-search-bot");
  }

  let outcome;
  if (robRes.status !== 200 && htmlRes.status !== 200) outcome = `not-testable-http-${htmlRes.status || robRes.status || htmlRes.error}`;
  else if (malformed.length) outcome = "malformed-content-signal";
  else if (conflicts.length) outcome = "signal-conflict";
  else if (hasAnySignal) outcome = "content-signal-valid";
  else outcome = "no-content-signal";

  return {
    url,
    html_status: htmlRes.status || `error:${htmlRes.error}`,
    html_content_signal: htmlRes.contentSignal,
    md_status: mdRes.status || `error:${mdRes.error}`,
    md_is_markdown: mdRes.status === 200 && mdRes.contentType.includes("text/markdown"),
    md_content_signal: mdRes.contentSignal,
    robots_status: robRes.status || `error:${robRes.error}`,
    robots_signal_count: rob.signals.length,
    robots_content_signal: robRaw,
    robots_ai_train: robFirst.directives["ai-train"] || "",
    robots_search: robFirst.directives["search"] || "",
    robots_ai_input: robFirst.directives["ai-input"] || "",
    robots_has_usage_ai_training: rob.hasUsageAiTraining,
    blocked_bots: rob.blockedBots.join(";"),
    malformed: malformed.join(";"),
    conflicts: conflicts.join(";"),
    outcome,
  };
}

export const CSV_COLUMNS = [
  "url", "html_status", "html_content_signal", "md_status", "md_is_markdown", "md_content_signal",
  "robots_status", "robots_signal_count", "robots_content_signal",
  "robots_ai_train", "robots_search", "robots_ai_input",
  "robots_has_usage_ai_training", "blocked_bots", "malformed", "conflicts", "outcome",
];

export function toCsvRow(rec, columns = CSV_COLUMNS) {
  return columns
    .map((c) => {
      const v = String(rec[c] ?? "");
      return /[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
    })
    .join(",");
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const urls = args.filter((a) => !a.startsWith("--"));
  if (!urls.length || urls.some((u) => !/^https?:\/\//i.test(u))) {
    console.error("Usage: node check-content-signal.mjs [--json] https://example.com/ [...]");
    process.exit(2);
  }
  let failed = false;
  for (const url of urls) {
    const rec = await probeContentSignal(url);
    if (rec.outcome !== "content-signal-valid") failed = true;
    if (json) console.log(JSON.stringify(rec));
    else {
      console.log(`${url}\n  outcome              ${rec.outcome}`);
      console.log(`  HTML (${rec.html_status})          Content-Signal: ${rec.html_content_signal || "(none)"}`);
      console.log(`  Markdown (${rec.md_status}, md=${rec.md_is_markdown}) Content-Signal: ${rec.md_content_signal || "(none)"}`);
      console.log(`  robots.txt (${rec.robots_status})    ${rec.robots_content_signal || "(none)"}`);
      console.log(`  __usage_ai-training  ${rec.robots_has_usage_ai_training}`);
      if (rec.blocked_bots) console.log(`  Disallow / bots      ${rec.blocked_bots}`);
      if (rec.conflicts) console.log(`  Conflicts            ${rec.conflicts}`);
      if (rec.malformed) console.log(`  Malformed            ${rec.malformed}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
