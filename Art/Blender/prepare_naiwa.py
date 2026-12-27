import bpy
import bmesh
import json
import math
import os
import struct
import sys
from mathutils import Matrix, Vector, Euler

PROJECT_ROOT = r"C:\Users\31880\.gemini\antigravity\scratch\naiwa-track-live"
SOURCE_GLB = os.path.join(PROJECT_ROOT, "Art", "Inbox", "naiwa-refined.glb")
MODELS_DIR = os.path.join(PROJECT_ROOT, "public", "models")
PREVIEWS_DIR = os.path.join(PROJECT_ROOT, "Art", "Blender", "previews")

OUT_NAIWA_GLB = os.path.join(MODELS_DIR, "naiwa_base.glb")
OUT_NAIWA_FBX = os.path.join(MODELS_DIR, "naiwa_base.fbx")
OUT_HAT_GLB = os.path.join(MODELS_DIR, "santa_hat.glb")
OUT_EGG_GLB = os.path.join(MODELS_DIR, "naidan_egg.glb")
OUT_STATS_JSON = os.path.join(MODELS_DIR, "stats.json")

TARGET_HEIGHT = 1.40
COPYRIGHT_TEXT = (
    "Learning and practice, non-commercial use only. "
    "Character rights remain with their respective owners."
)

os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(PREVIEWS_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clear_selection():
    bpy.ops.object.select_all(action='DESELECT')


def select_only(objs):
    clear_selection()
    for o in objs:
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]


def world_verts(obj):
    mat = obj.matrix_world
    return [mat @ v.co for v in obj.data.vertices]


def bbox_from_verts(verts):
    mn = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
    mx = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
    return mn, mx


def count_loop_tris(obj):
    me = obj.data
    me.calc_loop_triangles()
    by_mat = {}
    for t in me.loop_triangles:
        m = me.materials[t.material_index].name if t.material_index < len(me.materials) and me.materials[t.material_index] else "None"
        by_mat[m] = by_mat.get(m, 0) + 1
    return len(me.loop_triangles), by_mat


def ensure_vertex_color_material_setup(obj):
    """Ensure color attribute is explicitly connected and active on meshes that use it."""
    me = obj.data
    if me.color_attributes:
        # Ensure active & render color attribute is set
        col_name = me.color_attributes[0].name
        for a in me.color_attributes:
            if a.name == "Color":
                col_name = "Color"
                break
        attr = me.color_attributes[col_name]
        me.color_attributes.active_color = attr
        me.color_attributes.render_color_index = list(me.color_attributes).index(attr)
        for mat in me.materials:
            if not mat or not mat.node_tree:
                continue
            nt = mat.node_tree
            bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if not bsdf:
                continue
            if mat.name in ("Naiwa golden skin", "Olive irises"):
                attr_node = next((n for n in nt.nodes if n.type == 'ATTRIBUTE'), None)
                if attr_node is None:
                    attr_node = nt.nodes.new('ShaderNodeAttribute')
                attr_node.attribute_name = col_name
                # Re-link cleanly to Base Color
                for lk in list(bsdf.inputs['Base Color'].links):
                    nt.links.remove(lk)
                nt.links.new(attr_node.outputs['Color'], bsdf.inputs['Base Color'])
            elif mat.name == "Mouth cavity":
                # Keep the imported dark-brown baseColorFactor multiply node if present
                mix_node = next((n for n in nt.nodes if n.type == 'MIX'), None)
                attr_node = next((n for n in nt.nodes if n.type == 'ATTRIBUTE'), None)
                if attr_node is not None:
                    attr_node.attribute_name = col_name
                if mix_node is not None and attr_node is not None:
                    # Keep Multiply with original dark brown B factor
                    for lk in list(mix_node.inputs['A'].links):
                        nt.links.remove(lk)
                    nt.links.new(attr_node.outputs['Color'], mix_node.inputs['A'])
                    for lk in list(bsdf.inputs['Base Color'].links):
                        nt.links.remove(lk)
                    nt.links.new(mix_node.outputs['Result'], bsdf.inputs['Base Color'])


