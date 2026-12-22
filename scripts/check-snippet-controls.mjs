#!/usr/bin/env node
/**
 * Audit snippet, archive, and Bing AI usage directives on a URL (and optionally
 * its origin /robots.txt). Node 20+, zero packages.
 *
 *   node check-snippet-controls.mjs https://example.com/page
 *   node check-snippet-controls.mjs --json https://example.com/a https://example.com/b
 *
 * Exit 0: no legacy noarchive/nocache cutoff flags detected on a testable page.
 * Exit 1: legacy noarchive/nocache detected (Bing cutoff risk) or URL not HTTP 200.
 * Exit 2: invalid input.
 *
 * Checks:
 *   - HTTP X-Robots-Tag header directives (robots, googlebot, bingbot)
 *   - HTML <meta name="robots|googlebot|bingbot|..."> directives
 *   - Count of data-nosnippet attributes in raw HTML (no JS execution)
 *   - Presence of __usage_ai-training in origin /robots.txt
 *
 * Scope: inspects raw server HTML and headers sent to one HTTP client at one
 * moment. Cannot inspect JS-injected meta tags or Bing Webmaster Tools state.
 * See https://www.backlinkcamp.com/blog/snippet-controls-nosnippet-and-bing-ai-grounding
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_UA =
  "BacklinkCampResearch/1.0 (+https://www.backlinkcamp.com/blog/snippet-controls-nosnippet-and-bing-ai-grounding)";
const TIMEOUT_MS = 12000;
const TARGET_TOKENS = [
  "nosnippet",
  "max-snippet",
  "noarchive",
  "nocache",
  "noindex",
  "ai-training",
  "ai-grounding",
];

function stripNonMarkup(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
}

function parseMetaTags(html) {
  const hits = [];
  const metaRe = /<meta\b[^>]*>/gi;
  let m;
  while ((m = metaRe.exec(html))) {
    const tag = m[0];
    const nameMatch = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const name = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? "").trim().toLowerCase();
    const content = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? "").trim();
    if (!content) continue;
    if (["robots", "googlebot", "bingbot", "googlebot-news", "msnbot"].includes(name)) {
      hits.push({ name, content });
    }
  }
  return hits;
}

function detectDirectives(sources) {
  const joined = sources.join(" , ").toLowerCase();
  const found = [];
  for (const tok of TARGET_TOKENS) {
    const re = new RegExp(`(?:^|[\\s,:;])${tok}(?:$|[\\s,:;=])`, "i");
    if (re.test(joined)) found.push(tok);
  }
  const maxSnippetMatch = /max-snippet\s*:\s*(-?\d+)/i.exec(joined);
  const aiTrainingMatch = /ai-training\s*:\s*(allow|disallow)/i.exec(joined);
  const aiGroundingMatch = /ai-grounding\s*:\s*(allow|disallowextended|disallow)/i.exec(joined);
  return {
    found,
    maxSnippetValue: maxSnippetMatch ? maxSnippetMatch[1] : "",
    aiTrainingValue: aiTrainingMatch ? aiTrainingMatch[1] : "",
    aiGroundingValue: aiGroundingMatch ? aiGroundingMatch[1] : "",
  };
}

export function parseRobotsAiTraining(robotsText) {
  const lines = robotsText.split(/\r?\n/);
  let inGroup = false;
  let hasHeader = false;
  let rule = "";
  for (const raw of lines) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const ua = /^user-agent\s*:\s*(.+)$/i.exec(line);
    if (ua) {
      const token = ua[1].trim().toLowerCase();
      if (token === "__usage_ai-training") {
        hasHeader = true;
        inGroup = true;
      } else if (inGroup && rule) {
        inGroup = false;
      }
      continue;
    }
    if (inGroup) {
      const d = /^(disallow|allow)\s*:\s*(.*)$/i.exec(line);
      if (d) {
        const val = `${d[1].toLowerCase()}:${d[2].trim()}`;
        rule = rule ? `${rule};${val}` : val;
      }
    }
  }
  return { hasAiTrainingGroup: hasHeader, rule };
}

async function fetchText(url, ua = DEFAULT_UA) {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": ua, accept: "text/html,text/plain;q=0.8,*/*;q=0.5" },
    });
    const text = await res.text();
    return {
      status: res.status,
      finalUrl: res.url,
      xRobotsTag: res.headers.get("x-robots-tag") || "",
      contentType: res.headers.get("content-type") || "",
      body: text,
      error: "",
    };
  } catch (e) {
    return {
      status: 0,
      finalUrl: "",
      xRobotsTag: "",
      contentType: "",
      body: "",
      error: e?.cause?.code || e?.name || "error",
    };
  }
}

