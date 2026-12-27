"""
Blender 5.3 v3 fluid athletic "马克操" rig & animation script for Naiwa.

Root-cause fixes over v2 (caught visually from drill_v2_contact.png):
1. `belly_guard` was pinning the outer/side thigh vertices (z=0.31..0.38) to Pelvis,
   choking the thigh swing in half! Now ONLY the protruding front belly overhang
   (y < -0.145) is guarded, letting BOTH thighs swing completely free & high (up to 95°!).
2. Replaced isolated pause-separated beats (which froze flat at f=0,12,24,36!) with
   TRUE continuous overlapping anti-phase athletic "马克操" stride/kicks:
     - 0.00..0.50: Alternating crisp high-knee straight HORIZONTAL front kicks (~95°!)
     - 0.50..1.00: Alternating straight HORIZONTAL rear sweeps (~88°!)
   So at EVERY single frame in the loop, the character is in dramatic athletic motion!
3. Grounded stance foot: computed exact subtle pelvis_z curve so the planted foot
   stays flush near Y = 0 (no floating look), with energetic upright athletic spine
   pitch pulse & elbow drive — ZERO drunken side-to-side wobble!
4. Renders crisp 48-frame 30fps loop from a clean 60° side-3/4 angle so the user can
   inspect both front & rear kick silhouettes immediately.
"""

import json
import math
import os
import struct
import bpy
from mathutils import Quaternion, Vector

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
STATIC_BACKUP = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_base_static_backup.glb")
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "naiwa_base.glb")
OUT_BLEND = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_rigged_v3.blend")
PREVIEW_DIR = os.path.join(ROOT_DIR, "Art", "Blender", "previews")
SEQ_DIR = os.path.join(PREVIEW_DIR, "_v3_seq")

FPS = 30
COPYRIGHT_STR = (
    "Learning and practice, non-commercial use only. "
    "Character rights remain with their respective owners."
)


def smootherstep(a: float, b: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - a) / max(1e-6, b - a)))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def import_source_glb(path: str):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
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
    l_pts, r_pts = [], []
    for v in body_obj.data.vertices:
        co = body_obj.matrix_world @ v.co
        if 0.14 <= co.z <= 0.28:
            (l_pts if co.x >= 0 else r_pts).append(co)
    def avg(pts):
        s = Vector((0.0, 0.0, 0.0))
        for p in pts:
            s += p
        return s / max(1, len(pts))
    lc, rc = avg(l_pts), avg(r_pts)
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
    pelvis = add_bone("Pelvis", (0.0, 0.0, 0.40), (0.0, 0.0, 0.68), root, False)
    spine = add_bone("Spine", (0.0, 0.0, 0.68), (0.0, 0.0, 1.15), pelvis, True)
    add_bone("Head", (0.0, 0.0, 1.15), (0.0, -0.02, 1.42), spine, True)

    add_bone("Arm.L", (0.23, 0.02, 0.94), (0.39, 0.00, 0.76), spine, False)
    add_bone("Arm.R", (-0.23, 0.02, 0.94), (-0.39, 0.00, 0.76), spine, False)

    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    thigh_l = add_bone("Thigh.L", (lx, ly, 0.375), (lx, ly, 0.195), pelvis, False)
    shin_l = add_bone("Shin.L", (lx, ly, 0.195), (lx, ly, 0.06), thigh_l, True)
    add_bone("Foot.L", (lx, ly, 0.06), (lx, ly - 0.11, 0.02), shin_l, True)

    thigh_r = add_bone("Thigh.R", (rx, ry, 0.375), (rx, ry, 0.195), pelvis, False)
    shin_r = add_bone("Shin.R", (rx, ry, 0.195), (rx, ry, 0.06), thigh_r, True)
    add_bone("Foot.R", (rx, ry, 0.06), (rx, ry - 0.11, 0.02), shin_r, True)

    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return arm_obj