def parse_glb_report(path):
    with open(path, 'rb') as f:
        magic, version, total_len = struct.unpack('<4sII', f.read(12))
        assert magic == b'glTF', f"Invalid GLB magic: {magic}"
        chunk_len, chunk_type = struct.unpack('<I4s', f.read(8))
        assert chunk_type == b'JSON', f"First chunk not JSON: {chunk_type}"
        gltf = json.loads(f.read(chunk_len).decode('utf-8'))

    accs = gltf.get('accessors', [])
    mats = gltf.get('materials', [])
    nodes = gltf.get('nodes', [])
    meshes = gltf.get('meshes', [])

    mesh_reports = []
    total_tris = 0
    global_min = [float('inf')] * 3
    global_max = [float('-inf')] * 3

    for mi, m in enumerate(meshes):
        m_min = [float('inf')] * 3
        m_max = [float('-inf')] * 3
        m_tris = 0
        prims = []
        for pi, prim in enumerate(m.get('primitives', [])):
            attrs = list(prim.get('attributes', {}).keys())
            pos = accs[prim['attributes']['POSITION']]
            idx = accs[prim['indices']] if 'indices' in prim else None
            tris = (idx['count'] // 3) if idx else (pos['count'] // 3)
            m_tris += tris
            total_tris += tris
            pmin = pos.get('min', [0, 0, 0])
            pmax = pos.get('max', [0, 0, 0])
            for k in range(3):
                m_min[k] = min(m_min[k], pmin[k])
                m_max[k] = max(m_max[k], pmax[k])
                global_min[k] = min(global_min[k], pmin[k])
                global_max[k] = max(global_max[k], pmax[k])
            mat_idx = prim.get('material')
            mat_info = None
            if mat_idx is not None and mat_idx < len(mats):
                mm = mats[mat_idx]
                pbr = mm.get('pbrMetallicRoughness', {})
                mat_info = {
                    'name': mm.get('name'),
                    'baseColorFactor': pbr.get('baseColorFactor'),
                    'metallicFactor': pbr.get('metallicFactor'),
                    'roughnessFactor': pbr.get('roughnessFactor'),
                }
            col_info = None
            if 'COLOR_0' in prim.get('attributes', {}):
                ca = accs[prim['attributes']['COLOR_0']]
                col_info = {
                    'type': ca.get('type'),
                    'componentType': ca.get('componentType'),
                    'normalized': ca.get('normalized', False),
                    'count': ca.get('count'),
                }
            prims.append({
                'primitiveIndex': pi,
                'attrs': attrs,
                'verts': pos['count'],
                'tris': tris,
                'morphTargets': len(prim.get('targets', [])),
                'color0': col_info,
                'material': mat_info,
            })
        center = [(m_min[k] + m_max[k]) * 0.5 for k in range(3)]
        mesh_reports.append({
            'name': m.get('name'),
            'tris': m_tris,
            'min': [round(x, 5) for x in m_min],
            'max': [round(x, 5) for x in m_max],
            'center': [round(x, 5) for x in center],
            'primitives': prims,
        })

    node_reports = []
    for n in nodes:
        node_reports.append({
            'name': n.get('name'),
            'hasMesh': 'mesh' in n,
            'children': n.get('children'),
            'translation': n.get('translation'),
            'rotation': n.get('rotation'),
            'scale': n.get('scale'),
        })

    size = [global_max[k] - global_min[k] for k in range(3)]
    return {
        'file': os.path.basename(path),
        'bytes': os.path.getsize(path),
        'copyright': gltf.get('asset', {}).get('copyright'),
        'generator': gltf.get('asset', {}).get('generator'),
        'totalTris': total_tris,
        'bounds': {
            'min': [round(x, 5) for x in global_min],
            'max': [round(x, 5) for x in global_max],
            'size': [round(x, 5) for x in size],
        },
        'nodes': node_reports,
        'meshes': mesh_reports,
    }


def apply_decimate_preserve(obj, target_ratio):
    select_only([obj])
    if obj.data.shape_keys:
        obj.shape_key_clear()
    mod = obj.modifiers.new(name="Decimate", type='DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = target_ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    # Smooth shading for clean silhouette
    for p in obj.data.polygons:
        p.use_smooth = True


def build_naiwa():
    reset_scene()
    source_report = parse_glb_report(SOURCE_GLB)
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLB)

    mesh_names = ["Naiwa_Body", "Eye.L", "Eye.R", "Pupil.L", "Pupil.R"]
    meshes = [bpy.data.objects[n] for n in mesh_names]
    root_empty = bpy.data.objects.get("Static_Model")

    # Record Static_Model's original rotation before stripping
    orig_root_quat = list(root_empty.rotation_quaternion) if root_empty else None
    print("Original Static_Model quat (w,x,y,z):", orig_root_quat)

    # Clear parent WITHOUT keeping Static_Model's -50.4 deg rotation so meshes return to natural local axes
    for o in meshes:
        o.parent = None
        o.location = (0.0, 0.0, 0.0)
        o.rotation_mode = 'QUATERNION'
        o.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        o.scale = (1.0, 1.0, 1.0)
    if root_empty:
        bpy.data.objects.remove(root_empty, do_unlink=True)
    bpy.context.view_layer.update()

    # Check forward direction and horizontal symmetry of eyes/pupils vs body in Blender space
    # Remember: Blender -Y forward maps to glTF/Three.js +Z forward when export_yup=True!
    body = bpy.data.objects["Naiwa_Body"]
    eye_l = bpy.data.objects["Eye.L"]
    eye_r = bpy.data.objects["Eye.R"]
    pupil_l = bpy.data.objects["Pupil.L"]
    pupil_r = bpy.data.objects["Pupil.R"]

    def obj_mean(o):
        vs = world_verts(o)
        return sum(vs, Vector()) / len(vs)

    el_c = obj_mean(eye_l)
    er_c = obj_mean(eye_r)
    pl_c = obj_mean(pupil_l)
    pr_c = obj_mean(pupil_r)
    body_vs = world_verts(body)
    b_min, b_max = bbox_from_verts(body_vs)
    b_height = b_max.z - b_min.z

    # Check feet symmetry (lowest 6% of height) and head center (top 12% of height)
    feet_vs = [v for v in body_vs if v.z <= b_min.z + 0.06 * b_height]
    head_vs = [v for v in body_vs if v.z >= b_min.z + 0.88 * b_height]
    head_ctr = sum(head_vs, Vector()) / len(head_vs)
    eye_mid = (el_c + er_c + pl_c + pr_c) * 0.25
    fwd_vec = Vector((eye_mid.x - head_ctr.x, eye_mid.y - head_ctr.y, 0.0))
    fwd_angle_from_neg_y = math.atan2(fwd_vec.x, -fwd_vec.y)  # positive means tilted toward +X
    eye_line_angle = math.atan2(el_c.y - er_c.y, er_c.x - el_c.x)  # CCW angle to level eye Y

    print(f"PRE-ALIGN eye_l={el_c}, eye_r={er_c}")
    print(f"PRE-ALIGN pupil_l={pl_c}, pupil_r={pr_c}")
    print(f"PRE-ALIGN head_ctr={head_ctr}, fwd_vec={fwd_vec}")
    print(f"PRE-ALIGN fwd_angle_deg={math.degrees(fwd_angle_from_neg_y):.3f}, eye_line_deg={math.degrees(eye_line_angle):.3f}")
    print(f"PRE-ALIGN feet X range: [{min(v.x for v in feet_vs):.4f}, {max(v.x for v in feet_vs):.4f}]")
    print(f"PRE-ALIGN body X range: [{b_min.x:.4f}, {b_max.x:.4f}]")

    # Apply the tiny yaw alignment derived from the eyes if the face is off -Y by >0.5 deg
    # Wait: check mouth center symmetry too so we don't twist a symmetric mouth unintentionally
    mouth_mat = bpy.data.materials.get("Mouth cavity")
    mouth_idx = list(body.data.materials).index(mouth_mat) if mouth_mat in list(body.data.materials) else -1
    if mouth_idx >= 0:
        mv_idxs = {vi for p in body.data.polygons if p.material_index == mouth_idx for vi in p.vertices}
        mvs = [body.data.vertices[i].co for i in mv_idxs]
        print(f"PRE-ALIGN mouth X:[{min(v.x for v in mvs):.4f}, {max(v.x for v in mvs):.4f}] Y:[{min(v.y for v in mvs):.4f}, {max(v.y for v in mvs):.4f}]")

    # Use eye-line / fwd angle? Wait: let's see what happens if we rotate by eye_line_angle:
    # Actually the prompt requires:
    # "Rotate around Z (Blender up) so the eyes/face point straight toward Blender -Y
    # (and confirm in exported GLB that eyes have Z > 0 while body center Z ≈ 0, and
    # Eye.L / Eye.R are symmetric across X = 0!)"
    # Rotating by eye_line_angle makes Eye.L.y == Eye.R.y AND Pupil.L.y ≈ Pupil.R.y!
    # Wait: check mouth/feet delta is tiny (~0.02m in source = ~0.005m scaled).
    rot_z = eye_line_angle
    # Ensure front actually faces -Y (not +Y)
    test_fwd = Matrix.Rotation(rot_z, 4, 'Z') @ fwd_vec
    if test_fwd.y > 0:
        rot_z += math.pi

    print(f"Applying Z-axis alignment rotation: {math.degrees(rot_z):.3f} deg")
    rot_mat = Matrix.Rotation(rot_z, 4, 'Z')
    for o in meshes:
        o.data.transform(rot_mat)
        o.data.update()

    # Recompute body bounds across ALL meshes after rotation so total character height == 1.40 m
    all_vs = []
    for o in meshes:
        all_vs.extend(world_verts(o))
    all_min, all_max = bbox_from_verts(all_vs)
    cur_height = all_max.z - all_min.z
    scale_factor = TARGET_HEIGHT / cur_height

    # Scale uniformly around world origin, then translate so body bbox horizontal center = (0,0) and minZ = 0
    scale_mat = Matrix.Scale(scale_factor, 4)
    for o in meshes:
        o.data.transform(scale_mat)
        o.data.update()

    body_vs_scaled = world_verts(body)
    sb_min, sb_max = bbox_from_verts(body_vs_scaled)
    all_vs_scaled = [v for o in meshes for v in world_verts(o)]
    sa_min, sa_max = bbox_from_verts(all_vs_scaled)

    offset = Vector((
        -(sb_min.x + sb_max.x) * 0.5,
        -(sb_min.y + sb_max.y) * 0.5,
        -sa_min.z,
    ))
    trans_mat = Matrix.Translation(offset)
    for o in meshes:
        o.data.transform(trans_mat)
        o.data.update()

    bpy.context.view_layer.update()
    print(f"Scale factor={scale_factor:.6f}, offset={tuple(round(x, 5) for x in offset)}")

    # Verify mouth & eyes pre-decimate
    el_c2 = obj_mean(eye_l)
    er_c2 = obj_mean(eye_r)
    print(f"POST-ALIGN Eye.L={tuple(round(x,5) for x in el_c2)} Eye.R={tuple(round(x,5) for x in er_c2)}")

    # Remove shape keys from all meshes first
    for o in meshes:
        if o.data.shape_keys:
            o.shape_key_clear()

    # Smart Decimate:
    # Separate Mouth cavity from Naiwa_Body so mouth keeps crisp 800 tris intact while golden skin decimates cleanly!
    select_only([body])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')

    mouth_mat_idx = list(body.data.materials).index(mouth_mat)
    skin_mat = bpy.data.materials["Naiwa golden skin"]
    for p in body.data.polygons:
        p.select = (p.material_index == mouth_mat_idx)
    select_only([body])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')

    # Find separated mouth object
    separated = [o for o in bpy.context.selected_objects if o != body]
    assert len(separated) == 1, f"Expected 1 separated mouth object, got {len(separated)}"
    mouth_obj = separated[0]
    mouth_obj.name = "Naiwa_Mouth_Temp"
    # Clean unused material slots on separated halves
    for p in body.data.polygons:
        p.material_index = 0
    while len(body.data.materials) > 1:
        body.data.materials.pop(index=1)
    body.data.materials[0] = skin_mat

    for p in mouth_obj.data.polygons:
        p.material_index = 0
    mouth_obj.data.materials.clear()
    mouth_obj.data.materials.append(mouth_mat)

    # Decimate golden skin (~128,002 -> ~9,600 tris)
    apply_decimate_preserve(body, 0.075)
    # Keep mouth at full crisp 800 tris (just ensure smooth shading)
    for p in mouth_obj.data.polygons:
        p.use_smooth = True

    # Rejoin mouth back into Naiwa_Body (material slots + color_attributes intact!)
    select_only([body, mouth_obj])
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    body.name = "Naiwa_Body"
    print("Joined Naiwa_Body mats:", [m.name for m in body.data.materials])
    print("Joined Naiwa_Body color_attrs:", [(a.name, a.domain, a.data_type) for a in body.data.color_attributes])

    # Decimate Eye.L & Eye.R (~6,144 -> ~620 tris each, preserve COLOR_0!)
    apply_decimate_preserve(eye_l, 0.101)
    apply_decimate_preserve(eye_r, 0.101)

    # Decimate Pupil.L & Pupil.R (~1,280 -> ~250 tris each)
    apply_decimate_preserve(pupil_l, 0.195)
    apply_decimate_preserve(pupil_r, 0.195)

    # Clean up any leftover empty UV issues or inactive attributes, ensure material node trees are rock solid
    for o in meshes:
        ensure_vertex_color_material_setup(o)
        o.rotation_mode = 'XYZ'
        o.location = (0, 0, 0)
        o.rotation_euler = (0, 0, 0)
        o.scale = (1, 1, 1)

    # Apply transforms explicitly (already identity, keeps everything clean)
    select_only(meshes)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Measure Blender-space triangle counts & head anchor coordinates for Santa Hat!
    tri_summary = {}
    total_bl_tris = 0
    for o in meshes:
        cnt, by_mat = count_loop_tris(o)
        tri_summary[o.name] = {"total": cnt, "byMaterial": by_mat}
        total_bl_tris += cnt
    print(f"Total Blender tris after Decimate: {total_bl_tris}", tri_summary)

    # Measure crown / top-of-head cross-section (in Blender coords: X right, -Y forward, Z up)
    body_vs_final = world_verts(body)
    fb_min, fb_max = bbox_from_verts(body_vs_final)
    eye_l_min, eye_l_max = bbox_from_verts(world_verts(eye_l))
    eye_r_min, eye_r_max = bbox_from_verts(world_verts(eye_r))
    eye_top_z = max(eye_l_max.z, eye_r_max.z)
    head_top_z = fb_max.z

    # Place hat brim bottom slightly above eye tops so eyes are fully visible & unobstructed!
    brim_bottom_z = eye_top_z + 0.008  # ~1.362 m
    crown_vs = [v for v in body_vs_final if brim_bottom_z - 0.012 <= v.z <= head_top_z]
    crown_x_mid = (min(v.x for v in crown_vs) + max(v.x for v in crown_vs)) * 0.5
    crown_y_mid = (min(v.y for v in crown_vs) + max(v.y for v in crown_vs)) * 0.5
    crown_half_x = (max(v.x for v in crown_vs) - min(v.x for v in crown_vs)) * 0.5
    crown_half_y = (max(v.y for v in crown_vs) - min(v.y for v in crown_vs)) * 0.5

    # Exact slice right at brim level (brim_bottom_z +/- 0.010)
    slice_vs = [v for v in body_vs_final if abs(v.z - brim_bottom_z) <= 0.012]
    slice_rx = (max(v.x for v in slice_vs) - min(v.x for v in slice_vs)) * 0.5
    slice_ry = (max(v.y for v in slice_vs) - min(v.y for v in slice_vs)) * 0.5
    slice_cx = (min(v.x for v in slice_vs) + max(v.x for v in slice_vs)) * 0.5
    slice_cy = (min(v.y for v in slice_vs) + max(v.y for v in slice_vs)) * 0.5

    # Also measure feet contact width/depth (lowest 0.04m)
    feet_vs_f = [v for v in body_vs_final if v.z <= 0.04]
    feet_x_span = (round(min(v.x for v in feet_vs_f), 4), round(max(v.x for v in feet_vs_f), 4))
    feet_y_span = (round(min(v.y for v in feet_vs_f), 4), round(max(v.y for v in feet_vs_f), 4))

    # Convert Blender (x, y, z) -> glTF/Three.js (x, z, -y)
    head_anchor_bl = Vector((slice_cx, slice_cy, brim_bottom_z))
    head_anchor_gltf = [round(slice_cx, 4), round(brim_bottom_z, 4), round(-slice_cy, 4)]
    head_info = {
        "eyeTopY": round(eye_top_z, 4),
        "headTopY": round(head_top_z, 4),
        "headAnchorY": round(brim_bottom_z, 4),
        "headAnchor": {
            "x": head_anchor_gltf[0],
            "y": head_anchor_gltf[1],
            "z": head_anchor_gltf[2],
        },
        "headCrownRadiusX": round(slice_rx, 4),
        "headCrownRadiusZ": round(slice_ry, 4),
        "crownSpanX": round(crown_half_x * 2, 4),
        "crownSpanZ": round(crown_half_y * 2, 4),
        "feetSpanX": feet_x_span,
        "feetSpanZ": [round(-feet_y_span[1], 4), round(-feet_y_span[0], 4)],
    }
    print("HEAD INFO (glTF/Three.js Y-up):", json.dumps(head_info, indent=2))

    # Note: Verify export_vertex_color='MATERIAL' vs 'ACTIVE'.
    # Since Naiwa_Body has Attribute('Color')->Base Color on skin and Mouth cavity has Mix(Attribute, dark),
    # let's test export_vertex_color='MATERIAL' first, and verify COLOR_0 exists on exported GLB!
    select_only(meshes)
    bpy.ops.export_scene.gltf(
        filepath=OUT_NAIWA_GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_vertex_color='MATERIAL',
        export_all_vertex_colors=True,
        export_active_vertex_color_when_no_material=True,
        export_copyright=COPYRIGHT_TEXT,
        export_morph=False,
        export_animations=False,
    )

    # Export FBX for future Unity reuse (standard Unity Y-Up / -Z Forward)
    select_only(meshes)
    bpy.ops.export_scene.fbx(
        filepath=OUT_NAIWA_FBX,
        use_selection=True,
        global_scale=1.0,
        apply_unit_scale=True,
        apply_scale_options='FBX_SCALE_ALL',
        bake_space_transform=True,
        use_mesh_modifiers=True,
        mesh_smooth_type='FACE',
        colors_type='SRGB',
        prioritize_active_color=True,
        axis_forward='-Z',
        axis_up='Y',
        bake_anim=False,
    )

    exported_report = parse_glb_report(OUT_NAIWA_GLB)
    # Double-check COLOR_0 exists on body & eyes; if not, re-export with ACTIVE
    has_color0 = all(
        any('COLOR_0' in p['attrs'] for p in m['primitives'])
        for m in exported_report['meshes']
        if m['name'] in ('Naiwa_Body', 'Eye.L', 'Eye.R')
    )
    if not has_color0:
        print("WARNING: COLOR_0 missing with export_vertex_color='MATERIAL', retrying with 'ACTIVE'")
        select_only(meshes)
        bpy.ops.export_scene.gltf(
            filepath=OUT_NAIWA_GLB,
            export_format='GLB',
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_materials='EXPORT',
            export_vertex_color='ACTIVE',
            export_all_vertex_colors=True,
            export_active_vertex_color_when_no_material=True,
            export_copyright=COPYRIGHT_TEXT,
            export_morph=False,
            export_animations=False,
        )
        exported_report = parse_glb_report(OUT_NAIWA_GLB)

    # Validate GLB constraints
    mesh_map = {m['name']: m for m in exported_report['meshes']}
    assert 10500 <= exported_report['totalTris'] <= 13500, (
        f"Tri count {exported_report['totalTris']} outside [10500, 13500]"
    )
    el_g = mesh_map['Eye.L']['center']
    er_g = mesh_map['Eye.R']['center']
    pl_g = mesh_map['Pupil.L']['center']
    pr_g = mesh_map['Pupil.R']['center']
    body_g = mesh_map['Naiwa_Body']['center']

    eye_check = {
        "eyeL_center": el_g,
        "eyeR_center": er_g,
        "pupilL_center": pl_g,
        "pupilR_center": pr_g,
        "body_center": body_g,
        "eyeSymmetryErrorX": round(abs(el_g[0] + er_g[0]), 5),
        "eyeLevelErrorZ": round(abs(el_g[2] - er_g[2]), 5),
        "facingPlusZ": (el_g[2] > body_g[2] + 0.1 and er_g[2] > body_g[2] + 0.1),
    }
    print("EYE FORWARD CHECK (glTF):", json.dumps(eye_check, indent=2))
    assert eye_check["facingPlusZ"], "Eyes are NOT facing +Z in exported GLB!"
    assert eye_check["eyeSymmetryErrorX"] < 0.03, f"Eye X asymmetry too high: {eye_check['eyeSymmetryErrorX']}"

    # Save blender scene with just naiwa_base for later rendering reuse
    naiwa_blend = os.path.join(PROJECT_ROOT, "Art", "Blender", "naiwa_base.blend")
    bpy.ops.wm.save_as_mainfile(filepath=naiwa_blend)

    return {
        "source": source_report,
        "exported": exported_report,
        "originalRootQuat_wxyz": [round(x, 6) for x in orig_root_quat] if orig_root_quat else None,
        "appliedYawCorrectionDeg": round(math.degrees(rot_z), 3),
        "scaleFactor": round(scale_factor, 6),
        "translationOffset_blender": [round(x, 5) for x in offset],
        "blenderTris": tri_summary,
        "eyeForwardCheck": eye_check,
        "headInfo": head_info,
        "fbxBytes": os.path.getsize(OUT_NAIWA_FBX),
    }


def make_pbr_mat(name, base_color, roughness=0.6, metallic=0.0, sheen=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = sheen
    return mat


def build_santa_hat(head_info):
    """
    Create cute curved red velvet Santa hat tilting gently backward (+Y in Blender, -Z in glTF)
    and slightly right (+X). Origin strictly at bottom center of fluffy white brim (0, 0, 0).
    Target < 2,000 tris.
    """
    reset_scene()

    # Size snugly to the frog's rounded crown measured above eye tops
    rx = head_info["headCrownRadiusX"]  # ~0.115 m
    ry = head_info["headCrownRadiusZ"]  # ~0.115 m
    # Slightly elliptical ring matching head proportions (with snug overhang)
    major_rx = rx * 1.04 + 0.008
    major_ry = ry * 1.00 + 0.008
    tube_r = 0.030  # fluffy brim thickness -> bottom of brim touches z=0

    # 1. Fluffy white brim ring (center Z = tube_r so bottom rests cleanly at z = 0)
    brim_segs = 28
    tube_segs = 12
    bm = bmesh.new()
    rings = []
    for i in range(brim_segs):
        theta = (i / brim_segs) * math.tau
        # Subtle organic puff wave around the brim
        puff = 1.0 + 0.06 * math.sin(theta * 7.0) + 0.04 * math.cos(theta * 5.0 + 0.6)
        cx = math.cos(theta) * major_rx
        cy = math.sin(theta) * major_ry
        nx = math.cos(theta)
        ny = math.sin(theta)
        ring = []
        for j in range(tube_segs):
            phi = (j / tube_segs) * math.tau
            r_local = tube_r * puff * (1.0 + 0.05 * math.sin(phi * 3.0 + theta * 4.0))
            px = cx + nx * math.cos(phi) * r_local
            py = cy + ny * math.cos(phi) * r_local
            pz = tube_r + math.sin(phi) * (tube_r * 0.96) * puff
            ring.append(bm.verts.new((px, py, max(0.0, pz))))
        rings.append(ring)
    for i in range(brim_segs):
        ni = (i + 1) % brim_segs
        for j in range(tube_segs):
            nj = (j + 1) % tube_segs
            bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))

    brim_mesh = bpy.data.meshes.new("SantaHat_Brim")
    bm.to_mesh(brim_mesh)
    bm.free()
    for p in brim_mesh.polygons:
        p.use_smooth = True
    brim_obj = bpy.data.objects.new("SantaHat_Brim", brim_mesh)
    bpy.context.collection.objects.link(brim_obj)
    mat_white = make_pbr_mat("Santa_Fluffy_White", (0.94, 0.93, 0.90), roughness=0.92, sheen=0.45)
    brim_obj.data.materials.append(mat_white)

    # 2. Curved red velvet cone hat tilting gently backward (+Y in Blender = -Z glTF) & slightly right (+X)
    cone_rings = 14
    cone_segs = 24
    bm = bmesh.new()
    cone_loops = []
    # Base seated neatly inside the white brim ring
    base_rx = major_rx * 0.92
    base_ry = major_ry * 0.92
    for ri in range(cone_rings):
        t = ri / (cone_rings - 1)  # 0 at brim, 1 at tip
        # Graceful droop curve: rises upright, then curves gently backward (+Y) and slightly to side (+X)
        height = 0.255 * math.sin(t * math.pi * 0.62) + 0.04
        bend_y = 0.165 * (t ** 1.85)  # tilts backward (+Y in Blender -> -Z in glTF)
        bend_x = 0.068 * (t ** 1.75)  # tilts gently right (+X)
        # Drop slightly at the very tip for a cozy slouch
        droop_z = -0.055 * (max(0.0, t - 0.55) / 0.45) ** 2.0
        center = Vector((bend_x, bend_y, height + droop_z))

        # Approximate tangent along curve for clean perpendicular ring orientation
        t_next = min(1.0, t + 0.02)
        h_n = 0.255 * math.sin(t_next * math.pi * 0.62) + 0.04
        by_n = 0.165 * (t_next ** 1.85)
        bx_n = 0.068 * (t_next ** 1.75)
        dz_n = -0.055 * (max(0.0, t_next - 0.55) / 0.45) ** 2.0
        tangent = (Vector((bx_n, by_n, h_n + dz_n)) - center).normalized()
        if t > 0.98:
            t_prev = t - 0.03
            h_p = 0.255 * math.sin(t_prev * math.pi * 0.62) + 0.04
            by_p = 0.165 * (t_prev ** 1.85)
            bx_p = 0.068 * (t_prev ** 1.75)
            dz_p = -0.055 * (max(0.0, t_prev - 0.55) / 0.45) ** 2.0
            tangent = (center - Vector((bx_p, by_p, h_p + dz_p))).normalized()

        # Blend orientation frame cleanly from upright Z at base to tangent frame
        up_blend = Vector((0, 0, 1)).lerp(tangent, min(1.0, t * 1.15)).normalized()
        ref = Vector((1, 0, 0))
        side_y = up_blend.cross(ref).normalized()
        side_x = side_y.cross(up_blend).normalized()

        rad_factor = max(0.03, (1.0 - t) ** 0.88)
        rx_t = base_rx * rad_factor
        ry_t = base_ry * rad_factor
        # Soft fabric fold ripple halfway up
        fold = 1.0 + 0.04 * math.sin(t * math.pi * 2.5)
        loop = []
        for si in range(cone_segs):
            a = (si / cone_segs) * math.tau
            pt = center + side_x * (math.cos(a) * rx_t * fold) + side_y * (math.sin(a) * ry_t * fold)
            loop.append(bm.verts.new(pt))
        cone_loops.append(loop)

    tip_pos = Vector((0.068, 0.165, 0.255 * math.sin(math.pi * 0.62) + 0.04 - 0.055))
    tip_vert = bm.verts.new(tip_pos)
    for ri in range(cone_rings - 1):
        for si in range(cone_segs):
            ns = (si + 1) % cone_segs
            bm.faces.new((cone_loops[ri][si], cone_loops[ri][ns], cone_loops[ri + 1][ns], cone_loops[ri + 1][si]))
    for si in range(cone_segs):
        ns = (si + 1) % cone_segs
        bm.faces.new((cone_loops[-1][si], cone_loops[-1][ns], tip_vert))

    cone_mesh = bpy.data.meshes.new("SantaHat_Cone")
    bm.to_mesh(cone_mesh)
    bm.free()
    for p in cone_mesh.polygons:
        p.use_smooth = True
    cone_obj = bpy.data.objects.new("SantaHat_Cone", cone_mesh)
    bpy.context.collection.objects.link(cone_obj)
    mat_red = make_pbr_mat("Santa_Velvet_Red", (0.56, 0.014, 0.018), roughness=0.80, sheen=0.55)
    cone_obj.data.materials.append(mat_red)

    # 3. Fluffy white pom-pom ball at tip
    pom_r = 0.036
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=pom_r, location=tip_pos + Vector((0.008, 0.015, -0.012)))
    pom_obj = bpy.context.active_object
    pom_obj.name = "SantaHat_PomPom"
    # Tiny organic fluff displacement
    for v in pom_obj.data.vertices:
        d = 1.0 + 0.06 * math.sin(v.co.x * 90) * math.cos(v.co.y * 90)
        v.co *= d
    for p in pom_obj.data.polygons:
        p.use_smooth = True
    pom_obj.data.materials.append(mat_white)

    # Join all hat parts into single clean mesh with origin precisely at bottom center of brim (0, 0, 0)
    hat_parts = [brim_obj, cone_obj, pom_obj]
    select_only(hat_parts)
    bpy.context.view_layer.objects.active = brim_obj
    bpy.ops.object.join()
    hat_obj = bpy.context.active_object
    # Rename mesh datablock cleanly and guarantee min Z = 0.000 exactly and origin at (0, 0, 0)
    hat_obj.name = "Santa_Hat"
    hat_obj.data.name = "Santa_Hat"

    # Guarantee min Z = 0.000 exactly and origin at (0, 0, 0)
    min_z = min(v.co.z for v in hat_obj.data.vertices)
    if abs(min_z) > 1e-6:
        hat_obj.data.transform(Matrix.Translation((0, 0, -min_z)))
        hat_obj.data.update()
    hat_obj.location = (0, 0, 0)
    hat_obj.rotation_euler = (0, 0, 0)
    hat_obj.scale = (1, 1, 1)

    select_only([hat_obj])
    bpy.ops.export_scene.gltf(
        filepath=OUT_HAT_GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
        export_morph=False,
        export_animations=False,
    )

    rep = parse_glb_report(OUT_HAT_GLB)
    assert rep['totalTris'] < 2000, f"Santa hat too dense: {rep['totalTris']} tris"
    print(f"Santa hat exported: {rep['totalTris']} tris, bounds={rep['bounds']}")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(PROJECT_ROOT, "Art", "Blender", "santa_hat.blend"))
    return rep


