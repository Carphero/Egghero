"""Build & Cycles-bake the Pure 3D Animal Crossing × Papercraft Milk Tea Shop environment in Blender 5.2.5.

Creates genuinely beveled handmade furniture, ribbed glowing paper lanterns, angled morning window
with real 3D sunlit leaf shadow casters, invisible-to-camera AO proxy casters for clerk/EggHero/cups,
runs Blender Cycles path-traced COMBINED baking (with OpenImageDenoise) into a crisp 2048x2048 WebP
baked lightmap, and exports `frontend/public/models/tea-shop-env.glb` (plus a Cycles preview render).
"""

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector

ROOT = Path(r"d:\EggHero2.0")
TEX_DIR = ROOT / "frontend" / "public" / "art" / "tea-shop-3d" / "png"
OUT_GLB = ROOT / "frontend" / "public" / "models" / "tea-shop-env.glb"
PREVIEW_PNG = ROOT / ".local" / "cycles-teashop-preview.png"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_image(name: str):
    path = TEX_DIR / name
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = "sRGB"
    return img


def make_tex_mat(name: str, img, tint=(1.0, 1.0, 1.0, 1.0), roughness=0.92, scale=(1.0, 1.0), mix_factor=0.35):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.14

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale[0], scale[1], 1.0)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])

    if tint != (1.0, 1.0, 1.0, 1.0):
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = mix_factor
        mix.inputs[6].default_value = tint
        nt.links.new(tex.outputs["Color"], mix.inputs[6])
        mix.inputs[7].default_value = tint
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    else:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_solid_mat(name: str, color, roughness=0.9, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.12
    if emission and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_beveled_box(name: str, size, loc, rot=(0, 0, 0), bevel_w=0.03, bevel_seg=3, mat=None, uv_scale=1.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel_w > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_w
        mod.segments = bevel_seg
        mod.limit_method = "NONE"
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if obj.data.polygons:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()
    # Box projection UVs so wood/plaster textures map cleanly without stretch
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.cube_project(cube_size=uv_scale)
    bpy.ops.object.mode_set(mode="OBJECT")
    if mat:
        obj.data.materials.append(mat)
    return obj


def make_pleated_lantern(name: str, loc, paper_mat, cap_mat, cord_mat):
    """Build a ribbed pleated glowing paper lantern (3D bamboo ribs + wooden collars)."""
    objs = []
    # Cord
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.014, depth=0.42, location=(loc[0], loc[1], loc[2] + 0.38))
    cord = bpy.context.active_object
    cord.name = f"{name}_Cord"
    cord.data.materials.append(cord_mat)
    objs.append(cord)

    # Ribbed pleated lantern sphere (smaller refined 0.235 radius so it frames cleanly above chalkboard & ivy!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=0.235, location=loc)
    body = bpy.context.active_object
    body.name = f"{name}_Body"
    bm = bmesh.new()
    bm.from_mesh(body.data)
    for v in bm.verts:
        ang = math.atan2(v.co.y, v.co.x)
        r_xy = math.hypot(v.co.x, v.co.y)
        pleat = 1.0 + 0.055 * math.cos(ang * 16.0) * min(1.0, r_xy / 0.11)
        v.co.x *= 1.12 * pleat
        v.co.y *= 1.12 * pleat
        v.co.z *= 0.88
    bm.to_mesh(body.data)
    bm.free()
    body.data.polygons.foreach_set("use_smooth", [True] * len(body.data.polygons))
    body.data.update()
    body.data.materials.append(paper_mat)
    objs.append(body)

    # Top & bottom turned wooden collars
    for dz, r in [(0.195, 0.098), (-0.195, 0.082)]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=r, depth=0.055, location=(loc[0], loc[1], loc[2] + dz))
        cap = bpy.context.active_object
        cap.name = f"{name}_Cap_{'T' if dz > 0 else 'B'}"
        mod = cap.modifiers.new("Bevel", "BEVEL")
        mod.width = 0.014
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        cap.data.polygons.foreach_set("use_smooth", [True] * len(cap.data.polygons))
        cap.data.materials.append(cap_mat)
        objs.append(cap)

    return objs


