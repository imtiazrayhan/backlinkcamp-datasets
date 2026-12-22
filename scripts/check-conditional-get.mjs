#!/usr/bin/env node
/* global Headers */
/**
 * Check whether a URL revalidates with HTTP 304. Node 20+, no packages.
 *
 *   node check-conditional-get.mjs https://example.com/page
 *   node check-conditional-get.mjs --json https://example.com/a https://example.com/b
 *
 * Exit 0: every URL answered a matching validator with 304.
 * Exit 1: at least one URL did not revalidate (see "outcome").
 * Exit 2: invalid input.
 *
 * What it sends, in order (each request is a plain GET, one at a time):
 *   1. GET                      -> reads ETag, Last-Modified, Cache-Control
 *   2. GET again                -> is the ETag stable for an unchanged page?
 *   3. GET + If-None-Match      -> expect 304 when an ETag exists
 *   4. GET + If-Modified-Since  -> expect 304 when Last-Modified exists
 *   5. GET + If-None-Match with a value no server can have issued
 *                               -> expect 200 (control: rules out "always 304")
 *
 * It tests the server's answer to YOUR client at ONE moment. It cannot show what
 * Googlebot or any other crawler receives. See
 * https://www.backlinkcamp.com/blog/conditional-requests-304-and-etags-for-crawlers
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const DEFAULT_UA =
  "BacklinkCampResearch/1.0 (+https://www.backlinkcamp.com/blog/conditional-requests-304-and-etags-for-crawlers)";
const TIMEOUT_MS = 12000;
const MAX_HOPS = 5;
const BOGUS_ETAG = '"backlinkcamp-control-never-issued"';

async function request(url, extra = {}, ua = DEFAULT_UA) {
  let current = url;
  let hops = 0;
  for (;;) {
    const res = await fetch(current, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": ua, accept: "text/html,*/*;q=0.8", "accept-encoding": "gzip, deflate, br", ...extra },
    });
    if (res.status >= 300 && res.status < 400 && res.status !== 304 && res.headers.get("location")) {
      await res.arrayBuffer().catch(() => {});
      if (++hops > MAX_HOPS) return { status: "too-many-redirects", hops, url: current, headers: res.headers, bytes: 0, hash: "" };
      current = new URL(res.headers.get("location"), current).toString();
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      hops,
      url: current,
      headers: res.headers,
      bytes: buf.length,
      hash: createHash("sha256").update(buf).digest("hex").slice(0, 16),
    };
  }
}

const safe = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    const code = e?.cause?.code || e?.name || "error";
    return { status: `error:${code}`, hops: 0, url: "", headers: new Headers(), bytes: 0, hash: "" };
  }
};

function parseHttpDate(value) {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Probe one URL. Returns a flat, CSV-friendly record. */
export async function probeUrl(url, ua = DEFAULT_UA) {
  const r1 = await safe(() => request(url, {}, ua));
  const out = {
    url,
    final_url: r1.url || "",
    redirects: r1.hops,
    status: r1.status,
    etag: "",
    etag_kind: "none",
    last_modified: "",
    last_modified_valid: "",
    last_modified_age_s: "",
    validators: "none",
    cache_control: "",
    content_encoding: "",
    body_bytes: r1.bytes,
    etag_stable: "",
    body_stable: "",
    inm_status: "",
    inm_body_bytes: "",
    inm_304_has_etag: "",
    ims_status: "",
    control_status: "",
    outcome: "",
  };
  if (r1.status !== 200) {
    out.outcome = typeof r1.status === "number" ? `not-testable-http-${r1.status}` : `not-testable-${r1.status}`;
    return out;
  }
  const etag = r1.headers.get("etag") || "";
  const lm = r1.headers.get("last-modified") || "";
  const date = parseHttpDate(r1.headers.get("date"));
  const lmTime = parseHttpDate(lm);
  out.etag = etag;
  out.etag_kind = !etag ? "none" : etag.startsWith("W/") ? "weak" : "strong";
  out.last_modified = lm;
  if (lm) {
    out.last_modified_valid = lmTime === null ? "no" : lmTime > (date ?? Date.now()) + 60000 ? "future" : "yes";
    if (lmTime !== null && date !== null) out.last_modified_age_s = Math.round((date - lmTime) / 1000);
  }
  out.validators = etag && lm ? "etag+last-modified" : etag ? "etag" : lm ? "last-modified" : "none";
  out.cache_control = r1.headers.get("cache-control") || "";
  out.content_encoding = r1.headers.get("content-encoding") || "identity";

  const r2 = await safe(() => request(r1.url, {}, ua));
  if (r2.status === 200) {
    out.etag_stable = etag ? String((r2.headers.get("etag") || "") === etag) : "";
    out.body_stable = String(r2.hash === r1.hash);
  }
  if (etag) {
    const r3 = await safe(() => request(r1.url, { "if-none-match": etag }, ua));
    out.inm_status = r3.status;
    out.inm_body_bytes = r3.bytes;
    if (r3.status === 304) out.inm_304_has_etag = String(Boolean(r3.headers.get("etag")));
  }
  if (lm) {
    const r4 = await safe(() => request(r1.url, { "if-modified-since": lm }, ua));
    out.ims_status = r4.status;
  }
  const r5 = await safe(() => request(r1.url, { "if-none-match": BOGUS_ETAG }, ua));
  out.control_status = r5.status;

  if (r5.status === 304) out.outcome = "broken-always-304";
  else if (out.validators === "none") out.outcome = "no-validator";
  else if (out.inm_status === 304 || out.ims_status === 304) {
    out.outcome = etag && out.inm_status !== 304 ? "304-on-last-modified-only" : "revalidates";
  } else out.outcome = "validator-ignored";
  return out;
}

export const CSV_COLUMNS = [
  "url", "final_url", "redirects", "status", "validators", "etag_kind", "etag_stable", "body_stable",
  "inm_status", "inm_body_bytes", "inm_304_has_etag", "ims_status", "control_status",
  "last_modified_valid", "last_modified_age_s", "cache_control", "content_encoding", "body_bytes", "outcome",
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
    console.error("Usage: node check-conditional-get.mjs [--json] https://example.com/page [...]");
    process.exit(2);
  }
  let failed = false;
  for (const url of urls) {
    const rec = await probeUrl(url);
    if (rec.outcome !== "revalidates") failed = true;
    if (json) console.log(JSON.stringify(rec));
    else {
      console.log(`${url}\n  outcome        ${rec.outcome}`);
      console.log(`  baseline       HTTP ${rec.status}, ${rec.body_bytes} bytes, validators: ${rec.validators}`);
      if (rec.etag) console.log(`  ETag           ${rec.etag} (${rec.etag_kind}, stable across two fetches: ${rec.etag_stable})`);
      if (rec.last_modified) console.log(`  Last-Modified  ${rec.last_modified} (${rec.last_modified_valid}, age ${rec.last_modified_age_s}s)`);
      if (rec.inm_status !== "") console.log(`  If-None-Match  -> ${rec.inm_status}`);
      if (rec.ims_status !== "") console.log(`  If-Modified-Since -> ${rec.ims_status}`);
      if (rec.control_status !== "") console.log(`  Control (bogus If-None-Match, expect 200) -> ${rec.control_status}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
