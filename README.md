# NASM Study Guide

A personal study quiz website: original practice questions, flashcards, tappable
terminology, XP, levels, answer and daily streaks, a missed-question
list, study power-ups, a cosmetics shop with a character to dress, and a backup code. Plain HTML, CSS, and JavaScript with no
dependencies, no external fonts, and no build step.

The chapters included are read from `data.js` at runtime, so the home
screen, chapter buttons, and results breakdown grow on their own when a
new chapter is added. See [ADDING-CHAPTERS.md](ADDING-CHAPTERS.md) before
touching the data.

## Files

- `index.html` - page shell, header, tabs, terminology panel, footer
- `styles.css` - mobile first styles, bottom sheet on phones, side panel on desktop
- `app.js` - quiz logic and UI. The pure logic also loads in Node for tests
- `data.js` - `window.QUIZ_DATA`: chapters, questions, glossary
- `sw.js` - service worker. Network first for HTML, JS, CSS, and data, cache offline
- `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`,
  `icon-maskable-512.png`, `apple-touch-icon.png` - home screen install

## How it plays

- Two question sets, picked on the home screen before starting:
  **Original** holds only the questions tagged `set: "original"` in
  `data.js` (15 per chapter, 45 total across Chapters 1 to 3), and
  **Expanded** holds those plus every question tagged
  `set: "expanded-addition"` (42 per chapter, 126 total; Chapters 1-3 were deepened Dec 14, 2026 from a supplied study-guide reference, in original words). The cards show
  counts computed from the data itself, per chapter and total, so they
  grow on their own when a chapter is added, and they give an honest
  range if chapters ever hold different numbers. A question with no
  `set` field counts as original.
- Every mode draws only from the picked set, and the chapter buttons
  recount when you switch. Retry missed offers only the missed questions
  in the picked set and says so. Missed questions from the other set stay
  on the missed list, named on the home screen, and come back when that
  set is picked. Switching sets changes nothing else: XP, level, streaks,
  history, and the missed list all carry over, and the pick is remembered
  between visits.
- Modes: All chapters, Quick 10, one button per chapter in the data, and
  Retry missed when the missed list has anything in the picked set.
- Question order and choice order shuffle every run. Question IDs never
  change, so saved progress stays exact.
- Correct answers earn 10 XP and wrong ones 2 XP, with a streak bonus of
  +3 at a streak of 3 or more, +5 at 5 or more, and +10 at 10 or more.
  Going from level n to n+1 takes 100 + (n-1) x 50 lifetime XP.
- Every distractor has its own specific reason. A miss explains his pick
  first, then the correct answer; "Why the other choices are wrong"
  expands the rest after any final answer. Second Chance shows none of
  it until the retry is recorded.
- Highlighted terms in questions, choices, and explanations open a
  definition panel on the same screen. Tapping a term inside a choice
  never picks that choice.
- Results show the score, the set the run used, XP earned, a chapter by
  chapter breakdown, and a review of everything missed. Play again and
  the results retry stay in that run's set, and recent runs on the
  Progress tab name their set. Runs finished before the sets existed
  show without one instead of guessing.
- Coins land directly as well as through XP: 2 per correct answer,
  +5 at a streak of 5, +10 at 10 and every 10 after, a finishing bonus
  for rounds of 5 or more (2 plus 1 per full 5 questions), and half the
  round length again for a perfect round. Spendable XP still exchanges
  at 5 XP = 1 coin. Exact reference runs, from a streak of 0 with no
  boosts: a normal Quick 10 (four right, one wrong, twice, so 8 of 10)
  pays 96 XP and 20 direct coins, 39 coins in all once the XP is
  exchanged, with 1 XP left over. A perfect Quick 10 pays 141 XP and 44
  direct coins, 72 in all. A perfect Quick 10 with an
  earned XP Boost and Coin Rush running pays 173 XP and 59 direct coins,
  93 in all. So one normal session buys a real Common piece, Rare pieces
  still take a few sessions, and the 850 coin chase effect is about 22
  normal Quick 10s.
