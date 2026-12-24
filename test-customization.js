'use strict';
/* Character customization checks: node test-customization.js
   The three hashes below were re-captured for the Dec 11, 2026
   realism pass (muscle and fabric shading, shoe mesh, rack detail;
   same athlete, proportions, and midnight-indigo identity), and
   re-captured again for the Dec 23, 2026 Round 10 lighting model
   (a warm coral key wash and a cool cyan fill overlaid on the finished
   athlete in characterSVG; presentation only, no path, anchor,
   geometry, or appearance change), as the
   first three characterSVG calls in a fresh process, because clip ids
   count up per render. They must stay the first three calls here: an
   old save, an explicit default, and no appearance at all must each
   render that athlete byte for byte, so no save drifts. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Q = require(path.join(__dirname, 'app.js'));
let n = 0;
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b),
  m + ' (' + JSON.stringify(a) + ' vs ' + JSON.stringify(b) + ')');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const E = Q.DEFAULT_EQUIPPED, D = Q.DEFAULT_APPEARANCE;

/* ---- the default is the original athlete, exactly ---- */
const oldSave = Q.sanitizeSave({ version: 1, lifetimeXP: 1234, coins: 87,
  spendableXP: 200, currentStreak: 4, bestStreak: 11, totalAnswered: 90,
  totalCorrect: 71, questionSet: 'expanded', missedIds: ['ch1-q01'],
  ownedItems: ['top-hoodie'], equipped: { top: 'top-hoodie' } });
const baseline = [
  [Q.characterSVG({ ...E }),
   '9265896dc70cf3d8b2ac315af4953ac7ecc33f8cc671579dea16486a302753e2'],
  [Q.characterSVG({ ...E, top: 'top-hoodie', bottom: 'bottom-gradient',
      shoes: 'shoes-chunky', hat: 'hat-snapback', bag: 'bag-sling' },
      { appearance: { ...D } }),
   '463ea9755a8dadf6b18d7a140863a592bad74cd2d6e3c2a32810b81e07377988'],
  [Q.characterSVG({ ...E, top: 'top-prism-hoodie', glasses: 'glasses-violet' },
      { appearance: oldSave.appearance }),
   '3fa7f6afae0287526636409ab87e1e8e34b96d7af3d5a7b05a6564b3770e7f06']
];
baseline.forEach(([svg, hash], i) =>
  ok(sha(svg) === hash, 'default render ' + i + ' byte-identical to the realism-pass capture'));
eq(oldSave.appearance, D, 'old save gets the original athlete');
ok(oldSave.lifetimeXP === 1234 && oldSave.coins === 87 && oldSave.spendableXP === 200 &&
   oldSave.bestStreak === 11 && oldSave.questionSet === 'expanded' &&
   oldSave.equipped.top === 'top-hoodie' && oldSave.missedIds[0] === 'ch1-q01',
   'old save numbers, set, and gear intact');

/* ---- options and sliders: traits only, free, never shop items ---- */
const O = Q.APPEARANCE_OPTIONS;
eq(Object.keys(O).sort(), ['body', 'facialHair', 'hairColor', 'hairStyle', 'skin'],
   'trait fields, no race or gender field');
ok(O.skin.length === 8 && O.hairStyle.length === 7 && O.hairColor.length === 11 &&
   O.body.length === 3 && O.facialHair.length === 6, 'option counts');
['short', 'fade', 'curly', 'long', 'braids', 'bald', 'hijab'].forEach(id =>
  ok(O.hairStyle.some(o => o.id === id), 'hair style ' + id));
eq(O.facialHair.map(o => o.id),
   ['none', 'stubble', 'mustache', 'goatee', 'short-beard', 'full-beard'], 'facial hair styles');
eq(Object.keys(Q.APPEARANCE_SLIDERS).sort(), ['build', 'height', 'shape'], 'three sliders');
Object.values(Q.APPEARANCE_SLIDERS).forEach(c =>
  ok(c.min === 0 && c.max === 100 && c.step === 1, c.name + ' is 0 to 100 by 1'));
ok(D.height === 50 && D.shape === 50 && D.build === 25 && D.facialHair === 'stubble',
   'defaults are the original athlete, lean build included');
Object.values(O).flat().forEach(o => {
  ok(!Q.ITEM_BY_ID[o.id], o.id + ' is not a priced shop item');
  ok(o.price === undefined, o.id + ' has no price');
});
ok(Q.SHOP_ITEMS.length === 160 &&
   Q.SHOP_ITEMS.reduce((a, i) => a + i.price, 0) === 27885, 'shop and economy untouched');
