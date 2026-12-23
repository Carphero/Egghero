"""Reusable Blender 5.x script to inspect, weld, smooth oversized facets, matte-clay tune, and export Hunyuan3D GLB assets.

Usage:
  blender --background --python tools/process_glb_character.py -- <input.glb> <output.glb> [--height 1.8] [--max-tris 55000] [--yaw-deg 0]
"""

import math
import sys
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector


def parse_args():
    argv = sys.argv
    if "--" not in argv:
        raise SystemExit("Missing arguments after --")
    args = argv[argv.index("--") + 1 :]
    if len(args) < 2:
        raise SystemExit("Usage: <input.glb> <output.glb> [--height 1.8] [--max-tris 55000] [--yaw-deg 0]")
    opts = {
        "input": Path(args[0]).resolve(),
        "output": Path(args[1]).resolve(),
        "height": 1.8,
        "max_tris": 55000,
        "yaw_deg": 0.0,
    }
    i = 2
    while i < len(args):
        if args[i] == "--height" and i + 1 < len(args):
            opts["height"] = float(args[i + 1])
            i += 2
        elif args[i] == "--max-tris" and i + 1 < len(args):
            opts["max_tris"] = int(args[i + 1])
            i += 2
        elif args[i] == "--yaw-deg" and i + 1 < len(args):
            opts["yaw_deg"] = float(args[i + 1])
            i += 2
        else:
            i += 1
    return opts


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def world_bounds(meshes):
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in meshes:
        for corner in obj.bound_box:
            w = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, w.x)
            min_v.y = min(min_v.y, w.y)
            min_v.z = min(min_v.z, w.z)
            max_v.x = max(max_v.x, w.x)
            max_v.y = max(max_v.y, w.y)
            max_v.z = max(max_v.z, w.z)
    return min_v, max_v


def tune_matte_clay_materials(meshes):
    seen = set()
    for obj in meshes:
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or mat.name in seen or not mat.node_tree:
                continue
            seen.add(mat.name)
            nt = mat.node_tree
            bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if not bsdf:
                continue
            if "Metallic" in bsdf.inputs:
                for link in list(bsdf.inputs["Metallic"].links):
                    nt.links.remove(link)
                bsdf.inputs["Metallic"].default_value = 0.0
            if "Roughness" in bsdf.inputs:
                r_inp = bsdf.inputs["Roughness"]
                if r_inp.is_linked:
                    src_socket = r_inp.links[0].from_socket
                    nt.links.remove(r_inp.links[0])
                    mr = nt.nodes.new("ShaderNodeMapRange")
                    mr.clamp = True
                    mr.inputs["From Min"].default_value = 0.0
                    mr.inputs["From Max"].default_value = 1.0
                    mr.inputs["To Min"].default_value = 0.85
                    mr.inputs["To Max"].default_value = 0.98
                    nt.links.new(src_socket, mr.inputs["Value"])
                    nt.links.new(mr.outputs["Result"], r_inp)
                else:
                    r_inp.default_value = max(0.88, r_inp.default_value)
            if "Specular IOR Level" in bsdf.inputs:
                bsdf.inputs["Specular IOR Level"].default_value = 0.14
            print(f"[MAT] Tuned matte clay: {mat.name}")


def clean_and_smooth_mesh(obj):
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # 1. Clear imported split custom normals so smooth vertex shading truly works
    if hasattr(obj.data, "has_custom_normals") and obj.data.has_custom_normals:
        try:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception:
            pass

    # 2. Weld duplicate unwelded vertices in Edit Mode (preserves UV islands!)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-4)
    bpy.ops.mesh.normals_make_consistent(inside=False)

    # 3. Delete tiny disconnected floating stray specks (keep largest connected island(s) >= 2% of verts)
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    visited = set()
    islands = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp = []
        stack = [v]
        visited.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                nxt = e.other_vert(cur)
                if nxt.index not in visited:
                    visited.add(nxt.index)
                    stack.append(nxt)
        islands.append(comp)
    islands.sort(key=len, reverse=True)
    if len(islands) > 1:
        main_size = len(islands[0])
        to_delete = [v for comp in islands[1:] if len(comp) < max(80, int(main_size * 0.015)) for v in comp]
        if to_delete:
            print(f"[CLEAN] Removed {len(to_delete)} stray floating verts across {len(islands) - 1} micro-islands")
            bmesh.ops.delete(bm, geom=to_delete, context="VERTS")
            bmesh.update_edit_mesh(obj.data)

    # 4. Select ONLY oversized flat triangles (e.g. coarse beret/cheek facets) and smooth-subdivide them!
    bm = bmesh.from_edit_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    areas = sorted(f.calc_area() for f in bm.faces)
    if areas:
        p95 = areas[int(len(areas) * 0.95)]
        thresh = max(p95 * 2.2, 0.00035)
        bpy.ops.mesh.select_all(action="DESELECT")
        coarse_count = 0
        for f in bm.faces:
            if f.calc_area() >= thresh:
                f.select = True
                coarse_count += 1
        bmesh.update_edit_mesh(obj.data)
        if coarse_count > 0:
            print(f"[SUBDIV-COARSE] Smoothing {coarse_count} oversized flat faces (area >= {thresh:.5f})")
            bpy.ops.mesh.subdivide(number_cuts=2, smoothness=0.62)

    # 5. Recalculate smooth outward normals WITHOUT sliding vertices across UV seams (keeps eyes/mouth razor sharp!)
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    # 6. Apply smooth shading across all polygons (Blender 4/5 safe)
    if obj.data.polygons:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()