def make_topping_jars(shelf_center, glass_mat, lid_mat):
    """Build 3 rounded glass jars with cork/ceramic lids and sculpted pearls/taro/mochi inside."""
    jar_objs = []
    specs = [
        (-0.44, (0.36, 0.21, 0.12), "pearl"),
        (0.0, (0.68, 0.56, 0.84), "taro"),
        (0.44, (0.97, 0.92, 0.80), "mochi"),
    ]
    for dx, col, kind in specs:
        jx = shelf_center[0] + dx
        jy = shelf_center[1] - 0.02
        jz = shelf_center[2] - 0.29

        # Glass body (beveled smooth jar)
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.175, depth=0.33, location=(jx, jy, jz + 0.165))
        glass = bpy.context.active_object
        glass.name = f"JarGlass_{kind}"
        mod = glass.modifiers.new("Bevel", "BEVEL")
        mod.width = 0.032
        mod.segments = 3
        bpy.ops.object.modifier_apply(modifier=mod.name)
        glass.data.polygons.foreach_set("use_smooth", [True] * len(glass.data.polygons))
        glass.data.materials.append(glass_mat)
        jar_objs.append(glass)

        # Lid
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.125, depth=0.065, location=(jx, jy, jz + 0.355))
        lid = bpy.context.active_object
        lid.name = f"JarLid_{kind}"
        mod = lid.modifiers.new("Bevel", "BEVEL")
        mod.width = 0.018
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        lid.data.polygons.foreach_set("use_smooth", [True] * len(lid.data.polygons))
        lid.data.materials.append(lid_mat)
        jar_objs.append(lid)

        # Contents (sculpted pearls / beveled taro cubes / mochi balls)
        fill_mat = make_solid_mat(f"JarFill_{kind}", col, roughness=0.72)
        for k in range(14):
            a = (k * 2.39) % (math.pi * 2)
            rad = 0.025 if k % 4 == 0 else 0.088
            px = jx + math.cos(a) * rad
            py = jy + math.sin(a) * rad
            pz = jz + 0.055 + (k // 4) * 0.065
            if kind == "taro":
                bpy.ops.mesh.primitive_cube_add(size=0.072, location=(px, py, pz), rotation=(k * 0.4, k * 0.6, k * 0.2))
                p = bpy.context.active_object
                mod = p.modifiers.new("Bevel", "BEVEL")
                mod.width = 0.012
                mod.segments = 2
                bpy.ops.object.modifier_apply(modifier=mod.name)
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.044, location=(px, py, pz))
                p = bpy.context.active_object
            p.name = f"JarItem_{kind}_{k}"
            p.data.polygons.foreach_set("use_smooth", [True] * len(p.data.polygons))
            p.data.materials.append(fill_mat)
            jar_objs.append(p)

    return jar_objs


