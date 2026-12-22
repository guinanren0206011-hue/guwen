#!/usr/bin/env python3
"""
《古文观止》十二卷二百二十二篇可复现语料生产与编译流水线（仅依赖 Python 3 标准库）。

核心能力：
  --build-catalog             从 zh.wikisource.org 解析完整十二卷 222 篇目录，生成 data/guwenguanzhi_catalog.json
  --fetch-volume <1..12>      抓取指定卷维基文库公共领域全文，剥离校注与导航，转为规范简体并缓存至 data/raw_texts/vol_XX.json
  --fetch-works <id1,id2,...> 按 workId 抓取指定篇目原文并更新对应卷缓存
  --prompt <workId>           结合标注规范、受控词表与缓存原文输出单篇结构化标注提示词
  --prompt-volume <1..12>     输出整卷（默认跳过已写篇目，可用 --include-authored 全量输出）标注提示词
  --migrate-existing          幂等将现有 data/works_sample.json 拆分为 data/volumes/vol_XX.json
  --merge-volume <1..12>      校验并将临时分片 JSON 确定性合入 data/volumes/vol_XX.json（支持 --parts / --keep-parts / --replace-existing）
  --compile                   按 canonical globalOrder 确定性汇总 data/volumes/vol_01..12.json 至 data/works_sample.json 与 data/anthologies.json
  --status                    打印十二卷分卷与总进度统计表
"""

from __future__ import annotations

import argparse
import glob
import html as html_lib
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
CATALOG_PATH = DATA_DIR / "guwenguanzhi_catalog.json"
PHILOLOGY_RULES_PATH = DATA_DIR / "philology_rules.json"
VOLUMES_DIR = DATA_DIR / "volumes"
RAW_TEXTS_DIR = DATA_DIR / "raw_texts"
WORKS_PATH = DATA_DIR / "works_sample.json"
ANTHOLOGIES_PATH = DATA_DIR / "anthologies.json"
TAXONOMY_PATH = DATA_DIR / "taxonomy.json"
EDITIONS_PATH = DATA_DIR / "editions.json"
PLACES_PATH = DATA_DIR / "places_sample.json"
RELATIONS_PATH = DATA_DIR / "relations_sample.json"
BOOT_BUNDLE_PATH = DATA_DIR / "boot_bundle.json"
PROMPT_TEMPLATE_PATH = REPO_ROOT / "scripts" / "guwen" / "prompts" / "annotate_work.md"

BOOT_DEFAULT_WORK_ID = "w_yueyanglouji"
BOOT_SLIM_WORK_KEYS: tuple[str, ...] = (
    "id",
    "title",
    "author",
    "dynastyId",
    "genreId",
    "purposeIds",
    "topicIds",
    "difficultyId",
    "lengthBandId",
    "placeIds",
    "yearLabel",
    "yearApprox",
    "eventLabel",
    "charCount",
    "curriculumTag",
    "famousQuotes",
)

WIKISOURCE_API = "https://zh.wikisource.org/w/api.php"
WIKIPEDIA_API = "https://zh.wikipedia.org/w/api.php"
USER_AGENT = "GuwenCorpusBuilder/1.0 (+https://zh.wikisource.org)"

CANONICAL_VOLUME_TITLES: dict[int, str] = {
    1: "卷一·周文",
    2: "卷二·周文",
    3: "卷三·周文",
    4: "卷四·秦文",
    5: "卷五·汉文",
    6: "卷六·汉文",
    7: "卷七·六朝唐文",
    8: "卷八·唐文",
    9: "卷九·唐宋文",
    10: "卷十·宋文",
    11: "卷十一·宋文",
    12: "卷十二·明文",
}

# 既有种子语料中位于十二卷正编 222 篇内的 workId 精确映射
PRESERVED_CANONICAL_WORK_IDS: dict[tuple[int, str], tuple[str, str | None]] = {
    (6, "賈誼過秦論上"): ("w_guoqinlun", "过秦论（上）"),
    (7, "蘭亭集序"): ("w_lantingjixu", "兰亭集序"),
    (7, "陋室銘"): ("w_loushiming", "陋室铭"),
    (7, "阿房宮賦"): ("w_efanggongfu", "阿房宫赋"),
    (9, "岳陽樓記"): ("w_yueyanglouji", "岳阳楼记"),
    (10, "五代史伶官傳序"): ("w_lingguanzhuanxu", "五代史伶官传序"),
    (10, "醉翁亭記"): ("w_zuiwengtingji", "醉翁亭记"),
    (11, "前赤壁賦"): ("w_qianchibifu", "前赤壁赋"),
    (11, "六國論"): ("w_liuguolun", "六国论"),
}

# 既有种子语料中未入清吴氏十二卷 222 篇正编的增补篇目（保留以维持专题选集与关系图谱外键完整）
SUPPLEMENTAL_ENTRIES: list[dict[str, Any]] = [
    {
        "globalOrder": None,
        "supplementalOrder": 1,
        "canonical": False,
        "volumeId": "vol_09",
        "volumeNum": 9,
        "volumeTitle": "卷九·唐宋文",
        "orderInVolume": None,
        "workId": "w_shidexishan",
        "title": "始得西山宴游记",
        "traditionalTitle": "始得西山宴遊記",
        "author": "柳宗元",
        "sourceBook": "柳河东集",
        "dynastyId": "tang",
        "wikisourcePage": "始得西山宴遊記",
        "wikisourceAnchor": "",
        "note": (
            "柳宗元《永州八记》首篇，未入清吴氏十二卷本《古文观止》二百二十二篇"
            "（卷九实收柳宗元《钴鉧潭西小丘记》《小石城山记》等十一篇），"
            "作为既有种子语料增补篇目暂附卷九以维持选集与图谱引用完整。"
        ),
    }
]

# 卷六在维基文库目录左侧标注为朝代（西漢文/東漢文/後漢文），按篇名锚点显式归属作者与规范篇名
VOL6_METADATA: dict[str, tuple[str, str, str | None, str]] = {
    "高帝求賢詔": ("高帝求贤诏", "刘邦", None, "han"),
    "文帝議佐百姓詔": ("文帝议佐百姓诏", "刘恒", None, "han"),
    "景帝令二千石修職詔": ("景帝令二千石修职诏", "刘启", None, "han"),
    "武帝求茂材異等詔": ("武帝求茂材异等诏", "刘彻", None, "han"),
    "賈誼過秦論上": ("过秦论（上）", "贾谊", None, "han"),
    "賈誼治安策一": ("治安策一", "贾谊", None, "han"),
    "鼂錯論貴粟疏": ("论贵粟疏", "晁错", None, "han"),
    "鄒陽獄中上梁王書": ("狱中上梁王书", "邹阳", None, "han"),
    "司馬相如上書諫獵": ("上书谏猎", "司马相如", None, "han"),
    "李陵答蘇武書": ("答苏武书", "李陵", None, "han"),
    "路溫舒尚德緩刑書": ("尚德缓刑书", "路温舒", None, "han"),
    "楊惲報孫會宗書": ("报孙会宗书", "杨恽", None, "han"),
    "光武帝臨淄勞耿弇": ("光武帝临淄劳耿弇", "刘秀", "后汉书", "han"),
    "馬援戒兄子嚴敦書": ("戒兄子严敦书", "马援", None, "han"),
    "諸葛亮前出師表": ("前出师表", "诸葛亮", None, "wei_jin"),
    "諸葛亮後出師表": ("后出师表", "诸葛亮", None, "wei_jin"),
}

