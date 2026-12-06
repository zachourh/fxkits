# Prepares the baseball cap model for the FXKits Cap Editor.
# Source: "Baseball Cap" by Scott VanArsdale (https://sketchfab.com/vanart), licensed CC BY 4.0.
# Run:  blender --background --python prepare_cap.py -- <source.glb> <output.glb>
#
# What it does:
#   - keeps only the cap's meshes and gives each recolourable part its own plainly named material
#   - cuts a copy of the crown's front out as the artwork area, with its own flat texture coordinates
#   - turns the cap to face the viewer and exports geometry only (the editor loads the textures itself)
#
# Materials in the output (the editor matches parts by these names):
#   Artwork  a thin layer over the front of the crown that carries the design
#   Crown    crown, top button and inner liner
#   Bill     the visor
#   Strap    the plastic snap strap
#   Metal    the metal part of the top button

import sys
import math
import bpy
import bmesh
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
SOURCE, OUT = args[0], args[1]

# The artwork area, as fractions of the crown's width and height.
ART_HALF_WIDTH = 0.24
ART_BOTTOM, ART_TOP = 0.37, 0.79
ART_MARGIN = 0.12            # the cut-out reaches this far past the artwork area on every side
ART_LIFT = 0.0003            # how far the layer sits off the fabric, as a fraction of the crown's width. Kept tiny: seen edge-on, any more shows as a gap under a raised logo

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SOURCE)

meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for obj in meshes:
    # each mesh takes the name of the node it hung from: bill, innerLiner, topButton and so on
    if obj.parent and obj.parent.name:
        obj.name = obj.parent.name
bpy.ops.object.select_all(action='DESELECT')
for obj in meshes:
    obj.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for obj in list(bpy.context.scene.objects):
    if obj.type != 'MESH':
        bpy.data.objects.remove(obj, do_unlink=True)

def bounds(obj):
    points = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return low, high

by_size = sorted(meshes, key=lambda o: len(o.data.vertices), reverse=True)
print('PARTS', [(o.name, len(o.data.vertices), [round(v, 2) for v in (bounds(o)[1] - bounds(o)[0])]) for o in meshes])

def find(word):
    return [o for o in meshes if word.lower() in o.name.lower()]

bill = find('bill')[0]
liner = find('liner')[0]
straps = find('strap')
metal = find('metal')
top_button = [o for o in find('button') if o not in metal]
crown = [o for o in meshes if o not in [bill, liner] + straps + metal + top_button][0]
print('CROWN', crown.name, 'BILL', bill.name)

materials = {name: bpy.data.materials.new(name) for name in ('Artwork', 'Crown', 'Bill', 'Strap', 'Metal')}

def assign(obj, name):
    obj.data.materials.clear()
    obj.data.materials.append(materials[name])
    while len(obj.data.uv_layers) > 1:
        obj.data.uv_layers.remove(obj.data.uv_layers[-1])

assign(crown, 'Crown')
assign(liner, 'Crown')
for obj in top_button:
    assign(obj, 'Crown')
assign(bill, 'Bill')
for obj in straps:
    assign(obj, 'Strap')
for obj in metal:
    assign(obj, 'Metal')

# ---------- Which way the cap faces ----------
low, high = bounds(crown)
centre = (low + high) / 2
bill_low, bill_high = bounds(bill)
front = (bill_low + bill_high) / 2 - centre
front.z = 0
front.normalize()
up = Vector((0, 0, 1))
right = up.cross(front)                      # the viewer's right when looking at the front of the cap
width = sum(abs(right[i]) * (high[i] - low[i]) for i in range(3))
height = high.z - low.z
print('FRONT', [round(v, 3) for v in front], 'WIDTH', round(width, 3), 'HEIGHT', round(height, 3))

# ---------- The artwork layer ----------
art = crown.copy()
art.data = crown.data.copy()
art.name = 'Artwork'
bpy.context.scene.collection.objects.link(art)
art.data.materials.clear()
art.data.materials.append(materials['Artwork'])

bm = bmesh.new()
bm.from_mesh(art.data)
flat = bm.loops.layers.uv.new('Artwork')

def flat_uv(point):
    offset = point - centre
    u = offset.dot(right) / (2 * ART_HALF_WIDTH * width) + 0.5
    v = ((point.z - low.z) / height - ART_BOTTOM) / (ART_TOP - ART_BOTTOM)
    return u, v

keep = []
for face in bm.faces:
    if face.normal.dot(front) < 0.15:
        continue
    # the crown has an inside surface too, and at the back of the cap that surface also faces forward
    if (face.calc_center_median() - centre).dot(front) <= 0:
        continue
    coords = [flat_uv(vert.co) for vert in face.verts]
    if all(-ART_MARGIN <= u <= 1 + ART_MARGIN and -ART_MARGIN <= v <= 1 + ART_MARGIN for u, v in coords):
        keep.append(face)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f not in keep], context='FACES')
# The editor raises stitched logos and patches by moving this layer's points outward, so it needs many
# more points than the crown has: every face is cut into an 8 by 8 grid.
bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
bm.normal_update()
for vert in bm.verts:
    vert.co += vert.normal * ART_LIFT * width
for face in bm.faces:
    for loop in face.loops:
        loop[flat].uv = flat_uv(loop.vert.co)
print('ARTWORK faces', len(bm.faces))
bm.to_mesh(art.data)
bm.free()

panel_aspect = (2 * ART_HALF_WIDTH * width) / ((ART_TOP - ART_BOTTOM) * height)
print('ARTWORK aspect', round(panel_aspect, 3))

# ---------- Face the viewer, stand on the ground, export ----------
turn = math.atan2(front.x, -front.y)         # rotate about Z so the front points to -Y (toward the viewer in glTF)
bpy.ops.object.select_all(action='SELECT')
bpy.context.view_layer.objects.active = crown
for obj in bpy.context.scene.objects:
    obj.rotation_euler = (0, 0, -turn)
bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
for obj in bpy.context.scene.objects:
    for poly in obj.data.polygons:
        poly.use_smooth = True

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
                          export_materials='EXPORT', export_texcoords=True, export_normals=True,
                          export_tangents=False, export_cameras=False, export_lights=False)
print('EXPORTED', OUT)