export async function probeSnippetControls(url, ua = DEFAULT_UA, checkRobots = true) {
  const page = await fetchText(url, ua);
  const out = {
    url,
    final_url: page.finalUrl,
    status: page.status || `error:${page.error}`,
    x_robots_tag: page.xRobotsTag,
    meta_robots_raw: "",
    has_nosnippet: false,
    has_max_snippet: false,
    max_snippet_value: "",
    has_noarchive: false,
    has_nocache: false,
    has_noindex: false,
    has_ai_training_page: false,
    ai_training_value: "",
    has_ai_grounding_page: false,
    ai_grounding_value: "",
    data_nosnippet_count: 0,
    robots_status: "",
    robots_has_usage_ai_training: false,
    robots_usage_rule: "",
    bing_cutoff_risk: false,
    outcome: "",
  };

  if (page.status !== 200) {
    out.outcome = page.status ? `not-testable-http-${page.status}` : `not-testable-error:${page.error}`;
    return out;
  }

  const cleanHtml = stripNonMarkup(page.body);
  const metas = parseMetaTags(cleanHtml);
  out.meta_robots_raw = metas.map((m) => `${m.name}:${m.content}`).join(" | ");
  const allSources = [page.xRobotsTag, ...metas.map((m) => m.content)].filter(Boolean);
  const det = detectDirectives(allSources);

  out.has_nosnippet = det.found.includes("nosnippet");
  out.has_max_snippet = det.found.includes("max-snippet");
  out.max_snippet_value = det.maxSnippetValue;
  out.has_noarchive = det.found.includes("noarchive");
  out.has_nocache = det.found.includes("nocache");
  out.has_noindex = det.found.includes("noindex");
  out.has_ai_training_page = det.found.includes("ai-training");
  out.ai_training_value = det.aiTrainingValue;
  out.has_ai_grounding_page = det.found.includes("ai-grounding");
  out.ai_grounding_value = det.aiGroundingValue;
  out.data_nosnippet_count = (cleanHtml.match(/<[a-z][^>]*\sdata-nosnippet(?=[\s=>/])/gi) ?? []).length;

  if (checkRobots) {
    try {
      const origin = new URL(page.finalUrl || url).origin;
      const rob = await fetchText(`${origin}/robots.txt`, ua);
      out.robots_status = rob.status || `error:${rob.error}`;
      if (rob.status === 200) {
        const parsed = parseRobotsAiTraining(rob.body);
        out.robots_has_usage_ai_training = parsed.hasAiTrainingGroup;
        out.robots_usage_rule = parsed.rule;
      }
    } catch {
      out.robots_status = "error:invalid-origin";
    }
  }

  const hasLegacy = out.has_noarchive || out.has_nocache;
  const hasNewBing = out.has_ai_grounding_page || out.has_ai_training_page || out.robots_has_usage_ai_training;
  out.bing_cutoff_risk = hasLegacy && !out.has_ai_grounding_page;

  if (out.bing_cutoff_risk) out.outcome = "legacy-noarchive-or-nocache";
  else if (hasNewBing) out.outcome = "new-ai-preferences-present";
  else if (out.has_nosnippet || out.has_max_snippet || out.data_nosnippet_count > 0) out.outcome = "snippet-controls-only";
  else out.outcome = "default-no-snippet-directives";
  return out;
}

export const CSV_COLUMNS = [
  "url", "final_url", "status", "has_nosnippet", "has_max_snippet", "max_snippet_value",
  "has_noarchive", "has_nocache", "has_noindex", "data_nosnippet_count",
  "has_ai_training_page", "ai_training_value", "has_ai_grounding_page", "ai_grounding_value",
  "robots_status", "robots_has_usage_ai_training", "robots_usage_rule",
  "bing_cutoff_risk", "x_robots_tag", "meta_robots_raw", "outcome",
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
    console.error("Usage: node check-snippet-controls.mjs [--json] https://example.com/page [...]");
    process.exit(2);
  }
  let failed = false;
  for (const url of urls) {
    const rec = await probeSnippetControls(url);
    if (rec.bing_cutoff_risk || rec.outcome.startsWith("not-testable")) failed = true;
    if (json) console.log(JSON.stringify(rec));
    else {
      console.log(`${url}\n  outcome          ${rec.outcome}`);
      console.log(`  status           ${rec.status}`);
      console.log(`  X-Robots-Tag     ${rec.x_robots_tag || "(none)"}`);
      console.log(`  meta robots      ${rec.meta_robots_raw || "(none)"}`);
      console.log(`  data-nosnippet   ${rec.data_nosnippet_count} attribute(s)`);
      console.log(`  __usage_ai-train ${rec.robots_has_usage_ai_training} ${rec.robots_usage_rule ? `(${rec.robots_usage_rule})` : ""}`);
      console.log(`  Bing Mar 1 risk  ${rec.bing_cutoff_risk}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