VOL7_WEI_JIN_AUTHORS = {"李密", "王羲之", "陶淵明", "陶渊明", "孔稚珪"}
VOL9_TANG_AUTHORS = {"柳宗元"}

SOURCE_BOOK_META: dict[str, tuple[str, str, str]] = {
    "左傳": ("左丘明", "左传", "pre_qin"),
    "國語": ("左丘明", "国语", "pre_qin"),
    "公羊傳": ("公羊高", "公羊传", "pre_qin"),
    "穀梁傳": ("谷梁赤", "谷梁传", "pre_qin"),
    "禮記": ("戴圣（辑）", "礼记", "pre_qin"),
    "戰國策": ("刘向（辑）", "战国策", "pre_qin"),
    "史記": ("司马迁", "史记", "han"),
}

# 维基文库字符规范化补丁（弥补通用繁简表对古典异体字的保留）
CLASSICAL_SIMPLIFY_OVERRIDES: dict[str, str] = {
    "鼂": "晁",
    "爲": "为",
    "旣": "既",
    "卽": "即",
    "閒": "间",
    "祕": "秘",
    "紮": "扎",
    "劄": "札",
}

HAN_RE = re.compile(r"[\u4e00-\u9fff]")
CJK_PUNCT_CLASS = r"《》〈〉「」『』“”‘’，。、；：！？（）【】\u4e00-\u9fff"
SPACE_BEFORE_CJK_RE = re.compile(rf"[ \t]+(?=[{CJK_PUNCT_CLASS}])")
SPACE_AFTER_CJK_RE = re.compile(rf"(?<=[{CJK_PUNCT_CLASS}])[ \t]+")


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def write_compact_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def read_json(path: Path) -> Any:
    raw = path.read_text(encoding="utf-8")
    if raw.startswith("\ufeff"):
        raise ValueError(f"UTF-8 BOM detected in {path}")
    return json.loads(raw)


def load_philology_rules() -> dict[str, Any]:
    if not PHILOLOGY_RULES_PATH.exists():
        return {}
    data = read_json(PHILOLOGY_RULES_PATH)
    if not isinstance(data, dict):
        raise ValueError(f"{PHILOLOGY_RULES_PATH} must contain a JSON object")
    return data


def apply_philology_rules(
    text: str,
    rules: dict[str, Any],
    fix_counts: dict[tuple[str, str], int],
) -> str:
    """按 data/philology_rules.json 确定性执行字级与词组级古籍校勘预清洗，并累计命中次数。"""
    if not text or not rules:
        return text
    char_map = rules.get("autoCharReplacements") or {}
    phrase_map = rules.get("autoPhraseReplacements") or {}
    for mapping in (char_map, phrase_map):
        if not isinstance(mapping, dict):
            continue
        for src, dst in mapping.items():
            if src and src in text:
                cnt = text.count(src)
                text = text.replace(src, dst)
                key = (src, dst)
                fix_counts[key] = fix_counts.get(key, 0) + cnt
    return text


def http_json(url: str, params: dict[str, str], use_post: bool = False, retries: int = 3) -> dict[str, Any]:
    encoded = urllib.parse.urlencode(params)
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            if use_post:
                req = urllib.request.Request(
                    url,
                    data=encoded.encode("utf-8"),
                    headers={
                        "User-Agent": USER_AGENT,
                        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
                    },
                )
            else:
                req = urllib.request.Request(
                    f"{url}?{encoded}",
                    headers={"User-Agent": USER_AGENT},
                )
            with urllib.request.urlopen(req, timeout=30) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            if "error" in payload:
                raise RuntimeError(f"MediaWiki API error: {payload['error']}")
            return payload
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(1.2 * attempt)
    raise RuntimeError(f"Request failed after {retries} retries ({url}): {last_err}")


def fetch_wikisource_parse(page: str, prop: str = "text", variant: str = "zh-cn") -> dict[str, Any]:
    payload = http_json(
        WIKISOURCE_API,
        {
            "action": "parse",
            "page": page,
            "prop": prop,
            "variant": variant,
            "format": "json",
        },
        use_post=False,
    )
    return payload["parse"]


def escape_wikitext_ascii(text: str) -> str:
    """将可能触发 MediaWiki 语法解析的 ASCII 符号转义为数值实体，避免干扰繁简转换。"""
    replacements = {
        "&": "&#38;",
        "<": "&#60;",
        ">": "&#62;",
        "[": "&#91;",
        "]": "&#93;",
        "{": "&#123;",
        "}": "&#125;",
        "|": "&#124;",
        "'": "&#39;",
        "=": "&#61;",
        "*": "&#42;",
        "#": "&#35;",
        ":": "&#58;",
        ";": "&#59;",
        "~": "&#126;",
    }
    return "".join(replacements.get(ch, ch) for ch in text)


def post_normalize_simplified(text: str) -> str:
    for src, dst in CLASSICAL_SIMPLIFY_OVERRIDES.items():
        if src in text:
            text = text.replace(src, dst)
    return text


def convert_lines_to_zh_cn(lines: list[str], chunk_chars: int = 18000) -> list[str]:
    """借助 zh.wikipedia.org 的 MediaWiki ZhConverter 批量将繁体古文准确转为规范简体。"""
    if not lines:
        return []
    results = [""] * len(lines)
    batch_indices: list[int] = []
    batch_len = 0

    def flush_batch(indices: list[int]) -> None:
        if not indices:
            return
        parts = [f"GWLINE{idx}START {escape_wikitext_ascii(lines[idx])} GWLINE{idx}END" for idx in indices]
        wikitext = "\n\n".join(parts)
        payload = http_json(
            WIKIPEDIA_API,
            {
                "action": "parse",
                "text": wikitext,
                "contentmodel": "wikitext",
                "prop": "text",
                "variant": "zh-cn",
                "disablelimitreport": "1",
                "format": "json",
            },
            use_post=True,
        )
        html_out = payload["parse"]["text"]["*"]
        found: dict[int, str] = {}
        for m in re.finditer(r"GWLINE(\d+)START (.*?) GWLINE\1END", html_out, re.S):
            idx = int(m.group(1))
            stripped = re.sub(r"<[^>]+>", "", m.group(2))
            found[idx] = post_normalize_simplified(html_lib.unescape(stripped))
        for idx in indices:
            if idx not in found:
                raise RuntimeError(f"ZhConverter missed line index {idx}")
            results[idx] = found[idx]

    for idx, line in enumerate(lines):
        est = len(line) + 32
        if batch_indices and batch_len + est > chunk_chars:
            flush_batch(batch_indices)
            batch_indices = []
            batch_len = 0
        batch_indices.append(idx)
        batch_len += est
    flush_batch(batch_indices)
    return results


