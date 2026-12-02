# Binds both CC0 bodies to one skeleton taken from the Simple body's own pivots. Shapes stay as made.
# blender -b --factory-startup --disable-autoexec bundle.blend --python rig-bodies.py -- <outDir>
import bpy, math, os, sys
from mathutils import Matrix, Vector

out = sys.argv[sys.argv.index('--') + 1]
sex = (sys.argv[sys.argv.index('--') + 2:] + ['female'])[0]
MALE = sex == 'male'
simple_src = [o for o in bpy.data.collections[f'Body {sex.title()} - Primitve (Realistic)'].all_objects if o.type == 'MESH']
real_src = [o for o in bpy.data.collections[f'Body {sex.title()} - Realistic'].all_objects if o.type == 'MESH']
for o in simple_src + real_src:
    for m in o.modifiers:
        if m.type in ('MULTIRES', 'SUBSURF'):
            m.levels = 1
pivot = {}
def short(n):
    side = n[-2:] if n[-2:] in ('.L', '.R') else ''
    return n.replace('GEO-', '').split('_primit')[0].split('_female')[0].split('_male')[0].replace('teo', 'toe').replace('foot.005', 'foot').removesuffix('.L').removesuffix('.R') + side
for o in simple_src:
    pivot[short(o.name)] = o.matrix_world.translation.copy()

def piece_bone(n):
    s = n[-2:] if n[-2:] in ('.L', '.R') else ''
    k = n[:-2] if s else n
    if k in ('pelvis',): return 'pelvis'
    if k == 'belly': return 'spine'
    if k in ('chest', 'breasts'): return 'chest'
    if k == 'neck': return 'neck'
    if k in ('shoulder', 'arm_upper'): return 'upperArm' + s
    if k == 'arm_lower': return 'foreArm' + s
    if k == 'leg_upper': return 'thigh' + s
    if k == 'leg_lower': return 'shin' + s
    if k == 'foot' or k.startswith('toe'): return 'foot' + s
    if k == 'hand' or k.startswith('finger') or k == 'thumb': return 'hand' + s
    return 'head'

def joints(shift):
    p = {k: v + shift for k, v in pivot.items()}
    J = {'pelvis': p['pelvis'], 'spine': p['belly'] + Vector((0, 0, 0.02)), 'chest': p['chest'], 'neck': p['neck'], 'head': p['head']}
    for s in ('.L', '.R'):
        J['upperArm' + s], J['foreArm' + s], J['hand' + s] = p['shoulder' + s], p['arm_lower' + s], p['hand' + s]
        J['handEnd' + s] = p['finger_middle' + s]
        J['thigh' + s], J['shin' + s], J['foot' + s] = p['leg_upper' + s], p['leg_lower' + s], p['foot' + s]
        J['footEnd' + s] = p['toe_big' + s]
    J['headEnd'] = J['head'] + Vector((0, 0, 0.17))
    return J

PARENT = {'pelvis': None, 'spine': 'pelvis', 'chest': 'spine', 'neck': 'chest', 'head': 'neck'}
TAIL = {'pelvis': None, 'spine': 'chest', 'chest': 'neck', 'neck': 'head', 'head': 'headEnd'}
for s in ('.L', '.R'):
    PARENT.update({'upperArm' + s: 'chest', 'foreArm' + s: 'upperArm' + s, 'hand' + s: 'foreArm' + s, 'thigh' + s: 'pelvis', 'shin' + s: 'thigh' + s, 'foot' + s: 'shin' + s})
    TAIL.update({'upperArm' + s: 'foreArm' + s, 'foreArm' + s: 'hand' + s, 'hand' + s: 'handEnd' + s, 'thigh' + s: 'shin' + s, 'shin' + s: 'foot' + s, 'foot' + s: 'footEnd' + s})

def bake(objs, scene):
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
        n = bpy.data.objects.new('tmp', me)
        n['src'] = short(o.name) if o in simple_src else o.name
        made.append(n)
    return made

