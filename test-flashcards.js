'use strict';
/* Flashcards and the bottom action bar: node test-flashcards.js
   Cards are derived from data.js only (Chapters 1-3 as present), fronts
   never leak their backs through a definition or a diagram, markings
   persist and ride in backup codes, old saves load intact, and the
   fixed bottom bar carries Quiz, Cards, Shop, and Progress. */
const fs = require('fs'), path = require('path');
global.window = global;
require(path.join(__dirname, 'data.js'));
require(path.join(__dirname, 'visuals.js'));
const Q = require(path.join(__dirname, 'app.js'));
let n = 0;
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b),
  m + ' (' + JSON.stringify(a) + ' vs ' + JSON.stringify(b) + ')');
const data = Q.normalizeData(global.QUIZ_DATA);
const cards = Q.buildFlashcards(data);
const index = Q.buildTermIndex(data.glossary), matcher = Q.termMatcher(index);

/* ---- counts, straight from the data ---- */
ok(data.questions.length === 126 && data.glossary.length === 113, 'data as present');
ok(cards.length === 239, '126 question cards and 113 terminology cards');
eq(cards.reduce((a, c) => (a[c.category] = (a[c.category] || 0) + 1, a), {}),
   { ch1: 42, ch2: 42, ch3: 42, terminology: 113 }, 'cards per category, Chapters 1-3 only');
ok(new Set(cards.map(c => c.id)).size === cards.length, 'stable unique card ids');
ok(Q.filterFlashcards(cards, {}, { questionSet: 'original' }).length === 158,
   'Original deck: 45 chapter cards and all terminology');
ok(Q.filterFlashcards(cards, {}, { questionSet: 'expanded' }).length === 239, 'Expanded deck');
ok(Q.filterFlashcards(cards, {}, { questionSet: 'expanded', category: 'ch2' }).length === 42,
   'category filter');
cards.forEach(c => ok(c.front && c.back, c.id + ' has both faces'));
/* Original wording already on the site, nothing rewritten. */
data.questions.forEach(q => {
  const c = cards.find(x => x.questionId === q.id);
  ok(c && c.id === 'card-' + q.id && c.front === q.q &&
     c.back === q.choices[q.answer] && c.detail === q.why, q.id + ' card is the site text');
});
data.glossary.forEach(g => {
  const c = cards.find(x => x.termId === g.id);
  ok(c && c.front === g.term && c.back === g.def, g.id + ' term card is the glossary text');
});