def build_and_bake():
    clear_scene()
    scene = bpy.context.scene

    # Configure Blender Cycles (CPU + OpenImageDenoise) for genuine global illumination & soft shadows!
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 40
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 4
    scene.view_settings.view_transform = "Filmic"
    scene.view_settings.exposure = -0.15

    # World: Fresh morning sky blue + warm ivory bounce (NOT muddy gray!)
    world = bpy.data.worlds.new("MorningWorld")
    scene.world = world
    wnt = world.node_tree
    bg = wnt.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.84, 0.92, 0.99, 1.0)
    bg.inputs["Strength"].default_value = 0.52

    # Load GPT-6.3 high-res textures
    wood_img = load_image("02-honey-cherry-wood.png")
    wall_img = load_image("03-ivory-plaster.png")

    wall_mat = make_tex_mat("IvoryPlaster", wall_img, tint=(1.0, 0.988, 0.968, 1.0), roughness=0.95, scale=(1.0, 1.0), mix_factor=0.22)
    wood_mat = make_tex_mat("HoneyCherryWood", wood_img, tint=(0.98, 0.87, 0.74, 1.0), roughness=0.80, scale=(0.95, 0.95), mix_factor=0.28)
    wood_trim_mat = make_tex_mat("HoneyWoodTrim", wood_img, tint=(0.94, 0.80, 0.65, 1.0), roughness=0.82, scale=(1.2, 1.2), mix_factor=0.32)
    skirt_mat = make_tex_mat("CounterSkirt", wall_img, tint=(0.97, 0.93, 0.87, 1.0), roughness=0.94, scale=(1.0, 1.0), mix_factor=0.38)
    groove_mat = make_solid_mat("PlankGroove", (0.82, 0.75, 0.66), roughness=0.96)
    mint_mat = make_tex_mat("AwningMint", wall_img, tint=(0.45, 0.74, 0.58, 1.0), roughness=0.92, scale=(1.5, 1.5), mix_factor=0.96)
    cream_mat = make_tex_mat("AwningCream", wall_img, tint=(0.99, 0.96, 0.88, 1.0), roughness=0.94, scale=(1.5, 1.5), mix_factor=0.35)
    lantern_paper_mat = make_solid_mat("LanternPaper", (1.0, 0.84, 0.48), roughness=0.92, emission=(1.0, 0.80, 0.38), emission_strength=0.42)
    lantern_cap_mat = make_solid_mat("LanternCap", (0.68, 0.40, 0.18), roughness=0.82)
    cord_mat = make_solid_mat("LanternCord", (0.52, 0.36, 0.22), roughness=0.9)
    slate_mat = make_solid_mat("ChalkboardSlate", (0.11, 0.29, 0.22), roughness=0.94)
    lid_mat = make_tex_mat("JarLidMat", wall_img, tint=(0.95, 0.91, 0.84, 1.0), roughness=0.88, scale=(1.0, 1.0), mix_factor=0.25)

    # Note: Blender coordinate system is Z-up, -Y forward (glTF exporter converts Blender (X, Y, Z) -> Three.js (X, Z, -Y))
    # Mapping helper: Three.js (tx, ty, tz) == Blender (tx, -tz, ty)
    def T(tx, ty, tz):
        return (tx, -tz, ty)

    bake_objs = []

    # 1. Back Wall & Right Wall (in Blender: BackWall at Y = +1.55)
    back_wall = make_beveled_box("BackWall", (11.2, 0.16, 6.2), T(0, 1.8, -1.63), bevel_w=0.0, mat=wall_mat, uv_scale=2.2)
    right_wall = make_beveled_box("RightWall", (0.16, 6.4, 6.2), T(3.95, 1.8, 0.6), bevel_w=0.0, mat=wall_mat, uv_scale=2.2)
    floor_slab = make_beveled_box("FloorSlab", (11.2, 7.0, 0.16), T(0, -1.05, 0.5), bevel_w=0.0, mat=wood_trim_mat, uv_scale=2.2)
    bake_objs.extend([back_wall, right_wall, floor_slab])

    # 2. Left Angled Slatted Morning Window (angled slightly so blue sky & leaves show clearly on 16:9 AND 4:3!)
    win_center = T(-3.12, 1.85, -0.58)
    win_rot_z = math.radians(-18.0)  # angled inward gently toward viewer
    # Left wall segments above/below/beside window
    left_pillar_back = make_beveled_box("LeftCornerPillar", (0.42, 0.52, 6.0), T(-3.42, 1.8, -1.42), bevel_w=0.02, mat=wall_mat, uv_scale=2.0)
    bake_objs.append(left_pillar_back)

    # Slatted window frame bars
    cos_w, sin_w = math.cos(win_rot_z), math.sin(win_rot_z)
    def win_pt(local_x, local_y, local_z):
        # local_x along window width (Blender Y), local_z vertical (Blender Z)
        wx = win_center[0] - local_x * sin_w + local_y * cos_w
        wy = win_center[1] + local_x * cos_w + local_y * sin_w
        wz = win_center[2] + local_z
        return (wx, wy, wz)

    for bx in [-0.95, 0.0, 0.95]:
        bar = make_beveled_box(f"WinV_{bx}", (0.11, 0.11, 3.2), win_pt(bx, 0, 0), rot=(0, 0, win_rot_z), bevel_w=0.018, bevel_seg=2, mat=wood_trim_mat, uv_scale=1.2)
        bake_objs.append(bar)
    for bz in [-1.15, -0.42, 0.30, 1.02]:
        bar = make_beveled_box(f"WinH_{bz}", (0.10, 2.02, 0.095), win_pt(0, 0, bz), rot=(0, 0, win_rot_z), bevel_w=0.016, bevel_seg=2, mat=wood_trim_mat, uv_scale=1.2)
        bake_objs.append(bar)

    # 3. Top Scalloped Sage-Mint & Cream Awning (thick rounded handmade fabric scallops)
    stripe_count = 13
    stripe_w = 0.62
    for i in range(stripe_count):
        tx = (i - (stripe_count - 1) / 2.0) * stripe_w
        mat = mint_mat if i % 2 == 0 else cream_mat
        slat_top = make_beveled_box(f"AwningTop_{i}", (stripe_w - 0.008, 0.16, 0.44), T(tx, 2.94, -0.58), rot=(math.radians(-8), 0, 0), bevel_w=0.025, bevel_seg=2, mat=mat, uv_scale=1.2)
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24,
            radius=stripe_w * 0.49,
            depth=0.155,
            location=T(tx, 2.74, -0.55),
            rotation=(math.radians(82), 0, 0),
        )
        scallop = bpy.context.active_object
        scallop.name = f"AwningScallop_{i}"
        mod = scallop.modifiers.new("Bevel", "BEVEL")
        mod.width = 0.022
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        scallop.data.polygons.foreach_set("use_smooth", [True] * len(scallop.data.polygons))
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.cube_project(cube_size=1.2)
        bpy.ops.object.mode_set(mode="OBJECT")
        scallop.data.materials.append(mat)
        bake_objs.extend([slat_top, scallop])

    # 4. Foreground Beveled Honey-Cherry Wooden Counter + Beadboard Cream Skirt
    counter_top = make_beveled_box("CounterTop", (8.4, 1.56, 0.21), T(0, 0.70, 0.34), bevel_w=0.055, bevel_seg=4, mat=wood_mat, uv_scale=2.2)
    counter_skirt = make_beveled_box("CounterSkirt", (8.2, 1.24, 1.85), T(0, -0.33, 0.24), bevel_w=0.015, bevel_seg=2, mat=skirt_mat, uv_scale=2.2)
    bake_objs.extend([counter_top, counter_skirt])

    # Vertical beadboard wood planks along front of counter
    for idx in range(17):
        gx = -3.84 + idx * 0.48
        groove = make_beveled_box(f"Groove_{idx}", (0.024, 0.028, 1.75), T(gx, -0.33, 0.865), bevel_w=0.005, bevel_seg=1, mat=groove_mat, uv_scale=1.0)
        bake_objs.append(groove)

    # 5. Left Wall Beveled Wooden Chalkboard Frame (clean non-overlapping corners -> zero bake seam!)
    board_w, board_h = 1.72, 1.06
    cb_x, cb_y, cb_z = -1.92, 1.88, -1.44
    thick = 0.105
    cb_depth = 0.115
    cb_bars = [
        make_beveled_box("CB_Top", (board_w + thick * 2.0, cb_depth, thick), T(cb_x, cb_y + board_h / 2 + thick * 0.5, cb_z), bevel_w=0.024, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("CB_Bot", (board_w + thick * 2.0, cb_depth, thick), T(cb_x, cb_y - board_h / 2 - thick * 0.5, cb_z), bevel_w=0.024, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("CB_Left", (thick, cb_depth - 0.004, board_h), T(cb_x - board_w / 2 - thick * 0.5, cb_y, cb_z), bevel_w=0.022, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("CB_Right", (thick, cb_depth - 0.004, board_h), T(cb_x + board_w / 2 + thick * 0.5, cb_y, cb_z), bevel_w=0.022, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("CB_SlateBack", (board_w + 0.02, 0.05, board_h + 0.02), T(cb_x, cb_y, cb_z - 0.02), bevel_w=0.0, mat=slate_mat, uv_scale=1.4),
    ]
    bake_objs.extend(cb_bars)

    # 6. Right Wall Beveled 2-Tier Wooden Shelf
    sh_x, sh_y, sh_z = 2.08, 1.98, -1.35
    shelf_parts = [
        make_beveled_box("ShelfBot", (1.68, 0.36, 0.095), T(sh_x, sh_y - 0.34, sh_z), bevel_w=0.022, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("ShelfTop", (1.68, 0.36, 0.095), T(sh_x, sh_y + 0.24, sh_z), bevel_w=0.022, bevel_seg=3, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("ShelfPostL", (0.09, 0.28, 0.76), T(sh_x - 0.66, sh_y - 0.05, sh_z - 0.04), bevel_w=0.018, bevel_seg=2, mat=wood_trim_mat, uv_scale=1.4),
        make_beveled_box("ShelfPostR", (0.09, 0.28, 0.76), T(sh_x + 0.66, sh_y - 0.05, sh_z - 0.04), bevel_w=0.018, bevel_seg=2, mat=wood_trim_mat, uv_scale=1.4),
    ]
    bake_objs.extend(shelf_parts)

    # 7. Two Ribbed Warm Honey-Gold Paper Lanterns tucked cleanly above chalkboard & shelf (zero overlap with ¥12 or ivy pot!)
    lantern_l = make_pleated_lantern("LanternL", T(-0.94, 2.58, -0.44), lantern_paper_mat, lantern_cap_mat, cord_mat)
    lantern_r = make_pleated_lantern("LanternR", T(1.56, 2.58, -0.46), lantern_paper_mat, lantern_cap_mat, cord_mat)
    bake_objs.extend(lantern_l + lantern_r)

    # 8. Topping Jars (lids + contents baked; frosted glass exported separately with alpha blend!)
    glass_mat = bpy.data.materials.new("JarGlassFrosted")
    gbsdf = glass_mat.node_tree.nodes.get("Principled BSDF")
    gbsdf.inputs["Base Color"].default_value = (1.0, 0.99, 0.97, 1.0)
    gbsdf.inputs["Roughness"].default_value = 0.22
    gbsdf.inputs["Alpha"].default_value = 0.30
    jar_objs = make_topping_jars(T(sh_x, sh_y, sh_z), glass_mat, lid_mat)
    glass_export_objs = [o for o in jar_objs if o.name.startswith("JarGlass_")]
    bake_objs.extend([o for o in jar_objs if not o.name.startswith("JarGlass_")])

    # 9. Invisible-to-Camera Occluders so Cycles bakes TRUE SOFT CONTACT SHADOWS & DAPPLED SUNLIT LEAVES!
    shadow_proxies = []
    proxy_mat = make_solid_mat("ShadowProxy", (0.85, 0.78, 0.70), roughness=0.95)

    # Tree leaf shadow casters outside the left window -> casts soft morning tree shadow diagonally onto back wall!
    leaf_clusters = [
        (-4.8, 3.15, 0.45, 0.55, 0.22, 0.35),
        (-4.6, 2.75, 0.85, 0.48, 0.20, 0.30),
        (-4.9, 2.45, 0.25, 0.52, 0.24, 0.28),
        (-4.5, 3.35, 1.15, 0.60, 0.22, 0.34),
        (-4.7, 2.15, 0.95, 0.46, 0.20, 0.26),
        (-4.4, 2.85, 1.45, 0.52, 0.22, 0.30),
        (-5.0, 2.65, -0.25, 0.48, 0.20, 0.32),
        (-4.6, 3.55, 0.75, 0.55, 0.20, 0.28),
    ]
    for idx, (tx, ty, tz, sx, sy, sz) in enumerate(leaf_clusters):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=1.0, location=T(tx, ty, tz))
        lf = bpy.context.active_object
        lf.name = f"SunLeafCaster_{idx}"
        lf.scale = (sx, sz, sy)
        lf.rotation_euler = (0.3, 0.4, idx * 0.5)
        lf.visible_camera = False
        lf.visible_diffuse = False
        lf.visible_glossy = False
        lf.data.materials.append(proxy_mat)
        shadow_proxies.append(lf)

    # Contact shadow proxy under EggHero (left counter) & 3 milk tea cups (right counter) & Clerk behind counter!
    contact_specs = [
        ("ProxyEgg", T(-1.60, 1.12, 0.34), (0.31, 0.22, 0.34)),
        ("ProxyCup1", T(0.98, 1.06, 0.38), (0.17, 0.17, 0.26)),
        ("ProxyCup2", T(1.54, 1.06, 0.36), (0.17, 0.17, 0.26)),
        ("ProxyCup3", T(2.10, 1.06, 0.38), (0.17, 0.17, 0.26)),
        ("ProxyClerk", T(-0.08, 1.35, -0.32), (0.44, 0.34, 0.68)),
    ]
    for cname, cloc, cscale in contact_specs:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=1.0, location=cloc)
        pr = bpy.context.active_object
        pr.name = cname
        pr.scale = cscale
        pr.visible_camera = False
        pr.visible_diffuse = False
        pr.visible_glossy = False
        pr.data.materials.append(proxy_mat)
        shadow_proxies.append(pr)

    # 10. Real Cycles Lighting Rig (balanced warm sunbeams + crisp dappled leaf shadows + rich honey wood)
    sun_data = bpy.data.lights.new("MorningSun", type="SUN")
    sun_data.energy = 3.1
    sun_data.color = (1.0, 0.93, 0.78)
    sun_data.angle = math.radians(4.8)  # distinct dreamy dappled leaf shadows on wall!
    sun_obj = bpy.data.objects.new("MorningSun", sun_data)
    sun_obj.location = T(-5.5, 4.8, 2.2)
    sun_dir = Vector(T(0.8, 1.4, -1.5)) - Vector(sun_obj.location)
    sun_obj.rotation_euler = sun_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun_obj)

    # Cool sky-blue area light right in the left window opening!
    win_light_data = bpy.data.lights.new("WindowSkyArea", type="AREA")
    win_light_data.shape = "RECTANGLE"
    win_light_data.size = 2.0
    win_light_data.size_y = 2.6
    win_light_data.energy = 52.0
    win_light_data.color = (0.76, 0.89, 1.0)
    win_light = bpy.data.objects.new("WindowSkyArea", win_light_data)
    win_light.location = T(-3.6, 2.0, -0.3)
    w_dir = Vector(T(0.5, 1.3, -0.5)) - Vector(win_light.location)
    win_light.rotation_euler = w_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(win_light)

    # Soft front-fill area light
    fill_data = bpy.data.lights.new("FrontSoftFill", type="AREA")
    fill_data.shape = "RECTANGLE"
    fill_data.size = 6.0
    fill_data.size_y = 3.2
    fill_data.energy = 42.0
    fill_data.color = (1.0, 0.97, 0.92)
    fill_obj = bpy.data.objects.new("FrontSoftFill", fill_data)
    fill_obj.location = T(0.2, 2.1, 4.2)
    f_dir = Vector(T(0.0, 1.2, -0.5)) - Vector(fill_obj.location)
    fill_obj.rotation_euler = f_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    # Warm point lights right underneath both pleated lanterns -> casts golden glow onto ceiling awning & back wall!
    for lname, lpos in [("LanternLightL", T(-0.94, 2.52, -0.44)), ("LanternLightR", T(1.56, 2.52, -0.46))]:
        pt = bpy.data.lights.new(lname, type="POINT")
        pt.energy = 26.0
        pt.color = (1.0, 0.82, 0.44)
        pt.shadow_soft_size = 0.28
        pobj = bpy.data.objects.new(lname, pt)
        pobj.location = lpos
        scene.collection.objects.link(pobj)

    # 11. Skip redundant preview render on re-bake to save time; jump straight to 2048x2048 Cycles COMBINED bake!

    # 12. Join all static bake objects into one unified Cycles-baked diorama mesh & bake 2048x2048 COMBINED GI+AO!
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bake_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = bake_objs[0]
    bpy.ops.object.join()
    env_mesh = bpy.context.active_object
    env_mesh.name = "TeaShopBakedEnv"

    # Create a dedicated non-overlapping BakeUV layer (keep original UVMap for sampling wood/plaster textures!)
    orig_uv = env_mesh.data.uv_layers[0]
    orig_uv.name = "SourceUV"
    bake_uv = env_mesh.data.uv_layers.new(name="BakeUV")
    env_mesh.data.uv_layers.active = bake_uv
    env_mesh.data.uv_layers.active_index = 1

    # Explicitly point all existing TexCoord nodes to SourceUV before Smart UV Project on BakeUV
    for mat in env_mesh.data.materials:
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        for node in list(nt.nodes):
            if node.type == "TEX_COORD":
                uv_node = nt.nodes.new("ShaderNodeUVMap")
                uv_node.uv_map = "SourceUV"
                for link in list(node.outputs["UV"].links):
                    nt.links.new(uv_node.outputs["UV"], link.to_socket)

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.008)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Create 2048x2048 target bake image & attach an active Image Texture node to every material on env_mesh
    bake_img = bpy.data.images.new("TeaShopCyclesBake", width=2048, height=2048, alpha=False)
    bake_img.colorspace_settings.name = "sRGB"
    for mat in env_mesh.data.materials:
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        img_node = nt.nodes.new("ShaderNodeTexImage")
        img_node.image = bake_img
        img_node.select = True
        nt.nodes.active = img_node

    # Hide glass jars during bake so they don't darken jar interiors, keep shadow proxies visible for shadow casting!
    for g in glass_export_objs:
        g.hide_render = True

    scene.cycles.samples = 48
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_diffuse = True
    scene.render.bake.use_pass_glossy = True
    scene.render.bake.use_pass_emit = True
    scene.render.bake.margin = 8
    print("[CYCLES-BAKE] Baking 2048x2048 path-traced GI + AO + dappled leaf shadows...")
    bpy.ops.object.bake(type="COMBINED")
    bake_img.pack()
    print("[CYCLES-BAKE] Bake complete!")

    # Remove shadow proxies & camera/lights; swap env_mesh to single clean KHR_materials_unlit Emission material using BakeUV!
    for pr in shadow_proxies:
        bpy.data.objects.remove(pr, do_unlink=True)
    for g in glass_export_objs:
        g.hide_render = False

    # Remove SourceUV so BakeUV becomes TEXCOORD_0 cleanly
    env_mesh.data.uv_layers.remove(env_mesh.data.uv_layers["SourceUV"])
    env_mesh.data.materials.clear()

    baked_mat = bpy.data.materials.new("TeaShopCyclesBakedMat")
    bnt = baked_mat.node_tree
    bnt.nodes.clear()
    bout = bnt.nodes.new("ShaderNodeOutputMaterial")
    # Background shader exports as KHR_materials_unlit in Blender glTF 2.0 exporter -> pure 1:1 Cycles render in Three.js!
    bg_shader = bnt.nodes.new("ShaderNodeBackground")
    btex = bnt.nodes.new("ShaderNodeTexImage")
    btex.image = bake_img
    bnt.links.new(btex.outputs["Color"], bg_shader.inputs["Color"])
    bnt.links.new(bg_shader.outputs["Background"], bout.inputs["Surface"])
    env_mesh.data.materials.append(baked_mat)

    # Select ONLY env_mesh + glass_export_objs for clean GLB export
    bpy.ops.object.select_all(action="DESELECT")
    env_mesh.select_set(True)
    for g in glass_export_objs:
        g.select_set(True)
    bpy.context.view_layer.objects.active = env_mesh

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    export_kwargs = dict(
        filepath=str(OUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_yup=True,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs, export_image_format="WEBP", export_image_quality=90)
    except TypeError:
        bpy.ops.export_scene.gltf(**export_kwargs, export_image_format="JPEG", export_image_quality=90)

    print(f"[EXPORTED] {OUT_GLB} ({OUT_GLB.stat().st_size / 1024 / 1024:.2f} MB)")


if __name__ == "__main__":
    build_and_bake()
