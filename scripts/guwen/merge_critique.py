#!/usr/bin/env python3
"""
可复用的《古文观止》深度「章法评点」分卷确定性合入脚本（适用于全十二卷）。

用法：
  python scripts/guwen/merge_critique.py --volume <1..12> --parts <glob_or_files...> [--keep-parts]

校验规则（写盘前全量阻断）：
  - 每个 part 文件必须是 JSON 对象，映射 workId -> critiqueObject。
  - 每个 workId 必须存在于目标卷 data/volumes/vol_XX.json，且跨分片不得重复。
  - 必填字段：
      thesis: 非空字符串
      moves: 2..7 项列表，每项含 paragraphRange ([startIdx, endIdx], 0 <= start <= end < len(paragraphs))、
             technique (2..8 字符非空字符串)、analysis (>= 15 字符非空字符串)
      genreCraft: 非空字符串
      classicalRefs: 0..3 项列表，每项含非空字符串 critic、source、point
      frontierLens: 非空字符串
      furtherReading: 非空字符串
  - 文风门禁：所有评点字符串字段中严禁出现破折号（—/——）、禁止点击率套话、禁止“旨在”。
  - 合并时保留篇目已有的 critique.wuOriginal（除非补丁显式提供非空 wuOriginal）。
  - 写回严格 UTF-8 无 BOM、LF 换行、indent=2；默认清理已消费分片，传入 --keep-parts 则保留。
"""

from __future__ import annotations

import argparse
import glob
import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
VOLUMES_DIR = REPO_ROOT / "data" / "volumes"

FORBIDDEN_CLICKBAIT: tuple[str, ...] = (
    "逆境自救",
    "顶级说服术",
    "必看",
    "爆款",
    "干货",
    "底层逻辑",
    "赋能",
)

ORDERED_CRITIQUE_KEYS: tuple[str, ...] = (
    "wuOriginal",
    "thesis",
    "moves",
    "genreCraft",
    "classicalRefs",
    "frontierLens",
    "furtherReading",
)


def read_json(path: Path) -> Any:
    raw = path.read_text(encoding="utf-8")
    if raw.startswith("\ufeff"):
        raise ValueError(f"UTF-8 BOM detected in {path}")
    return json.loads(raw)


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def is_non_empty_str(val: Any) -> bool:
    return isinstance(val, str) and len(val.strip()) > 0


def check_prose_hygiene(text: str, label: str, errors: list[str]) -> None:
    if "—" in text:
        errors.append(f"{label}: forbidden em dash (—/——)")
    for phrase in FORBIDDEN_CLICKBAIT:
        if phrase in text:
            errors.append(f"{label}: forbidden clickbait phrase {phrase!r}")
    if "旨在" in text:
        errors.append(f"{label}: forbidden phrase '旨在'")


def validate_critique_entry(
    work_id: str,
    critique: Any,
    paragraph_count: int,
    source_name: str,
    errors: list[str],
) -> None:
    prefix = f"{source_name}:{work_id}"
    if not isinstance(critique, dict):
        errors.append(f"{prefix}: critique entry must be a JSON object")
        return

    if "wuOriginal" in critique and critique["wuOriginal"] is not None:
        if not is_non_empty_str(critique["wuOriginal"]):
            errors.append(f"{prefix}.wuOriginal must be a non-empty string when provided")
        else:
            check_prose_hygiene(critique["wuOriginal"], f"{prefix}.wuOriginal", errors)

    for required_str_field in ("thesis", "genreCraft", "frontierLens", "furtherReading"):
        val = critique.get(required_str_field)
        if not is_non_empty_str(val):
            errors.append(f"{prefix}.{required_str_field} must be a non-empty string")
        else:
            check_prose_hygiene(val, f"{prefix}.{required_str_field}", errors)

    moves = critique.get("moves")
    if not isinstance(moves, list) or not (2 <= len(moves) <= 7):
        errors.append(f"{prefix}.moves must be a list of 2 to 7 items")
    else:
        for idx, move in enumerate(moves):
            m_prefix = f"{prefix}.moves[{idx}]"
            if not isinstance(move, dict):
                errors.append(f"{m_prefix} must be an object")
                continue

            pr = move.get("paragraphRange")
            if (
                not isinstance(pr, list)
                or len(pr) != 2
                or not isinstance(pr[0], int)
                or isinstance(pr[0], bool)
                or not isinstance(pr[1], int)
                or isinstance(pr[1], bool)
                or pr[0] < 0
                or pr[0] > pr[1]
                or pr[1] >= paragraph_count
            ):
                errors.append(
                    f"{m_prefix}.paragraphRange ({pr!r}) must be [startIdx, endIdx] within 0..{paragraph_count - 1}"
                )

            tech = move.get("technique")
            if not is_non_empty_str(tech):
                errors.append(f"{m_prefix}.technique must be a non-empty string")
            else:
                tech_clean = tech.strip()
                if not (2 <= len(tech_clean) <= 8):
                    errors.append(
                        f"{m_prefix}.technique {tech_clean!r} must be 2 to 8 characters (got {len(tech_clean)})"
                    )
                check_prose_hygiene(tech, f"{m_prefix}.technique", errors)

            analysis = move.get("analysis")
            if not is_non_empty_str(analysis):
                errors.append(f"{m_prefix}.analysis must be a non-empty string")
            else:
                if len(analysis.strip()) < 15:
                    errors.append(
                        f"{m_prefix}.analysis must be at least 15 characters (got {len(analysis.strip())})"
                    )
                check_prose_hygiene(analysis, f"{m_prefix}.analysis", errors)

    classical_refs = critique.get("classicalRefs")
    if not isinstance(classical_refs, list) or len(classical_refs) > 3:
        errors.append(f"{prefix}.classicalRefs must be a list of 0 to 3 items")
    else:
        for r_idx, ref in enumerate(classical_refs):
            r_prefix = f"{prefix}.classicalRefs[{r_idx}]"
            if not isinstance(ref, dict):
                errors.append(f"{r_prefix} must be an object")
                continue
            for field in ("critic", "source", "point"):
                val = ref.get(field)
                if not is_non_empty_str(val):
                    errors.append(f"{r_prefix}.{field} must be a non-empty string")
                else:
                    check_prose_hygiene(val, f"{r_prefix}.{field}", errors)


