// Short lessons. Each step sets up the figure; each lesson ends in a search.
export const LESSONS = [
  ['Gesture and line of action', 'One curve can carry the whole pose. Find it before any detail.', [
    ['Start with the curve', 'The gold line runs from crown to the standing foot. Follow it with your eye before you look at a single limb.', { pose: 'Arms raised dance', look: ['gesture'], view: '¾' }],
    ['Compare a closed pose', 'Here the curve folds forward. A forward curve reads as tired, inward or protective.', { pose: 'Tired', look: ['gesture'], view: 'Side' }],
    ['Straight against curved', 'A running body leans along its line. Try dragging the chest back and watch the energy drain away.', { pose: 'Run', look: ['gesture'], view: 'Side' }],
  ], 'dance'],
  ['Balance and weight', 'A standing body keeps its centre over its feet. A moving one lets it fall.', [
    ['The plumb line', 'The green line drops from the centre of weight. Standing still, it lands between or on the feet.', { pose: 'Neutral', look: ['balance'], view: 'Front' }],
    ['One leg takes over', 'When weight moves to one leg, the line moves over that foot and the trunk shifts to answer it.', { pose: 'Weight on one leg', look: ['balance', 'tilt'], view: 'Front' }],
    ['Falling on purpose', 'Running puts the centre ahead of the feet. The next step catches it.', { pose: 'Run', look: ['balance'], view: 'Side' }],
  ], 'walking standing'],
  ['Ribcage and pelvis', 'Two solid masses joined by a flexible waist. Most attitude comes from their angle to each other.', [
    ['Two tilts', 'Blue is the shoulder line, coral is the hip line. In a relaxed stance they tilt opposite ways.', { pose: 'Weight on one leg', look: ['tilt'], view: 'Front', model: 'Simple' }],
    ['Twist', 'Seen in three-quarter view, the two lines point in different directions. That difference is the twist.', { pose: 'Twist', look: ['tilt'], view: '¾', model: 'Simple' }],
    ['Grounded rhythm', 'Many dances across Africa and its diaspora work low, with bent knees and a forward trunk. The waist stays free.', { pose: 'Low dance', look: ['tilt', 'balance'], view: 'Side', model: 'Simple' }],
  ], 'dance twist'],
  ['Simple forms', 'See the body as a few solid pieces before you add anatomy.', [
    ['Pieces', 'Each piece has a front, a side and a top. Orbit slowly and name which you can see.', { pose: 'Neutral', look: [], view: '¾', model: 'Simple' }],
    ['The same pose, fleshed', 'Switch between Simple and Realistic. The big pieces stay put and the surface softens them.', { pose: 'Neutral', look: [], view: '¾', model: 'Realistic' }],
    ['From above', 'Looking down, tops of shoulders, chest and thighs open up while the sides shrink.', { pose: 'Sitting', look: [], view: 'Above', model: 'Simple' }],
  ], 'sitting'],
  ['Foreshortening', 'A limb pointing at you gets shorter and its near end gets bigger.', [
    ['Long lens', 'With an 85 mm lens, a punch toward you stays fairly even in size.', { pose: 'Punch', look: [], view: 'Front', lens: 85 }],
    ['Wide and close', 'With 24 mm from close up, the fist grows and the shoulder shrinks. The pose has not changed, only the distance.', { pose: 'Punch', look: [], view: 'Front', lens: 24 }],
    ['From below', 'A low camera makes legs dominate and hides the top of the head.', { pose: 'Confident', look: [], view: 'Below', lens: 24 }],
  ], 'boxing kick'],
  ['Light on deep skin', 'Dark skin is drawn by its highlights and reflected color as much as by its shadows.', [
    ['Find the shine', 'Highlights sit on forehead, cheekbone, collarbone, shoulder and shin. They describe the planes.', { pose: 'Looking up', look: [], view: '¾', model: 'Realistic', sun: [-0.5, 0.5] }],
    ['Edge light', 'With the sun to one side, the cool rim keeps the dark edge from sinking into shadow.', { pose: 'Looking up', look: [], view: '¾', model: 'Realistic', sun: [-0.95, 0.15] }],
    ['Top light', 'Overhead light hides the eyes and shows the skull. Keep shadow color alive, never flat black.', { pose: 'Looking up', look: [], view: 'Front', model: 'Realistic', sun: [0, 0.97] }],
  ], 'portrait standing'],
]
