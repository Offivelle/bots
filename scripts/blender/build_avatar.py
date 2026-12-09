"""Build a web-ready avatar (mesh + skeleton + in-place clips) from Microsoft Rocketbox (MIT).

    Blender -b --factory-startup -P scripts/blender/build_avatar.py -- --avatar Business_Female_01 --out assets-src/build/avatars

Writes <out>/<avatar>.glb with one animation per clip (NLA track) and <out>/<avatar>.meta.json
({ walkSpeed, height, clips }). Rocketbox clips in the `motextr_*` folders carry their root motion on the
armature object; we drop those object-level curves so every clip plays in place, and record the walk's
natural speed so the web app can match stride to movement (no foot sliding).
"""
import json
import os
import struct
import sys

import bpy
import bmesh

sys.path.insert(0, os.path.dirname(__file__))
from _lib import CACHE, REPO, assert_blender_version, clear_scene, script_args  # noqa: E402

CLIP_NAMES = {
    "idle": "idle_neutral_01",
    "walk": "walk_neutral_01",
    "sit_desk": "sit_table_idle_neutral_01",
    "sit_chair": "sit_chair_idle_neutral_01",
    "phone": "cell_phone_textmessage",
    "drink": "drink_idle",
}


def clip_set(avatar):
    """Rocketbox has matching clip sets for women (f_) and men (m_)."""
    prefix = "f_" if "Female" in avatar else "m_"
    return {clip: prefix + name for clip, name in CLIP_NAMES.items()}


def render_portrait(arm, meshes, idle, path):
    """A head-and-shoulders portrait for the appearance picker (Cycles, transparent background)."""
    scene = bpy.context.scene
    arm.animation_data.action = idle
    if hasattr(arm.animation_data, "action_slot") and idle.slots:
        arm.animation_data.action_slot = idle.slots[0]
    start, end = idle.frame_range
    scene.frame_set(int((start + end) / 2))
    head = next((b for b in arm.pose.bones if b.name.lower().endswith("head")), None)
    target = (arm.matrix_world @ head.head) if head else arm.matrix_world.translation
    # Which way the face points: from the head toward the nose bone if there is one, else -Y.
    from mathutils import Vector

    forward = Vector((0.0, -1.0, 0.0))
    cam_data = bpy.data.cameras.new("PortraitCam")
    cam_data.lens = 78
    cam = bpy.data.objects.new("PortraitCam", cam_data)
    scene.collection.objects.link(cam)
    look_at = target + Vector((0.0, 0.0, -0.03))
    cam.location = look_at + forward * 1.55 + Vector((0.0, 0.0, 0.04))
    direction = look_at - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    def light(name, kind, energy, loc, size=1.0):
        data = bpy.data.lights.new(name, kind)
        data.energy = energy
        if kind == "AREA":
            data.size = size
        obj = bpy.data.objects.new(name, data)
        obj.location = loc
        d = look_at - obj.location
        obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(obj)
        return obj

    lights = [
        light("Key", "AREA", 48, look_at + Vector((-0.8, -1.0, 0.7)), 1.8),
        light("Fill", "AREA", 16, look_at + Vector((0.9, -0.8, 0.2)), 2.0),
        light("Rim", "AREA", 45, look_at + Vector((0.3, 1.0, 0.5)), 1.2),
    ]
    lights[0].data.color = (1.0, 0.92, 0.84)
    lights[2].data.color = (0.78, 0.88, 1.0)
    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.32, 0.33, 0.35, 1)
        bg.inputs["Strength"].default_value = 0.35
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = 512
    scene.view_settings.view_transform = "AgX"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    for obj in lights + [cam]:
        bpy.data.objects.remove(obj, do_unlink=True)
    arm.animation_data.action = None


def channelbags(action):
    for layer in action.layers:
        for strip in layer.strips:
            yield from strip.channelbags


def import_fbx(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path, use_image_search=True)
    return [o for o in bpy.data.objects if o not in before]


def image(path, non_color=False):
    img = bpy.data.images.load(path, check_existing=True)
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    return img


