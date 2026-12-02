# Builds public/base/head.glb from the ICT FaceKit light model (MIT, USC ICT) in source/ict-facekit.
# The scanned topology and shapes are used as published: face shapes chosen as weights of its identity modes,
# expressions are its own blendshapes (left and right summed).
# blender -b --factory-startup --python tools/build-head.py -- build <out.glb>
# blender -b --factory-startup --python tools/build-head.py -- look <out folder> '<json list of {name, w:{mode:weight}}>'
import bpy, json, os, sys, math
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
mode = args[0]
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'source', 'ict-facekit')

def verts(name):
    return np.array([l.split()[1:4] for l in open(os.path.join(SRC, name + '.obj')) if l.startswith('v ')], np.float64)

# Parts kept, by vertex range (README table); tear film, eye blend and occlusion shells are for film shaders, so left out.
PARTS = [('skin', 0, 11248), ('mouth', 11248, 13294), ('skin', 13294, 14062), ('mouth', 14062, 17039), ('teeth', 17039, 21451),
         ('sclera', 21451, 22221), ('iris', 22221, 23021), ('sclera', 23021, 23791), ('iris', 23791, 24591)]  # lashes are alpha-textured strips: solid without a texture, so left out
N = verts('generic_neutral_mesh')
faces, mats = [], []
for l in open(os.path.join(SRC, 'generic_neutral_mesh.obj')):
    if l.startswith('f '):
        idx = [int(t.split('/')[0]) - 1 for t in l.split()[1:]]
        part = next((p for p, a, b in PARTS if all(a <= i < b for i in idx)), None)
        if part:
            faces.append(idx); mats.append(part)
# The 'iris' part is the eyeball's whole front cap, coloured by a texture in the original; split it by distance
# from the eye's axis instead: pupil within 2 mm, iris within 5.9 mm (an adult iris is about 11.8 mm across), white beyond.
for i0, i1 in [(22221, 23021), (23791, 24591)]:
    c = N[i0:i1].mean(0)
    for k, fc in enumerate(faces):
        if mats[k] == 'iris' and i0 <= fc[0] < i1:
            d = np.linalg.norm(N[fc, :2].mean(0) - c[:2])
            mats[k] = 'pupil' if d < 0.2 else 'iris' if d < 0.59 else 'sclera'
# The sclera shell has a clear cornea over the iris; without an eye shader it hides the iris, so its front cap goes.
for a0, b0, i0, i1 in [(21451, 22221, 22221, 23021), (23021, 23791, 23791, 24591)]:
    iris = N[i0:i1]; c = iris.mean(0); r = np.linalg.norm(iris[:, :2] - c[:2], axis=1).max()
    def cap(f):
        return all(a0 <= i < b0 and np.linalg.norm(N[i, :2] - c[:2]) < r * 1.03 and N[i, 2] > c[2] - 0.05 for i in f)
    keep = [k for k, f in enumerate(faces) if not cap(f)]
    faces, mats = [faces[k] for k in keep], [mats[k] for k in keep]
used = sorted({i for f in faces for i in f})
remap = {o: n for n, o in enumerate(used)}
faces = [[remap[i] for i in f] for f in faces]
U = np.array(used)

RIM, ZF = [], 0.0
def to_blender(v):  # cm, y up, face toward +z  ->  metres, z up, face toward -y
    v = v[U] / 100.0
    out = np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)
    if RIM:
        out[RIM, 2] = ZF  # the bust's bottom edge, levelled so its cap is flat
    return out

ID = {i: verts('identity%03d' % i) - N for i in range(20)}
EXPR = {  # name: (shapes summed)
    'blink': ['eyeBlink_L', 'eyeBlink_R'], 'wide': ['eyeWide_L', 'eyeWide_R'], 'squint': ['eyeSquint_L', 'eyeSquint_R'],
    'cheeks': ['cheekSquint_L', 'cheekSquint_R'], 'smile': ['mouthSmile_L', 'mouthSmile_R'], 'frown': ['mouthFrown_L', 'mouthFrown_R'],
    'browDown': ['browDown_L', 'browDown_R'], 'browUp': ['browInnerUp_L', 'browInnerUp_R'], 'browOuter': ['browOuterUp_L', 'browOuterUp_R'],
    'lowerLip': ['mouthLowerDown_L', 'mouthLowerDown_R'], 'jawOpen': ['jawOpen'], 'mouthClose': ['mouthClose'],
}