def count_han_chars(text: str) -> int:
    return len(HAN_RE.findall(text))


def length_band_for_count(han_count: int) -> str:
    if han_count <= 200:
        return "short"
    if han_count <= 600:
        return "medium"
    return "long"


def infer_dynasty_and_meta(
    vol_num: int,
    prefix: str,
    anchor: str,
    display_trad: str,
) -> tuple[str, str, str | None, str]:
    """返回 (title_trad_to_convert, author_trad_to_convert, source_book_or_none, dynasty_id)。"""
    if vol_num == 6:
        if anchor not in VOL6_METADATA:
            raise ValueError(f"Unexpected vol 6 anchor: {anchor!r}")
        title_s, author_s, src_book, dyn = VOL6_METADATA[anchor]
        return (title_s, author_s, src_book, dyn)

    if prefix in SOURCE_BOOK_META:
        author_s, src_book, dyn = SOURCE_BOOK_META[prefix]
        return (display_trad, author_s, src_book, dyn)

    if vol_num == 4:
        if prefix == "李斯":
            return (display_trad, "李斯", None, "pre_qin")
        if prefix == "楚辭":
            if anchor == "卜居":
                return (display_trad, "屈原", "楚辞", "pre_qin")
            if anchor == "宋玉對楚王問":
                return (display_trad, "宋玉", "楚辞", "pre_qin")
            return (display_trad, "屈原", "楚辞", "pre_qin")
        raise ValueError(f"Unexpected vol 4 prefix: {prefix!r}")

    if vol_num == 5:
        return (display_trad, prefix, None, "han")

    if vol_num == 7:
        dyn = "wei_jin" if prefix in VOL7_WEI_JIN_AUTHORS else "tang"
        return (display_trad, prefix, None, dyn)

    if vol_num == 8:
        return (display_trad, prefix, None, "tang")

    if vol_num == 9:
        dyn = "tang" if prefix in VOL9_TANG_AUTHORS else "song"
        return (display_trad, prefix, None, dyn)

    if vol_num in (10, 11):
        return (display_trad, prefix, None, "song")

    if vol_num == 12:
        return (display_trad, prefix, None, "ming")

    raise ValueError(f"Unsupported volume number: {vol_num}")


def cmd_build_catalog() -> int:
    print("Fetching 《古文觀止》 catalog from zh.wikisource.org ...", file=sys.stderr)
    parsed = fetch_wikisource_parse("古文觀止", prop="wikitext|text", variant="zh-cn")
    wikitext: str = parsed["wikitext"]["*"]

    taxonomy = read_json(TAXONOMY_PATH)
    valid_dynasties = {d["id"] for d in taxonomy["dynasties"]}

    vol_chunks = re.split(r"==\[\[/卷(\d+)\|([^\]]+)\]\]==", wikitext)
    if len(vol_chunks) < 5:
        raise RuntimeError("Failed to split 12 volumes from Wikisource 古文觀止 wikitext")

    raw_entries: list[dict[str, Any]] = []
    volumes_summary: list[dict[str, Any]] = []
    global_order = 0

    for i in range(1, len(vol_chunks), 3):
        vol_num = int(vol_chunks[i])
        body = vol_chunks[i + 2]
        vol_id = f"vol_{vol_num:02d}"
        vol_title = CANONICAL_VOLUME_TITLES[vol_num]
        ws_page = f"古文觀止/卷{vol_num}"

        lines = [ln.strip() for ln in body.splitlines() if ln.strip().startswith("#")]
        order_in_vol = 0
        for ln in lines:
            m = re.match(
                r"^#([^\[　\s]+)[　\s]*\[\[([^\]#|]+)(?:#([^\]|]+))?\|([^\]]+)\]\]",
                ln,
            )
            if not m:
                raise RuntimeError(f"Unable to parse catalog line in vol {vol_num}: {ln}")
            prefix = m.group(1).strip()
            link_page = m.group(2).strip()
            anchor = (m.group(3) or m.group(4)).strip()
            display_trad = m.group(4).strip()

            order_in_vol += 1
            global_order += 1

            preserved = PRESERVED_CANONICAL_WORK_IDS.get((vol_num, anchor))
            if preserved:
                work_id, title_override = preserved
            else:
                work_id = f"w_v{vol_num:02d}_{order_in_vol:02d}"
                title_override = None

            title_src, author_src, src_book, dynasty_id = infer_dynasty_and_meta(
                vol_num, prefix, anchor, display_trad
            )
            if dynasty_id not in valid_dynasties:
                raise RuntimeError(f"Invalid dynastyId {dynasty_id!r} for {work_id}")

            # 修正卷六目录“帝令二千石修職詔”漏字，以真实锚点作为繁体题名
            trad_title = anchor if (vol_num == 6 and display_trad == "帝令二千石修職詔") else display_trad

            raw_entries.append(
                {
                    "globalOrder": global_order,
                    "volumeId": vol_id,
                    "volumeNum": vol_num,
                    "volumeTitle": vol_title,
                    "orderInVolume": order_in_vol,
                    "workId": work_id,
                    "titleSrc": title_override if title_override is not None else title_src,
                    "needsTitleConvert": title_override is None and vol_num != 6,
                    "traditionalTitle": trad_title,
                    "authorSrc": author_src,
                    "needsAuthorConvert": vol_num not in (1, 2, 3, 4, 5, 6),
                    "sourceBook": src_book,
                    "dynastyId": dynasty_id,
                    "wikisourcePage": link_page or ws_page,
                    "wikisourceAnchor": anchor,
                }
            )

        volumes_summary.append(
            {
                "volumeId": vol_id,
                "volumeNum": vol_num,
                "volumeTitle": vol_title,
                "wikisourcePage": ws_page,
                "workCount": order_in_vol,
            }
        )

    assert len(volumes_summary) == 12, f"Expected 12 volumes, got {len(volumes_summary)}"
    assert len(raw_entries) == 222, f"Expected 222 canonical works, got {len(raw_entries)}"

    # 批量繁转简
    to_convert: list[str] = []
    title_slots: dict[int, int] = {}
    author_slots: dict[int, int] = {}
    for idx, item in enumerate(raw_entries):
        if item["needsTitleConvert"]:
            title_slots[idx] = len(to_convert)
            to_convert.append(item["titleSrc"])
        if item["needsAuthorConvert"]:
            author_slots[idx] = len(to_convert)
            to_convert.append(item["authorSrc"])

    print(f"Converting {len(to_convert)} title/author strings to zh-cn via MediaWiki ZhConverter ...", file=sys.stderr)
    converted = convert_lines_to_zh_cn(to_convert)

    entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, item in enumerate(raw_entries):
        wid = item["workId"]
        if wid in seen_ids:
            raise RuntimeError(f"Duplicate workId generated: {wid}")
        seen_ids.add(wid)

        title_simp = converted[title_slots[idx]] if idx in title_slots else item["titleSrc"]
        author_simp = converted[author_slots[idx]] if idx in author_slots else item["authorSrc"]

        entries.append(
            {
                "globalOrder": item["globalOrder"],
                "volumeId": item["volumeId"],
                "volumeNum": item["volumeNum"],
                "volumeTitle": item["volumeTitle"],
                "orderInVolume": item["orderInVolume"],
                "workId": wid,
                "title": title_simp,
                "traditionalTitle": item["traditionalTitle"],
                "author": author_simp,
                "sourceBook": item["sourceBook"],
                "dynastyId": item["dynastyId"],
                "wikisourcePage": item["wikisourcePage"],
                "wikisourceAnchor": item["wikisourceAnchor"],
            }
        )

    for sup in SUPPLEMENTAL_ENTRIES:
        if sup["workId"] in seen_ids:
            raise RuntimeError(f"Supplemental workId collides with canonical entry: {sup['workId']}")

    catalog = {
        "schemaVersion": 1,
        "source": "https://zh.wikisource.org/wiki/古文觀止",
        "edition": "清·吴楚材、吴调侯编选十二卷本（1695）",
        "canonicalCount": len(entries),
        "volumes": volumes_summary,
        "entries": entries,
        "supplementalEntries": SUPPLEMENTAL_ENTRIES,
    }
    write_json(CATALOG_PATH, catalog)

    print(f"Wrote {CATALOG_PATH.relative_to(REPO_ROOT)} (12 volumes, {len(entries)} canonical works + {len(SUPPLEMENTAL_ENTRIES)} supplemental).")
    for v in volumes_summary:
        print(f"  {v['volumeId']} {v['volumeTitle']:<10} : {v['workCount']:2d} works")
    return 0