O.skin.forEach(t => ['base', 'light', 'hi', 'shade', 'deep', 'line', 'lip', 'lipLine', 'lipHi']
  .forEach(k => ok(/^#[0-9a-f]{6}$/.test(t[k]), t.id + ' proper shading ' + k)));
ok(Q.appearanceSliderLabel('height', 0) === 'Much shorter' &&
   Q.appearanceSliderLabel('height', 50) === 'Average' &&
   Q.appearanceSliderLabel('height', 100) === 'Much taller' &&
   Q.appearanceSliderLabel('build', 0) === 'Slim' &&
   Q.appearanceSliderLabel('build', 25) === 'Lean' &&
   Q.appearanceSliderLabel('build', 100) === 'Big' &&
   Q.appearanceSliderLabel('shape', 0) === 'Subtle' &&
   Q.appearanceSliderLabel('shape', 100) === 'Defined', 'slider words');

/* ---- sanitize, and the pill version mapped onto the sliders ---- */
eq(Q.sanitizeAppearance(null), D, 'missing appearance');
eq(Q.sanitizeAppearance('x'), D, 'damaged appearance');
const partial = Q.sanitizeAppearance({ skin: 'tone-2', hairStyle: 'mohawk-9000',
  height: 140, build: -8, shape: '73', facialHair: 'yes', body: 'feminine', future: 1 });
ok(partial.skin === 'tone-2' && partial.height === 100 && partial.build === 0 &&
   partial.shape === 73 && partial.body === 'feminine',
   'known choices survive and sliders clamp');
ok(partial.hairStyle === D.hairStyle && partial.facialHair === 'stubble' && !('future' in partial),
   'unknown values fall back alone');
/* Every pill and on/off value an old save or backup can hold. */
eq(Q.sanitizeAppearance({ height: 'shorter', build: 'lean', facialHair: true }),
   { ...D, height: 13 }, 'shorter, lean, facial hair on');
eq(Q.sanitizeAppearance({ height: 'average', build: 'athletic', facialHair: false }),
   { ...D, build: 55, facialHair: 'none' }, 'average, athletic, facial hair off');
eq(Q.sanitizeAppearance({ height: 'taller', build: 'fuller' }),
   { ...D, height: 68, build: 80 }, 'taller and fuller');
ok(Math.abs(Q.heightShiftFor(13) - 38) < 1 && Math.abs(Q.heightShiftFor(68) + 11) < 1,
   'mapped pills land within a pixel of what they drew');
ok(Q.sanitizeAppearance({ height: 'giant', build: {}, shape: NaN }).height === 50,
   'damaged sliders fall back');

/* ---- backup codes, both directions and old ones ---- */
const custom = { skin: 'tone-8', hairStyle: 'hijab', hairColor: 'violet',
  body: 'feminine', build: 91, height: 7, shape: 100, facialHair: 'full-beard' };
const round = Q.decodeBackup(Q.encodeBackup({ ...Q.defaultSave(),
  lifetimeXP: 500, coins: 33, appearance: custom }));
eq(round.appearance, custom, 'sliders and facial hair ride in the backup code');
ok(round.lifetimeXP === 500 && round.coins === 33, 'backup numbers intact');
const oldCode = Buffer.from(JSON.stringify({ marker: Q.BACKUP_MARKER, save: {
  version: 1, lifetimeXP: 777, coins: 12, spendableXP: 90, totalAnswered: 40,
  totalCorrect: 30, missedIds: ['ch2-q03'] } }), 'utf8').toString('base64');
const restored = Q.decodeBackup(oldCode);
eq(restored.appearance, D, 'pre-customization backup lands on the original athlete');
ok(restored.lifetimeXP === 777 && restored.coins === 12 &&
   restored.missedIds[0] === 'ch2-q03', 'pre-customization backup numbers intact');
const pillCode = Buffer.from(JSON.stringify({ marker: Q.BACKUP_MARKER, save: {
  version: 1, lifetimeXP: 321, coins: 9, appearance: { skin: 'tone-4', hairStyle: 'curly',
    hairColor: 'brown', body: 'neutral', build: 'fuller', height: 'taller', facialHair: false } } }),
  'utf8').toString('base64');
const pill = Q.decodeBackup(pillCode);
eq(pill.appearance, { skin: 'tone-4', hairStyle: 'curly', hairColor: 'brown', body: 'neutral',
  build: 80, height: 68, shape: 50, facialHair: 'none' }, 'pill backup mapped, nothing lost');
ok(pill.lifetimeXP === 321 && pill.coins === 9, 'pill backup numbers intact');

/* ---- the warp, measured ---- */
ok(Q.shapeFor(D) === null, 'default shape skips the warp entirely');
const fem = Q.shapeFor({ ...D, body: 'feminine' });
const femMax = Q.shapeFor({ ...D, body: 'feminine', shape: 100 });
const neu = Q.shapeFor({ ...D, body: 'neutral' });
const mascMax = Q.shapeFor({ ...D, shape: 100 });
ok(Q.widthAt(fem, 118) <= 0.86 && Q.widthAt(fem, 195) <= 0.86 && Q.widthAt(fem, 255) >= 1.10,
   'feminine, clearly: narrow shoulders and waist, wide hips');
ok(Q.widthAt(fem, 150) > Q.widthAt(fem, 195) && Q.widthAt(fem, 86) < 0.92 &&
   Q.widthAt(fem, 104) < 0.86, 'feminine chest over the waist, softer jaw, slimmer neck');
ok(Q.widthAt(fem, 248) > 1.05, 'a top hem drapes over those hips, no shelf');
ok(Q.widthAt(femMax, 255) > Q.widthAt(fem, 255) && Q.widthAt(femMax, 195) < Q.widthAt(fem, 195) &&
   Q.widthAt(femMax, 195) >= 0.78, 'defined is more, never a caricature');
ok(Q.widthAt(mascMax, 118) > 1.07 && Q.widthAt(mascMax, 104) > 1.1 &&
   Q.widthAt(mascMax, 86) > 1.04 && Q.widthAt(mascMax, 195) < 1 && Q.widthAt(mascMax, 255) < 1,
   'defined masculine: jaw, neck, shoulders up, waist and hips in');
ok(Q.widthAt(neu, 118) > Q.widthAt(fem, 118) && Q.widthAt(neu, 118) < 1 &&
   Q.widthAt(neu, 255) > 1 && Q.widthAt(neu, 255) < Q.widthAt(fem, 255), 'neutral between');
/* Subtle is one shared figure, so the shape slider means the same
   thing on every body. */
const subtle = O.body.map(b => Q.shapeFor({ ...D, body: b.id, shape: 0 }).width);
eq(subtle[0], subtle[1], 'subtle masculine meets neutral');
eq(subtle[1], subtle[2], 'subtle neutral meets feminine');
ok(Q.widthAt(femMax, 30) === 1 && Q.widthAt(Q.shapeFor({ ...D, build: 100 }), 30) === 1,
   'the crown is never widened, so hats always sit as drawn');
/* Build: slimmer than the original below 25, much bigger than the old
   fuller pill (waist 1.14) at the top, and monotone all the way. */
ok(Q.widthAt(Q.shapeFor({ ...D, build: 0 }), 195) < 0.93, 'slim below the original');
ok(Q.widthAt(Q.shapeFor({ ...D, build: 100 }), 195) >= 1.24 &&
   Q.widthAt(Q.shapeFor({ ...D, build: 100 }), 118) >= 1.13, 'big well past the old fuller pill');
let lastWaist = 0;
for (let v = 0; v <= 100; v += 5) {
  const w = v === 25 ? 1 : Q.widthAt(Q.shapeFor({ ...D, build: v }), 195);
  ok(w >= lastWaist, 'build never shrinks as the slider rises at ' + v);
  lastWaist = w;
}
ok(Q.widthAt(Q.shapeFor({ ...D, build: 55 }), 118) >
   Q.widthAt(Q.shapeFor({ ...D, build: 55 }), 195), 'athletic adds shoulders before waist');
/* Height: 52 down to 30 up, against the pills and their 38 and 11. */
ok(Q.heightShiftFor(0) === 52 && Q.heightShiftFor(50) === 0 && Q.heightShiftFor(100) === -30,
   'height range much wider than the pills');
[52, -30].forEach(shift => {
  ok(Q.heightShiftAt(shift, 0) === shift && Q.heightShiftAt(shift, 100) === shift,
     'head rigid at shift ' + shift);
  ok(Q.heightShiftAt(shift, 480) === 0 && Q.heightShiftAt(shift, 512) === 0,
     'shoes planted at shift ' + shift);
  let last = -Infinity;
  for (let y = 0; y <= 540; y += 5) {
    const moved = y + Q.heightShiftAt(shift, y);
    ok(moved > last, 'height mapping never folds at y=' + y);
    last = moved;
  }
});
/* No hat clips: the pom beanie top (local y 4, head scaled .94 about
   the chin) keeps headroom inside the stage at every height, because
   the stage grows upward and the card gets taller. */
for (let v = 0; v <= 100; v++) {
  const shift = Q.heightShiftFor(v), top = Q.stageTopFor(shift);
  ok(100 + 0.94 * (4 + shift - 100) >= top + 3, 'pom headroom at height ' + v);
  ok(top <= 0, 'stage only ever grows upward at ' + v);
}
eq(Q.stageViewBox(D), '0 0 320 540', 'default stage untouched');
ok(Q.stageViewBox({ ...D, height: 100 }) === '0 -22 320 562', 'tall stage grows 22 pixels');
ok(Q.characterSVG({ ...E, hat: 'hat-pom' }, { appearance: { ...D, height: 100 } })
   .includes('viewBox="0 -22 320 562"'), 'tall render uses the grown stage');
ok(Q.characterSVG({ ...E }, { appearance: { ...D, height: 100 }, viewBox: '0 0 320 540' })
   .includes('viewBox="0 -22 320 562"'), 'whole-portrait previews grow too');
/* Symmetry is why mirrored limbs need no special case. */
const sym = Q.warpSVG('<path d="M100 255 L220 255"/>', fem);
const nums = sym.match(/-?\d*\.?\d+/g).map(Number);
ok(Math.abs((nums[0] + nums[2]) - 320) < 0.02, 'warp symmetric about the centre line');
/* A garment and its own clip move together, so prints cannot spill. */
const d = 'M120 103 C112 160 118 210 120 248 H200 V103 Z';
const clipped = Q.warpSVG('<clipPath id="a"><path d="' + d + '"/></clipPath>' +
  '<path d="' + d + '"/>', Q.shapeFor({ ...D, body: 'feminine', build: 100, height: 0, shape: 100 }));
const ds = [...clipped.matchAll(/ d="([^"]*)"/g)].map(m => m[1]);
ok(ds[0] === ds[1] && ds[0] !== d, 'clip and garment warped identically');
const tricky = Q.warpSVG('<path d="M132 186 H148 l5-12 8 24 5-12 h22 v10 ' +
  'A8 8 0 0 1 200 200 Q210 220 200 240 T180 260 Z"/>' +
  '<rect x="120" y="230" width="80" height="18"/><circle cx="160" cy="194" r="15"/>' +
  '<ellipse cx="136" cy="72" rx="4.2" ry="7.5"/>', fem);
ok(!/NaN|undefined|Infinity/.test(tricky) && tricky.includes('Z'), 'tricky path warps cleanly');
ok(Q.warpSVG('<path d="' + d + '"/>', null) === '<path d="' + d + '"/>', 'no shape, no touch');

/* ---- every extreme renders, and every item fits a changed body ---- */
function valid(svg, label) {
  ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), label + ' svg shape');
  ok(!/NaN|undefined|Infinity|\[object/.test(svg), label + ' no broken numbers');
  const ids = [...svg.matchAll(/ id="([^"]*)"/g)].map(m => m[1]);
  ok(new Set(ids).size === ids.length, label + ' unique ids');
  [...svg.matchAll(/ d="([^"]*)"/g)].forEach(m =>
    ok(/^[MLHVCSTQAZmlhvcstqaz0-9 .,-]+$/.test(m[1]) && m[1].trim(), label + ' path data'));
  [...svg.matchAll(/ d="([^"]*)"/g)].forEach(m => {
    (m[1].match(/-?\d*\.?\d+/g) || []).map(Number).forEach(v =>
      ok(v > -70 && v < 640, label + ' coordinate in range: ' + v));
  });
}
let combos = 0;
/* Min and max height, min and max build, every body, every shape end. */
for (const body of O.body) for (const shape of [0, 50, 100])
  for (const build of [0, 100]) for (const height of [0, 100]) {
    valid(Q.characterSVG({ ...E, top: 'top-hoodie', bag: 'bag-sling', hat: 'hat-pom' },
      { appearance: { ...D, body: body.id, shape, build, height } }),
      [body.id, shape, build, height].join('/'));
    combos++;
  }
