#!/usr/bin/env python3
"""
Dom RefBoard <-> Antigravity Bridge CLI
Reads, inspects, arranges, groups, and updates boards & assets stored in
Google Drive folder "Dom Reference board/" using the connected `gdrive` CLI.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import mimetypes
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

DEFAULT_ROOT_FOLDER_ID = os.environ.get(
    "REFBOARD_DRIVE_FOLDER_ID", "19JEg2yVv_LaMVkAoOJ4qCySmtIrHoV5B"
)
GROUP_PAD_X = 22
GROUP_PAD_TOP = 42
GROUP_PAD_BOTTOM = 22
PIXEL_ART_MAX_DIM = 512


# ---------------------------------------------------------------------------
# gdrive CLI helpers
# ---------------------------------------------------------------------------


def run_gdrive(args: list[str], expect_json: bool = True) -> Any:
    cmd = ["gdrive", *args]
    if expect_json and "--json" not in cmd:
        cmd.append("--json")
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"gdrive failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr.strip() or proc.stdout.strip()}"
        )
    if not expect_json:
        return proc.stdout
    raw = proc.stdout.strip()
    if not raw:
        return None
    return json.loads(raw)


def normalize_ls_output(data: Any) -> list[dict[str, Any]]:
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("files", "items", "entries"):
            if isinstance(data.get(key), list):
                return data[key]
    return []


def ls_folder(folder_id: str) -> list[dict[str, Any]]:
    data = run_gdrive(["readonly", "ls", folder_id, "--max", "0"], expect_json=True)
    return normalize_ls_output(data)


def find_child(
    folder_id: str, name: str, is_folder: bool | None = None
) -> dict[str, Any] | None:
    for f in ls_folder(folder_id):
        if f.get("name") != name:
            continue
        mime = f.get("mimeType", "")
        folder_flag = mime == "application/vnd.google-apps.folder"
        if is_folder is not None and folder_flag != is_folder:
            continue
        return f
    return None


def ensure_subfolder(parent_id: str, name: str) -> str:
    existing = find_child(parent_id, name, is_folder=True)
    if existing:
        return existing["id"]
    created = run_gdrive(
        ["mutate", "mkdir", name, "--parent", parent_id], expect_json=True
    )
    if isinstance(created, dict) and created.get("id"):
        return created["id"]
    # Fallback lookup
    found = find_child(parent_id, name, is_folder=True)
    if not found:
        raise RuntimeError(f"Failed to create Drive folder '{name}'")
    return found["id"]


def download_file(file_id: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    run_gdrive(["readonly", "download", file_id, "-o", str(dest)], expect_json=False)
    return dest


def upsert_file(
    parent_id: str,
    remote_name: str,
    local_path: Path,
    mime_type: str | None = None,
) -> str:
    existing = find_child(parent_id, remote_name, is_folder=False)
    # Copy to temp file with exact remote_name because `gdrive mutate upload` uses basename
    with tempfile.TemporaryDirectory() as td:
        staged = Path(td) / remote_name
        shutil.copy2(local_path, staged)
        flags: list[str] = []
        if mime_type:
            flags += ["--mime-type", mime_type]
        if existing:
            res = run_gdrive(
                ["mutate", "update", existing["id"], str(staged), *flags],
                expect_json=True,
            )
            return (res or {}).get("id", existing["id"])
        res = run_gdrive(
            ["mutate", "upload", str(staged), "--parent", parent_id, *flags],
            expect_json=True,
        )
        if isinstance(res, dict) and res.get("id"):
            return res["id"]
        found = find_child(parent_id, remote_name, is_folder=False)
        if not found:
            raise RuntimeError(f"Upload succeeded but could not locate '{remote_name}'")
        return found["id"]


def upload_json(parent_id: str, remote_name: str, payload: dict[str, Any]) -> str:
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / remote_name
        p.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        return upsert_file(parent_id, remote_name, p, "application/json")


# ---------------------------------------------------------------------------
# Pure-Python Image Inspection & Hashing
# ---------------------------------------------------------------------------


def sha256_16(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


def detect_mime_and_ext(path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(path))
    ext = path.suffix.lower().lstrip(".")
    if not mime:
        ext_map = {
            "png": "image/png",
            "webp": "image/webp",
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "gif": "image/gif",
            "bmp": "image/bmp",
        }
        mime = ext_map.get(ext, "image/png")
    if not ext:
        mime_ext = {
            "image/png": "png",
            "image/webp": "webp",
            "image/jpeg": "jpg",
            "image/gif": "gif",
            "image/bmp": "bmp",
        }
        ext = mime_ext.get(mime, "png")
    if ext == "jpeg":
        ext = "jpg"
    return mime, ext


def read_image_dimensions(path: Path) -> tuple[int, int]:
    """Read (width, height) from PNG, GIF, WebP, or JPEG without external dependencies."""
    data = path.read_bytes()
    # PNG
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        w, h = struct.unpack(">II", data[16:24])
        return int(w), int(h)
    # GIF
    if data[:6] in (b"GIF87a", b"GIF89a") and len(data) >= 10:
        w, h = struct.unpack("<HH", data[6:10])
        return int(w), int(h)
    # WebP
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        chunk = data[12:16]
        if chunk == b"VP8X" and len(data) >= 30:
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            return w, h
        if chunk == b"VP8 " and len(data) >= 30:
            w, h = struct.unpack("<HH", data[26:30])
            return w & 0x3FFF, h & 0x3FFF
        if chunk == b"VP8L" and len(data) >= 25:
            b0, b1, b2, b3 = data[21:25]
            bits = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)
            w = (bits & 0x3FFF) + 1
            h = ((bits >> 14) & 0x3FFF) + 1
            return w, h
    # JPEG
    if data[:2] == b"\xff\xd8":
        i = 2
        n = len(data)
        while i < n:
            while i < n and data[i] != 0xFF:
                i += 1
            while i < n and data[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker in (0xD8, 0xD9):
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack(">H", data[i : i + 2])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB):
                if i + 7 <= n:
                    h, w = struct.unpack(">HH", data[i + 3 : i + 7])
                    return int(w), int(h)
            i += seg_len
    # Fallback via Pillow if installed
    try:
        from PIL import Image  # type: ignore

        with Image.open(path) as im:
            return int(im.width), int(im.height)
    except Exception:
        return 512, 512


def compute_initial_display_size(
    natural_w: int, natural_h: int, crop_square: bool
) -> tuple[int, int]:
    if crop_square:
        return 260, 260
    max_side = max(natural_w, natural_h, 1)
    scale = 1.0
    if max_side > 360:
        scale = 320.0 / max_side
    elif max_side < 120:
        scale = min(4.0, math.ceil(160.0 / max_side))
    return max(48, round(natural_w * scale)), max(48, round(natural_h * scale))


# ---------------------------------------------------------------------------
# Layout & Group Geometry (100% parity with src/utils/layoutAlgorithms.ts)
# ---------------------------------------------------------------------------


def get_items_bounds(items: list[dict[str, Any]]) -> dict[str, float] | None:
    if not items:
        return None
    min_x = min(it["x"] for it in items)
    min_y = min(it["y"] for it in items)
    max_x = max(it["x"] + it["width"] for it in items)
    max_y = max(it["y"] + it["height"] for it in items)
    return {
        "x": min_x,
        "y": min_y,
        "width": max_x - min_x,
        "height": max_y - min_y,
    }


def fit_groups_bounds(
    groups: list[dict[str, Any]], items: list[dict[str, Any]], prune_empty: bool = True
) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for g in groups:
        members = [it for it in items if it.get("groupId") == g["id"]]
        if not members:
            if not prune_empty:
                result.append(g)
            continue
        b = get_items_bounds(members)
        assert b is not None
        result.append(
            {
                **g,
                "x": round(b["x"] - GROUP_PAD_X),
                "y": round(b["y"] - GROUP_PAD_TOP),
                "width": round(b["width"] + GROUP_PAD_X * 2),
                "height": round(b["height"] + GROUP_PAD_TOP + GROUP_PAD_BOTTOM),
            }
        )
    return result


def create_group_in_board(
    board: dict[str, Any], title: str, item_ids: set[str], note: str | None = None
) -> dict[str, Any]:
    groups = board.setdefault("groups", [])
    items = board.setdefault("items", [])
    selected = [it for it in items if it["id"] in item_ids]
    if not selected:
        raise ValueError("No matching items found to group")
    b = get_items_bounds(selected)
    assert b is not None
    gid = f"grp_{uuid.uuid4().hex[:12]}"
    group_obj: dict[str, Any] = {
        "id": gid,
        "title": title,
        "x": round(b["x"] - GROUP_PAD_X),
        "y": round(b["y"] - GROUP_PAD_TOP),
        "width": round(b["width"] + GROUP_PAD_X * 2),
        "height": round(b["height"] + GROUP_PAD_TOP + GROUP_PAD_BOTTOM),
    }
    if note:
        group_obj["note"] = note
    for it in items:
        if it["id"] in item_ids:
            it["groupId"] = gid
    groups.append(group_obj)
    board["groups"] = fit_groups_bounds(groups, items, prune_empty=True)
    return group_obj


def rects_overlap(a: dict[str, float], b: dict[str, float]) -> bool:
    return (
        a["x"] < b["x"] + b["width"]
        and a["x"] + a["width"] > b["x"]
        and a["y"] < b["y"] + b["height"]
        and a["y"] + a["height"] > b["y"]
    )


def rect_contains(outer: dict[str, float], inner: dict[str, float]) -> bool:
    return (
        inner["x"] >= outer["x"]
        and inner["y"] >= outer["y"]
        and inner["x"] + inner["width"] <= outer["x"] + outer["width"]
        and inner["y"] + inner["height"] <= outer["y"] + outer["height"]
    )


def arrange_items_in_place(
    items: list[dict[str, Any]], target_ids: set[str], mode: str, gap: int = 16
) -> None:
    selected = [it for it in items if it["id"] in target_ids]
    if not selected:
        return

    if mode in ("square-crop-on", "square-crop-off"):
        enable = mode == "square-crop-on"
        for it in selected:
            if bool(it.get("cropSquare")) == enable:
                continue
            cx = it["x"] + it["width"] / 2.0
            cy = it["y"] + it["height"] / 2.0
            if enable:
                side = max(48, round(math.sqrt(it["width"] * it["height"])))
                it["cropSquare"] = True
                it["width"] = side
                it["height"] = side
                it["x"] = round(cx - side / 2.0)
                it["y"] = round(cy - side / 2.0)
            else:
                ratio = it["naturalWidth"] / max(1, it["naturalHeight"])
                area = it["width"] * it["height"]
                nh = max(48, round(math.sqrt(area / ratio)))
                nw = max(48, round(nh * ratio))
                it["cropSquare"] = False
                it["width"] = nw
                it["height"] = nh
                it["x"] = round(cx - nw / 2.0)
                it["y"] = round(cy - nh / 2.0)
        return

    if mode in ("normalize-width", "normalize-height", "normalize-square"):
        avg_w = max(80, round(sum(it["width"] for it in selected) / len(selected)))
        avg_h = max(80, round(sum(it["height"] for it in selected) / len(selected)))
        avg_s = max(80, round((avg_w + avg_h) / 2.0))
        for it in selected:
            cx = it["x"] + it["width"] / 2.0
            cy = it["y"] + it["height"] / 2.0
            ratio = (
                1.0
                if it.get("cropSquare")
                else it["naturalWidth"] / max(1, it["naturalHeight"])
            )
            if mode == "normalize-square":
                it["cropSquare"] = True
                nw = nh = avg_s
            elif mode == "normalize-width":
                nw = avg_w
                nh = max(48, round(nw / ratio))
            else:
                nh = avg_h
                nw = max(48, round(nh * ratio))
            it["width"] = nw
            it["height"] = nh
            it["x"] = round(cx - nw / 2.0)
            it["y"] = round(cy - nh / 2.0)
        return

    if len(selected) < 2:
        return
    bounds = get_items_bounds(selected)
    assert bounds is not None

    if mode == "row":
        ordered = sorted(selected, key=lambda i: (i["x"], i["y"]))
        max_h = max(i["height"] for i in ordered)
        cx = bounds["x"]
        for it in ordered:
            it["x"] = round(cx)
            it["y"] = round(bounds["y"] + (max_h - it["height"]) / 2.0)
            cx += it["width"] + gap
    elif mode == "column":
        ordered = sorted(selected, key=lambda i: (i["y"], i["x"]))
        max_w = max(i["width"] for i in ordered)
        cy = bounds["y"]
        for it in ordered:
            it["x"] = round(bounds["x"] + (max_w - it["width"]) / 2.0)
            it["y"] = round(cy)
            cy += it["height"] + gap
    elif mode == "grid":
        ordered = sorted(selected, key=lambda i: (i["y"], i["x"]))
        cols = math.ceil(math.sqrt(len(ordered)))
        rows = math.ceil(len(ordered) / cols)
        col_w = [0] * cols
        row_h = [0] * rows
        for idx, it in enumerate(ordered):
            r, c = divmod(idx, cols)
            col_w[c] = max(col_w[c], it["width"])
            row_h[r] = max(row_h[r], it["height"])
        col_x = []
        acc = bounds["x"]
        for cw in col_w:
            col_x.append(acc)
            acc += cw + gap
        row_y = []
        acc = bounds["y"]
        for rh in row_h:
            row_y.append(acc)
            acc += rh + gap
        for idx, it in enumerate(ordered):
            r, c = divmod(idx, cols)
            it["x"] = round(col_x[c] + (col_w[c] - it["width"]) / 2.0)
            it["y"] = round(row_y[r] + (row_h[r] - it["height"]) / 2.0)
    elif mode == "pack":
        pack_gap = 12
        ordered = sorted(
            selected,
            key=lambda i: (max(i["height"], i["width"]), i["width"] * i["height"]),
            reverse=True,
        )
        total_area = sum(
            (i["width"] + pack_gap) * (i["height"] + pack_gap) for i in ordered
        )
        max_w = max(i["width"] + pack_gap for i in ordered)
        target_w = max(max_w, math.ceil(math.sqrt(total_area * 1.35)))
        free_rects: list[dict[str, float]] = [
            {"x": 0.0, "y": 0.0, "width": float(target_w), "height": 1e7}
        ]
        placed: dict[str, tuple[float, float]] = {}

        for it in ordered:
            w = float(it["width"] + pack_gap)
            h = float(it["height"] + pack_gap)
            best_idx = -1
            best_y = float("inf")
            best_x = float("inf")
            for idx, fr in enumerate(free_rects):
                if w <= fr["width"] and h <= fr["height"]:
                    if fr["y"] < best_y or (fr["y"] == best_y and fr["x"] < best_x):
                        best_y = fr["y"]
                        best_x = fr["x"]
                        best_idx = idx
            if best_idx == -1:
                best_x = 0.0
                best_y = max(
                    (placed[o["id"]][1] + o["height"] + pack_gap for o in ordered if o["id"] in placed),
                    default=0.0,
                )
            used = {"x": best_x, "y": best_y, "width": w, "height": h}
            placed[it["id"]] = (best_x, best_y)
            it["x"] = round(bounds["x"] + best_x)
            it["y"] = round(bounds["y"] + best_y)

            next_free: list[dict[str, float]] = []
            for fr in free_rects:
                if not rects_overlap(fr, used):
                    next_free.append(fr)
                    continue
                if used["x"] > fr["x"] and used["x"] < fr["x"] + fr["width"]:
                    next_free.append(
                        {"x": fr["x"], "y": fr["y"], "width": used["x"] - fr["x"], "height": fr["height"]}
                    )
                if used["x"] + used["width"] < fr["x"] + fr["width"]:
                    next_free.append(
                        {
                            "x": used["x"] + used["width"],
                            "y": fr["y"],
                            "width": fr["x"] + fr["width"] - (used["x"] + used["width"]),
                            "height": fr["height"],
                        }
                    )
                if used["y"] > fr["y"] and used["y"] < fr["y"] + fr["height"]:
                    next_free.append(
                        {"x": fr["x"], "y": fr["y"], "width": fr["width"], "height": used["y"] - fr["y"]}
                    )
                if used["y"] + used["height"] < fr["y"] + fr["height"]:
                    next_free.append(
                        {
                            "x": fr["x"],
                            "y": used["y"] + used["height"],
                            "width": fr["width"],
                            "height": fr["y"] + fr["height"] - (used["y"] + used["height"]),
                        }
                    )
            pruned: list[dict[str, float]] = []
            for i, a in enumerate(next_free):
                if a["width"] <= 1 or a["height"] <= 1:
                    continue
                if any(i != j and rect_contains(b, a) for j, b in enumerate(next_free)):
                    continue
                pruned.append(a)
            free_rects = pruned
    else:
        raise ValueError(f"Unsupported arrange mode: {mode}")


# ---------------------------------------------------------------------------
# Drive Manifest & Board Resolution
# ---------------------------------------------------------------------------


def load_remote_index(root_folder_id: str) -> dict[str, Any]:
    idx = find_child(root_folder_id, "index.json", is_folder=False)
    if not idx:
        return {"schemaVersion": 2, "updatedAt": 0, "boards": []}
    with tempfile.TemporaryDirectory() as td:
        p = download_file(idx["id"], Path(td) / "index.json")
        return json.loads(p.read_text(encoding="utf-8"))


def resolve_board_entry(
    index: dict[str, Any], board_query: str
) -> dict[str, Any]:
    boards = index.get("boards", [])
    q = board_query.strip().lower()
    for b in boards:
        if b["id"].lower() == q or b["name"].lower() == q:
            return b
    for b in boards:
        if q in b["name"].lower() or q in b["id"].lower():
            return b
    raise ValueError(
        f"Board '{board_query}' not found. Available: {[b['name'] for b in boards]}"
    )


def resolve_group(board: dict[str, Any], group_query: str) -> dict[str, Any] | None:
    q = group_query.strip().lower()
    groups = board.get("groups", [])
    for g in groups:
        if g["id"].lower() == q or g["title"].lower() == q:
            return g
    for g in groups:
        if q in g["title"].lower():
            return g
    return None


def fetch_board_json(
    root_folder_id: str, board_query: str
) -> tuple[dict[str, Any], dict[str, Any], str]:
    index = load_remote_index(root_folder_id)
    entry = resolve_board_entry(index, board_query)
    boards_folder_id = ensure_subfolder(root_folder_id, "boards")
    bf = find_child(boards_folder_id, entry["fileName"], is_folder=False)
    if not bf:
        raise RuntimeError(f"Missing remote file boards/{entry['fileName']}")
    with tempfile.TemporaryDirectory() as td:
        p = download_file(bf["id"], Path(td) / entry["fileName"])
        board = json.loads(p.read_text(encoding="utf-8"))
    board.setdefault("groups", [])
    board.setdefault("items", [])
    return index, board, boards_folder_id


def push_board_and_index(
    root_folder_id: str,
    boards_folder_id: str,
    index: dict[str, Any],
    board: dict[str, Any],
) -> None:
    now_ms = int(time.time() * 1000)
    board["groups"] = fit_groups_bounds(
        board.get("groups", []), board.get("items", []), prune_empty=False
    )
    board["updatedAt"] = now_ms
    board["rev"] = int(board.get("rev", 1)) + 1
    board["dirty"] = False

    file_name = f"board_{board['id']}.json"
    upload_json(boards_folder_id, file_name, board)

    group_summaries = []
    for g in board["groups"]:
        cnt = sum(1 for it in board["items"] if it.get("groupId") == g["id"])
        summary: dict[str, Any] = {"id": g["id"], "title": g["title"], "itemCount": cnt}
        if g.get("note"):
            summary["note"] = g["note"]
        group_summaries.append(summary)

    updated_entry = {
        "id": board["id"],
        "name": board["name"],
        "updatedAt": now_ms,
        "rev": board["rev"],
        "itemCount": len(board["items"]),
        "fileName": file_name,
        "groups": group_summaries,
    }
    boards_list = [b for b in index.get("boards", []) if b["id"] != board["id"]]
    boards_list.insert(0, updated_entry)
    index["schemaVersion"] = 2
    index["updatedAt"] = now_ms
    index["boards"] = boards_list
    upload_json(root_folder_id, "index.json", index)


def upload_asset_to_drive(
    root_folder_id: str, local_path: Path
) -> dict[str, Any]:
    assets_folder_id = ensure_subfolder(root_folder_id, "assets")
    h = sha256_16(local_path)
    mime, ext = detect_mime_and_ext(local_path)
    w, h_px = read_image_dimensions(local_path)
    is_pixel_art = mime in ("image/png", "image/webp", "image/bmp") and max(w, h_px) <= PIXEL_ART_MAX_DIM
    remote_name = f"img_{h}.{ext}"
    existing = find_child(assets_folder_id, remote_name, is_folder=False)
    if not existing:
        upsert_file(assets_folder_id, remote_name, local_path, mime)
    return {
        "hash": h,
        "assetFile": f"assets/{remote_name}",
        "mimeType": mime,
        "ext": ext,
        "width": w,
        "height": h_px,
        "isPixelArt": is_pixel_art,
    }


# ---------------------------------------------------------------------------
# CLI Commands
# ---------------------------------------------------------------------------


def cmd_list(args: argparse.Namespace) -> None:
    index = load_remote_index(args.folder_id)
    print(json.dumps(index, ensure_ascii=False, indent=2))


def cmd_pull(args: argparse.Namespace) -> None:
    _, board, _ = fetch_board_json(args.folder_id, args.board)
    out_dir = Path(args.out) / board["id"]
    images_dir = out_dir / "images"
    images_dir.mkdir(parents=True, exist_ok=True)

    (out_dir / "board.json").write_text(
        json.dumps(board, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    target_group = None
    if args.group:
        target_group = resolve_group(board, args.group)
        if not target_group:
            raise ValueError(
                f"Group '{args.group}' not found. Available: {[g['title'] for g in board.get('groups', [])]}"
            )

    items = [
        it
        for it in board.get("items", [])
        if (not target_group or it.get("groupId") == target_group["id"])
    ]

    assets_folder_id = ensure_subfolder(args.folder_id, "assets")
    remote_assets = ls_folder(assets_folder_id)
    by_name = {f["name"]: f for f in remote_assets}

    group_title_map = {g["id"]: g["title"] for g in board.get("groups", [])}
    manifest_rows = []
    downloaded_cache: dict[str, Path] = {}

    for it in items:
        h = it["assetHash"]
        local_img = downloaded_cache.get(h)
        if not local_img:
            remote_file = None
            if it.get("assetFile"):
                base = it["assetFile"].split("/")[-1]
                remote_file = by_name.get(base)
            if not remote_file:
                prefix = f"img_{h}."
                for name, f in by_name.items():
                    if name.startswith(prefix):
                        remote_file = f
                        break
            if remote_file:
                dest = images_dir / remote_file["name"]
                if not dest.exists():
                    download_file(remote_file["id"], dest)
                local_img = dest
                downloaded_cache[h] = dest

        manifest_rows.append(
            {
                "itemId": it["id"],
                "group": group_title_map.get(it.get("groupId", ""), None),
                "label": it.get("label") or it.get("name"),
                "naturalSize": f"{it['naturalWidth']}x{it['naturalHeight']}",
                "canvasRect": f"({it['x']},{it['y']} {it['width']}x{it['height']})",
                "cropSquare": bool(it.get("cropSquare")),
                "isPixelArt": bool(it.get("isPixelArt")),
                "localImagePath": str(local_img) if local_img else None,
            }
        )

    print(
        json.dumps(
            {
                "boardId": board["id"],
                "boardName": board["name"],
                "boardJsonPath": str(out_dir / "board.json"),
                "groups": board.get("groups", []),
                "items": manifest_rows,
            },
            ensure_ascii=False,
            indent=2,
        )
    )


def cmd_create_group(args: argparse.Namespace) -> None:
    index, board, boards_folder_id = fetch_board_json(args.folder_id, args.board)
    item_ids = {s.strip() for s in args.items.split(",") if s.strip()}
    created = create_group_in_board(board, args.title, item_ids, note=args.note)
    push_board_and_index(args.folder_id, boards_folder_id, index, board)
    print(json.dumps({"status": "ok", "group": created, "rev": board["rev"]}, ensure_ascii=False, indent=2))


def cmd_arrange(args: argparse.Namespace) -> None:
    index, board, boards_folder_id = fetch_board_json(args.folder_id, args.board)
    items = board.get("items", [])
    if args.group:
        grp = resolve_group(board, args.group)
        if not grp:
            raise ValueError(f"Group '{args.group}' not found")
        target_ids = {it["id"] for it in items if it.get("groupId") == grp["id"]}
    else:
        target_ids = {it["id"] for it in items}

    arrange_items_in_place(items, target_ids, args.mode)
    push_board_and_index(args.folder_id, boards_folder_id, index, board)
    print(
        json.dumps(
            {
                "status": "ok",
                "mode": args.mode,
                "affectedItems": len(target_ids),
                "rev": board["rev"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


def cmd_add_image(args: argparse.Namespace) -> None:
    local_path = Path(args.image).expanduser().resolve()
    if not local_path.is_file():
        raise FileNotFoundError(f"Image file not found: {local_path}")

    index, board, boards_folder_id = fetch_board_json(args.folder_id, args.board)
    meta = upload_asset_to_drive(args.folder_id, local_path)

    items = board.setdefault("items", [])
    groups = board.setdefault("groups", [])
    w, h = compute_initial_display_size(
        meta["width"], meta["height"], bool(board.get("boardSquareCrop"))
    )

    target_group = None
    if args.group:
        target_group = resolve_group(board, args.group)
        if not target_group:
            # Auto-create new group if artist/agent specified a new group title
            target_group = {
                "id": f"grp_{uuid.uuid4().hex[:12]}",
                "title": args.group.strip(),
                "x": 0,
                "y": 0,
                "width": w + GROUP_PAD_X * 2,
                "height": h + GROUP_PAD_TOP + GROUP_PAD_BOTTOM,
            }
            groups.append(target_group)

    # Compute clean placement coordinate
    x, y = 0, 0
    if args.near:
        anchor = next((it for it in items if it["id"] == args.near), None)
        if anchor:
            x = round(anchor["x"] + anchor["width"] + 16)
            y = round(anchor["y"])
            if not target_group and anchor.get("groupId"):
                target_group = next(
                    (g for g in groups if g["id"] == anchor["groupId"]), None
                )
    elif target_group:
        members = [it for it in items if it.get("groupId") == target_group["id"]]
        if members:
            b = get_items_bounds(members)
            assert b is not None
            x = round(b["x"] + b["width"] + 16)
            y = round(b["y"])
    elif items:
        b = get_items_bounds(items)
        assert b is not None
        x = round(b["x"] + b["width"] + 24)
        y = round(b["y"])

    max_z = max((int(it.get("zIndex", 0)) for it in items), default=0)
    new_item: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "assetHash": meta["hash"],
        "assetFile": meta["assetFile"],
        "mimeType": meta["mimeType"],
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "naturalWidth": meta["width"],
        "naturalHeight": meta["height"],
        "cropSquare": bool(board.get("boardSquareCrop")),
        "zIndex": max_z + 1,
        "isPixelArt": meta["isPixelArt"],
        "name": local_path.name,
    }
    if target_group:
        new_item["groupId"] = target_group["id"]
    if args.label:
        new_item["label"] = args.label

    items.append(new_item)
    push_board_and_index(args.folder_id, boards_folder_id, index, board)
    print(
        json.dumps(
            {"status": "ok", "item": new_item, "rev": board["rev"]},
            ensure_ascii=False,
            indent=2,
        )
    )


def cmd_replace_image(args: argparse.Namespace) -> None:
    local_path = Path(args.image).expanduser().resolve()
    if not local_path.is_file():
        raise FileNotFoundError(f"Image file not found: {local_path}")

    index, board, boards_folder_id = fetch_board_json(args.folder_id, args.board)
    items = board.setdefault("items", [])
    target = next((it for it in items if it["id"] == args.item_id), None)
    if not target:
        raise ValueError(f"Item '{args.item_id}' not found on board '{board['name']}'")

    meta = upload_asset_to_drive(args.folder_id, local_path)

    if args.keep_original:
        w, h = compute_initial_display_size(
            meta["width"], meta["height"], bool(target.get("cropSquare"))
        )
        max_z = max((int(it.get("zIndex", 0)) for it in items), default=0)
        variant: dict[str, Any] = {
            **target,
            "id": str(uuid.uuid4()),
            "assetHash": meta["hash"],
            "assetFile": meta["assetFile"],
            "mimeType": meta["mimeType"],
            "x": round(target["x"] + target["width"] + 16),
            "y": target["y"],
            "width": w,
            "height": h,
            "naturalWidth": meta["width"],
            "naturalHeight": meta["height"],
            "isPixelArt": meta["isPixelArt"],
            "zIndex": max_z + 1,
            "name": local_path.name,
        }
        if args.label:
            variant["label"] = args.label
        items.append(variant)
        result_item = variant
    else:
        cx = target["x"] + target["width"] / 2.0
        cy = target["y"] + target["height"] / 2.0
        target["assetHash"] = meta["hash"]
        target["assetFile"] = meta["assetFile"]
        target["mimeType"] = meta["mimeType"]
        target["naturalWidth"] = meta["width"]
        target["naturalHeight"] = meta["height"]
        target["isPixelArt"] = meta["isPixelArt"]
        target["name"] = local_path.name
        if args.label:
            target["label"] = args.label
        if not target.get("cropSquare"):
            ratio = meta["width"] / max(1, meta["height"])
            area = target["width"] * target["height"]
            nh = max(48, round(math.sqrt(area / ratio)))
            nw = max(48, round(nh * ratio))
            target["width"] = nw
            target["height"] = nh
            target["x"] = round(cx - nw / 2.0)
            target["y"] = round(cy - nh / 2.0)
        result_item = target

    push_board_and_index(args.folder_id, boards_folder_id, index, board)
    print(
        json.dumps(
            {
                "status": "ok",
                "mode": "keep-original" if args.keep_original else "replaced",
                "item": result_item,
                "rev": board["rev"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


def cmd_apply_json(args: argparse.Namespace) -> None:
    index, _, boards_folder_id = fetch_board_json(args.folder_id, args.board)
    edited = json.loads(Path(args.json_path).read_text(encoding="utf-8"))
    push_board_and_index(args.folder_id, boards_folder_id, index, edited)
    print(
        json.dumps(
            {"status": "ok", "boardId": edited["id"], "rev": edited["rev"]},
            ensure_ascii=False,
            indent=2,
        )
    )


def cmd_self_test(_: argparse.Namespace) -> None:
    """Offline self-test validating image parsing, grouping, and overlap-free packing."""
    import zlib

    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "tiny.png"
        # Minimal 32x24 PNG
        raw = b"".join(b"\x00" + b"\xff\x00\x00\xff" * 32 for _ in range(24))

        def chunk(tag: bytes, data: bytes) -> bytes:
            return (
                struct.pack("!I", len(data))
                + tag
                + data
                + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
            )

        ihdr = struct.pack("!IIBBBBB", 32, 24, 8, 6, 0, 0, 0)
        p.write_bytes(
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw))
            + chunk(b"IEND", b"")
        )
        assert read_image_dimensions(p) == (32, 24)
        assert len(sha256_16(p)) == 16

    board: dict[str, Any] = {
        "id": "b1",
        "name": "Game Assets",
        "groups": [],
        "items": [
            {"id": "1", "x": 0, "y": 0, "width": 300, "height": 180, "naturalWidth": 600, "naturalHeight": 360, "cropSquare": False},
            {"id": "2", "x": 10, "y": 10, "width": 180, "height": 280, "naturalWidth": 360, "naturalHeight": 560, "cropSquare": False},
            {"id": "3", "x": 20, "y": 20, "width": 200, "height": 200, "naturalWidth": 200, "naturalHeight": 200, "cropSquare": False},
        ],
    }
    grp = create_group_in_board(board, "Forest Props", {"1", "2", "3"})
    arrange_items_in_place(board["items"], {"1", "2", "3"}, "pack")
    board["groups"] = fit_groups_bounds(board["groups"], board["items"])
    # Assert zero overlap
    its = board["items"]
    for i in range(len(its)):
        for j in range(i + 1, len(its)):
            assert not rects_overlap(its[i], its[j]), f"Overlap between {its[i]} and {its[j]}"
    assert board["groups"][0]["id"] == grp["id"]
    print("refboard_bridge.py self-test PASSED!")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Dom RefBoard <-> Antigravity Drive Bridge")
    p.add_argument(
        "--folder-id",
        default=DEFAULT_ROOT_FOLDER_ID,
        help="Google Drive root folder ID (default: Dom Reference board/)",
    )
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("list", help="List all boards and groups in Drive")

    p_pull = sub.add_parser("pull", help="Download board JSON & images locally for visual inspection")
    p_pull.add_argument("board", help="Board ID or name")
    p_pull.add_argument("--group", help="Optional group ID or title to filter")
    p_pull.add_argument("--out", default="/tmp/refboard", help="Local output directory")

    p_grp = sub.add_parser("create-group", help="Group selected items together")
    p_grp.add_argument("board", help="Board ID or name")
    p_grp.add_argument("--title", required=True, help="Group title")
    p_grp.add_argument("--items", required=True, help="Comma-separated item IDs")
    p_grp.add_argument("--note", help="Optional short context note")

    p_arr = sub.add_parser("arrange", help="Arrange items on board or inside a group")
    p_arr.add_argument("board", help="Board ID or name")
    p_arr.add_argument(
        "--mode",
        required=True,
        choices=[
            "pack",
            "grid",
            "row",
            "column",
            "normalize-width",
            "normalize-height",
            "normalize-square",
            "square-crop-on",
            "square-crop-off",
        ],
    )
    p_arr.add_argument("--group", help="Optional group ID or title")

    p_add = sub.add_parser("add-image", help="Upload and place a new image onto the board")
    p_add.add_argument("board", help="Board ID or name")
    p_add.add_argument("image", help="Path to local image file")
    p_add.add_argument("--group", help="Group ID or title (auto-creates if new title)")
    p_add.add_argument("--near", help="Optional item ID to place next to")
    p_add.add_argument("--label", help="Optional short label")

    p_rep = sub.add_parser("replace-image", help="Replace an item image with an edited version (or place side-by-side)")
    p_rep.add_argument("board", help="Board ID or name")
    p_rep.add_argument("item_id", help="Target item ID")
    p_rep.add_argument("image", help="Path to edited local image file")
    p_rep.add_argument(
        "--keep-original",
        action="store_true",
        help="Keep original item and place edited variant immediately to its right",
    )
    p_rep.add_argument("--label", help="Optional label for edited image")

    p_apply = sub.add_parser("apply-json", help="Push a custom-edited board JSON back to Drive")
    p_apply.add_argument("board", help="Board ID or name")
    p_apply.add_argument("json_path", help="Path to modified board.json")

    sub.add_parser("self-test", help="Run offline unit verification")
    return p


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    dispatch = {
        "list": cmd_list,
        "pull": cmd_pull,
        "create-group": cmd_create_group,
        "arrange": cmd_arrange,
        "add-image": cmd_add_image,
        "replace-image": cmd_replace_image,
        "apply-json": cmd_apply_json,
        "self-test": cmd_self_test,
    }
    dispatch[args.command](args)


if __name__ == "__main__":
    main()
