"""Build the realistic building shell and room furniture from the floor plan (Blender, headless).

    Blender -b --factory-startup -P scripts/blender/build_world.py -- [--out assets-src/build/world]

Reads  assets-src/floorplan/office.floorplan.json and the fetched CC0 assets in assets-src/cache.
Writes shell.glb      walls, floors, ceilings, glass, frames, windows, lights — one mesh per (room, material)
       furniture.glb  the real models listed in each room's `models` and `decor`
Node names are a contract with the web app:
  floor__<room>  ceiling__<room>  walls__<room>  glass__<room>  frames__<room>  lights__<room>  accent__<room>
  corridor-end-west (hidden when departments extend the building)   model__<room>__<asset>__<n>
(three.js strips ":" "." "/" "[" "]" from node names, so "__" is the separator.)
"""
import math
import os
import sys
import time

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
from _lib import CACHE, REPO, assert_blender_version, clear_scene, facing_to_blender_z, load_json, script_args  # noqa: E402

WALL_T = 0.12
DOOR_H = 2.2
SILL_H = 0.6
HEAD_H = 2.95
MULLION = 1.5
FRAME = 0.05

# ── materials ────────────────────────────────────────────────────────────────

TEXTURED = {
    # name: (ambientCG id, tile size in meters, tint)
    "oak": ("WoodFloor070", 2.2, None),
    "carpet": ("Carpet016", 1.6, (0.6, 0.6, 0.62)),
    "concrete": ("Concrete048", 3.0, (0.92, 0.91, 0.9)),
    "tiles": ("Tiles143", 1.4, None),
    "plaster": ("PaintedPlaster017", 2.5, (0.96, 0.95, 0.93)),
}
FLOOR_BY_KIND = {
    "team": "carpet",
    "lab": "concrete",
    "library": "oak",
    "meeting": "oak",
    "break": "tiles",
    "lobby": "concrete",
    "ceo": "oak",
    "custom": "carpet",
}
TILE = {name: spec[1] for name, spec in TEXTURED.items()}


def _tex(nodes, path, non_color):
    node = nodes.new("ShaderNodeTexImage")
    node.image = bpy.data.images.load(path, check_existing=True)
    if non_color:
        node.image.colorspace_settings.name = "Non-Color"
    return node


