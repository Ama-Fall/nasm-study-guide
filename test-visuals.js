'use strict';
/* Visuals + data checks: node test-visuals.js */
const fs = require('fs'), path = require('path');
global.window = {};
require(path.join(__dirname, 'data.js'));
require(path.join(__dirname, 'visuals.js'));
const D = window.QUIZ_DATA, V = window.QUIZ_VISUALS;
let n = 0; const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
const ids = new Set(D.questions.map(q => q.id));
ok(D.questions.length === 151 && ids.size === 151, '151 unique questions');
ok(Object.keys(V.diagrams).length === 9, '9 diagrams');
for (const [k, d] of Object.entries(V.diagrams)) {
  const blank = d.svg(false), lab = d.svg(true);
  ok(!blank.includes('<text'), k + ' blank has zero text');
  ok(lab.includes('<text'), k + ' labelled has text');
  ok(blank.startsWith('<svg') && blank.endsWith('</svg>') && lab.endsWith('</svg>'), k + ' svg shape');
  ok(d.title && d.alt && d.blankAlt && d.caption, k + ' metadata');
  // no category accent colours in blank
  for (const c of ['#3fd8e8','#b79cff','#ff9a7a','#ff8fc0','#5ee6b0'])
    ok(!blank.toLowerCase().includes(c), k + ' blank neutral ' + c);
}
const covered = Object.keys(V.questions);
covered.forEach(id => {
  ok(ids.has(id), 'valid question ' + id);
  ok(!!V.diagrams[V.questions[id].pre] && !!V.diagrams[V.questions[id].post], 'diagram ' + id);
});
const bySet = s => D.questions.filter(q => (q.set || 'original') === s);
const cov = list => list.filter(q => V.questions[q.id]).length;
// answer-length audit, unchanged data
function audit(list) {
  let longest = 0, unique = 0; const pos = [0,0,0,0];
  list.forEach(q => { const L = q.choices.map(c => c.length), m = Math.max(...L);
    if (L[q.answer] === m) longest++;
    if (L[q.answer] === m && L.filter(x => x === m).length === 1) unique++;
    pos[q.answer]++; });
  return { n: list.length, longest, unique, pos };
}
const app = fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
ok(app.includes('questionVisual(q.id, answered)'), 'quiz renders visual by answered state');
ok(fs.readFileSync(path.join(__dirname,'index.html'),'utf8').includes('visuals.js'), 'index loads visuals');
const sw = fs.readFileSync(path.join(__dirname,'sw.js'),'utf8');
ok(sw.includes("'visuals.js'") && sw.includes('nasm-quiz-v11'), 'sw precaches, v11');
console.log(n + ' checks passed · 9 diagrams · coverage ' + covered.length + '/' + D.questions.length +
  ' (original ' + cov(bySet('original')) + '/' + bySet('original').length +
  ', expanded additions ' + cov(bySet('expanded-addition')) + '/' + bySet('expanded-addition').length + ')');
console.log('audit all', audit(D.questions), 'original', audit(bySet('original')));
console.log('per chapter', ['ch1','ch2','ch3'].map(c => c + ' ' +
  cov(D.questions.filter(q => q.chapter === c)) + '/' + D.questions.filter(q => q.chapter === c).length).join(' · '));
