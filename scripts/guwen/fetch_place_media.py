#!/usr/bin/env python3
"""
从 Wikimedia Commons 拉取并处理 7 处古文地标配图（古画 + 开源实景混合），
裁切为干净的 16:10 横幅（960x600）并压缩为 <= 120 KB 的 WebP 本地资源。

用法：
    python scripts/guwen/fetch_place_media.py          # 幂等运行：已存在且合规的文件跳过下载
    python scripts/guwen/fetch_place_media.py --force  # 强制重新下载并覆盖生成
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

USER_AGENT = (
    "GuwenPlaceMediaFetcher/1.0 "
    "(https://commons.wikimedia.org; educational classical Chinese literature map)"
)
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
TARGET_WIDTH = 960
TARGET_HEIGHT = 600
MAX_BYTES = 120 * 1024  # 严格 <= 120 KB（远低于 150 KB 校验上限）
TARGET_BUDGET_BYTES = 115 * 1024


@dataclass(frozen=True)
class PlaceMediaSpec:
    place_id: str
    filename: str
    kind: str
    commons_title: str
    fetch_width: int
    # (top, bottom, left, right) 归一化预裁边比例，用于去除博物馆色卡、装裱夹等外缘
    trim: tuple[float, float, float, float]
    # 中心/构图偏置 (x_bias, y_bias)，0.5 为严格居中
    focus: tuple[float, float]
    caption: str
    author: str
    license_name: str


SPECS: tuple[PlaceMediaSpec, ...] = (
    PlaceMediaSpec(
        place_id="yueyanglou",
        filename="yueyanglou.webp",
        kind="scenic",
        commons_title="File:岳阳楼2026.2.jpg",
        fetch_width=1920,
        trim=(0.0, 0.0, 0.0, 0.0),
        focus=(0.50, 0.35),
        caption="岳阳楼夕照正面实景，飞檐匾额与红墙城门端严对称",
        author="ScareCriterion12",
        license_name="CC BY-SA 4.0",
    ),
    PlaceMediaSpec(
        place_id="zuiwengting",
        filename="zuiwengting.webp",
        kind="scenic",
        commons_title="File:Zuiwengting.jpg",
        fetch_width=1920,
        trim=(0.0, 0.0, 0.0, 0.0),
        focus=(0.50, 0.72),
        caption="滁州琅琊山烟雨中的醉翁亭飞檐与苏轼手书匾额",
        author="Virgil Guo",
        license_name="CC BY-SA 4.0",
    ),
    PlaceMediaSpec(
        place_id="chibi",
        filename="chibi.webp",
        kind="painting",
        commons_title="File:金武元直赤壁圖 卷.jpg",
        fetch_width=1920,
        trim=(0.025, 0.095, 0.008, 0.008),
        focus=(0.52, 0.70),
        caption="金·武元直《赤壁图》卷，绝壁凌江、孤舟泛月",
        author="武元直（金），台北国立故宫博物院藏",
        license_name="CC0",
    ),
    PlaceMediaSpec(
        place_id="yongzhou",
        filename="yongzhou.webp",
        kind="painting",
        commons_title="File:Xiao and Xiang rivers.jpg",
        fetch_width=2560,
        trim=(0.01, 0.01, 0.01, 0.01),
        focus=(0.58, 0.50),
        caption="五代·董源《潇湘图》（局部），烟峦平远、林洲泛舟",
        author="董源（五代），故宫博物院藏",
        license_name="Public domain",
    ),
    PlaceMediaSpec(
        place_id="lanting",
        filename="lanting.webp",
        kind="scenic",
        commons_title="File:Lanting, 2021-04-17 05.jpg",
        fetch_width=1920,
        trim=(0.0, 0.0, 0.0, 0.0),
        focus=(0.50, 0.56),
        caption="绍兴兰亭曲水流觞实景，修竹映带、清流绕石",
        author="Siyuwj",
        license_name="CC BY-SA 4.0",
    ),
    PlaceMediaSpec(
        place_id="tengwangge",
        filename="tengwangge.webp",
        kind="painting",
        commons_title="File:夏永 滕王阁图 散页.jpg",
        fetch_width=1920,
        trim=(0.005, 0.010, 0.008, 0.008),
        focus=(0.50, 0.02),
        caption="元·夏永《滕王阁图》页，界画飞阁临江、孤帆远山，左上细楷录《滕王阁序》",
        author="夏永（元），上海博物馆藏",
        license_name="Public domain",
    ),
    PlaceMediaSpec(
        place_id="taohuayuan",
        filename="taohuayuan.webp",
        kind="painting",
        commons_title="File:Qiu Ying - The Peach Blossom Spring - 1951.196 - Art Institute of Chicago.jpg",
        fetch_width=2560,
        trim=(0.022, 0.032, 0.005, 0.005),
        focus=(0.53, 0.50),
        caption="旧题明·仇英《桃花源图》卷（局部），青绿远山、良田阡陌、渔舟溪行与桃林屋舍",
        author="旧题仇英（明末清初），芝加哥艺术博物馆藏",
        license_name="Public domain",
    ),
)


def fetch_url_bytes(url: str, retries: int = 4) -> bytes:
    """带指数退避重试的 HTTP 下载。"""
    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=35) as resp:
                return resp.read()
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            if attempt < retries:
                time.sleep(1.5 * attempt)
    assert last_error is not None
    raise last_error


def query_commons_imageinfo(title: str, url_width: int) -> dict[str, Any]:
    """查询 Wikimedia Commons API 获取真实图片地址与权威页面链接。"""
    params = {
        "action": "query",
        "format": "json",
        "titles": title,
        "prop": "imageinfo",
        "iiprop": "url|size|extmetadata",
        "iiurlwidth": str(url_width),
    }
    url = f"{COMMONS_API}?{urllib.parse.urlencode(params)}"
    payload = json.loads(fetch_url_bytes(url).decode("utf-8"))
    pages = payload.get("query", {}).get("pages", {})
    for page in pages.values():
        infos = page.get("imageinfo")
        if infos:
            return infos[0]
    raise RuntimeError(f"Wikimedia Commons 未找到文件: {title}")


def smart_crop_and_resize(
    img: Image.Image,
    trim: tuple[float, float, float, float],
    focus: tuple[float, float],
    target_w: int = TARGET_WIDTH,
    target_h: int = TARGET_HEIGHT,
) -> Image.Image:
    """去除外缘杂边后，按构图焦点等比裁切至目标横幅比例，避免任何拉伸畸变。"""
    img = ImageOps.exif_transpose(img).convert("RGB")
    w, h = img.size

    t_top, t_bottom, t_left, t_right = trim
    left = int(round(w * t_left))
    right = int(round(w * (1.0 - t_right)))
    top = int(round(h * t_top))
    bottom = int(round(h * (1.0 - t_bottom)))
    img = img.crop((left, top, right, bottom))

    cw, ch = img.size
    target_ratio = target_w / target_h
    src_ratio = cw / ch
    fx, fy = focus

    if src_ratio > target_ratio:
        # 原图更宽：保留全高，按 fx 水平裁切
        crop_w = int(round(ch * target_ratio))
        max_x = max(0, cw - crop_w)
        x0 = int(round(max_x * fx))
        box = (x0, 0, x0 + crop_w, ch)
    else:
        # 原图更高：保留全宽，按 fy 垂直裁切
        crop_h = int(round(cw / target_ratio))
        max_y = max(0, ch - crop_h)
        y0 = int(round(max_y * fy))
        box = (0, y0, cw, y0 + crop_h)

    cropped = img.crop(box)
    return cropped.resize((target_w, target_h), Image.Resampling.LANCZOS)


def encode_webp_under_budget(img: Image.Image, max_bytes: int = TARGET_BUDGET_BYTES) -> tuple[bytes, int]:
    """在体积预算内寻找最高画质 WebP 编码。"""
    for quality in range(86, 40, -2):
        buf = io.BytesIO()
        img.save(buf, format="WEBP", quality=quality, method=6)
        data = buf.getvalue()
        if len(data) <= max_bytes:
            return data, quality
    raise RuntimeError(f"无法将 WebP 压缩至 {max_bytes} 字节以内")


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def process_spec(spec: PlaceMediaSpec, out_dir: Path, force: bool) -> dict[str, Any]:
    out_path = out_dir / spec.filename
    info = query_commons_imageinfo(spec.commons_title, spec.fetch_width)
    source_url = info.get("descriptionurl", "")

    if out_path.exists() and not force:
        size_bytes = out_path.stat().st_size
        with Image.open(out_path) as existing:
            ew, eh = existing.size
        if size_bytes <= MAX_BYTES and ew == TARGET_WIDTH and eh == TARGET_HEIGHT:
            print(
                f"[SKIP] {spec.place_id:11s} -> {out_path.relative_to(repo_root())} "
                f"({ew}x{eh}, {size_bytes:,} B / {size_bytes / 1024:.1f} KB)"
            )
            return {
                "id": spec.place_id,
                "path": f"assets/places/{spec.filename}",
                "kind": spec.kind,
                "bytes": size_bytes,
                "width": ew,
                "height": eh,
                "caption": spec.caption,
                "author": spec.author,
                "sourceUrl": source_url,
                "license": spec.license_name,
            }

    download_url = info.get("thumburl") or info.get("url")
    if not download_url:
        raise RuntimeError(f"无法获取下载地址: {spec.commons_title}")

    raw_bytes = fetch_url_bytes(download_url)
    with Image.open(io.BytesIO(raw_bytes)) as src_img:
        processed = smart_crop_and_resize(src_img, spec.trim, spec.focus)
        webp_bytes, quality = encode_webp_under_budget(processed)

    if len(webp_bytes) > MAX_BYTES:
        raise RuntimeError(f"{spec.filename} 超出 120 KB 上限: {len(webp_bytes)} B")

    out_path.write_bytes(webp_bytes)
    print(
        f"[OK]   {spec.place_id:11s} -> {out_path.relative_to(repo_root())} "
        f"({TARGET_WIDTH}x{TARGET_HEIGHT}, q={quality}, "
        f"{len(webp_bytes):,} B / {len(webp_bytes) / 1024:.1f} KB)"
    )
    time.sleep(0.35)
    return {
        "id": spec.place_id,
        "path": f"assets/places/{spec.filename}",
        "kind": spec.kind,
        "bytes": len(webp_bytes),
        "width": TARGET_WIDTH,
        "height": TARGET_HEIGHT,
        "caption": spec.caption,
        "author": spec.author,
        "sourceUrl": source_url,
        "license": spec.license_name,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="拉取并生成 7 处古文地标 WebP 图片")
    parser.add_argument("--force", action="store_true", help="强制重新下载并覆盖已有 WebP 文件")
    parser.add_argument("--json", action="store_true", dest="emit_json", help="输出结构化 JSON 元数据")
    args = parser.parse_args(argv)

    root = repo_root()
    out_dir = root / "assets" / "places"
    out_dir.mkdir(parents=True, exist_ok=True)

    records: list[dict[str, Any]] = []
    for spec in SPECS:
        records.append(process_spec(spec, out_dir, force=args.force))

    total_bytes = sum(r["bytes"] for r in records)
    print(f"\n总计 {len(records)} 张图片，合计 {total_bytes:,} B ({total_bytes / 1024:.1f} KB)")
    if args.emit_json:
        print(json.dumps(records, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