def load_catalog() -> dict[str, Any]:
    if not CATALOG_PATH.exists():
        raise FileNotFoundError(
            f"Catalog not found at {CATALOG_PATH}. Run: python scripts/guwen/build_volume.py --build-catalog"
        )
    return read_json(CATALOG_PATH)


def index_catalog(catalog: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    canonical_by_id = {e["workId"]: e for e in catalog["entries"]}
    all_by_id = dict(canonical_by_id)
    for sup in catalog.get("supplementalEntries", []):
        all_by_id[sup["workId"]] = sup
    return canonical_by_id, all_by_id


def clean_wikisource_section_html(section_html: str) -> tuple[list[str], str]:
    """
    剥离维基文库导航栏、编辑链接、行内吴氏小注 (<small>) 与文末总评 (<pre>)，
    返回 (原文繁体段落列表, 可选吴氏文末总评繁体文本)。
    """
    # 先提取文末 <pre> 吴氏评语（不混入原文）
    pre_blocks = re.findall(r"<pre[^>]*>(.*?)</pre>", section_html, flags=re.S | re.I)
    wu_comment = "\n".join(
        html_lib.unescape(re.sub(r"<[^>]+>", "", b)).strip() for b in pre_blocks
    ).strip()

    cleaned = section_html
    # 剔除非正文容器：editsection、style、script、table、dl、pre、small、sup、noprint div
    for pattern in (
        r"<style\b[^>]*>.*?</style>",
        r"<script\b[^>]*>.*?</script>",
        r"<span\b[^>]*class=\"[^\"]*mw-editsection[^\"]*\"[^>]*>.*?</span>\s*</span>",
        r"<span\b[^>]*class=\"[^\"]*mw-editsection[^\"]*\"[^>]*>.*?</span>",
        r"<table\b[^>]*>.*?</table>",
        r"<dl\b[^>]*>.*?</dl>",
        r"<pre\b[^>]*>.*?</pre>",
        r"<small\b[^>]*>.*?</small>",
        r"<sup\b[^>]*>.*?</sup>",
        r"<div\b[^>]*class=\"[^\"]*noprint[^\"]*\"[^>]*>.*?</div>",
        r"<h[1-6]\b[^>]*>.*?</h[1-6]>",
    ):
        cleaned = re.sub(pattern, "", cleaned, flags=re.S | re.I)

    # 逐 <p> 提取段落
    raw_paras = re.findall(r"<p\b[^>]*>(.*?)</p>", cleaned, flags=re.S | re.I)
    paragraphs: list[str] = []
    for raw_p in raw_paras:
        # <br> 转为换行后清理空白
        p_txt = re.sub(r"<br\s*/?>", "\n", raw_p, flags=re.I)
        p_txt = re.sub(r"<[^>]+>", "", p_txt)
        p_txt = html_lib.unescape(p_txt)
        # 去除首行全角缩进与行内因剥离 <small> 残留的冗余空白
        sub_lines = []
        for sub in p_txt.splitlines():
            s = sub.replace("\u3000", "").replace("\xa0", " ").strip()
            s = re.sub(r"[ \t]+", " ", s)
            s = SPACE_BEFORE_CJK_RE.sub("", s)
            s = SPACE_AFTER_CJK_RE.sub("", s)
            if s:
                sub_lines.append(s)
        joined = "".join(sub_lines).strip()
        if joined:
            paragraphs.append(joined)

    return paragraphs, wu_comment


def split_volume_html_by_h2(volume_html: str) -> dict[str, str]:
    """将卷页 HTML 按 <h2 id="..."> 切分为 anchor -> section_html 映射。"""
    # 兼容 MediaWiki 新版 <div class="mw-heading mw-heading2"><h2 id="...">...</h2>...</div> 及旧版 <h2>
    h2_iter = list(re.finditer(r"<h2\b[^>]*\bid=\"([^\"]+)\"[^>]*>", volume_html))
    sections: dict[str, str] = {}
    for idx, match in enumerate(h2_iter):
        anchor_raw = html_lib.unescape(match.group(1))
        start = match.start()
        end = h2_iter[idx + 1].start() if idx + 1 < len(h2_iter) else len(volume_html)
        section_html = volume_html[start:end]
        # 去掉尾部下一个 heading 的包装开标签
        section_html = re.sub(r"<div\s+class=\"mw-heading[^\"]*\">\s*$", "", section_html)
        sections[anchor_raw] = section_html
        # 也存下 URL-decoded 及下划线转空格的键以防锚点编码差异
        decoded = urllib.parse.unquote(anchor_raw)
        sections[decoded] = section_html
        sections[decoded.replace("_", " ")] = section_html
    return sections


def fetch_and_cache_entries(entries: list[dict[str, Any]]) -> dict[str, Path]:
    """按 wikisourcePage 分组抓取原始 HTML，转简体并写入 data/raw_texts/vol_XX.json。"""
    philology_rules = load_philology_rules()
    by_page: dict[str, list[dict[str, Any]]] = {}
    for entry in entries:
        by_page.setdefault(entry["wikisourcePage"], []).append(entry)

    # 先按 volumeId 载入已有缓存以便增量合并
    vol_caches: dict[str, dict[str, Any]] = {}
    touched_paths: dict[str, Path] = {}

    def get_vol_cache(vol_id: str, vol_num: int, vol_title: str) -> dict[str, Any]:
        if vol_id not in vol_caches:
            cache_path = RAW_TEXTS_DIR / f"{vol_id}.json"
            if cache_path.exists():
                vol_caches[vol_id] = read_json(cache_path)
            else:
                vol_caches[vol_id] = {
                    "volumeId": vol_id,
                    "volumeNum": vol_num,
                    "volumeTitle": vol_title,
                    "source": f"https://zh.wikisource.org/wiki/古文觀止/卷{vol_num}",
                    "works": {},
                }
        return vol_caches[vol_id]

    for page, page_entries in by_page.items():
        print(f"Fetching {page} ({len(page_entries)} work(s)) from zh.wikisource.org ...", file=sys.stderr)
        parsed = fetch_wikisource_parse(page, prop="text", variant="zh-cn")
        page_html: str = parsed["text"]["*"]

        is_volume_page = page.startswith("古文觀止/卷")
        sections_map = split_volume_html_by_h2(page_html) if is_volume_page else {}
        variant_table = str.maketrans("爲羣衆眞峯裏啓敍遊喫纔於臺", "為群眾真峰裡啟敘游吃才于台")

        def normalize_anchor_key(raw_key: str) -> str:
            cleaned = re.sub(r"[〈（(][^〉）)]*[〉）)]", "", raw_key)
            return cleaned.translate(variant_table).replace("_", " ").strip()

        normalized_sections_map = {
            normalize_anchor_key(k): v
            for k, v in sections_map.items()
        }

        extracted: list[tuple[dict[str, Any], list[str], str]] = []
        for entry in page_entries:
            anchor = entry.get("wikisourceAnchor") or ""
            if is_volume_page:
                norm_anchor = normalize_anchor_key(anchor)
                sec_html = (
                    sections_map.get(anchor)
                    or sections_map.get(anchor.replace(" ", "_"))
                    or normalized_sections_map.get(norm_anchor)
                )
                if sec_html is None and norm_anchor:
                    fuzzy_hits = [
                        v
                        for k, v in normalized_sections_map.items()
                        if k and len(k) >= 3 and (norm_anchor.endswith(k) or k.endswith(norm_anchor))
                    ]
                    if len(fuzzy_hits) == 1:
                        sec_html = fuzzy_hits[0]
                if sec_html is None:
                    raise RuntimeError(
                        f"Anchor {anchor!r} not found in {page}. Available sample: {list(sections_map.keys())[:12]}"
                    )
                trad_paras, trad_comment = clean_wikisource_section_html(sec_html)
            else:
                trad_paras, trad_comment = clean_wikisource_section_html(page_html)

            if not trad_paras:
                raise RuntimeError(f"Zero paragraphs extracted for {entry['workId']} ({entry['title']})")
            extracted.append((entry, trad_paras, trad_comment))

        # 一次性批量繁转简该页全部段落
        flat_lines: list[str] = []
        slices: list[tuple[int, int, int | None]] = []
        for _, trad_paras, trad_comment in extracted:
            p_start = len(flat_lines)
            flat_lines.extend(trad_paras)
            p_end = len(flat_lines)
            c_idx: int | None = None
            if trad_comment:
                c_idx = len(flat_lines)
                flat_lines.append(trad_comment)
            slices.append((p_start, p_end, c_idx))

        print(f"Converting {len(flat_lines)} extracted paragraphs to zh-cn ...", file=sys.stderr)
        simp_lines = convert_lines_to_zh_cn(flat_lines)

        for (entry, _, _), (p_start, p_end, c_idx) in zip(extracted, slices):
            fix_counts: dict[tuple[str, str], int] = {}
            cleaned_title = apply_philology_rules(entry["title"], philology_rules, fix_counts)
            simp_paras = [
                apply_philology_rules(p.strip(), philology_rules, fix_counts)
                for p in simp_lines[p_start:p_end]
                if p.strip()
            ]
            simp_comment = simp_lines[c_idx].strip() if c_idx is not None else ""
            philology_fixes = [
                {"from": src, "to": dst, "count": cnt}
                for (src, dst), cnt in fix_counts.items()
            ]
            if philology_fixes:
                fix_summary = ", ".join(f"{f['from']}->{f['to']}x{f['count']}" for f in philology_fixes)
                print(f"[philology] {entry['workId']} ({cleaned_title}): {fix_summary}", file=sys.stderr)

            joined_text = "".join(simp_paras)
            han_count = count_han_chars(joined_text)

            vol_id = entry["volumeId"]
            cache = get_vol_cache(vol_id, entry["volumeNum"], entry["volumeTitle"])
            cache["works"][entry["workId"]] = {
                "workId": entry["workId"],
                "globalOrder": entry["globalOrder"],
                "orderInVolume": entry["orderInVolume"],
                "title": cleaned_title,
                "traditionalTitle": entry["traditionalTitle"],
                "author": entry["author"],
                "sourceBook": entry["sourceBook"],
                "dynastyId": entry["dynastyId"],
                "wikisourcePage": entry["wikisourcePage"],
                "wikisourceAnchor": entry["wikisourceAnchor"],
                "hanCharCount": han_count,
                "suggestedLengthBandId": length_band_for_count(han_count),
                "paragraphCount": len(simp_paras),
                "paragraphs": simp_paras,
                "wuCommentary": simp_comment,
                "philologyFixes": philology_fixes,
            }
            touched_paths[vol_id] = RAW_TEXTS_DIR / f"{vol_id}.json"

    for vol_id, path in touched_paths.items():
        cache = vol_caches[vol_id]
        # 按 orderInVolume 确定性排序 works 键
        ordered_works = dict(
            sorted(
                cache["works"].items(),
                key=lambda kv: (
                    kv[1].get("orderInVolume") is None,
                    kv[1].get("orderInVolume") or 9999,
                    kv[0],
                ),
            )
        )
        cache["works"] = ordered_works
        write_json(path, cache)
        print(f"Cached {len(ordered_works)} work(s) -> {path.relative_to(REPO_ROOT)}")

    return touched_paths


def cmd_fetch_volume(vol_num: int) -> int:
    if not 1 <= vol_num <= 12:
        raise ValueError("--fetch-volume expects an integer in 1..12")
    catalog = load_catalog()
    entries = [e for e in catalog["entries"] if e["volumeNum"] == vol_num]
    fetch_and_cache_entries(entries)
    return 0


def cmd_fetch_works(work_ids_csv: str) -> int:
    catalog = load_catalog()
    _, all_by_id = index_catalog(catalog)
    requested = [w.strip() for w in work_ids_csv.split(",") if w.strip()]
    if not requested:
        raise ValueError("--fetch-works requires at least one workId")
    entries = []
    for wid in requested:
        if wid not in all_by_id:
            raise KeyError(f"Unknown workId in catalog: {wid}")
        entries.append(all_by_id[wid])
    fetch_and_cache_entries(entries)
    return 0


def load_authored_works_map() -> dict[str, dict[str, Any]]:
    authored: dict[str, dict[str, Any]] = {}
    if VOLUMES_DIR.exists():
        for vol_num in range(1, 13):
            vp = VOLUMES_DIR / f"vol_{vol_num:02d}.json"
            if vp.exists():
                for w in read_json(vp):
                    authored[w["id"]] = w
    elif WORKS_PATH.exists():
        for w in read_json(WORKS_PATH):
            authored[w["id"]] = w
    return authored


def ensure_raw_work(entry: dict[str, Any]) -> dict[str, Any]:
    cache_path = RAW_TEXTS_DIR / f"{entry['volumeId']}.json"
    if cache_path.exists():
        cache = read_json(cache_path)
        if entry["workId"] in cache.get("works", {}):
            return cache["works"][entry["workId"]]
    fetch_and_cache_entries([entry])
    cache = read_json(cache_path)
    return cache["works"][entry["workId"]]


def format_prompt_for_entry(
    entry: dict[str, Any],
    raw_work: dict[str, Any],
    template_text: str,
    taxonomy: dict[str, Any],
    existing_ids: list[str],
) -> str:
    vocab_summary = {
        "dynasties": [d["id"] for d in taxonomy["dynasties"]],
        "genres": [f"{g['id']}({g['label']})" for g in taxonomy["genres"]],
        "purposes": [f"{p['id']}({p['label']})" for p in taxonomy["purposes"]],
        "topics": [f"{t['id']}({t['label']})" for t in taxonomy["topics"]],
        "difficulties": [d["id"] for d in taxonomy["difficulties"]],
        "lengthBands": [lb["id"] for lb in taxonomy["lengthBands"]],
        "relationKinds": [f"{r['id']}({r['label']})" for r in taxonomy["relationKinds"]],
    }
    para_lines = [f"[{i}] {p}" for i, p in enumerate(raw_work["paragraphs"])]
    meta_block = json.dumps(
        {
            "workId": entry["workId"],
            "globalOrder": entry["globalOrder"],
            "volumeId": entry["volumeId"],
            "volumeTitle": entry["volumeTitle"],
            "title": entry["title"],
            "author": entry["author"],
            "sourceBook": entry["sourceBook"],
            "dynastyId": entry["dynastyId"],
            "exactHanCharCount": raw_work["hanCharCount"],
            "requiredLengthBandId": raw_work["suggestedLengthBandId"],
            "paragraphCount": raw_work["paragraphCount"],
        },
        ensure_ascii=False,
        indent=2,
    )
    sections = [
        template_text.strip(),
        "\n---\n## 本篇目录元数据（须严格一致）\n```json\n" + meta_block + "\n```",
        "\n## 允许的封闭词表 ID（来自 data/taxonomy.json）\n```json\n"
        + json.dumps(vocab_summary, ensure_ascii=False, indent=2)
        + "\n```",
        "\n## 当前已收录可关联篇目 ID（用于 relations）\n" + ", ".join(existing_ids),
        "\n## 维基文库简体校对原文（逐段保留，严禁删节）\n" + "\n\n".join(para_lines),
    ]
    return "\n".join(sections) + "\n"


def cmd_prompt(work_id: str | None, vol_num: int | None, include_authored: bool, out_path: str | None) -> int:
    catalog = load_catalog()
    _, all_by_id = index_catalog(catalog)
    taxonomy = read_json(TAXONOMY_PATH)
    template_text = PROMPT_TEMPLATE_PATH.read_text(encoding="utf-8")
    authored = load_authored_works_map()
    existing_ids = sorted(authored.keys())

    if work_id:
        if work_id not in all_by_id:
            raise KeyError(f"Unknown workId: {work_id}")
        targets = [all_by_id[work_id]]
    elif vol_num is not None:
        if not 1 <= vol_num <= 12:
            raise ValueError("--prompt-volume expects 1..12")
        targets = [
            e
            for e in catalog["entries"]
            if e["volumeNum"] == vol_num and (include_authored or e["workId"] not in authored)
        ]
    else:
        raise ValueError("Specify --prompt <workId> or --prompt-volume <1..12>")

    rendered_blocks = []
    for entry in targets:
        raw_work = ensure_raw_work(entry)
        rendered_blocks.append(format_prompt_for_entry(entry, raw_work, template_text, taxonomy, existing_ids))

    full_output = "\n\n================================================================================\n\n".join(
        rendered_blocks
    )
    if out_path:
        dest = Path(out_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(full_output, encoding="utf-8", newline="\n")
        print(f"Wrote {len(targets)} prompt(s) -> {dest}")
    else:
        sys.stdout.write(full_output)
    return 0


def canonical_sort_key(work_id: str, all_by_id: dict[str, dict[str, Any]]) -> tuple[int, int, str]:
    entry = all_by_id[work_id]
    if entry.get("globalOrder") is not None:
        return (0, int(entry["globalOrder"]), work_id)
    return (1, int(entry.get("supplementalOrder") or 9999), work_id)


def volume_sort_key(work_id: str, all_by_id: dict[str, dict[str, Any]]) -> tuple[int, int, str]:
    entry = all_by_id[work_id]
    if entry.get("orderInVolume") is not None:
        return (0, int(entry["orderInVolume"]), work_id)
    return (1, int(entry.get("supplementalOrder") or 9999), work_id)


def cmd_migrate_existing() -> int:
    catalog = load_catalog()
    _, all_by_id = index_catalog(catalog)
    works: list[dict[str, Any]] = read_json(WORKS_PATH)

    by_vol: dict[str, list[dict[str, Any]]] = {}
    seen: set[str] = set()
    for w in works:
        wid = w["id"]
        if wid in seen:
            raise RuntimeError(f"Duplicate work id in {WORKS_PATH}: {wid}")
        seen.add(wid)
        if wid not in all_by_id:
            raise KeyError(f"Work {wid!r} ({w.get('title')}) not found in catalog")
        vol_id = all_by_id[wid]["volumeId"]
        by_vol.setdefault(vol_id, []).append(w)

    VOLUMES_DIR.mkdir(parents=True, exist_ok=True)
    written = 0
    for vol_num in range(1, 13):
        vol_id = f"vol_{vol_num:02d}"
        vol_works = by_vol.get(vol_id, [])
        if not vol_works:
            continue
        vol_works.sort(key=lambda w: volume_sort_key(w["id"], all_by_id))
        dest = VOLUMES_DIR / f"{vol_id}.json"
        write_json(dest, vol_works)
        written += 1
        print(f"Migrated {len(vol_works):2d} work(s) -> {dest.relative_to(REPO_ROOT)}: {[w['id'] for w in vol_works]}")

    print(f"Migration complete: {len(works)} works distributed across {written} volume file(s).")
    return 0


def concat_work_original_text(work: dict[str, Any]) -> str:
    paragraphs = work.get("paragraphs")
    if not isinstance(paragraphs, list):
        raise ValueError(f"Work {work.get('id')!r} missing valid paragraphs list")
    chunks: list[str] = []
    for p_idx, para in enumerate(paragraphs):
        if not isinstance(para, dict) or not isinstance(para.get("segments"), list):
            raise ValueError(f"Work {work.get('id')!r} paragraphs[{p_idx}] missing valid segments list")
        for seg in para["segments"]:
            if isinstance(seg, dict) and isinstance(seg.get("content"), str):
                chunks.append(seg["content"])
    return "".join(chunks)


def cmd_merge_volume(
    vol_num: int,
    parts_pattern: str | None = None,
    keep_parts: bool = False,
    replace_existing: bool = False,
) -> int:
    if not 1 <= vol_num <= 12:
        raise ValueError("--merge-volume expects an integer in 1..12")

    catalog = load_catalog()
    _, all_by_id = index_catalog(catalog)
    vol_id = f"vol_{vol_num:02d}"
    vol_meta = next((v for v in catalog["volumes"] if v["volumeId"] == vol_id), None)
    if vol_meta is None:
        raise RuntimeError(f"Volume {vol_id} not found in catalog")
    vol_total = int(vol_meta["workCount"])
    vol_path = VOLUMES_DIR / f"{vol_id}.json"

    pattern_str = parts_pattern or f"tmp/vol{vol_num:02d}_part_*.json"
    pattern_path = Path(pattern_str)
    glob_target = str(pattern_path if pattern_path.is_absolute() else REPO_ROOT / pattern_path)
    part_paths = sorted(Path(p) for p in glob.glob(glob_target, recursive=True))
    if not part_paths:
        raise FileNotFoundError(f"No part files matched pattern {pattern_str!r} (resolved: {glob_target})")

    merged_by_id: dict[str, dict[str, Any]] = {}
    existing_count = 0
    if vol_path.exists():
        existing_works = read_json(vol_path)
        if not isinstance(existing_works, list):
            raise ValueError(f"{vol_path} must contain a JSON array")
        for w in existing_works:
            if not isinstance(w, dict) or not isinstance(w.get("id"), str) or not w["id"]:
                raise ValueError(f"Invalid work entry in existing {vol_path}")
            wid = w["id"]
            if wid not in all_by_id:
                raise KeyError(f"Existing work {wid!r} in {vol_path.name} is not registered in catalog")
            expected_vol = all_by_id[wid]["volumeId"]
            if expected_vol != vol_id:
                raise ValueError(
                    f"Existing work {wid!r} in {vol_path.name} belongs to {expected_vol}, not {vol_id}"
                )
            if wid in merged_by_id:
                raise ValueError(f"Duplicate workId {wid!r} inside existing {vol_path.name}")
            merged_by_id[wid] = w
        existing_count = len(existing_works)

    seen_in_parts: set[str] = set()
    new_count = 0
    replaced_count = 0

    for part_path in part_paths:
        part_works = read_json(part_path)
        if not isinstance(part_works, list):
            raise ValueError(f"Part file {part_path} must contain a JSON array")
        for w in part_works:
            if not isinstance(w, dict) or not isinstance(w.get("id"), str) or not w["id"]:
                raise ValueError(f"Invalid work entry in part file {part_path}")
            wid = w["id"]
            if wid not in all_by_id:
                raise KeyError(f"Work {wid!r} in {part_path.name} is not registered in catalog")
            expected_vol = all_by_id[wid]["volumeId"]
            if expected_vol != vol_id:
                raise ValueError(
                    f"Work {wid!r} in {part_path.name} belongs to {expected_vol}, expected {vol_id}"
                )
            if wid in seen_in_parts:
                raise ValueError(f"Duplicate workId {wid!r} across part files (collision in {part_path.name})")
            seen_in_parts.add(wid)

            if wid in merged_by_id:
                if not replace_existing:
                    raise ValueError(
                        f"Duplicate workId {wid!r} already exists in {vol_path.relative_to(REPO_ROOT)} "
                        f"(pass --replace-existing to overwrite)"
                    )
                merged_by_id[wid] = w
                replaced_count += 1
            else:
                merged_by_id[wid] = w
                new_count += 1

    # 校验全部待写入篇目的精确 BMP 汉字数与长度分档
    validation_errors: list[str] = []
    for wid, work in merged_by_id.items():
        full_text = concat_work_original_text(work)
        actual_han = count_han_chars(full_text)
        declared_han = work.get("charCount")
        if declared_han != actual_han:
            diff_str = f"{actual_han - declared_han:+d}" if isinstance(declared_han, int) else "N/A"
            validation_errors.append(
                f"  - {wid} ({work.get('title', '')}): charCount mismatch "
                f"(declared={declared_han!r}, actual={actual_han}, diff={diff_str})"
            )
        expected_band = length_band_for_count(actual_han)
        declared_band = work.get("lengthBandId")
        if declared_band != expected_band:
            validation_errors.append(
                f"  - {wid} ({work.get('title', '')}): lengthBandId mismatch "
                f"(declared={declared_band!r}, expected={expected_band!r} for {actual_han} Han chars)"
            )

    if validation_errors:
        raise ValueError(
            f"Merge aborted for {vol_id} due to {len(validation_errors)} metric mismatch(es):\n"
            + "\n".join(validation_errors)
        )

    merged_works = sorted(merged_by_id.values(), key=lambda w: volume_sort_key(w["id"], all_by_id))
    write_json(vol_path, merged_works)

    if not keep_parts:
        for part_path in part_paths:
            part_path.unlink()

    rel_vol_path = vol_path.relative_to(REPO_ROOT).as_posix()
    replace_note = f" ({replaced_count} replaced)" if replaced_count else ""
    print(
        f"Merged {existing_count} existing + {new_count} new{replace_note} = "
        f"{len(merged_works)}/{vol_total} works into {rel_vol_path}"
    )
    return 0


def cmd_compile() -> int:
    catalog = load_catalog()
    _, all_by_id = index_catalog(catalog)

    compiled_works: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    anthology_volumes: list[dict[str, Any]] = []

    for vol_meta in catalog["volumes"]:
        vol_id = vol_meta["volumeId"]
        vol_path = VOLUMES_DIR / f"{vol_id}.json"
        if not vol_path.exists():
            continue
        vol_works = read_json(vol_path)
        if not isinstance(vol_works, list):
            raise RuntimeError(f"{vol_path} must contain a JSON array")
        if not vol_works:
            continue

        for w in vol_works:
            wid = w["id"]
            if wid in seen_ids:
                raise RuntimeError(f"Duplicate work id {wid!r} across volume files")
            if wid not in all_by_id:
                raise KeyError(f"Work {wid!r} in {vol_path.name} is not registered in catalog")
            expected_vol = all_by_id[wid]["volumeId"]
            if expected_vol != vol_id:
                raise RuntimeError(
                    f"Work {wid!r} is in {vol_path.name}, but catalog assigns it to {expected_vol}"
                )
            seen_ids.add(wid)

        vol_works_sorted = sorted(vol_works, key=lambda w: volume_sort_key(w["id"], all_by_id))
        compiled_works.extend(vol_works_sorted)
        anthology_volumes.append(
            {
                "id": vol_id,
                "title": vol_meta["volumeTitle"],
                "workIds": [w["id"] for w in vol_works_sorted],
            }
        )

    if not compiled_works:
        raise RuntimeError(f"No works found in {VOLUMES_DIR}. Run --migrate-existing first.")

    compiled_works.sort(key=lambda w: canonical_sort_key(w["id"], all_by_id))
    write_json(WORKS_PATH, compiled_works)

    # 保留既有选本顶层结构，确定性重生 anth_guwenguanzhi 卷次与篇目顺序
    existing_anthologies: list[dict[str, Any]] = read_json(ANTHOLOGIES_PATH) if ANTHOLOGIES_PATH.exists() else []
    other_anthologies = [a for a in existing_anthologies if a.get("id") != "anth_guwenguanzhi"]
    guwen_anthology = {
        "id": "anth_guwenguanzhi",
        "title": "古文观止",
        "subtitle": "清·吴楚材、吴调侯编选（十二卷本）",
        "volumes": anthology_volumes,
    }
    anthologies_out = [guwen_anthology, *other_anthologies]
    write_json(ANTHOLOGIES_PATH, anthologies_out)

    # 生成首屏轻量聚合包 data/boot_bundle.json（含默认精读篇完整正文，其余篇目保留索引元数据）
    taxonomy = read_json(TAXONOMY_PATH)
    editions = read_json(EDITIONS_PATH)
    places = read_json(PLACES_PATH)
    relations = read_json(RELATIONS_PATH)

    boot_work_id = BOOT_DEFAULT_WORK_ID if BOOT_DEFAULT_WORK_ID in seen_ids else compiled_works[0]["id"]
    slim_works: list[dict[str, Any]] = []
    for w in compiled_works:
        if w["id"] == boot_work_id:
            slim_works.append(w)
        else:
            slim_works.append({k: w[k] for k in BOOT_SLIM_WORK_KEYS if k in w})

    boot_bundle = {
        "version": 1,
        "bootWorkIds": [boot_work_id],
        "taxonomy": taxonomy,
        "anthologies": anthologies_out,
        "editions": editions,
        "places": places,
        "relations": relations,
        "works": slim_works,
    }
    write_compact_json(BOOT_BUNDLE_PATH, boot_bundle)
    boot_bytes = BOOT_BUNDLE_PATH.stat().st_size

    print(
        f"Compiled {len(compiled_works)} work(s) across {len(anthology_volumes)} non-empty volume(s) -> "
        f"{WORKS_PATH.relative_to(REPO_ROOT)}, {ANTHOLOGIES_PATH.relative_to(REPO_ROOT)}, "
        f"& {BOOT_BUNDLE_PATH.relative_to(REPO_ROOT)} ({boot_bytes:,} bytes)"
    )
    return 0


def cmd_status() -> int:
    catalog = load_catalog()
    canonical_by_id, _ = index_catalog(catalog)
    authored = load_authored_works_map()

    authored_canonical = {wid for wid in authored if wid in canonical_by_id}
    authored_supplemental = [
        sup for sup in catalog.get("supplementalEntries", []) if sup["workId"] in authored
    ]

    print("《古文观止》十二卷语料进度表")
    print("=" * 62)
    print(f"{'卷号':<8} {'卷名':<12} {'已录':>6} {'正编总计':>8} {'进度':>9}")
    print("-" * 62)

    grand_authored = 0
    grand_total = 0
    for vol_meta in catalog["volumes"]:
        vol_id = vol_meta["volumeId"]
        vol_entries = [e for e in catalog["entries"] if e["volumeId"] == vol_id]
        total = len(vol_entries)
        done = sum(1 for e in vol_entries if e["workId"] in authored_canonical)
        pct = (done / total * 100.0) if total else 0.0
        grand_authored += done
        grand_total += total
        print(f"{vol_id:<8} {vol_meta['volumeTitle']:<10} {done:>6d} {total:>8d} {pct:>8.1f}%")

    print("-" * 62)
    grand_pct = (grand_authored / grand_total * 100.0) if grand_total else 0.0
    print(f"{'TOTAL':<8} {'十二卷正编':<10} {grand_authored:>6d} {grand_total:>8d} {grand_pct:>8.1f}%")
    print("=" * 62)
    if authored_supplemental:
        sup_labels = ", ".join(f"{s['workId']}({s['title']}@{s['volumeId']})" for s in authored_supplemental)
        print(f"增补种子篇目（非吴氏十二卷正编 222 篇内）: {len(authored_supplemental)} 篇 [{sup_labels}]")
        print(f"当前已编译总篇目（含增补）: {len(authored)} 篇")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="《古文观止》十二卷 222 篇批生产、缓存抓取与确定性编译工具"
    )
    parser.add_argument("--build-catalog", action="store_true", help="从 zh.wikisource.org 生成 12 卷 222 篇标准目录")
    parser.add_argument("--fetch-volume", type=int, metavar="N", help="抓取第 N 卷 (1..12) 原文并缓存至 data/raw_texts/")
    parser.add_argument("--fetch-works", type=str, metavar="IDS", help="逗号分隔的 workId 列表，抓取原文并写入缓存")
    parser.add_argument("--prompt", type=str, metavar="WORK_ID", help="输出单篇标注提示词")
    parser.add_argument("--prompt-volume", type=int, metavar="N", help="输出第 N 卷标注提示词")
    parser.add_argument("--include-authored", action="store_true", help="与 --prompt-volume 联用，包含已撰写篇目")
    parser.add_argument("--out", type=str, metavar="PATH", help="将 --prompt/--prompt-volume 输出写入指定文件")
    parser.add_argument("--migrate-existing", action="store_true", help="将 data/works_sample.json 拆分迁移至 data/volumes/vol_XX.json")
    parser.add_argument("--merge-volume", type=int, metavar="N", help="校验并将第 N 卷临时分片 JSON 确定性合入 data/volumes/vol_XX.json")
    parser.add_argument("--parts", type=str, metavar="PATTERN", help="与 --merge-volume 联用，指定分片 glob 模式（默认 tmp/vol{N:02d}_part_*.json）")
    parser.add_argument("--keep-parts", action="store_true", help="与 --merge-volume 联用，保留已消费的分片文件")
    parser.add_argument("--replace-existing", action="store_true", help="与 --merge-volume 联用，允许分片覆盖已有同 id 篇目")
    parser.add_argument("--compile", action="store_true", help="按标准卷序编译 data/volumes/vol_01..12.json 为 works_sample.json 与 anthologies.json")
    parser.add_argument("--status", action="store_true", help="打印 12 卷进度统计表")
    return parser


def main(argv: list[str] | None = None) -> int:
    # Windows 终端 UTF-8 输出保护
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    parser = build_parser()
    args = parser.parse_args(argv)

    did_action = False
    if args.build_catalog:
        did_action = True
        cmd_build_catalog()
    if args.fetch_volume is not None:
        did_action = True
        cmd_fetch_volume(args.fetch_volume)
    if args.fetch_works:
        did_action = True
        cmd_fetch_works(args.fetch_works)
    if args.prompt or args.prompt_volume is not None:
        did_action = True
        cmd_prompt(args.prompt, args.prompt_volume, args.include_authored, args.out)
    if args.migrate_existing:
        did_action = True
        cmd_migrate_existing()
    if args.merge_volume is not None:
        did_action = True
        cmd_merge_volume(
            args.merge_volume,
            parts_pattern=args.parts,
            keep_parts=args.keep_parts,
            replace_existing=args.replace_existing,
        )
    if args.compile:
        did_action = True
        cmd_compile()
    if args.status:
        did_action = True
        cmd_status()

    if not did_action:
        parser.print_help()
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
