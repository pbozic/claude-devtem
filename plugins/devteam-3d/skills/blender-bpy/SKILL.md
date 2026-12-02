---
name: blender-bpy
description: Headless Blender work through bpy scripts — reproducible scene/asset/material/lighting scripts, budget and naming checks (check.py), low-sample preview renders, glTF/FBX export, reference comparison. Use for blender-profile tasks, 3D asset pipelines, or any "script this in Blender" request. Not for web or app UI work.
---

# Blender via bpy (headless, reproducible)

Rule one: **scripts are the source, `.blend` is the build output** wherever possible. A script can be reviewed, diffed and re-run; a hand-edited `.blend` cannot.

## Run

```bash
blender -b scenes/main.blend --factory-startup -P scripts/build_scene.py -- --variant day
blender -b scenes/main.blend -P scripts/check.py -- --budgets scripts/budgets.json   # exit 1 on violations
blender -b scenes/main.blend -P scripts/preview.py -- --out renders/TASK-7-preview.png
blender --version                                                                   # API differs across 3.x/4.x: check first
```

- Arguments after `--`: `argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []`.
- Exit codes: wrap the body in `try/except`, `traceback.print_exc()`, then `sys.exit(1)`. Blender otherwise exits 0 after a Python error.
- Run through the kit's `quiet.mjs` so the Blender banner and logs stay out of context.
- `--factory-startup` ignores user prefs and add-ons, which keeps runs reproducible. Enable the add-ons you need in the script (`bpy.ops.preferences.addon_enable(module=...)`).

## Script patterns

- **Idempotent**: get or create by name (`bpy.data.objects.get(n) or bpy.data.objects.new(n, data)`). Clear and rebuild your own collection, never the whole scene.
- **Prefer the data API over `bpy.ops`**: operators depend on context and selection and break in background mode. When an operator is unavoidable: `with bpy.context.temp_override(active_object=o, selected_objects=[o]): bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)` (3.2+).
- Apply transforms without ops: `o.data.transform(o.matrix_basis); o.matrix_basis.identity()` (mesh objects with no shared data).
- Materials: build node trees in code (`mat.use_nodes = True; nt = mat.node_tree; nt.nodes.new("ShaderNodeTexImage")`), and link with `nt.links.new(a.outputs[0], b.inputs["Base Color"])`. Name every node you touch.
- Paths: always `bpy.path.abspath()` and project-relative `//textures/...`. Never absolute machine paths.
- Save: `bpy.ops.wm.save_as_mainfile(filepath=p, compress=True)`. Git-ignore `*.blend1`, `*.blend@`, `__pycache__/`. Track `.blend`, textures and renders with Git LFS when the repo uses it.

## Checks (`scripts/check.py`, from this skill's `scripts/check.py`)

Copy it into the project on the first task and adapt `scripts/budgets.json`. It reports:
- triangle count per object and in total (evaluated, with modifiers) against budgets
- texture count and max resolution; missing or absolute-path images
- names against the convention (`^[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$` by default), plus unapplied scale and non-1.0 unit scale
- prints one line per violation and exits 1 if there are any

## Preview render (cheap, for review)

```python
s = bpy.context.scene
s.render.engine = "CYCLES"            # or EEVEE: "BLENDER_EEVEE" (≤4.1 and 5.x), "BLENDER_EEVEE_NEXT" (4.2–4.5)
s.cycles.samples = 32; s.cycles.use_denoising = True; s.cycles.device = "CPU"
s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = 1280, 720, 100
s.render.image_settings.file_format = "PNG"; s.render.filepath = out
bpy.ops.render.render(write_still=True)
```

At most 2 preview renders per round. Final high-sample renders are their own task (and may run for hours: report the command, don't block on it).

## Compare with a reference

There's no PIL in Blender's Python. Load both images with `bpy.data.images.load(p)`, read `img.pixels[:]` (RGBA floats; same size required, so scale first with `img.scale(w, h)`), then report the mean absolute difference. Use it as a hint for the reviewer, never as a pass/fail gate for art direction.

## Export

- glTF: `bpy.ops.export_scene.gltf(filepath="dist/asset.glb", export_format="GLB", export_apply=True, use_selection=False)`
- FBX: `bpy.ops.export_scene.fbx(filepath=..., apply_scale_options="FBX_SCALE_ALL", axis_forward="-Z", axis_up="Y")`
- Re-import the export in a fresh `--factory-startup` run and run the checks on it. That catches lost materials and scale errors.
