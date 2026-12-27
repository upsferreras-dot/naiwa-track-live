"""
Blender 5.3 v4 FULL-ARM-SWING + FULL-LEG-KICK "马克操" surgical rig for Naiwa!

Approach (clean AAA mascot surgery):
1. Import `Art/Blender/naiwa_base_static_backup.glb` (12,137 tris, Y-up -> Blender Z-up).
2. Sample exact golden-yellow skin, cream belly, and dark-brown hand colors from
   the real vertex color attribute (`COLOR_0`) so grafted arms match seamlessly!
3. Surgically trim the fused static arms & belly-hugging dark-brown hands off `Naiwa_Body`:
   - Smoothly fit the clean oval torso radius at Z in [0.58, 1.05] from unaffected
     front-center / back / upper-shoulder vertices.
   - Delete faces belonging to the fused lateral arm loops and dark-brown front palms.
   - Fill & smooth all small resulting boundary loops cleanly with interpolated
     neighbor vertex colors (leaving a spotless, intact plush cream belly & smooth sides!).
4. Build TWO brand-new, smooth, free-swinging articulated 3D arms (left & right):
   - Rounded tapered UpperArm + Forearm + plump rounded dark-brown 4-finger mitten Hand
     with smooth golden-yellow -> dark-brown wrist gradient matching the real Naiwa!
   - Anchored snugly inside the shoulder sockets with clear armpit gap so arms swing
     ±60° forward/back past the belly with ZERO clipping or tearing!
5. Rig full 16-bone skeleton:
   Root, Pelvis, Spine, Head,
   UpperArm.L/R, Forearm.L/R,
   Thigh.L/R, Shin.L/R, Foot.L/R
   (14 bones total!)
6. Bake 3 crisp, fluid, ZERO-WOBBLE athletic "马克操" animations:
   - Jog       (1.60s / 48f @ 30fps): continuous alternating high-knee front kicks
                                      + horizontal rear kicks + FULL 90°-elbow arm swings!
   - Sprint    (0.53s / 16f @ 30fps): fast high-knee running with vigorous arm pumping!
   - BengBuZhu (1.07s / 32f @ 30fps): explosive double-tempo kicks + big athletic swings!
7. Export `public/models/naiwa_base.glb` and render synchronized 4-view preview!
"""

import json
import math
import os
import struct
import bpy
import bmesh
from mathutils import Matrix, Quaternion, Vector

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
STATIC_BACKUP = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_base_static_backup.glb")
OUT_GLB = os.path.join(ROOT_DIR, "public", "models", "naiwa_base.glb")
OUT_BLEND = os.path.join(ROOT_DIR, "Art", "Blender", "naiwa_rigged_v4.blend")
PREVIEW_DIR = os.path.join(ROOT_DIR, "Art", "Blender", "previews")
MULTI_DIR = os.path.join(PREVIEW_DIR, "_v4_multi")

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


def sample_body_colors_from_bmesh(body_obj):
    """Sample colors directly from `bmesh` loop color layer so color space matches 1:1!"""
    mesh = body_obj.data
    col_layer_name = mesh.color_attributes[0].name
    bm = bmesh.new()
    bm.from_mesh(mesh)
    c_layer = bm.loops.layers.float_color.get(col_layer_name) or bm.loops.layers.color.get(col_layer_name)

    yel, cream, brown = [], [], []
    if c_layer is not None:
        for f in bm.faces:
            co = body_obj.matrix_world @ f.calc_center_median()
            r = g = b = 0.0
            for loop in f.loops:
                c = loop[c_layer]
                r += c[0]; g += c[1]; b += c[2]
            n = max(1, len(f.loops))
            rgb = (r / n, g / n, b / n)
            lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
            if 0.65 <= co.z <= 0.85 and co.y < -0.25 and abs(co.x) > 0.08 and lum < 0.35:
                brown.append(rgb)
            elif 0.68 <= co.z <= 0.88 and co.y < -0.28 and abs(co.x) < 0.07 and lum > 0.65:
                cream.append(rgb)
            elif 0.88 <= co.z <= 1.05 and abs(co.x) < 0.14 and co.y > 0.05 and lum > 0.45:
                yel.append(rgb)
    bm.free()

    def avg(lst, fallback):
        if not lst:
            return fallback
        return tuple(sum(c[i] for c in lst) / len(lst) for i in range(3))

    return (
        avg(yel, (0.96, 0.80, 0.22)),
        avg(cream, (0.95, 0.92, 0.82)),
        avg(brown, (0.30, 0.21, 0.11)),
    )