- Eight study power-ups, armed in the quiz before answering, with counts
  and active state saved: Double XP, High Rep Challenge (triple XP plus
  10 coins if right; 0 for that question if wrong, and nothing you own
  is ever staked or lost), Narrow It Down, Clear One, Streak Shield,
  Second Chance, Coin Rush, and XP Boost. A starter set comes with a new
  save and, once, with an older save or backup that has no power-up
  field. More are earned deterministically at streaks of 5, 10, 15, 20,
  and 30 or more, on perfect rounds, and on long rounds at 80% or
  better, or bought at fixed coin prices. One XP multiplier at a time,
  one choice removal per question, and Coin Rush costs more in the shop
  (18) than the 15 coins it can return, so it cannot be farmed.
- The shop holds 160 cosmetic items at fixed prices across 11 slots:
  training tops, bottoms, shoes, hats and caps, glasses, bags,
  accessories, backgrounds, portrait frames, answer effects, and dark
  themes, with free defaults in every slot and rarity bands set by price
  (Starter, Common, Rare, Epic, Legendary), plus the 8 power-ups as
  their own category. Browsing is a category at a time by default, with
  rarity and owned filters, price, rarity, and name sorts, and a page at
  a time even under All cosmetics, so a phone never lays out all 160
  inline SVGs at once. Rarity is a word on every card, not colour alone.
  Level always runs on lifetime XP, so exchanging and spending never
  lower it. No real money and nothing random. The athlete is an inline
  SVG with adult proportions, drawn from each item's own style and
  colours, and shows on the home screen, in the shop, and on the
  Progress tab.
- Each of the 17 answer effects has its own animation family and
  colours, bursting from the answer with the XP and coins rising off it,
  stronger at streak milestones and on a perfect round, with a Preview
  effect button in the shop that plays one without buying it. Effects
  never block a tap or delay Next, and reduced motion skips them
  entirely while the marks, labels, and reward chips stay in the page.
- The look is its own night-training identity: a midnight indigo base with
  deep blue and violet undertones, lifted by bright cyan, violet, coral,
  and mint accents that each have a job (cyan for Original and main
  actions, violet for Expanded and XP, coral for streaks and retries, a
  rotating set for chapters). System fonts and plain CSS only, with an
  inline SVG brand mark, so nothing external can break it offline.
  Correct and wrong answers keep their marks and text labels as well as
  green and red, text colours are checked for at least 4.5:1 contrast on
  the surfaces they sit on, and motion is dropped for anyone who asks
  their device for reduced motion.

## Saved progress

Progress is stored in the browser under the localStorage key
`nasm-quiz-save-v1`: lifetime XP, current and best answer streaks, daily
streak and last play date, totals, the picked question set
(`questionSet`, `"original"` or `"expanded"`), missed question IDs, and
recent runs, each new run carrying the set it used, plus spendable XP,
coins, owned items, what is equipped, power-up counts (`powerUps`), and
armed boosts (`activeEffects`: Double XP, High Rep Challenge, Streak
Shield, Second Chance, and the Coin Rush and XP Boost counts left), so an
armed boost survives a reload even though a run in progress does not. A
save or backup with no `powerUps` field gets the starter set once; a
field that is there, even all zeroes, is kept exactly. A save from before the sets
existed loads unchanged on the Original set. A save or backup from
before the shop keeps every number, with spendable XP starting equal to
the lifetime XP already earned, 0 coins, and the free defaults. It never leaves the
device. Clearing Safari website data erases it, so keep the backup code
from the Progress tab somewhere safe. That code also moves progress to
another device, question set included, and an older code without a set
still restores onto Original.

## Running it

Serve the folder over http(s), for example `python3 -m http.server`, or
publish it as a static site. All paths are relative, so a GitHub Pages
subpath works. Opening `index.html` directly from disk also works, just
without the service worker.

Personal study tool with original practice questions. Not affiliated with
or endorsed by NASM.

## Visuals (Dec 11, 2026)

`visuals.js` holds 9 original inline-SVG diagrams for Chapters 1-3 (OPT model, noncommunicable disease, BMI, blood pressure, scope of practice, sales/marketing tools, self-determination theory, motivation, barriers/goals/support), attached to 56 of 126 questions by stable ID. Blank, text-free, neutral version before answering; labelled after. Flashcards use the same blank and labelled pair; there is no gallery. Check with `node test-visuals.js`. Future physical chapters should go heavier on diagrams.

