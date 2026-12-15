'use strict';
/* Sound effects and tab-state preservation: node test-sounds.js

   The pure player is checked directly, then the real app.js is booted
   in a VM with stub data, a stub DOM, and a fake AudioContext that
   records every oscillator. Clicks go through the app's own document
   click handler, so correct, wrong, power-up, streak, level-up,
   finish, and purchase are the real hooks firing, each exactly once,
   and the Practice / Flashcards / Shop tab tour proves the run, card,
   shop place, and scroll all survive. Reduced motion is stubbed on,
   so celebration animation stays out of the way. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const Q = require('./app.js');
const CODE = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
let n = 0;
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b),
  m + ' (' + JSON.stringify(a) + ' vs ' + JSON.stringify(b) + ')');
const round = v => Math.round(v * 1000) / 1000;

/* Six original questions with an expanded addition interleaved, so the
   question-set switch has a different index for the same card. */
function stubQuestion(id, tag, set) {
  return { id, chapter: 'ch1', set, q: 'Question' + tag + ' asks something plain?',
    choices: ['Right' + tag, 'Wrong' + tag + 'A', 'Wrong' + tag + 'B', 'Wrong' + tag + 'C'],
    answer: 0, why: 'Because' + tag + '.', wrong: [null, 'No.', 'No.', 'No.'] };
}
function applyData(s) {
  s.QUIZ_DATA = { version: 1, glossary: [],
    chapters: [{ id: 'ch1', number: 1, title: 'Chapter One' }],
    questions: [stubQuestion('q1', '1', 'original'),
                stubQuestion('x1', 'X1', 'expanded-addition'),
                stubQuestion('q2', '2', 'original'), stubQuestion('q3', '3', 'original'),
                stubQuestion('q4', '4', 'original'), stubQuestion('q5', '5', 'original'),
                stubQuestion('q6', '6', 'original'),
                stubQuestion('x2', 'X2', 'expanded-addition')] };
  s.QUIZ_VISUALS = { diagrams: {}, questions: {} };
}
const START_MODE = 'all', POWER_ACTION = 'power-up', FIRST_POWER = 'clear-one';
const BUY_POWER_ACTION = 'buy-power-up', BUY_POWER_ID = 'clear-one';
const EXCHANGE_AMOUNT = '10';
const SEED_MAIN = { coins: 500, spendableXP: 50 };
const PAID_ITEM = Q.SHOP_ITEMS.find(i => i.price > 0 && i.slot === 'top');
function setShopFilter(t) {
  t.act('shop-category', { 'data-category': 'shoes' });
  t.change({ id: 'shop-sort', value: 'price-high',
             getAttribute: k => k === 'data-shop-filter' ? 'sort' : null });
}

/* ---- the patterns and the player, pure ---- */
eq(Object.keys(Q.SOUND_PATTERNS).sort(),
   ['correct', 'finish', 'level-up', 'power-up', 'purchase', 'streak', 'wrong'],
   'seven sounds');
ok(new Set(Object.values(Q.SOUND_PATTERNS).map(p => JSON.stringify(p))).size === 7,
   'every sound is distinct');
ok(Q.SOUND_PATTERNS.correct.length === 2 &&
   Q.SOUND_PATTERNS.correct[1][0] > Q.SOUND_PATTERNS.correct[0][0],
   'correct is a short bright two-note lift');
ok(Q.SOUND_PATTERNS.wrong.every(note => note[0] < 250 && note[4] <= 0.07),
   'wrong stays soft and low');
Object.entries(Q.SOUND_PATTERNS).forEach(([name, pattern]) => {
  ok(pattern.every(note => note[4] <= 0.11 && note[2] <= 0.4),
     name + ' is modest in volume and length');
});
[3, 5, 10, 15, 20, 30, 40, 50].forEach(s => ok(Q.isStreakMilestone(s), 'milestone ' + s));
[0, 1, 2, 4, 6, 9, 11, 25].forEach(s => ok(!Q.isStreakMilestone(s), 'not a milestone ' + s));
ok(Q.createSoundPlayer({}).play('correct') === false, 'no Web Audio: a quiet no-op');
ok(Q.createSoundPlayer({ audioContext: function () { throw new Error('blocked'); } })
     .play('correct') === false, 'a throwing AudioContext: a quiet no-op');