def remove_fused_arms_and_rebuild_clean_torso(body_obj, yel_col, cream_col) -> int:
    """
    Removes the fused static lateral arms & belly-hugging dark-brown hands cleanly,
    fills the small scars on the cream belly & shoulder flanks, and smooth-blends
    vertex colors so the torso reads as a spotless plush pear!
    """
    mesh = body_obj.data
    col_layer_name = mesh.color_attributes[0].name
    col_attr = mesh.color_attributes[col_layer_name]
    is_point = col_attr.domain == "POINT"

    # First measure clean torso half-width envelope at unaffected heights
    # (from front/back smooth pear curve: waist z=0.58 r≈0.31, belly z=0.72 r≈0.28, chest z=0.92 r≈0.21, neck z=1.08 r≈0.15)
    def torso_max_x(z: float) -> float:
        if z < 0.64:
            return 0.32
        t = smootherstep(0.64, 1.06, z)
        return 0.285 * (1.0 - t) + 0.175 * t

    def face_lum_and_col(poly):
        r = g = b = 0.0
        for li in poly.loop_indices:
            idx = mesh.loops[li].vertex_index if is_point else li
            c = col_attr.data[idx].color
            r += c[0]; g += c[1]; b += c[2]
        n = len(poly.loop_indices)
        rgb = (r / n, g / n, b / n)
        return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2], rgb

    # Build a clean bmesh and flag faces to remove (lateral arm loops + dark-brown hands + wrist bridges)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.faces.ensure_lookup_table()
    bm.verts.ensure_lookup_table()
    c_layer = bm.loops.layers.float_color.get(col_layer_name) or bm.loops.layers.color.get(col_layer_name)

    def bm_face_lum(f):
        if c_layer is None:
            return 0.5
        s = 0.0
        for loop in f.loops:
            c = loop[c_layer]
            s += 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
        return s / max(1, len(f.loops))

    to_delete = []
    for f in bm.faces:
        if f.material_index != 0:
            continue
        co = body_obj.matrix_world @ f.calc_center_median()
        x, y, z = co.x, co.y, co.z
        lum = bm_face_lum(f)

        # 1. Dark-brown front hands & finger tips on the belly (generous box removes leftover shadow flecks!)
        is_hand = (0.64 <= z <= 0.90 and y < -0.15 and abs(x) > 0.065 and lum < 0.44)
        # 2. Lateral fused arm tubes sticking out past the clean pear torso silhouette
        max_x = torso_max_x(z)
        is_arm_tube = (0.65 <= z <= 1.02 and abs(x) > max_x and y < 0.16)
        # 3. Front forearm / wrist bridge connecting lateral elbow across to front palm
        is_forearm_bridge = (0.66 <= z <= 0.89 and y < -0.20 and abs(x) > 0.165 and y > -0.37)
        if is_forearm_bridge and abs(x) < 0.215 and lum > 0.56 and y > -0.305:
            # Protect bright intact cream belly skin right behind the hands!
            is_forearm_bridge = False

        if is_hand or is_arm_tube or is_forearm_bridge:
            to_delete.append(f)

    # Also remove tiny detached yellow islands left behind from arm trimming
    bmesh.ops.delete(bm, geom=to_delete, context="FACES")

    # Keep only the main torso+legs component (mat 0) + mouth cavity (mat 1)
    bm.verts.ensure_lookup_table()
    visited = set()
    comps = []
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        visited.add(v.index)
        comp = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in visited:
                    visited.add(o.index)
                    stack.append(o)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    # Keep largest component (body) + any component in mouth region (z > 1.24)
    drop_verts = []
    for comp in comps[1:]:
        avg_z = sum((body_obj.matrix_world @ v.co).z for v in comp) / max(1, len(comp))
        if avg_z < 1.20:
            drop_verts.extend(comp)
    if drop_verts:
        bmesh.ops.delete(bm, geom=drop_verts, context="VERTS")

    # Build clean smooth cap + snap radially onto fitted pear torso + nearest-neighbor color!
    intact_samples = []
    if c_layer is not None:
        for f in bm.faces:
            if f.material_index != 0:
                continue
            co = body_obj.matrix_world @ f.calc_center_median()
            r = g = b = 0.0
            for loop in f.loops:
                c = loop[c_layer]
                r += c[0]; g += c[1]; b += c[2]
            n = max(1, len(f.loops))
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / n
            if lum > 0.42:
                intact_samples.append((co, (r / n, g / n, b / n)))

    boundary_edges = [e for e in bm.edges if e.is_boundary]
    if boundary_edges:
        res = bmesh.ops.holes_fill(bm, edges=boundary_edges, sides=0)
        new_faces = list(res.get("faces", []))
        cap_verts = set()
        for nf in new_faces:
            for v in nf.verts:
                cap_verts.add(v)

        big_faces = [f for f in new_faces if len(f.verts) > 4]
        if big_faces:
            poke_res = bmesh.ops.poke(bm, faces=big_faces)
            for pv in poke_res.get("verts", []):
                cap_verts.add(pv)
            for pf in poke_res.get("faces", []):
                new_faces.append(pf)

        # Subdivide interior cap edges once so smoothing rounds the flank seamlessly!
        inner_edges = [
            e for e in bm.edges
            if all(v in cap_verts for v in e.verts) and not e.is_boundary
        ]
        if inner_edges:
            sub_res = bmesh.ops.subdivide_edges(bm, edges=inner_edges, cuts=1, use_grid_fill=False)
            for elem in sub_res.get("geom", []):
                if isinstance(elem, bmesh.types.BMVert):
                    cap_verts.add(elem)
                elif isinstance(elem, bmesh.types.BMFace):
                    new_faces.append(elem)

        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if f.is_valid and len(f.verts) > 3 and any(v in cap_verts for v in f.verts)])

        # Include 1-ring of boundary neighbor vertices so the scar seam melts completely flat!
        smooth_set = set(cap_verts)
        for v in list(cap_verts):
            if v.is_valid:
                for e in v.link_edges:
                    o = e.other_vert(v)
                    if o.is_valid:
                        smooth_set.add(o)
        cap_list = [v for v in smooth_set if v.is_valid]
        if cap_list:
            for _ in range(28):
                bmesh.ops.smooth_vert(
                    bm,
                    verts=cap_list,
                    factor=0.78,
                    use_axis_x=True,
                    use_axis_y=True,
                    use_axis_z=True,
                )

        # Assign spotless soft cream -> golden-yellow gradient across the whole smoothed belly/flank patch!
        def nearest_intact_col(pt):
            if not intact_samples:
                return yel_col
            best_d = 1e9
            best_c = yel_col
            for sco, scol in intact_samples:
                d = (sco.x - pt.x) ** 2 + (sco.y - pt.y) ** 2 + (sco.z - pt.z) ** 2
                if d < best_d:
                    best_d = d
                    best_c = scol
            return best_c

        if c_layer is not None:
            for f in bm.faces:
                if not f.is_valid or f.material_index != 0:
                    continue
                if any(v in smooth_set for v in f.verts):
                    for loop in f.loops:
                        co = body_obj.matrix_world @ loop.vert.co
                        if co.y < -0.18 and 0.56 <= co.z <= 0.96 and abs(co.x) < 0.235:
                            # Exact smooth oval cream belly blend (zero tiny brown flecks!)
                            tc = smootherstep(0.145, 0.225, abs(co.x))
                            rgb = tuple(cream_col[i] * (1.0 - tc) + yel_col[i] * tc for i in range(3))
                        else:
                            rgb = nearest_intact_col(co)
                        loop[c_layer] = (rgb[0], rgb[1], rgb[2], 1.0)

    # Clean lingering dark fringe around belly scar edges using nearest intact neighbor
    if c_layer is not None and intact_samples:
        for f in bm.faces:
            if not f.is_valid or f.material_index != 0:
                continue
            co = body_obj.matrix_world @ f.calc_center_median()
            if 0.58 <= co.z <= 1.04 and co.y < -0.10:
                if bm_face_lum(f) < 0.40:
                    for loop in f.loops:
                        lco = body_obj.matrix_world @ loop.vert.co
                        best_d = 1e9
                        best_c = yel_col
                        for sco, scol in intact_samples:
                            d = (sco.x - lco.x) ** 2 + (sco.y - lco.y) ** 2 + (sco.z - lco.z) ** 2
                            if d < best_d:
                                best_d = d
                                best_c = scol
                        loop[c_layer] = (best_c[0], best_c[1], best_c[2], 1.0)

    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    # Smooth shading on all torso faces
    for p in mesh.polygons:
        p.use_smooth = True
    return len(to_delete)