for (const body of O.body) for (const hair of O.hairStyle) {
  valid(Q.characterSVG({ ...E }, { appearance: { ...D, body: body.id, shape: 100,
    build: 100, height: 100, hairStyle: hair.id, facialHair: 'full-beard' } }),
    body.id + '/' + hair.id + ' at the extremes');
  combos++;
}
ok(combos === 57, 'every body extreme and hair rendered');
O.skin.forEach(t => {
  const svg = Q.characterSVG({ ...E }, { appearance: { ...D, skin: t.id } });
  ok(svg.includes(t.base) && svg.includes(t.shade) && svg.includes(t.lip),
     t.id + ' base, shading, and lips all used');
});
O.hairColor.forEach(c =>
  ok(Q.characterSVG({ ...E }, { appearance: { ...D, hairColor: c.id, hairStyle: 'long' } })
    .includes(c.main), 'hair colour ' + c.id));
/* Facial hair: each style its own art in the hair colour, stubble the
   original shadow, none bare, all hidden under a hijab. */
const beardOf = (style, extra) => Q.characterSVG({ ...E },
  { appearance: { ...D, facialHair: style, hairColor: 'auburn', ...(extra || {}) } });
const auburn = O.hairColor.find(c => c.id === 'auburn');
ok(beardOf('stubble').includes('opacity=".26"'), 'stubble is the original shadow');
['mustache', 'goatee', 'short-beard', 'full-beard'].forEach(style => {
  ok(beardOf(style).includes(auburn.beard), style + ' follows the hair colour');
  ok(beardOf(style) !== beardOf('none'), style + ' drawn');
  valid(beardOf(style, { build: 100, shape: 100, height: 100 }), style + ' at the extremes');
});
ok(new Set(O.facialHair.map(o => beardOf(o.id).replace(/(sky|to|lg|gr|shc)\d+/g, ''))).size === 6,
   'six styles, six different faces');
