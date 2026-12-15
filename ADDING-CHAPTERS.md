# Adding a chapter to the NASM Study Guide

This site is built to grow one chapter at a time, every time a new chapter
is finished or an update is asked for. Adding a chapter means appending to
`data.js` only. Do not edit `app.js`, `index.html`, `styles.css`, or `sw.js`
for a normal chapter addition, and never change the localStorage key.

The home screen subtitle, both question set cards and their per-chapter and
total counts, the All chapters and Quick 10 pools, the chapter buttons, the
per-question chapter label, and the chapter by chapter results are all
computed from the data. There is no chapter count or question count to update
anywhere.

## The two question sets

Every question carries a `set` tag, and the learner picks one of two sets on
the home screen before starting:

- `set: "original"` questions make up the **Original** set on their own.
- `set: "expanded-addition"` questions are the extra coverage. The
  **Expanded** set is the original questions plus every expanded addition.

The tag on a question and the picked set are different words on purpose.
`"expanded"` is never a question tag, and `"expanded-addition"` is never a
picked set (the save stores `questionSet: "original"` or `"expanded"`). A
question with no `set` field, or an unrecognised one, is treated as original
so older data keeps working, but new questions must always carry a real tag.

Chapters 1 to 3 hold 15 original and 27 expanded additions each (deepened
Dec 14, 2026 from a supplied study-guide reference, Chapters 1-3 only, in
original words), so Original is 15 per chapter and 45 total, and Expanded is
42 per chapter and 126 total. Future chapters: review the main NASM course
website first for the finished chapter, then that supplied PDF as an
additional reference for that chapter only.
Each new chapter should ideally follow the same shape: **15 original
questions plus 15 expanded additions**, the originals covering the chapter on
their own and the additions going wider or deeper rather than repeating them.
If a chapter ever lands with different numbers the app stays honest, because
the set cards show a range such as "12 to 15 per chapter" instead of pretending
the chapters match. Still aim for 15 plus 15, so the choice stays simple.

Never move a published question between sets to balance the numbers. Its ID is
on someone's missed list and in their sense of what each set contains. Write a
new question with a new ID instead.

## The data format

`data.js` defines exactly this shape:

```js
window.QUIZ_DATA = {
  version: 1,
  chapters:  [{ id: "ch1", number: 1, title: "..." }],
  questions: [{ id: "ch1-q01", chapter: "ch1", set: "original", q: "...",
                choices: ["...", "...", "...", "..."], answer: 0, why: "..." }],
  glossary:  [{ id: "...", term: "...", aliases: [], full: "",
                def: "...", example: "..." }]
};
```

`version` is the data **format** version, not a content version. Leave it
at `1` when adding chapters. The `set` tag arrived inside version 1 because
it is additive and a missing tag means original. Only change the version if
the shape itself changes in a way old code could not read, and then update
`app.js` and this file in the same change.

## Step by step

1. **Read the current `data.js` first.** Note the chapters already there,
   the highest question number used in each chapter, and the glossary terms
   and aliases that already exist. Work from the real file, not from memory
   of what it probably contains.

2. **Write original material.** Questions, choices, explanations, and
   definitions must be written in your own words for personal study. Do not
   copy course text, course quiz questions, or answer keys, and do not
   complete graded quizzes or any certification exam. No account details,
   scores, or login information belong in this folder.

3. **Append one chapter object** to `chapters`, in chapter order for
   readability (the app also sorts by `number`):

   ```js
   { id: "ch4", number: 4, title: "The chapter title" }
   ```

   The `id` is `ch` plus the chapter number, with no padding: `ch4`, `ch12`.
   Once published, a chapter `id` never changes, even if the title is fixed.

4. **Append the new questions** to `questions`, ideally 15 original plus 15
   expanded additions. Each one needs:
   - `id`: new and unique, in the form `ch4-q01`, `ch4-q02`, and so on.
     Two digits, then `ch4-q100` if a chapter ever gets that long. Numbering
     runs straight through both sets, the way Chapters 1 to 3 do it: the
     originals first (`ch4-q01` to `ch4-q15`), then the additions
     (`ch4-q16` to `ch4-q30`). The `set` tag is what decides the set, never
     the number, so later additions simply continue after the highest number
     the chapter has ever used.
   - `chapter`: the chapter `id` from step 3, for example `"ch4"`.
   - `set`: exactly `"original"` or `"expanded-addition"`. Nothing else.
   - `q`: the question text.
   - `choices`: exactly 4 strings.
   - `answer`: the index of the correct choice, `0` to `3`. Choice order is
     shuffled on screen every run, so do not rely on display position, and
     do not put every correct answer at the same index.
   - `why`: a short explanation of the correct answer. This is shown after
     answering and again in the missed-question review, so make it teach.
   - `wrong`: an array parallel to `choices`, `null` at the correct index
     and one specific reason per distractor (what it actually describes or
     confuses, never generic and never just restating the correct answer).
     Reasons are looked up by original index, so shuffling stays exact.
     Audit answer-length bias numerically too: correct strictly longest
     only about as often as chance.