def textured_material(name):
    acg_id, _tile, tint = TEXTURED[name]
    folder = os.path.join(CACHE, "textures", acg_id)
    prefix = os.path.join(folder, f"{acg_id}_1K-JPG")
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    color = _tex(nodes, f"{prefix}_Color.jpg", False)
    if tint:
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs["B"].default_value = (*tint, 1.0)
        links.new(color.outputs["Color"], mix.inputs["A"])
        links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    else:
        links.new(color.outputs["Color"], bsdf.inputs["Base Color"])
    rough = _tex(nodes, f"{prefix}_Roughness.jpg", True)
    links.new(rough.outputs["Color"], bsdf.inputs["Roughness"])
    normal_tex = _tex(nodes, f"{prefix}_NormalGL.jpg", True)
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.8
    links.new(normal_tex.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def flat_material(name, color, metallic=0.0, roughness=0.5, alpha=1.0, emission=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission[0], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission[1]
    return mat


def hex_rgb(hex_color):
    h = hex_color.lstrip("#")
    srgb = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    # Blender colors are linear.
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


# ── geometry buckets ─────────────────────────────────────────────────────────


class Bucket:
    """Collects boxes/quads in world space for one (object, material) and builds one mesh."""

    def __init__(self, name, material, tile=None):
        self.name, self.material, self.tile = name, material, tile
        self.verts, self.faces = [], []

    def _v(self, x, y, z):
        # world (x, y-up, z-south) -> blender (x, -z, y)
        self.verts.append((x, -z, y))
        return len(self.verts) - 1

    def box(self, x0, x1, y0, y1, z0, z1):
        """Axis-aligned box in world coordinates (y is up)."""
        if x1 - x0 <= 1e-4 or y1 - y0 <= 1e-4 or z1 - z0 <= 1e-4:
            return
        # Blender ranges: X [x0,x1], Y [-z1,-z0], Z [y0,y1]
        v = {}
        for i, bx in enumerate((x0, x1)):
            for j, wz in enumerate((z1, z0)):  # j=0 -> blender y min (= -z1)
                for k, by in enumerate((y0, y1)):
                    v[i, j, k] = self._v(bx, by, wz)
        self.faces += [
            (v[0, 0, 0], v[0, 1, 0], v[1, 1, 0], v[1, 0, 0]),  # bottom
            (v[0, 0, 1], v[1, 0, 1], v[1, 1, 1], v[0, 1, 1]),  # top
            (v[0, 0, 0], v[1, 0, 0], v[1, 0, 1], v[0, 0, 1]),  # blender -Y (world south)
            (v[0, 1, 0], v[0, 1, 1], v[1, 1, 1], v[1, 1, 0]),  # blender +Y (world north)
            (v[0, 0, 0], v[0, 0, 1], v[0, 1, 1], v[0, 1, 0]),  # -X
            (v[1, 0, 0], v[1, 1, 0], v[1, 1, 1], v[1, 0, 1]),  # +X
        ]

    def floor(self, x0, x1, z0, z1, y=0.0, down=False):
        a = self._v(x0, y, z1)
        b = self._v(x1, y, z1)
        c = self._v(x1, y, z0)
        d = self._v(x0, y, z0)
        self.faces.append((a, d, c, b) if down else (a, b, c, d))

    def build(self, collection):
        if not self.faces:
            return None
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.verts, [], self.faces)
        mesh.validate()
        mesh.update()
        if self.tile:
            uv = mesh.uv_layers.new(name="UVMap")
            for poly in mesh.polygons:
                n = poly.normal
                for li in poly.loop_indices:
                    co = mesh.vertices[mesh.loops[li].vertex_index].co
                    if abs(n.z) >= max(abs(n.x), abs(n.y)):
                        u, v = co.x, co.y
                    elif abs(n.x) >= abs(n.y):
                        u, v = co.y, co.z
                    else:
                        u, v = co.x, co.z
                    uv.data[li].uv = (u / self.tile, v / self.tile)
        mesh.materials.append(self.material)
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        return obj


# ── walls ────────────────────────────────────────────────────────────────────


def split_around_doors(length, doors):
    """Solid pieces [(a, b)] of a wall of `length` with door gaps cut out; also the gaps."""
    gaps = sorted((d["at"] - d["width"] / 2, d["at"] + d["width"] / 2) for d in doors)
    pieces, cursor = [], 0.0
    for g0, g1 in gaps:
        if g0 > cursor:
            pieces.append((cursor, g0))
        cursor = max(cursor, g1)
    if cursor < length:
        pieces.append((cursor, length))
    return pieces, gaps


def side_geometry(room, side):
    """(horizontal?, start, length, fixed coordinate of the wall's centerline inset into the room)."""
    r = room["rect"]
    if side == "north":
        return True, r["x"], r["w"], r["z"] + WALL_T / 2
    if side == "south":
        return True, r["x"], r["w"], r["z"] + r["d"] - WALL_T / 2
    if side == "west":
        return False, r["z"], r["d"], r["x"] + WALL_T / 2
    return False, r["z"], r["d"], r["x"] + r["w"] - WALL_T / 2


def span_box(bucket, horizontal, fixed, a, b, y0, y1, thickness=WALL_T):
    """Box along a wall from a to b (absolute along-wall coordinates)."""
    t = thickness / 2
    if horizontal:
        bucket.box(a, b, y0, y1, fixed - t, fixed + t)
    else:
        bucket.box(fixed - t, fixed + t, y0, y1, a, b)


def mullions(frames, horizontal, fixed, a, b, y0, y1):
    """Vertical steel mullions every MULLION meters between a and b, plus the end posts."""
    n = max(1, round((b - a) / MULLION))
    for i in range(n + 1):
        p = a + (b - a) * i / n
        span_box(frames, horizontal, fixed, p - FRAME / 2, p + FRAME / 2, y0, y1, WALL_T + 0.02)


def build_side(room, side, exterior, buckets, height):
    horizontal, start, length, fixed = side_geometry(room, side)
    doors = [d for d in room["doors"] if d["side"] == side]
    pieces, gaps = split_around_doors(length, doors)
    walls, glass, frames = buckets["walls"], buckets["glass"], buckets["frames"]
    is_glass = side in room.get("glass", [])

    for a, b in pieces:
        A, B = start + a, start + b
        if is_glass:
            span_box(glass, horizontal, fixed, A, B, 0.04, height - 0.04, 0.02)
            span_box(frames, horizontal, fixed, A, B, 0.0, 0.06, WALL_T + 0.02)
            span_box(frames, horizontal, fixed, A, B, height - 0.06, height, WALL_T + 0.02)
            mullions(frames, horizontal, fixed, A, B, 0.0, height)
        elif exterior:
            span_box(walls, horizontal, fixed, A, B, 0.0, SILL_H)
            span_box(walls, horizontal, fixed, A, B, HEAD_H, height)
            span_box(glass, horizontal, fixed, A, B, SILL_H, HEAD_H, 0.02)
            span_box(frames, horizontal, fixed, A, B, SILL_H - 0.03, SILL_H + 0.03, WALL_T + 0.04)
            span_box(frames, horizontal, fixed, A, B, HEAD_H - 0.03, HEAD_H + 0.03, WALL_T + 0.04)
            mullions(frames, horizontal, fixed, A, B, SILL_H, HEAD_H)
        else:
            span_box(walls, horizontal, fixed, A, B, 0.0, height)

    for g0, g1 in gaps:
        A, B = start + g0, start + g1
        # Lintel above the doorway, and a steel door frame.
        if is_glass:
            span_box(glass, horizontal, fixed, A, B, DOOR_H + 0.04, height - 0.04, 0.02)
        else:
            span_box(walls, horizontal, fixed, A, B, DOOR_H, height)
        span_box(frames, horizontal, fixed, A, B, DOOR_H - 0.05, DOOR_H, WALL_T + 0.03)
        for p in (A, B):
            span_box(frames, horizontal, fixed, p - FRAME / 2, p + FRAME / 2, 0.0, DOOR_H, WALL_T + 0.03)


OPPOSITE = {"north": "south", "south": "north", "west": "east", "east": "west"}


def faces_neighbor_glass(room, side, rooms):
    """True if the room on the other side of this wall has a glass partition there.

    Each room builds its own walls, so without this the neighbor's glass would be backed
    by a solid plaster wall (e.g. the Lobby behind the CEO Office's glass)."""
    r = room["rect"]
    for other in rooms:
        if other is room or OPPOSITE[side] not in other.get("glass", []):
            continue
        o = other["rect"]
        if side in ("east", "west"):
            edge = r["x"] + r["w"] if side == "east" else r["x"]
            o_edge = o["x"] if side == "east" else o["x"] + o["w"]
            overlap = min(r["z"] + r["d"], o["z"] + o["d"]) - max(r["z"], o["z"])
        else:
            edge = r["z"] + r["d"] if side == "south" else r["z"]
            o_edge = o["z"] if side == "south" else o["z"] + o["d"]
            overlap = min(r["x"] + r["w"], o["x"] + o["w"]) - max(r["x"], o["x"])
        if abs(edge - o_edge) < 0.001 and overlap > 0.5:
            return True
    return False


def is_exterior(room, side, plan, min_x, max_x):
    r = room["rect"]
    return (
        (side == "north" and r["z"] <= 0.001)
        or (side == "south" and abs(r["z"] + r["d"] - plan["size"]["d"]) < 0.001)
        or (side == "west" and r["x"] <= min_x + 0.001)
        or (side == "east" and abs(r["x"] + r["w"] - max_x) < 0.001)
    )


def accent_panel(room, plan, min_x, max_x, bucket):
    """A felt panel in the team color on the first plain interior side wall (west, else east)."""
    r = room["rect"]
    for side in ("west", "east"):
        if side in room.get("glass", []) or is_exterior(room, side, plan, min_x, max_x):
            continue
        if any(d["side"] == side for d in room["doors"]):
            continue
        x = r["x"] + WALL_T + 0.015 if side == "west" else r["x"] + r["w"] - WALL_T - 0.015
        zc = r["z"] + r["d"] / 2
        bucket.box(x - 0.015, x + 0.015, 0.95, 2.35, zc - 1.6, zc + 1.6)
        return


def ceiling_lights(room, bucket, height):
    """Linear LED strips across the room, every ~2.6 m."""
    r = room["rect"]
    long_x = r["w"] >= r["d"]
    span, across = (r["w"], r["d"]) if long_x else (r["d"], r["w"])
    n = max(1, int(across // 2.6))
    for i in range(n):
        p = (i + 0.5) * across / n
        if long_x:
            z = r["z"] + p
            bucket.box(r["x"] + 1.0, r["x"] + span - 1.0, height - 0.04, height - 0.005, z - 0.06, z + 0.06)
        else:
            x = r["x"] + p
            bucket.box(x - 0.06, x + 0.06, height - 0.04, height - 0.005, r["z"] + 1.0, r["z"] + span - 1.0)


# ── furniture ────────────────────────────────────────────────────────────────

_model_cache = {}
_proc_mats = {}


def proc_material(name, color, metallic=0.0, roughness=0.5, emission=None):
    if name not in _proc_mats:
        _proc_mats[name] = flat_material(name, color, metallic=metallic, roughness=roughness, emission=emission)
    return _proc_mats[name]


def rounded_box(name, size, center, mat, radius=0.0, segments=4, uv=None):
    """A box (meters, Blender axes) with optional rounded edges, modifiers applied.
    `uv` = ("x", "z") etc.: planar UVs across those axes (0..1 over the box) for a screen image;
    a leading "-" flips that axis (e.g. ("x", "-y"))."""
    import bmesh

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if uv:
        layer = bm.loops.layers.uv.new("UVMap")
        axis = {"x": 0, "y": 1, "z": 2}

        def coord(co, spec):
            flip = spec.startswith("-")
            i = axis[spec.lstrip("-")]
            t = co[i] / size[i] + 0.5
            return 1 - t if flip else t

        for face in bm.faces:
            for loop in face.loops:
                loop[layer].uv = (coord(loop.vert.co, uv[0]), coord(loop.vert.co, uv[1]))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    mesh.materials.append(mat)
    # Objects outside a scene don't get matrix_world from .location; set it directly.
    obj.matrix_world = Matrix.Translation(Vector(center))
    if radius > 0:
        bpy.context.scene.collection.objects.link(obj)
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = radius
        mod.segments = segments
        mod.limit_method = "ANGLE"
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier="bevel")
        bpy.context.scene.collection.objects.unlink(obj)
        obj.matrix_world = Matrix.Translation(Vector(center))
    for poly in obj.data.polygons:
        poly.use_smooth = radius > 0
    return obj


def procedural_template(asset):
    """Models we make ourselves (no CC0 source has them): a 14" laptop and a 27" monitor.
    Front faces -Y (like the Poly Haven models), origin at the bottom centre. Screens use the
    `screen_glow` material, which the web app brightens while the owner of the desk works."""
    alu = proc_material("aluminium", (0.80, 0.81, 0.82), metallic=1.0, roughness=0.26)
    dark = proc_material("anodized_dark", (0.03, 0.032, 0.035), metallic=0.4, roughness=0.45)
    glass = proc_material("screen_bezel", (0.004, 0.004, 0.005), metallic=0.0, roughness=0.06)
    glow = proc_material("screen_glow", (0.02, 0.03, 0.05), roughness=0.08, emission=((0.42, 0.58, 0.92), 1.2))
    pad = proc_material("trackpad", (0.62, 0.63, 0.65), metallic=0.6, roughness=0.32)
    parts = []
    if asset == "laptop":
        w, d, t = 0.3126, 0.2212, 0.0155
        parts.append(rounded_box("base", (w, d, t), (0, 0, t / 2), alu, radius=0.007))
        parts.append(rounded_box("keys", (0.27, 0.105, 0.0012), (0, 0.035, t + 0.0003), dark, radius=0.003, segments=2))
        parts.append(rounded_box("trackpad", (0.13, 0.082, 0.0008), (0, -0.058, t + 0.0001), pad, radius=0.004, segments=2))
        # The lid, opened ~110° and hinged along the back edge (+Y).
        lid_t = 0.0062
        lid = [
            rounded_box("lid", (w, d, lid_t), (0, 0, 0), alu, radius=0.007),
            rounded_box("bezel", (w - 0.006, d - 0.006, 0.0008), (0, 0, -lid_t / 2 - 0.0002), glass, radius=0.005, segments=2),
            # Opened, the hinge side (+Y) is the bottom of the picture.
            rounded_box("screen", (0.2955, 0.1915, 0.0006), (0, 0.004, -lid_t / 2 - 0.0007), glow, uv=("x", "-y")),
        ]
        open_angle = math.radians(110)
        hinge = Matrix.Translation(Vector((0, d / 2, t)))
        # Lid frame: rotate the closed lid (lying over the base, screen down) up about the hinge.
        # Swinging the free (front) edge up is a negative turn about X; the screen, which faced
        # down while closed, then faces the user (-Y) and a little up.
        place = hinge @ Matrix.Rotation(-open_angle, 4, "X") @ Matrix.Translation(Vector((0, -d / 2, lid_t / 2)))
        for o in lid:
            o.matrix_world = place @ o.matrix_world
        parts.extend(lid)
    elif asset == "monitor_27":
        pw, ph, pt = 0.6150, 0.3650, 0.024
        tilt = Matrix.Rotation(math.radians(-6), 4, "X")
        # Stand: a foot plate and a neck rising behind the panel.
        parts.append(rounded_box("foot", (0.24, 0.19, 0.012), (0, 0.03, 0.006), alu, radius=0.01))
        parts.append(rounded_box("neck", (0.055, 0.03, 0.40), (0, 0.075, 0.20), alu, radius=0.008))
        centre = Vector((0, 0.04, 0.43))
        panel = [
            rounded_box("panel", (pw, pt, ph), (0, 0, 0), alu, radius=0.006),
            rounded_box("bezel", (pw - 0.004, 0.002, ph - 0.004), (0, -pt / 2 - 0.0008, 0), glass, radius=0.004, segments=2),
            rounded_box("screen", (0.5967, 0.0008, 0.3356), (0, -pt / 2 - 0.0022, 0.004), glow, uv=("x", "z")),
        ]
        for o in panel:
            o.matrix_world = Matrix.Translation(centre) @ tilt @ o.matrix_world
        parts.extend(panel)
    else:
        raise ValueError(f"unknown procedural model {asset}")
    # Templates stay out of the scene; place_model links copies.
    return parts


# Rows of hardbacks for shelves: (row width, tallest book, random seed). Made here, not
# downloaded: one light mesh per row with a few cover colours, so a library of them stays cheap.
BOOK_ROWS = {
    "books_long_a": (0.84, 0.245, 11),
    "books_long_b": (0.84, 0.245, 23),
    "books_long_c": (0.84, 0.245, 37),
    "books_short_a": (0.40, 0.245, 41),
    "books_short_b": (0.40, 0.245, 53),
    "books_low": (0.84, 0.2, 67),
}
# Linear colours: muted cloth covers, like an old library rather than a toy shop.
BOOK_COLORS = {
    "book_oxblood": (0.14, 0.025, 0.02),
    "book_navy": (0.018, 0.03, 0.08),
    "book_forest": (0.025, 0.07, 0.04),
    "book_ochre": (0.32, 0.18, 0.05),
    "book_cream": (0.52, 0.47, 0.37),
    "book_charcoal": (0.022, 0.022, 0.025),
    "book_teal": (0.025, 0.1, 0.11),
    "book_tan": (0.22, 0.13, 0.075),
}
PROCEDURAL = {"laptop", "monitor_27", *BOOK_ROWS}

# Very dense CC0 models, simplified on import (share of faces kept): plenty at office distance.
DECIMATE = {
    "book_encyclopedia_set_01": 0.06,
    "potted_plant_01": 0.08,
    "potted_plant_02": 0.18,
    "potted_plant_04": 0.25,
    "ceramic_vase_01": 0.3,
    "ceramic_vase_03": 0.3,
    "chess_set": 0.15,
    "mantel_clock_01": 0.25,
    "hanging_picture_frame_03": 0.15,
    "horse_statue_01": 0.25,
    "marble_bust_01": 0.22,
}
# Decor whose glass pane is dropped: it hides the picture or clock face from across the room, and
# transparent (or, for the wall clock, transmissive) glass costs the browser an extra pass.
NO_GLASS = {"hanging_picture_frame_02", "hanging_picture_frame_03", "wall_clock", "mantel_clock_01"}


def book_row(asset):
    """A row of books standing on a shelf, with now and then a gap, a flat stack or a book
    leaning at the end. Origin at the back centre of the row on the shelf board; spines face -Y."""
    import random

    import bmesh

    width, tallest, seed = BOOK_ROWS[asset]
    rng = random.Random(seed)
    mesh = bpy.data.meshes.new(asset)
    for name, color in BOOK_COLORS.items():
        mesh.materials.append(proc_material(name, color, roughness=0.72))
    bm = bmesh.new()

    def book(w, d, h, x, z, lean=0.0):
        verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
        bmesh.ops.scale(bm, vec=(w, d, h), verts=verts)
        if lean:
            bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(lean, 3, "Y"), verts=verts)
        # Left edge at x, bottom at z, back against the row's back line.
        lo_x = min(v.co.x for v in verts)
        lo_z = min(v.co.z for v in verts)
        bmesh.ops.translate(bm, vec=(x - lo_x, -d / 2, z - lo_z), verts=verts)
        color = rng.randrange(len(BOOK_COLORS))
        for face in {f for v in verts for f in v.link_faces}:
            face.material_index = color

    x, end = -width / 2, width / 2
    while end - x > 0.03:
        roll = rng.random()
        if roll < 0.07 and end - x > 0.26:
            # A short stack lying flat.
            span, z = rng.uniform(0.17, 0.22), 0.0
            for k in range(rng.randint(2, 4)):
                t = rng.uniform(0.025, 0.04)
                book(span - k * 0.012, rng.uniform(0.13, 0.17), t, x + k * 0.006, z)
                z += t
            x += span + 0.01
        elif roll < 0.13:
            x += rng.uniform(0.02, 0.05)
        else:
            t = rng.uniform(0.018, 0.045)
            if x + t > end:
                break
            book(t, rng.uniform(0.13, 0.185), rng.uniform(0.72, 1.0) * tallest, x, 0.0)
            x += t + rng.uniform(0.0, 0.003)
    if end - x > 0.06:
        # The last one leans on its neighbour.
        h = rng.uniform(0.75, 0.95) * tallest
        book(0.03, rng.uniform(0.13, 0.17), h, x, 0.0, lean=-math.radians(rng.uniform(12, 22)))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(asset, mesh)
    obj.matrix_world = Matrix.Identity(4)
    return [obj]


def drop_glass(objs):
    """Delete the faces of `*_glass` materials (and meshes left empty) from template objects."""
    import bmesh

    for o in list(objs):
        if o.type != "MESH":
            continue
        glass = {i for i, m in enumerate(o.data.materials) if m and m.name.endswith("_glass")}
        if not glass:
            continue
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in glass], context="FACES")
        bm.to_mesh(o.data)
        bm.free()
        if not o.data.polygons:
            objs.remove(o)


