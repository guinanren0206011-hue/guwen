#!/usr/bin/env python3
"""
幂等提取并注入清·吴楚材、吴调侯《古文观止》原评（critique.wuOriginal）。

功能说明：
  - 读取 data/raw_texts/vol_01.json .. vol_12.json（兼容 works 为 dict 或 list 两种结构）
    与 data/philology_rules.json。
  - 为维基文库采用 {{*|...}} 行尾模板而未自动抓取的 w_v04_06（《冯煖客孟尝君》）提供经核校的吴氏原评回退文本。
  - 清洗残余 MediaWiki CSS 片段（如 .mw-parser-output 块）、冗余空白与异体字；
    对木刻式仅用顿号断句（dunhao_only）的评语，将句逗顿号规范转为逗号，同时保留经典人名/词组并列顿号。
  - 默认原地更新 data/volumes/vol_01.json .. vol_12.json 中各正编篇目的 critique.wuOriginal，
    绝不覆盖 critique 内已有的深度评点字段。
  - 支持 --dry-run（仅预检不写盘）与 --check（校验全部 222 篇正编是否具备非空 critique.wuOriginal）。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
CATALOG_PATH = DATA_DIR / "guwenguanzhi_catalog.json"
PHILOLOGY_RULES_PATH = DATA_DIR / "philology_rules.json"
RAW_TEXTS_DIR = DATA_DIR / "raw_texts"
VOLUMES_DIR = DATA_DIR / "volumes"

# 经维基文库核校的缺失原评补录（原页面将评语置于文末 {{*|...}} 模板内）
FALLBACK_WU_COMMENTARY: dict[str, str] = {
    "w_v04_06": (
        "三番弹铗，想见豪士一时沦落，胸中磈磊，勃不自禁。"
        "通篇写来，波澜层出，姿态横生，能使冯公须眉，浮动纸上。"
        "沦落之士，遂尔顿增气色。"
    )
}

# 木刻顿号断句规范化时需保留的经典短词/人名并列顿号
PRESERVED_DUNHAO_PHRASES: tuple[str, ...] = (
    "左、国、公、谷",
    "杜、范、韩、富",
    "重周、轻约、详廉、怠忌",
    "由、光、颜渊",
    "胥、种",
    "僚、光",
)

MW_CSS_BLOCK_RE = re.compile(r"\.mw-parser-output[^{]*\{[^}]*\}")
HTML_TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"[\s\u3000\xa0]+")
EM_DASH_RE = re.compile(r"—+")


def read_json(path: Path) -> Any:
    raw = path.read_text(encoding="utf-8")
    if raw.startswith("\ufeff"):
        raise ValueError(f"UTF-8 BOM detected in {path}")
    return json.loads(raw)


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def load_philology_rules() -> dict[str, Any]:
    if not PHILOLOGY_RULES_PATH.exists():
        return {}
    data = read_json(PHILOLOGY_RULES_PATH)
    if not isinstance(data, dict):
        raise ValueError(f"{PHILOLOGY_RULES_PATH} must contain a JSON object")
    return data


def apply_philology_replacements(text: str, rules: dict[str, Any]) -> str:
    if not text or not rules:
        return text
    for key in ("autoCharReplacements", "autoPhraseReplacements"):
        mapping = rules.get(key)
        if not isinstance(mapping, dict):
            continue
        for src, dst in mapping.items():
            if isinstance(src, str) and src and isinstance(dst, str) and src in text:
                text = text.replace(src, dst)
    return text


def normalize_dunhao_only(text: str) -> str:
    """将木刻风格仅含顿号不含逗号的评语规范为逗号断句，同时保护典籍并列顿号。"""
    if "、" not in text or "，" in text:
        return text

    placeholders: dict[str, str] = {}
    working = text
    for idx, phrase in enumerate(PRESERVED_DUNHAO_PHRASES):
        if phrase in working:
            token = f"\uE000PH{idx}\uE001"
            placeholders[token] = phrase
            working = working.replace(phrase, token)

    working = working.replace("、", "，")

    for token, phrase in placeholders.items():
        working = working.replace(token, phrase)
    return working


def clean_wu_commentary(raw_text: str, rules: dict[str, Any]) -> str:
    text = raw_text or ""
    # 剔除残余 MediaWiki 内联样式块与 HTML 标签
    text = MW_CSS_BLOCK_RE.sub("", text)
    text = HTML_TAG_RE.sub("", text)
    # 清除冗余空白与破折号
    text = WHITESPACE_RE.sub("", text)
    text = EM_DASH_RE.sub("，", text)
    # 应用古籍异体字与词组校勘规则
    text = apply_philology_replacements(text, rules)
    # 规范木刻顿号断句
    text = normalize_dunhao_only(text)
    # 清理相邻重复标点
    text = re.sub(r"，{2,}", "，", text)
    text = re.sub(r"^[，、；]+", "", text)
    return text.strip()


def iter_raw_works(raw_obj: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    works_field = raw_obj.get("works")
    entries: list[tuple[str, dict[str, Any]]] = []
    if isinstance(works_field, dict):
        for key, item in works_field.items():
            if isinstance(item, dict):
                wid = item.get("workId") or item.get("id") or key
                if isinstance(wid, str) and wid:
                    entries.append((wid, item))
    elif isinstance(works_field, list):
        for item in works_field:
            if isinstance(item, dict):
                wid = item.get("workId") or item.get("id")
                if isinstance(wid, str) and wid:
                    entries.append((wid, item))
    else:
        raise ValueError("Unexpected 'works' shape in raw text JSON (expected dict or list)")
    return entries


def collect_wu_commentaries(rules: dict[str, Any]) -> tuple[dict[str, str], dict[str, int]]:
    commentaries: dict[str, str] = {}
    stats = {
        "rawFilesRead": 0,
        "fromRaw": 0,
        "fromFallback": 0,
        "dunhaoNormalized": 0,
        "cssStripped": 0,
    }

    for vol_num in range(1, 13):
        raw_path = RAW_TEXTS_DIR / f"vol_{vol_num:02d}.json"
        if not raw_path.exists():
            raise FileNotFoundError(f"Missing raw text cache: {raw_path}")
        raw_obj = read_json(raw_path)
        stats["rawFilesRead"] += 1
        for wid, item in iter_raw_works(raw_obj):
            raw_comment = item.get("wuCommentary")
            if isinstance(raw_comment, str) and raw_comment.strip():
                if MW_CSS_BLOCK_RE.search(raw_comment):
                    stats["cssStripped"] += 1
                if "、" in raw_comment and "，" not in raw_comment:
                    stats["dunhaoNormalized"] += 1
                cleaned = clean_wu_commentary(raw_comment, rules)
                if cleaned:
                    commentaries[wid] = cleaned
                    stats["fromRaw"] += 1

    for wid, fallback_text in FALLBACK_WU_COMMENTARY.items():
        if wid not in commentaries or not commentaries[wid]:
            commentaries[wid] = clean_wu_commentary(fallback_text, rules)
            stats["fromFallback"] += 1

    return commentaries, stats


def load_canonical_ids() -> list[dict[str, Any]]:
    catalog = read_json(CATALOG_PATH)
    entries = catalog.get("entries")
    if not isinstance(entries, list) or len(entries) != 222:
        raise RuntimeError(f"Expected 222 canonical entries in {CATALOG_PATH}")
    return entries


def cmd_check() -> int:
    canonical_entries = load_canonical_ids()
    canonical_by_id = {e["workId"]: e for e in canonical_entries}

    found_works: dict[str, dict[str, Any]] = {}
    for vol_num in range(1, 13):
        vol_path = VOLUMES_DIR / f"vol_{vol_num:02d}.json"
        if not vol_path.exists():
            print(f"MISSING volume file: {vol_path.relative_to(REPO_ROOT)}", file=sys.stderr)
            continue
        vol_works = read_json(vol_path)
        if not isinstance(vol_works, list):
            raise ValueError(f"{vol_path} must contain a JSON array")
        for w in vol_works:
            if isinstance(w, dict) and isinstance(w.get("id"), str):
                found_works[w["id"]] = w

    missing: list[str] = []
    malformed: list[str] = []
    ok_count = 0

    for wid, entry in canonical_by_id.items():
        work = found_works.get(wid)
        if work is None:
            missing.append(f"{wid} ({entry['title']}): work absent from volume file")
            continue
        critique = work.get("critique")
        wu = critique.get("wuOriginal") if isinstance(critique, dict) else None
        if not isinstance(wu, str) or not wu.strip():
            missing.append(f"{wid} ({entry['title']}): missing critique.wuOriginal")
            continue
        if "—" in wu or ".mw-parser-output" in wu:
            malformed.append(f"{wid} ({entry['title']}): contains forbidden em dash or CSS artifact")
            continue
        ok_count += 1

    print(f"wuOriginal check: {ok_count}/{len(canonical_by_id)} canonical works ready")
    if missing:
        print(f"Missing ({len(missing)}):", file=sys.stderr)
        for msg in missing[:20]:
            print(f"  - {msg}", file=sys.stderr)
        if len(missing) > 20:
            print(f"  ... and {len(missing) - 20} more", file=sys.stderr)
    if malformed:
        print(f"Malformed ({len(malformed)}):", file=sys.stderr)
        for msg in malformed:
            print(f"  - {msg}", file=sys.stderr)

    return 0 if (ok_count == len(canonical_by_id) and not malformed) else 1


def cmd_inject(dry_run: bool) -> int:
    canonical_entries = load_canonical_ids()
    canonical_ids = {e["workId"] for e in canonical_entries}
    rules = load_philology_rules()
    commentaries, extract_stats = collect_wu_commentaries(rules)

    missing_sources = [
        f"{e['workId']} ({e['title']})"
        for e in canonical_entries
        if not commentaries.get(e["workId"])
    ]
    if missing_sources:
        print(
            f"ERROR: {len(missing_sources)} canonical work(s) missing wuCommentary source:",
            file=sys.stderr,
        )
        for item in missing_sources:
            print(f"  - {item}", file=sys.stderr)
        return 1

    total_canonical_seen = 0
    total_updated = 0
    total_unchanged = 0
    volumes_modified = 0

    for vol_num in range(1, 13):
        vol_path = VOLUMES_DIR / f"vol_{vol_num:02d}.json"
        if not vol_path.exists():
            raise FileNotFoundError(f"Missing volume file: {vol_path}")
        vol_works = read_json(vol_path)
        if not isinstance(vol_works, list):
            raise ValueError(f"{vol_path} must contain a JSON array")

        vol_changed = False
        vol_updated = 0
        for work in vol_works:
            wid = work.get("id")
            if wid not in canonical_ids:
                continue
            total_canonical_seen += 1
            cleaned = commentaries[wid]
            existing_critique = work.get("critique")
            if isinstance(existing_critique, dict):
                prev = existing_critique.get("wuOriginal")
                if prev == cleaned:
                    total_unchanged += 1
                    continue
                # 保持 wuOriginal 位于 critique 首键且不破坏其他评点字段
                reordered: dict[str, Any] = {"wuOriginal": cleaned}
                for k, v in existing_critique.items():
                    if k != "wuOriginal":
                        reordered[k] = v
                work["critique"] = reordered
            else:
                work["critique"] = {"wuOriginal": cleaned}
            vol_changed = True
            vol_updated += 1
            total_updated += 1

        if vol_changed:
            volumes_modified += 1
            if not dry_run:
                write_json(vol_path, vol_works)

        rel = vol_path.relative_to(REPO_ROOT).as_posix()
        mode_tag = "[DRY-RUN]" if dry_run else "[WRITE]"
        print(f"{mode_tag} {rel}: {vol_updated} updated")

    print(
        f"\nSummary ({'DRY-RUN' if dry_run else 'APPLIED'}): "
        f"sources={len(commentaries)} (raw={extract_stats['fromRaw']}, fallback={extract_stats['fromFallback']}, "
        f"dunhao_normalized={extract_stats['dunhaoNormalized']}, css_stripped={extract_stats['cssStripped']}) | "
        f"canonical_matched={total_canonical_seen}/222 | updated={total_updated}, unchanged={total_unchanged}, "
        f"volumes_touched={volumes_modified}"
    )
    return 0 if total_canonical_seen == 222 else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="幂等注入《古文观止》清·吴氏原评（critique.wuOriginal）至 data/volumes/vol_01..12.json"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅执行提取、清洗与匹配统计，不写入任何卷文件",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="校验 12 卷中全部 222 篇正编是否均已具备非空 critique.wuOriginal",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    args = build_parser().parse_args(argv)
    if args.check:
        return cmd_check()
    return cmd_inject(dry_run=args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())