ok(Q.createSoundPlayer({}).play('nonsense') === false, 'an unknown sound: a quiet no-op');
{
  const map = new Map();
  const storage = { getItem: k => map.has(k) ? map.get(k) : null,
                    setItem: (k, v) => map.set(k, v) };
  const p = Q.createSoundPlayer({ storage });
  ok(p.isEnabled(), 'sound is on by default');
  ok(p.toggle() === false && map.get(Q.SOUND_KEY) === 'off', 'mute is remembered');
  ok(Q.createSoundPlayer({ storage }).isEnabled() === false, 'a stored off mutes');
  ok(p.toggle() === true && map.get(Q.SOUND_KEY) === 'on', 'unmute is remembered');
  ok(Q.SOUND_KEY !== Q.SAVE_KEY, 'the mute key is separate from the save');
}

/* ---- a stub DOM and a recording AudioContext ---- */
const CTX = new Proxy({}, { get: (t, p) => p in t ? t[p] : (() => {}),
                            set: (t, p, v) => { t[p] = v; return true; } });
function element() {
  return {
    innerHTML: '', textContent: '', hidden: true, value: '', attrs: {},
    style: { setProperty() {} }, classList: { add() {}, remove() {} },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    focus() {}, addEventListener() {}, appendChild() {}, remove() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    select() {}, setSelectionRange() {}, getContext() { return CTX; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  };
}
function boot(opts) {
  opts = opts || {};
  const store = opts.store || new Map();
  if (opts.save) store.set(Q.SAVE_KEY, JSON.stringify(opts.save));
  const notes = [], elements = new Map(), handlers = {};
  let contexts = 0, resumes = 0;
  class FakeAudioContext {
    constructor() { contexts++; this.currentTime = 10; this.state = 'suspended'; this.destination = {}; }
    resume() { resumes++; this.state = 'running'; return Promise.resolve(); }
    createOscillator() {
      const o = { type: '', freq: null, at: null, stopped: null, gainNode: null,
        frequency: { setValueAtTime(f, at) { o.freq = f; o.at = at; } },
        connect(g) { o.gainNode = g; },
        start(at) { o.started = at; notes.push(o); },
        stop(at) { o.stopped = at; } };
      return o;
    }
    createGain() {
      const g = { ramps: [], connect() {}, gain: {
        setValueAtTime(v, at) { g.ramps.push([v, at]); },
        exponentialRampToValueAtTime(v, at) { g.ramps.push([v, at]); } } };
      return g;
    }
  }
  const byId = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const sandbox = {
    console,
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
                    setItem: (k, v) => store.set(k, String(v)),
                    removeItem: k => store.delete(k) },
    document: {
      getElementById: byId, createElement: element, querySelector: () => element(),
      documentElement: element(), body: element(), contains: () => false,
      execCommand: () => true,
      addEventListener(type, fn) { handlers[type] = fn; }
    },
    navigator: {}, location: { protocol: 'file:' },
    matchMedia: () => ({ matches: true }),
    innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, scrollY: 0,
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.scrollTo = (x, y) => { sandbox.scrollY = y; };
  if (opts.audio !== 'none') sandbox.AudioContext = FakeAudioContext;
  if (!opts.real) applyData(sandbox);
  vm.createContext(sandbox);
  if (opts.real) ['data.js', 'visuals.js'].forEach(f =>
    vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), sandbox, { filename: f }));
  vm.runInContext(CODE, sandbox, { filename: 'app.js' });
  const t = {
    notes, store,
    contexts: () => contexts, resumes: () => resumes,
    html: () => byId('app').innerHTML, stats: () => byId('stats').innerHTML,
    el: byId, scroll: () => sandbox.scrollY, setScroll: y => { sandbox.scrollY = y; },
    click(attrs) {
      const el = { getAttribute: k => k in attrs ? attrs[k] : null };
      handlers.click({ target: { closest: sel => sel === '[data-action]' ? el : null } });
    },
    act(action, extra) { t.click(Object.assign({ 'data-action': action }, extra || {})); },
    change(target) { handlers.change({ target }); }
  };
  return t;
}