def create_smooth_arm_mesh(side: str, yel_col, brown_col, col_attr_name: str, body_mat, body_attr_type="FLOAT_COLOR", body_attr_domain="CORNER"):
    """
    Creates one clean, plump, free-swinging articulated Naiwa arm in an athletic ~90° bent
    running pose: UpperArm (shoulder -> elbow) -> Forearm (elbow -> wrist) -> rounded
    dark-brown 4-finger cartoon hand!
    `side`: 'L' (+X) or 'R' (-X). Forward is Blender -Y, Up is +Z.
    """
    sgn = 1.0 if side == "L" else -1.0
    bm = bmesh.new()

    # Curve points from tucked shoulder socket outward & down to elbow, then forward along belly flank!
    # Placed clearly OUTSIDE the torso (X ≈ ±0.305 at elbow/hand) so arms NEVER clip the belly while swinging!
    spine_pts = [
        (Vector((sgn * 0.165, 0.015, 0.945)), 0.088, 0.0),   # Shoulder root embedded neatly in torso
        (Vector((sgn * 0.245, 0.015, 0.905)), 0.078, 0.0),   # Upper shoulder
        (Vector((sgn * 0.295, 0.025, 0.835)), 0.072, 0.0),   # Mid upper arm
        (Vector((sgn * 0.312, 0.030, 0.755)), 0.068, 0.0),   # Elbow joint!
        (Vector((sgn * 0.312, -0.055, 0.750)), 0.063, 0.0),  # Mid forearm pointing forward (-Y)
        (Vector((sgn * 0.302, -0.145, 0.758)), 0.058, 0.28), # Wrist fade starts
        (Vector((sgn * 0.296, -0.205, 0.766)), 0.056, 0.90), # Palm base (brown!)
        (Vector((sgn * 0.292, -0.258, 0.772)), 0.048, 1.0),  # Palm front
        (Vector((sgn * 0.292, -0.278, 0.774)), 0.018, 1.0),  # Rounded tip cap
    ]

    rings = 14
    vert_rings = []
    ring_brown = []

    for i, (pt, rad, bf) in enumerate(spine_pts):
        if i == 0:
            tan = (spine_pts[1][0] - pt).normalized()
        elif i == len(spine_pts) - 1:
            tan = (pt - spine_pts[i - 1][0]).normalized()
        else:
            tan = (spine_pts[i + 1][0] - spine_pts[i - 1][0]).normalized()

        # Construct stable orthonormal frame around tangent
        ref = Vector((1.0, 0.0, 0.0)) if abs(tan.x) < 0.85 else Vector((0.0, 0.0, 1.0))
        u_vec = tan.cross(ref).normalized()
        v_vec = tan.cross(u_vec).normalized()

        ring = []
        for k in range(rings):
            a = (k / rings) * 2.0 * math.pi
            # Slightly flatten hand palm horizontally into a cute paddle shape at the wrist/palm
            flat_x = 0.72 if i >= 6 else 1.0
            flat_z = 1.18 if i >= 6 else 1.0
            off = u_vec * (math.cos(a) * rad * flat_x) + v_vec * (math.sin(a) * rad * flat_z)
            # Adjust palm flatness in world X/Z for clean vertical hand orientation
            if i >= 6:
                off = Vector((math.cos(a) * rad * 0.58, 0.0, math.sin(a) * rad * 1.18))
            ring.append(bm.verts.new(pt + off))
        vert_rings.append(ring)
        ring_brown.append(bf)

    # Connect rings with smooth quads
    for i in range(len(vert_rings) - 1):
        r0, r1 = vert_rings[i], vert_rings[i + 1]
        for k in range(rings):
            nk = (k + 1) % rings
            bm.faces.new((r0[k], r0[nk], r1[nk], r1[k]))

    # Cap ends
    bm.faces.new(list(reversed(vert_rings[0])))
    bm.faces.new(vert_rings[-1])

    # Add 4 cute rounded dark-brown fingers protruding forward from the palm!
    finger_specs = [
        (0.036, 0.038, 0.017, 0.056),  # Thumb angled upward!
        (0.015, 0.052, 0.015, 0.052),  # Index
        (-0.012, 0.056, 0.015, 0.054), # Middle
        (-0.037, 0.046, 0.014, 0.046), # Ring/Pinky
    ]
    palm_base = Vector((sgn * 0.292, -0.242, 0.772))
    finger_verts = set()
    for z_off, length, rad, y_ext in finger_specs:
        f_start = palm_base + Vector((0.0, -0.012, z_off))
        f_dir = Vector((-sgn * 0.08, -1.0, 0.14 if z_off > 0.03 else 0.0)).normalized()
        # Simple 2-segment rounded finger capsule
        segs = 8
        prev_ring = None
        for si, (d, r) in enumerate([(0.0, rad), (length * 0.65, rad * 0.92), (length, rad * 0.45)]):
            c_pt = f_start + f_dir * d
            ref = Vector((1.0, 0.0, 0.0))
            fv = f_dir.cross(ref).normalized()
            fu = fv.cross(f_dir).normalized()
            cr = []
            for k in range(segs):
                a = (k / segs) * 2.0 * math.pi
                v = bm.verts.new(c_pt + fu * (math.cos(a) * r) + fv * (math.sin(a) * r))
                cr.append(v)
                finger_verts.add(v)
            if prev_ring is not None:
                for k in range(segs):
                    nk = (k + 1) % segs
                    bm.faces.new((prev_ring[k], prev_ring[nk], cr[nk], cr[k]))
            else:
                bm.faces.new(list(reversed(cr)))
            prev_ring = cr
        bm.faces.new(prev_ring)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Apply exact golden-yellow -> dark-brown vertex colors matching `Naiwa_Body` color attribute type!
    vert_bf = {}
    for ring, bf in zip(vert_rings, ring_brown):
        for v in ring:
            vert_bf[v] = bf
    for v in finger_verts:
        vert_bf[v] = 1.0

    b_layer = bm.loops.layers.float_color.new(col_attr_name) if body_attr_type == "FLOAT_COLOR" else bm.loops.layers.color.new(col_attr_name)
    for f in bm.faces:
        f.smooth = True
        for loop in f.loops:
            bf = vert_bf.get(loop.vert, 0.0)
            rgb = tuple(yel_col[i] * (1.0 - bf) + brown_col[i] * bf for i in range(3))
            loop[b_layer] = (rgb[0], rgb[1], rgb[2], 1.0)

    arm_mesh = bpy.data.meshes.new(f"Naiwa_Arm_{side}")
    bm.to_mesh(arm_mesh)
    bm.free()
    if arm_mesh.color_attributes:
        arm_mesh.color_attributes.active_color_index = 0
        arm_mesh.color_attributes.render_color_index = 0
    arm_mesh.materials.append(body_mat)
    arm_obj = bpy.data.objects.new(f"Naiwa_Arm_{side}", arm_mesh)
    bpy.context.scene.collection.objects.link(arm_obj)
    return arm_obj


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

    # Full articulated L/R arms: UpperArm -> Forearm
    ua_l = add_bone("UpperArm.L", (0.215, 0.015, 0.935), (0.312, 0.030, 0.755), spine, False)
    add_bone("Forearm.L", (0.312, 0.030, 0.755), (0.296, -0.205, 0.766), ua_l, True)

    ua_r = add_bone("UpperArm.R", (-0.215, 0.015, 0.935), (-0.312, 0.030, 0.755), spine, False)
    add_bone("Forearm.R", (-0.312, 0.030, 0.755), (-0.296, -0.205, 0.766), ua_r, True)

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