def build_naidan_egg():
    """
    Create cute plump yellow egg (奶蛋), height 0.42 m, slightly narrower top than bottom,
    cute black eyes + tiny orange beak/mouth curve on front (-Y Blender / +Z glTF).
    Origin at exact geometric center (0, 0, 0) for natural rolling/bouncing physics!
    Target < 600 tris.
    """
    reset_scene()

    egg_height = 0.42
    egg_half_h = egg_height * 0.5  # 0.21
    egg_max_r = 0.158

    # 1. Egg shell body (16 x 12 UV sphere -> ~352 tris)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=1.0, location=(0, 0, 0))
    shell = bpy.context.active_object
    shell.name = "Egg_Body"

    for v in shell.data.vertices:
        z_norm = v.co.z  # [-1, +1]
        # Classic plump egg silhouette: wider near bottom (z_norm ~ -0.3), slightly narrower near top
        taper = 1.0 - 0.19 * z_norm - 0.04 * (z_norm ** 2)
        v.co.x *= egg_max_r * taper
        v.co.y *= egg_max_r * taper
        v.co.z *= egg_half_h

    for p in shell.data.polygons:
        p.use_smooth = True
    mat_egg = make_pbr_mat("Naidan_Yellow", (0.95, 0.70, 0.09), roughness=0.45, sheen=0.12)
    shell.data.materials.append(mat_egg)

    # Helper to compute exact front egg surface Y at given (x, z)
    def egg_front_y(x, z):
        zn = max(-0.999, min(0.999, z / egg_half_h))
        r_ring = egg_max_r * (1.0 - 0.19 * zn - 0.04 * (zn ** 2)) * math.sqrt(max(0.0, 1.0 - zn * zn))
        y_sq = max(0.0, r_ring * r_ring - x * x)
        return -math.sqrt(y_sq)

    # 2. Cute black bead eyes (subdiv-2 icospheres = 80 tris each -> 160 tris, ultra-round!)
    mat_eye = make_pbr_mat("Naidan_Eye_Black", (0.012, 0.012, 0.016), roughness=0.14)
    eye_objs = []
    for side, sx in (("L", -0.052), ("R", 0.052)):
        ez = 0.036
        ey = egg_front_y(sx, ez)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.0185, location=(sx, ey - 0.004, ez))
        eo = bpy.context.active_object
        eo.name = f"Egg_Eye_{side}"
        # Slightly flatten against shell & tilt slightly outward for cuteness
        eo.scale = (0.95, 0.58, 1.15)
        bpy.ops.object.transform_apply(scale=True)
        for p in eo.data.polygons:
            p.use_smooth = True
        eo.data.materials.append(mat_eye)
        eye_objs.append(eo)

    # 3. Tiny orange cute curved beak/smile (low-poly arc tube -> ~48 tris)
    bm = bmesh.new()
    segs = 7
    ring_n = 4
    arc_rings = []
    for i in range(segs):
        t = i / (segs - 1)  # 0..1 left to right
        x = (t - 0.5) * 0.058
        # Cute little 'u' smile curve dipping down slightly in the middle
        z = -0.016 - 0.012 * (1.0 - (2.0 * t - 1.0) ** 2)
        y = egg_front_y(x, z) - 0.005
        # Thicker in middle, tapered at ends
        rr = 0.0065 + 0.0065 * math.sin(t * math.pi)
        ring = []
        for j in range(ring_n):
            phi = (j / ring_n) * math.tau
            px = x
            py = y - math.cos(phi) * rr * 0.75
            pz = z + math.sin(phi) * rr
            ring.append(bm.verts.new((px, py, pz)))
        arc_rings.append(ring)
    for i in range(segs - 1):
        for j in range(ring_n):
            nj = (j + 1) % ring_n
            bm.faces.new((arc_rings[i][j], arc_rings[i + 1][j], arc_rings[i + 1][nj], arc_rings[i][nj]))
    # Cap both ends
    bm.faces.new(list(reversed(arc_rings[0])))
    bm.faces.new(arc_rings[-1])
    beak_mesh = bpy.data.meshes.new("Egg_Beak")
    bm.to_mesh(beak_mesh)
    bm.free()
    for p in beak_mesh.polygons:
        p.use_smooth = True
    beak_obj = bpy.data.objects.new("Egg_Beak", beak_mesh)
    bpy.context.collection.objects.link(beak_obj)
    mat_beak = make_pbr_mat("Naidan_Beak_Orange", (0.96, 0.40, 0.06), roughness=0.38)
    beak_obj.data.materials.append(mat_beak)

    # Join into single mesh; keep geometric origin strictly centered at (0, 0, 0) (of shell!)
    parts = [shell] + eye_objs + [beak_obj]
    select_only(parts)
    bpy.context.view_layer.objects.active = shell
    bpy.ops.object.join()
    egg_obj = bpy.context.active_object
    egg_obj.name = "Naidan_Egg"
    egg_obj.data.name = "Naidan_Egg"

    # Re-center Z exactly so minZ = -0.21, maxZ = +0.21 (origin at exact shell geometric center)
    vs = [v.co for v in egg_obj.data.vertices]
    cx = (min(v.x for v in vs) + max(v.x for v in vs)) * 0.5
    cz = (min(v.z for v in vs) + max(v.z for v in vs)) * 0.5
    egg_obj.data.transform(Matrix.Translation((-cx, 0.0, -cz)))
    egg_obj.data.update()
    egg_obj.location = (0, 0, 0)
    egg_obj.rotation_euler = (0, 0, 0)
    egg_obj.scale = (1, 1, 1)

    select_only([egg_obj])
    bpy.ops.export_scene.gltf(
        filepath=OUT_EGG_GLB,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
        export_morph=False,
        export_animations=False,
    )

    rep = parse_glb_report(OUT_EGG_GLB)
    assert rep['totalTris'] < 600, f"Naidan egg too dense: {rep['totalTris']} tris"
    print(f"Naidan egg exported: {rep['totalTris']} tris, bounds={rep['bounds']}")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(PROJECT_ROOT, "Art", "Blender", "naidan_egg.blend"))
    return rep


