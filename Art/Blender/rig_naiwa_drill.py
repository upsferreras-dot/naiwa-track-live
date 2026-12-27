"""
Rig `public/models/naiwa_base.glb` (or backup static GLB) with clean Pelvis / Spine / Head
and articulated Left/Right Thigh + Shin + Foot bones in Blender 5.3, then bake 3 smooth,
zero-wobble athletic "马克操" (high-knee / front-kick / rear-kick) glTF animations:
  - Jog        (2.40s @ 30fps = 72 frames: R front-kick -> L front-kick -> R rear-kick -> L rear-kick)
  - Sprint     (0.80s @ 30fps = 24 frames: snappy alternating high-knee sprint drive)
  - BengBuZhu  (1.60s @ 30fps = 48 frames: energetic synchronized high-knee + rear-kick drill)

Exports:
  - public/models/naiwa_base.glb  (skinned, COLOR_0 preserved, 3 embedded AnimationClips)
  - Art/Blender/naiwa_rigged.blend
  - Art/Blender/previews/drill_cycle.png (6-panel 3/4 side contact sheet to inspect deformation)
"""

import json
import math
import os
import shutil
import struct
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MODELS_DIR = os.path.join(ROOT_DIR, "public", "models")
STATIC_BACKUP = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_base_static_backup.glb")
OUT_GLB = os.path.join(MODELS_DIR, "naiwa_base.glb")
OUT_BLEND = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_rigged.blend")
PREVIEW_DIR = os.path.join(ROOT_DIR, "Art", "Blender", "previews")
PREVIEW_PNG = os.path.join(PREVIEW_DIR, "drill_cycle.png")

FPS = 30
COPYRIGHT_STR = (
    "Learning and practice, non-commercial use only. "
    "Character rights remain with their respective owners."
)


def smoothstep(a: float, b: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - a) / max(1e-6, b - a)))
    return t * t * (3.0 - 2.0 * t)


def smootherstep(a: float, b: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - a) / max(1e-6, b - a)))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def ensure_static_backup() -> str:
    if not os.path.exists(STATIC_BACKUP):
        shutil.copy2(OUT_GLB, STATIC_BACKUP)
    return STATIC_BACKUP


def import_source_glb(path: str):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    # Clear any empty parent wrappers and apply transforms so world == local
    for o in meshes:
        if o.parent is not None:
            mw = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    for o in list(bpy.context.scene.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)
    return meshes


def measure_leg_centers(body_obj):
    # Blender coords: +Z up, -Y forward (eyes), +X frog's left, -X frog's right
    l_pts, r_pts = [], []
    for v in body_obj.data.vertices:
        co = body_obj.matrix_world @ v.co
        if 0.16 <= co.z <= 0.28:
            if co.x >= 0:
                l_pts.append(co)
            else:
                r_pts.append(co)
    def avg(pts):
        s = Vector((0.0, 0.0, 0.0))
        for p in pts:
            s += p
        return s / max(1, len(pts))
    lc = avg(l_pts)
    rc = avg(r_pts)
    return (lc.x, lc.y), (rc.x, rc.y)