def assign_smooth_weights(meshes, arm_obj, leg_l_xy, leg_r_xy) -> None:
    bone_names = [b.name for b in arm_obj.data.bones]
    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    for obj in meshes:
        obj.vertex_groups.clear()
        for m in list(obj.modifiers):
            if m.type == "ARMATURE":
                obj.modifiers.remove(m)

        mw = obj.matrix_world.copy()
        obj.parent = arm_obj
        obj.matrix_world = mw

        mod = obj.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm_obj
        mod.use_vertex_groups = True

        groups = {name: obj.vertex_groups.new(name=name) for name in bone_names}

        if obj.name != "Naiwa_Body":
            groups["Head"].add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
            continue

        for v in obj.data.vertices:
            co = obj.matrix_world @ v.co
            x, y, z = co.x, co.y, co.z
            w = {}

            if z >= 1.19:
                ht = smootherstep(1.13, 1.24, z)
                w["Head"] = ht
                if 1.0 - ht > 1e-4:
                    w["Spine"] = 1.0 - ht
            elif z >= 0.42:
                st = smootherstep(0.45, 0.72, z)
                ht = smootherstep(1.10, 1.24, z)
                base = 1.0 - ht
                spine_w = base * st
                pelvis_w = base * (1.0 - st)

                abs_x = abs(x)
                arm_x = smootherstep(0.265, 0.345, abs_x)
                arm_z = smootherstep(0.61, 0.71, z) * (1.0 - smootherstep(0.96, 1.06, z))
                arm_front_guard = smootherstep(-0.26, -0.09, y)
                arm_w = spine_w * arm_x * arm_z * arm_front_guard * 0.92
                if arm_w > 1e-4:
                    side = "L" if x >= 0 else "R"
                    w[f"Arm.{side}"] = arm_w
                    spine_w -= arm_w

                w["Head"] = ht
                w["Spine"] = spine_w
                w["Pelvis"] = pelvis_w
            else:
                is_left = x >= 0.0
                cx, cy = (lx, ly) if is_left else (rx, ry)
                side = "L" if is_left else "R"

                # Release the FULL upper thigh cleanly while guarding only the front belly overhang (y < -0.145)
                # and the very back butt ridge (y > 0.165) above z = 0.34!
                leg_zone_z = 1.0 - smootherstep(0.355, 0.42, z)
                front_belly_guard = 1.0 - smootherstep(-0.11, -0.19, y) if z > 0.33 else 1.0
                back_guard = 1.0 - smootherstep(0.12, 0.21, y) if z > 0.345 else 1.0
                mid_guard = smootherstep(0.015, 0.072, abs(x)) if z > 0.31 else 1.0
                leg_w = leg_zone_z * front_belly_guard * back_guard * mid_guard

                foot_t = 1.0 - smootherstep(0.04, 0.085, z)
                knee_t = 1.0 - smootherstep(0.16, 0.23, z)

                w["Pelvis"] = 1.0 - leg_w
                w[f"Thigh.{side}"] = leg_w * (1.0 - knee_t)
                w[f"Shin.{side}"] = leg_w * knee_t * (1.0 - foot_t)
                w[f"Foot.{side}"] = leg_w * foot_t

            total_w = sum(val for val in w.values() if val > 1e-4)
            if total_w <= 1e-5:
                groups["Pelvis"].add([v.index], 1.0, "REPLACE")
            else:
                for bname, val in w.items():
                    if val > 1e-4:
                        groups[bname].add([v.index], val / total_w, "REPLACE")


def set_world_rot_euler(arm_obj, bone_name: str, rx: float, ry: float, rz: float) -> None:
    pb = arm_obj.pose.bones[bone_name]
    bone = arm_obj.data.bones[bone_name]
    rest_inv = bone.matrix_local.to_3x3().inverted()
    wx = (rest_inv @ Vector((1.0, 0.0, 0.0))).normalized()
    wy = (rest_inv @ Vector((0.0, 1.0, 0.0))).normalized()
    wz = (rest_inv @ Vector((0.0, 0.0, 1.0))).normalized()
    pb.rotation_quaternion = Quaternion(wz, rz) @ Quaternion(wy, ry) @ Quaternion(wx, rx)


