"""Print object-level (root) curves and pelvis height for a Rocketbox clip.

    Blender -b --factory-startup -P scripts/blender/inspect_clip.py -- --clip f_sit_table_idle_neutral_01
"""
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(__file__))
from _lib import CACHE, clear_scene, script_args  # noqa: E402

clip = script_args().get("clip", "f_sit_table_idle_neutral_01")
clear_scene()
bpy.ops.import_scene.fbx(filepath=os.path.join(CACHE, "rocketbox", "animations", f"{clip}.max.fbx"))
scene = bpy.context.scene
arm = next(o for o in scene.objects if o.type == "ARMATURE")
act = arm.animation_data.action
for layer in act.layers:
    for strip in layer.strips:
        for bag in strip.channelbags:
            for fc in bag.fcurves:
                if fc.data_path.startswith("pose."):
                    continue
                vals = [k.co[1] for k in fc.keyframe_points]
                print(f"OBJ {fc.data_path}[{fc.array_index}] first={vals[0]:.3f} min={min(vals):.3f} max={max(vals):.3f}")
start, end = act.frame_range
for f in (int(start), int((start + end) / 2)):
    scene.frame_set(f)
    pelvis = arm.matrix_world @ arm.pose.bones["Bip01 Pelvis"].head
    print(f"FRAME {f} object_loc={tuple(round(v, 3) for v in arm.location)} pelvis_world={tuple(round(v, 3) for v in pelvis)}")