def create_armature(leg_l_xy, leg_r_xy):
    arm_data = bpy.data.armatures.new("Naiwa_Rig")
    arm_obj = bpy.data.objects.new("Naiwa_Rig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent=None, connect=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.roll = 0.0
        if parent is not None:
            b.parent = parent
            b.use_connect = connect
        return b

    root = add_bone("Root", (0.0, 0.0, 0.0), (0.0, 0.0, 0.25))
    pelvis = add_bone("Pelvis", (0.0, 0.0, 0.38), (0.0, 0.0, 0.65), root, False)
    spine = add_bone("Spine", (0.0, 0.0, 0.65), (0.0, 0.0, 1.15), pelvis, True)
    head = add_bone("Head", (0.0, 0.0, 1.15), (0.0, -0.02, 1.42), spine, True)

    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    thigh_l = add_bone("Thigh.L", (lx, ly, 0.365), (lx, ly, 0.195), pelvis, False)
    shin_l = add_bone("Shin.L", (lx, ly, 0.195), (lx, ly, 0.06), thigh_l, True)
    foot_l = add_bone("Foot.L", (lx, ly, 0.06), (lx, ly - 0.11, 0.02), shin_l, True)

    thigh_r = add_bone("Thigh.R", (rx, ry, 0.365), (rx, ry, 0.195), pelvis, False)
    shin_r = add_bone("Shin.R", (rx, ry, 0.195), (rx, ry, 0.06), thigh_r, True)
    foot_r = add_bone("Foot.R", (rx, ry, 0.06), (rx, ry - 0.11, 0.02), shin_r, True)

    # Align bone roll cleanly so X rotation pitches legs forward/back purely in the YZ sagittal plane!
    for b in (pelvis, spine, head, thigh_l, shin_l, thigh_r, shin_r, foot_l, foot_r):
        b.roll = 0.0

    bpy.ops.object.mode_set(mode="OBJECT")
    arm_obj.pose.bones["Pelvis"].rotation_mode = "XYZ"
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return arm_obj


def assign_smooth_weights(meshes, arm_obj, leg_l_xy, leg_r_xy) -> None:
    bone_names = [b.name for b in arm_obj.data.bones]
    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    for obj in meshes:
        # Remove any existing groups/armature modifiers
        obj.vertex_groups.clear()
        for m in list(obj.modifiers):
            if m.type == "ARMATURE":
                obj.modifiers.remove(m)

        # Parent to armature (keep transform)
        mw = obj.matrix_world.copy()
        obj.parent = arm_obj
        obj.matrix_world = mw

        mod = obj.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm_obj
        mod.use_vertex_groups = True

        groups = {name: obj.vertex_groups.new(name=name) for name in bone_names}

        if obj.name != "Naiwa_Body":
            # Eyes & pupils ride rigidly on Head so they never distort or drift.
            idxs = [v.index for v in obj.data.vertices]
            groups["Head"].add(idxs, 1.0, "REPLACE")
            continue

        # Naiwa_Body: smooth radial/vertical anatomical skinning
        for v in obj.data.vertices:
            co = obj.matrix_world @ v.co
            z = co.z
            x = co.x
            y = co.y
            w = {}

            if z >= 1.19:
                # Upper neck + head + eyes/mouth cavity
                ht = smoothstep(1.14, 1.24, z)
                w["Head"] = ht
                if 1.0 - ht > 1e-4:
                    w["Spine"] = 1.0 - ht
            elif z >= 0.42:
                # Belly / torso / arms stay smooth & intact on Pelvis -> Spine -> Head
                st = smoothstep(0.46, 0.72, z)
                ht = smoothstep(1.10, 1.24, z)
                base = 1.0 - ht
                w["Head"] = ht
                w["Spine"] = base * st
                w["Pelvis"] = base * (1.0 - st)
            else:
                # Lower hip/thigh/shin/foot region (Z < 0.42):
                # Measure clean side separation so front belly overhang stays attached to Pelvis.
                is_left = x >= 0.0
                cx, cy = (lx, ly) if is_left else (rx, ry)
                side = "L" if is_left else "R"

                # Distance in XY from leg centerline; belly protrudes far forward (negative Y)
                dist_xy = math.hypot(x - cx, y - cy)
                # Keep front lower belly (Z > 0.34 and Y far forward) glued to Pelvis
                leg_zone_z = 1.0 - smootherstep(0.32, 0.415, z)
                # On the crease band (0.31..0.41), gently taper off outer belly pixels
                belly_guard = 1.0 - smoothstep(0.11, 0.21, dist_xy) if z > 0.31 else 1.0
                # Also fade out very close to midline X=0 above Z=0.31 to protect groin seam
                mid_guard = smoothstep(0.015, 0.075, abs(x)) if z > 0.30 else 1.0
                leg_w = leg_zone_z * belly_guard * mid_guard

                # Split leg weight smoothly along Thigh -> Shin -> Foot
                foot_t = 1.0 - smoothstep(0.04, 0.085, z)
                knee_t = 1.0 - smoothstep(0.16, 0.23, z)

                thigh_share = 1.0 - knee_t
                shin_share = knee_t * (1.0 - foot_t)
                foot_share = foot_t

                w["Pelvis"] = 1.0 - leg_w
                w[f"Thigh.{side}"] = leg_w * thigh_share
                w[f"Shin.{side}"] = leg_w * shin_share
                w[f"Foot.{side}"] = leg_w * foot_share

            # Normalize and assign
            total_w = sum(val for val in w.values() if val > 1e-4)
            if total_w <= 1e-5:
                groups["Pelvis"].add([v.index], 1.0, "REPLACE")
            else:
                for bname, val in w.items():
                    if val > 1e-4:
                        groups[bname].add([v.index], val / total_w, "REPLACE")


def set_world_rot_x(arm_obj, bone_name: str, angle_rad: float, base_local_rots: dict) -> None:
    """
    Sets local quaternion relative to rest pose so the bone pitches cleanly in the
    character's YZ sagittal plane by `angle_rad` around world +X:
      - Wait: in Blender right-handed coords (+X right, -Y forward, +Z up):
        A bone hanging straight DOWN (-Z): rotating around +X by -angle lifts tail FORWARD (-Y)!
        Rotating around +X by +angle kicks tail BACKWARD (+Y)!
    """
    pb = arm_obj.pose.bones[bone_name]
    bone = arm_obj.data.bones[bone_name]
    # Convert world-space X rotation into bone-local delta rotation cleanly
    rest_mat = bone.matrix_local.to_3x3()
    parent_rest = bone.parent.matrix_local.to_3x3() if bone.parent else Matrix.Identity(3)
    # Local rest axis corresponding to world +X
    local_x = (rest_mat.inverted() @ Vector((1.0, 0.0, 0.0))).normalized()
    pb.rotation_quaternion = Quaternion(local_x, angle_rad)


def set_world_rot_euler(arm_obj, bone_name: str, rx: float, ry: float, rz: float) -> None:
    pb = arm_obj.pose.bones[bone_name]
    bone = arm_obj.data.bones[bone_name]
    rest_inv = bone.matrix_local.to_3x3().inverted()
    wx = (rest_inv @ Vector((1.0, 0.0, 0.0))).normalized()
    wy = (rest_inv @ Vector((0.0, 1.0, 0.0))).normalized()
    wz = (rest_inv @ Vector((0.0, 0.0, 1.0))).normalized()
    q = Quaternion(wz, rz) @ Quaternion(wy, ry) @ Quaternion(wx, rx)
    pb.rotation_quaternion = q


def reset_pose(arm_obj) -> None:
    for pb in arm_obj.pose.bones:
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        pb.scale = Vector((1.0, 1.0, 1.0))


def key_all_bones(arm_obj, frame: int) -> None:
    for pb in arm_obj.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
        if pb.name == "Pelvis":
            pb.keyframe_insert(data_path="location", frame=frame)


def front_kick_curve(u: float):
    """
    Smooth 0..1 "马克操" high-knee -> straight front kick -> crisp return!
    Returns (thigh_x_rad, shin_x_rad, foot_x_rad). Negative X swings downward leg FORWARD (-Y).
    """
    if u <= 0.0 or u >= 1.0:
        return 0.0, 0.0, 0.0
    if u < 0.30:
        # Crisp high-knee drive upward (knee tucked neatly)
        k = smootherstep(0.0, 0.30, u)
        return -1.42 * k, 1.24 * k, -0.15 * k
    if u < 0.54:
        # Snap shin smoothly straight forward into high crisp front kick!
        k = smootherstep(0.30, 0.54, u)
        return -1.42 + 0.04 * k, 1.24 * (1.0 - k), -0.15 + 0.25 * k
    if u < 0.70:
        # Brief poised extended peak
        k = smoothstep(0.54, 0.70, u)
        return -1.38 + 0.16 * k, 0.06 * k, 0.10 * (1.0 - 0.5 * k)
    # Smooth athletic sweep down flat to ground
    k = smootherstep(0.70, 1.0, u)
    return -1.22 * (1.0 - k), 0.06 * (1.0 - k), 0.05 * (1.0 - k)


def rear_kick_curve(u: float):
    """
    Smooth 0..1 "马克操" straight horizontal rear leg kick (matches reference video f=31..42!).
    Positive X swings downward leg straight BACK (+Y).
    """
    if u <= 0.0 or u >= 1.0:
        return 0.0, 0.0, 0.0
    if u < 0.40:
        k = smootherstep(0.0, 0.40, u)
        # Sweep thigh high & straight backward cleanly
        return 1.38 * k, 0.22 * math.sin(k * math.pi), 0.28 * k
    if u < 0.64:
        # Crisp straight horizontal rear hold
        k = smoothstep(0.40, 0.64, u)
        return 1.38 - 0.06 * k, 0.0, 0.28 * (1.0 - 0.15 * k)
    k = smootherstep(0.64, 1.0, u)
    return 1.32 * (1.0 - k), 0.0, 0.24 * (1.0 - k)


def build_action_jog(arm_obj) -> bpy.types.Action:
    """
    Signature seamless 2.40s (72f @ 30fps) zero-wobble "马克操" drill:
      0..18:  Right leg high-knee front kick
      18..36: Left leg high-knee front kick
      36..54: Right leg straight rear kick
      54..72: Left leg straight rear kick
    """
    act = bpy.data.actions.new("Jog")
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = act

    frames = 72
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames  # 0..1
        beat_idx = int(phase * 4.0)
        u = (phase * 4.0) - beat_idx

        tl, sl, fl = 0.0, 0.0, 0.0
        tr, sr, fr = 0.0, 0.0, 0.0
        if beat_idx == 0:
            tr, sr, fr = front_kick_curve(u)
        elif beat_idx == 1:
            tl, sl, fl = front_kick_curve(u)
        elif beat_idx == 2:
            tr, sr, fr = rear_kick_curve(u)
        else:
            tl, sl, fl = rear_kick_curve(u)

        # Crisp tiny athletic vertical rise so planted foot stays flush on Y=0 (ZERO wobble!)
        bounce = math.sin(u * math.pi)
        pelvis_z = 0.016 * bounce
        # Proud upright disciplined drill posture (tiny forward lean on kicks, zero roll/yaw!)
        spine_pitch = -0.04 if beat_idx < 2 else -0.07
        head_pitch = -spine_pitch * 0.7

        plant_dip = 0.0

        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", spine_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", head_pitch, 0.0, 0.0)

        set_world_rot_x(arm_obj, "Thigh.L", tl + (0.0 if beat_idx in (1, 3) else -plant_dip * 0.5), {})
        set_world_rot_x(arm_obj, "Shin.L", sl + (0.0 if beat_idx in (1, 3) else plant_dip), {})
        set_world_rot_x(arm_obj, "Foot.L", fl, {})

        set_world_rot_x(arm_obj, "Thigh.R", tr + (0.0 if beat_idx in (0, 2) else -plant_dip * 0.5), {})
        set_world_rot_x(arm_obj, "Shin.R", sr + (0.0 if beat_idx in (0, 2) else plant_dip), {})
        set_world_rot_x(arm_obj, "Foot.R", fr, {})

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def build_action_sprint(arm_obj) -> bpy.types.Action:
    """
    Fast, crisp, zero-wobble 0.80s (24f @ 30fps) alternating high-knee sprint drive.
    """
    act = bpy.data.actions.new("Sprint")
    arm_obj.animation_data.action = act

    frames = 24
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        # Crisp sinusoidal stride driving thighs sharply front/back with zero roll wobble
        l_thigh = -0.95 * math.sin(ang)
        r_thigh = 0.95 * math.sin(ang)

        l_shin = max(0.0, 0.95 * math.sin(ang - 0.55)) + max(0.0, 0.35 * (-math.sin(ang)))
        r_shin = max(0.0, -0.95 * math.sin(ang - 0.55)) + max(0.0, 0.35 * math.sin(ang))

        pelvis_z = 0.058 * abs(math.sin(ang))
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.18, 0.0, 0.0)  # Clean forward athletic sprint lean
        set_world_rot_euler(arm_obj, "Head", 0.14, 0.0, 0.0)    # Eyes locked ahead

        set_world_rot_x(arm_obj, "Thigh.L", l_thigh, {})
        set_world_rot_x(arm_obj, "Shin.L", l_shin, {})
        set_world_rot_x(arm_obj, "Foot.L", 0.15 * math.sin(ang), {})

        set_world_rot_x(arm_obj, "Thigh.R", r_thigh, {})
        set_world_rot_x(arm_obj, "Shin.R", r_shin, {})
        set_world_rot_x(arm_obj, "Foot.R", -0.15 * math.sin(ang), {})

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def build_action_bengbuzhu(arm_obj) -> bpy.types.Action:
    """
    Energetic, fluid 1.60s (48f @ 30fps) power-drill combo (double-speed straight kicks + rear sweep),
    disciplined and fluid with zero drunken wobbling!
    """
    act = bpy.data.actions.new("BengBuZhu")
    arm_obj.animation_data.action = act

    frames = 48
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        beat_idx = int(phase * 4.0)
        u = (phase * 4.0) - beat_idx

        tl, sl, fl = 0.0, 0.0, 0.0
        tr, sr, fr = 0.0, 0.0, 0.0
        if beat_idx == 0:
            tr, sr, fr = front_kick_curve(u)
            tr *= 1.12
        elif beat_idx == 1:
            tr, sr, fr = rear_kick_curve(u)
            tr *= 1.08
        elif beat_idx == 2:
            tl, sl, fl = front_kick_curve(u)
            tl *= 1.12
        else:
            tl, sl, fl = rear_kick_curve(u)
            tl *= 1.08

        bounce = math.sin(u * math.pi)
        pelvis_z = 0.068 * bounce
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.09 - 0.04 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.08, 0.0, 0.0)

        set_world_rot_x(arm_obj, "Thigh.L", tl, {})
        set_world_rot_x(arm_obj, "Shin.L", sl, {})
        set_world_rot_x(arm_obj, "Foot.L", fl, {})
        set_world_rot_x(arm_obj, "Thigh.R", tr, {})
        set_world_rot_x(arm_obj, "Shin.R", sr, {})
        set_world_rot_x(arm_obj, "Foot.R", fr, {})

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def push_actions_to_nla(arm_obj, actions) -> None:
    ad = arm_obj.animation_data
    ad.action = None
    for act in actions:
        track = ad.nla_tracks.new()
        track.name = act.name
        strip = track.strips.new(act.name, 0, act)
        strip.action_frame_start = act.frame_range[0]
        strip.action_frame_end = act.frame_range[1]
        strip.blend_type = "REPLACE"


