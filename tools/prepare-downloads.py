# Rejoins and reduces downloaded models; no reshaping.
# blender -b --factory-startup --disable-autoexec --python prepare-downloads.py -- <in.glb> <out.glb> <body|hair> <targetTris>
import bpy, sys
from mathutils import Matrix, Vector

src, out, kind, target = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.data.transform(o.matrix_world)
    o.parent = None
    o.matrix_world = Matrix()
    o.select_set(True)
ob = bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.join()
for o in list(bpy.data.objects):
    if o != ob:
        bpy.data.objects.remove(o)
size = max(ob.dimensions)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=size * 1e-5)
bpy.ops.object.mode_set(mode='OBJECT')
before = len(ob.data.polygons)
m = ob.modifiers.new('reduce', 'DECIMATE')
m.ratio = min(1, float(target) / before)
bpy.ops.object.modifier_apply(modifier=m.name)
ob.data.shade_smooth()
if ob.data.has_custom_normals:
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
vs = [v.co for v in ob.data.vertices]
lo = Vector([min(v[a] for v in vs) for a in range(3)])
hi = Vector([max(v[a] for v in vs) for a in range(3)])
c = (lo + hi) / 2
# Bodies stand on the floor; hair hangs from its crown.
ob.data.transform(Matrix.Translation((-c.x, -c.y, -lo.z if kind == 'body' else -hi.z)))
ob.name = 'body_0' if kind == 'body' else 'hair_0'
H = hi.z - lo.z
print('DONE', kind, before, '->', len(ob.data.polygons), 'size', [round(x, 3) for x in (hi - lo)])
for f in (0.03, 0.06, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 0.9):
    z = (H if kind == 'body' else 0) - f * H
    sl = [v.co for v in ob.data.vertices if abs(v.co.z - z) < 0.012 * H and (kind == 'hair' or abs(v.co.x) < 0.09 * H)]
    if sl:
        print('SLICE', f, 'n', len(sl), 'x', round(min(v.x for v in sl), 3), round(max(v.x for v in sl), 3), 'y', round(min(v.y for v in sl), 3), round(max(v.y for v in sl), 3))
for i in bpy.data.images:
    if i.size[0] > 1024:
        i.scale(1024, 1024)
ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, use_selection=True, export_materials='NONE' if kind == 'body' else 'EXPORT', export_texcoords=kind == 'hair', export_image_format='JPEG' if kind == 'hair' else 'AUTO', export_animations=False)