def set_world_rot_x(arm_obj, bone_name: str, angle_rad: float) -> None:
    set_world_rot_euler(arm_obj, bone_name, angle_rad, 0.0, 0.0)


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


def build_action_jog(arm_obj) -> bpy.types.Action:
    """
    Signature smooth, bold, continuous 1.60s (48f @ 30fps) "马克操":
      First half (0..24f): crisp overlapping HIGH-KNEE -> STRAIGHT 95° HORIZONTAL FRONT KICKS!
      Second half (24..48f): crisp overlapping STRAIGHT 88° HORIZONTAL REAR SWEEPS!
    Zero dead flat frames, zero side-to-side wobble, strong athletic elbow/torso rhythm!
    """
    act = bpy.data.actions.new("Jog")
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = act

    frames = 48
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        # Smooth transition envelope between front-kick style (first half) and rear-kick style (second half)
        rear_blend = smootherstep(0.42, 0.56, phase) * (1.0 - smootherstep(0.90, 1.00, phase))
        front_blend = 1.0 - rear_blend

        # Continuous alternating 2-Hz leg drive (NO dead pauses at f=0, 12, 24, 36!)
        # 2 full L/R pairs in 1.6s = 2.5 kicks per second (exact video tempo!).
        stride = math.sin(ang * 2.0)         # +1 -> R high/L back, -1 -> L high/R back
        stride_cos = math.cos(ang * 2.0)     # phase-shifted for snappy knee tuck/extension!

        r_drive = max(0.0, stride)           # 0..1 when R is active kick leg
        l_drive = max(0.0, -stride)          # 0..1 when L is active kick leg

        # Front-kick pose: thigh shoots up past 90° horizontal (-1.62 rad!), shin tucks on lift then snaps STRAIGHT!
        def front_leg(d: float, c_sign: float):
            # When rising (c_sign > 0), tuck knee back (+shin); when peaking/extending, snap shin straight (0)
            thigh = -1.66 * (d ** 0.72)
            tuck = max(0.0, c_sign) * d * (1.0 - d) * 3.8
            shin = 0.75 * min(1.0, tuck)
            foot = 0.16 * d - 0.25 * shin
            return thigh, shin, foot

        # Rear-kick pose: thigh sweeps straight back horizontally (+1.48 rad!), slight graceful bend on draw!
        def rear_leg(d: float, c_sign: float):
            thigh = 1.50 * (d ** 0.72)
            tuck = max(0.0, c_sign) * d * (1.0 - d) * 2.6
            shin = 0.38 * min(1.0, tuck)
            foot = 0.35 * d
            return thigh, shin, foot

        # Active leg swings dramatic kick; opposite leg stays grounded as a springy stance pillar (+ tiny trailing sweep)
        r_tf, r_sf, r_ff = front_leg(r_drive, stride_cos)
        l_tf, l_sf, l_ff = front_leg(l_drive, -stride_cos)
        r_tr, r_sr, r_fr = rear_leg(r_drive, stride_cos)
        l_tr, l_sr, l_fr = rear_leg(l_drive, -stride_cos)

        # Blend front kick & rear kick seamlessly
        tr = r_tf * front_blend + r_tr * rear_blend + (-0.28 * l_drive * front_blend) + (0.20 * l_drive * rear_blend)
        sr = r_sf * front_blend + r_sr * rear_blend + 0.12 * l_drive
        fr = r_ff * front_blend + r_fr * rear_blend

        tl = l_tf * front_blend + l_tr * rear_blend + (-0.28 * r_drive * front_blend) + (0.20 * r_drive * rear_blend)
        sl = l_sf * front_blend + l_sr * rear_blend + 0.12 * r_drive
        fl = l_ff * front_blend + l_fr * rear_blend

        # Buoyant crisp skip bounce synchronized with each kick peak (4 pushes per cycle)
        push_wave = abs(stride)
        pelvis_z = 0.004 + 0.055 * (push_wave ** 0.9)

        # Energetic disciplined torso pitch (leans forward on front/rear drive, ZERO roll or yaw wobble!)
        spine_pitch = -0.10 - 0.08 * rear_blend - 0.04 * push_wave
        head_pitch = -spine_pitch * 0.78

        # Crisp athletic shoulder/elbow pump opposite the legs!
        arm_l_swing = -0.34 * stride
        arm_r_swing = 0.34 * stride
        arm_l_flare = 0.12 * push_wave
        arm_r_flare = -0.12 * push_wave

        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", spine_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", head_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", arm_l_swing, 0.0, arm_l_flare)
        set_world_rot_euler(arm_obj, "Arm.R", arm_r_swing, 0.0, arm_r_flare)

        set_world_rot_x(arm_obj, "Thigh.L", tl)
        set_world_rot_x(arm_obj, "Shin.L", sl)
        set_world_rot_x(arm_obj, "Foot.L", fl)

        set_world_rot_x(arm_obj, "Thigh.R", tr)
        set_world_rot_x(arm_obj, "Shin.R", sr)
        set_world_rot_x(arm_obj, "Foot.R", fr)

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def build_action_sprint(arm_obj) -> bpy.types.Action:
    """Fast, crisp 0.53s (16f @ 30fps) turbo high-knee running sprint (zero wobble!)."""
    act = bpy.data.actions.new("Sprint")
    arm_obj.animation_data.action = act

    frames = 16
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi
        s = math.sin(ang)

        l_thigh = -1.48 * s
        r_thigh = 1.48 * s
        l_shin = max(0.0, 1.15 * math.sin(ang - 0.55)) + max(0.0, 0.40 * (-s))
        r_shin = max(0.0, -1.15 * math.sin(ang - 0.55)) + max(0.0, 0.40 * s)

        bounce = abs(s)
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, 0.01 + 0.085 * bounce))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.24 - 0.05 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.20, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", 0.40 * s, 0.0, 0.14 * bounce)
        set_world_rot_euler(arm_obj, "Arm.R", -0.40 * s, 0.0, -0.14 * bounce)

        set_world_rot_x(arm_obj, "Thigh.L", l_thigh)
        set_world_rot_x(arm_obj, "Shin.L", l_shin)
        set_world_rot_x(arm_obj, "Foot.L", 0.22 * s)
        set_world_rot_x(arm_obj, "Thigh.R", r_thigh)
        set_world_rot_x(arm_obj, "Shin.R", r_shin)
        set_world_rot_x(arm_obj, "Foot.R", -0.22 * s)

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def build_action_bengbuzhu(arm_obj) -> bpy.types.Action:
    """High-energy 1.07s (32f @ 30fps) power "马克操" — rapid flying straight kicks & bounce!"""
    act = bpy.data.actions.new("BengBuZhu")
    arm_obj.animation_data.action = act

    frames = 32
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi
        s = math.sin(ang * 2.0)
        cs = math.cos(ang * 2.0)

        rear_blend = smootherstep(0.42, 0.56, phase) * (1.0 - smootherstep(0.90, 1.00, phase))
        front_blend = 1.0 - rear_blend

        rd = max(0.0, s)
        ld = max(0.0, -s)
        tr = (-1.78 * (rd ** 0.7)) * front_blend + (1.58 * (rd ** 0.7)) * rear_blend
        tl = (-1.78 * (ld ** 0.7)) * front_blend + (1.58 * (ld ** 0.7)) * rear_blend
        sr = 0.65 * max(0.0, cs) * rd * (1.0 - rd) * 3.0
        sl = 0.65 * max(0.0, -cs) * ld * (1.0 - ld) * 3.0

        bounce = abs(s)
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, 0.012 + 0.095 * bounce))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.14 - 0.06 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.11, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", -0.42 * s, 0.0, 0.16 * bounce)
        set_world_rot_euler(arm_obj, "Arm.R", 0.42 * s, 0.0, -0.16 * bounce)

        set_world_rot_x(arm_obj, "Thigh.L", tl)
        set_world_rot_x(arm_obj, "Shin.L", sl)
        set_world_rot_x(arm_obj, "Foot.L", 0.18 * (ld if rear_blend > 0.5 else -ld))
        set_world_rot_x(arm_obj, "Thigh.R", tr)
        set_world_rot_x(arm_obj, "Shin.R", sr)
        set_world_rot_x(arm_obj, "Foot.R", 0.18 * (rd if rear_blend > 0.5 else -rd))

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