for key, objs in (('simple', simple_src), ('realistic', real_src)):
    scene = bpy.data.scenes.new(key)
    bpy.context.window.scene = scene
    for o in objs:
        scene.collection.objects.link(o)
        o.hide_viewport = False
        o.hide_set(False)
    made = bake(objs, scene)
    for o in objs:
        scene.collection.objects.unlink(o)
    pts = [v.co for m in made for v in m.data.vertices]
    lo = Vector([min(q[a] for q in pts) for a in range(3)])
    hi = Vector([max(q[a] for q in pts) for a in range(3)])
    shift = Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    for m in made:
        m.data.transform(Matrix.Translation(shift))
        scene.collection.objects.link(m)
    if key == 'simple':
        base = shift.copy()
    J = joints(base)
    if key == 'realistic':
        # Arms hang a little closer; swing the arm joints, then centre them in the flesh.
        body = max(made, key=lambda m: len(m.data.vertices))
        # How far this body's arms hang from the mannequin's: the swing that centres elbow and wrist in the flesh.
        SWING = 6.5
        if MALE:
            def off(deg):
                t = 0
                for k, rad in (('foreArm.L', 0.07), ('hand.L', 0.05)):
                    q = J['upperArm.L'] + Matrix.Rotation(math.radians(deg), 4, 'Y') @ (J[k] - J['upperArm.L'])
                    near = [v.co for v in body.data.vertices if (v.co - q).length < rad]
                    t += (sum(near, Vector()) / len(near) - q).length if len(near) > 30 else 0.2
                return t
            SWING = min((x * 0.5 for x in range(-30, 41)), key=off)
            print('SWING', SWING, round(off(SWING), 4))
        for s, sign in (('.L', 1), ('.R', -1)):
            c = J['upperArm' + s]
            r = Matrix.Rotation(math.radians(SWING * sign), 4, 'Y')
            for k in ('foreArm', 'hand', 'handEnd'):
                J[k + s] = c + r @ (J[k + s] - c)
            for k, rad in (('foreArm', 0.06), ('hand', 0.04)):
                for _ in range(4):
                    near = [v.co for v in body.data.vertices if (v.co - J[k + s]).length < rad]
                    if near:
                        J[k + s] = sum(near, Vector()) / len(near)
    arm = bpy.data.objects.new('rig', bpy.data.armatures.new('rig'))
    scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    for b, par in PARENT.items():
        e = arm.data.edit_bones.new(b)
        e.head = J[b]
        e.tail = J[TAIL[b]] if TAIL[b] else J[b] + Vector((0, 0, -0.1))
    for b, par in PARENT.items():
        if par:
            arm.data.edit_bones[b].parent = arm.data.edit_bones[par]
    bpy.ops.object.mode_set(mode='OBJECT')
    rigid = made if key == 'simple' else [m for m in made if '.eye' in m['src']]
    for m in rigid:
        g = m.vertex_groups.new(name=piece_bone(m['src']) if key == 'simple' else 'head')
        g.add(range(len(m.data.vertices)), 1, 'REPLACE')
        m.modifiers.new('a', 'ARMATURE').object = arm
        m.parent = arm
    if key == 'realistic':
        # Weights come from the Simple body's pieces, with its arms swung to match, then softened at the joints.
        proxy = bpy.data.objects.new('proxy', bpy.data.scenes['simple'].objects['body'].data.copy())
        for g in bpy.data.scenes['simple'].objects['body'].vertex_groups:
            proxy.vertex_groups.new(name=g.name)
        scene.collection.objects.link(proxy)
        J0 = joints(base)
        gname = [g.name for g in proxy.vertex_groups]
        for v in proxy.data.vertices:
            n = gname[v.groups[0].group]
            if n[:-2] in ('upperArm', 'foreArm', 'hand'):
                c = J0['upperArm' + n[-2:]]
                r = Matrix.Rotation(math.radians(SWING if n.endswith('.L') else -SWING), 4, 'Y')
                v.co = c + r @ (v.co - c)
        for b in PARENT:
            body.vertex_groups.new(name=b)
        dt = body.modifiers.new('t', 'DATA_TRANSFER')
        dt.object, dt.use_vert_data = proxy, True
        dt.data_types_verts = {'VGROUP_WEIGHTS'}
        dt.vert_mapping = 'POLYINTERP_NEAREST'
        dt.layers_vgroup_select_src = 'ALL'
        dt.layers_vgroup_select_dst = 'NAME'
        bpy.ops.object.select_all(action='DESELECT')
        body.select_set(True)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier='t')
        bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
        bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=28, expand=0)
        bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        bpy.data.objects.remove(proxy)
        body.modifiers.new('a', 'ARMATURE').object = arm
        body.parent = arm
        bare = sum(1 for v in body.data.vertices if not v.groups)
        print('WEIGHTS bare', bare, 'of', len(body.data.vertices))
    # Join into body and eyes so the app draws few objects.
    for name, group in (('eye', [m for m in made if 'eye' in m['src'] and 'eyelid' not in m['src']]), ('body', [m for m in made if not ('eye' in m['src'] and 'eyelid' not in m['src'])])):
        bpy.ops.object.select_all(action='DESELECT')
        for m in group:
            m.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        group[0].name = name
    bpy.ops.object.select_all(action='SELECT')
    path = os.path.join(out, key + ('-m' if MALE else '') + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_materials='NONE', export_texcoords=False, export_animations=False, export_skins=True, export_def_bones=False, export_rest_position_armature=True)
    print('RIGGED', key, os.path.getsize(path), 'height', round(hi.z - lo.z, 3), 'bones', len(PARENT), 'pivots', len(pivot))