5. **Never change, renumber, or reuse an existing question ID.** Saved
   progress points at IDs, so reusing one would attach someone's missed list
   to a different question. In particular:
   - Fixing a typo or clarifying wording: keep the same ID.
   - Replacing a question with a different concept, or changing which
     answer is correct in substance: give the new question a brand new ID
     and retire the old one.
   - Removing a question: just delete the row. Its ID stays retired forever
     and is never handed to a new question. Gaps in numbering are fine.
   - Adding more questions to an older chapter: continue after the highest
     number that chapter has ever used, including retired ones, and tag each
     new one with the set it belongs to.
   - Retagging a published question from one set to the other: do not. See
     "The two question sets" above.

6. **Append glossary entries, after deduping.** Each entry is
   `{ id, term, aliases, full, def, example }`:
   - `id`: short, unique, stable, for example `"opt-model"`.
   - `term`: the form highlighted in text and shown as the panel heading.
   - `aliases`: other forms that should highlight and open the same entry,
     such as an abbreviation, a plural, or a spelled-out name. Matching is
     case-insensitive and whole-phrase, longest match first, so an alias
     only needs to be listed once in one casing.
   - `full`: the spelled-out form when the term is an abbreviation,
     otherwise `""`. It is displayed in the panel; it is not highlighted
     unless it also appears in `aliases`.
   - `def`: a plain English definition in your own words.
   - `example`: one concrete example, or `""` if there is no good one.

   Before adding an entry, search the existing glossary for the term and
   every alias, ignoring case. If it already exists, reuse that entry and,
   if needed, add the new alias to it instead of creating a duplicate. The
   app keeps the first entry on a term or alias collision, so a duplicate
   would silently do nothing. Prefer specific phrases over single common
   words, because every match in a question, choice, or explanation becomes
   a tappable button.

7. **Check the new text reads well with highlighting.** Terms are matched in
   questions, choices, and explanations. Avoid glossary terms so generic
   that ordinary sentences light up, and make sure a definition does not give
   away an answer in a way that ruins the question. Tapping a term is a
   study aid by design, so this is a judgment call, not a hard rule.

8. **Validate and test** (checklist below), then republish.

## Why saved progress survives

- Progress lives in the browser under the localStorage key
  `nasm-quiz-save-v1`, separate from `data.js`. Publishing new data does not
  touch it. Never rename this key without writing a migration that reads the
  old key first.
- The save holds lifetime XP, current and best answer streaks, daily streak
  and last play date, totals, the picked question set (`questionSet`,
  `"original"` or `"expanded"`), recent runs (each new run carrying the set
  it used), and `missedIds`, a list of question IDs. Nothing in it is indexed
  by position or by chapter count, which is why stable IDs matter and chapter
  additions are safe.
- One save serves both sets. Switching sets changes only `questionSet`: XP,
  level, streaks, history, and the missed list are untouched. Retry missed
  offers only the missed questions in the picked set, and missed IDs from the
  other set stay in the save, named on the home screen, until that set is
  picked again. Nothing in the app deletes a missed ID except answering that
  question correctly or the Reset button.
- Loading is defensive and forward-compatible (`sanitizeSave` in `app.js`):
  missing or damaged fields fall back to defaults, unknown fields from a
  future version are carried through, and missed IDs that are not in the
  current data are kept in the save and simply not shown. So a save made
  with more chapters still works on an older copy, a retired question never
  crashes anything, and if a question returns it is still on the missed list.
  A save or backup from before the sets existed has no `questionSet`, so it
  loads unchanged on the Original set, and an unrecognised value falls back
  the same way. History rows without a set display without one.
- Levels come from lifetime XP only, so new content can only add XP.
- Backup codes are base64 JSON with the marker `nasm-quiz-backup-v1`, carrying
  the whole save including the picked set. They keep working across chapter
  additions for the same ID-based reasons, and an older code without a set
  still restores onto Original.
- The one thing that does erase progress is the browser: clearing Safari
  website data, or using the Reset button. That is what the backup code on
  the Progress tab is for.

## Service worker and version notes

- `sw.js` is network-first for HTML, JS, CSS, the manifest, and `data.js`,
  with the cache as the offline fallback. A new chapter therefore appears on
  the next online visit. **No service worker version bump is needed for a
  data-only change.**
- Bump `VERSION` in `sw.js` only when the precache list changes, for example
  a file is added or renamed. Old caches are deleted on activate.
- Icons are cache-first. If an icon is ever redrawn, bump `VERSION` too, or
  returning visitors may keep the old one.
- All paths are relative and the worker only registers on http(s), so the
  site works under a GitHub Pages subpath and still opens from disk.

## Testing checklist

Run these before republishing. Use a copy of the folder or stub data in a
temporary directory for destructive checks; never leave stub data in the site.