def setup_preview_studio(size=720, bg_color=(0.90, 0.92, 0.95, 1.0)):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX' if 'AgX' in [e.identifier for e in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0

    # Clean neutral gray studio background so vertex colors, cream belly, and white brim pop cleanly
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs['Color'].default_value = (0.76, 0.79, 0.84, 1.0)
        bg.inputs['Strength'].default_value = 0.32

    # Balanced 3-point studio light rig (avoiding clipped whites)
    def add_area_light(name, loc, target, energy, color, size_l):
        ld = bpy.data.lights.new(name, type='AREA')
        ld.energy = energy
        ld.color = color
        ld.size = size_l
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        direction = Vector(target) - Vector(loc)
        lo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo)

    add_area_light("KeyLight", (-2.2, -3.2, 2.8), (0, 0, 0.7), 62, (1.0, 0.98, 0.94), 2.5)
    add_area_light("FillLight", (2.8, -2.0, 1.6), (0, 0, 0.7), 26, (0.90, 0.95, 1.0), 3.0)
    add_area_light("RimLight", (0.8, 3.2, 2.5), (0, 0, 0.7), 44, (1.0, 0.99, 0.96), 2.5)


def add_ground_grid(z=0.0, half_extent=1.2):
    # Matte slate-gray ground plane + crisp dark line grid so feet contact at Z=0 is unmistakable
    bpy.ops.mesh.primitive_plane_add(size=half_extent * 2.6, location=(0, 0, z - 0.001))
    plane = bpy.context.active_object
    plane.name = "Preview_Ground"
    mat_g = make_pbr_mat("Preview_Ground_Mat", (0.58, 0.62, 0.68), roughness=0.95)
    plane.data.materials.append(mat_g)

    # Grid lines using thin flat ribbons
    bm = bmesh.new()
    step = 0.20
    w = 0.005
    n_steps = int(half_extent / step)
    for i in range(-n_steps, n_steps + 1):
        c = i * step
        # Line parallel to X
        bm.faces.new([
            bm.verts.new((-half_extent, c - w, z + 0.0005)),
            bm.verts.new((half_extent, c - w, z + 0.0005)),
            bm.verts.new((half_extent, c + w, z + 0.0005)),
            bm.verts.new((-half_extent, c + w, z + 0.0005)),
        ])
        # Line parallel to Y
        bm.faces.new([
            bm.verts.new((c - w, -half_extent, z + 0.0005)),
            bm.verts.new((c + w, -half_extent, z + 0.0005)),
            bm.verts.new((c + w, half_extent, z + 0.0005)),
            bm.verts.new((c - w, half_extent, z + 0.0005)),
        ])
    gme = bpy.data.meshes.new("Preview_GridLines")
    bm.to_mesh(gme)
    bm.free()
    go = bpy.data.objects.new("Preview_GridLines", gme)
    bpy.context.collection.objects.link(go)
    mat_line = make_pbr_mat("Preview_Grid_Mat", (0.20, 0.24, 0.30), roughness=0.95)
    go.data.materials.append(mat_line)


