# Exports the CC0 Blender base meshes without changing their shape.
# blender -b --factory-startup --disable-autoexec bundle.blend --python export-base.py -- <outDir>
import bpy, os, sys
from mathutils import Matrix, Vector

out = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out, exist_ok=True)
for name in ('License', 'README'):
    with open(os.path.join(out, name + '.txt'), 'w', encoding='utf-8') as f:
        f.write(bpy.data.texts[name].as_string())
picks = {
    'realistic': 'Body Female - Realistic',
    'simple': 'Body Female - Primitve (Realistic)',
}
sets = {k: [o for o in bpy.data.collections[c].all_objects if o.type == 'MESH'] for k, c in picks.items()}
for objs in sets.values():
    for o in objs:
        for m in o.modifiers:
            if m.type == 'MULTIRES':
                m.levels = 1
            elif m.type == 'SUBSURF':
                m.levels = 1
dg = None
for key, objs in sets.items():
    scene = bpy.data.scenes.new('out_' + key)
    bpy.context.window.scene = scene
    for o in objs:
        scene.collection.objects.link(o)
        o.hide_viewport = False
        o.hide_set(False)
    dg = bpy.context.evaluated_depsgraph_get()
    made = []
    for o in objs:
        ev = o.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, depsgraph=dg)
        me.transform(ev.matrix_world)
        if ev.matrix_world.determinant() < 0:
            me.flip_normals()
        me.materials.clear()
        me.shade_smooth()
        kind = 'eye' if '.eye' in o.name or 'GEO-eye_' in o.name else 'body'
        made.append(bpy.data.objects.new(f'{kind}_{len(made)}', me))
    pts = [v.co for m in made for v in m.data.vertices]
    lo = Vector([min(p[a] for p in pts) for a in range(3)])
    hi = Vector([max(p[a] for p in pts) for a in range(3)])
    shift = Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    for o in objs:
        scene.collection.objects.unlink(o)
    for m in made:
        m.data.transform(shift)
        scene.collection.objects.link(m)
        m.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, key + '.glb'), use_selection=True, export_materials='NONE', export_texcoords=False, export_animations=False, export_yup=True)
    print('EXPORTED', key, len(made), 'tris', sum(len(p.vertices) - 2 for m in made for p in m.data.polygons), 'height', round(hi.z - lo.z, 3))
