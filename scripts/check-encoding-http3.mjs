#!/usr/bin/env node
/**
 * Measure TRUE wire bytes across Accept-Encoding: identity, gzip, br, and zstd,
 * plus Vary: Accept-Encoding and Alt-Svc HTTP/3 advertisement. Node 20+, zero packages.
 *
 * Uses node:http / node:https directly (NOT fetch) so responses are NOT silently
 * decompressed before counting bytes.
 *
 *   node check-encoding-http3.mjs https://example.com/page
 *   node check-encoding-http3.mjs --json https://example.com/a https://example.com/b
 *
 * Exit 0: every URL answered HTTP 200 and advertised gzip, br, or zstd compression.
 * Exit 1: at least one URL failed HTTP 200 or returned uncompressed on gzip/br/zstd.
 * Exit 2: invalid input.
 *
 * See https://www.backlinkcamp.com/blog/brotli-gzip-zstd-and-http3-for-crawlers
 */
import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

export const DEFAULT_UA =
  "BacklinkCampResearch/1.0 (+https://www.backlinkcamp.com/blog/brotli-gzip-zstd-and-http3-for-crawlers)";
const TIMEOUT_MS = 12000;
const MAX_HOPS = 5;

function rawGetOnce(targetUrl, acceptEncoding, ua) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const mod = parsed.protocol === "http:" ? http : https;
    const req = mod.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method: "GET",
        timeout: TIMEOUT_MS,
        headers: {
          "user-agent": ua,
          accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          "accept-encoding": acceptEncoding,
          connection: "close",
        },
      },
      (res) => {
        let bytes = 0;
        res.on("data", (chunk) => {
          bytes += chunk.length;
        });
        res.on("end", () => {
          const ce = String(res.headers["content-encoding"] ?? "").toLowerCase() || "identity";
          const vary = String(res.headers["vary"] ?? "");
          const altSvc = String(res.headers["alt-svc"] ?? "");
          const location = String(res.headers["location"] ?? "");
          resolve({
            status: res.statusCode ?? 0,
            url: targetUrl,
            location,
            contentEncoding: ce,
            wireBytes: bytes,
            vary,
            altSvc,
            httpVersion: res.httpVersion,
            server: String(res.headers["server"] ?? ""),
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("TIMEOUT")));
    req.on("error", reject);
    req.end();
  });
}

async function rawGetFollow(startUrl, acceptEncoding, ua) {
  let current = startUrl;
  let hops = 0;
  for (;;) {
    const res = await rawGetOnce(current, acceptEncoding, ua);
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (++hops > MAX_HOPS) return { ...res, status: 0, error: "too-many-redirects", hops };
      current = new URL(res.location, current).toString();
      continue;
    }
    return { ...res, hops, error: "" };
  }
}

async function safeGet(url, enc, ua) {
  try {
    return await rawGetFollow(url, enc, ua);
  } catch (e) {
    return {
      status: 0,
      url,
      location: "",
      contentEncoding: "",
      wireBytes: 0,
      vary: "",
      altSvc: "",
      httpVersion: "",
      server: "",
      hops: 0,
      error: e?.code || e?.message || "error",
    };
  }
}

export async function probeEncodingAndH3(url, ua = DEFAULT_UA) {
  const id = await safeGet(url, "identity", ua);
  const out = {
    url,
    final_url: id.url || "",
    redirects: id.hops,
    status_identity: id.status || `error:${id.error}`,
    identity_bytes: id.status === 200 ? id.wireBytes : "",
    identity_ce: id.status === 200 ? id.contentEncoding : "",
    gzip_status: "",
    gzip_ce: "",
    gzip_bytes: "",
    br_status: "",
    br_ce: "",
    br_bytes: "",
    zstd_status: "",
    zstd_ce: "",
    zstd_bytes: "",
    zstd_supported: false,
    br_supported: false,
    gzip_supported: false,
    vary_accept_encoding: false,
    alt_svc_h3: false,
    alt_svc_raw: "",
    server: id.server || "",
    outcome: "",
  };
  if (id.status !== 200) {
    out.outcome = id.status ? `not-testable-http-${id.status}` : `not-testable-error:${id.error}`;
    return out;
  }

  const target = id.url || url;
  const gz = await safeGet(target, "gzip", ua);
  const br = await safeGet(target, "br", ua);
  const zs = await safeGet(target, "zstd", ua);

  out.gzip_status = gz.status || `error:${gz.error}`;
  out.gzip_ce = gz.status === 200 ? gz.contentEncoding : "";
  out.gzip_bytes = gz.status === 200 ? gz.wireBytes : "";

  out.br_status = br.status || `error:${br.error}`;
  out.br_ce = br.status === 200 ? br.contentEncoding : "";
  out.br_bytes = br.status === 200 ? br.wireBytes : "";

  out.zstd_status = zs.status || `error:${zs.error}`;
  out.zstd_ce = zs.status === 200 ? zs.contentEncoding : "";
  out.zstd_bytes = zs.status === 200 ? zs.wireBytes : "";

  out.gzip_supported = gz.status === 200 && gz.contentEncoding.includes("gzip");
  out.br_supported = br.status === 200 && br.contentEncoding.includes("br");
  out.zstd_supported = zs.status === 200 && zs.contentEncoding.includes("zstd");

  const varySources = [id.vary, gz.vary, br.vary, zs.vary].join(",").toLowerCase();
  out.vary_accept_encoding = /\baccept-encoding\b/.test(varySources);

  const altSources = [id.altSvc, gz.altSvc, br.altSvc, zs.altSvc].find((v) => v) || "";
  out.alt_svc_raw = altSources;
  out.alt_svc_h3 = /(?:^|,|\s)h3(?:-Q\d+)?="/i.test(altSources);

  if (out.zstd_supported) out.outcome = "zstd-supported";
  else if (out.br_supported) out.outcome = "brotli-no-zstd";
  else if (out.gzip_supported) out.outcome = "gzip-only";
  else out.outcome = "uncompressed";
  return out;
}

export const CSV_COLUMNS = [
  "url", "final_url", "redirects", "status_identity", "identity_ce", "identity_bytes",
  "gzip_status", "gzip_ce", "gzip_bytes", "br_status", "br_ce", "br_bytes",
  "zstd_status", "zstd_ce", "zstd_bytes", "gzip_supported", "br_supported", "zstd_supported",
  "vary_accept_encoding", "alt_svc_h3", "alt_svc_raw", "server", "outcome",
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
    console.error("Usage: node check-encoding-http3.mjs [--json] https://example.com/page [...]");
    process.exit(2);
  }
  let failed = false;
  for (const url of urls) {
    const rec = await probeEncodingAndH3(url);
    if (rec.outcome === "uncompressed" || rec.outcome.startsWith("not-testable")) failed = true;
    if (json) console.log(JSON.stringify(rec));
    else {
      console.log(`${url}\n  outcome              ${rec.outcome}`);
      console.log(`  identity             HTTP ${rec.status_identity} (${rec.identity_ce}) ${rec.identity_bytes} wire bytes`);
      console.log(`  gzip                 HTTP ${rec.gzip_status} (${rec.gzip_ce}) ${rec.gzip_bytes} wire bytes`);
      console.log(`  br                   HTTP ${rec.br_status} (${rec.br_ce}) ${rec.br_bytes} wire bytes`);
      console.log(`  zstd                 HTTP ${rec.zstd_status} (${rec.zstd_ce}) ${rec.zstd_bytes} wire bytes`);
      console.log(`  Vary: Accept-Encoding ${rec.vary_accept_encoding} | Alt-Svc h3: ${rec.alt_svc_h3}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