def decimate(objs, ratio):
    """Collapse-decimate heavy template meshes in place (they are linked only while applying)."""
    scene = bpy.context.scene
    for o in objs:
        if o.type != "MESH" or len(o.data.polygons) < 1500:
            continue
        scene.collection.objects.link(o)
        if o.data.shape_keys:
            o.shape_key_clear()  # static decor; modifiers can't be applied over shape keys
        mod = o.modifiers.new("decimate", "DECIMATE")
        mod.ratio = ratio
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)
        scene.collection.objects.unlink(o)


def model_template(asset):
    """Import a cached Poly Haven glTF once; return its root objects (kept out of the scene)."""
    if asset in _model_cache:
        return _model_cache[asset]
    if asset in BOOK_ROWS:
        _model_cache[asset] = book_row(asset)
        return _model_cache[asset]
    if asset in PROCEDURAL:
        _model_cache[asset] = procedural_template(asset)
        return _model_cache[asset]
    path = os.path.join(CACHE, "models", asset, f"{asset}.gltf")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    objs = [o for o in bpy.data.objects if o not in before]
    for o in objs:
        for c in o.users_collection:
            c.objects.unlink(o)
    if asset in NO_GLASS:
        drop_glass(objs)
    if asset in DECIMATE:
        decimate(objs, DECIMATE[asset])
    _model_cache[asset] = objs
    return objs


