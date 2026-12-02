"""Scene checks for headless Blender runs. Prints one line per violation; exit 1 if any.

    blender -b scene.blend -P scripts/check.py -- [--budgets scripts/budgets.json] [--collection Assets]

budgets.json (all optional):
    {"tris_total": 200000, "tris_per_object": 50000, "textures": 32, "texture_max_px": 4096,
     "name_pattern": "^[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$", "ignore": ["Camera", "Light"]}
"""
import json
import os
import re
import sys
import traceback

import bpy

DEFAULTS = {
    "tris_total": 500000,
    "tris_per_object": 100000,
    "textures": 64,
    "texture_max_px": 4096,
    "name_pattern": r"^[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$",
    "ignore": [],
}


def args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {}
    for i, a in enumerate(argv):
        if a.startswith("--") and i + 1 < len(argv):
            out[a[2:]] = argv[i + 1]
    return out


def main():
    a = args()
    budgets = dict(DEFAULTS)
    if "budgets" in a:
        with open(bpy.path.abspath(a["budgets"]) if a["budgets"].startswith("//") else a["budgets"], encoding="utf8") as f:
            budgets.update(json.load(f))
    pattern = re.compile(budgets["name_pattern"])
    objs = bpy.data.collections[a["collection"]].all_objects if "collection" in a else bpy.context.scene.objects
    problems = []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for o in objs:
        if o.name in budgets["ignore"]:
            continue
        if not pattern.match(o.name):
            problems.append(f"name: {o.name} does not match {budgets['name_pattern']}")
        if o.type == "MESH":
            ev = o.evaluated_get(depsgraph)
            mesh = ev.to_mesh()
            mesh.calc_loop_triangles()
            tris = len(mesh.loop_triangles)
            ev.to_mesh_clear()
            total += tris
            if tris > budgets["tris_per_object"]:
                problems.append(f"tris: {o.name} has {tris} > {budgets['tris_per_object']}")
            if any(abs(s - 1.0) > 1e-4 for s in o.scale):
                problems.append(f"scale: {o.name} has unapplied scale {tuple(round(s, 4) for s in o.scale)}")
    if total > budgets["tris_total"]:
        problems.append(f"tris: total {total} > {budgets['tris_total']}")
    images = [i for i in bpy.data.images if i.source == "FILE" and i.users]
    if len(images) > budgets["textures"]:
        problems.append(f"textures: {len(images)} > {budgets['textures']}")
    for img in images:
        path = bpy.path.abspath(img.filepath)
        if not img.packed_file and not os.path.exists(path):
            problems.append(f"texture missing: {img.name} -> {img.filepath}")
        if img.filepath and not img.filepath.startswith("//") and not img.packed_file:
            problems.append(f"texture path absolute: {img.name} -> {img.filepath} (use //relative)")
        if max(img.size[0], img.size[1]) > budgets["texture_max_px"]:
            problems.append(f"texture size: {img.name} {img.size[0]}x{img.size[1]} > {budgets['texture_max_px']}")
    us = bpy.context.scene.unit_settings
    if abs(us.scale_length - 1.0) > 1e-6:
        problems.append(f"units: scene scale_length {us.scale_length} (expected 1.0)")
    for p in problems:
        print(p)
    print(f"check: {len(problems)} problem(s); tris total {total}; textures {len(images)}")
    sys.exit(1 if problems else 0)


try:
    main()
except SystemExit:
    raise
except Exception:
    traceback.print_exc()
    sys.exit(1)
