"""
Blender 5.3 v2 fluid athletic "马克操" (Ma Ke Cao) rigging & animation script for Naiwa.

Design upgrades over v1:
- True 4-beat CONTINUOUS overlapping athletic cadence (1.60s / 48f @ 30fps = 0.40s per kick,
  matching the snappy energetic rhythm of the uploaded reference video with ZERO dead pauses!).
- Full 88° horizontal straight front kicks & 80° straight horizontal rear kicks.
- Active support-leg spring knee-bend + buoyant pelvis bounce (0.0 -> 0.082 m).
- Subtle articulated Arm.L / Arm.R elbow pump bones weighted smoothly ONLY to the outer arms
  (belly & fingertips stay protected so ZERO belly tearing occurs!).
- Disciplined upright athletic spine pitch pulse & locked forward head gaze — ZERO roll/yaw wobble!
- Renders full 48-frame 30fps side-3/4 sequence (for animated GIF/MP4 + 12-frame contact sheet).
"""

import json
import math
import os
import shutil
import struct
import bpy
from mathutils import Matrix, Quaternion, Vector

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
STATIC_BACKUP = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_base_static_backup.glb")
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "naiwa_base.glb")
OUT_BLEND = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_rigged_v2.blend")
PREVIEW_DIR = os.path.join(ROOT_DIR, "Art", "Blender", "previews")
SEQ_DIR = os.path.join(PREVIEW_DIR, "_v2_seq")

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
        if 0.16 <= co.z <= 0.28:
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
    pelvis = add_bone("Pelvis", (0.0, 0.0, 0.38), (0.0, 0.0, 0.65), root, False)
    spine = add_bone("Spine", (0.0, 0.0, 0.65), (0.0, 0.0, 1.15), pelvis, True)
    add_bone("Head", (0.0, 0.0, 1.15), (0.0, -0.02, 1.42), spine, True)

    # Subtle elbow-pump bones anchored near shoulder sides so outer arms pump with zero belly tearing
    add_bone("Arm.L", (0.24, 0.02, 0.94), (0.39, 0.00, 0.77), spine, False)
    add_bone("Arm.R", (-0.24, 0.02, 0.94), (-0.39, 0.00, 0.77), spine, False)

    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    thigh_l = add_bone("Thigh.L", (lx, ly, 0.365), (lx, ly, 0.195), pelvis, False)
    shin_l = add_bone("Shin.L", (lx, ly, 0.195), (lx, ly, 0.06), thigh_l, True)
    add_bone("Foot.L", (lx, ly, 0.06), (lx, ly - 0.11, 0.02), shin_l, True)

    thigh_r = add_bone("Thigh.R", (rx, ry, 0.365), (rx, ry, 0.195), pelvis, False)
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

                # Smooth outer-elbow arm pump weight (strictly faded before front belly & fingertips!)
                abs_x = abs(x)
                arm_x = smootherstep(0.275, 0.355, abs_x)
                arm_z = smootherstep(0.62, 0.72, z) * (1.0 - smootherstep(0.95, 1.05, z))
                arm_front_guard = smootherstep(-0.26, -0.08, y)
                arm_w = spine_w * arm_x * arm_z * arm_front_guard * 0.88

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

                dist_xy = math.hypot(x - cx, y - cy)
                leg_zone_z = 1.0 - smootherstep(0.315, 0.415, z)
                belly_guard = 1.0 - smootherstep(0.11, 0.21, dist_xy) if z > 0.305 else 1.0
                mid_guard = smootherstep(0.015, 0.075, abs(x)) if z > 0.295 else 1.0
                leg_w = leg_zone_z * belly_guard * mid_guard

                foot_t = 1.0 - smootherstep(0.04, 0.085, z)
                knee_t = 1.0 - smootherstep(0.155, 0.23, z)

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