def place_model(room_id, spec, index, collection):
    template = model_template(spec["asset"])
    meshes = [o for o in template if o.type == "MESH"]
    yaw = facing_to_blender_z(spec.get("facing", 0))
    scale = spec.get("scale", 1)
    x, y, z = spec["x"], spec.get("y", 0), spec["z"]
    placement = Matrix.Translation(Vector((x, -z, y))) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Scale(scale, 4)
    for i, src in enumerate(meshes):
        obj = src.copy()  # shares mesh data and materials
        obj.parent = None
        obj.matrix_world = placement @ src.matrix_world
        obj.name = f"model__{room_id}__{spec['asset']}__{index}" + (f".{i}" if len(meshes) > 1 else "")
        collection.objects.link(obj)


# ── main ─────────────────────────────────────────────────────────────────────


def main():
    assert_blender_version()
    args = script_args()
    out_dir = os.path.join(REPO, args.get("out", "assets-src/build/world"))
    os.makedirs(out_dir, exist_ok=True)
    plan = load_json(os.path.join(REPO, "assets-src", "floorplan", "office.floorplan.json"))
    height = plan["wallHeight"]
    started = time.time()

    clear_scene()
    scene = bpy.context.scene
    shell_col = bpy.data.collections.new("shell")
    furn_col = bpy.data.collections.new("furniture")
    scene.collection.children.link(shell_col)
    scene.collection.children.link(furn_col)

    mats = {name: textured_material(name) for name in TEXTURED}
    mats["glass"] = flat_material("glass", (0.78, 0.86, 0.9), roughness=0.04, alpha=0.16)
    mats["steel"] = flat_material("steel", (0.05, 0.055, 0.06), metallic=0.85, roughness=0.35)
    mats["led"] = flat_material("led", (1.0, 0.98, 0.94), roughness=0.4, emission=((1.0, 0.97, 0.9), 6.0))

    rooms = plan["rooms"]
    min_x = min(r["rect"]["x"] for r in rooms)
    max_x = max(r["rect"]["x"] + r["rect"]["w"] for r in rooms)
    stats = {"objects": 0, "faces": 0}

    def emit(bucket):
        obj = bucket.build(shell_col)
        if obj:
            stats["objects"] += 1
            stats["faces"] += len(obj.data.polygons)

    for room in rooms:
        rid, r = room["id"], room["rect"]
        floor_mat = FLOOR_BY_KIND.get(room["kind"], "carpet")
        floor = Bucket(f"floor__{rid}", mats[floor_mat], TILE[floor_mat])
        floor.floor(r["x"], r["x"] + r["w"], r["z"], r["z"] + r["d"])
        ceiling = Bucket(f"ceiling__{rid}", mats["plaster"], TILE["plaster"])
        ceiling.floor(r["x"], r["x"] + r["w"], r["z"], r["z"] + r["d"], y=height, down=True)
        buckets = {
            "walls": Bucket(f"walls__{rid}", mats["plaster"], TILE["plaster"]),
            "glass": Bucket(f"glass__{rid}", mats["glass"]),
            "frames": Bucket(f"frames__{rid}", mats["steel"]),
        }
        for side in ("north", "south", "west", "east"):
            if faces_neighbor_glass(room, side, rooms):
                continue
            build_side(room, side, is_exterior(room, side, plan, min_x, max_x), buckets, height)
        lights = Bucket(f"lights__{rid}", mats["led"])
        ceiling_lights(room, lights, height)
        accent = None
        if room["kind"] == "team":
            accent = Bucket(f"accent__{rid}", flat_material(f"felt:{rid}", hex_rgb(room["accent"]), roughness=1.0))
            accent_panel(room, plan, min_x, max_x, accent)
        for b in (floor, ceiling, *buckets.values(), lights, accent):
            if b:
                emit(b)
        for i, spec in enumerate(room.get("models", [])):
            place_model(rid, spec, i, furn_col)
        for i, spec in enumerate(room.get("decor", [])):
            place_model(rid, spec, f"d{i}", furn_col)

    # Corridor: floor, ceiling, lights, and the two end walls (west end can be hidden for annexes).
    z0, z1 = plan["corridor"]["z0"], plan["corridor"]["z1"]
    corridor = {"id": "corridor", "rect": {"x": min_x, "z": z0, "w": max_x - min_x, "d": z1 - z0}}
    cf = Bucket("floor__corridor", mats["oak"], TILE["oak"])
    cf.floor(min_x, max_x, z0, z1)
    cc = Bucket("ceiling__corridor", mats["plaster"], TILE["plaster"])
    cc.floor(min_x, max_x, z0, z1, y=height, down=True)
    cl = Bucket("lights__corridor", mats["led"])
    ceiling_lights(corridor, cl, height)
    west = Bucket("corridor-end-west", mats["plaster"], TILE["plaster"])
    west.box(min_x, min_x + WALL_T, 0, height, z0, z1)
    east = Bucket("walls__corridor", mats["plaster"], TILE["plaster"])
    east.box(max_x - WALL_T, max_x, 0, height, z0, z1)
    for b in (cf, cc, cl, west, east):
        emit(b)

    export(shell_col, os.path.join(out_dir, "shell.glb"))
    export(furn_col, os.path.join(out_dir, "furniture.glb"))
    print(
        f"BUILD ok · shell {stats['objects']} objects / {stats['faces']} faces · "
        f"furniture {len(furn_col.objects)} objects · {time.time() - started:.1f}s · {out_dir}"
    )


def export(collection, path):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in collection.objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )


if __name__ == "__main__":
    main()