def render_from_camera(filepath, cam_loc, target, lens=45.0):
    cd = bpy.data.cameras.new("Cam")
    cd.lens = lens
    co = bpy.data.objects.new("Cam", cd)
    co.location = cam_loc
    direction = Vector(target) - Vector(cam_loc)
    co.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(co)
    bpy.context.scene.camera = co
    bpy.context.scene.render.filepath = filepath
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(co, do_unlink=True)
    bpy.data.cameras.remove(cd)


def render_all_previews(head_info):
    # 1. Load exported naiwa_base.glb (so we verify the ACTUAL exported GLB, not the .blend!)
    reset_scene()
    setup_preview_studio(size=720)
    add_ground_grid(z=0.0, half_extent=1.0)
    bpy.ops.import_scene.gltf(filepath=OUT_NAIWA_GLB)

    # Render bare front.png (straight from Blender -Y looking at +Y, slightly elevated)
    render_from_camera(
        os.path.join(PREVIEWS_DIR, "front.png"),
        cam_loc=(0.0, -3.15, 0.78),
        target=(0.0, 0.0, 0.74),
        lens=48.0,
    )

    # Now import santa_hat.glb and position at headAnchor (in Blender coords: x, -z_gltf, y_gltf)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=OUT_HAT_GLB)
    hat_objs = [o for o in bpy.data.objects if o not in before]
    ha = head_info["headAnchor"]
    hat_pos_bl = Vector((ha["x"], -ha["z"], ha["y"]))
    for ho in hat_objs:
        if ho.parent is None:
            ho.location = hat_pos_bl

    render_from_camera(
        os.path.join(PREVIEWS_DIR, "front_with_hat.png"),
        cam_loc=(0.0, -3.35, 0.90),
        target=(0.0, 0.0, 0.84),
        lens=48.0,
    )
    render_from_camera(
        os.path.join(PREVIEWS_DIR, "side.png"),
        cam_loc=(3.35, 0.0, 0.88),
        target=(0.0, 0.0, 0.84),
        lens=48.0,
    )
    render_from_camera(
        os.path.join(PREVIEWS_DIR, "back.png"),
        cam_loc=(0.0, 3.35, 0.88),
        target=(0.0, 0.0, 0.84),
        lens=48.0,
    )

    # 2. Load exported naidan_egg.glb and render egg_preview.png
    reset_scene()
    setup_preview_studio(size=720)
    add_ground_grid(z=-0.21, half_extent=0.6)
    bpy.ops.import_scene.gltf(filepath=OUT_EGG_GLB)
    render_from_camera(
        os.path.join(PREVIEWS_DIR, "egg_preview.png"),
        cam_loc=(-0.45, -1.05, 0.14),
        target=(0.0, 0.0, 0.0),
        lens=52.0,
    )


