# Binds the CC0 realistic hand to the 21-joint hand skeleton. The shape stays as its artist made it.
# blender -b --factory-startup --python rig-hand.py -- <folder with hand.json, views.json, found.json> <out.glb>
import bpy, json, os, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

d, out = sys.argv[sys.argv.index('--') + 1:][:2]
H, views, found = (json.load(open(os.path.join(d, f))) for f in ('hand.json', 'views.json', 'found.json'))
scale = views['scale']
verts = [Vector(v) for v in H['verts']]
tree = BVHTree.FromPolygons(verts, H['faces'])
best = [n for n in found if n.startswith('-y') and found[n]['score'] > 0.9]
J = np.zeros((21, 3))
spread = []
for k in range(21):
    pts = []
    for n in best:
        v, p = views['views'][n], found[n]['pts'][k]
        pts.append(np.array(v['right']) * (p[0] - 0.5) * scale + np.array(v['up']) * (0.5 - p[1]) * scale)
    m = np.mean(pts, 0)
    spread.append(float(np.max(np.linalg.norm(np.array(pts) - m, axis=1))))
    # Through the mesh from the face-on side: the middle of the flesh there.
    to = Vector(views['views'][best[0]]['to'])
    base = Vector(m) - to * Vector(m).dot(to)
    hits, o = [], base + to * 1.0
    for _ in range(12):
        loc, nor, i, dist = tree.ray_cast(o, -to)
        if loc is None:
            break
        hits.append(loc.dot(to))
        o = loc - to * 1e-5
    if len(hits) >= 2:
        # The thickest stretch along the ray.
        segs = [(hits[i], hits[i + 1]) for i in range(0, len(hits) - 1, 2)]
        a, b = max(segs, key=lambda s: abs(s[0] - s[1]))
        J[k] = base + to * ((a + b) / 2)
    else:
        loc, *_ = tree.find_nearest(base)
        J[k] = loc
print('JOINT SPREAD max', round(max(spread), 4), 'of scale', round(scale, 3))
PAR = {0: None}
for f in range(5):
    for s in range(4):
        PAR[1 + f * 4 + s] = 0 if s == 0 else f * 4 + s
names = {i: f'h{i}' for i in range(21)}
bones = [0] + [1 + f * 4 + s for f in range(5) for s in range(3)]
scene = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
me = bpy.data.meshes.new('hand')
me.from_pydata([tuple(v) for v in verts], [], H['faces'])
me.shade_smooth()
ob = bpy.data.objects.new('hand', me)
scene.collection.objects.link(ob)
arm = bpy.data.objects.new('rig', bpy.data.armatures.new('rig'))
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
for b in bones:
    e = arm.data.edit_bones.new(names[b])
    e.head = J[b]
    e.tail = J[9] if b == 0 else J[b + 1]
for b in bones:
    if PAR[b] is not None:
        arm.data.edit_bones[names[b]].parent = arm.data.edit_bones[names[PAR[b]]]
bpy.ops.object.mode_set(mode='OBJECT')
# Weights: the nearest finger only, blended along its own joints, so fingers never drag one another.
P = np.array([list(v) for v in verts])
def seg(a, b):
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1)
fd = {b: seg(J[b], J[b + 1]) for b in bones if b}
palm = np.min([seg(J[0], J[1 + f * 4]) for f in range(1, 5)] + [seg(J[5], J[9]), seg(J[9], J[13]), seg(J[13], J[17])], axis=0)
finger = np.array([[min(fd[1 + f * 4 + s][i] for s in range(3)) for f in range(5)] for i in range(len(P))])
W = np.zeros((len(P), 21))
for i in range(len(P)):
    f = int(finger[i].argmin())
    ds = {0: palm[i] * (1.0 if f else 1.15)}
    for s in range(3):
        ds[1 + f * 4 + s] = fd[1 + f * 4 + s][i]
    for b, x in ds.items():
        W[i, b] = 1 / (x + 0.0015) ** 5
    W[i] /= W[i].sum()
# Soften over neighbours.
nb = [set() for _ in P]
for fc in H['faces']:
    for a, b in zip(fc, fc[1:] + fc[:1]):
        nb[a].add(b); nb[b].add(a)
for _ in range(4):
    W = np.array([0.5 * W[i] + 0.5 * np.mean(W[list(nb[i])], axis=0) if nb[i] else W[i] for i in range(len(P))])
for b in bones:
    g = ob.vertex_groups.new(name=names[b])
    for i in np.nonzero(W[:, b] > 0.02)[0]:
        g.add([int(i)], float(W[i, b]), 'REPLACE')
ob.modifiers.new('a', 'ARMATURE').object = arm
ob.parent = arm
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=out, use_selection=True, export_materials='NONE', export_texcoords=False, export_animations=False, export_skins=True, export_rest_position_armature=True)
json.dump({'joints': [[float(p[0]), float(p[2]), float(-p[1])] for p in J], 'side': found[best[0]]['side']}, open(out.replace('.glb', '.json'), 'w'))
L = [float(np.linalg.norm(J[1 + f * 4 + s] - J[1 + f * 4 + s - 1 if s else 0])) for f in range(5) for s in range(4)]
print('HAND RIGGED bones', len(bones), 'bytes', os.path.getsize(out), 'finger lengths', [round(sum(L[f * 4 + 1:f * 4 + 4]), 3) for f in range(5)])