def resolve_part_paths(patterns: list[str]) -> list[Path]:
    resolved: list[Path] = []
    seen: set[Path] = set()
    for pat in patterns:
        p = Path(pat)
        target = str(p if p.is_absolute() else REPO_ROOT / p)
        matches = sorted(Path(m) for m in glob.glob(target, recursive=True))
        if not matches:
            raise FileNotFoundError(f"No part files matched {pat!r} (resolved: {target})")
        for m in matches:
            abs_m = m.resolve()
            if abs_m not in seen:
                seen.add(abs_m)
                resolved.append(abs_m)
    return resolved


def merge_volume_critique(vol_num: int, part_patterns: list[str], keep_parts: bool) -> int:
    if not 1 <= vol_num <= 12:
        raise ValueError("--volume expects an integer in 1..12")

    vol_id = f"vol_{vol_num:02d}"
    vol_path = VOLUMES_DIR / f"{vol_id}.json"
    if not vol_path.exists():
        raise FileNotFoundError(f"Target volume file not found: {vol_path}")

    vol_works = read_json(vol_path)
    if not isinstance(vol_works, list):
        raise ValueError(f"{vol_path} must contain a JSON array")

    works_by_id: dict[str, dict[str, Any]] = {}
    for w in vol_works:
        if isinstance(w, dict) and isinstance(w.get("id"), str) and w["id"]:
            works_by_id[w["id"]] = w

    part_paths = resolve_part_paths(part_patterns)
    patches_by_id: dict[str, tuple[dict[str, Any], str]] = {}
    errors: list[str] = []

    for part_path in part_paths:
        part_name = part_path.name
        data = read_json(part_path)
        if not isinstance(data, dict):
            errors.append(f"{part_name}: part file must be a JSON object mapping workId -> critiqueObject")
            continue
        for wid, critique_obj in data.items():
            if wid not in works_by_id:
                errors.append(f"{part_name}: workId {wid!r} does not exist in {vol_path.name}")
                continue
            if wid in patches_by_id:
                prev_src = patches_by_id[wid][1]
                errors.append(f"{part_name}: duplicate workId {wid!r} (already seen in {prev_src})")
                continue
            work = works_by_id[wid]
            para_count = len(work.get("paragraphs") or [])
            validate_critique_entry(wid, critique_obj, para_count, part_name, errors)
            patches_by_id[wid] = (critique_obj, part_name)

    if errors:
        print(
            f"MERGE ABORTED for {vol_id}: {len(errors)} validation error(s):",
            file=sys.stderr,
        )
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    updated = 0
    for wid, (patch_obj, _) in patches_by_id.items():
        work = works_by_id[wid]
        existing = work.get("critique") if isinstance(work.get("critique"), dict) else {}
        merged = dict(existing)
        for k, v in patch_obj.items():
            if k == "wuOriginal" and (not isinstance(v, str) or not v.strip()):
                continue
            merged[k] = v

        ordered: dict[str, Any] = {}
        for k in ORDERED_CRITIQUE_KEYS:
            if k in merged:
                ordered[k] = merged[k]
        for k, v in merged.items():
            if k not in ordered:
                ordered[k] = v
        work["critique"] = ordered
        updated += 1

    write_json(vol_path, vol_works)

    if not keep_parts:
        for part_path in part_paths:
            part_path.unlink()

    rel_vol = vol_path.relative_to(REPO_ROOT).as_posix()
    part_note = "kept" if keep_parts else f"removed {len(part_paths)} part file(s)"
    print(f"Merged critique for {updated}/{len(vol_works)} works into {rel_vol} ({part_note}).")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="校验并将分片深度「章法评点」JSON 确定性合入指定卷 data/volumes/vol_XX.json"
    )
    parser.add_argument(
        "--volume",
        type=int,
        required=True,
        help="目标卷号 (1..12)",
    )
    parser.add_argument(
        "--parts",
        nargs="+",
        required=True,
        help="一个或多个分片 JSON 路径或 glob 模式",
    )
    parser.add_argument(
        "--keep-parts",
        action="store_true",
        help="合并成功后保留已消费的分片文件",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    args = build_parser().parse_args(argv)
    return merge_volume_critique(args.volume, args.parts, args.keep_parts)


if __name__ == "__main__":
    raise SystemExit(main())
