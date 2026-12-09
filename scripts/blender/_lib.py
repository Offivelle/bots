"""Shared helpers for Offivelle's headless Blender scripts.

Coordinate convention: Offivelle world space is x east, y up, z south (meters).
Blender is Z-up, and the glTF exporter maps Blender (x, y, z) -> glTF (x, z, -y).
So a world point (x, y, z) is created in Blender at (x, -z, y).
"""
import json
import math
import os

import bpy

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE = os.path.join(REPO, "assets-src", "cache")
REQUIRED_BLENDER = (5, 2)


def assert_blender_version():
    if tuple(bpy.app.version[:2]) < REQUIRED_BLENDER:
        raise SystemExit(f"Blender {REQUIRED_BLENDER[0]}.{REQUIRED_BLENDER[1]}+ required, got {bpy.app.version_string}")


def world_to_blender(x, y, z):
    return (x, -z, y)


def facing_to_blender_z(facing_deg):
    """World yaw (0 = faces +z/south, 90 = faces +x/east) -> Blender rotation about Z, for a model whose front faces -Y."""
    return math.radians(facing_deg)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def script_args():
    """Arguments after `--` on the Blender command line, as a dict of --key value pairs."""
    import sys

    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {}
    i = 0
    while i < len(argv):
        key = argv[i].lstrip("-")
        val = argv[i + 1] if i + 1 < len(argv) and not argv[i + 1].startswith("--") else "1"
        out[key] = val
        i += 2 if val != "1" or (i + 1 < len(argv) and argv[i + 1] == "1") else 1
    return out