ok(!beardOf('none').includes('opacity=".26"'), 'none is bare');
O.facialHair.forEach(o =>
  ok(beardOf(o.id, { hairStyle: 'hijab' }).replace(/(sky|to|lg|gr|shc)\d+/g, '') ===
     beardOf('none', { hairStyle: 'hijab' }).replace(/(sky|to|lg|gr|shc)\d+/g, ''),
     o.id + ' hidden under a hijab'));
ok(Q.sanitizeAppearance({ hairStyle: 'hijab', facialHair: 'goatee' }).facialHair === 'goatee',
   'the pick is kept under a hijab');
/* Every one of the 160 items on a changed body, rotating through the
   extremes, plus every top and bottom on every body at max size. */
Q.SHOP_ITEMS.forEach((item, i) => {
  valid(Q.characterSVG({ ...E, [item.slot]: item.id }, { appearance: { ...D,
    body: O.body[i % 3].id, shape: [0, 50, 100][i % 3],
    build: [0, 100, 55, 100][i % 4], height: [0, 100, 100, 0][i % 4],
    hairStyle: O.hairStyle[i % 7].id, facialHair: O.facialHair[i % 6].id,
    skin: O.skin[i % 8].id } }), item.id + ' on a changed body');
});
Q.SHOP_ITEMS.filter(i => i.slot === 'top' || i.slot === 'bottom').forEach(item =>
  O.body.forEach(b => valid(Q.characterSVG({ ...E, [item.slot]: item.id },
    { appearance: { ...D, body: b.id, build: 100, height: 100, shape: 100 } }),
    item.id + '/' + b.id + ' max')));

