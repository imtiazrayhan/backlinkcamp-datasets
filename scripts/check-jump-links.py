#!/usr/bin/env python3
"""Check simple local #links in exported UTF-8 HTML. Python 3.10+, no packages.

Example: python3 check-jump-links.py 'blog/*/index.html' > report.json
Quote the glob so Python expands it. Exit 0 for clean, 1 for a finding,
2 for invalid input or incomplete coverage. Does not make HTTP requests.
See https://www.backlinkcamp.com/blog/how-to-audit-broken-jump-links-and-duplicate-ids
"""
import argparse
from collections import Counter, defaultdict
import glob
from html.parser import HTMLParser
import json
from pathlib import Path
from urllib.parse import unquote


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = defaultdict(list)
        self.legacy = defaultdict(list)
        self.links = Counter()
        self.skips = Counter()
        self.base = False
        self.template_depth = 0

    def handle_starttag(self, tag, attrs):
        if self.template_depth:
            self.template_depth += int(tag == "template")
            return
        data = dict(attrs)
        where = {"tag": tag, "line": self.getpos()[0]}
        if data.get("id"):
            self.ids[data["id"]].append(where)
        if tag == "template":
            self.template_depth = 1
        if tag == "base" and "href" in data:
            self.base = True
        if tag != "a":
            return
        if data.get("name"):
            self.legacy[data["name"]].append(where)
        href = (data.get("href") or "").strip()
        if not href.startswith("#"):
            return
        if href == "#":
            self.skips["empty"] += 1
        elif ":~:" in href:
            self.skips["fragment_directive"] += 1
        else:
            self.links[href[1:]] += 1

    def handle_endtag(self, tag):
        if tag == "template" and self.template_depth:
            self.template_depth -= 1

    def resolve(self, raw):
        # The HTML algorithm tries literal spelling before a decoded fallback.
        for key in (raw, unquote(raw)):
            if key in self.ids:
                return key, "id", self.ids[key]
            if key in self.legacy:
                return key, "name", self.legacy[key]
        if unquote(raw).lower() == "top":
            return raw, "top", [{}]
        return raw, "missing", []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+", help="HTML files or quoted globs")
    args = parser.parse_args()
    paths = set()
    for pattern in args.paths:
        found = {Path(p) for p in glob.iglob(pattern, recursive=True)
                 if Path(p).is_file()}
        if not found:
            parser.error(f"no files matching {pattern!r}")
        paths.update(found)
    counts = dict(files=len(paths), checked=0, pairs=0, single=0,
                  missing=0, ambiguous=0, duplicate_ids=0)
    report = {"counts": counts, "findings": [], "duplicates": [],
              "skipped": Counter(), "review": []}
    for path in sorted(paths):
        page = Page()
        try:
            page.feed(path.read_text(encoding="utf-8"))
            page.close()
        except (UnicodeError, OSError) as exc:
            parser.error(f"{path}: {exc}")
        report["skipped"].update(page.skips)
        for key, matches in page.ids.items():
            if len(matches) > 1:
                counts["duplicate_ids"] += 1
                report["duplicates"].append(
                    dict(file=str(path), id=key, matches=matches))
        if page.base and page.links:
            report["review"].append(dict(file=str(path), reason="base href",
                                         links=sum(page.links.values())))
            continue
        for raw, n in page.links.items():
            key, kind, matches = page.resolve(raw)
            state = ("single" if len(matches) == 1 else
                     "ambiguous" if matches else "missing")
            counts["checked"] += n
            counts["pairs"] += 1
            counts[state] += n
            if state != "single":
                report["findings"].append(
                    dict(file=str(path), fragment=raw, links=n, state=state,
                         key=key, kind=kind, matches=matches))
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if report["review"]:
        return 2
    return int(bool(report["findings"] or report["duplicates"]))


if __name__ == "__main__":
    raise SystemExit(main())