/* ---- no-leak fronts ---- */
let linkedFronts = 0;
cards.forEach(c => {
  const html = Q.flashcardFrontHTML(c, index, matcher);
  const guard = Q.flashcardFrontGuard(c, index, matcher);
  const terms = [...html.matchAll(/data-term="([^"]+)"/g)].map(m => m[1]);
  if (terms.length) linkedFronts++;
  terms.forEach(key => {
    const entry = index[key.replace(/&#39;/g, "'").replace(/&quot;/g, '"')];
    ok(entry && !guard[entry.id], c.id + ' front term not suppressed: ' + key);
    ok(!Q.definitionLeaks(entry, c.back + ' ' + c.detail),
       c.id + ' front definition cannot give the back away: ' + key);
  });
  if (c.termId) ok(!terms.length, c.id + ' a term card never defines itself on the front');
  /* The answer as a whole phrase is not sitting in the front. Word
     boundaries, so "150 minutes" is not the answer "50 minutes". */
  const esc = c.back.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  ok(c.kind === 'term' || !new RegExp('(^|[^A-Za-z0-9])' + esc + '([^A-Za-z0-9]|$)', 'i')
     .test(c.front), c.id + ' answer phrase not in the front');
});
ok(linkedFronts > 0, 'safe front terms stay tappable (' + linkedFronts + ' fronts)');
/* Backs link fully. */
ok(cards.some(c => Q.linkTerms(c.back + ' ' + c.detail, index, matcher)
   .includes('data-action="term"')), 'back definitions tappable');
/* Diagrams: the 9 existing ones, blank on a front, labelled on a back.
   Blank versions carry no text at all (test-visuals.js pins the art). */
const V = global.QUIZ_VISUALS;
ok(Object.keys(V.diagrams).length === 9, '9 diagrams');
const diagramCards = cards.filter(c => c.questionId && V.questions[c.questionId]);
ok(diagramCards.length === 56, '56 question cards carry a diagram');
diagramCards.forEach(c => {
  const a = V.questions[c.questionId];
  ok(!/<text/.test(V.diagrams[a.pre].svg(false)), c.id + ' front diagram has no labels');
  ok(/<text/.test(V.diagrams[a.post].svg(true)), c.id + ' back diagram is labelled');
});

/* ---- marking, XP once, persistence, backup ---- */
const save = { ...Q.defaultSave(), lifetimeXP: 100, spendableXP: 40, coins: 7 };
eq(Q.cardStats(cards, save.cardMarks),
   { total: 239, known: 0, learning: 0, unmarked: 239 }, 'fresh stats');
ok(Q.markCard(save, cards[0].id, 'learning', '2026-12-11').xp === 0, 'review again pays nothing');
ok(Q.markCard(save, cards[0].id, 'known', '2026-12-11').xp === 2, 'first Know it pays 2 XP');
ok(save.lifetimeXP === 102 && save.spendableXP === 42 && save.coins === 7,
   'XP up, coins never');
ok(Q.markCard(save, cards[0].id, 'learning', '2026-12-11').xp === 0 &&
   Q.markCard(save, cards[0].id, 'known', '2026-12-11').xp === 0,
   'remarking cannot farm the card');
save.cardMarks = {};   // a markings reset
ok(Q.markCard(save, cards[0].id, 'known', '2026-12-11').xp === 0,
   'a reset cannot farm it either, the rewarded list stands');
Q.markCard(save, cards[1].id, 'learning', '2026-12-11');
ok(!Q.markCard(save, cards[2].id, 'maybe').ok && !Q.markCard(save, '', 'known').ok,
   'bad marks refused');
eq(Q.cardStats(cards, save.cardMarks),
   { total: 239, known: 1, learning: 1, unmarked: 237 }, 'stats after marking');
ok(Q.filterFlashcards(cards, save.cardMarks,
   { questionSet: 'expanded', onlyLearning: true }).length === 1, 'review again filter');
const round = Q.decodeBackup(Q.encodeBackup(save));
eq(round.cardMarks, save.cardMarks, 'markings ride in the backup code');
eq(round.cardRewarded, save.cardRewarded, 'rewarded list rides too');
ok(round.lifetimeXP === 102 && round.coins === 7, 'backup numbers intact');
/* Unknown future card ids are kept; damaged marks fall away alone. */
const future = Q.sanitizeSave({ cardMarks: { 'card-ch9-q01': 'known', bad: 'yes', x: 3 },
  cardRewarded: ['card-ch9-q01', 'card-ch9-q01', null], lifetimeXP: 5 });
eq(future.cardMarks, { 'card-ch9-q01': 'known' }, 'future cards kept, damaged marks dropped');
eq(future.cardRewarded, ['card-ch9-q01'], 'rewarded list deduped');
ok(Q.cardStats(cards, future.cardMarks).known === 0, 'stats count only cards that exist');
/* An old save and an old backup, before cards existed. */
const old = Q.sanitizeSave({ version: 1, lifetimeXP: 1234, coins: 87, spendableXP: 200,
  bestStreak: 11, missedIds: ['ch1-q01'], equipped: {} });
eq([old.cardMarks, old.cardRewarded], [{}, []], 'old save starts unmarked');
ok(old.lifetimeXP === 1234 && old.coins === 87 && old.missedIds[0] === 'ch1-q01',
   'old save numbers intact');
const oldCode = Buffer.from(JSON.stringify({ marker: Q.BACKUP_MARKER, save: {
  version: 1, lifetimeXP: 777, coins: 12, spendableXP: 90 } }), 'utf8').toString('base64');
const restored = Q.decodeBackup(oldCode);
ok(restored.lifetimeXP === 777 && !Object.keys(restored.cardMarks).length,
   'pre-card backup restores intact');

/* ---- bottom action bar and screen wiring ---- */
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const bar = html.match(/<nav class="tab-bar" aria-label="Main">([\s\S]*?)<\/nav>/);
ok(bar, 'bottom bar is a labelled nav');
eq([...bar[1].matchAll(/data-screen="([^"]+)"/g)].map(m => m[1]),
   ['home', 'cards', 'shop', 'profile'], 'Practice, Cards, Shop, Progress');
['Practice', 'Cards', 'Shop', 'Progress'].forEach(w =>
  ok(bar[1].includes('<span>' + w + '</span>'), w + ' named in words, not icon alone'));
eq([...bar[1].matchAll(/id="(tab-[^"]+)"/g)].map(m => m[1]),
   ['tab-home', 'tab-cards', 'tab-shop', 'tab-profile'], 'tab ids');
ok((bar[1].match(/aria-hidden="true"/g) || []).length === 4, 'icons hidden from readers');
ok(/\.tab-bar \{\s*\n\s*position: fixed; left: 0; right: 0; bottom: 0/.test(css),
   'bar fixed to the bottom');
ok(!/\.tab-bar \{\s*\n\s*position: static/.test(css), 'no desktop top-nav relapse');
ok(css.includes('calc(8px + env(safe-area-inset-bottom))'), 'safe-area padding in the bar');
ok(css.includes('padding-bottom: calc(88px + env(safe-area-inset-bottom))'),
   'body padding clears the bar, so answers are never covered');
ok(css.includes('.tab-bar button[aria-current="page"]'), 'active state');
ok(css.includes('@media (max-width: 720px)') && css.includes('.tab-bar button { font-size: .72rem'),
   'phone width bar');
ok(app.includes("screen === 'cards') renderCards()") &&
   app.includes("['home', 'cards', 'shop', 'profile']"), 'cards screen routed and lit');
['fc-flip', 'fc-prev', 'fc-next', 'fc-mark', 'fc-category', 'fc-learning',
 'fc-shuffle', 'fc-unshuffle', 'fc-reset-confirm'].forEach(a =>
  ok(app.includes("'" + a + "'") || app.includes('"' + a + '"') || app.includes(a),
     a + ' wired'));
ok(app.includes('Know it') && app.includes('Review again'), 'marking words');
ok(app.includes('Only\n     the face showing is ever in the page') ||
   app.includes('the face showing is ever in the page'), 'one face in the page');
ok(css.includes('.flashcard-front') && css.includes('.flashcard-back') &&
   css.includes('prefers-reduced-motion'), 'card styles, reduced motion');
ok(fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8').includes('nasm-quiz-v11'),
   'service worker cache bumped');

console.log(n + ' checks passed · 239 cards (158 Original) · 56 with diagrams · ' +
  linkedFronts + ' fronts with safe tappable terms · bottom bar Practice/Cards/Shop/Progress');