def main():
    opts = parse_args()
    clear_scene()
    print(f"[IMPORT] {opts['input']}")
    bpy.ops.import_scene.gltf(filepath=str(opts["input"]))

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise SystemExit("No meshes found in GLB!")

    before_verts = sum(len(o.data.vertices) for o in meshes)
    before_polys = sum(len(o.data.polygons) for o in meshes)
    print(f"[BEFORE] meshes={len(meshes)} verts={before_verts} polys={before_polys}")

    for obj in meshes:
        clean_and_smooth_mesh(obj)

    # Normalize scale, center X/Y, ground feet at Z=0
    root = bpy.data.objects.new("CharacterRoot", None)
    bpy.context.collection.objects.link(root)
    top_level = [o for o in bpy.context.scene.objects if o is not root and o.parent is None]
    for o in top_level:
        o.parent = root

    if abs(opts["yaw_deg"]) > 1e-4:
        root.rotation_euler.z = math.radians(opts["yaw_deg"])
        bpy.context.view_layer.update()

    min_v, max_v = world_bounds(meshes)
    size = max_v - min_v
    scale = opts["height"] / max(size.z, 1e-4)
    root.scale = (scale, scale, scale)
    bpy.context.view_layer.update()

    min_v, max_v = world_bounds(meshes)
    cx = (min_v.x + max_v.x) * 0.5
    cy = (min_v.y + max_v.y) * 0.5
    root.location.x -= cx
    root.location.y -= cy
    root.location.z -= min_v.z
    bpy.context.view_layer.update()

    # Optional gentle decimate ONLY if well above max_tris (preserve smooth curvature via planar/collapse balance)
    after_clean_polys = sum(len(o.data.polygons) for o in meshes)
    if after_clean_polys > opts["max_tris"]:
        ratio = max(0.35, opts["max_tris"] / float(after_clean_polys))
        print(f"[DECIMATE] ratio={ratio:.3f} from {after_clean_polys} -> ~{opts['max_tris']}")
        for obj in meshes:
            bpy.context.view_layer.objects.active = obj
            mod = obj.modifiers.new(name="GentleDecimate", type="DECIMATE")
            mod.ratio = ratio
            bpy.ops.object.modifier_apply(modifier=mod.name)
            obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
            obj.data.update()

    tune_matte_clay_materials(meshes)

    for img in bpy.data.images:
        if img.size[0] > 1536 or img.size[1] > 1536:
            print(f"[RESIZE] {img.name}: {img.size[0]}x{img.size[1]} -> 1536x1536")
            img.scale(1536, 1536)
            img.pack()

    min_v, max_v = world_bounds(meshes)
    size = max_v - min_v
    final_verts = sum(len(o.data.vertices) for o in meshes)
    final_polys = sum(len(o.data.polygons) for o in meshes)
    print(f"[AFTER] verts={final_verts} polys={final_polys} size=({size.x:.3f}, {size.y:.3f}, {size.z:.3f})")

    opts["output"].parent.mkdir(parents=True, exist_ok=True)
    export_kwargs = dict(
        filepath=str(opts["output"]),
        export_format="GLB",
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_yup=True,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs, export_image_format="WEBP", export_image_quality=86)
    except TypeError:
        bpy.ops.export_scene.gltf(**export_kwargs, export_image_format="JPEG", export_image_quality=88)

    out_bytes = opts["output"].stat().st_size
    print(f"[EXPORTED] {opts['output']} ({out_bytes / 1024 / 1024:.2f} MB)")


if __name__ == "__main__":
    main()