def render_contact_sheet(arm_obj, jog_act) -> None:
    from PIL import Image, ImageDraw
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 420
    scene.render.resolution_y = 420
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.exposure = -0.3

    # Subtle neutral background + floor plane
    world = bpy.data.worlds.new("PreviewWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.36, 0.37, 0.40, 1.0)
        bg.inputs[1].default_value = 0.9
    scene.world = world

    bpy.ops.mesh.primitive_plane_add(size=4.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("FloorMat")
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.48, 0.24, 0.24, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.65
    floor.data.materials.append(fmat)

    # Lights
    def add_light(name, ltype, loc, rot, energy):
        ld = bpy.data.lights.new(name, ltype)
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = rot
        scene.collection.objects.link(lo)

    add_light("Key", "AREA", (-2.2, -2.6, 2.8), (0.95, 0.0, -0.7), 220)
    add_light("Fill", "AREA", (2.4, -1.8, 1.8), (1.1, 0.0, 0.9), 110)
    add_light("Rim", "AREA", (0.2, 2.4, 2.6), (-0.85, 0.0, 0.0), 160)

    # Side-3/4 camera so both front kicks & rear kicks are crystal clear!
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((-2.15, -1.65, 1.02))
    direction = Vector((0.0, 0.0, 0.62)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    # Put Jog active for preview
    ad = arm_obj.animation_data
    ad.action = jog_act
    for tr in ad.nla_tracks:
        tr.mute = True

    sample_frames = [0, 6, 10, 28, 44, 62]
    labels = ["f=0 rest", "f=6 R high-knee", "f=10 R front-kick", "f=28 L front-kick", "f=44 R rear-kick", "f=62 L rear-kick"]
    tiles = []
    for frame, lbl in zip(sample_frames, labels):
        scene.frame_set(frame)
        tmp_png = os.path.join(PREVIEW_DIR, f"_tmp_drill_{frame}.png")
        scene.render.filepath = tmp_png
        bpy.ops.render.render(write_still=True)
        tiles.append((Image.open(tmp_png).convert("RGB"), lbl))
        os.remove(tmp_png)

    # Compose 3x2 sheet
    tw, th = 420, 420
    sheet = Image.new("RGB", (tw * 3, (th + 28) * 2), (25, 25, 28))
    draw = ImageDraw.Draw(sheet)
    for idx, (im, lbl) in enumerate(tiles):
        r, c = divmod(idx, 3)
        sheet.paste(im, (c * tw, r * (th + 28) + 28))
        draw.text((c * tw + 10, r * (th + 28) + 7), lbl, fill=(255, 232, 95))
    sheet.save(PREVIEW_PNG)

    # Cleanup preview helpers so they aren't exported
    ad.action = None
    for tr in ad.nla_tracks:
        tr.mute = False
    for obj in list(scene.objects):
        if obj == floor or obj == cam or obj.type == "LIGHT":
            bpy.data.objects.remove(obj, do_unlink=True)


def inspect_glb(path: str) -> dict:
    with open(path, "rb") as f:
        f.read(12)
        clen, _ = struct.unpack("<II", f.read(8))
        j = json.loads(f.read(clen).decode("utf-8"))
    return {
        "bytes": os.path.getsize(path),
        "skins": len(j.get("skins", [])),
        "joints": len(j["skins"][0]["joints"]) if j.get("skins") else 0,
        "animations": [a.get("name") for a in j.get("animations", [])],
        "color0_meshes": [
            m["name"]
            for m in j.get("meshes", [])
            if any("COLOR_0" in p.get("attributes", {}) for p in m.get("primitives", []))
        ],
        "copyright": j.get("asset", {}).get("copyright"),
    }


def main():
    reset_scene()
    src = ensure_static_backup()
    meshes = import_source_glb(src)
    body_obj = next(o for o in meshes if o.name == "Naiwa_Body")

    leg_l_xy, leg_r_xy = measure_leg_centers(body_obj)
    print(f"[rig] leg_l_xy={leg_l_xy}, leg_r_xy={leg_r_xy}")

    arm_obj = create_armature(leg_l_xy, leg_r_xy)
    assign_smooth_weights(meshes, arm_obj, leg_l_xy, leg_r_xy)

    jog_act = build_action_jog(arm_obj)
    sprint_act = build_action_sprint(arm_obj)
    bbz_act = build_action_bengbuzhu(arm_obj)
    push_actions_to_nla(arm_obj, [jog_act, sprint_act, bbz_act])

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)

    # Export skinned + animated glTF FIRST (before preview helpers)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_skins=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_force_sampling=True,
        export_frame_step=1,
        export_copyright=COPYRIGHT_STR,
    )

    info = inspect_glb(OUT_GLB)
    print("[rig] EXPORTED GLB INFO:", json.dumps(info, ensure_ascii=False))

    # Render side-3/4 verification contact sheet
    try:
        render_contact_sheet(arm_obj, jog_act)
        print("[rig] PREVIEW SAVED:", PREVIEW_PNG)
    except Exception as exc:
        print("[rig] PREVIEW SKIPPED:", exc)


if __name__ == "__main__":
    main()
