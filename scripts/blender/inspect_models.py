"""Print the size of every cached Poly Haven model (Blender, headless).

    Blender -b --factory-startup -P scripts/blender/inspect_models.py
"""
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from _lib import CACHE, clear_scene  # noqa: E402

models_dir = os.path.join(CACHE, "models")
for model_id in sorted(os.listdir(models_dir)):
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(models_dir, model_id, f"{model_id}.gltf"))
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            w = obj.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    size = hi - lo
    print(
        f"MODEL {model_id:28s} size x={size.x:.2f} y={size.y:.2f} z={size.z:.2f}"
        f"  min=({lo.x:.2f},{lo.y:.2f},{lo.z:.2f}) max=({hi.x:.2f},{hi.y:.2f},{hi.z:.2f})"
    )