/* ---- wiring ---- */
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const calls = [...app.matchAll(/characterSVG\((?:save\.equipped|preview), \{[^}]*\}/g)];
ok(calls.length === 5 && calls.every(m => m[0].includes('appearance: save.appearance')),
   'home, profile, shop, previews, and the live slider stage all show the picked athlete');
ok(app.includes('appearancePicker()') && app.includes("action === 'appearance'"),
   'picker in the shop, with a handler');
ok(app.includes('data-appearance-slider') && app.includes("addEventListener('input'") &&
   app.includes('data-athlete-stage') && app.includes('aria-valuetext'),
   'live sliders redraw the stage during a drag');
ok(app.includes("action === 'appearance-reset'"), 'reset to the original athlete');
ok(app.includes('chestDrapeSVG') && app.includes("a.body==='feminine'") &&
   app.includes("a.body==='masculine' && a.shape > 50"),
   'chest drape on feminine and defined masculine only, never the default');
ok(app.includes('heightShiftAt(shift, box[1] + box[3] / 2)'),
   'preview crops follow a shorter or taller athlete');
const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
ok(css.includes('.swatch.selected') && css.includes('.appearance-slider'), 'swatch and slider styles');
ok(fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8').includes('nasm-quiz-v11'),
   'service worker cache bumped');

console.log(n + ' checks passed · 57 body extremes and hair combinations · ' +
  '160 items on changed bodies · default byte-identical to the realism-pass capture');