def front_kick_curve(u: float):
    """
    Continuous, fluid athletic high-knee -> straight 88° horizontal kick -> crisp sweep down!
    Negative X swings downward leg FORWARD (-Y).
    """
    if u <= 0.0 or u >= 1.0:
        return 0.0, 0.0, 0.0
    if u < 0.28:
        k = smootherstep(0.0, 0.28, u)
        return -1.52 * k, 1.32 * k, -0.18 * k
    if u < 0.56:
        k = smootherstep(0.28, 0.56, u)
        # Snap shin cleanly straight horizontal forward!
        return -1.52 - 0.04 * math.sin(k * math.pi), 1.32 * (1.0 - k), -0.18 + 0.30 * k
    if u < 0.72:
        k = smootherstep(0.56, 0.72, u)
        return -1.52 + 0.24 * k, 0.08 * k, 0.12 - 0.04 * k
    k = smootherstep(0.72, 1.0, u)
    return -1.28 * (1.0 - k), 0.08 * (1.0 - k), 0.08 * (1.0 - k)


def rear_kick_curve(u: float):
    """
    Continuous horizontal rear sweep (matches video frames f=31..42!).
    Positive X swings downward leg straight BACK (+Y).
    """
    if u <= 0.0 or u >= 1.0:
        return 0.0, 0.0, 0.0
    if u < 0.36:
        k = smootherstep(0.0, 0.36, u)
        return 1.40 * k, 0.26 * math.sin(k * math.pi), 0.30 * k
    if u < 0.62:
        k = smootherstep(0.36, 0.62, u)
        return 1.40 - 0.05 * k, 0.0, 0.30 - 0.04 * k
    k = smootherstep(0.62, 1.0, u)
    return 1.35 * (1.0 - k), 0.0, 0.26 * (1.0 - k)


def eval_overlapping_beats(phase: float, beats: list):
    """
    Overlaps adjacent kick beats smoothly so there is ZERO dead frozen pause between kicks!
    Each beat is (leg: 'L'|'R', kind: 'front'|'rear', center_phase, half_width).
    """
    tl = sl = fl = 0.0
    tr = sr = fr = 0.0
    for leg, kind, center, hw in beats:
        # Wrapped signed offset from beat center in [-0.5, 0.5]
        d = (phase - center + 0.5) % 1.0 - 0.5
        u = (d + hw) / (2.0 * hw)
        if 0.0 < u < 1.0:
            t, s, f = front_kick_curve(u) if kind == "front" else rear_kick_curve(u)
            if leg == "L":
                tl += t; sl += s; fl += f
            else:
                tr += t; sr += s; fr += f
    return (tl, sl, fl), (tr, sr, fr)


def build_action_jog(arm_obj) -> bpy.types.Action:
    """
    Snappy, fluid 1.60s (48f @ 30fps) continuous "马克操" (zero dead pauses, zero wobble!):
      beat 0 (0.00..0.28): R high-knee straight front kick
      beat 1 (0.25..0.53): L high-knee straight front kick (smooth overlap!)
      beat 2 (0.50..0.78): R straight horizontal rear kick
      beat 3 (0.75..1.03): L straight horizontal rear kick (wraps smoothly into beat 0!)
    """
    act = bpy.data.actions.new("Jog")
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = act

    frames = 48
    beats = [
        ("R", "front", 0.125, 0.145),
        ("L", "front", 0.375, 0.145),
        ("R", "rear",  0.625, 0.145),
        ("L", "rear",  0.875, 0.145),
    ]

    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        (tl, sl, fl), (tr, sr, fr) = eval_overlapping_beats(phase, beats)

        # Buoyant continuous athletic skip bounce (4 pushes per cycle, crisp & alive!)
        step_wave = math.sin(ang * 4.0 - math.pi * 0.5) * 0.5 + 0.5
        pelvis_z = 0.012 + 0.068 * (step_wave ** 0.85)
        # Subtle disciplined forward-back athletic torso drive (ZERO roll/yaw wobble!)
        spine_pitch = -0.10 - 0.07 * math.sin(ang * 2.0) + 0.03 * step_wave
        head_pitch = -spine_pitch * 0.72

        # Smooth athletic elbow pump opposite each kicking leg (zero belly tear!)
        arm_l_swing = -0.22 * math.sin(ang * 2.0)
        arm_r_swing = 0.22 * math.sin(ang * 2.0)
        arm_lift = 0.08 * step_wave

        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", spine_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", head_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", arm_l_swing, 0.0, arm_lift)
        set_world_rot_euler(arm_obj, "Arm.R", arm_r_swing, 0.0, -arm_lift)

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
    """
    Fast, crisp, fluid 0.60s (18f @ 30fps) turbo high-knee sprint drive (zero wobble!).
    """
    act = bpy.data.actions.new("Sprint")
    arm_obj.animation_data.action = act

    frames = 18
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        l_thigh = -1.25 * math.sin(ang)
        r_thigh = 1.25 * math.sin(ang)
        l_shin = max(0.0, 1.15 * math.sin(ang - 0.50)) + max(0.0, 0.42 * (-math.sin(ang)))
        r_shin = max(0.0, -1.15 * math.sin(ang - 0.50)) + max(0.0, 0.42 * math.sin(ang))

        bounce = abs(math.sin(ang))
        pelvis_z = 0.015 + 0.088 * bounce
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.22 - 0.04 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.18, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", 0.28 * math.sin(ang), 0.0, 0.10 * bounce)
        set_world_rot_euler(arm_obj, "Arm.R", -0.28 * math.sin(ang), 0.0, -0.10 * bounce)

        set_world_rot_x(arm_obj, "Thigh.L", l_thigh)
        set_world_rot_x(arm_obj, "Shin.L", l_shin)
        set_world_rot_x(arm_obj, "Foot.L", 0.20 * math.sin(ang))

        set_world_rot_x(arm_obj, "Thigh.R", r_thigh)
        set_world_rot_x(arm_obj, "Shin.R", r_shin)
        set_world_rot_x(arm_obj, "Foot.R", -0.20 * math.sin(ang))

        key_all_bones(arm_obj, f)

    act.use_fake_user = True
    return act