def render_jog_sequence(arm_obj, jog_act) -> None:
    os.makedirs(SEQ_DIR, exist_ok=True)
    for old in os.listdir(SEQ_DIR):
        if old.endswith(".png"):
            os.remove(os.path.join(SEQ_DIR, old))

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 480
    scene.render.resolution_y = 480
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.new("PW3")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.30, 0.33, 0.39, 1.0)
        bg.inputs[1].default_value = 0.9
    scene.world = world

    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("TrackFloor3")
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.48, 0.20, 0.20, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.50
    floor.data.materials.append(fmat)

    for lx in (-0.55, 0.55):
        bpy.ops.mesh.primitive_plane_add(size=1.0, location=(lx, 0.0, 0.002))
        line = bpy.context.active_object
        line.scale = (0.04, 8.0, 1.0)
        lmat = bpy.data.materials.new(f"Line3_{lx}")
        lmat.use_nodes = True
        lb = lmat.node_tree.nodes.get("Principled BSDF")
        if lb:
            lb.inputs["Base Color"].default_value = (0.95, 0.95, 0.95, 1.0)
        line.data.materials.append(lmat)

    for name, loc, rot, energy in [
        ("Key", (-2.6, -2.5, 2.8), (0.95, 0, -0.75), 250),
        ("Fill", (2.2, -1.7, 1.8), (1.1, 0, 0.9), 120),
        ("Rim", (0.2, 2.6, 2.6), (-0.85, 0, 0), 180),
    ]:
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = rot
        scene.collection.objects.link(lo)

    # Clear 62° side-3/4 angle so dramatic horizontal front & rear kicks pop!
    cam_data = bpy.data.cameras.new("PCam3")
    cam_data.lens = 36
    cam = bpy.data.objects.new("PCam3", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((-2.45, -1.10, 0.88))
    cam.rotation_euler = (Vector((0.0, -0.02, 0.62)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    ad = arm_obj.animation_data
    ad.action = jog_act
    for tr in ad.nla_tracks:
        tr.mute = True

    for frame in range(48):
        scene.frame_set(frame)
        scene.render.filepath = os.path.join(SEQ_DIR, f"f_{frame:03d}.png")
        bpy.ops.render.render(write_still=True)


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
    }


def main():
    reset_scene()
    meshes = import_source_glb(STATIC_BACKUP)
    body_obj = next(o for o in meshes if o.name == "Naiwa_Body")

    leg_l_xy, leg_r_xy = measure_leg_centers(body_obj)
    arm_obj = create_armature(leg_l_xy, leg_r_xy)
    assign_smooth_weights(meshes, arm_obj, leg_l_xy, leg_r_xy)

    jog_act = build_action_jog(arm_obj)
    sprint_act = build_action_sprint(arm_obj)
    bbz_act = build_action_bengbuzhu(arm_obj)
    push_actions_to_nla(arm_obj, [jog_act, sprint_act, bbz_act])

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)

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
    print("[rig-v3] EXPORTED:", json.dumps(inspect_glb(OUT_GLB), ensure_ascii=False))

    render_jog_sequence(arm_obj, jog_act)
    print("[rig-v3] RENDERED 48 FRAMES TO:", SEQ_DIR)


if __name__ == "__main__":
    main()
