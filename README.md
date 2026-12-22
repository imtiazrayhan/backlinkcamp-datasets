# BacklinkCamp Open SEO & AI Crawler Benchmarks

Reproducible crawler telemetry scripts and empirical 120-domain datasets published by **[BacklinkCamp](https://www.backlinkcamp.com)**.

Every number in our technical SEO, AEO, and GEO studies is backed by public probe scripts and raw CSV/JSON exports so engineers and researchers can reproduce or extend every finding.

## Longitudinal Monthly Indexes (Live JSON & CSV)

| Index | Live Dashboard | JSON API | CSV Export |
|---|---|---|---|
| **AI Crawler Policy Index** (120 domains, RFC 9309 bot rules & leaks) | [View Dashboard](https://www.backlinkcamp.com/studies/ai-crawler-index) | [JSON](https://www.backlinkcamp.com/studies/ai-crawler-index.json) | [CSV](https://www.backlinkcamp.com/studies/ai-crawler-policy-2026.csv) |
| **JS Rendering AI Crawler Blindness Study** (120 domains, raw HTML vs Chromium) | [View Dashboard](https://www.backlinkcamp.com/studies/js-rendering-gap-index) | [JSON](https://www.backlinkcamp.com/studies/js-rendering-gap-index.json) | [CSV](https://www.backlinkcamp.com/studies/js-rendering-gap-2026.csv) |
| **`/llms.txt` Link-Rot & Markdown Token Savings Study** | [View Dashboard](https://www.backlinkcamp.com/studies/llms-markdown-index) | [JSON](https://www.backlinkcamp.com/studies/llms-markdown-index.json) | [CSV](https://www.backlinkcamp.com/studies/llms-markdown-study-2026.csv) |

Browse the complete catalog at **[backlinkcamp.com/datasets](https://www.backlinkcamp.com/datasets)** and the public OpenAPI spec at **[`/openapi.json`](https://www.backlinkcamp.com/openapi.json)**.

## Empirical CSV Snapshots (`datasets/`)

| Dataset | File | Companion Research |
|---|---|---|
| Conditional GET (304 / ETag / Last-Modified) — 120 Domains | [`datasets/conditional-get-120-domains-2026-12-22.csv`](./datasets/conditional-get-120-domains-2026-12-22.csv) | [Read Study](https://www.backlinkcamp.com/blog/conditional-requests-304-and-etags-for-crawlers) |
| robots.txt Content-Signal Directives — 120 Domains | [`datasets/content-signal-120-domains-2026-12-22.csv`](./datasets/content-signal-120-domains-2026-12-22.csv) | [Read Study](https://www.backlinkcamp.com/blog/ai-crawlers-robots-txt) |
| Brotli, Gzip, Zstd & HTTP/3 Adoption — 120 Domains | [`datasets/encoding-http3-120-domains-2026-12-22.csv`](./datasets/encoding-http3-120-domains-2026-12-22.csv) | [Read Study](https://www.backlinkcamp.com/blog/brotli-gzip-zstd-and-http3-for-crawlers) |
| Snippet Controls (nosnippet / max-snippet) — 120 Domains | [`datasets/snippet-controls-120-domains-2026-12-22.csv`](./datasets/snippet-controls-120-domains-2026-12-22.csv) | [Read Study](https://www.backlinkcamp.com/blog/snippet-controls-nosnippet-and-bing-ai-grounding) |
| Text Fragment (#:~:text=) Citation Cases | [`datasets/text-fragment-cases-2026-12-22.csv`](./datasets/text-fragment-cases-2026-12-22.csv) | [Read Study](https://www.backlinkcamp.com/blog/text-fragments-and-deep-link-citations-for-ai-search) |
| In-Page Jump Links & Duplicate IDs Audit (117 Guides) | [`datasets/jump-links-117-guides.csv`](./datasets/jump-links-117-guides.csv) | [Read Study](https://www.backlinkcamp.com/blog/how-to-audit-broken-jump-links-and-duplicate-ids) |
| Referring Domain Grouping Comparison (ICANN vs Private PSL vs Last-2 Labels) | [`datasets/referring-domain-groups-2026-12-20.csv`](./datasets/referring-domain-groups-2026-12-20.csv) | [Read Study](https://www.backlinkcamp.com/blog/how-to-reconcile-referring-domain-counts) |

## Reproducible Audit Scripts (`scripts/`)

| Script | Purpose | Companion Guide |
|---|---|---|
| [`scripts/check-conditional-get.mjs`](./scripts/check-conditional-get.mjs) | Audit ETag / Last-Modified and HTTP 304 Not Modified revalidation across public domains. | [Read Guide](https://www.backlinkcamp.com/blog/conditional-requests-304-and-etags-for-crawlers) |
| [`scripts/check-content-signal.mjs`](./scripts/check-content-signal.mjs) | Inspect robots.txt Content-Signal directives and RFC 9309 AI crawler rules. | [Read Guide](https://www.backlinkcamp.com/blog/ai-crawlers-robots-txt) |
| [`scripts/check-encoding-http3.mjs`](./scripts/check-encoding-http3.mjs) | Benchmark Brotli, Gzip, Zstd compression negotiation and HTTP/3 (Alt-Svc) support. | [Read Guide](https://www.backlinkcamp.com/blog/brotli-gzip-zstd-and-http3-for-crawlers) |
| [`scripts/check-snippet-controls.mjs`](./scripts/check-snippet-controls.mjs) | Measure nosnippet, max-snippet, and data-nosnippet controls across 120 domains. | [Read Guide](https://www.backlinkcamp.com/blog/snippet-controls-nosnippet-and-bing-ai-grounding) |
| [`scripts/check-text-fragment.mjs`](./scripts/check-text-fragment.mjs) | Verify #:~:text= deep-link fragment resilience and citation anchors. | [Read Guide](https://www.backlinkcamp.com/blog/text-fragments-and-deep-link-citations-for-ai-search) |
| [`scripts/check-jump-links.py`](./scripts/check-jump-links.py) | Audit broken in-page #hash jump links and duplicate HTML IDs across long-form guides. | [Read Guide](https://www.backlinkcamp.com/blog/how-to-audit-broken-jump-links-and-duplicate-ids) |

## Free Live Diagnostic Tools & Dynamic SVG Badges

- **[Live AI-Readiness Auditor](https://www.backlinkcamp.com/calculators/ai-readiness-auditor)** — Check raw HTML readability, RFC 9309 bot rules, JSON-LD, and `/llms.txt`.
- **[`/llms.txt` Validator](https://www.backlinkcamp.com/calculators/llms-txt-validator)** — Detect broken links and Markdown token overhead.
- **[Live Dynamic SVG Shields](https://www.backlinkcamp.com/badges)** — Embed live AI-Readiness, `/llms.txt`, or Schema grades directly in GitHub READMEs:

```markdown
[![AI-Readiness Grade](https://www.backlinkcamp.com/api/public/badge.svg?domain=example.com&metric=ai-readiness)](https://www.backlinkcamp.com/calculators/ai-readiness-auditor)
```

## Citation & License

- **Scripts (`scripts/`):** MIT License
- **Datasets (`datasets/`):** CC-BY-4.0 — please link back to the canonical study page or [https://www.backlinkcamp.com/datasets](https://www.backlinkcamp.com/datasets) when citing.