/* Exactly these sounds, in this order, and nothing else. A spec entry
   is [name, delay in seconds]. */
function heard(t, spec, msg, fn) {
  const before = t.notes.length;
  fn();
  const got = t.notes.slice(before);
  const expected = spec.flatMap(([name, delay]) =>
    Q.SOUND_PATTERNS[name].map(note => [note[0], round(delay + note[1]), note[3], note[4]]));
  eq(got.map(o => [o.freq, round(o.at - 10), o.type,
                   Math.max.apply(null, o.gainNode.ramps.map(r => r[0]))]),
     expected, msg);
  ok(got.every(o => o.started === o.at && o.stopped > o.at), msg + ': notes start and stop cleanly');
}
function silence(t, msg, fn) {
  const before = t.notes.length;
  fn();
  eq(t.notes.length, before, msg);
}
function answer(t, right) {
  const choices = Array.from(t.html().matchAll(/<button[^>]*data-action="choice"[^>]*>/g))
    .map(m => m[0]).map(tag => ({
      index: /data-index="(\d+)"/.exec(tag)[1],
      label: /aria-label="Choose [^:]+: ([^"]+)"/.exec(tag)[1],
      disabled: /\bdisabled\b/.test(tag)
    }));
  const pick = choices.find(c => !c.disabled && c.label.indexOf(right ? 'Right' : 'Wrong') === 0);
  ok(pick, 'an enabled ' + (right ? 'right' : 'wrong') + ' choice is on screen');
  t.act('choice', { 'data-index': pick.index });
}

/* Character art mints fresh SVG gradient ids on every render, so page
   comparisons blank those counters and compare everything else byte
   for byte. */