def rebuild_material(mat, tex_dir, prefix):
    """Replace the FBX's Max-style material with a clean glTF-friendly Principled setup."""
    name = mat.name.lower()
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    part = "opacity" if "opacity" in name else ("head" if "head" in name else "body")
    # Skin and cloth should not share the same shiny, plastic response.
    bsdf.inputs["Roughness"].default_value = 0.5 if part == "head" else 0.82
    bsdf.inputs["IOR"].default_value = 1.4
    if part == "head":
        bsdf.inputs["Subsurface Weight"].default_value = 0.055
    elif part == "body":
        bsdf.inputs["Sheen Weight"].default_value = 0.16
        bsdf.inputs["Sheen Roughness"].default_value = 0.8
    color = nodes.new("ShaderNodeTexImage")
    color.image = image(os.path.join(tex_dir, f"{prefix}_{part}_color.tga"))
    links.new(color.outputs["Color"], bsdf.inputs["Base Color"])
    if part == "opacity":
        # Eyelashes / hair cards: alpha-tested so they sort correctly without blending.
        links.new(color.outputs["Alpha"], bsdf.inputs["Alpha"])
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "DITHERED"
        if hasattr(mat, "blend_method"):
            mat.blend_method = "CLIP"
        return
    normal = nodes.new("ShaderNodeTexImage")
    normal.image = image(os.path.join(tex_dir, f"{prefix}_{part}_normal.tga"), non_color=True)
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.4 if part == "head" else 0.65
    links.new(normal.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])


def polish_mesh(mesh):
    """One bounded subdivision pass softens the silhouette and retains skin weights/UVs."""
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    for face in mesh.data.polygons:
        face.use_smooth = True
    # Hair/eyelash cards keep their authored outline. Separate them before subdivision.
    opacity_slots = {i for i, mat in enumerate(mesh.data.materials) if mat and "opacity" in mat.name.lower()}
    if opacity_slots and any(face.material_index in opacity_slots for face in mesh.data.polygons):
        bpy.context.tool_settings.mesh_select_mode = (False, False, True)
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(mesh.data)
        for elem in list(bm.verts) + list(bm.edges) + list(bm.faces):
            elem.select_set(False)
        for face in bm.faces:
            face.select_set(face.material_index in opacity_slots)
        bmesh.update_edit_mesh(mesh.data)
        bpy.ops.mesh.separate(type="SELECTED")
        bpy.ops.object.mode_set(mode="OBJECT")
    sub = mesh.modifiers.new("Smooth silhouette", "SUBSURF")
    sub.levels = sub.render_levels = 1
    sub.uv_smooth = "PRESERVE_BOUNDARIES"
    sub.boundary_smooth = "PRESERVE_CORNERS"
    bpy.ops.object.modifier_apply(modifier=sub.name)


def mask_hair_cards(path):
    """Blender 5 exports dithered cards as BLEND; glTF MASK avoids sorting holes in hair."""
    with open(path, "rb") as f:
        data = f.read()
    length = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + length])
    for mat in doc.get("materials", []):
        if "opacity" in mat.get("name", "").lower():
            mat["alphaMode"] = "MASK"
            mat["alphaCutoff"] = 0.35
    payload = json.dumps(doc, separators=(",", ":")).encode()
    payload += b" " * (-len(payload) % 4)
    tail = data[20 + length:]
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 20 + len(payload) + len(tail)))
        f.write(struct.pack("<II", len(payload), 0x4E4F534A))
        f.write(payload)
        f.write(tail)