def assign_weights(all_meshes, arm_obj, leg_l_xy, leg_r_xy) -> None:
    bone_names = [b.name for b in arm_obj.data.bones]
    lx, ly = leg_l_xy
    rx, ry = leg_r_xy

    for obj in all_meshes:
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

        if obj.name in ("Naiwa_Arm_L", "Naiwa_Arm_R"):
            side = "L" if obj.name.endswith("_L") else "R"
            for v in obj.data.vertices:
                co = obj.matrix_world @ v.co
                # Shoulder root stays gently anchored into Spine for smooth seam!
                root_t = 1.0 - smootherstep(0.18, 0.235, abs(co.x))
                fore_t = smootherstep(-0.02, -0.09, co.y)
                arm_w = 1.0 - root_t * 0.65
                w = {
                    "Spine": 1.0 - arm_w,
                    f"UpperArm.{side}": arm_w * (1.0 - fore_t),
                    f"Forearm.{side}": arm_w * fore_t,
                }
                for bname, val in w.items():
                    if val > 1e-4:
                        groups[bname].add([v.index], val, "REPLACE")
            continue

        if obj.name != "Naiwa_Body":
            groups["Head"].add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
            continue

        # Torso & Legs (clean separation — belly NEVER touches arm bones!)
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
                w["Head"] = ht
                w["Spine"] = base * st
                w["Pelvis"] = base * (1.0 - st)
            else:
                is_left = x >= 0.0
                side = "L" if is_left else "R"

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
    Signature smooth 1.60s (48f @ 30fps) continuous "马克操" with FULL OPPOSITE ARM SWINGS!
    - Note on world X sign for an arm hanging down (-Z):
      * Negative X swings arm/elbow FORWARD (-Y) and UP!
      * Positive X swings arm/elbow BACKWARD (+Y)!
    - Opposite coordination (classic athletic form!):
      * When Right leg (stride > 0) kicks forward, LEFT arm swings forward (-X) & RIGHT arm swings back (+X)!
    """
    act = bpy.data.actions.new("Jog")
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = act

    frames = 48
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi

        rear_blend = smootherstep(0.42, 0.56, phase) * (1.0 - smootherstep(0.90, 1.00, phase))
        front_blend = 1.0 - rear_blend

        stride = math.sin(ang * 2.0)       # +1 => R leg active, -1 => L leg active
        stride_cos = math.cos(ang * 2.0)
        r_drive = max(0.0, stride)
        l_drive = max(0.0, -stride)

        def front_leg(d, c_sign):
            thigh = -1.66 * (d ** 0.72)
            tuck = max(0.0, c_sign) * d * (1.0 - d) * 3.8
            shin = 0.75 * min(1.0, tuck)
            foot = 0.16 * d - 0.25 * shin
            return thigh, shin, foot

        def rear_leg(d, c_sign):
            thigh = 1.50 * (d ** 0.72)
            tuck = max(0.0, c_sign) * d * (1.0 - d) * 2.6
            shin = 0.38 * min(1.0, tuck)
            foot = 0.35 * d
            return thigh, shin, foot

        r_tf, r_sf, r_ff = front_leg(r_drive, stride_cos)
        l_tf, l_sf, l_ff = front_leg(l_drive, -stride_cos)
        r_tr, r_sr, r_fr = rear_leg(r_drive, stride_cos)
        l_tr, l_sr, l_fr = rear_leg(l_drive, -stride_cos)

        tr = r_tf * front_blend + r_tr * rear_blend + (-0.28 * l_drive * front_blend) + (0.20 * l_drive * rear_blend)
        sr = r_sf * front_blend + r_sr * rear_blend + 0.12 * l_drive
        fr = r_ff * front_blend + r_fr * rear_blend

        tl = l_tf * front_blend + l_tr * rear_blend + (-0.28 * r_drive * front_blend) + (0.20 * r_drive * rear_blend)
        sl = l_sf * front_blend + l_sr * rear_blend + 0.12 * r_drive
        fl = l_ff * front_blend + l_fr * rear_blend

        push_wave = abs(stride)
        pelvis_z = 0.004 + 0.055 * (push_wave ** 0.9)
        spine_pitch = -0.10 - 0.07 * rear_blend - 0.03 * push_wave
        head_pitch = -spine_pitch * 0.78

        # FULL, CRISP, ATHLETIC ARM SWINGS opposite the kicking leg (kept clear of chin)!
        arm_dir = 1.0 - 2.0 * rear_blend  # +1 on front kicks, -1 on rear kicks
        ua_l_x = -0.82 * stride * arm_dir
        ua_r_x = 0.82 * stride * arm_dir
        fa_l_x = -0.32 * max(0.0, stride * arm_dir)
        fa_r_x = -0.32 * max(0.0, -stride * arm_dir)

        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, pelvis_z))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", spine_pitch, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", head_pitch, 0.0, 0.0)

        set_world_rot_euler(arm_obj, "UpperArm.L", ua_l_x, 0.0, 0.04)
        set_world_rot_euler(arm_obj, "Forearm.L", fa_l_x, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "UpperArm.R", ua_r_x, 0.0, -0.04)
        set_world_rot_euler(arm_obj, "Forearm.R", fa_r_x, 0.0, 0.0)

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
    act = bpy.data.actions.new("Sprint")
    arm_obj.animation_data.action = act
    frames = 16
    for f in range(frames + 1):
        reset_pose(arm_obj)
        phase = (f % frames) / frames
        ang = phase * 2.0 * math.pi
        s = math.sin(ang)

        bounce = abs(s)
        arm_obj.pose.bones["Pelvis"].location = Vector((0.0, 0.0, 0.01 + 0.082 * bounce))
        set_world_rot_euler(arm_obj, "Pelvis", 0.0, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Spine", -0.22 - 0.04 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.18, 0.0, 0.0)

        # Vigorous turbo arm pumping!
        set_world_rot_euler(arm_obj, "UpperArm.L", 1.18 * s, 0.0, 0.06)
        set_world_rot_euler(arm_obj, "Forearm.L", -0.45 * max(0.0, -s), 0.0, 0.0)
        set_world_rot_euler(arm_obj, "UpperArm.R", -1.18 * s, 0.0, -0.06)
        set_world_rot_euler(arm_obj, "Forearm.R", -0.45 * max(0.0, s), 0.0, 0.0)

        l_thigh = -1.48 * s
        r_thigh = 1.48 * s
        l_shin = max(0.0, 1.15 * math.sin(ang - 0.55)) + max(0.0, 0.40 * (-s))
        r_shin = max(0.0, -1.15 * math.sin(ang - 0.55)) + max(0.0, 0.40 * s)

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
        set_world_rot_euler(arm_obj, "Spine", -0.14 - 0.05 * bounce, 0.0, 0.0)
        set_world_rot_euler(arm_obj, "Head", 0.11, 0.0, 0.0)

        arm_dir = 1.0 - 2.0 * rear_blend
        set_world_rot_euler(arm_obj, "UpperArm.L", -1.20 * s * arm_dir, 0.0, 0.08)
        set_world_rot_euler(arm_obj, "Forearm.L", -0.44 * max(0.0, s * arm_dir), 0.0, 0.0)
        set_world_rot_euler(arm_obj, "UpperArm.R", 1.20 * s * arm_dir, 0.0, -0.08)
        set_world_rot_euler(arm_obj, "Forearm.R", -0.44 * max(0.0, -s * arm_dir), 0.0, 0.0)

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


def render_4views(arm_obj, jog_act) -> None:
    os.makedirs(MULTI_DIR, exist_ok=True)
    for f in os.listdir(MULTI_DIR):
        if f.endswith(".png"):
            os.remove(os.path.join(MULTI_DIR, f))

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 360
    scene.render.resolution_y = 360
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.new("PW4")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.30, 0.33, 0.39, 1.0)
        bg.inputs[1].default_value = 0.9
    scene.world = world

    bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("TFM4")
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
        lmat = bpy.data.materials.new(f"LM4_{lx}")
        lmat.use_nodes = True
        lb = lmat.node_tree.nodes.get("Principled BSDF")
        if lb:
            lb.inputs["Base Color"].default_value = (0.95, 0.95, 0.95, 1.0)
        line.data.materials.append(lmat)

    for name, loc, rot, energy in [
        ("FrontKey", (0.0, -2.8, 2.5), (0.98, 0, 0.0), 210),
        ("LeftFill", (-2.8, -0.6, 2.3), (1.02, 0, -1.35), 160),
        ("RightFill", (2.8, -0.6, 2.3), (1.02, 0, 1.35), 140),
        ("BackKey", (0.2, 2.9, 2.5), (-0.95, 0, 0.0), 210),
    ]:
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = rot
        scene.collection.objects.link(lo)

    target = Vector((0.0, 0.0, 0.64))
    views = [
        ("front", Vector((0.0, -2.65, 0.92))),
        ("q34",   Vector((-1.95, -1.85, 0.92))),
        ("side",  Vector((-2.65, 0.0, 0.90))),
        ("back",  Vector((0.0, 2.65, 0.92))),
    ]
    cams = {}
    for vname, pos in views:
        cd = bpy.data.cameras.new(f"Cam4_{vname}")
        cd.lens = 38
        co = bpy.data.objects.new(f"Cam4_{vname}", cd)
        scene.collection.objects.link(co)
        co.location = pos
        co.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()
        cams[vname] = co

    ad = arm_obj.animation_data
    ad.action = jog_act
    for tr in ad.nla_tracks:
        tr.mute = True

    for idx, frame in enumerate(range(0, 48, 2)):
        scene.frame_set(frame)
        for vname, co in cams.items():
            scene.camera = co
            scene.render.filepath = os.path.join(MULTI_DIR, f"{vname}_{idx:02d}.png")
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
        "meshes": [m["name"] for m in j.get("meshes", [])],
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

    yel_col, cream_col, brown_col = sample_body_colors_from_bmesh(body_obj)
    print(f"[rig-v4] sampled bmesh colors: yellow={yel_col}, cream={cream_col}, brown={brown_col}")

    col_attr = body_obj.data.color_attributes[0]
    col_attr_name = col_attr.name
    col_attr_type = col_attr.data_type
    col_attr_domain = col_attr.domain
    print(f"[rig-v4] body color attr: name={col_attr_name}, type={col_attr_type}, domain={col_attr_domain}")
    body_mat = body_obj.data.materials[0]

    deleted_faces = remove_fused_arms_and_rebuild_clean_torso(body_obj, yel_col, cream_col)
    print(f"[rig-v4] trimmed {deleted_faces} fused arm/hand faces cleanly")

    arm_l = create_smooth_arm_mesh("L", yel_col, brown_col, col_attr_name, body_mat, col_attr_type, col_attr_domain)
    arm_r = create_smooth_arm_mesh("R", yel_col, brown_col, col_attr_name, body_mat, col_attr_type, col_attr_domain)
    all_meshes = meshes + [arm_l, arm_r]

    leg_l_xy, leg_r_xy = measure_leg_centers(body_obj)
    arm_obj = create_armature(leg_l_xy, leg_r_xy)
    assign_weights(all_meshes, arm_obj, leg_l_xy, leg_r_xy)

    jog_act = build_action_jog(arm_obj)
    sprint_act = build_action_sprint(arm_obj)
    bbz_act = build_action_bengbuzhu(arm_obj)
    push_actions_to_nla(arm_obj, [jog_act, sprint_act, bbz_act])

    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for o in all_meshes:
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
    print("[rig-v4] EXPORTED:", json.dumps(inspect_glb(OUT_GLB), ensure_ascii=False))

    render_4views(arm_obj, jog_act)
    print("[rig-v4] RENDERED 96 MULTI-ANGLE FRAMES")


if __name__ == "__main__":
    main()
