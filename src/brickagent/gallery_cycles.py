"""Blender-only rendering worker. Invoked by gallery.py, not imported by raster mode."""
import bpy
import json
import math
import sys
from pathlib import Path
from mathutils import Vector

job = json.loads(Path(sys.argv[sys.argv.index("--") + 1]).read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=job["model"])
scene = bpy.context.scene
meshes = [obj for obj in scene.objects if obj.type == "MESH"]
if not meshes:
    raise ValueError("The GLB contains no model meshes")
corners = [obj.matrix_world @ Vector(v) for obj in meshes for v in obj.bound_box]
low = Vector(tuple(min(v[i] for v in corners) for i in range(3)))
high = Vector(tuple(max(v[i] for v in corners) for i in range(3)))
center = (low + high) / 2
size = high - low
scale = max(size) / .84
if scale <= 0 or not math.isfinite(scale):
    raise ValueError("The GLB has invalid bounds")
# Existing GLB special materials are retained. Shading-only micro-bevel.
for material in bpy.data.materials:
    if not material.use_nodes:
        continue
    bsdf = next((n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        continue
    inputs = bsdf.inputs
    if (inputs["Metallic"].default_value > .5 or inputs["Alpha"].default_value < .99
            or inputs["Transmission Weight"].default_value > .01
            or inputs["Metallic"].is_linked or inputs["Alpha"].is_linked
            or inputs["Transmission Weight"].is_linked):
        continue
    if not inputs["Roughness"].is_linked:
        inputs["Roughness"].default_value = .30
    inputs["IOR"].default_value = 1.52
    if not inputs["Normal"].is_linked:
        bevel = material.node_tree.nodes.new("ShaderNodeBevel")
        bevel.inputs["Radius"].default_value = .00016
        bevel.samples = 4
        material.node_tree.links.new(bevel.outputs["Normal"], inputs["Normal"])

# Matte cyclorama, dimensions adapted to assembly bounds.
n = 96
radius, roll, floor_z = 2.20 * scale, .78 * scale, low.z - .00006 * scale
rings = [(radius - roll, floor_z)]
rings += [(radius - roll + roll * math.sin(i * math.pi / 24),
           floor_z + roll * (1 - math.cos(i * math.pi / 24))) for i in range(1, 13)]
rings += [(radius, floor_z + 3.8 * scale)]
verts = [(center.x, center.y, floor_z)] + [
    (center.x + r * math.cos(i * 2 * math.pi / n),
     center.y + r * math.sin(i * 2 * math.pi / n), z)
    for r, z in rings for i in range(n)
]
faces = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
faces += [
    (1 + k*n + i, 1 + (k+1)*n + i,
     1 + (k+1)*n + (i+1)%n, 1 + k*n + (i+1)%n)
    for k in range(len(rings)-1) for i in range(n)
]
mesh = bpy.data.meshes.new("Cyclorama")
mesh.from_pydata(verts, [], faces)
mesh.update()
floor = bpy.data.objects.new("Seamless studio sweep", mesh)
scene.collection.objects.link(floor)
for f in mesh.polygons:
    f.use_smooth = True
mat = bpy.data.materials.new("Neutral matte studio")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
bsdf.inputs["Base Color"].default_value = (.47, .46, .43, 1)
bsdf.inputs["Roughness"].default_value = .82
floor.data.materials.append(mat)

scene.world = bpy.data.worlds.new("Neutral studio cards")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.65, .68, .72, 1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = .34


def area(name, position, energy, width, height, color):
    data = bpy.data.lights.new(name, "AREA")
    data.shape = "RECTANGLE"
    data.energy = energy * scale * scale
    data.size = width * scale
    data.size_y = height * scale
    data.color = color
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = center + Vector(position) * scale
    obj.rotation_euler = (center-obj.location).to_track_quat("-Z", "Y").to_euler()


area("Large key", (.35, -1.08, 1.02), 63, 1.35, .92, (1, .94, .88))
area("Fill card", (-.85, -.60, .55), 32, 1.10, .82, (.88, .95, 1))
area("Rim strip", (-.48, 1.05, .95), 47, 1.15, .42, (1, .96, .9))
data = bpy.data.cameras.new("Gallery lens")
camera = bpy.data.objects.new("Gallery lens", data)
scene.collection.objects.link(camera)
scene.camera = camera
data.sensor_fit = "VERTICAL"
data.sensor_height = 24
data.lens = 12 / math.tan(math.radians(45 / 2))
data.clip_start = max(1e-6, .001 * scale)
data.clip_end = max(10, 50 * scale)

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = job["samples"]
scene.cycles.adaptive_threshold = .025
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 3
scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 3
scene.cycles.seed = 0
scene.cycles.use_denoising = False
if job["denoise"]:
    try:
        if not bpy.app.build_options.cycles:
            raise RuntimeError("Cycles unavailable")
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        scene.cycles.use_denoising = True
        import _cycles
        if hasattr(_cycles, "with_oidn") and not _cycles.with_oidn:
            raise RuntimeError("Blender build has no OIDN")
    except (RuntimeError, ValueError, TypeError):
        scene.cycles.use_denoising = False
        print("Gallery: OIDN unavailable; rendering real, unfiltered path samples.", flush=True)
scene.render.resolution_x = job["width"]
scene.render.resolution_y = job["height"]
scene.render.resolution_percentage = 100
if job["threads"]:
    scene.render.threads_mode = "FIXED"
    scene.render.threads = job["threads"]
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -.88
scene.render.film_transparent = False


def frame(az, el):
    # Three.js camera conventions (x,up,z) map to Blender (x,-z,up).
    target = sum(corners, Vector()) / len(corners)
    if az is None:
        xx = sum((p.x-target.x)**2 for p in corners)
        xz = sum((p.x-target.x)*(-(p.y-target.y)) for p in corners)
        zz = sum((p.y-target.y)**2 for p in corners)
        bearing = .5*math.degrees(math.atan2(2*xz, xx-zz))
        options = [(a-bearing+540)%360-180 for a in (-30,30,150,210)]
        az = 30 if math.hypot(xx-zz,2*xz)<(xx+zz)/3 else min(options,key=lambda a:abs(a-30))
    if el is None:
        el = max(22, min(60, math.degrees(math.atan2(min(size.x,size.y),2*size.z))))
    az, el = math.radians(az), math.radians(el)
    direction = Vector((math.cos(el)*math.sin(az), -math.cos(el)*math.cos(az), math.sin(el)))
    right = Vector((math.cos(az), math.sin(az), 0))
    up = direction.cross(right)
    points = [(q.dot(right), q.dot(up), q.dot(direction)) for q in (p-target for p in corners)]
    vertical = math.tan(math.radians(45/2))
    horizontal = vertical * job["width"]/job["height"]
    left = max(-x/horizontal+z for x,y,z in points)
    rightmost = max(x/horizontal+z for x,y,z in points)
    bottom = max(-y/vertical+z for x,y,z in points)
    top = max(y/vertical+z for x,y,z in points)
    distance = 1.1*max(scale*.001, (left+rightmost)/2, (bottom+top)/2)
    for idx, axis in [(0,right),(1,up)]:
        lo, hi = min(p[idx] for p in points), max(p[idx] for p in points)
        for _ in range(24):
            mid = (lo+hi)/2
            offsets = [(p[idx]-mid)/(distance-p[2]) for p in points]
            if min(offsets)+max(offsets)>0:
                lo = mid
            else:
                hi = mid
        target += axis*((lo+hi)/2)
    camera.location = target+direction*distance
    camera.rotation_euler = direction.to_track_quat("Z", "Y").to_euler()


print(f"Gallery: Cycles CPU, {len(meshes)} imported mesh objects, {job['samples']} samples, "
      f"OIDN={scene.cycles.use_denoising}", flush=True)
for shot in job["shots"]:
    frame(shot["az"], shot["el"])
    scene.render.filepath = shot["output"]
    bpy.ops.render.render(write_still=True)