def retarget(arm, src, start, end):
    """Bake `src`'s motion onto `arm` by matching bones in world space.

    The clip files' skeletons are Rocketbox bipeds too, but their rest poses differ slightly from
    the avatar's, so copying local rotations bends the body wrong. Copying world-space rotations
    (and the pelvis position) is pose-exact while keeping the avatar's own bone lengths."""
    scene = bpy.context.scene
    names = [pb.name for pb in arm.pose.bones if pb.name in src.pose.bones]
    for name in names:
        pb = arm.pose.bones[name]
        rot = pb.constraints.new("COPY_ROTATION")
        rot.target, rot.subtarget = src, name
        if pb.parent is None:
            loc = pb.constraints.new("COPY_LOCATION")
            loc.target, loc.subtarget = src, name
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.select_all(action="SELECT")
    scene.frame_start, scene.frame_end = start, end
    arm.animation_data.action = None
    bpy.ops.nla.bake(
        frame_start=start,
        frame_end=end,
        only_selected=True,
        visual_keying=True,
        clear_constraints=True,
        use_current_action=False,
        bake_types={"POSE"},
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    baked = arm.animation_data.action
    arm.animation_data.action = None
    return baked


def main():
    assert_blender_version()
    args = script_args()
    avatar = args.get("avatar", "Business_Female_01")
    out_dir = os.path.join(REPO, args.get("out", "assets-src/build/avatars"))
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.join(CACHE, "rocketbox", "avatars", avatar)
    clips = clip_set(avatar)

    clear_scene()
    objs = import_fbx(os.path.join(base, f"{avatar}.fbx"))
    arm = next(o for o in objs if o.type == "ARMATURE")
    meshes = [o for o in objs if o.type == "MESH"]
    for o in objs:
        if o.type not in ("ARMATURE", "MESH"):
            bpy.data.objects.remove(o, do_unlink=True)
    arm.name = "Avatar"
    bone_names = {b.name for b in arm.data.bones}

    tex_dir = os.path.join(base, "Textures")
    prefix = next(f for f in os.listdir(tex_dir) if f.endswith("_body_color.tga")).split("_body_color")[0]
    for mesh in meshes:
        mesh.name = f"{avatar}_mesh"
        for mat in mesh.data.materials:
            if mat:
                rebuild_material(mat, tex_dir, prefix)
        polish_mesh(mesh)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]

    arm.animation_data_create()
    meta = {
        "avatar": avatar,
        "gender": "female" if "Female" in avatar else "male",
        "clips": [],
        "walkSpeed": None,
        "fps": bpy.context.scene.render.fps,
    }
    baked_by_clip = {}
    for clip, file in clips.items():
        new = import_fbx(os.path.join(CACHE, "rocketbox", "animations", f"{file}.max.fbx"))
        src = next(o for o in new if o.type == "ARMATURE")
        action = src.animation_data.action
        start, end = action.frame_range
        if clip == "walk":
            # Natural stride speed, measured from the root motion before we strip it.
            scene = bpy.context.scene
            scene.frame_set(int(start))
            p0 = src.matrix_world.translation.copy()
            scene.frame_set(int(end))
            p1 = src.matrix_world.translation.copy()
            meta["walkSpeed"] = round((p1 - p0).length / ((end - start) / scene.render.fps), 4)
        # In Rocketbox clips the armature object *is* the pelvis root (height 0.92 m standing,
        # 0.61 m seated, plus lean). Drop only its horizontal travel so the clip plays in place.
        for bag in channelbags(action):
            for fc in list(bag.fcurves):
                if fc.data_path == "location" and fc.array_index in (0, 1):
                    bag.fcurves.remove(fc)
        baked = retarget(arm, src, int(start), int(end))
        baked.name = clip
        baked.use_fake_user = True
        baked_by_clip[clip] = baked
        track = arm.animation_data.nla_tracks.new()
        track.name = clip
        strip = track.strips.new(clip, int(start), baked)
        if hasattr(strip, "action_slot") and baked.slots:
            strip.action_slot = baked.slots[0]
        meta["clips"].append({"name": clip, "source": file, "frames": int(end - start)})
        for o in new:
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.actions.remove(action)

    arm.animation_data.action = None
    meta["height"] = round(max(m.dimensions.z for m in meshes), 3)

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    path = os.path.join(out_dir, f"{avatar}.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_skins=True,
        export_morph=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )
    mask_hair_cards(path)
    if args.get("portrait", "1") != "0":
        render_portrait(arm, meshes, baked_by_clip["idle"], os.path.join(out_dir, f"{avatar}.png"))
    with open(os.path.join(out_dir, f"{avatar}.meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    print(f"AVATAR ok · {avatar} · {len(bone_names)} bones · clips {[c['name'] for c in meta['clips']]} · walk {meta['walkSpeed']} m/s · {path}")


if __name__ == "__main__":
    main()