## Character customization (Dec 11, 2026)

Free, at the top of the shop beside the athlete, never priced in coins
or locked behind a level: 8 skin tones (each with its own shading and
lips), hair (short, fade, curly, long, braids, bald, hijab), 11 hair
or hijab colours, body (masculine, neutral, feminine), three sliders,
facial hair (none, light stubble, mustache, goatee, short beard, full
beard, in the hair colour, hidden under a hijab with the pick kept),
and a reset to the original athlete. Traits a person picks for
themselves: no race or gender button, every combination allowed, and
the modest athletic clothes stay modest on every body.

The sliders replaced the build and height pills the same day, at
Amadou's request, and drag live with the athlete redrawing beside
them. All are 0 to 100 by 1. Height 50 is the original, 0 moves the
head 52 portrait pixels down and 100 moves it 30 up (the pills managed
38 and 11); a tall athlete grows the portrait upward, background and
frame together, so no hat ever clips and the card gets a little taller
instead. Build 25 is the lean athlete as first drawn, slimmer below
it and athletic, fuller, then plainly big above it. Body shape
definition 50 is the clear standard shape, 0 is one shared subtle
figure every body meets at, and 100 is the same shape more defined.
The distinction is no longer timid: jaw, neck, shoulders, chest,
waist, hips, and thighs all move, a feminine body gets soft chest
drape shadows on the same loose top, and a defined masculine body a
fainter, straighter pair. Masculine at 50 is the figure as first
drawn, because it already was that body.

Nothing is redrawn per body. The figure is built once, then one
coordinate warp is applied to the body and every worn layer, clip
paths included: width varies smoothly by landmark (jaw, neck,
shoulders, chest, waist, hem, hips, thighs, knees, calves, crown
never, so hats sit as drawn), and height moves landmarks with the
head and shoes rigid and the feet on the same shadow. Backgrounds,
effects, frames, and floor items are never warped, and shop preview
crops follow a shorter or taller athlete.

Choices live in the save as `appearance` and ride in backup codes.
Old pill saves and codes map onto the sliders at the closest step:
shorter 13, average 50, taller 68; lean 25, athletic 55, fuller 80;
facial hair on is stubble (the original jaw shadow) and off is none.
The default is the original athlete and skips the warp, so a save or
backup from before customization renders byte for byte as before;
`node test-customization.js` pins that against hashes captured from
the pre-feature site, renders every body at the slider extremes and
all 160 items on changed bodies, and measures the warp directly.

## Bottom action bar and flashcards (Dec 11, 2026)

Navigation is the Healthcare Core Facts bottom action bar in midnight
indigo: fixed to the bottom at every width (it used to become a top
nav on desktop), safe-area padding, body padding so it never covers
an answer, icon plus word, and the current screen in `aria-current`.
Quiz, Cards, Shop, Progress.

Cards are derived from `data.js` only, nothing invented beyond
Chapters 1-3: one card per question (the question, then its correct
answer and the site's own explanation) and one per glossary term,
239 in all, 158 in the Original set because chapter cards follow the
picked question set while terminology is always there. Category
chips, Review again only, shuffle, set chips, tap or button to flip,
Know it or Review again, arrow keys and K/R. Only the face showing is
in the page, so the answer is never hidden markup; the 56 diagram
cards show the blank diagram on the front and the labelled one on the
back. Front terms pass the Healthcare leak guard (the card's own
term, anything on the back, anything whose definition overlaps the
answer or explanation, and definition-style fronts are suppressed),
which leaves only fronts with a safe tappable term linked; backs link fully.
The first time a card is ever marked Know it pays 2 XP and no coins,
and the rewarded list survives a markings reset, so cards cannot be
farmed. `cardMarks` and `cardRewarded` save and ride in backup codes;
old saves start unmarked with every number intact.
`node test-flashcards.js` covers counts, no-leak fronts, diagrams,
marking, persistence, and the bar.