def face_of(w):
    v = N.copy()
    for k, x in w.items():
        v += ID[int(k)] * x
    return v

bpy.ops.wm.read_factory_settings(use_empty=True)
me = bpy.data.meshes.new('head')
me.from_pydata([tuple(p) for p in to_blender(N)], [], faces)
me.update()
ob = bpy.data.objects.new('head', me)
bpy.context.scene.collection.objects.link(ob)
names = ['skin', 'mouth', 'teeth', 'sclera', 'iris', 'pupil', 'lashes']
colors = {'skin': (0.25, 0.13, 0.08, 1), 'mouth': (0.25, 0.08, 0.07, 1), 'teeth': (0.75, 0.70, 0.62, 1), 'sclera': (0.80, 0.76, 0.72, 1), 'iris': (0.06, 0.035, 0.02, 1), 'pupil': (0.005, 0.004, 0.004, 1), 'lashes': (0.03, 0.02, 0.015, 1)}
for n in names:
    m = bpy.data.materials.new(n); m.diffuse_color = colors[n]; me.materials.append(m)
# Close the open bottom of the bust so it does not look hollow from below.
import bmesh
bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
rim = [e for e in bm.edges if e.is_boundary and all(v.co.z < -0.12 for v in e.verts)]
RIM = sorted({v.index for e in rim for v in e.verts}); ZF = float(np.median([bm.verts[i].co.z for i in RIM]))
for i in RIM:
    bm.verts[i].co.z = ZF
made = bmesh.ops.holes_fill(bm, edges=rim, sides=0)['faces']
bm.to_mesh(me); bm.free()
mats = mats + ['cap'] * len(made)
print('BUST CAP faces', len(made), 'from', len(rim), 'rim edges')
for p, mt in zip(me.polygons, mats):
    p.material_index = names.index('skin' if mt == 'cap' else mt)
    p.use_smooth = mt != 'cap'

def set_basis(v):
    me.vertices.foreach_set('co', to_blender(v).ravel())
    me.update()

if mode == 'look':
    out, looks = args[1], json.loads(args[2])
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'MATERIAL'; sc.display.shading.show_cavity = True
    sc.render.resolution_x = sc.render.resolution_y = 360
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.lens = 85
    for look in looks:
        set_basis(face_of(look['w']))
        for view, (az, el) in {'f': (0, 0), 'q': (35, 0)}.items():
            d = 1.05
            cam.location = (d * math.sin(math.radians(az)), -d * math.cos(math.radians(az)), 0.02)
            cam.rotation_euler = (math.radians(90), 0, math.radians(az))
            sc.render.filepath = os.path.join(out, look['name'] + '-' + view + '.png')
            bpy.ops.render.render(write_still=True)
    sys.exit(0)

# build: the mean face as the base, then the two chosen faces, then expressions, as shape keys.
CHOSEN = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'head-faces.json')))
set_basis(N)
ob.shape_key_add(name='Basis')
for name, w in CHOSEN.items():
    k = ob.shape_key_add(name=name); k.data.foreach_set('co', to_blender(face_of(w)).ravel()); k.value = 0
for name, shapes in EXPR.items():
    v = N.copy()
    for s in shapes:
        v += verts(s) - N
    k = ob.shape_key_add(name=name); k.data.foreach_set('co', to_blender(v).ravel()); k.value = 0
bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
bpy.ops.export_scene.gltf(filepath=args[1], use_selection=True, export_texcoords=False, export_morph=True, export_morph_normal=True,
                          export_try_sparse_sk=True, export_materials='EXPORT', export_animations=False)
print('HEAD BUILT', os.path.getsize(args[1]), 'bytes', len(me.vertices), 'verts', [k.name for k in me.shape_keys.key_blocks])
