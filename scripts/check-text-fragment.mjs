#!/usr/bin/env node
/**
 * Parse W3C URL text fragments (#:~:text=[prefix-,]textStart[,textEnd][,-suffix])
 * and test whether they match uniquely inside a local HTML file's visible text.
 * Node 20+, zero packages.
 *
 *   node check-text-fragment.mjs page.html '#:~:text=example%20phrase'
 *   node check-text-fragment.mjs --json page.html '#:~:text=prefix-,target,-suffix'
 *
 * Exit 0: every directive parses cleanly and matches exactly once.
 * Exit 1: at least one directive fails to match (0), matches ambiguously (2+),
 *         or violates W3C fragment syntax.
 * Exit 2: invalid CLI input.
 *
 * Note: approximates browser matching against raw HTML (ignores CSS display:none,
 * JS-rendered content, and locale word-boundary tables). Confirm critical links
 * in Chromium. See
 * https://www.backlinkcamp.com/blog/text-fragments-and-deep-link-citations-for-ai-search
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function parseTextFragmentUrl(fragmentOrUrl) {
  const hashIdx = fragmentOrUrl.indexOf("#");
  const rawHash = hashIdx >= 0 ? fragmentOrUrl.slice(hashIdx + 1) : fragmentOrUrl;
  const dirIdx = rawHash.indexOf(":~:");
  if (dirIdx < 0) return { valid: false, error: "missing-:~:-delimiter", directives: [] };
  const dirString = rawHash.slice(dirIdx + 3);
  const parts = dirString.split("&").filter(Boolean);
  const directives = [];

  for (const part of parts) {
    if (!part.startsWith("text=")) continue;
    const rawValue = part.slice(5);
    if (!rawValue) {
      directives.push({ raw: part, valid: false, error: "empty-text-directive" });
      continue;
    }
    const tokens = rawValue.split(",");
    if (tokens.length > 4) {
      directives.push({ raw: part, valid: false, error: "too-many-comma-terms" });
      continue;
    }
    let idx = 0;
    let prefix = "";
    let suffix = "";
    let start;
    let end = "";
    try {
      const decode = (s) => decodeURIComponent(s);
      if (tokens[idx]?.endsWith("-")) {
        prefix = decode(tokens[idx].slice(0, -1));
        idx++;
      }
      if (idx >= tokens.length || !tokens[idx]) {
        directives.push({ raw: part, valid: false, error: "missing-text-start" });
        continue;
      }
      start = decode(tokens[idx++]);
      if (idx < tokens.length && tokens[idx] && !tokens[idx].startsWith("-")) {
        end = decode(tokens[idx++]);
      }
      if (idx < tokens.length) {
        if (!tokens[idx].startsWith("-")) {
          directives.push({ raw: part, valid: false, error: "unexpected-extra-term" });
          continue;
        }
        suffix = decode(tokens[idx++].slice(1));
      }
      if (idx !== tokens.length) {
        directives.push({ raw: part, valid: false, error: "trailing-terms" });
        continue;
      }
      directives.push({ raw: part, valid: true, prefix, start, end, suffix });
    } catch {
      directives.push({ raw: part, valid: false, error: "invalid-percent-encoding" });
    }
  }
  if (!directives.length) return { valid: false, error: "no-text-directives", directives: [] };
  return { valid: directives.every((d) => d.valid), error: "", directives };
}

export function extractVisibleText(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function countMatches(text, directive) {
  if (!directive.valid) return 0;
  const parts = [];
  if (directive.prefix) parts.push(`${escapeRe(directive.prefix)}\\s+`);
  if (directive.end) {
    parts.push(`(${escapeRe(directive.start)}[\\s\\S]*?${escapeRe(directive.end)})`);
  } else {
    parts.push(`(${escapeRe(directive.start)})`);
  }
  if (directive.suffix) parts.push(`\\s+${escapeRe(directive.suffix)}`);
  const re = new RegExp(parts.join(""), "gi");
  let count = 0;
  let m;
  while ((m = re.exec(text))) {
    count++;
    if (m.index === re.lastIndex) re.lastIndex++;
    if (count >= 50) break;
  }
  return count;
}

export function toCsvRow(rec, columns) {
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
  const pos = args.filter((a) => !a.startsWith("--"));
  if (pos.length < 2) {
    console.error("Usage: node check-text-fragment.mjs [--json] <html-file> '<#:~:text=...>'");
    process.exit(2);
  }
  const [htmlFile, target] = pos;
  const html = readFileSync(htmlFile, "utf8");
  const visible = extractVisibleText(html);
  const parsed = parseTextFragmentUrl(target);
  const results = parsed.directives.map((d) => {
    const matches = countMatches(visible, d);
    const status = !d.valid ? d.error : matches === 1 ? "unique-match" : matches === 0 ? "missing" : "ambiguous";
    return { ...d, matches, status };
  });
  const ok = parsed.valid && results.length > 0 && results.every((r) => r.status === "unique-match");
  if (json) console.log(JSON.stringify({ file: htmlFile, target, ok, results }));
  else {
    console.log(`${htmlFile} -> ${target}`);
    if (!parsed.directives.length) console.log(`  error: ${parsed.error}`);
    for (const r of results) console.log(`  [${r.status}] matches=${r.matches} ${r.raw}`);
  }
  process.exit(ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