def main():
    print("=== Step 1: Processing naiwa-refined.glb ===")
    naiwa_stats = build_naiwa()

    print("=== Step 2: Building santa_hat.glb ===")
    hat_stats = build_santa_hat(naiwa_stats["headInfo"])

    print("=== Step 3: Building naidan_egg.glb ===")
    egg_stats = build_naidan_egg()

    # Compute exact egg radius/height stats
    eb = egg_stats["bounds"]
    egg_summary = {
        "height": eb["size"][1],
        "widthX": eb["size"][0],
        "depthZ": eb["size"][2],
        "approxRadiusXZ": round(max(eb["size"][0], eb["size"][2]) * 0.5, 4),
        "originCentered": abs(eb["min"][1] + eb["max"][1]) < 0.01,
    }

    stats = {
        "sourceModel": "Art/Inbox/naiwa-refined.glb (gyz6666/naiwa-static-model)",
        "licenseNote": COPYRIGHT_TEXT,
        "naiwa": naiwa_stats,
        "santaHat": hat_stats,
        "naidanEgg": {
            "report": egg_stats,
            "dimensions": egg_summary,
        },
        "headAnchorY": naiwa_stats["headInfo"]["headAnchorY"],
        "headAnchor": naiwa_stats["headInfo"]["headAnchor"],
    }
    with open(OUT_STATS_JSON, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
    print(f"Wrote stats to {OUT_STATS_JSON}")

    print("=== Step 4: Rendering verification previews ===")
    render_all_previews(naiwa_stats["headInfo"])
    print("=== ALL DONE ===")


if __name__ == "__main__":
    main()