1. Syntax: `node --check data.js`, `node --check app.js`, `node --check sw.js`.
2. Data validation, from the site folder:

   ```js
   global.window = {};
   require('./data.js');
   const d = window.QUIZ_DATA;
   const ids = new Set(), chapters = new Set(d.chapters.map(c => c.id));
   const terms = new Map(); let problems = [];
   if (chapters.size !== d.chapters.length) problems.push('duplicate chapter id');
   for (const q of d.questions) {
     if (ids.has(q.id)) problems.push('duplicate question id ' + q.id);
     ids.add(q.id);
     if (!chapters.has(q.chapter)) problems.push(q.id + ': unknown chapter ' + q.chapter);
     if (q.set !== 'original' && q.set !== 'expanded-addition') problems.push(q.id + ': set must be "original" or "expanded-addition", got ' + JSON.stringify(q.set));
     if (!Array.isArray(q.choices) || q.choices.length !== 4) problems.push(q.id + ': needs 4 choices');
     if (!(q.answer >= 0 && q.answer <= 3)) problems.push(q.id + ': answer out of range');
     if (!q.q || !q.why) problems.push(q.id + ': missing question or explanation');
     if (!Array.isArray(q.wrong) || q.wrong.length !== 4 || q.wrong[q.answer] !== null ||
         q.wrong.some((w, i) => i !== q.answer && !(typeof w === 'string' && w.trim())))
       problems.push(q.id + ': wrong must be null at answer, a reason elsewhere');
     if (new Set(q.choices).size !== q.choices.length) problems.push(q.id + ': duplicate choice text');
   }
   for (const g of d.glossary) {
     for (const name of [g.term, ...(g.aliases || [])]) {
       const key = name.toLowerCase().replace(/\s+/g, ' ').trim();
       if (terms.has(key)) problems.push('glossary collision "' + name + '" (' + terms.get(key) + ' and ' + g.id + ')');
       terms.set(key, g.id);
     }
     if (!g.def) problems.push(g.id + ': missing definition');
   }
   for (const c of d.chapters) {
     const inChapter = d.questions.filter(q => q.chapter === c.id);
     const original = inChapter.filter(q => q.set === 'original').length;
     const additions = inChapter.filter(q => q.set === 'expanded-addition').length;
     console.log(c.id + ': ' + original + ' original + ' + additions +
       ' expanded additions = ' + inChapter.length);
     if (original !== 15) problems.push(c.id + ': expected 15 original, confirm additions count is on purpose');
   }
   console.log(d.chapters.length + ' chapters, ' + d.questions.length + ' questions, ' +
     d.glossary.length + ' glossary entries');
   console.log(problems.length ? problems : 'data OK');
   ```

   Save that as a temporary file outside the site, or paste it into
   `node -e`, and fix everything it reports. Note the app itself drops bad
   rows instead of crashing, so a clean page is not proof the data is clean.
3. Serve the folder (`python3 -m http.server`) and check in a browser:
   - the subtitle names the right chapters, for example "Chapters 1-4 included now";
   - the new chapter button appears with the right question count, and All
     chapters and Quick 10 counts moved as expected;
   - both set cards recount correctly (for example Original 15 per chapter
     and 60 total, Expanded recounting from the data, once a fourth
     chapter lands), the picked card shows a check mark and the word Selected
     as well as its colour, and switching recounts every chapter button,
     survives a reload, and leaves XP, streaks, history, and the missed list
     exactly as they were;
   - All chapters, Quick 10, and a chapter run in the Original set never show
     an expanded addition, and Retry missed in Original leaves an expanded
     miss on the list, named on the home screen, until Expanded is picked;
   - a run of the new chapter shuffles questions and choices, marks correct
     and wrong answers with a mark and text as well as colour, shows the
     explanation, and ends with score, the set the run used, XP, a chapter
     breakdown, and a missed review;
   - highlighted terms open the panel (bottom sheet on a phone width, side
     panel on desktop), Escape and the close button dismiss it, and tapping a
     term inside a choice does not select that choice;
   - Retry missed appears after a miss and the question leaves the list once
     answered correctly;
   - progress from before the change is still there after a reload. Test this
     for real: play first, then add the chapter, then reload;
   - a backup code copied before the change still restores after it, and a
     damaged code shows a clear error and changes nothing;
   - no console errors, no horizontal overflow at 360px, and everything is
     reachable by keyboard with a visible focus state.
4. Offline sanity, when practical: load once online, then reload offline and
   confirm the quiz still opens.

## Republishing

Publish the same folder to the same place it already lives, so the URL, the
home screen icon, and the browser's saved progress all keep matching.
Progress is stored per origin, so moving the site to a new domain or a
different GitHub Pages path starts with an empty save there; a backup code is
the way across if that ever has to happen.

For a data-only update, commit and push `data.js` (plus this file or the
README if they changed), wait for the deploy, then verify the live page
itself shows the new chapter and counts before saying it is updated. A
successful push is not a live check. If the live page looks stale, reload
once more online: the service worker fetches network-first, so the new data
should win over the cache.

Personal study tool with original practice questions. Not affiliated with or
endorsed by NASM.

Deployment note: this repo deploys through `.github/workflows/pages.yml` on every push to `main`. The PNG icons are also stored as `assets/icons.tar.gz.b64` and decoded by the workflow, because the available push route carries text files only; if icons ever change, regenerate that archive. A chapter update normally only needs `data.js` pushed to `main`, then a live check of the deployed page.