def build_action_bengbuzhu(arm_obj) -> bpy.types.Action:
    """
    Explosive, snappy 1.20s (36f @ 30fps) power-drill combo (flying straight front/rear kicks,
    high bounce, energetic elbow pump, ZERO drunken wobble!).
    """
    act = bpy.data.actions.new("BengBuZhu")
    arm_obj.animation_data.action = act

    frames = 36
    beats = [
        ("R", "front", 0.125, 0.155),
        ("R", "rear",  0.375, 0.155),
        ("L", "front", 0.625, 0.155),
        ("L", "rear",  0.875, 0.155),
    ]

    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        (tl, sl, fl), (tr, sr, fr) = eval_overlapping_beats(phase, beats)
        step_wave = math.sin(ang * 4.0 - math.pi * 0.5) * 0.5 + 0.5
        pelvis_z = 0.015 + 0.095 * (step_wave ** 0.8)

        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.11 - 0.07 * math.sin(ang * 2.0), 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.09, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Arm.L", -0.26 * math.sin(ang * 2.0), 0.0, 0.10 * step_wave)
        set_world_rot_euler(arm_obj, "Arm.R", 0.26 * math.sin(ang * 2.0), 0.0, -0.10 * step_wave)

        set_world_rot_x(arm_obj, "Thigh.L", tl * 1.06)
        set_world_rot_x(arm_obj, "Shin.L", sl)
        set_world_rot_x(arm_obj, "Foot.L", fl)

        set_world_rot_x(arm_obj, "Thigh.R", tr * 1.06)
        set_world_rot_x(arm_obj, "Shin.R", sr)
        set_world_rot_x(arm_obj, "Foot.R", fr)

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

    world = bpy.data.worlds.new("PW2")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.32, 0.34, 0.39, 1.0)
        bg.inputs[1].default_value = 0.9
    scene.world = world

    # Red athletics floor strip with crisp white lane lines so motion reads immediately!
    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("TrackFloor")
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
        lmat = bpy.data.materials.new(f"Line_{lx}")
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

    # Clear 55° side-3/4 camera showing BOTH the frog's cute face AND full kick arc!
    cam_data = bpy.data.cameras.new("PCam2")
    cam_data.lens = 38
    cam = bpy.data.objects.new("PCam2", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((-2.35, -1.32, 0.92))
    cam.rotation_euler = (Vector((0.0, -0.04, 0.62)) - cam.location).to_track_quat("-Z", "Y").to_euler()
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
    if not os.path.exists(STATIC_BACKUP):
        raise FileNotFoundError(f"Missing static backup: {STATIC_BACKUP}")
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
    print("[rig-v2] EXPORTED:", json.dumps(inspect_glb(OUT_GLB), ensure_ascii=False))

    render_jog_sequence(arm_obj, jog_act)
    print("[rig-v2] RENDERED 48 FRAMES TO:", SEQ_DIR)


if __name__ == "__main__":
    main()