function sameHtml(a, b, msg) {
  const norm = s => s
    .replace(/\bid="[^"]*"/g, m => m.replace(/\d+/g, '#'))
    .replace(/url\(#[^)]*\)/g, m => m.replace(/\d+/g, '#'))
    .replace(/href="#[^"]*"/g, m => m.replace(/\d+/g, '#'));
  const x = norm(a), y = norm(b);
  let i = 0;
  while (i < Math.min(x.length, y.length) && x[i] === y[i]) i++;
  ok(x === y, msg + ' (first difference at ' + i + ': ' +
     JSON.stringify(x.slice(i, i + 90)) + ' vs ' + JSON.stringify(y.slice(i, i + 90)) + ')');
}
const startQuiz = t => t.act('start', { 'data-mode': START_MODE });

/* ---- the real hooks, and the tab tour in the middle of a run ---- */
{
  const t = boot({ save: SEED_MAIN });
  eq(t.contexts(), 0, 'no AudioContext on load, so nothing can autoplay');
  ok(t.stats().includes('data-action="sound-toggle"') && t.stats().includes('Sound on') &&
     t.stats().includes('aria-pressed="true"'), 'a visible Sound on toggle in the header');
  silence(t, 'starting a run is silent', () => startQuiz(t));
  heard(t, [['power-up', 0]], 'a successful power-up, once',
    () => t.act(POWER_ACTION, { 'data-id': FIRST_POWER }));
  eq(t.contexts(), 1, 'the context is created inside the first sound, a user tap');
  ok(t.resumes() >= 1, 'a suspended context is resumed');
  silence(t, 'a refused power-up is silent',
    () => t.act(POWER_ACTION, { 'data-id': FIRST_POWER }));
  heard(t, [['correct', 0]], 'correct at a streak of 1', () => answer(t, true));
  silence(t, 'answering the same question again never double-fires',
    () => t.act('choice', { 'data-index': '0' }));
  t.act('next');
  heard(t, [['correct', 0]], 'correct at a streak of 2', () => answer(t, true));
  t.act('next');
  heard(t, [['streak', 0]], 'a streak of 3 replaces the correct tone, not stacks on it',
    () => answer(t, true));
  t.act('next');

  /* Mid-run, on an unanswered question: leave for Flashcards and the
     Shop, set each place up, and come back to every one exactly. */
  const quizHtml = t.html();
  ok(/Question\w+/.test(quizHtml), 'a question is on screen before the tour');
  t.setScroll(321);
  t.act('nav', { 'data-screen': 'cards' });
  t.act('fc-next'); t.act('fc-flip');
  const cardsHtml = t.html();
  ok(cardsHtml.includes('flipped'), 'the card is flipped before leaving it');
  t.setScroll(222);
  t.act('nav', { 'data-screen': 'shop' });
  setShopFilter(t);
  const shopHtml = t.html();
  t.setScroll(444);
  t.act('nav', { 'data-screen': 'home' });
  sameHtml(t.html(), quizHtml, 'Practice returns to the exact unfinished question, answers and score intact');
  eq(t.scroll(), 321, 'Practice scroll restored');
  t.act('nav', { 'data-screen': 'cards' });
  sameHtml(t.html(), cardsHtml, 'Flashcards return to the exact card, deck, and flip');
  eq(t.scroll(), 222, 'Flashcards scroll restored');
  t.act('nav', { 'data-screen': 'shop' });
  sameHtml(t.html(), shopHtml, 'Shop returns to the exact section and filters');
  eq(t.scroll(), 444, 'Shop scroll restored');
  t.act('nav', { 'data-screen': 'home' });
  sameHtml(t.html(), quizHtml, 'and the run is still exactly where it was');

  heard(t, [['wrong', 0]], 'a final wrong answer, once', () => answer(t, false));
  t.act('next');
  heard(t, [['correct', 0]], 'correct again after the wrong one', () => answer(t, true));
  t.act('next');
  heard(t, [['correct', 0]], 'the last answer', () => answer(t, true));
  heard(t, [['finish', 0]], 'finishing the run, once', () => t.act('next'));
  ok(!t.html().includes('data-action="choice"'), 'the results screen is showing');
  silence(t, 'a second finish click never replays the fanfare', () => t.act('next'));
  eq(t.contexts(), 1, 'one AudioContext for the whole visit');

  t.act('nav', { 'data-screen': 'shop' });
  heard(t, [['purchase', 0]], 'buying a cosmetic, once',
    () => t.act('buy', { 'data-id': PAID_ITEM.id }));
  silence(t, 'buying what you already own is silent',
    () => t.act('buy', { 'data-id': PAID_ITEM.id }));
  heard(t, [['purchase', 0]], 'buying a power-up, once',
    () => t.act(BUY_POWER_ACTION, { 'data-id': BUY_POWER_ID }));
  heard(t, [['purchase', 0]], 'exchanging XP for coins, once',
    () => t.act('exchange', { 'data-amount': EXCHANGE_AMOUNT }));
  const saved = JSON.parse(t.store.get(Q.SAVE_KEY));
  ok(!('sound' in saved) && !('muted' in saved) && !(Q.SOUND_KEY in saved),
     'the saved-progress format carries no sound field');
}

/* ---- Second Chance, level-up, flashcard level-up ---- */
{
  const t = boot({ save: { lifetimeXP: 95 } });
  startQuiz(t);
  heard(t, [['power-up', 0]], 'arming Second Chance',
    () => t.act(POWER_ACTION, { 'data-id': 'second-chance' }));
  heard(t, [['power-up', 0]], 'a caught first try is a power-up, never a wrong',
    () => answer(t, false));
  heard(t, [['correct', 0], ['level-up', 0.32]],
    'correct, then one level-up briefly after', () => answer(t, true));
  ok(/(Level|Lv)<\/span>2/.test(t.stats()), 'the header shows the new level');
}
{
  const t = boot({ save: { lifetimeXP: 99 } });
  t.act('nav', { 'data-screen': 'cards' });
  heard(t, [['level-up', 0]], 'a flashcard that crosses a level, once',
    () => t.act('fc-mark', { 'data-mark': 'known' }));
}

/* ---- mute: header only, silent, remembered across a reload ---- */
{
  const t = boot({});
  startQuiz(t);
  const html = t.html();
  t.setScroll(123);
  silence(t, 'muting itself makes no sound', () => t.act('sound-toggle'));
  sameHtml(t.html(), html, 'muting never re-renders the screen');
  eq(t.scroll(), 123, 'muting never moves the scroll');
  ok(t.stats().includes('Muted') && t.stats().includes('aria-pressed="false"'),
     'the toggle says Muted');
  eq(t.store.get(Q.SOUND_KEY), 'off', 'mute is stored under its own key');
  silence(t, 'a muted correct answer is silent', () => answer(t, true));
  eq(t.contexts(), 0, 'muted play never even creates a context');
  t.act('sound-toggle');
  eq(t.store.get(Q.SOUND_KEY), 'on', 'unmute is stored');
  ok(t.stats().includes('Sound on'), 'the toggle says Sound on again');
  t.act('next');
  heard(t, [['correct', 0]], 'sound returns when unmuted', () => answer(t, true));
  t.act('sound-toggle');
  const again = boot({ store: t.store });
  ok(again.stats().includes('Muted'), 'mute survives a reload');
  startQuiz(again);
  silence(again, 'and stays silent after the reload', () => answer(again, true));
}

/* ---- no Web Audio at all, and explicit quit ---- */
{
  const t = boot({ audio: 'none' });
  startQuiz(t);
  answer(t, true); t.act('next'); answer(t, false);
  eq(t.notes.length, 0, 'no AudioContext: play is a no-op, the run still works');
  t.act('quit-quiz');
  ok(!t.html().includes('data-action="choice"'), 'explicit quit ends the run');
  t.act('nav', { 'data-screen': 'cards' });
  t.act('nav', { 'data-screen': 'home' });
  ok(!t.html().includes('data-action="choice"'), 'and Practice stays home after a quit');
}

/* ---- the question-set switch keeps the same card, by id ---- */
{
  const t = boot({});
  t.act('nav', { 'data-screen': 'cards' });
  t.act('fc-next'); t.act('fc-flip');
  ok(t.html().includes('Card 2 of 6') && t.html().includes('Right2'),
     'Original: the second card, flipped');
  t.act('question-set', { 'data-question-set': 'expanded' });
  ok(t.html().includes('Card 3 of 8') && t.html().includes('Right2') &&
     t.html().includes('flipped'),
     'Expanded: the same card by id at its new index, still flipped');
  t.act('question-set', { 'data-question-set': 'original' });
  ok(t.html().includes('Card 2 of 6') && t.html().includes('Right2'),
     'and back again, same card');
}


/* ---- the real data, end to end ---- */
{
  const t = boot({ real: true });
  eq(t.contexts(), 0, 'real data: nothing autoplays on load');
  ok(t.stats().includes('Sound on'), 'real data: the toggle is in the header');
  silence(t, 'real data: starting is silent', () => startQuiz(t));
  ok(t.html().includes('data-action="choice"'), 'real data: a real question renders');
  const before = t.notes.length;
  t.act('choice', { 'data-index': '0' });
  ok(t.notes.length > before && t.contexts() === 1,
     'real data: answering a real question makes one sound on one context');
}

console.log(n + ' checks passed · 7 synthesized sounds · real click handlers · ' +
  'mute persisted · tab state exact');
