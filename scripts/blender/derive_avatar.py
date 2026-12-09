"""Builds a derived look from a Rocketbox avatar (e.g. Business_Male_04_Strong): the normal avatar
build (build_avatar.py) plus up to two changes.

  --muscle N   bulk the body up along its own skeleton (thicker arms, neck and legs, a broader
               chest and shoulders, an unchanged waist). Only the rest-pose mesh moves; bones, skin
               weights, UVs and every animation clip stay the same.
  --style S    recolour clothes, hair and skin in the avatar's own textures (see STYLES);
               several styles apply in order: --style statesman,tan
  --belly N    a rounder middle, from the lower chest to the hips.

  blender -b --factory-startup -P scripts/blender/derive_avatar.py -- \
      --avatar Business_Male_04 --variant Strong --muscle 1 --out assets-src/build/avatars
"""
import json
import math
import os
import shutil
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
import build_avatar  # noqa: E402
from _lib import REPO, script_args  # noqa: E402

B = "Bip01 "


def _smooth(lo, hi, x):
    t = max(0.0, min(1.0, (x - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def _window(z, lo, top_lo, top_hi, hi):
    """1 between top_lo and top_hi, easing to 0 at lo and hi."""
    return _smooth(lo, top_lo, z) * (1 - _smooth(top_hi, hi, z))


def widen_shoulders(arm, width):
    """Moves each arm (the upper arm and everything below it) sideways by `width` meters.

    Retargeting copies world-space rotations onto the avatar's own bone lengths, so every
    clip plays with the broader frame. Returns {bone name: side sign} for the moved bones."""
    W = arm.matrix_world
    to_local = W.inverted().to_3x3()
    moved = {}
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for side in ("L", "R"):
        root = arm.data.edit_bones[f"{B}{side} UpperArm"]
        sign = 1.0 if (W @ root.head).x > 0 else -1.0
        offset = to_local @ Vector((sign * width, 0.0, 0.0))
        for eb in [root, *root.children_recursive]:
            eb.head += offset
            eb.tail += offset
            moved[eb.name] = sign
    bpy.ops.object.mode_set(mode="OBJECT")
    return moved


def bulk_up(arm, mesh, amount=1.0):
    """Moves rest-pose vertices outward, weighted by how much each bone drives them.

    Limbs grow around the line from a bone's head to its child's head (Rocketbox bone tails do not
    follow the limb), with a per-limb profile along that line. The torso is shaped in body space:
    Blender Z is up, the character faces -Y, X is its side."""
    W = arm.matrix_world
    bones = arm.data.bones

    def head(name):
        return W @ bones[name].head_local

    def biceps(u):
        return 0.34 + 0.30 * math.sin(math.pi * min(1.0, u * 1.1))

    def forearm(u):
        return 0.34 * (1 - u) ** 0.8 + 0.05

    def thigh(u):
        return 0.16 * math.sin(math.pi * (0.25 + 0.75 * u)) + 0.03

    def calf(u):
        return 0.14 * math.sin(math.pi * min(1.0, u * 1.4))

    limbs = {}
    for s in ("L", "R"):
        limbs[f"{B}{s} UpperArm"] = (head(f"{B}{s} UpperArm"), head(f"{B}{s} Forearm"), biceps)
        limbs[f"{B}{s} Forearm"] = (head(f"{B}{s} Forearm"), head(f"{B}{s} Hand"), forearm)
        limbs[f"{B}{s} Thigh"] = (head(f"{B}{s} Thigh"), head(f"{B}{s} Calf"), thigh)
        limbs[f"{B}{s} Calf"] = (head(f"{B}{s} Calf"), head(f"{B}{s} Foot"), calf)
    limbs[f"{B}Neck"] = (head(f"{B}Neck"), head(f"{B}Head"), lambda u: 0.42 * (1 - u) + 0.10)

    chest_z = head(f"{B}Spine2").z
    neck_z = head(f"{B}Neck").z
    waist_z = head(f"{B}Spine1").z
    spine_y = head(f"{B}Spine2").y

    groups = {g.index: g.name for g in mesh.vertex_groups}
    Mw = mesh.matrix_world
    Mi = Mw.inverted()
    # Limb shapes are measured on the original skeleton, then the arms move out with their bones.
    arm_bones = widen_shoulders(arm, 0.035 * amount)
    moved = 0
    for v in mesh.data.vertices:
        weights = {groups[g.group]: g.weight for g in v.groups if g.weight > 0}
        total = sum(weights.values())
        if total <= 0:
            continue
        p = Mw @ v.co
        d = Vector((0.0, 0.0, 0.0))
        for name, w in weights.items():
            w /= total
            if name in arm_bones:
                d.x += arm_bones[name] * 0.035 * w
            if name in limbs:
                a, b, profile = limbs[name]
                axis = b - a
                length = axis.length
                if length <= 0:
                    continue
                axis /= length
                along = (p - a).dot(axis)
                radial = (p - a) - axis * along
                d += radial * (profile(max(0.0, min(1.0, along / length))) * w)
            elif name in (f"{B}Spine2", f"{B}Spine1", f"{B}L Clavicle", f"{B}R Clavicle"):
                upper = 1.0 if name != f"{B}Spine1" else 0.5
                # Broader chest and lats tapering to an unchanged waist: a V shape.
                lats = _window(p.z, waist_z - 0.06, chest_z - 0.06, neck_z - 0.10, neck_z + 0.02)
                d.x += p.x * (0.10 + 0.16 * lats) * w * upper
                front = p.y < spine_y
                pecs = _window(p.z, chest_z - 0.12, chest_z - 0.02, neck_z - 0.10, neck_z - 0.01)
                depth = (p.y - spine_y) * ((0.30 * pecs + 0.06) if front else (0.12 * lats + 0.04))
                d.y += depth * w * upper
                if "Clavicle" in name:
                    # Rounder deltoids and a trapezius slope up to the neck.
                    d.x += math.copysign(0.02, p.x) * w
                    d.z += 0.022 * w
        if amount != 1.0:
            d *= amount
        if d.length_squared > 0:
            v.co = Mi @ (p + d)
            moved += 1
    mesh.data.update()
    return moved


# ── restyling ────────────────────────────────────────────────────────────────

# Recolours per texture ("body", "head" or "opacity" = hair cards): texels of a colour class get
# the new colour, keeping their own light and shade. `keep` protects parts found from the skeleton.
STYLES = {
    # Black shirt and trousers.
    "founder": [{"tex": "body", "where": "light", "to": "#111113", "keep": ("hands", "feet")}],
    # Navy suit, bright red tie, golden hair, warmer skin.
    "statesman": [
        {"tex": "body", "where": "dark", "to": "#141b33", "keep": ("hands", "feet")},
        {"tex": "body", "where": "red", "to": "#d0161e"},
        {"tex": "opacity", "where": "all", "to": "#d6c08e"},
        {"tex": "head", "where": "hair", "to": "#c9b07a"},
        {"tex": "head", "where": "skin", "tint": "#f0a070", "amount": 0.2},
    ],
    # Charcoal suit, white shirt.
    "diplomat": [
        {"tex": "body", "where": "purple", "to": "#ecebe6"},
        {"tex": "body", "where": "dark", "to": "#1e2229", "keep": ("hands", "feet")},
    ],
    # A deeper, warmer tan on face and hands.
    "tan": [
        {"tex": "head", "where": "skin", "tint": "#e08850", "amount": 0.28},
        {"tex": "body", "where": "skin", "tint": "#e08850", "amount": 0.28, "keep": ("feet",)},
    ],
    # Chin beard painted over with the surrounding skin.
    "clean_shaven": [{"tex": "head", "where": "chin", "fill": "skin"}],
    # Salt-and-pepper hair.
    "grey_hair": [
        {"tex": "head", "where": "hair", "grey": 0.5},
        {"tex": "opacity", "where": "all", "grey": 0.5},
    ],
}


def _hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    v = rgb.max(-1)
    span = v - rgb.min(-1)
    s = np.where(v > 0, span / np.maximum(v, 1e-6), 0.0)
    d = np.maximum(span, 1e-6)
    h = np.where(v == r, ((g - b) / d) % 6, np.where(v == g, (b - r) / d + 2, (r - g) / d + 4)) / 6
    return h, s, v


CLASSES = {
    "light": lambda h, s, v: (s < 0.22) & (v > 0.35),
    "dark": lambda h, s, v: (s < 0.4) & (v < 0.4) & (v > 0.015),
    "red": lambda h, s, v: ((h > 0.95) | (h < 0.04)) & (s > 0.45) & (v > 0.2),
    "purple": lambda h, s, v: (h > 0.68) & (h < 0.92) & (s > 0.2) & (v > 0.15),
    "hair": lambda h, s, v: (v < 0.33) & (v > 0.02),
    "skin": lambda h, s, v: (h < 0.12) & (s > 0.15) & (s < 0.75) & (v > 0.3),
    "all": lambda h, s, v: v >= 0,
    "chin": lambda h, s, v: v >= 0,  # limited to the chin area below
}


def _hex(color):
    c = color.lstrip("#")
    return np.array([int(c[i : i + 2], 16) / 255 for i in (0, 2, 4)])


def part_masks(arm, mesh, size):
    """UV masks (size × size, rows from the bottom like Blender pixels) of the hands and shoes.

    Hands: faces whose every corner is driven almost only by hand and finger bones (so shirt
    cuffs at the wrist are not included). Shoes: faces below ankle height or driven mostly by
    the foot bones."""
    groups = {g.index: g.name for g in mesh.vertex_groups}
    masks = {"hands": np.zeros((size, size), bool), "feet": np.zeros((size, size), bool)}
    uv = mesh.data.uv_layers.active.data
    world = mesh.matrix_world

    def share(vi, keys):
        total = part = 0.0
        for g in mesh.data.vertices[vi].groups:
            total += g.weight
            if any(k in groups[g.group] for k in keys):
                part += g.weight
        return part / total if total else 0.0

    for poly in mesh.data.polygons:
        low = max((world @ mesh.data.vertices[vi].co).z for vi in poly.vertices) < 0.13
        foot = sum(share(vi, ("Foot", "Toe")) for vi in poly.vertices) / len(poly.vertices) > 0.6
        hand = min(share(vi, ("Hand", "Finger")) for vi in poly.vertices) > 0.9
        part = "feet" if (low or foot) else "hands" if hand else None
        if not part:
            continue
        pts = [uv[li].uv * size for li in poly.loop_indices]
        for i in range(1, len(pts) - 1):
            _fill_triangle(masks[part], pts[0], pts[i], pts[i + 1])
    for m in masks.values():
        # Grow a few texels so seams and mip levels stay protected too.
        for _ in range(3):
            m[1:, :] |= m[:-1, :]
            m[:-1, :] |= m[1:, :]
            m[:, 1:] |= m[:, :-1]
            m[:, :-1] |= m[:, 1:]
    return masks


def _fill_triangle(mask, a, b, c):
    size = mask.shape[0]
    x0, x1 = int(max(0, min(a.x, b.x, c.x))), int(min(size - 1, max(a.x, b.x, c.x) + 1))
    y0, y1 = int(max(0, min(a.y, b.y, c.y))), int(min(size - 1, max(a.y, b.y, c.y) + 1))
    if x1 < x0 or y1 < y0:
        return
    ys, xs = np.mgrid[y0 : y1 + 1, x0 : x1 + 1] + 0.5
    d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y)
    if abs(d) < 1e-9:
        return
    w1 = ((b.y - c.y) * (xs - c.x) + (c.x - b.x) * (ys - c.y)) / d
    w2 = ((c.y - a.y) * (xs - c.x) + (a.x - c.x) * (ys - c.y)) / d
    inside = (w1 >= -0.02) & (w2 >= -0.02) & (w1 + w2 <= 1.02)
    mask[y0 : y1 + 1, x0 : x1 + 1] |= inside


def head_hair_area(w, h):
    """Where hair can be on a Rocketbox head texture: the upper half, outside the face (whose
    brows, lids, nostrils and lips are dark too). Rows from the bottom, like Blender pixels."""
    v, u = np.mgrid[0:h, 0:w]
    u, v = (u + 0.5) / w, (v + 0.5) / h
    face = ((u - 0.5) / 0.175) ** 2 + ((v - 0.69) / 0.17) ** 2 < 1
    return (v > 0.4) & ~face


def chin_area(w, h):
    """The chin and jaw below the lower lip on a Rocketbox head texture (a soft 0..1 weight)."""
    v, u = np.mgrid[0:h, 0:w]
    u, v = (u + 0.5) / w, (v + 0.5) / h
    d = ((u - 0.5) / 0.1) ** 2 + ((v - 0.515) / 0.05) ** 2
    return np.clip(1.6 - d, 0, 1)


def restyle_pixels(px, rules, masks):
    """Apply a style's rules to an (H, W, 4) float texel array (sRGB values) in place."""
    rgb = px[..., :3]
    h, s, v = _hsv(rgb)
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    for rule in rules:
        sel = CLASSES[rule["where"]](h, s, v)
        if rule["tex"] == "opacity":
            sel &= px[..., 3] > 0.02
        if rule["where"] == "hair" and "head" in masks:
            sel &= masks["head"]
        if rule["where"] == "chin":
            weight = chin_area(*sel.shape[::-1])
            sel &= weight > 0
        for part in rule.get("keep", ()):
            if part in masks and masks[part].shape == sel.shape:
                sel &= ~masks[part]
        if not sel.any():
            continue
        if rule.get("fill") == "skin":
            # Replace texels darker than the surrounding skin (beard hairs) with that skin.
            skin_sel = sel & (lum > np.percentile(lum[sel], 60))
            skin = np.median(rgb[skin_sel], axis=0)
            skin_lum = float(skin @ np.array([0.2126, 0.7152, 0.0722]))
            dark = np.clip((skin_lum - lum) / (0.45 * skin_lum), 0, 1) * weight
            rgb[:] = rgb * (1 - dark[..., None]) + skin * dark[..., None]
        elif "grey" in rule:
            grey = np.clip(lum[sel] * 2.0 + 0.12, 0, 0.78)[:, None]
            rgb[sel] = rgb[sel] * (1 - rule["grey"]) + grey * rule["grey"]
        elif "to" in rule:
            # Same light and shade, new colour: scale by each texel's brightness vs the region's.
            ref = max(float(np.median(lum[sel])), 1e-3)
            shade = np.clip(lum[sel] / ref, 0.0, 1.7)[:, None]
            rgb[sel] = np.clip(_hex(rule["to"]) * shade, 0, 1)
        else:
            amount = rule.get("amount", 0.2)
            tint = _hex(rule["tint"]) / max(_hex(rule["tint"]).max(), 1e-6)
            rgb[sel] = np.clip(rgb[sel] * (1 - amount + amount * tint), 0, 1)
    px[..., :3] = rgb


def restyled_loader(style, tmp, masks_for):
    """A replacement for build_avatar.image(): colour textures come back restyled (saved as PNG).
    `style` may name several styles, comma-separated; they apply in order."""
    load = build_avatar.image
    rules = [rule for name in style.split(",") for rule in STYLES[name.strip()]]
    style = style.replace(",", "+")

    def image(path, non_color=False):
        name = os.path.basename(path)
        tex = next((t for t in ("body", "head", "opacity") if name.endswith(f"_{t}_color.tga")), None)
        mine = [r for r in rules if r["tex"] == tex]
        if non_color or not mine:
            return load(path, non_color)
        src = bpy.data.images.load(path, check_existing=True)
        w, h = src.size
        px = np.empty(w * h * 4, dtype=np.float32)
        src.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)
        restyle_pixels(px, mine, masks_for(w) if tex == "body" else {"head": head_hair_area(w, h)})
        out = bpy.data.images.new(f"{os.path.splitext(name)[0]}_{style}", w, h, alpha=src.alpha_mode != "NONE")
        out.pixels.foreach_set(px.ravel())
        out.filepath_raw = os.path.join(tmp, f"{os.path.splitext(name)[0]}_{style}.png")
        out.file_format = "PNG"
        out.save()
        print(f"STYLE {style}: {name} restyled")
        return out

    return image


def belly(arm, mesh, amount=1.0):
    """A rounder middle: the front of the torso pushes out most at the navel, the sides a little."""
    W = arm.matrix_world
    bones = arm.data.bones
    pelvis = (W @ bones[f"{B}Pelvis"].head_local).z
    chest = (W @ bones[f"{B}Spine2"].head_local).z
    spine_y = (W @ bones[f"{B}Spine"].head_local).y
    navel = pelvis + 0.4 * (chest - pelvis)
    torso = {f"{B}Pelvis", f"{B}Spine", f"{B}Spine1", f"{B}Spine2", f"{B}L Thigh", f"{B}R Thigh"}
    groups = {g.index: g.name for g in mesh.vertex_groups}
    Mw, Mi = mesh.matrix_world, mesh.matrix_world.inverted()
    for v in mesh.data.vertices:
        weights = {groups[g.group]: g.weight for g in v.groups if g.weight > 0}
        total = sum(weights.values())
        if total <= 0:
            continue
        w = sum(x for n, x in weights.items() if n in torso) / total
        p = Mw @ v.co
        # Bell shape around the navel, from the hips to the lower chest.
        k = math.exp(-(((p.z - navel) / 0.17) ** 2)) * w * amount
        if k < 1e-3:
            continue
        front = max(0.0, min(1.0, (spine_y - p.y) / 0.12))
        p.y -= 0.11 * k * front * front
        p.x += p.x * 0.12 * k
        v.co = Mi @ p
    mesh.data.update()


def main():
    args = script_args()
    base = args["avatar"]
    variant = args["variant"]
    amount = float(args.get("muscle", "0"))
    rounder = float(args.get("belly", "0"))
    style = args.get("style")
    out_dir = os.path.join(REPO, args.get("out", "assets-src/build/avatars"))
    look = f"{base}_{variant}"
    tmp = os.path.join(out_dir, f".{look}.tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)

    polish = build_avatar.polish_mesh

    def bulk_then_polish(mesh):
        arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
        if amount:
            moved = bulk_up(arm, mesh, amount)
            print(f"MUSCLE {look}: moved {moved} of {len(mesh.data.vertices)} vertices")
        if rounder:
            belly(arm, mesh, rounder)
        polish(mesh)

    build_avatar.polish_mesh = bulk_then_polish
    if style:
        masks = {}

        def masks_for(size):
            # Textures load while materials are rebuilt, before any reshaping: the mesh is as imported.
            if size not in masks:
                arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
                mesh = next(o for o in bpy.context.scene.objects if o.type == "MESH")
                masks[size] = part_masks(arm, mesh, size)
            return masks[size]

        build_avatar.image = restyled_loader(style, tmp, masks_for)
    # build_avatar reads --avatar/--out/--portrait itself; build the variant into a scratch folder.
    sys.argv = [sys.argv[0], "--", "--avatar", base, "--out", os.path.relpath(tmp, REPO)] + (
        ["--portrait", args["portrait"]] if "portrait" in args else []
    )
    build_avatar.main()

    for ext in ("glb", "png", "meta.json"):
        src = os.path.join(tmp, f"{base}.{ext}")
        if os.path.exists(src):
            shutil.move(src, os.path.join(out_dir, f"{look}.{ext}"))
    meta_path = os.path.join(out_dir, f"{look}.meta.json")
    with open(meta_path, encoding="utf-8") as f:
        meta = json.load(f)
    meta.update({"avatar": look, "base": base, "variant": variant})
    if style:
        meta["style"] = style
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    shutil.rmtree(tmp, ignore_errors=True)
    print(f"VARIANT ok · {look} · from {base}")


if __name__ == "__main__":
    main()
