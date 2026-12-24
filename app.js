'use strict';
/* NASM Study Guide - personal study tool, plain JavaScript, no dependencies.

   Part 1 is pure logic (data normalising, save shape, XP and levels,
   streaks, backup codes, terminology highlighting) so it can be tested
   in Node with stub data. Part 2 is the browser UI.

   The UI is fully data-driven from window.QUIZ_DATA in data.js:
     { version, chapters: [{id, number, title}],
       questions: [{id, chapter, set, q, choices, answer, why, wrong}],
       wrong is parallel to choices: null at the correct index and a
       specific reason for every distractor (older data may omit it).
       glossary: [{id, term, aliases, full, def, example}] }
   A question's set is "original" or "expanded-addition". The Original
   set a learner can pick holds only the original questions, and the
   Expanded set holds those plus every expanded addition. A question
   with no set field, or an unrecognised one, counts as original, so
   older data keeps working unchanged. Adding a chapter means appending
   to those arrays only. See ADDING-CHAPTERS.md. Nothing here hard-codes
   a chapter count or a question count, and saved progress is keyed by
   stable question IDs, so growing the data never wipes a save. */
(function (root) {

  var SAVE_KEY = 'nasm-quiz-save-v1';
  var BACKUP_MARKER = 'nasm-quiz-backup-v1';
  var XP_CORRECT = 10;
  var XP_WRONG = 2;
  var HISTORY_LIMIT = 60;

  /* ================= XP, streaks, levels =================
     Correct +10 XP, wrong +2 XP (showing up still counts). A correct
     answer also earns a streak bonus: +3 at a streak of 3 or more,
     +5 at 5 or more, +10 at 10 or more. */
  function streakBonus(streak) {
    if (streak >= 10) return 10;
    if (streak >= 5) return 5;
    if (streak >= 3) return 3;
    return 0;
  }

  /* Level curve: going from level n to n+1 takes 100 + (n-1)*50 lifetime
     XP, so 100, then 150, then 200, and so on. Lifetime XP never
     decreases, so a level is never lost. */
  function xpForNextLevel(level) { return 100 + (level - 1) * 50; }
  function levelInfo(lifetimeXP) {
    var xp = Math.max(0, Math.floor(Number(lifetimeXP)) || 0);
    var level = 1, floor = 0;
    while (xp >= floor + xpForNextLevel(level)) { floor += xpForNextLevel(level); level++; }
    var need = xpForNextLevel(level);
    return {
      level: level, intoLevel: xp - floor, needForNext: need,
      remaining: floor + need - xp, fraction: need ? (xp - floor) / need : 0
    };
  }

  /* ================= dates (always the device's local date) ================= */
  function localDateStr(d) {
    d = d || new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  function previousDateStr(dateStr) {
    var p = String(dateStr).split('-').map(Number);
    return localDateStr(new Date(p[0], p[1] - 1, p[2] - 1));
  }
  function updateDailyStreak(save, today) {
    today = today || localDateStr();
    if (save.lastPlayDate === today) return save;
    save.dailyStreak = save.lastPlayDate === previousDateStr(today) ? save.dailyStreak + 1 : 1;
    save.lastPlayDate = today;
    return save;
  }
  /* A daily streak only counts as alive if the last play was today or
     yesterday. This is display only; the stored value is left alone
     until the next answer settles it. */
  function effectiveDailyStreak(save, today) {
    today = today || localDateStr();
    return (save.lastPlayDate === today || save.lastPlayDate === previousDateStr(today))
      ? save.dailyStreak : 0;
  }

  /* ================= question sets =================
     Two sets a learner can pick between, stored in the save as
     questionSet:
       "original"  only questions tagged set "original"
       "expanded"  the original questions plus every question tagged
                   set "expanded-addition"
     The tag on a question and the picked set are different words on
     purpose: "expanded" is never a question tag, and
     "expanded-addition" is never a picked set. A question with no set
     field, or an unrecognised one, is treated as original, so data
     written before the sets existed plays exactly as it did. Counts
     are always worked out from the data in hand, never hard-coded, so
     a future chapter grows every label on its own. */
  function normalizeQuestionSet(value) {
    return value === 'expanded' ? 'expanded' : 'original';
  }
  function questionSetLabel(value) {
    return normalizeQuestionSet(value) === 'expanded' ? 'Expanded' : 'Original';
  }
  function questionSetTag(question) {
    return question && question.set === 'expanded-addition' ? 'expanded-addition' : 'original';
  }
  function questionsForSet(questions, setName) {
    var list = Array.isArray(questions) ? questions.filter(Boolean) : [];
    if (normalizeQuestionSet(setName) === 'expanded') return list.slice();
    return list.filter(function (q) { return questionSetTag(q) === 'original'; });
  }
  /* Total and per-chapter counts for one picked set, from the data.
     Chapters are the listed ones, in data order. A question whose
     chapter is not listed still counts toward the total, the same way
     it still plays in All chapters and Quick 10. When chapters do not
     all hold the same number, the text gives the honest range instead
     of pretending they match. */
  function questionSetSummary(data, setName) {
    var set = normalizeQuestionSet(setName);
    var source = data && typeof data === 'object' ? data : {};
    var pool = questionsForSet(source.questions, set);
    var chapters = Array.isArray(source.chapters) ? source.chapters.filter(Boolean) : [];
    var chapterCounts = chapters.map(function (c) {
      return {
        id: String(c.id),
        count: pool.filter(function (q) { return String(q.chapter) === String(c.id); }).length
      };
    });
    var perChapterText = '';
    if (chapterCounts.length) {
      var counts = chapterCounts.map(function (c) { return c.count; });
      var low = Math.min.apply(null, counts), high = Math.max.apply(null, counts);
      perChapterText = (low === high ? String(low) : low + ' to ' + high) + ' per chapter';
    }
    return {
      set: set, label: questionSetLabel(set), total: pool.length,
      chapterCounts: chapterCounts, perChapterText: perChapterText,
      countsText: (perChapterText ? perChapterText + ', ' : '') + pool.length + ' total'
    };
  }
  /* Missed questions that exist in the data and belong to one picked
     set, in missed-list order. This only reads the save: missed IDs
     outside the picked set, and IDs the data does not contain at all,
     stay in the save untouched and come back when their set is picked
     or their question returns. */
  function missedQuestionsForSet(questions, missedIds, setName) {
    var byId = {};
    questionsForSet(questions, setName).forEach(function (q) { byId[q.id] = q; });
    return (Array.isArray(missedIds) ? missedIds : [])
      .map(function (id) { return byId[id]; }).filter(Boolean);
  }

  /* ================= shop, coins, and power-ups =================
     Cosmetics and study power-ups, bought with coins. Coins are earned
     two ways: directly while answering (2 per correct answer, streak
     milestone coins, and a finishing bonus, with more for a perfect
     round) and by exchanging spendable XP at 5 XP = 1 coin. Level
     always runs on lifetime XP, which never goes down, so exchanging
     and spending can never lower a level. No real money, no random
     boxes: every cosmetic and consumable is listed at a fixed price.

     Exact reference maths, starting from a streak of 0 and no boosts.
     A normal Quick 10 here means right, right, right, right, wrong,
     twice (8 of 10): 96 XP, which exchanges for 19 coins with 1 XP
     left, plus 16 correct-answer coins and a 4 coin finishing bonus,
     for 39 coins in all. A perfect Quick 10 is 141 XP (28 coins, 1 XP
     left) plus 20 correct-answer, 15 streak milestone, 4 finishing,
     and 5 perfect coins: 72 coins. So one normal session buys a real
     Common piece, Rare pieces (70 to 175) still take a few sessions,
     and the 850 coin chase effect is about 22 normal Quick 10s.
     Cosmetic prices are the catalog's own and are not touched here. */
  var EXCHANGE_XP = 5;      // 5 spendable XP ...
  var EXCHANGE_COINS = 1;   // ... exchanges for 1 coin

  var SHOP_SLOTS = [
    { id: 'top', name: 'Training tops' },
    { id: 'bottom', name: 'Bottoms' },
    { id: 'shoes', name: 'Shoes' },
    { id: 'hat', name: 'Hats and caps' },
    { id: 'glasses', name: 'Glasses' },
    { id: 'bag', name: 'Bags' },
    { id: 'accessory', name: 'Accessories' },
    { id: 'background', name: 'Backgrounds' },
    { id: 'frame', name: 'Portrait frames' },
    { id: 'effect', name: 'Answer effects' },
    { id: 'theme', name: 'Themes' }
  ];

  /* Art fields (style, colours, graphic) ride on the item itself, so the
     character drawing below needs no second table to stay in sync. */
  var SHOP_ITEMS = [
    { id:'top-tee', slot:'top', name:'Indigo Training Tee', price:0, desc:'The everyday session tee, pulse line and all.', style:'tee', main:'#2c3a78', light:'#3a4c96', dark:'#1e2854', accent:'#3fd8e8', graphic:'pulse' },
    { id:'top-mint', slot:'top', name:'Mint Session Tee', price:18, desc:'Deep green with a mint training ring.', style:'tee', main:'#176b57', light:'#1f8a6e', dark:'#0f4a3c', accent:'#5ee6b0', graphic:'ring' },
    { id:'top-white', slot:'top', name:'Court White Tee', price:40, desc:'Clean white with an indigo barbell print.', style:'tee', main:'#d9deef', light:'#eef1fb', dark:'#a9b2d2', accent:'#2c3a78', graphic:'bar' },
    { id:'top-long', slot:'top', name:'Graphite Long Sleeve', price:65, desc:'A fitted long sleeve with cyan seam lines.', style:'long', main:'#2b3049', light:'#3a4060', dark:'#1b1f31', accent:'#3fd8e8' },
    { id:'top-hoodie', slot:'top', name:'Violet Warmup Hoodie', price:110, desc:'Hood, drawstrings, and a kangaroo pocket for cold mornings.', style:'hoodie', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#b79cff' },
    { id:'top-zip', slot:'top', name:'Cyan Quarter Zip', price:165, desc:'A coach style quarter zip with a cyan chest band.', style:'zip', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8' },
    { id:'top-jacket', slot:'top', name:'Coral Track Jacket', price:260, desc:'Full zip track jacket with sleeve stripes.', style:'jacket', main:'#9c3d33', light:'#b8503f', dark:'#6e2a23', accent:'#ff9a7a' },

    { id:'bottom-joggers', slot:'bottom', name:'Charcoal Joggers', price:0, desc:'Tapered joggers with ribbed cuffs.', style:'joggers', main:'#2e3348', light:'#3d435e', dark:'#1e2233', accent:'#3fd8e8' },
    { id:'bottom-track', slot:'bottom', name:'Navy Track Pants', price:35, desc:'Classic track pants with a cyan side stripe.', style:'track', main:'#1f2c63', light:'#2a3a7d', dark:'#141e45', accent:'#3fd8e8' },
    { id:'bottom-shorts', slot:'bottom', name:'Shorts Over Leggings', price:70, desc:'Training shorts layered over full leggings.', style:'shorts', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#5ee6b0' },
    { id:'bottom-cargo', slot:'bottom', name:'Slate Cargo Joggers', price:130, desc:'Cargo pockets for keys, cards, and earbuds.', style:'cargo', main:'#3a4356', light:'#4a556c', dark:'#272e3d', accent:'#b79cff' },
    { id:'bottom-tech', slot:'bottom', name:'Black Tech Pants', price:200, desc:'Black tech fabric with cyan knee seams.', style:'tech', main:'#191c2b', light:'#262b40', dark:'#0f1119', accent:'#3fd8e8' },

    { id:'shoes-white', slot:'shoes', name:'White Trainers', price:0, desc:'Reliable white trainers with a cyan sole line.', main:'#c9d0e8', light:'#e6eaf8', dark:'#8d97ba', accent:'#3fd8e8' },
    { id:'shoes-cyan', slot:'shoes', name:'Cyan Runners', price:25, desc:'Light runners in deep cyan.', main:'#17748e', light:'#1f94b4', dark:'#0f5064', accent:'#5ee6b0' },
    { id:'shoes-coral', slot:'shoes', name:'Coral Court Shoes', price:80, desc:'Coral court shoes with white laces.', main:'#a8442f', light:'#c4563a', dark:'#752d1f', accent:'#f3f5ff' },
    { id:'shoes-violet', slot:'shoes', name:'Violet Knit Trainers', price:150, desc:'Knit trainers in violet.', main:'#4a3290', light:'#5d42ad', dark:'#332266', accent:'#b79cff' },
    { id:'shoes-mint', slot:'shoes', name:'Mint Racers', price:280, desc:'Race day shoes, saved for big efforts.', main:'#14705a', light:'#1b8f72', dark:'#0c4d3d', accent:'#3fd8e8' },

    { id:'hat-none', slot:'hat', name:'No Hat', price:0, desc:'Just the short crop.', style:'none' },
    { id:'hat-cap', slot:'hat', name:'Cyan Training Cap', price:15, desc:'A curved brim cap with a pulse line.', style:'cap', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8' },
    { id:'hat-beanie', slot:'hat', name:'Indigo Beanie', price:50, desc:'Ribbed beanie for early outdoor sessions.', style:'beanie', main:'#2c3a78', light:'#3a4c96', dark:'#1e2854', accent:'#ff9a7a' },
    { id:'hat-coral', slot:'hat', name:'Coral Cap', price:95, desc:'The same training cap in coral.', style:'cap', main:'#9c3d33', light:'#b8503f', dark:'#6e2a23', accent:'#f3f5ff' },
    { id:'hat-five', slot:'hat', name:'Violet Five Panel', price:150, desc:'A five panel cap with a woven patch.', style:'fivepanel', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#3fd8e8' },

    { id:'glasses-none', slot:'glasses', name:'No Glasses', price:0, desc:'Nothing in the way.', style:'none' },
    { id:'glasses-clear', slot:'glasses', name:'Study Frames', price:45, desc:'Clear frames for long reading sessions.', style:'clear' },
    { id:'glasses-cyan', slot:'glasses', name:'Cyan Sport Shades', price:100, desc:'Wraparound shades with cyan lenses.', style:'sport', main:'#1b7d99' },
    { id:'glasses-violet', slot:'glasses', name:'Violet Sport Shades', price:175, desc:'Wraparound shades with violet lenses.', style:'sport', main:'#5d42ad' },

    { id:'bag-none', slot:'bag', name:'No Bag', price:0, desc:'Travel light.', style:'none' },
    { id:'bag-pack', slot:'bag', name:'Training Backpack', price:85, desc:'Books, shoes, and a water bottle in the side pocket.', style:'backpack', main:'#26315e', light:'#323f78', dark:'#182040', accent:'#3fd8e8' },
    { id:'bag-duffel', slot:'bag', name:'Gym Duffel', price:140, desc:'A proper gym duffel, parked by your feet.', style:'duffel', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#ff9a7a' },
    { id:'bag-sling', slot:'bag', name:'Violet Training Sling', price:190, desc:'A cross body sling for light days.', style:'sling', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#5ee6b0' },

    { id:'bg-gym', slot:'background', name:'Midnight Gym', price:0, desc:'Arched windows, a rack, and the moon outside.', art:'gym' },
    { id:'bg-track', slot:'background', name:'Night Track', price:75, desc:'Floodlights and lane lines after dark.', art:'track' },
    { id:'bg-studio', slot:'background', name:'Indigo Studio', price:120, desc:'Studio rings and light bars.', art:'studio' },
    { id:'bg-city', slot:'background', name:'City Lights', price:200, desc:'A rooftop view over lit windows.', art:'city' },
    { id:'bg-summit', slot:'background', name:'Dawn Summit', price:380, desc:'Coral dawn behind the peaks. The big one.', art:'summit' },

    { id:'effect-spark', slot:'effect', name:'Cyan Spark', price:0, desc:'Small cyan sparks on correct answers.', art:'spark' },
    { id:'effect-pulse', slot:'effect', name:'Heart Rate Pulse', price:60, desc:'A mint pulse line behind your athlete.', art:'pulse' },
    { id:'effect-rings', slot:'effect', name:'Training Rings', price:130, desc:'Orbit rings in violet, cyan, and coral.', art:'rings' },
    { id:'effect-confetti', slot:'effect', name:'Finish Line Confetti', price:190, desc:'Confetti in the quiz colours.', art:'confetti' },
    { id:'effect-aura', slot:'effect', name:'Second Wind', price:320, desc:'Rising currents of light when the streak gets going.', art:'aura' },

    { id:'theme-midnight', slot:'theme', name:'Midnight Indigo', price:0, desc:'The original night training look.', art:'midnight', swatch:['#0c101f','#3fd8e8','#b79cff','#ff9a7a'] },
    { id:'theme-current', slot:'theme', name:'Deep Current', price:80, desc:'Deep teal water with bright cyan.', art:'current', swatch:['#08151a','#35e0d0','#6fc3ff','#ffb59c'] },
    { id:'theme-violet', slot:'theme', name:'Violet Night', price:120, desc:'Violet takes the lead, cyan supports.', art:'violet', swatch:['#120e26','#b79cff','#3fd8e8','#ff9a7a'] },
    { id:'theme-dusk', slot:'theme', name:'Coral Dusk', price:160, desc:'Warm coral and pink over a plum base.', art:'dusk', swatch:['#171020','#ff9a7a','#ff8fc0','#3fd8e8'] },
    { id:'theme-mint', slot:'theme', name:'Mint Circuit', price:210, desc:'Mint green circuits on deep green.', art:'mint', swatch:['#0a1714','#5ee6b0','#3fd8e8','#b79cff'] },

    /* ---- expanded catalog. Original designs only: colour blocking,
       geometric prints, retro track shapes, compression fits and tech
       details, with no brand marks anywhere. pattern and panel are read
       by the torso, sleeve, leg and shoe drawing below, so the print is
       really on the garment. Rarity is filled in from price after the
       list, which keeps every band honest. ---- */
    { id:'top-stripe-tee', slot:'top', name:'Lane Stripe Tee', price:12, desc:'Navy tee with clean cyan lane stripes across the chest.', style:'tee', pattern:'stripes', main:'#24315e', light:'#303f78', dark:'#182144', accent:'#3fd8e8', panel:'#e8edff' },
    { id:'top-coral-block', slot:'top', name:'Teal Colour Block Tee', price:22, desc:'Deep teal up top, coral panel below, mint line between.', style:'tee', pattern:'colorblock', main:'#135263', light:'#1a6a80', dark:'#0c3945', accent:'#5ee6b0', panel:'#b8503f' },
    { id:'top-mesh-long', slot:'top', name:'Mesh Panel Long Sleeve', price:32, desc:'Charcoal long sleeve with dotted mesh side panels.', style:'long', pattern:'mesh', main:'#2e3348', light:'#3d435e', dark:'#1e2233', accent:'#5ee6b0', panel:'#1a1e30' },
    { id:'top-crew', slot:'top', name:'Slate Crew Sweatshirt', price:48, desc:'A relaxed crew sweatshirt with ribbed collar and hem.', style:'crew', main:'#3a4a6b', light:'#4a5d84', dark:'#28354f', accent:'#7fe6f2', panel:'#28354f' },
    { id:'top-coach-polo', slot:'top', name:'Coach Polo', price:58, desc:'A tidy coaching polo with a button placket and chest ring.', style:'polo', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8', panel:'#0d3749' },
    { id:'top-diagonal', slot:'top', name:'Diagonal Rush Tee', price:72, desc:'A violet tee cut by one bold cyan diagonal.', style:'tee', pattern:'diagonal', main:'#3c2a72', light:'#4c3790', dark:'#2a1e54', accent:'#3fd8e8', panel:'#17748e' },
    { id:'top-compression', slot:'top', name:'Contour Compression Top', price:88, desc:'Full coverage compression with seams that follow the training lines.', style:'compression', pattern:'contour', main:'#1b1f31', light:'#282e45', dark:'#121522', accent:'#3fd8e8', panel:'#22305e' },
    { id:'top-retro-hoodie', slot:'top', name:'Retro Band Hoodie', price:125, desc:'Plum hoodie with wide retro bands in coral and cream.', style:'hoodie', pattern:'retro', main:'#472a5e', light:'#573873', dark:'#331d45', accent:'#ff9a7a', panel:'#e8dcc8' },
    { id:'top-windbreaker', slot:'top', name:'Cyan Windbreaker', price:145, desc:'A hooded windbreaker, cyan shell over a navy lower panel.', style:'windbreaker', pattern:'colorblock', main:'#17748e', light:'#1f94b4', dark:'#0f5064', accent:'#e8edff', panel:'#1e2854' },
    { id:'top-chevron-zip', slot:'top', name:'Chevron Quarter Zip', price:165, desc:'Quarter zip with stacked chevrons pointing up the chest.', style:'zip', pattern:'chevron', main:'#24315e', light:'#303f78', dark:'#182144', accent:'#5ee6b0', panel:'#17748e' },
    { id:'top-abstract-hoodie', slot:'top', name:'Abstract Camo Hoodie', price:185, desc:'Soft abstract shapes in indigo, teal and violet.', style:'hoodie', pattern:'abstract', main:'#26315e', light:'#323f78', dark:'#182040', accent:'#3fd8e8', panel:'#146b5c', accent2:'#5d42ad' },
    { id:'top-training-vest', slot:'top', name:'Coral Training Vest', price:205, desc:'A zip training vest worn over a charcoal long sleeve.', style:'vest', main:'#a8442f', light:'#c4563a', dark:'#752d1f', accent:'#f3f5ff', panel:'#752d1f', under:'#2b3049', underDark:'#1b1f31', underLight:'#3a4060' },
    { id:'top-circuit', slot:'top', name:'Circuit Compression Top', price:235, desc:'Glowing circuit traces across a midnight compression top.', style:'compression', pattern:'circuit', main:'#161c38', light:'#20284c', dark:'#0f1327', accent:'#3fd8e8', panel:'#5ee6b0' },
    { id:'top-gradient-jacket', slot:'top', name:'Aurora Gradient Jacket', price:270, desc:'Violet shoulders fading into cyan at the hem.', style:'jacket', pattern:'gradient', main:'#46307e', light:'#573d99', dark:'#2a1e54', accent:'#7fe6f2', panel:'#17748e' },
    { id:'top-reflective', slot:'top', name:'Night Reflective Shell', price:310, desc:'Graphite shell with silver reflective bands for night sessions.', style:'windbreaker', pattern:'reflective', main:'#232838', light:'#313850', dark:'#161a26', accent:'#3fd8e8', panel:'#c9d4e8' },
    { id:'top-retro-track', slot:'top', name:'Heritage Track Jacket', price:360, desc:'Cream retro track jacket with navy and coral bands.', style:'jacket', pattern:'retro', main:'#d8d2c2', light:'#efe9da', dark:'#a89f88', accent:'#b8503f', panel:'#24315e' },
    { id:'top-prism-hoodie', slot:'top', name:'Prism Geometry Hoodie', price:460, desc:'Faceted triangles in cyan, violet and coral.', style:'hoodie', pattern:'prism', main:'#1d2450', light:'#283268', dark:'#141a3a', accent:'#3fd8e8', panel:'#5d42ad', accent2:'#b8503f' },
    { id:'top-summit-shell', slot:'top', name:'Summit Shell Jacket', price:720, desc:'The chase piece. A dawn summit printed across a technical shell.', style:'jacket', pattern:'peaks', main:'#2a2358', light:'#383073', dark:'#1c1742', accent:'#ff9a7a', panel:'#141a3e', accent2:'#cfd9ff' },

    { id:'bottom-fleece', slot:'bottom', name:'Fleece Sweatpants', price:20, desc:'Soft fleece sweatpants for rest days and warmups.', style:'joggers', main:'#44506e', light:'#55648a', dark:'#303a52', accent:'#c0c7e4', panel:'#303a52' },
    { id:'bottom-mint-stripe', slot:'bottom', name:'Mint Stripe Joggers', price:28, desc:'Charcoal joggers with a single mint side stripe.', style:'joggers', pattern:'side', main:'#272d42', light:'#353d58', dark:'#1a1e2e', accent:'#5ee6b0', panel:'#5ee6b0' },
    { id:'bottom-wide', slot:'bottom', name:'Oversized Warmup Pants', price:52, desc:'A relaxed oversized fit with room to move.', style:'wide', main:'#333a5c', light:'#424b73', dark:'#232842', accent:'#b79cff', panel:'#232842' },
    { id:'bottom-shorts-block', slot:'bottom', name:'Colour Block Shorts Set', price:78, desc:'Coral and navy shorts layered over full leggings.', style:'shorts', pattern:'colorblock', main:'#9c3d33', light:'#b8503f', dark:'#6e2a23', accent:'#f3f5ff', panel:'#1e2854' },
    { id:'bottom-compression', slot:'bottom', name:'Contour Compression Tights', price:95, desc:'Full length compression tights with cyan contour seams.', style:'compression', pattern:'contour', main:'#1b1f31', light:'#282e45', dark:'#121522', accent:'#3fd8e8', panel:'#22305e' },
    { id:'bottom-retro-snap', slot:'bottom', name:'Retro Snap Track Pants', price:120, desc:'Old school track pants with snap buttons down the leg.', style:'track', pattern:'retro', main:'#472a5e', light:'#573873', dark:'#331d45', accent:'#e8dcc8', panel:'#ff9a7a' },
    { id:'bottom-abstract-cargo', slot:'bottom', name:'Abstract Cargo Joggers', price:150, desc:'Cargo joggers in a soft indigo and teal abstract print.', style:'cargo', pattern:'abstract', main:'#2a3358', light:'#37426e', dark:'#1d2440', accent:'#3fd8e8', panel:'#146b5c', accent2:'#5d42ad' },
    { id:'bottom-chevron-tech', slot:'bottom', name:'Chevron Tech Pants', price:175, desc:'Tech pants with chevron panels at the shin.', style:'tech', pattern:'chevron', main:'#1e2438', light:'#2a324c', dark:'#141826', accent:'#5ee6b0', panel:'#14506b' },
    { id:'bottom-circuit', slot:'bottom', name:'Circuit Tech Pants', price:215, desc:'Circuit traces running the length of each leg.', style:'tech', pattern:'circuit', main:'#161c38', light:'#20284c', dark:'#0f1327', accent:'#3fd8e8', panel:'#5ee6b0' },
    { id:'bottom-reflective', slot:'bottom', name:'Night Reflective Joggers', price:265, desc:'Graphite joggers with silver reflective calf bands.', style:'joggers', pattern:'reflective', main:'#232838', light:'#313850', dark:'#161a26', accent:'#3fd8e8', panel:'#c9d4e8' },
    { id:'bottom-gradient', slot:'bottom', name:'Aurora Gradient Track Pants', price:340, desc:'Violet at the waist fading to deep cyan at the cuff.', style:'track', pattern:'gradient', main:'#3c2a72', light:'#4c3790', dark:'#2a1e54', accent:'#7fe6f2', panel:'#0f5064' },
    { id:'bottom-summit', slot:'bottom', name:'Summit Tech Pants', price:680, desc:'Matching chase pants with a dawn ridge line at the shin.', style:'tech', pattern:'peaks', main:'#221c4c', light:'#2e2666', dark:'#171338', accent:'#ff9a7a', panel:'#141a3e', accent2:'#cfd9ff' },

    { id:'shoes-slate', slot:'shoes', name:'Slate Trainers', price:14, desc:'Simple slate trainers with a coral sole line.', style:'trainer', main:'#3a4356', light:'#4a556c', dark:'#272e3d', accent:'#ff9a7a', panel:'#272e3d' },
    { id:'shoes-knit-mint', slot:'shoes', name:'Mint Knit Runners', price:32, desc:'A woven knit upper in deep mint.', style:'knit', main:'#176b57', light:'#1f8a6e', dark:'#0f4a3c', accent:'#b8f4da', panel:'#0f4a3c' },
    { id:'shoes-slipon', slot:'shoes', name:'Indigo Slip On Trainers', price:48, desc:'No laces, just a stretch collar and a pull tab.', style:'slipon', main:'#2c3a78', light:'#3a4c96', dark:'#1e2854', accent:'#3fd8e8', panel:'#1e2854' },
    { id:'shoes-court-white', slot:'shoes', name:'Classic Court Whites', price:68, desc:'Clean court shoes with a toe cap and navy stripe.', style:'court', main:'#dde2f2', light:'#f2f4fc', dark:'#a9b2d2', accent:'#24315e', panel:'#b8503f' },
    { id:'shoes-trail', slot:'shoes', name:'Trail Grip Shoes', price:88, desc:'Lugged soles and a reinforced toe for rough ground.', style:'trail', main:'#33504a', light:'#40665e', dark:'#223833', accent:'#5ee6b0', panel:'#1b1f31' },
    { id:'shoes-chunky', slot:'shoes', name:'Chunky Retro Trainers', price:115, desc:'A big sculpted sole in cream, violet and cyan.', style:'chunky', main:'#d8d2c2', light:'#efe9da', dark:'#a89f88', accent:'#5d42ad', panel:'#17748e' },
    { id:'shoes-hightop-cyan', slot:'shoes', name:'Cyan High Tops', price:145, desc:'Padded high tops with an ankle strap.', style:'hightop', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8', panel:'#0d3749' },
    { id:'shoes-racer-coral', slot:'shoes', name:'Coral Plate Racers', price:180, desc:'A curved racing plate under a light coral upper.', style:'racer', main:'#a8442f', light:'#c4563a', dark:'#752d1f', accent:'#ffd2c2', panel:'#1b1f31' },
    { id:'shoes-knit-prism', slot:'shoes', name:'Violet Knit Racers', price:210, desc:'Violet knit with cyan threads woven through.', style:'knit', pattern:'prism', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#3fd8e8', panel:'#17748e' },
    { id:'shoes-reflective', slot:'shoes', name:'Night Reflective Runners', price:250, desc:'Graphite runners that flash silver at night.', style:'trainer', pattern:'reflective', main:'#232838', light:'#313850', dark:'#161a26', accent:'#c9d4e8', panel:'#3fd8e8' },
    { id:'shoes-court-prism', slot:'shoes', name:'Prism Court Shoes', price:300, desc:'Court shoes split into cyan, violet and coral facets.', style:'court', pattern:'prism', main:'#24315e', light:'#303f78', dark:'#182144', accent:'#3fd8e8', panel:'#5d42ad', accent2:'#b8503f' },
    { id:'shoes-hightop-retro', slot:'shoes', name:'Heritage High Tops', price:360, desc:'Cream high tops with navy and coral retro bands.', style:'hightop', pattern:'retro', main:'#d8d2c2', light:'#efe9da', dark:'#a89f88', accent:'#b8503f', panel:'#24315e' },
    { id:'shoes-racer-carbon', slot:'shoes', name:'Midnight Carbon Racers', price:480, desc:'A midnight racer with a visible carbon style plate.', style:'racer', pattern:'circuit', main:'#161c38', light:'#20284c', dark:'#0f1327', accent:'#3fd8e8', panel:'#5ee6b0' },
    { id:'shoes-aurora', slot:'shoes', name:'Aurora Chase Racers', price:790, desc:'The chase racers. Violet, cyan and mint in one gradient.', style:'racer', pattern:'gradient', main:'#46307e', light:'#5d42ad', dark:'#2a1e54', accent:'#5ee6b0', panel:'#17748e' },

    { id:'hat-headband', slot:'hat', name:'Cyan Headband', price:12, desc:'A wide training headband with a pulse line.', style:'headband', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#3fd8e8' },
    { id:'hat-visor', slot:'hat', name:'Mint Running Visor', price:24, desc:'An open top visor for hot runs.', style:'visor', main:'#176b57', light:'#1f8a6e', dark:'#0f4a3c', accent:'#b8f4da' },
    { id:'hat-skullcap', slot:'hat', name:'Graphite Skull Cap', price:38, desc:'A close thermal cap for cold morning sessions.', style:'skullcap', main:'#2b3049', light:'#3a4060', dark:'#1b1f31', accent:'#3fd8e8' },
    { id:'hat-trucker', slot:'hat', name:'Mesh Trucker Cap', price:58, desc:'A foam front with breathable mesh behind.', style:'trucker', main:'#24315e', light:'#303f78', dark:'#182144', accent:'#ff9a7a' },
    { id:'hat-snapback', slot:'hat', name:'Violet Snapback', price:82, desc:'A flat brim snapback with a woven ring.', style:'snapback', main:'#46307e', light:'#573d99', dark:'#31205c', accent:'#3fd8e8' },
    { id:'hat-bucket', slot:'hat', name:'Teal Bucket Hat', price:108, desc:'A relaxed bucket hat with a stitched brim.', style:'bucket', main:'#135263', light:'#1a6a80', dark:'#0c3945', accent:'#5ee6b0' },
    { id:'hat-pom', slot:'hat', name:'Coral Pom Beanie', price:135, desc:'A ribbed beanie with a coral pom on top.', style:'pom', main:'#7a3428', light:'#9c4636', dark:'#57241b', accent:'#ff9a7a' },
    { id:'hat-reflective', slot:'hat', name:'Night Reflective Cap', price:185, desc:'Graphite cap with a silver reflective brim edge.', style:'cap', pattern:'reflective', main:'#232838', light:'#313850', dark:'#161a26', accent:'#c9d4e8' },
    { id:'hat-retro-five', slot:'hat', name:'Heritage Five Panel', price:260, desc:'Cream five panel with navy and coral bands.', style:'fivepanel', pattern:'retro', main:'#d8d2c2', light:'#efe9da', dark:'#a89f88', accent:'#b8503f', panel:'#24315e' },
    { id:'hat-aurora', slot:'hat', name:'Aurora Cap', price:420, desc:'A violet cap fading into cyan with tiny stars.', style:'cap', pattern:'gradient', main:'#46307e', light:'#573d99', dark:'#2a1e54', accent:'#5ee6b0', panel:'#17748e' },

    { id:'glasses-round', slot:'glasses', name:'Round Study Frames', price:28, desc:'Round frames for reading and review days.', style:'round', main:'#2b3049', accent:'#3fd8e8' },
    { id:'glasses-square', slot:'glasses', name:'Bold Square Frames', price:55, desc:'Strong square frames in deep indigo.', style:'square', main:'#24315e', accent:'#b79cff' },
    { id:'glasses-classic', slot:'glasses', name:'Classic Dark Shades', price:85, desc:'Timeless dark shades with cyan temple tips.', style:'classic', main:'#1b2036', accent:'#3fd8e8' },
    { id:'glasses-rimless', slot:'glasses', name:'Rimless Focus Frames', price:120, desc:'Barely there frames with a slim bridge.', style:'rimless', main:'#8d97ba', accent:'#bdf3fa' },
    { id:'glasses-shield', slot:'glasses', name:'Cyan Shield Shades', price:165, desc:'One wraparound shield lens for race day.', style:'shield', main:'#1b7d99', accent:'#5ee6b0' },
    { id:'glasses-teardrop', slot:'glasses', name:'Teardrop Shades', price:210, desc:'Slim metal teardrops with violet lenses.', style:'teardrop', main:'#5d42ad', accent:'#c9d4e8' },
    { id:'glasses-prism', slot:'glasses', name:'Prism Shield', price:320, desc:'A shield lens split into cyan, violet and coral.', style:'shield', pattern:'prism', main:'#1b7d99', accent:'#b79cff', panel:'#b8503f' },
    { id:'glasses-aurora', slot:'glasses', name:'Aurora Shades', price:450, desc:'Mirrored aurora lenses in violet, cyan and mint.', style:'sport', pattern:'gradient', main:'#5d42ad', accent:'#5ee6b0', panel:'#17748e' },

    { id:'bag-drawstring', slot:'bag', name:'Drawstring Gym Sack', price:30, desc:'A light sack for shoes and a towel.', style:'drawstring', main:'#24315e', light:'#303f78', dark:'#182144', accent:'#3fd8e8' },
    { id:'bag-tote', slot:'bag', name:'Canvas Training Tote', price:55, desc:'A sturdy tote parked by your feet.', style:'tote', main:'#3a4a6b', light:'#4a5d84', dark:'#28354f', accent:'#ff9a7a' },
    { id:'bag-belt', slot:'bag', name:'Running Belt Bag', price:80, desc:'Keys and cards riding at the waist.', style:'belt', main:'#14506b', light:'#1b688a', dark:'#0d3749', accent:'#5ee6b0' },
    { id:'bag-shoe', slot:'bag', name:'Shoe Carry Bag', price:105, desc:'A vented case that keeps trainers separate.', style:'shoebag', main:'#2b3049', light:'#3a4060', dark:'#1b1f31', accent:'#3fd8e8' },
    { id:'bag-abstract-pack', slot:'bag', name:'Abstract Print Backpack', price:145, desc:'The training backpack in an indigo abstract print.', style:'backpack', pattern:'abstract', main:'#2a3358', light:'#37426e', dark:'#1d2440', accent:'#5ee6b0', panel:'#146b5c' },
    { id:'bag-rolltop', slot:'bag', name:'Roll Top Pack', price:195, desc:'A tall roll top with a front zip and bottle pocket.', style:'rolltop', main:'#135263', light:'#1a6a80', dark:'#0c3945', accent:'#ff9a7a' },
    { id:'bag-duffel-retro', slot:'bag', name:'Heritage Duffel', price:275, desc:'A cream duffel with navy and coral retro stripes.', style:'duffel', pattern:'retro', main:'#c9c0aa', light:'#e2dbc8', dark:'#8f856c', accent:'#b8503f', panel:'#24315e' },
    { id:'bag-expedition', slot:'bag', name:'Summit Expedition Pack', price:480, desc:'A big technical pack with straps, lid and ridge print.', style:'expedition', main:'#2a2358', light:'#383073', dark:'#1c1742', accent:'#ff9a7a', panel:'#141a3e' },

    { id:'accessory-none', slot:'accessory', name:'No Accessory', price:0, desc:'Nothing extra today.', style:'none' },
    { id:'accessory-wristbands', slot:'accessory', name:'Training Wristbands', price:12, desc:'Cyan wristbands on both wrists.', style:'wristbands', main:'#14506b', accent:'#3fd8e8' },
    { id:'accessory-bottle', slot:'accessory', name:'Steel Training Bottle', price:25, desc:'A tall steel bottle waiting by your foot.', style:'bottle', main:'#17748e', accent:'#5ee6b0' },
    { id:'accessory-towel', slot:'accessory', name:'Shoulder Towel', price:40, desc:'A mint gym towel over one shoulder.', style:'towel', main:'#2a8a72', accent:'#b8f4da' },
    { id:'accessory-rope', slot:'accessory', name:'Speed Jump Rope', price:65, desc:'A coiled speed rope ready for intervals.', style:'rope', main:'#b8503f', accent:'#3fd8e8' },
    { id:'accessory-armband', slot:'accessory', name:'Phone Armband', price:90, desc:'A secure armband with a glowing screen.', style:'armband', main:'#1b1f31', accent:'#3fd8e8' },
    { id:'accessory-gloves', slot:'accessory', name:'Training Gloves', price:120, desc:'Padded lifting gloves with wrist wraps.', style:'gloves', main:'#232838', accent:'#ff9a7a' },
    { id:'accessory-stopwatch', slot:'accessory', name:'Coach Stopwatch', price:160, desc:'A stopwatch on a lanyard, ready to time sets.', style:'stopwatch', main:'#24315e', accent:'#5ee6b0' },
    { id:'accessory-watch', slot:'accessory', name:'Training Watch', price:230, desc:'Heart rate, pace and streaks on one bright face.', style:'watch', main:'#141a2e', accent:'#5ee6b0' },
    { id:'accessory-headphones', slot:'accessory', name:'Focus Headphones', price:340, desc:'Over ear headphones for deep study and warmups.', style:'headphones', main:'#1d2450', accent:'#b79cff' },

    { id:'bg-court', slot:'background', name:'Midnight Court', price:65, desc:'An indoor court with a hoop and polished lines.', art:'court' },
    { id:'bg-library', slot:'background', name:'Study Library', price:95, desc:'Tall shelves and a quiet lamp glow.', art:'library' },
    { id:'bg-pool', slot:'background', name:'Aquatic Center', price:135, desc:'Lane ropes and bright water after hours.', art:'pool' },
    { id:'bg-climb', slot:'background', name:'Climbing Wall', price:175, desc:'A bouldering wall dotted with colourful holds.', art:'climb' },
    { id:'bg-trail', slot:'background', name:'Forest Trail Dawn', price:220, desc:'Pines, mist and first light on the trail.', art:'trail' },
    { id:'bg-tunnel', slot:'background', name:'Stadium Tunnel', price:285, desc:'Light bars leading out to the field.', art:'tunnel' },
    { id:'bg-river', slot:'background', name:'River Lights', price:370, desc:'A stone arch bridge and lights on the water.', art:'river' },
    { id:'bg-aurora', slot:'background', name:'Aurora Field', price:520, desc:'Violet and mint aurora over a quiet field.', art:'aurora' },

    { id:'frame-none', slot:'frame', name:'No Frame', price:0, desc:'A clean portrait edge.', art:'none' },
    { id:'frame-cyan', slot:'frame', name:'Cyan Line Frame', price:35, desc:'A slim cyan line around the portrait.', art:'line', colors:['#3fd8e8'] },
    { id:'frame-track', slot:'frame', name:'Track Lane Frame', price:75, desc:'Lane lines and tick marks around the edge.', art:'track', colors:['#ff9a7a','#f3f5ff'] },
    { id:'frame-corners', slot:'frame', name:'Violet Corner Frame', price:120, desc:'Bold violet corners, open in the middle.', art:'corners', colors:['#b79cff','#3fd8e8'] },
    { id:'frame-circuit', slot:'frame', name:'Circuit Frame', price:180, desc:'Circuit traces and nodes around the portrait.', art:'circuit', colors:['#3fd8e8','#5ee6b0'] },
    { id:'frame-confetti', slot:'frame', name:'Confetti Frame', price:240, desc:'A celebration border in the quiz colours.', art:'confetti', colors:['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0'] },
    { id:'frame-prism', slot:'frame', name:'Prism Frame', price:340, desc:'Faceted cyan, violet and coral edges.', art:'prism', colors:['#3fd8e8','#b79cff','#ff9a7a'] },
    { id:'frame-aura', slot:'frame', name:'Second Wind Aura Frame', price:650, desc:'The chase frame. Double light lines with rising stars.', art:'aura', colors:['#3fd8e8','#b79cff','#5ee6b0','#ff9a7a'] },

    { id:'effect-ripple', slot:'effect', name:'Calm Ripple', price:35, desc:'Soft rings spreading from your feet.', art:'ripple', fx:'ripple', colors:['#3fd8e8','#7fe6f2','#5ee6b0'] },
    { id:'effect-starfall', slot:'effect', name:'Starfall', price:70, desc:'Small stars drifting down on correct answers.', art:'starfall', fx:'starfall', colors:['#bdf3fa','#b79cff','#f3f5ff'] },
    { id:'effect-orbs', slot:'effect', name:'XP Orbs', price:110, desc:'Glowing orbs rising as the XP lands.', art:'orbs', fx:'orbs', colors:['#b79cff','#3fd8e8','#5ee6b0'] },
    { id:'effect-comet', slot:'effect', name:'Comet Trails', price:155, desc:'Comets streaking past with cyan tails.', art:'comet', fx:'comet', colors:['#3fd8e8','#bdf3fa','#b79cff'] },
    { id:'effect-ribbons', slot:'effect', name:'Finish Ribbons', price:200, desc:'Ribbons streaming like a finish line tape.', art:'ribbons', fx:'ribbons', colors:['#ff9a7a','#3fd8e8','#5ee6b0','#b79cff'] },
    { id:'effect-shockwave', slot:'effect', name:'Shockwave', price:245, desc:'One clean wave bursting outward.', art:'shockwave', fx:'shockwave', colors:['#3fd8e8','#b79cff','#f3f5ff'] },
    { id:'effect-lightning', slot:'effect', name:'Night Lightning', price:300, desc:'Quick violet lightning at the edges.', art:'lightning', fx:'lightning', colors:['#b79cff','#7fe6f2','#f3f5ff'] },
    { id:'effect-flame', slot:'effect', name:'Streak Flame', price:360, desc:'Coral flame currents that grow with the streak.', art:'flame', fx:'flame', colors:['#ff9a7a','#ff6b5e','#ffd2c2'] },
    { id:'effect-fireworks', slot:'effect', name:'Finish Fireworks', price:430, desc:'Small fireworks in cyan, violet and coral.', art:'fireworks', fx:'fireworks', colors:['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0'] },
    { id:'effect-prism', slot:'effect', name:'Prism Shards', price:500, desc:'Light split into floating geometric shards.', art:'prism', fx:'prism', colors:['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0'] },
    { id:'effect-launch', slot:'effect', name:'Launch Trail', price:650, desc:'A rising launch trail with a ring of light.', art:'launch', fx:'launch', colors:['#5ee6b0','#3fd8e8','#f3f5ff'] },
    { id:'effect-nebula', slot:'effect', name:'Nebula Second Wind', price:850, desc:'The chase effect. A whole nebula turning behind you.', art:'nebula', fx:'nebula', colors:['#b79cff','#3fd8e8','#ff8fc0','#5ee6b0'] },

    { id:'theme-court', slot:'theme', name:'Indigo Court', price:95, desc:'Royal indigo with bright court cyan.', art:'court', swatch:['#0d1430','#4dc9ff','#ff9a7a','#b79cff'] },
    { id:'theme-graphite', slot:'theme', name:'Graphite Cyan', price:140, desc:'Cool graphite lifted by one clear cyan.', art:'graphite', swatch:['#10131c','#3fd8e8','#c0c7e4','#5ee6b0'] },
    { id:'theme-forest', slot:'theme', name:'Forest Night', price:185, desc:'Deep forest green with mint and sky.', art:'forest', swatch:['#081612','#5ee6b0','#7fe6f2','#ffb59c'] },
    { id:'theme-glacier', slot:'theme', name:'Glacier', price:230, desc:'Pale glacier blue over a dark base.', art:'glacier', swatch:['#0a1424','#9be8ff','#6fc3ff','#b79cff'] },
    { id:'theme-plum', slot:'theme', name:'Plum Pulse', price:285, desc:'Rich plum with a mint pulse.', art:'plum', swatch:['#160d24','#c99aff','#5ee6b0','#ff8fc0'] },
    { id:'theme-rose', slot:'theme', name:'Rose Circuit', price:350, desc:'Rose and cyan circuits on near black plum.', art:'rose', swatch:['#170d1c','#ff8fc0','#3fd8e8','#b79cff'] },
    { id:'theme-neon', slot:'theme', name:'Neon Track', price:460, desc:'Magenta and cyan stadium lights at full glow.', art:'neon', swatch:['#0d0a24','#ff7ae0','#3fd8e8','#5ee6b0'] }
  ];
  /* Rarity is a price band, filled in here so the catalog above can
     never disagree with it. Colours are for the shop UI; the name is
     always there too, so meaning is never colour alone. */
  var SHOP_RARITIES = [
    { id:'starter', name:'Starter', color:'#c0c7e4' },
    { id:'common', name:'Common', color:'#5ee6b0' },
    { id:'rare', name:'Rare', color:'#3fd8e8' },
    { id:'epic', name:'Epic', color:'#b79cff' },
    { id:'legendary', name:'Legendary', color:'#ff8fc0' }
  ];
  var EFFECT_FX = {
    spark:{ fx:'spark', colors:['#3fd8e8','#bdf3fa'] },
    pulse:{ fx:'pulse', colors:['#5ee6b0','#3fd8e8'] },
    rings:{ fx:'rings', colors:['#b79cff','#3fd8e8','#ff9a7a'] },
    confetti:{ fx:'confetti', colors:['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0','#ff8fc0'] },
    aura:{ fx:'aura', colors:['#3fd8e8','#b79cff','#5ee6b0','#ff9a7a'] }
  };
  SHOP_ITEMS.forEach(function (item) {
    item.rarity = item.price === 0 ? 'starter' : item.price <= 69 ? 'common'
      : item.price <= 179 ? 'rare' : item.price <= 399 ? 'epic' : 'legendary';
    /* Effects from the first catalog get the same fx and colors fields
       the new ones carry, so the answer animation reads one shape. */
    if (item.slot === 'effect' && !item.fx && EFFECT_FX[item.art]) {
      item.fx = EFFECT_FX[item.art].fx;
      item.colors = EFFECT_FX[item.art].colors.slice();
    }
  });
  var ITEM_BY_ID = {};
  SHOP_ITEMS.forEach(function (item) { ITEM_BY_ID[item.id] = item; });
  var DEFAULT_EQUIPPED = {
    top: 'top-tee', bottom: 'bottom-joggers', shoes: 'shoes-white',
    hat: 'hat-none', glasses: 'glasses-none', bag: 'bag-none',
    accessory: 'accessory-none', background: 'bg-gym', frame: 'frame-none',
    effect: 'effect-spark', theme: 'theme-midnight'
  };
  function freeItemIds() {
    return SHOP_ITEMS.filter(function (i) { return i.price === 0; })
      .map(function (i) { return i.id; });
  }

  /* Exchange spendable XP for coins, in whole 5 XP blocks. amount is an
     XP number or 'all'. Asking for more than the balance fails cleanly
     instead of quietly exchanging part of it. Lifetime XP is never
     touched, so the level cannot move. */
  function exchangeXP(save, amount) {
    var balance = int(save.spendableXP);
    var want = amount === 'all' ? balance : Math.floor(Number(amount));
    if (!isFinite(want) || want <= 0) return { ok: false, reason: 'amount', xp: 0, coins: 0 };
    if (want > balance) return { ok: false, reason: 'xp', need: want - balance, xp: 0, coins: 0 };
    var blocks = Math.floor(want / EXCHANGE_XP);
    if (blocks <= 0) return { ok: false, reason: 'xp', need: EXCHANGE_XP - balance, xp: 0, coins: 0 };
    save.spendableXP = balance - blocks * EXCHANGE_XP;
    save.coins = int(save.coins) + blocks * EXCHANGE_COINS;
    return { ok: true, xp: blocks * EXCHANGE_XP, coins: blocks * EXCHANGE_COINS };
  }

  function buyItem(save, id) {
    var item = ITEM_BY_ID[id];
    if (!item) return { ok: false, reason: 'unknown' };
    if (save.ownedItems.indexOf(id) >= 0) return { ok: false, reason: 'owned', item: item };
    if (int(save.coins) < item.price) {
      return { ok: false, reason: 'coins', need: item.price - int(save.coins), item: item };
    }
    save.coins = int(save.coins) - item.price;
    save.ownedItems.push(id);
    save.equipped[item.slot] = id;   // wear it straight away
    return { ok: true, item: item };
  }

  /* Equip an owned item, or, if it is already on and is not the free
     default, take it off back to that default. */
  function toggleEquip(save, id) {
    var item = ITEM_BY_ID[id];
    if (!item || save.ownedItems.indexOf(id) < 0) return { ok: false, reason: 'unowned' };
    if (save.equipped[item.slot] === id && DEFAULT_EQUIPPED[item.slot] !== id) {
      save.equipped[item.slot] = DEFAULT_EQUIPPED[item.slot];
      return { ok: true, equipped: false, item: item };
    }
    save.equipped[item.slot] = id;
    return { ok: true, equipped: true, item: item };
  }


  /* ================= coin rewards and power-ups =================
     Direct coins sit on top of the 5 spendable XP = 1 coin exchange:
       - 2 coins for every correct answer;
       - streak milestones: +5 at a streak of 5, +10 at 10, and +10
         at 20, 30, 40, and every 10 after that;
       - finishing a round of 5 or more: 2 + 1 per full 5 questions
         (Quick 10 = 4, 30 questions = 8, 90 = 20);
       - a perfect round of 5 or more adds half the round length,
         rounded down (Quick 10 = 5, 30 = 15, 90 = 45).
     Rounds under 5 questions get no finishing or perfect bonus, so a
     one-question retry cannot be farmed for round bonuses.

     Power-ups are original, deterministic study helpers. There is no
     timer, no opponent, and nothing random about what you earn or can
     buy. The only shuffle involved is which wrong choices an
     elimination power-up removes, and it can never remove the correct
     one. High Rep Challenge never stakes anything you own: a wrong
     answer pays 0 XP and 0 coins for that question and uses the
     power-up up, and your coin and XP balances never go down.

     Stacking rules, enforced when a power-up is activated:
       - one XP multiplier at a time. Double XP, High Rep Challenge,
         and XP Boost cannot be armed together, so triple XP can never
         be doubled or boosted on top of itself;
       - Coin Rush is coins, not an XP multiplier, so it may run
         alongside any one multiplier;
       - one elimination per question. Clear One and Narrow It Down
         cannot be combined to leave only the correct answer;
       - Streak Shield and Second Chance may both be armed. Second
         Chance catches the first wrong attempt, so it goes first; the
         Shield only matters if the final answer is still wrong;
       - an already-armed power-up cannot be armed again, so counts are
         never spent twice on the same effect. */
  var COINS_PER_CORRECT = 2;
  var CHALLENGE_BONUS_COINS = 10;
  var COIN_RUSH_COINS = 3;        // extra coins per correct answer ...
  var COIN_RUSH_CORRECT = 5;      // ... for the next 5 correct answers (15 max)
  var XP_BOOST_QUESTIONS = 5;     // +50% XP, rounded up, for 5 answered questions

  var POWER_UPS = [
    { id: 'double-xp', name: 'Double XP', price: 15, icon: 'double',
      short: '2x XP, next question',
      desc: 'Doubles the XP from your next answered question, right or wrong.',
      earned: 'Reach a streak of 15.' },
    { id: 'high-rep-challenge', name: 'High Rep Challenge', price: 20, icon: 'challenge',
      short: '3x XP + 10 coins if right',
      desc: 'Next question: right pays triple XP plus 10 bonus coins. Wrong pays 0 XP and 0 coins for that question and uses the challenge up. You never stake or lose coins or XP you already own.',
      earned: 'Finish a round of 30 or more at 80% or better.' },
    { id: 'narrow-it-down', name: 'Narrow It Down', price: 20, icon: 'narrow',
      short: 'Removes 2 wrong choices',
      desc: 'Removes exactly two wrong choices from this question. It can never remove the correct one.',
      earned: 'Reach a streak of 30, and every 10 after that.' },
    { id: 'clear-one', name: 'Clear One', price: 12, icon: 'clear',
      short: 'Removes 1 wrong choice',
      desc: 'Removes one wrong choice from this question.',
      earned: 'Reach a streak of 5.' },
    { id: 'streak-shield', name: 'Streak Shield', price: 18, icon: 'shield',
      short: 'One wrong keeps your streak',
      desc: 'Stays armed until a final wrong answer would end a streak, then keeps that streak instead.',
      earned: 'Reach a streak of 10.' },
    { id: 'second-chance', name: 'Second Chance', price: 25, icon: 'second',
      short: 'Retry one wrong attempt',
      desc: 'Stays armed until a wrong attempt. That attempt is not recorded, the choice is crossed out, and you answer the same question again.',
      earned: 'Reach a streak of 20.' },
    { id: 'coin-rush', name: 'Coin Rush', price: 18, icon: 'rush',
      short: '+3 coins, next 5 correct',
      desc: 'Adds 3 extra coins to each of your next 5 correct answers, 15 coins at most. The shop price is above that maximum on purpose, so it can never be bought and farmed for a profit. Best earned.',
      earned: 'Finish a perfect round of 10 or more.' },
    { id: 'xp-boost', name: 'XP Boost', price: 30, icon: 'boost',
      short: '+50% XP, next 5 questions',
      desc: 'Adds 50% XP, rounded up, to your next 5 answered questions.',
      earned: 'Finish a perfect round of 30 or more.' }
  ];
  var POWER_UP_BY_ID = {};
  POWER_UPS.forEach(function (u) { POWER_UP_BY_ID[u.id] = u; });
  /* Given once, when a save has no powerUps field at all: a brand new
     save, an older save, or an older backup code. A save that already
     carries the field keeps its counts exactly, including all zeroes,
     so the starter set is never re-granted. */
  var STARTER_POWER_UPS = {
    'double-xp': 2, 'high-rep-challenge': 1, 'narrow-it-down': 1,
    'clear-one': 2, 'streak-shield': 1, 'second-chance': 1,
    'coin-rush': 1, 'xp-boost': 1
  };
  function defaultActiveEffects() {
    return {
      doubleXP: false, challenge: false, streakShield: false,
      secondChance: false, coinRushCorrectLeft: 0, xpBoostQuestionsLeft: 0
    };
  }
  function sanitizePowerUps(raw, fieldPresent) {
    var out = {};
    POWER_UPS.forEach(function (u) {
      out[u.id] = fieldPresent
        ? Math.min(999, int(raw && typeof raw === 'object' ? raw[u.id] : 0))
        : STARTER_POWER_UPS[u.id];
    });
    return out;
  }
  function sanitizeActiveEffects(raw) {
    var out = defaultActiveEffects();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    ['doubleXP', 'challenge', 'streakShield', 'secondChance'].forEach(function (k) {
      out[k] = raw[k] === true;
    });
    /* One activation is the most that can ever be armed, so a damaged
       or hand-edited count is capped at one activation's worth. */
    out.coinRushCorrectLeft = Math.min(COIN_RUSH_CORRECT, int(raw.coinRushCorrectLeft));
    out.xpBoostQuestionsLeft = Math.min(XP_BOOST_QUESTIONS, int(raw.xpBoostQuestionsLeft));
    return out;
  }
  /* A save object that never passed through sanitizeSave (an old object
     handed straight to applyAnswer, say) still migrates here. */
  function ensurePowerUpState(save) {
    if (!('powerUps' in save)) save.powerUps = sanitizePowerUps(null, false);
    else save.powerUps = sanitizePowerUps(save.powerUps, true);
    save.activeEffects = sanitizeActiveEffects(save.activeEffects);
    if (typeof save.coins !== 'number' || !isFinite(save.coins)) save.coins = 0;
    return save;
  }
  function grantPowerUp(save, id, count) {
    if (!POWER_UP_BY_ID[id]) return null;
    ensurePowerUpState(save);
    save.powerUps[id] = Math.min(999, save.powerUps[id] + (count || 1));
    return id;
  }
  function buyPowerUp(save, id) {
    var item = POWER_UP_BY_ID[id];
    if (!item) return { ok: false, reason: 'unknown' };
    ensurePowerUpState(save);
    if (int(save.coins) < item.price) {
      return { ok: false, reason: 'coins', need: item.price - int(save.coins), item: item };
    }
    save.coins = int(save.coins) - item.price;
    save.powerUps[id] = Math.min(999, save.powerUps[id] + 1);
    return { ok: true, item: item, count: save.powerUps[id] };
  }
  function streakMilestoneCoins(streak) {
    if (streak === 5) return 5;
    if (streak >= 10 && streak % 10 === 0) return 10;
    return 0;
  }
  function powerUpForStreak(streak) {
    if (streak === 5) return 'clear-one';
    if (streak === 10) return 'streak-shield';
    if (streak === 15) return 'double-xp';
    if (streak === 20) return 'second-chance';
    if (streak >= 30 && streak % 10 === 0) return 'narrow-it-down';
    return null;
  }
  /* Arm a power-up that rides in the save. Eliminations belong to one
     question, so they go through useElimination instead. Reasons:
     unknown, empty, question, active (already armed), conflict (an XP
     multiplier is already running). Nothing is spent on a failure. */
  function activatePowerUp(save, id) {
    var item = POWER_UP_BY_ID[id];
    if (!item) return { ok: false, reason: 'unknown' };
    ensurePowerUpState(save);
    if (id === 'clear-one' || id === 'narrow-it-down') {
      return { ok: false, reason: 'question', item: item };
    }
    var a = save.activeEffects;
    var armed = {
      'double-xp': a.doubleXP, 'high-rep-challenge': a.challenge,
      'streak-shield': a.streakShield, 'second-chance': a.secondChance,
      'coin-rush': a.coinRushCorrectLeft > 0, 'xp-boost': a.xpBoostQuestionsLeft > 0
    };
    if (armed[id]) return { ok: false, reason: 'active', item: item };
    var multiplierRunning = a.doubleXP || a.challenge || a.xpBoostQuestionsLeft > 0;
    if ((id === 'double-xp' || id === 'high-rep-challenge' || id === 'xp-boost') &&
        multiplierRunning) return { ok: false, reason: 'conflict', item: item };
    if (save.powerUps[id] <= 0) return { ok: false, reason: 'empty', item: item };
    save.powerUps[id] -= 1;
    if (id === 'double-xp') a.doubleXP = true;
    else if (id === 'high-rep-challenge') a.challenge = true;
    else if (id === 'streak-shield') a.streakShield = true;
    else if (id === 'second-chance') a.secondChance = true;
    else if (id === 'coin-rush') a.coinRushCorrectLeft = COIN_RUSH_CORRECT;
    else if (id === 'xp-boost') a.xpBoostQuestionsLeft = XP_BOOST_QUESTIONS;
    return { ok: true, item: item, activeEffects: a };
  }
  /* Which displayed choices an elimination removes: wrong ones only,
     never the correct index, never one already removed. Pure, with the
     shuffle's rng injectable for tests. */
  function eliminateWrongChoices(totalChoices, correctIndex, count, already, rng) {
    var gone = Array.isArray(already) ? already : [];
    var wrong = [];
    for (var i = 0; i < int(totalChoices); i++) {
      if (i !== correctIndex && gone.indexOf(i) < 0) wrong.push(i);
    }
    return shuffle(wrong, rng).slice(0, Math.min(int(count), wrong.length))
      .sort(function (x, y) { return x - y; });
  }
  /* Spend Clear One or Narrow It Down on this question. One elimination
     per question, so any already-removed choice refuses the second. */
  function useElimination(save, id, totalChoices, correctIndex, already, rng, exclude) {
    var item = POWER_UP_BY_ID[id];
    if (!item || (id !== 'clear-one' && id !== 'narrow-it-down')) {
      return { ok: false, reason: 'unknown' };
    }
    ensurePowerUpState(save);
    if (Array.isArray(already) && already.length) {
      return { ok: false, reason: 'conflict', item: item };
    }
    if (save.powerUps[id] <= 0) return { ok: false, reason: 'empty', item: item };
    /* exclude is a choice already crossed out another way (a Second
       Chance attempt), so an elimination is never wasted on it. */
    var eliminated = eliminateWrongChoices(totalChoices, correctIndex,
      id === 'narrow-it-down' ? 2 : 1, Array.isArray(exclude) ? exclude : [], rng);
    if (!eliminated.length) return { ok: false, reason: 'none', item: item };
    save.powerUps[id] -= 1;
    return { ok: true, item: item, eliminated: eliminated };
  }
  /* Second Chance, checked before an answer is recorded. A wrong
     attempt while armed, once per question, is caught: the power-up is
     used up and the caller records nothing at all for that attempt, so
     XP, coins, streaks, totals, the missed list, and any armed
     multiplier are all exactly as they were. */
  function consumeSecondChance(save, correct, alreadyUsedThisQuestion) {
    ensurePowerUpState(save);
    if (correct || alreadyUsedThisQuestion || !save.activeEffects.secondChance) {
      return { secondChance: false };
    }
    save.activeEffects.secondChance = false;
    return { secondChance: true };
  }
  /* Round-end rewards, granted once by the caller when a run finishes.
     Returns the breakdown so the results screen can show its working. */
  function finishRoundRewards(save, score, total) {
    ensurePowerUpState(save);
    total = int(total); score = Math.min(total, int(score));
    var finishCoins = total >= 5 ? 2 + Math.floor(total / 5) : 0;
    var perfect = total > 0 && score === total;
    var perfectCoins = perfect && total >= 5 ? Math.floor(total / 2) : 0;
    var earned = [];
    if (perfect && total >= 10) earned.push(grantPowerUp(save, 'coin-rush'));
    if (perfect && total >= 30) earned.push(grantPowerUp(save, 'xp-boost'));
    if (total >= 30 && score / total >= 0.8) earned.push(grantPowerUp(save, 'high-rep-challenge'));
    save.coins = int(save.coins) + finishCoins + perfectCoins;
    return {
      coins: finishCoins + perfectCoins, finishCoins: finishCoins,
      perfectCoins: perfectCoins, perfect: perfect,
      powerUpsEarned: earned.filter(Boolean)
    };
  }
  /* Shop browsing, pure so the filters can be tested without a page.
     Category is a slot id or 'all'; rarity a rarity id or 'all';
     ownership 'all', 'owned', or 'unowned'; sort 'price-low',
     'price-high', 'rarity' (Legendary first), or 'name'. */
  function filterShopItems(items, view, ownedItems) {
    view = view || {};
    var owned = {};
    (Array.isArray(ownedItems) ? ownedItems : []).forEach(function (id) { owned[id] = true; });
    var rank = {};
    SHOP_RARITIES.forEach(function (r, i) { rank[r.id] = i; });
    var out = (Array.isArray(items) ? items : []).filter(function (item) {
      if (view.category && view.category !== 'all' && item.slot !== view.category) return false;
      if (view.rarity && view.rarity !== 'all' && item.rarity !== view.rarity) return false;
      if (view.ownership === 'owned' && !owned[item.id]) return false;
      if (view.ownership === 'unowned' && owned[item.id]) return false;
      return true;
    });
    var byName = function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; };
    out.sort(function (a, b) {
      if (view.sort === 'price-high') return b.price - a.price || byName(a, b);
      if (view.sort === 'rarity') {
        return (rank[b.rarity] || 0) - (rank[a.rarity] || 0) || b.price - a.price || byName(a, b);
      }
      if (view.sort === 'name') return byName(a, b);
      return a.price - b.price || byName(a, b);
    });
    return out;
  }
  /* The 17 answer effects, one animation family each. The browser
     engine below reads this table plus the item's own fx and colors, so
     shape, motion, and colour all differ per effect. Kept in the pure
     half so a test can prove every catalog effect has a family. */
  var EFFECT_ANIMATIONS = {
    spark:      { count: 18, label: 'short cyan streaks bursting outward' },
    pulse:      { count: 5,  label: 'heart rate pulse lines sweeping across' },
    rings:      { count: 4,  label: 'concentric orbit rings opening up' },
    confetti:   { count: 30, label: 'confetti rectangles falling and spinning' },
    aura:       { count: 10, label: 'soft columns of light rising' },
    ripple:     { count: 4,  label: 'flat ellipses spreading like water' },
    starfall:   { count: 20, label: 'small stars drifting down' },
    orbs:       { count: 14, label: 'glowing orbs floating up' },
    comet:      { count: 8,  label: 'comets streaking diagonally with tails' },
    ribbons:    { count: 7,  label: 'finish ribbons streaming sideways' },
    shockwave:  { count: 16, label: 'one fast wave with flying shards' },
    lightning:  { count: 6,  label: 'jagged bolts flashing at the edges' },
    flame:      { count: 16, label: 'coral flames flickering upward' },
    fireworks:  { count: 36, label: 'three firework bursts' },
    prism:      { count: 14, label: 'geometric shards turning in the light' },
    launch:     { count: 20, label: 'a trail launching straight up' },
    nebula:     { count: 18, label: 'a swirling nebula with stars' }
  };

  /* ================= character appearance =================
     Free for everyone, never a shop item and never priced in coins:
     traits a person picks for themselves (skin tone, hair, body, build,
     height, shape definition, facial hair), with no race or gender button and no trait
     locked to any other, except that facial hair is hidden under a
     hijab. The defaults are the athlete exactly as first drawn, so a
     save or backup from before customization existed renders the
     identical figure, byte for byte (test-customization.js pins this
     against renders captured before the feature was added). */
  var SKIN_TONES = [
    { id:'tone-1', name:'Skin tone 1', base:'#f3d7c3', light:'#f9e6d6', hi:'#fdf0e4', shade:'#dfb79e', deep:'#c29274', line:'#a97857', lip:'#b97868', lipLine:'#8c5044', lipHi:'#d29a8a' },
    { id:'tone-2', name:'Skin tone 2', base:'#e9c2a3', light:'#f2d4ba', hi:'#f8e2cc', shade:'#d2a37f', deep:'#b47f5a', line:'#966647', lip:'#ac6c5c', lipLine:'#7d463a', lipHi:'#c68a76' },
    { id:'tone-3', name:'Skin tone 3', base:'#d9a87e', light:'#e6bc95', hi:'#eecaa6', shade:'#bf8a5e', deep:'#9d6b43', line:'#805433', lip:'#9f6050', lipLine:'#713c30', lipHi:'#b97f6a' },
    { id:'tone-4', name:'Skin tone 4', base:'#c08457', light:'#cf9a6c', hi:'#d9ab7e', shade:'#a36b42', deep:'#815231', line:'#6a4126', lip:'#8f5142', lipLine:'#633229', lipHi:'#a8705c' },
    { id:'tone-5', name:'Skin tone 5', base:'#a06a42', light:'#b07c50', hi:'#bc8b5e', shade:'#835433', deep:'#674023', line:'#54311a', lip:'#7d4436', lipLine:'#552a20', lipHi:'#965f4c' },
    { id:'tone-6', name:'Skin tone 6', base:'#7f5436', light:'#906442', hi:'#9d7350', shade:'#674228', deep:'#50311b', line:'#402613', lip:'#6b3a2e', lipLine:'#47241a', lipHi:'#845040' },
    /* Tone 7 is the original athlete, every hex as first drawn. */
    { id:'tone-7', name:'Skin tone 7', base:'#6a4630', light:'#7d563c', hi:'#8a6447', shade:'#553623', deep:'#412818', line:'#38220f', lip:'#5a3428', lipLine:'#33190e', lipHi:'#7a4a38' },
    { id:'tone-8', name:'Skin tone 8', base:'#50321f', light:'#5f3e27', hi:'#6c4830', shade:'#3d2514', deep:'#291709', line:'#1f1107', lip:'#4a2a20', lipLine:'#2b160f', lipHi:'#654032' }
  ];
  /* One colour list serves hair and hijab, so a hijab can be navy or
     cream and hair can be violet, without a second picker. */
  var HAIR_COLORS = [
    { id:'black', name:'Black', main:'#17120e', hi:'#332920', line:'#2b2119', brow:'#1a130d', beard:'#1c130c' },
    { id:'dark-brown', name:'Dark brown', main:'#2e1c11', hi:'#4a2f1c', line:'#3d2716', brow:'#24150c', beard:'#24150c' },
    { id:'brown', name:'Brown', main:'#5a3a20', hi:'#7d5732', line:'#6d4828', brow:'#3a2412', beard:'#3a2412' },
    { id:'auburn', name:'Auburn', main:'#7a3320', hi:'#a0512f', line:'#8f4227', brow:'#4c2013', beard:'#4c2013' },
    { id:'blond', name:'Blond', main:'#c9a35c', hi:'#e6c87e', line:'#b08c46', brow:'#6e5526', beard:'#8a6c34' },
    { id:'grey', name:'Grey', main:'#8d94a3', hi:'#b9c0cd', line:'#737b8c', brow:'#565d6c', beard:'#6b7282' },
    { id:'cream', name:'Cream', main:'#e8ddc9', hi:'#f7f0e0', line:'#cbbc9e', brow:'#6e6250', beard:'#b3a284' },
    { id:'navy', name:'Navy', main:'#1d2c5c', hi:'#2f4486', line:'#263a75', brow:'#141f40', beard:'#141f40' },
    { id:'violet', name:'Violet', main:'#5d42ad', hi:'#7d62c9', line:'#4c3494', brow:'#2c1d5c', beard:'#2c1d5c' },
    { id:'teal', name:'Teal', main:'#14707e', hi:'#1f97a6', line:'#11606d', brow:'#0c4049', beard:'#0c4049' },
    { id:'coral', name:'Coral', main:'#c95a45', hi:'#e8826c', line:'#b04a37', brow:'#6e2d20', beard:'#6e2d20' }
  ];
  var APPEARANCE_OPTIONS = {
    skin: SKIN_TONES,
    hairStyle: [
      { id:'short', name:'Short' }, { id:'fade', name:'Fade' },
      { id:'curly', name:'Curly' }, { id:'long', name:'Long' },
      { id:'braids', name:'Braids' }, { id:'bald', name:'Bald' },
      { id:'hijab', name:'Hijab' }
    ],
    hairColor: HAIR_COLORS,
    body: [
      { id:'masculine', name:'Masculine' }, { id:'neutral', name:'Neutral' },
      { id:'feminine', name:'Feminine' }
    ],
    facialHair: [
      { id:'none', name:'None' }, { id:'stubble', name:'Light stubble' },
      { id:'mustache', name:'Mustache' }, { id:'goatee', name:'Goatee' },
      { id:'short-beard', name:'Short beard' }, { id:'full-beard', name:'Full beard' }
    ]
  };
  /* Height, build, and how defined the picked body shape is are sliders,
     0 to 100 in steps of 1, because three pills could not add a little
     size (Amadou, Dec 11, 2026). The defaults are not the middle of
     every slider: the athlete as first drawn is a lean build, so build
     25 is the original figure, with slimmer below it and a long run of
     athletic, fuller, and big above it. Height 50 and shape 50 are the
     original too, so the default still skips the warp and renders byte
     for byte as first drawn. */
  var APPEARANCE_SLIDERS = {
    height: { min: 0, max: 100, step: 1, name: 'Height' },
    build:  { min: 0, max: 100, step: 1, name: 'Build and size' },
    shape:  { min: 0, max: 100, step: 1, name: 'Body shape definition' }
  };
  /* Saves and backup codes from the pill version, mapped onto the
     sliders at the closest step to what they drew: shorter shifted the
     head down 38 portrait pixels (slider 13 gives 38.5), taller up 11
     (slider 68 gives 10.8), lean is the original build, athletic and
     fuller sit on their own profile knots, and facial hair on was the
     light jaw shadow that is now called stubble. */
  var LEGACY_APPEARANCE = {
    height: { shorter: 13, average: 50, taller: 68 },
    build: { lean: 25, athletic: 55, fuller: 80 }
  };
  var DEFAULT_APPEARANCE = {
    skin: 'tone-7', hairStyle: 'short', hairColor: 'black',
    body: 'masculine', build: 25, height: 50, shape: 50, facialHair: 'stubble'
  };
  function sliderValue(field, value) {
    var cfg = APPEARANCE_SLIDERS[field];
    if (typeof value === 'string' && LEGACY_APPEARANCE[field] &&
        LEGACY_APPEARANCE[field][value] != null) return LEGACY_APPEARANCE[field][value];
    var n = typeof value === 'number' ? value
      : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
    if (!isFinite(n)) return null;
    return Math.max(cfg.min, Math.min(cfg.max, Math.round(n)));
  }
  /* The word next to a slider value, so 73 also reads as a size. */
  function appearanceSliderLabel(field, value) {
    var v = sliderValue(field, value);
    if (v == null) v = DEFAULT_APPEARANCE[field];
    if (field === 'height')
      return v < 20 ? 'Much shorter' : v < 42 ? 'Shorter' : v <= 58 ? 'Average'
        : v <= 82 ? 'Taller' : 'Much taller';
    if (field === 'build')
      return v < 14 ? 'Slim' : v < 38 ? 'Lean' : v < 66 ? 'Athletic'
        : v < 90 ? 'Fuller' : 'Big';
    return v < 25 ? 'Subtle' : v < 70 ? 'Clear' : 'Defined';
  }
  /* Field by field, so one damaged or unknown value falls back on its
     own and the rest of a person's choices survive. A save with no
     appearance at all gets the original athlete. */
  function sanitizeAppearance(raw) {
    var out = Object.assign({}, DEFAULT_APPEARANCE);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(APPEARANCE_OPTIONS).forEach(function (field) {
      var known = APPEARANCE_OPTIONS[field].some(function (o) { return o.id === raw[field]; });
      if (known) out[field] = raw[field];
    });
    Object.keys(APPEARANCE_SLIDERS).forEach(function (field) {
      var v = sliderValue(field, raw[field]);
      if (v != null) out[field] = v;
    });
    /* The pill version stored facial hair as on or off. */
    if (typeof raw.facialHair === 'boolean') out.facialHair = raw.facialHair ? 'stubble' : 'none';
    return out;
  }
  function appearanceOption(field, id) {
    var list = APPEARANCE_OPTIONS[field] || [];
    return list.filter(function (o) { return o.id === id; })[0] ||
      list.filter(function (o) { return o.id === DEFAULT_APPEARANCE[field]; })[0];
  }

  /* ================= save shape ================= */
  function defaultSave() {
    return {
      version: 1,
      lifetimeXP: 0,
      currentStreak: 0, bestStreak: 0,
      dailyStreak: 0, lastPlayDate: null,   // local YYYY-MM-DD
      totalAnswered: 0, totalCorrect: 0,
      questionSet: 'original',              // "original" or "expanded", the picked set
      missedIds: [],                        // question IDs, e.g. "ch1-q01"
      history: [],                          // {date, mode, set, score, total, xp}, newest first
      spendableXP: 0,                       // XP not yet exchanged for coins
      coins: 0,
      ownedItems: freeItemIds(),
      equipped: Object.assign({}, DEFAULT_EQUIPPED),
      appearance: Object.assign({}, DEFAULT_APPEARANCE),   // free traits, see above
      cardMarks: {},                              // flashcard id -> "known" or "learning"
      cardRewarded: [],                           // card ids already paid their one 2 XP
      powerUps: sanitizePowerUps(null, false),   // consumable counts, starter set included
      activeEffects: defaultActiveEffects()      // armed boosts, so they survive a reload
    };
  }

  function int(v, fallback) {
    var n = Math.floor(Number(v));
    return isFinite(n) && n >= 0 ? n : (fallback || 0);
  }

  /* Coerce anything (an old save, an imported backup, hand-edited JSON)
     into a valid save, defensively and forward-compatibly:
     - missing or damaged fields fall back to defaults;
     - missed question IDs are kept exactly as stored, even when the
       current data.js does not contain them (the UI simply ignores IDs
       it cannot find, so a save from a bigger data set still works, and
       a question that comes back is still on the missed list);
     - unknown top-level fields from a future version are carried
       through untouched instead of being thrown away;
     - a save or backup from before the question sets existed has no
       questionSet, so it lands on "original" with every number intact,
       and an unrecognised value does the same instead of failing;
     - nothing here looks at chapters at all, so adding chapters can
       never invalidate or wipe progress. */
  function sanitizeSave(raw) {
    var s = defaultSave();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
    s.version = int(raw.version) || 1;
    ['lifetimeXP', 'currentStreak', 'bestStreak', 'dailyStreak',
     'totalAnswered', 'totalCorrect'].forEach(function (k) { s[k] = int(raw[k]); });
    if (s.totalCorrect > s.totalAnswered) s.totalCorrect = s.totalAnswered;
    if (s.bestStreak < s.currentStreak) s.bestStreak = s.currentStreak;
    s.lastPlayDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.lastPlayDate || '') ? raw.lastPlayDate : null;
    if (!s.lastPlayDate) s.dailyStreak = 0;
    s.questionSet = normalizeQuestionSet(raw.questionSet);
    if (Array.isArray(raw.missedIds)) {
      var seen = {};
      s.missedIds = raw.missedIds.map(function (x) {
        return (typeof x === 'string' || typeof x === 'number') ? String(x) : '';
      }).filter(function (id) {
        if (!id || seen[id]) return false;
        seen[id] = true;
        return true;
      });
    }
    if (Array.isArray(raw.history)) {
      s.history = raw.history.filter(function (h) { return h && typeof h === 'object'; })
        .slice(0, HISTORY_LIMIT).map(function (h) {
          var row = {
            date: /^\d{4}-\d{2}-\d{2}$/.test(h.date || '') ? h.date : '',
            mode: String(h.mode || 'Quiz').slice(0, 80),
            score: int(h.score), total: int(h.total), xp: int(h.xp)
          };
          /* Runs finished before the sets existed have no set, and the
             history shows them without one instead of guessing. Only a
             real picked set is kept. */
          if (h.set === 'original' || h.set === 'expanded') row.set = h.set;
          return row;
        }).filter(function (h) { return h.total > 0; });
    }
    /* Shop fields. A save or backup from before the shop existed has no
       spendableXP: it starts equal to the lifetime XP already earned
       (he earned it, and the level still runs on lifetime XP), with 0
       coins and the free defaults owned and equipped. Nothing earned
       is wiped and no paid item is given away. A missing or damaged
       spendableXP gets the same migration; a real stored balance,
       including 0 after exchanging everything, is kept exactly.
       Unknown item IDs are dropped, free defaults are always owned,
       and an equipped ID must be a known, owned item in that slot. */
    s.spendableXP = (typeof raw.spendableXP === 'number' && isFinite(raw.spendableXP) &&
      raw.spendableXP >= 0) ? Math.floor(raw.spendableXP) : s.lifetimeXP;
    s.coins = int(raw.coins);
    s.ownedItems = freeItemIds();
    if (Array.isArray(raw.ownedItems)) {
      raw.ownedItems.forEach(function (id) {
        if (ITEM_BY_ID[id] && s.ownedItems.indexOf(id) < 0) s.ownedItems.push(id);
      });
    }
    s.equipped = Object.assign({}, DEFAULT_EQUIPPED);
    if (raw.equipped && typeof raw.equipped === 'object' && !Array.isArray(raw.equipped)) {
      Object.keys(DEFAULT_EQUIPPED).forEach(function (slot) {
        var id = raw.equipped[slot];
        if (ITEM_BY_ID[id] && ITEM_BY_ID[id].slot === slot &&
            s.ownedItems.indexOf(id) >= 0) s.equipped[slot] = id;
      });
    }
    /* Power-ups. Field presence is the whole migration: no powerUps
       field means a save or backup from before they existed, so it gets
       the starter set once. A field that is there, even all zeroes or
       damaged, is kept as counts and never topped back up. Armed boosts
       ride along too, capped at one activation each. */
    s.powerUps = sanitizePowerUps(raw.powerUps, 'powerUps' in raw);
    s.activeEffects = sanitizeActiveEffects(raw.activeEffects);
    /* Appearance. No field means a save or backup from before
       customization: the original athlete, with every number intact.
       It rides in backup codes like everything else, because both
       directions pass through here. */
    s.appearance = sanitizeAppearance(raw.appearance);
    /* Flashcards. No fields means a save or backup from before cards
       existed: nothing marked, nothing rewarded, every number intact.
       Unknown card IDs are kept, the same way missed question IDs are,
       so a save from a bigger data set loses nothing here; stats only
       ever count cards that exist now. */
    s.cardMarks = {};
    if (raw.cardMarks && typeof raw.cardMarks === 'object' && !Array.isArray(raw.cardMarks)) {
      Object.keys(raw.cardMarks).forEach(function (id) {
        if (id && id !== '__proto__' && id !== 'constructor' && id !== 'prototype' &&
            (raw.cardMarks[id] === 'known' || raw.cardMarks[id] === 'learning'))
          s.cardMarks[id] = raw.cardMarks[id];
      });
    }
    s.cardRewarded = [];
    if (Array.isArray(raw.cardRewarded)) {
      raw.cardRewarded.forEach(function (id) {
        if ((typeof id === 'string' || typeof id === 'number') && String(id) &&
            s.cardRewarded.indexOf(String(id)) < 0) s.cardRewarded.push(String(id));
      });
    }
    Object.keys(raw).forEach(function (k) {
      if (!(k in s) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype' &&
          typeof raw[k] !== 'function' && raw[k] !== undefined) {
        s[k] = raw[k];   // a field this version does not know yet: keep it
      }
    });
    return s;
  }

  /* Record one final answer: XP, direct coins, streaks, milestones,
     and whatever power-ups are armed. A Second Chance attempt never
     reaches here (see consumeSecondChance), so everything here is
     final. Exactly one XP multiplier can apply to a question: the
     activation rules keep them from being armed together, and if a
     hand-edited save arms more than one anyway, the challenge goes
     first, then Double XP, then XP Boost, and only the one that applied
     is used up. Coin Rush may add its coins alongside any of them.
     Balances only ever go up here: even a failed High Rep Challenge
     pays 0 for the question rather than taking anything away. */
  function applyAnswer(save, correct, questionId, today) {
    updateDailyStreak(save, today);
    ensurePowerUpState(save);
    var a = save.activeEffects;
    var bonus = 0, baseXP, shieldUsed = false;
    if (correct) {
      save.currentStreak += 1;
      save.bestStreak = Math.max(save.bestStreak, save.currentStreak);
      bonus = streakBonus(save.currentStreak);
      baseXP = XP_CORRECT + bonus;
      save.totalCorrect += 1;
      save.missedIds = save.missedIds.filter(function (id) { return id !== questionId; });
    } else {
      if (a.streakShield && save.currentStreak > 0) {
        a.streakShield = false;   // the shield is spent, the streak stands
        shieldUsed = true;
      } else {
        save.currentStreak = 0;
      }
      baseXP = XP_WRONG;
      if (questionId && save.missedIds.indexOf(questionId) < 0) save.missedIds.push(questionId);
    }
    save.totalAnswered += 1;

    var multiplier = null, xp = baseXP, challengeCoins = 0;
    if (a.challenge) {
      a.challenge = false;
      multiplier = 'high-rep-challenge';
      xp = correct ? baseXP * 3 : 0;
      challengeCoins = correct ? CHALLENGE_BONUS_COINS : 0;
    } else if (a.doubleXP) {
      a.doubleXP = false;
      multiplier = 'double-xp';
      xp = baseXP * 2;
    } else if (a.xpBoostQuestionsLeft > 0) {
      a.xpBoostQuestionsLeft -= 1;
      multiplier = 'xp-boost';
      xp = Math.ceil(baseXP * 1.5);
    }

    var milestoneCoins = correct ? streakMilestoneCoins(save.currentStreak) : 0;
    var rushCoins = 0;
    if (correct && a.coinRushCorrectLeft > 0) {
      a.coinRushCorrectLeft -= 1;
      rushCoins = COIN_RUSH_COINS;
    }
    var coins = correct
      ? COINS_PER_CORRECT + milestoneCoins + rushCoins + challengeCoins : 0;
    var earnedId = correct ? powerUpForStreak(save.currentStreak) : null;
    if (earnedId) grantPowerUp(save, earnedId);

    /* A save object that predates the shop and never passed through
       sanitizeSave still gets the migration here, before this answer. */
    if (typeof save.spendableXP !== 'number' || !isFinite(save.spendableXP)) {
      save.spendableXP = save.lifetimeXP;
    }
    save.lifetimeXP += xp;
    save.spendableXP += xp;
    save.coins = int(save.coins) + coins;
    return {
      xp: xp, baseXP: baseXP, bonus: bonus, streak: save.currentStreak,
      coins: coins, milestoneCoins: milestoneCoins, rushCoins: rushCoins,
      challengeCoins: challengeCoins, multiplier: multiplier,
      shieldUsed: shieldUsed, powerUpEarned: earnedId
    };
  }

  /* questionSet is optional and last, so older calls still work. A run
     only records a set when the caller names a real one. */
  function recordHistory(save, mode, score, total, xp, today, questionSet) {
    var row = {
      date: today || localDateStr(), mode: String(mode || 'Quiz'),
      score: int(score), total: int(total), xp: int(xp)
    };
    if (questionSet === 'original' || questionSet === 'expanded') row.set = questionSet;
    save.history.unshift(row);
    save.history = save.history.slice(0, HISTORY_LIMIT);
    return save;
  }

  /* ================= backup codes =================
     Base64 of UTF-8 JSON: { marker, save }. The marker stops a code from
     some other quiz (or random text) being imported by mistake. The
     whole save rides along, question set included, and both directions
     pass through sanitizeSave: a code written before the sets existed
     restores onto the Original set, and a damaged questionSet value
     falls back the same way instead of rejecting the code. */
  function encodeBackup(save) {
    var payload = { marker: BACKUP_MARKER, save: sanitizeSave(save) };
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    var bin = '';
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin);
  }
  function decodeBackup(code) {
    if (typeof code !== 'string' || !code.trim()) throw new Error('Paste a backup code first.');
    var clean = code.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      throw new Error('That does not look like a backup code. Check for extra text around it.');
    }
    while (clean.length % 4) clean += '=';
    var bin;
    try { bin = atob(clean); }
    catch (e) { throw new Error('That backup code could not be read. Check you copied all of it.'); }
    var bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
    var raw;
    try { raw = JSON.parse(new TextDecoder().decode(bytes)); }
    catch (e) { throw new Error('That backup code is damaged. Check you copied all of it, with nothing cut off.'); }
    if (!raw || typeof raw !== 'object' || raw.marker !== BACKUP_MARKER ||
        !raw.save || typeof raw.save !== 'object' || Array.isArray(raw.save)) {
      throw new Error('That code is not a NASM Study Guide backup, so nothing was changed.');
    }
    return sanitizeSave(raw.save);
  }

  /* ================= data =================
     Normalise window.QUIZ_DATA without assuming it is perfect. Bad rows
     are dropped rather than crashing the page; duplicate IDs keep the
     first row, because saved progress points at IDs. A question whose
     chapter is not listed still appears in All chapters and Quick 10. */
  function normalizeData(raw) {
    var data = { version: 1, chapters: [], questions: [], glossary: [] };
    if (!raw || typeof raw !== 'object') return data;
    data.version = int(raw.version) || 1;

    var chapterIds = {};
    (Array.isArray(raw.chapters) ? raw.chapters : []).forEach(function (c, i) {
      if (!c || typeof c !== 'object' || !c.id) return;
      var id = String(c.id);
      if (chapterIds[id]) return;
      chapterIds[id] = true;
      data.chapters.push({
        id: id,
        number: isFinite(Number(c.number)) && Number(c.number) > 0 ? Math.floor(Number(c.number)) : null,
        title: String(c.title || id),
        order: i
      });
    });
    data.chapters.sort(function (a, b) {
      if (a.number != null && b.number != null && a.number !== b.number) return a.number - b.number;
      if (a.number != null && b.number == null) return -1;
      if (a.number == null && b.number != null) return 1;
      return a.order - b.order;
    });

    var questionIds = {};
    (Array.isArray(raw.questions) ? raw.questions : []).forEach(function (q) {
      if (!q || typeof q !== 'object' || !q.id || !q.q) return;
      var id = String(q.id);
      var choices = (Array.isArray(q.choices) ? q.choices : []).map(function (c) { return String(c); });
      var answer = Math.floor(Number(q.answer));
      if (questionIds[id] || choices.length < 2 || !(answer >= 0 && answer < choices.length)) return;
      questionIds[id] = true;
      /* Wrong-answer reasons stay parallel to the ORIGINAL choices, so
         a shuffled display choice looks its reason up by original index
         and can never borrow another choice's reason. The correct slot
         is always null, whatever the data says. */
      var wrongRaw = Array.isArray(q.wrong) ? q.wrong : [];
      data.questions.push({
        id: id, chapter: q.chapter == null ? '' : String(q.chapter),
        set: questionSetTag(q),   // missing or unrecognised means original
        q: String(q.q), choices: choices, answer: answer,
        why: String(q.why || ''),
        wrong: choices.map(function (_, i) {
          if (i === answer) return null;
          return typeof wrongRaw[i] === 'string' ? wrongRaw[i].trim() : '';
        })
      });
    });

    var termIds = {};
    (Array.isArray(raw.glossary) ? raw.glossary : []).forEach(function (g) {
      if (!g || typeof g !== 'object' || !g.term) return;
      var id = String(g.id || g.term);
      if (termIds[id]) return;
      termIds[id] = true;
      data.glossary.push({
        id: id, term: String(g.term),
        aliases: (Array.isArray(g.aliases) ? g.aliases : []).map(String).filter(Boolean),
        full: String(g.full || ''), def: String(g.def || ''), example: String(g.example || '')
      });
    });
    return data;
  }

  /* "Chapters 1-3 included now", computed from whatever chapters the
     data actually has. Gaps are listed honestly instead of implied. */
  function chapterSummary(chapters) {
    var list = Array.isArray(chapters) ? chapters : [];
    var numbers = [];
    list.forEach(function (c) {
      if (c && c.number != null && numbers.indexOf(c.number) < 0) numbers.push(c.number);
    });
    numbers.sort(function (a, b) { return a - b; });
    if (!numbers.length) {
      return list.length === 1 ? '1 chapter included now'
        : list.length + ' chapters included now';
    }
    if (numbers.length === 1) return 'Chapter ' + numbers[0] + ' included now';
    var contiguous = numbers.every(function (n, i) { return i === 0 || n === numbers[i - 1] + 1; });
    if (contiguous) return 'Chapters ' + numbers[0] + '-' + numbers[numbers.length - 1] + ' included now';
    var parts = numbers.map(String);
    return 'Chapters ' + parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] + ' included now';
  }

  function chapterLabel(chapter) {
    if (!chapter) return 'Course';
    return chapter.number != null
      ? 'Chapter ' + chapter.number + ': ' + chapter.title
      : chapter.title;
  }

  /* ================= text and terminology ================= */
  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function termKey(text) { return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

  /* Lookup from every term and alias (lower-cased, spaces collapsed) to
     its glossary entry. On a collision the first entry wins, so data
     order decides and nothing is silently overwritten later. */
  function buildTermIndex(glossary) {
    var index = Object.create(null);
    (glossary || []).forEach(function (entry) {
      [entry.term].concat(entry.aliases || []).forEach(function (name) {
        var key = termKey(name);
        if (key && !index[key]) index[key] = entry;
      });
    });
    return index;
  }

  /* One regex for every term, longest first so a long phrase wins over a
     shorter term inside it. Boundaries are "not a letter, digit, or
     underscore" on both sides, checked with a captured prefix instead
     of lookbehind for older Safari. A single left-to-right pass means
     highlights can never nest or overlap. */
  function termMatcher(index) {
    var keys = Object.keys(index || {}).filter(Boolean)
      .sort(function (a, b) { return b.length - a.length; });
    if (!keys.length) return null;
    var pattern = keys.map(function (k) {
      return escapeRegExp(k).replace(/\s+/g, '\\s+');
    }).join('|');
    return new RegExp('(^|[^A-Za-z0-9_])(' + pattern + ')(?![A-Za-z0-9_])', 'gi');
  }

  /* Escape the text, then wrap known terms in real buttons. Matching runs
     on the plain text and every piece is escaped on the way out, so
     question text can never inject markup and terms containing & or
     parentheses still match. */
  function linkTerms(text, index, matcher, suppressedIds) {
    var plain = String(text == null ? '' : text);
    var re = matcher === undefined ? termMatcher(index) : matcher;
    if (!re) return escapeHtml(plain);
    re.lastIndex = 0;
    var out = '', last = 0, m;
    while ((m = re.exec(plain)) !== null) {
      var prefix = m[1] || '', hit = m[2];
      var start = m.index + prefix.length;
      var key = termKey(hit);
      out += escapeHtml(plain.slice(last, start));
      if (index[key] && !(suppressedIds && suppressedIds[index[key].id])) {
        out += '<button type="button" class="term" data-action="term" data-term="' +
          escapeHtml(key) + '" aria-label="What does ' + escapeHtml(index[key].term) +
          ' mean?">' + escapeHtml(hit) + '</button>';
      } else {
        out += escapeHtml(hit);
      }
      last = start + hit.length;
      re.lastIndex = last;   // the boundary character after a hit can start the next one
      if (!hit.length) re.lastIndex++;
    }
    return out + escapeHtml(plain.slice(last));
  }

  function termEntriesIn(text, index, matcher) {
    var found = {}, plain = String(text == null ? '' : text);
    if (!matcher) return found;
    matcher.lastIndex = 0;
    var m;
    while ((m = matcher.exec(plain)) !== null) {
      var g = index[termKey(m[2])];
      if (g) found[g.id] = g;
      matcher.lastIndex = m.index + (m[1] || '').length + m[2].length;
      if (!m[2].length) matcher.lastIndex++;
    }
    return found;
  }
  var STOP_WORDS = {};
  ('the and for with that this from into are was were has have had not but or an of to in on at by is it as be ' +
   'a client trainer training exercise when which than more less over under per can may also one two its their ' +
   'they you your what').split(' ').forEach(function (w) { STOP_WORDS[w] = 1; });
  function contentTokens(text) {
    var out = {};
    (String(text || '').toLowerCase().match(/[a-z][a-z-]{2,}|\d+(?:\.\d+)?/g) || []).forEach(function (w) {
      if (!STOP_WORDS[w]) out[w] = 1;
    });
    return out;
  }
  /* Would this definition give that text away? Any shared number, or
     two or more shared content words, counts as a leak. The same guard
     the Healthcare Core Facts site uses on its card fronts. */
  function definitionLeaks(entry, text) {
    var def = contentTokens(entry && entry.def), target = contentTokens(text), shared = 0;
    return Object.keys(target).some(function (w) {
      if (!def[w]) return false;
      if (/^\d/.test(w)) return true;
      return ++shared >= 2;
    });
  }

  /* ================= flashcards =================
     Derived from the data already on the site, nothing invented and no
     chapter the questions do not cover: one card per question (the
     question on the front, its correct answer and the site's own
     explanation on the back) and one per glossary term (the term, then
     its definition and example). Identifiers are built from the stable
     question and term identifiers, so adding a chapter later adds cards
     without touching a marking. Chapter cards follow the picked
     question set, exactly like every quiz mode; terminology is always
     there. Reward, following Healthcare Core Facts: the first time a
     card is ever marked Know it pays 2 XP and no coins, and the
     rewarded list survives a markings reset, so cards cannot be farmed
     and the quiz stays the way to earn the shop. */
  var FLASHCARD_XP = 2;
  function buildFlashcards(data) {
    var source = data && typeof data === 'object' ? data : {};
    var cards = [];
    (Array.isArray(source.questions) ? source.questions : []).forEach(function (q) {
      if (!q || !q.id || !q.q || !Array.isArray(q.choices) ||
          !(q.answer >= 0 && q.answer < q.choices.length)) return;
      cards.push({ id: 'card-' + q.id, kind: 'question', category: q.chapter || 'course',
        set: questionSetTag(q), questionId: q.id, termId: null,
        front: q.q, back: q.choices[q.answer], detail: q.why || '' });
    });
    (Array.isArray(source.glossary) ? source.glossary : []).forEach(function (g) {
      if (!g || !g.id || !g.term || !g.def) return;
      cards.push({ id: 'term-' + g.id, kind: 'term', category: 'terminology',
        set: null, questionId: null, termId: g.id, front: g.term, back: g.def,
        detail: [g.full, g.example].filter(Boolean).join(' \u00b7 ') });
    });
    return cards;
  }
  function filterFlashcards(cards, marks, opts) {
    opts = opts || {}; marks = marks || {};
    return (cards || []).filter(function (c) {
      if (c.kind === 'question' && normalizeQuestionSet(opts.questionSet) === 'original' &&
          c.set === 'expanded-addition') return false;
      if (opts.category && opts.category !== 'all' && c.category !== opts.category) return false;
      if (opts.onlyLearning && marks[c.id] !== 'learning') return false;
      return true;
    });
  }
  function cardStats(cards, marks) {
    marks = marks || {};
    var out = { total: (cards || []).length, known: 0, learning: 0, unmarked: 0 };
    (cards || []).forEach(function (c) {
      if (marks[c.id] === 'known') out.known++;
      else if (marks[c.id] === 'learning') out.learning++;
      else out.unmarked++;
    });
    return out;
  }
  function markCard(save, id, mark, today) {
    if (!id || (mark !== 'known' && mark !== 'learning')) return { ok: false, xp: 0 };
    if (!save.cardMarks || typeof save.cardMarks !== 'object' || Array.isArray(save.cardMarks))
      save.cardMarks = {};
    if (!Array.isArray(save.cardRewarded)) save.cardRewarded = [];
    updateDailyStreak(save, today || localDateStr());
    save.cardMarks[id] = mark;
    var xp = 0;
    if (mark === 'known' && save.cardRewarded.indexOf(id) < 0) {
      save.cardRewarded.push(id);
      xp = FLASHCARD_XP;
      save.lifetimeXP = int(save.lifetimeXP) + xp;
      save.spendableXP = int(save.spendableXP) + xp;
    }
    return { ok: true, xp: xp };
  }
  /* Card front definitions, without the leak. Suppressed by glossary
     entry, so an alias cannot sneak the same definition in: the card's
     own term, any term that also appears on the back, any term whose
     definition overlaps the answer or its explanation, every term on a
     definition-style front, and every term on a front short enough to
     be the term itself. Everything else stays tappable on the front,
     and the back links fully. */
  var DEFINITION_FRONT = /\b(what does|what is meant|meaning of|define|definition|term for|word for|called|known as|which term|what term|which word)\b/i;
  function flashcardFrontGuard(card, index, matcher) {
    var suppressed = {};
    var backText = card.back + ' ' + (card.detail || '');
    var back = termEntriesIn(backText, index, matcher);
    var front = termEntriesIn(card.front, index, matcher);
    var bare = card.front.trim().split(/\s+/).length <= 4 || DEFINITION_FRONT.test(card.front);
    Object.keys(front).forEach(function (id) {
      if (bare || id === card.termId || back[id] || definitionLeaks(front[id], backText))
        suppressed[id] = 1;
    });
    if (card.termId) suppressed[card.termId] = 1;
    return suppressed;
  }
  function flashcardFrontHTML(card, index, matcher) {
    return linkTerms(card.front, index, matcher, flashcardFrontGuard(card, index, matcher));
  }

  function shuffle(list, rng) {
    var a = list.slice(), r = rng || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ================= wrong-answer reasons =================
     Reasons are keyed by ORIGINAL choice index, never display position.
     Displayed choices carry {text, original} through the shuffle, so
     these lookups stay exact in every run, including choices a power-up
     eliminated. The correct choice never has a wrong reason. */
  function wrongReasonFor(question, original) {
    if (!question || original === question.answer) return '';
    var reason = (question.wrong || [])[original];
    return typeof reason === 'string' ? reason : '';
  }

  /* Every displayed distractor that has a reason, in display order,
     optionally leaving one original index out (the pick already
     explained on its own). Eliminated and tried choices are still in
     the displayed list, so they stay explainable after the final answer. */
  function distractorReasons(question, displayed, excludeOriginal) {
    var out = [];
    (displayed || []).forEach(function (choice, i) {
      if (!choice || choice.original === question.answer) return;
      if (excludeOriginal != null && choice.original === excludeOriginal) return;
      var reason = wrongReasonFor(question, choice.original);
      if (reason) out.push({ display: i, original: choice.original,
        text: choice.text, reason: reason });
    });
    return out;
  }

  /* ================= character art =================
     A tall, lean young athlete drawn as a refined flat vector, with adult
     proportions: the figure runs about 29..509 in a 320x540 box and the
     head scaled to about 1:7.2 of the figure, with a visible neck, sloped
     shoulders, elbows, wrists and hands, knees, and shoes grounded on a
     shadow. One arm hangs relaxed and the other bends in at the elbow.
     Clothes are drawn from the item's own style and colours over the same
     body, so every combination fits. Pure string building, so Node tests
     can render every item. */

  var SKIN = SKIN_TONES[6];   // set per render in characterSVG; tone 7 as first drawn

  var svgUid = 0;

  /* ---------- body, build, and height: one warp for every layer ----------
     Clothes fit every body because nothing is redrawn per body. The
     figure is built once, exactly as it always was, then the same
     coordinate warp is applied to the body and to every garment, bag,
     shoe, and accessory worn on it, clip paths included, so a seam, a
     print, or a strap cannot drift away from the body under it.
     Backgrounds, effects, frames, and things standing on the floor
     (a duffel, a bottle) are never warped.

     Width is a scale about the centre line that varies smoothly with
     height on the figure: jaw, neck, shoulders, chest, waist, hem,
     hips, thighs, knees, calves. That is what lets a feminine body
     have a softer jaw, narrower shoulders, a defined waist, and wider
     hips in the same loose tee, which no single scale could do, and
     the tee drapes over the hips because the hem landmark widens with
     them. The top of the head never changes width, so every hat and
     hairstyle still sits where it was drawn. Height moves landmarks
     instead of squashing the person: the head and the shoes keep their
     size and the torso and legs take the change, feet planted on the
     same shadow. The slider range is much wider than the old pills
     (the head moves 52 pixels down to 30 up, against 38 and 11), and
     a tall athlete grows the portrait upward instead of clipping a
     hat: the viewBox, background, and frame extend together, so the
     card simply gets a little taller, which is the honest way to show
     a taller person at the same scale.

     The default body, build, and height skip the warp entirely, which
     is half of why an old save renders byte for byte as before.
     Mirrored limbs (translate(320 0) scale(-1 1)) need no special
     case: the warp is symmetric about x=160, so warping a limb in its
     local coordinates and then mirroring it lands in the same place.
     The two small rotate() transforms in the worn art (a shoe, an
     armband) keep their original centres, a pixel or two off at most. */
  /* Landmarks: portrait top, crown, jaw, neck and collar, shoulders,
     chest, waist, hem, hips, thighs, knees, calves, portrait bottom. */
  var SHAPE_Y = [0, 58, 86, 104, 118, 150, 195, 230, 255, 300, 380, 460, 540];
  /* Body shape, three profiles a body. Slider 0 is one shared subtle
     figure every body meets at, 50 is the clear standard shape, and
     100 is the same shape more defined, never a caricature and never
     less modest: the clothes are the same loose athletic clothes, cut
     by the silhouette under them. Masculine at 50 is all ones because
     the athlete as first drawn already is that body, broad shoulders
     and a straight waist; its slider run upward adds jaw, neck,
     shoulders, and chest and takes the waist and hips in, and downward
     softens toward the shared figure. Feminine at 50 carries the
     distinction the pills were too timid for (Amadou, Dec 11, 2026):
     softer jaw, slimmer neck, shoulders well inside the hips, chest
     wider than the waist under it, and thighs that follow the hips.
     Neutral sits between, with no chest drape line. */
  var BODY_SUBTLE = [1, 1, .98, .96, .96, .97, .98, 1, 1.02, 1.01, 1, 1, 1];
  var BODY_WIDTH = {
    masculine: {
      standard: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      defined:  [1, 1, 1.07, 1.14, 1.09, 1.07, .97, .97, .97, 1.02, 1, 1.02, 1.01]
    },
    neutral: {
      standard: [1, 1, .96, .92, .93, .95, .94, .99, 1.04, 1.03, 1.01, 1, 1],
      defined:  [1, 1, .95, .90, .92, .94, .92, .99, 1.06, 1.04, 1.01, 1, 1]
    },
    feminine: {
      standard: [1, 1, .90, .84, .84, .89, .83, .98, 1.13, 1.09, 1.02, .99, .99],
      defined:  [1, 1, .87, .80, .81, .88, .79, .98, 1.17, 1.12, 1.02, .98, .98]
    }
  };
  /* Build, as profile knots the slider travels through. 25 is the lean
     athlete as first drawn. Below it the whole figure slims; above it
     athletic adds shoulders, chest, neck, and thighs first, fuller
     adds the waist and hips as well, and 100 is plainly big, wider
     everywhere than the old fuller pill ever went, jaw included and
     crown never. */
  var BUILD_KNOTS = [
    [0,   [1, 1, .98, .92, .94, .93, .91, .92, .94, .94, .96, .96, .98]],
    [25,  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]],
    [55,  [1, 1, 1.01, 1.08, 1.10, 1.08, 1.02, 1.02, 1.03, 1.08, 1.03, 1.05, 1.02]],
    [80,  [1, 1, 1.03, 1.12, 1.10, 1.13, 1.18, 1.17, 1.15, 1.13, 1.08, 1.08, 1.04]],
    [100, [1, 1, 1.05, 1.18, 1.15, 1.19, 1.26, 1.24, 1.21, 1.18, 1.12, 1.12, 1.06]]
  ];
  function mixProfile(a, b, t) {
    return a.map(function (v, i) { return v + (b[i] - v) * t; });
  }
  function bodyProfile(body, shape) {
    var p = BODY_WIDTH[body] || BODY_WIDTH.masculine;
    return shape <= 50 ? mixProfile(BODY_SUBTLE, p.standard, shape / 50)
                       : mixProfile(p.standard, p.defined, (shape - 50) / 50);
  }
  function buildProfile(build) {
    for (var i = 1; i < BUILD_KNOTS.length; i++) {
      if (build <= BUILD_KNOTS[i][0]) {
        var a = BUILD_KNOTS[i - 1], b = BUILD_KNOTS[i];
        return mixProfile(a[1], b[1], (build - a[0]) / (b[0] - a[0]));
      }
    }
    return BUILD_KNOTS[BUILD_KNOTS.length - 1][1].slice();
  }
  /* Downward shift of the head, in portrait pixels: 52 down at slider
     0, nothing at 50, 30 up at 100. Shorter travels further per step
     because there is floor to spare below a chin and the portrait has
     to grow above one. */
  function heightShiftFor(height) {
    var v = sliderValue('height', height);
    if (v == null) v = DEFAULT_APPEARANCE.height;
    return v <= 50 ? (50 - v) * 1.04 : -(v - 50) * .6;
  }
  /* How far the portrait grows upward for a tall athlete. The highest
     art there is is a pom beanie: local y 4 inside the head group
     scaled .94 about the chin, which lands at 9.76 + .94 * shift.
     The stage keeps at least 3 pixels above it, so no hat, headphone
     band, or hairstyle can clip at any height. */
  function stageTopFor(shift) {
    return Math.min(0, Math.floor(9.76 + .94 * (shift || 0) - 3));
  }
  function stageViewBox(appearance) {
    var a = sanitizeAppearance(appearance);
    var top = stageTopFor(heightShiftFor(a.height));
    return '0 ' + top + ' 320 ' + (540 - top);
  }
  function shapeFor(appearance) {
    if (appearance.body === 'masculine' && appearance.build === 25 &&
        appearance.height === 50 && appearance.shape === 50) return null;   // as drawn
    var body = bodyProfile(appearance.body, appearance.shape);
    var build = buildProfile(appearance.build);
    return {
      width: SHAPE_Y.map(function (_, i) { return body[i] * build[i]; }),
      shift: heightShiftFor(appearance.height)
    };
  }
  function widthAt(shape, y) {
    if (y <= SHAPE_Y[0]) return shape.width[0];
    for (var i = 1; i < SHAPE_Y.length; i++) {
      if (y <= SHAPE_Y[i]) {
        var t = (y - SHAPE_Y[i - 1]) / (SHAPE_Y[i] - SHAPE_Y[i - 1]);
        t = t * t * (3 - 2 * t);   // smoothstep: no kink at a landmark
        return shape.width[i - 1] + (shape.width[i] - shape.width[i - 1]) * t;
      }
    }
    return shape.width[shape.width.length - 1];
  }
  /* Head rigid above the chin (100), shoes rigid from the ankle (480),
     the torso takes 30% of the change and the legs 70%. */
  function heightShiftAt(shift, y) {
    if (!shift || y <= 100) return shift || 0;
    if (y >= 480) return 0;
    if (y <= 250) return shift * (1 - .3 * (y - 100) / 150);
    return shift * .7 * (480 - y) / 230;
  }
  function warpPoint(shape, x, y) {
    return [160 + (x - 160) * widthAt(shape, y), y + heightShiftAt(shape.shift, y)];
  }
  function warpNum(n) { return Math.round(n * 100) / 100; }
  /* Every path command the art uses, plus the rest of the standard set
     so a future garment cannot silently break: absolute and relative,
     implicit repeats, H and V (which become L, because a vertical seam
     leans correctly when the width changes under it), arcs, and close. */
  function warpPath(d, shape) {
    var tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
    var sizes = { M:2, L:2, T:2, H:1, V:1, C:6, S:4, Q:4, A:7, Z:0 };
    var out = '', i = 0, cmd = '', cur = [0, 0], start = [0, 0];
    function pt(x, y, rel, from) {
      var ax = rel ? from[0] + x : x, ay = rel ? from[1] + y : y;
      var w = warpPoint(shape, ax, ay);
      return { abs: [ax, ay], text: warpNum(w[0]) + ' ' + warpNum(w[1]) };
    }
    while (i < tokens.length) {
      if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i++]; }
      else if (!cmd || cmd.toUpperCase() === 'Z') break;
      else if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
      var upper = cmd.toUpperCase(), rel = cmd !== upper, n = sizes[upper];
      if (n === undefined) break;   // unknown command: stop rather than garble
      if (upper === 'Z') { out += 'Z'; cur = start.slice(); continue; }
      var a = tokens.slice(i, i + n).map(Number); i += n;
      if (a.length < n || a.some(function (v) { return !isFinite(v); })) break;
      var from = cur.slice(), p, j;
      if (upper === 'H' || upper === 'V') {
        p = upper === 'H' ? pt(rel ? a[0] : a[0], rel ? 0 : cur[1], rel, from)
                          : pt(rel ? 0 : cur[0], a[0], rel, from);
        out += 'L' + p.text; cur = p.abs;
      } else if (upper === 'A') {
        p = pt(a[5], a[6], rel, from);
        out += 'A' + warpNum(a[0] * widthAt(shape, p.abs[1])) + ' ' + a[1] + ' ' +
          a[2] + ' ' + a[3] + ' ' + a[4] + ' ' + p.text;
        cur = p.abs;
      } else {
        out += upper;
        for (j = 0; j < n; j += 2) {
          p = pt(a[j], a[j + 1], rel, from);
          out += (j ? ' ' : '') + p.text;
          cur = p.abs;
        }
        if (upper === 'M') start = cur.slice();
      }
      out += ' ';
    }
    return out.trim();
  }
  function warpSVG(svg, shape) {
    if (!shape || !svg) return svg;
    return svg.replace(/<(path|circle|ellipse|rect|line|polygon)([^>]*)>/g,
      function (whole, tag, attrs) {
        function get(name, fallback) {
          var m = attrs.match(new RegExp(' ' + name + '="(-?[\\d.]+)"'));
          return m ? Number(m[1]) : fallback;
        }
        function set(name, value) {
          var re = new RegExp(' ' + name + '="-?[\\d.]+"');
          attrs = re.test(attrs) ? attrs.replace(re, ' ' + name + '="' + warpNum(value) + '"')
                                 : attrs + ' ' + name + '="' + warpNum(value) + '"';
        }
        if (tag === 'path') {
          attrs = attrs.replace(/ d="([^"]*)"/, function (_, d) {
            return ' d="' + warpPath(d, shape) + '"';
          });
        } else if (tag === 'circle' || tag === 'ellipse') {
          var cx = get('cx', 0), cy = get('cy', 0), w = warpPoint(shape, cx, cy);
          set('cx', w[0]); set('cy', w[1]);
          if (tag === 'circle') set('r', get('r', 0) * (1 + widthAt(shape, cy)) / 2);
          else set('rx', get('rx', 0) * widthAt(shape, cy));
        } else if (tag === 'rect') {
          var x = get('x', 0), y = get('y', 0);
          var a = warpPoint(shape, x, y);
          var b = warpPoint(shape, x + get('width', 0), y + get('height', 0));
          set('x', Math.min(a[0], b[0])); set('y', Math.min(a[1], b[1]));
          set('width', Math.abs(b[0] - a[0])); set('height', Math.abs(b[1] - a[1]));
        } else if (tag === 'line') {
          [['x1', 'y1'], ['x2', 'y2']].forEach(function (pair) {
            var q = warpPoint(shape, get(pair[0], 0), get(pair[1], 0));
            set(pair[0], q[0]); set(pair[1], q[1]);
          });
        } else if (tag === 'polygon') {
          attrs = attrs.replace(/ points="([^"]*)"/, function (_, points) {
            var nums = points.match(/-?\d*\.?\d+/g) || [], done = [];
            for (var j = 0; j + 1 < nums.length; j += 2) {
              var q = warpPoint(shape, Number(nums[j]), Number(nums[j + 1]));
              done.push(warpNum(q[0]) + ',' + warpNum(q[1]));
            }
            return ' points="' + done.join(' ') + '"';
          });
        }
        return '<' + tag + attrs + '>';
      });
  }

  /* ---------- expanded catalog art ----------
     Prints are drawn inside a clip of the garment itself, so a pattern
     can never spill past a seam. All of it is original geometry. */
  function starPath(x, y, r){
    return 'M'+x+' '+(y-r)+' L'+(x+r*.28)+' '+(y-r*.28)+' L'+(x+r)+' '+y+' L'+(x+r*.28)+' '+(y+r*.28)+
      ' L'+x+' '+(y+r)+' L'+(x-r*.28)+' '+(y+r*.28)+' L'+(x-r)+' '+y+' L'+(x-r*.28)+' '+(y-r*.28)+' Z';
  }
  function blobPath(x, y, w, h){
    return 'M'+x+' '+y+' C'+(x+w*.3)+' '+(y-h)+' '+(x+w)+' '+(y-h*.6)+' '+(x+w)+' '+y+
      ' C'+(x+w)+' '+(y+h*.7)+' '+(x+w*.4)+' '+(y+h)+' '+x+' '+(y+h*.5)+
      ' C'+(x-w*.25)+' '+(y+h*.2)+' '+(x-w*.2)+' '+(y-h*.3)+' '+x+' '+y+' Z';
  }
  function circuitTraces(c, rows){
    var s = '<g fill="none" stroke="'+c.accent+'" stroke-width="2" opacity=".85">';
    rows.forEach(function(r){ s += '<path d="'+r+'"/>'; });
    return s + '</g>';
  }
  function torsoPattern(c, u){
    var p = c.pattern, panel = c.panel || c.accent, a2 = c.accent2 || c.dark;
    if(!p) return '';
    if(p==='stripes') return '<path d="M78 164 H242 V174 H78 Z" fill="'+c.accent+'"/>'+
      '<path d="M78 180 H242 V186 H78 Z" fill="'+panel+'"/>'+
      '<path d="M78 192 H242 V198 H78 Z" fill="'+c.accent+'" opacity=".7"/>';
    if(p==='colorblock') return '<path d="M78 196 C120 184 200 184 242 196 V262 H78 Z" fill="'+panel+'"/>'+
      '<path d="M78 196 C120 184 200 184 242 196" fill="none" stroke="'+c.accent+'" stroke-width="4"/>';
    if(p==='mesh'){
      var dots='';
      for(var y=132;y<248;y+=9){ for(var x=123;x<142;x+=7){
        dots+='<circle cx="'+x+'" cy="'+y+'" r="1.8" fill="'+c.accent+'" opacity=".8"/>'+
              '<circle cx="'+(320-x)+'" cy="'+y+'" r="1.8" fill="'+c.accent+'" opacity=".8"/>'; } }
      return '<path d="M98 112 L144 122 L140 262 H98 Z" fill="'+panel+'"/>'+
        '<path d="M222 112 L176 122 L180 262 H222 Z" fill="'+panel+'"/>'+dots;
    }
    if(p==='diagonal') return '<path d="M78 222 L242 128 V176 L78 262 Z" fill="'+panel+'"/>'+
      '<path d="M78 214 L242 120" stroke="'+c.accent+'" stroke-width="5"/>'+
      '<path d="M78 240 L210 164" stroke="'+c.accent+'" stroke-width="2.4" opacity=".7"/>';
    if(p==='contour') return '<path d="M112 100 C128 150 128 205 118 262 L140 262 C146 205 144 150 134 100 Z" fill="'+panel+'" opacity=".8"/>'+
      '<path d="M208 100 C192 150 192 205 202 262 L180 262 C174 205 176 150 186 100 Z" fill="'+panel+'" opacity=".8"/>'+
      '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2"><path d="M134 104 C144 152 146 206 140 258"/>'+
      '<path d="M186 104 C176 152 174 206 180 258"/><path d="M140 176 C152 184 168 184 180 176"/></g>';
    if(p==='retro') return '<path d="M78 148 H242 V164 H78 Z" fill="'+panel+'"/>'+
      '<path d="M78 164 H242 V174 H78 Z" fill="'+c.accent+'"/>'+
      '<path d="M78 180 H242 V186 H78 Z" fill="'+panel+'" opacity=".85"/>';
    if(p==='chevron'){
      var ch='';
      [158,184,210].forEach(function(y,i){
        ch+='<path d="M104 '+(y+16)+' L160 '+y+' L216 '+(y+16)+' L216 '+(y+28)+' L160 '+(y+12)+' L104 '+(y+28)+' Z" fill="'+(i%2?c.accent:panel)+'" opacity="'+(1-i*.18)+'"/>';
      });
      return ch;
    }
    if(p==='abstract'){
      var b='';
      [[96,140,52,20],[168,126,60,18],[128,184,66,22],[188,206,52,18],[92,228,58,18],[150,246,70,16]].forEach(function(q,i){
        b+='<path d="'+blobPath(q[0],q[1],q[2],q[3])+'" fill="'+(i%3===0?panel:i%3===1?a2:c.dark)+'" opacity=".9"/>';
      });
      return b;
    }
    if(p==='circuit'){
      var nodes='';
      [[128,148],[192,148],[144,196],[180,222],[124,232],[200,186]].forEach(function(q){
        nodes+='<circle cx="'+q[0]+'" cy="'+q[1]+'" r="4" fill="#0f1327" stroke="'+panel+'" stroke-width="2.2"/>';
      });
      return circuitTraces(c, ['M104 148 H128 V196 H144','M216 148 H192 V186 H200',
        'M144 196 V232 H124','M180 222 H200 V186','M160 128 V164 H128','M160 164 H192']) + nodes +
        '<rect x="150" y="182" width="20" height="20" rx="4" fill="none" stroke="'+panel+'" stroke-width="2.4"/>';
    }
    if(p==='gradient') return '<defs><linearGradient id="gr'+u+'" x1="0" y1="0" x2="0" y2="1">'+
      '<stop offset="0" stop-color="'+c.light+'"/><stop offset=".55" stop-color="'+c.main+'"/>'+
      '<stop offset="1" stop-color="'+panel+'"/></linearGradient></defs>'+
      '<rect x="78" y="94" width="164" height="170" fill="url(#gr'+u+')"/>'+
      '<g fill="#e8f6ff">'+[[126,138],[196,126],[148,168],[184,150]].map(function(q){
        return '<circle cx="'+q[0]+'" cy="'+q[1]+'" r="1.6" opacity=".9"/>'; }).join('')+'</g>';
    if(p==='reflective') return '<path d="M78 158 H242 V170 H78 Z" fill="'+panel+'"/>'+
      '<path d="M78 218 H242 V230 H78 Z" fill="'+panel+'"/>'+
      '<path d="M78 174 H242" stroke="'+c.accent+'" stroke-width="2.6"/>'+
      '<path d="M78 234 H242" stroke="'+c.accent+'" stroke-width="2.6"/>';
    if(p==='prism'){
      var t='', cols=[panel,c.accent,a2,c.light];
      for(var r=0;r<4;r++){ for(var k=0;k<5;k++){
        var x=92+k*30+(r%2)*14, y=122+r*36;
        t+='<path d="M'+x+' '+(y+30)+' L'+(x+16)+' '+y+' L'+(x+32)+' '+(y+30)+' Z" fill="'+cols[(r+k)%4]+'" opacity="'+(k%2?.55:.9)+'"/>';
      } }
      return t;
    }
    if(p==='peaks') return '<circle cx="188" cy="152" r="17" fill="'+c.accent+'"/>'+
      '<circle cx="188" cy="152" r="26" fill="'+c.accent+'" opacity=".18"/>'+
      '<path d="M78 226 L122 172 L152 206 L188 158 L220 200 L242 178 V262 H78 Z" fill="'+panel+'"/>'+
      '<path d="M188 158 L200 174 L192 178 L188 170 L182 180 L177 173 Z" fill="'+a2+'"/>'+
      '<path d="M122 172 L132 184 L126 187 L122 180 L117 188 L113 183 Z" fill="'+a2+'" opacity=".85"/>'+
      '<g fill="#e8f6ff">'+[[116,128],[146,116],[216,120]].map(function(q){
        return '<circle cx="'+q[0]+'" cy="'+q[1]+'" r="1.7"/>'; }).join('')+'</g>';
    return '';
  }
  function legPattern(c, u){
    var p = c.pattern, panel = c.panel || c.accent, a2 = c.accent2 || c.dark;
    if(!p) return '';
    if(p==='side') return '<path d="M112 232 C106 320 104 400 105 482" fill="none" stroke="'+panel+'" stroke-width="6"/>';
    if(p==='colorblock') return '<path d="M96 360 H166 V482 H96 Z" fill="'+panel+'"/>'+
      '<path d="M96 360 H166" stroke="'+c.accent+'" stroke-width="4"/>';
    if(p==='contour') return '<path d="M96 232 L126 232 C118 320 116 400 118 482 H96 Z" fill="'+panel+'" opacity=".85"/>'+
      '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2"><path d="M126 236 C118 320 116 400 118 478"/>'+
      '<path d="M104 350 C118 360 136 360 148 352"/><path d="M104 436 C116 444 130 444 140 438"/></g>';
    if(p==='retro'){
      var snaps='';
      for(var y=268;y<470;y+=28) snaps+='<circle cx="110" cy="'+y+'" r="3" fill="'+c.accent+'"/>';
      return '<path d="M104 232 H120 V482 H104 Z" fill="'+panel+'" opacity=".9"/>'+snaps;
    }
    if(p==='abstract'){
      var b='';
      [[100,282,54,20],[118,348,50,18],[98,416,52,18],[122,462,44,14]].forEach(function(q,i){
        b+='<path d="'+blobPath(q[0],q[1],q[2],q[3])+'" fill="'+(i%3===0?panel:i%3===1?a2:c.dark)+'" opacity=".9"/>';
      });
      return b;
    }
    if(p==='chevron'){
      var ch='';
      [384,412,440].forEach(function(y,i){
        ch+='<path d="M100 '+(y+14)+' L126 '+y+' L152 '+(y+14)+' L152 '+(y+24)+' L126 '+(y+10)+' L100 '+(y+24)+' Z" fill="'+(i%2?c.accent:panel)+'"/>';
      });
      return ch;
    }
    if(p==='circuit'){
      var nodes='';
      [[122,292],[132,372],[120,448]].forEach(function(q){
        nodes+='<circle cx="'+q[0]+'" cy="'+q[1]+'" r="4" fill="#0f1327" stroke="'+panel+'" stroke-width="2.2"/>';
      });
      return circuitTraces(c, ['M122 240 V292 H140 V340 H132 V372','M132 372 H112 V420 H120 V478']) + nodes;
    }
    if(p==='reflective') return '<path d="M96 404 H166 V418 H96 Z" fill="'+panel+'"/>'+
      '<path d="M96 448 H166 V458 H96 Z" fill="'+panel+'"/>'+
      '<path d="M96 423 H166" stroke="'+c.accent+'" stroke-width="2.6"/>';
    if(p==='gradient') return '<defs><linearGradient id="gr'+u+'" x1="0" y1="0" x2="0" y2="1">'+
      '<stop offset="0" stop-color="'+c.light+'"/><stop offset=".55" stop-color="'+c.main+'"/>'+
      '<stop offset="1" stop-color="'+panel+'"/></linearGradient></defs>'+
      '<rect x="94" y="226" width="74" height="258" fill="url(#gr'+u+')"/>';
    if(p==='peaks') return '<circle cx="138" cy="398" r="10" fill="'+c.accent+'"/>'+
      '<path d="M96 452 L118 412 L134 436 L148 406 L166 434 V482 H96 Z" fill="'+panel+'"/>'+
      '<path d="M148 406 L156 418 L150 420 L148 414 L143 421 L140 417 Z" fill="'+a2+'"/>';
    return '';
  }
  /* A print also shows on the sleeves: one band or stripe in the panel
     colour, so a long sleeve reads as one garment. */
  function sleevePattern(c, side){
    if(!c.pattern) return '';
    var panel = c.pattern==='gradient' ? (c.panel||c.accent) : c.accent;
    if(side==='R') return '<path d="M214 228 C224 232 234 231 241 227 L239 241 C231 245 221 246 212 242 Z" fill="'+panel+'"/>'+
      '<path d="M216 196 C226 200 236 199 243 195" fill="none" stroke="'+panel+'" stroke-width="3" opacity=".8"/>';
    return '<path d="M82 228 C92 233 102 234 110 231 L110 245 C101 248 91 247 83 242 Z" fill="'+panel+'"/>'+
      '<path d="M81 196 C90 201 100 202 108 199" fill="none" stroke="'+panel+'" stroke-width="3" opacity=".8"/>';
  }

  function sleeveColors(top){
    if(top.style!=='vest') return top;
    var c={}; Object.keys(top).forEach(function(k){ c[k]=top[k]; });
    c.main=top.under; c.dark=top.underDark; c.light=top.underLight; c.pattern=null;
    return c;
  }
  function bgExtraSVG(kind){
    var stars = '<g fill="#e8f6ff">'+[[36,56],[96,36],[150,70],[230,44],[288,88],[60,130],[300,150]].map(function(p){
      return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="1.4" opacity=".85"/>'; }).join('')+'</g>';
    if(kind==='court') return '<rect x="0" y="70" width="320" height="400" fill="#1a2148"/>'+
      '<g stroke="#3fd8e8" stroke-width="2" opacity=".16">'+[130,200,270,340,410].map(function(y){
        return '<path d="M0 '+y+' H320"/>'; }).join('')+'</g>'+
      '<ellipse cx="160" cy="190" rx="150" ry="170" fill="#ff9a7a" opacity=".07"/>'+
      '<rect x="222" y="72" width="82" height="54" rx="5" fill="#dfe6ff" opacity=".92"/>'+
      '<rect x="246" y="90" width="34" height="25" fill="none" stroke="#b8503f" stroke-width="3.4"/>'+
      '<ellipse cx="263" cy="126" rx="18" ry="5" fill="none" stroke="#ff7a59" stroke-width="3.6"/>'+
      '<g stroke="#f3f5ff" stroke-width="1.8" opacity=".85"><path d="M247 128 L254 158 L263 130 L272 158 L279 128"/>'+
      '<path d="M250 145 H277"/></g>'+
      '<path d="M0 470 H320 V540 H0 Z" fill="#3a2a3a"/>'+
      '<g fill="none" stroke="#f3f5ff" stroke-width="3" opacity=".7"><path d="M0 470 H320"/>'+
      '<ellipse cx="160" cy="512" rx="92" ry="24"/><path d="M160 470 V540"/></g>'+
      '<circle cx="272" cy="452" r="17" fill="#a8442f"/><g stroke="#57241b" stroke-width="2" fill="none">'+
      '<path d="M255 452 H289"/><path d="M272 435 V469"/><path d="M260 439 C268 450 268 456 260 466"/></g>';
    if(kind==='library'){
      var s='<rect width="320" height="470" fill="#191438"/>';
      [8,86,234,292].forEach(function(x,bi){
        s+='<rect x="'+x+'" y="70" width="66" height="400" fill="#120e2a"/>';
        for(var r=0;r<5;r++){ var y=92+r*76;
          s+='<rect x="'+(x+4)+'" y="'+(y+52)+'" width="58" height="6" fill="#332866"/>';
          for(var k=0;k<6;k++){ var cols=['#17748e','#5d42ad','#a8442f','#146b5c','#24315e','#7a4a6e'];
            s+='<rect x="'+(x+7+k*9)+'" y="'+(y+((k+bi+r)%3)*4)+'" width="7" height="'+(52-((k+bi+r)%3)*4)+'" rx="1.5" fill="'+cols[(k+r+bi)%6]+'"/>'; } }
      });
      return s+'<ellipse cx="160" cy="180" rx="90" ry="150" fill="#b79cff" opacity=".12"/>'+
        '<path d="M160 0 V62" stroke="#0d0a20" stroke-width="4"/>'+
        '<path d="M132 92 L146 60 H174 L188 92 Z" fill="#14506b"/><circle cx="160" cy="96" r="9" fill="#bdf3fa"/>'+
        '<path d="M0 470 H320 V540 H0 Z" fill="#100c26"/>';
    }
    if(kind==='pool') return '<rect width="320" height="300" fill="#0e2a44"/>'+
      '<g stroke="#3fd8e8" stroke-width="2" opacity=".25">'+[60,120,180,240].map(function(y){
        return '<path d="M0 '+y+' H320"/>'; }).join('')+'</g>'+
      '<g fill="#bdf3fa" opacity=".9">'+[40,110,180,250].map(function(x){
        return '<rect x="'+x+'" y="34" width="34" height="7" rx="3.5"/>'; }).join('')+'</g>'+
      '<path d="M0 300 H320 V468 H0 Z" fill="#0f5064"/>'+
      '<g stroke="#7fe6f2" stroke-width="2.4" opacity=".5" fill="none">'+[330,368,408,446].map(function(y){
        return '<path d="M0 '+y+' C50 '+(y-10)+' 90 '+(y+10)+' 140 '+y+' C190 '+(y-10)+' 240 '+(y+10)+' 320 '+y+'"/>'; }).join('')+'</g>'+
      [70,160,250].map(function(x,i){
        var rope=''; for(var y=306;y<468;y+=22) rope+='<circle cx="'+(x+(y-300)*.08*(i-1))+'" cy="'+y+'" r="6" fill="'+((y/22)%2?'#ff9a7a':'#f3f5ff')+'"/>';
        return rope; }).join('')+
      '<rect x="0" y="288" width="320" height="14" fill="#c9d4e8"/>'+
      '<path d="M0 468 H320 V540 H0 Z" fill="#182238"/>'+
      '<path d="M0 468 H320" stroke="#7fe6f2" stroke-width="3.4"/>'+
      '<g stroke="#27324e" stroke-width="2.4">'+[54,118,182,246].map(function(x){return '<path d="M'+x+' 468 V540"/>';}).join('')+'</g>';
    if(kind==='climb'){
      var s='<path d="M20 470 L52 60 H268 L300 470 Z" fill="#232a52"/>'+
        '<g stroke="#141a3a" stroke-width="3"><path d="M46 170 H274"/><path d="M38 290 H282"/><path d="M30 400 H290"/>'+
        '<path d="M110 60 L96 470"/><path d="M210 60 L224 470"/></g>';
      var cols=['#3fd8e8','#ff9a7a','#5ee6b0','#b79cff','#ff8fc0'];
      for(var i=0;i<42;i++){ var x=44+(i*61)%232, y=86+(i*47)%360;
        if(x>118&&x<202&&y>90) x = x<160? x-66 : x+66;
        s+='<path d="'+blobPath(x,y,15+(i%3)*5,8+(i%2)*4)+'" fill="'+cols[i%5]+'"/>'; }
      return s+'<path d="M0 470 H320 V540 H0 Z" fill="#141a3a"/>'+
        '<rect x="36" y="452" width="248" height="22" rx="9" fill="#31205c"/>';
    }
    if(kind==='trail'){
      var pine=function(x,h,fill){ return '<path d="M'+x+' 470 L'+(x+10)+' '+(470-h*.45)+' L'+(x+3)+' '+(470-h*.45)+
        ' L'+(x+14)+' '+(470-h*.75)+' L'+(x+7)+' '+(470-h*.75)+' L'+(x+17)+' '+(470-h)+
        ' L'+(x+27)+' '+(470-h*.75)+' L'+(x+20)+' '+(470-h*.75)+' L'+(x+31)+' '+(470-h*.45)+
        ' L'+(x+24)+' '+(470-h*.45)+' L'+(x+34)+' 470 Z" fill="'+fill+'"/>'; };
      return '<circle cx="160" cy="330" r="72" fill="#ff9a7a" opacity=".22"/>'+
        '<circle cx="160" cy="330" r="42" fill="#ffb59c" opacity=".3"/>'+stars+
        pine(2,330,'#101c34')+pine(44,250,'#142644')+pine(80,180,'#182e4e')+
        pine(282,320,'#101c34')+pine(242,240,'#142644')+pine(208,170,'#182e4e')+
        '<ellipse cx="160" cy="400" rx="180" ry="26" fill="#c9d4e8" opacity=".10"/>'+
        '<path d="M0 470 H320 V540 H0 Z" fill="#0d1626"/>'+
        '<path d="M138 470 H182 L216 540 H104 Z" fill="#27324e"/>';
    }
    if(kind==='tunnel'){
      var s='<rect width="320" height="540" fill="#0d1229"/>';
      for(var i=0;i<5;i++){ var x=14+i*26, y=34+i*30, w=320-2*x, h=470-y;
        s+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="26" fill="none" stroke="'+
          (i%2?'#b79cff':'#3fd8e8')+'" stroke-width="'+(6-i)+'" opacity="'+(1-i*.13)+'"/>'; }
      return s+'<ellipse cx="160" cy="300" rx="74" ry="150" fill="#bdf3fa" opacity=".14"/>'+
        '<path d="M0 470 H320 V540 H0 Z" fill="#10162e"/>'+
        '<g stroke="#3fd8e8" stroke-width="3" opacity=".7"><path d="M96 470 L40 540"/><path d="M224 470 L280 540"/></g>';
    }
    if(kind==='river') return stars+
      '<circle cx="266" cy="70" r="17" fill="#e6edff"/><circle cx="258" cy="65" r="14" fill="#101c40"/>'+
      '<g fill="#0b1229"><rect x="0" y="210" width="52" height="180"/><rect x="272" y="190" width="48" height="200"/></g>'+
      '<g fill="#7fe6f2">'+[[14,240],[30,282],[16,330],[286,226],[302,276],[288,326]].map(function(p){
        return '<rect x="'+p[0]+'" y="'+p[1]+'" width="7" height="9" rx="1.5" opacity=".9"/>'; }).join('')+'</g>'+
      '<path d="M0 390 C70 316 120 292 160 292 C200 292 250 316 320 390 L320 430 C250 368 205 348 160 348 C115 348 70 368 0 430 Z" fill="#2c3558"/>'+
      '<path d="M62 430 C80 382 116 362 160 362 C204 362 240 382 258 430 Z" fill="#0d1834"/>'+
      '<g stroke="#0d1229" stroke-width="4">'+[52,104,160,216,268].map(function(x){
        return '<path d="M'+x+' '+(x===160?292:322)+' V'+(x===160?252:282)+'"/>'; }).join('')+'</g>'+
      '<g fill="#bdf3fa">'+[[52,276],[104,276],[160,246],[216,276],[268,276]].map(function(p){
        return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="6"/><circle cx="'+p[0]+'" cy="'+p[1]+'" r="14" opacity=".18"/>'; }).join('')+'</g>'+
      '<path d="M0 430 H320 V540 H0 Z" fill="#0c2a44"/>'+
      '<g stroke="#3fd8e8" stroke-width="2.6" opacity=".55" stroke-linecap="round">'+
      [[30,466,44],[96,492,60],[196,462,50],[252,500,46],[140,522,66]].map(function(p){
        return '<path d="M'+p[0]+' '+p[1]+' h'+p[2]+'"/>'; }).join('')+'</g>';
    if(kind==='aurora') return stars+
      '<g fill="none" stroke-linecap="round">'+
      '<path d="M-10 170 C70 70 140 210 210 110 C260 40 300 70 334 44" stroke="#5ee6b0" stroke-width="30" opacity=".20"/>'+
      '<path d="M-10 196 C80 100 150 236 224 136 C272 72 306 96 334 74" stroke="#b79cff" stroke-width="24" opacity=".22"/>'+
      '<path d="M-10 150 C70 56 140 188 210 92 C260 26 300 52 334 28" stroke="#3fd8e8" stroke-width="7" opacity=".7"/></g>'+
      '<g stroke="#5ee6b0" stroke-width="2" opacity=".35">'+[40,80,120,170,220,270].map(function(x){
        return '<path d="M'+x+' 120 V190"/>'; }).join('')+'</g>'+
      '<path d="M0 430 L70 372 L140 416 L214 362 L320 420 V470 H0 Z" fill="#121737"/>'+
      '<path d="M0 470 H320 V540 H0 Z" fill="#0a1024"/>'+
      '<g stroke="#5ee6b0" stroke-width="2.4" opacity=".4"><path d="M30 500 h60"/><path d="M220 486 h70"/><path d="M120 526 h80"/></g>';
    return '';
  }

  function effectExtraSVG(item){
    var k=item.art, c=item.colors||['#3fd8e8'];
    if(k==='ripple') return '<g fill="none">'+[0,1,2,3].map(function(i){
      return '<ellipse cx="160" cy="508" rx="'+(52+i*30)+'" ry="'+(10+i*6)+'" stroke="'+c[i%3]+
        '" stroke-width="3" opacity="'+(.9-i*.2)+'"/>'; }).join('')+'</g>'+
      '<g fill="'+c[1]+'">'+[[70,440],[252,428],[96,392],[230,380]].map(function(p){
        return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="3.4"/>'; }).join('')+'</g>';
    if(k==='starfall'){ var s='';
      for(var i=0;i<26;i++){ var x=(i*53+18)%300+10, y=(i*71+26)%450+20;
        if(x>96&&x<224&&y>60&&y<470) x=x<160?x-70:x+70;
        s+='<path d="'+starPath(x,y,5+(i%3)*2.4)+'" fill="'+c[i%3]+'" opacity="'+(.55+(i%3)*.2)+'"/>'; }
      return s; }
    if(k==='orbs') return [[58,420,13],[76,322,9],[52,222,7],[262,438,12],[246,330,8],[272,232,10],[92,140,6],[232,128,7]].map(function(p,i){
      return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+(p[2]*1.9)+'" fill="'+c[i%3]+'" opacity=".16"/>'+
        '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" fill="'+c[i%3]+'"/>'+
        '<circle cx="'+(p[0]-p[2]*.32)+'" cy="'+(p[1]-p[2]*.32)+'" r="'+(p[2]*.34)+'" fill="#f3f5ff"/>'; }).join('');
    if(k==='comet') return [[252,92],[66,176],[278,268],[44,360]].map(function(p,i){
      var d=i%2?-1:1;
      return '<path d="M'+p[0]+' '+p[1]+' L'+(p[0]-d*86)+' '+(p[1]-44)+'" stroke="'+c[0]+'" stroke-width="4" stroke-linecap="round" opacity=".75"/>'+
        '<path d="M'+p[0]+' '+(p[1]+9)+' L'+(p[0]-d*64)+' '+(p[1]-24)+'" stroke="'+c[2]+'" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>'+
        '<path d="'+starPath(p[0],p[1],11)+'" fill="'+c[1]+'"/>'; }).join('');
    if(k==='ribbons') return '<g fill="none" stroke-linecap="round">'+
      c.map(function(col,i){ var y=120+i*86;
        return '<path d="M-6 '+y+' C50 '+(y-42)+' 84 '+(y+34)+' 118 '+y+'" stroke="'+col+'" stroke-width="7" opacity=".85"/>'+
          '<path d="M326 '+(y+30)+' C272 '+(y-12)+' 238 '+(y+64)+' 204 '+(y+30)+'" stroke="'+col+'" stroke-width="7" opacity=".85"/>'; }).join('')+'</g>';
    if(k==='shockwave') return '<g fill="none">'+[86,118,150].map(function(r,i){
      return '<circle cx="160" cy="272" r="'+r+'" stroke="'+c[i%3]+'" stroke-width="'+(6-i*1.6)+'" opacity="'+(.85-i*.24)+'"/>'; }).join('')+'</g>'+
      '<g stroke="'+c[2]+'" stroke-width="3.4" stroke-linecap="round">'+
      [[160,86,160,58],[52,150,30,132],[268,150,290,132],[40,380,16,396],[280,380,304,396]].map(function(p){
        return '<path d="M'+p[0]+' '+p[1]+' L'+p[2]+' '+p[3]+'"/>'; }).join('')+'</g>';
    if(k==='lightning') return [[58,70,1],[266,54,-1],[40,300,1],[284,316,-1]].map(function(p,i){
      var x=p[0],y=p[1],d=p[2];
      return '<path d="M'+x+' '+y+' L'+(x-d*20)+' '+(y+58)+' L'+(x+d*2)+' '+(y+58)+' L'+(x-d*26)+' '+(y+126)+
        ' L'+(x+d*24)+' '+(y+46)+' L'+(x+d*2)+' '+(y+46)+' L'+(x+d*18)+' '+y+' Z" fill="'+c[i%2]+'" opacity=".92"/>'; }).join('');
    if(k==='flame') return '<ellipse cx="160" cy="300" rx="104" ry="220" fill="'+c[1]+'" opacity=".12"/>'+
      [[62,470,150],[84,486,210],[238,486,205],[260,470,145],[48,430,95],[274,430,100]].map(function(p,i){
        return '<path d="M'+p[0]+' '+p[1]+' C'+(p[0]-22)+' '+(p[1]-p[2]*.4)+' '+(p[0]+16)+' '+(p[1]-p[2]*.55)+' '+p[0]+' '+(p[1]-p[2])+
          ' C'+(p[0]+30)+' '+(p[1]-p[2]*.55)+' '+(p[0]+20)+' '+(p[1]-p[2]*.25)+' '+(p[0]+10)+' '+p[1]+' Z" fill="'+c[i%3]+'" opacity="'+(i%3===2?.75:.9)+'"/>'; }).join('');
    if(k==='fireworks') return [[62,110],[262,86],[44,300],[282,286],[160,52]].map(function(p,bi){
      var s='<g stroke-linecap="round">';
      for(var i=0;i<12;i++){ var a=i*Math.PI/6, r1=12, r2=34+(i%3)*9;
        s+='<path d="M'+(p[0]+Math.cos(a)*r1).toFixed(1)+' '+(p[1]+Math.sin(a)*r1).toFixed(1)+
          ' L'+(p[0]+Math.cos(a)*r2).toFixed(1)+' '+(p[1]+Math.sin(a)*r2).toFixed(1)+
          '" stroke="'+c[(bi+i)%4]+'" stroke-width="3.2"/>'; }
      return s+'</g><circle cx="'+p[0]+'" cy="'+p[1]+'" r="4.5" fill="#f3f5ff"/>';
    }).join('');
    if(k==='prism'){ var s='';
      [[58,130,26],[262,110,20],[42,300,18],[278,300,28],[84,438,16],[240,448,18],[160,44,14]].forEach(function(p,i){
        s+='<path d="M'+p[0]+' '+(p[1]-p[2])+' L'+(p[0]+p[2])+' '+(p[1]+p[2]*.7)+' L'+(p[0]-p[2])+' '+(p[1]+p[2]*.7)+' Z" fill="'+c[i%4]+'" opacity=".8"/>'+
          '<path d="M'+p[0]+' '+(p[1]-p[2])+' L'+p[0]+' '+(p[1]+p[2]*.7)+' L'+(p[0]-p[2])+' '+(p[1]+p[2]*.7)+' Z" fill="#f3f5ff" opacity=".35"/>';
      });
      return s; }
    if(k==='launch') return '<path d="M52 512 C60 380 44 240 78 92" fill="none" stroke="'+c[0]+'" stroke-width="7" stroke-linecap="round" opacity=".8"/>'+
      '<path d="M74 512 C82 390 70 260 96 130" fill="none" stroke="'+c[1]+'" stroke-width="3.4" opacity=".7"/>'+
      '<path d="M268 512 C260 380 276 240 242 92" fill="none" stroke="'+c[1]+'" stroke-width="7" stroke-linecap="round" opacity=".8"/>'+
      '<g transform="translate(58 76)"><path d="M0 -34 C14 -16 16 8 10 26 L-10 26 C-16 8 -14 -16 0 -34 Z" fill="#dfe6ff"/>'+
      '<circle cx="0" cy="-4" r="7" fill="'+c[1]+'"/><path d="M-10 16 L-24 34 L-8 32 Z" fill="#b8503f"/>'+
      '<path d="M10 16 L24 34 L8 32 Z" fill="#b8503f"/><path d="M-7 28 C-3 46 3 46 7 28 Z" fill="'+c[0]+'"/></g>'+
      '<ellipse cx="160" cy="510" rx="112" ry="15" fill="none" stroke="'+c[0]+'" stroke-width="3.4"/>';
    if(k==='nebula') return '<ellipse cx="160" cy="262" rx="156" ry="238" fill="'+c[0]+'" opacity=".14"/>'+
      '<ellipse cx="104" cy="190" rx="92" ry="130" fill="'+c[1]+'" opacity=".16"/>'+
      '<ellipse cx="224" cy="340" rx="88" ry="126" fill="'+c[2]+'" opacity=".14"/>'+
      '<g fill="none" stroke-linecap="round">'+
      '<path d="M30 420 C60 250 130 130 286 84" stroke="'+c[1]+'" stroke-width="4" opacity=".8"/>'+
      '<path d="M292 452 C262 300 190 170 40 120" stroke="'+c[0]+'" stroke-width="4" opacity=".8"/>'+
      '<circle cx="160" cy="268" r="142" stroke="'+c[3]+'" stroke-width="2.2" stroke-dasharray="3 12" opacity=".8"/></g>'+
      [[52,130,8],[272,104,10],[38,330,7],[286,360,8],[96,56,6],[232,470,7],[70,472,6]].map(function(p,i){
        return '<path d="'+starPath(p[0],p[1],p[2])+'" fill="'+c[i%4]+'"/>'; }).join('');
    return '';
  }

  function frameSVG(item){
    if(!item || item.art==='none') return '';
    var c=item.colors||['#3fd8e8'], k=item.art;
    if(k==='line') return '<rect x="7" y="7" width="306" height="526" rx="18" fill="none" stroke="'+c[0]+'" stroke-width="4"/>'+
      '<rect x="15" y="15" width="290" height="510" rx="14" fill="none" stroke="'+c[0]+'" stroke-width="1.6" opacity=".55"/>';
    if(k==='track'){ var t='';
      for(var y=52;y<520;y+=46) t+='<path d="M6 '+y+' h18 M296 '+y+' h18"/>';
      for(var x=52;x<310;x+=46) t+='<path d="M'+x+' 6 v18 M'+x+' 516 v18"/>';
      return '<rect x="7" y="7" width="306" height="526" rx="16" fill="none" stroke="'+c[0]+'" stroke-width="6"/>'+
        '<rect x="19" y="19" width="282" height="502" rx="12" fill="none" stroke="'+c[1]+'" stroke-width="2.4" opacity=".85"/>'+
        '<g stroke="'+c[1]+'" stroke-width="3">'+t+'</g>'; }
    if(k==='corners') return '<g fill="none" stroke-linecap="round">'+
      [[10,86,10,10,86,10],[234,10,310,10,310,86],[310,454,310,530,234,530],[86,530,10,530,10,454]].map(function(p,i){
        return '<path d="M'+p[0]+' '+p[1]+' L'+p[2]+' '+p[3]+' L'+p[4]+' '+p[5]+'" stroke="'+c[i%2]+'" stroke-width="9"/>'; }).join('')+'</g>';
    if(k==='circuit'){ var n='';
      [[12,120],[12,300],[12,440],[308,180],[308,380],[110,12],[230,528]].forEach(function(p,i){
        n+='<circle cx="'+p[0]+'" cy="'+p[1]+'" r="7" fill="#0c1122" stroke="'+c[i%2]+'" stroke-width="3.4"/>'; });
      return '<rect x="12" y="12" width="296" height="516" rx="14" fill="none" stroke="'+c[0]+'" stroke-width="3.4"/>'+
        '<g fill="none" stroke="'+c[1]+'" stroke-width="3"><path d="M12 120 h34 v26"/><path d="M308 380 h-34 v-26"/>'+
        '<path d="M110 12 v30 h28"/></g>'+n; }
    if(k==='confetti'){ var s='<rect x="8" y="8" width="304" height="524" rx="16" fill="none" stroke="#39456f" stroke-width="3"/>';
      for(var i=0;i<44;i++){ var edge=i%4, t=(i*67)%480+28;
        var x=edge===0?14:edge===1?298:28+(i*53)%264, y=edge<2?t:edge===2?14:518;
        s+= i%3? '<rect x="'+x+'" y="'+y+'" width="11" height="5" rx="2.4" fill="'+c[i%4]+'" transform="rotate('+((i*37)%80-40)+' '+x+' '+y+')"/>'
               : '<circle cx="'+(x+4)+'" cy="'+(y+3)+'" r="4" fill="'+c[i%4]+'"/>'; }
      return s; }
    if(k==='prism'){ var s2='';
      for(var j=0;j<8;j++){ s2+='<path d="M'+(j*40)+' 0 H'+(j*40+40)+' L'+(j*40+20)+' 18 Z" fill="'+c[j%3]+'"/>'+
        '<path d="M'+(j*40)+' 540 H'+(j*40+40)+' L'+(j*40+20)+' 522 Z" fill="'+c[(j+1)%3]+'"/>'; }
      for(var m=0;m<13;m++){ s2+='<path d="M0 '+(m*42)+' V'+(m*42+42)+' L17 '+(m*42+21)+' Z" fill="'+c[m%3]+'" opacity=".92"/>'+
        '<path d="M320 '+(m*42)+' V'+(m*42+42)+' L303 '+(m*42+21)+' Z" fill="'+c[(m+2)%3]+'" opacity=".92"/>'; }
      return s2; }
    if(k==='aura') return '<rect x="6" y="6" width="308" height="528" rx="20" fill="none" stroke="'+c[0]+'" stroke-width="5"/>'+
      '<rect x="16" y="16" width="288" height="508" rx="16" fill="none" stroke="'+c[1]+'" stroke-width="3"/>'+
      '<rect x="24" y="24" width="272" height="492" rx="13" fill="none" stroke="'+c[2]+'" stroke-width="1.6" stroke-dasharray="3 10"/>'+
      [[160,12,13],[12,160,9],[308,160,9],[12,400,9],[308,400,9],[160,528,11]].map(function(p,i){
        return '<path d="'+starPath(p[0],p[1],p[2])+'" fill="'+c[i%4]+'"/>'; }).join('');
    return '';
  }

  /* Accessories draw in three layers so a bottle sits on the floor, a
     watch sits on the wrist and headphones sit over the ears. */
  function accessorySVG(item, layer){
    if(!item || item.style==='none') return '';
    var k=item.style, m=item.main, a=item.accent;
    if(layer==='floor'){
      if(k==='bottle') return '<ellipse cx="66" cy="512" rx="24" ry="6" fill="#000" opacity=".4"/>'+
        '<rect x="50" y="430" width="32" height="82" rx="13" fill="'+m+'"/>'+
        '<rect x="56" y="430" width="8" height="82" fill="#7fe6f2" opacity=".55"/>'+
        '<rect x="58" y="414" width="16" height="18" rx="5" fill="#1b1f31"/>'+
        '<path d="M58 416 C58 400 78 400 76 416" fill="none" stroke="#1b1f31" stroke-width="4.4"/>'+
        '<rect x="50" y="466" width="32" height="10" fill="'+a+'"/>'+
        '<path d="M58 494 h7 l3-7 4 12 3-5 h4" fill="none" stroke="#f3f5ff" stroke-width="2.2" stroke-linejoin="round"/>';
      if(k==='rope') return '<g fill="none">'+[0,1,2].map(function(i){
          return '<ellipse cx="66" cy="'+(492-i*7)+'" rx="'+(46-i*7)+'" ry="'+(17-i*2)+'" stroke="'+(i%2?a:m)+'" stroke-width="4.4"/>'; }).join('')+'</g>'+
        '<g transform="rotate(-24 104 470)"><rect x="96" y="442" width="11" height="48" rx="5.5" fill="#1b1f31"/>'+
        '<rect x="96" y="442" width="11" height="10" rx="5" fill="'+a+'"/></g>'+
        '<g transform="rotate(18 28 466)"><rect x="22" y="440" width="11" height="48" rx="5.5" fill="#1b1f31"/>'+
        '<rect x="22" y="440" width="11" height="10" rx="5" fill="'+a+'"/></g>';
      return '';
    }
    if(layer==='head'){
      if(k!=='headphones') return '';
      return '<path d="M132 76 C126 34 142 16 160 16 C178 16 194 34 188 76" fill="none" stroke="'+m+'" stroke-width="9"/>'+
        '<path d="M132 76 C126 34 142 16 160 16 C178 16 194 34 188 76" fill="none" stroke="'+a+'" stroke-width="2.6"/>'+
        '<rect x="122" y="58" width="19" height="36" rx="9" fill="'+m+'"/>'+
        '<rect x="179" y="58" width="19" height="36" rx="9" fill="'+m+'"/>'+
        '<ellipse cx="131" cy="76" rx="6" ry="12" fill="'+a+'"/><ellipse cx="189" cy="76" rx="6" ry="12" fill="'+a+'"/>';
    }
    if(k==='wristbands') return '<path d="M89 248 L110 250 L111 266 L91 264 Z" fill="'+m+'"/>'+
      '<path d="M90 256 L110 258" stroke="'+a+'" stroke-width="3.4"/>'+
      '<path d="M210 244 L231 248 L228 264 L208 260 Z" fill="'+m+'"/>'+
      '<path d="M209 252 L230 256" stroke="'+a+'" stroke-width="3.4"/>';
    if(k==='watch') return '<path d="M89 250 L110 252 L111 264 L91 262 Z" fill="'+m+'"/>'+
      '<rect x="91" y="240" width="21" height="27" rx="7" fill="#0c1122" stroke="#39456f" stroke-width="2"/>'+
      '<path d="M95 254 h5 l2.5-6 4 11 2.5-5" fill="none" stroke="'+a+'" stroke-width="2.2" stroke-linejoin="round"/>';
    if(k==='gloves') return '<path d="M88 258 L112 260 L114 300 C108 310 94 310 89 300 Z" fill="'+m+'"/>'+
      '<path d="M208 252 L232 256 L230 297 C224 306 211 305 207 296 Z" fill="'+m+'"/>'+
      '<path d="M88 258 L112 260 L112 272 L89 270 Z" fill="'+a+'"/>'+
      '<path d="M208 252 L232 256 L231 268 L208 264 Z" fill="'+a+'"/>'+
      '<g stroke="#39456f" stroke-width="2"><path d="M97 278 V300"/><path d="M104 278 V302"/>'+
      '<path d="M216 272 V296"/><path d="M223 274 V297"/></g>';
    if(k==='armband') return '<path d="M84 176 L112 182 L110 216 L83 210 Z" fill="'+m+'"/>'+
      '<rect x="89" y="182" width="19" height="29" rx="4" fill="#0c2f3d" transform="rotate(4 98 196)"/>'+
      '<path d="M92 198 h5 l2.5-6 4 11 2.5-5" fill="none" stroke="'+a+'" stroke-width="2.2" stroke-linejoin="round"/>';
    if(k==='towel') return '<path d="M198 102 C212 108 220 120 221 138 L217 206 C208 212 198 211 192 205 L189 140 C189 122 191 110 198 102 Z" fill="'+m+'"/>'+
      '<path d="M202 108 C208 116 211 128 211 144 L208 208 C202 209 197 208 193 205 L190 140 C190 124 194 113 202 108 Z" fill="#35a78a"/>'+
      '<g stroke="'+a+'" stroke-width="3.2"><path d="M191 188 L219 191"/><path d="M192 198 L218 201"/></g>';
    if(k==='stopwatch') return '<g fill="none" stroke="#1b1f31" stroke-width="3.4">'+
      '<path d="M146 106 L160 176"/><path d="M174 106 L160 176"/></g>'+
      '<rect x="154" y="170" width="12" height="9" rx="3" fill="#39456f"/>'+
      '<circle cx="160" cy="194" r="15" fill="'+m+'"/><circle cx="160" cy="194" r="11" fill="#0c1122"/>'+
      '<path d="M160 194 L160 186 M160 194 L166 198" stroke="'+a+'" stroke-width="2.6" stroke-linecap="round"/>'+
      '<circle cx="160" cy="194" r="2.4" fill="'+a+'"/>';
    return '';
  }

  function hatExtraSVG(c){
    var k=c.style;
    if(k==='headband') return '<path d="M134 66 C132 46 144 36 160 36 C176 36 188 46 186 66 L182 70 C172 62 148 62 138 70 Z" fill="'+c.main+'"/>'+
      '<path d="M136 52 C148 44 172 44 184 52 L185 60 C172 52 148 52 135 60 Z" fill="'+c.light+'" opacity=".7"/>'+
      '<path d="M148 56 h7 l3-6 4 11 3-5 h7" fill="none" stroke="'+c.accent+'" stroke-width="2.4" stroke-linejoin="round"/>';
    if(k==='visor') return '<path d="M134 60 C140 44 180 44 186 60 L182 66 C170 58 150 58 138 66 Z" fill="'+c.main+'"/>'+
      '<path d="M122 68 C134 56 186 56 198 68 C190 78 176 82 160 82 C144 82 130 78 122 68 Z" fill="'+c.dark+'"/>'+
      '<path d="M128 67 C140 60 180 60 192 67 C184 74 172 77 160 77 C148 77 136 74 128 67 Z" fill="'+c.main+'"/>'+
      '<path d="M138 62 C150 56 170 56 182 62" fill="none" stroke="'+c.accent+'" stroke-width="3"/>';
    if(k==='skullcap') return '<path d="M133 64 C131 38 143 26 160 26 C177 26 189 38 187 64 C176 56 144 56 133 64 Z" fill="'+c.main+'"/>'+
      '<path d="M133 64 C144 56 176 56 187 64 L186 70 C174 62 146 62 134 70 Z" fill="'+c.dark+'"/>'+
      '<path d="M140 34 C150 28 170 28 180 34" fill="none" stroke="'+c.accent+'" stroke-width="2.6" opacity=".85"/>';
    if(k==='bucket') return '<path d="M138 58 L142 26 C152 19 168 19 178 26 L182 58 Z" fill="'+c.main+'"/>'+
      '<path d="M138 58 L142 26 C147 22 153 20 159 20 L156 58 Z" fill="'+c.light+'" opacity=".7"/>'+
      '<rect x="139" y="46" width="42" height="8" fill="'+c.dark+'"/>'+
      '<path d="M122 66 C136 56 184 56 198 66 C193 76 179 81 160 81 C141 81 127 76 122 66 Z" fill="'+c.dark+'"/>'+
      '<path d="M128 65 C141 59 179 59 192 65 C186 72 174 76 160 76 C146 76 134 72 128 65 Z" fill="'+c.main+'"/>'+
      '<g fill="none" stroke="'+c.accent+'" stroke-width="1.8" opacity=".8"><path d="M130 66 C144 60 176 60 190 66"/></g>';
    if(k==='pom') return '<circle cx="160" cy="16" r="12" fill="'+c.accent+'"/>'+
      '<g stroke="#c4563a" stroke-width="2">'+[150,157,164,171].map(function(x){
        return '<path d="M'+x+' 7 V25"/>'; }).join('')+'</g>';
    return '';
  }
  function glassesExtraSVG(g){
    var k=g.style, m=g.main, a=g.accent||'#3fd8e8';
    var temples='<path d="M138 64 L132 61 M182 64 L188 61" stroke="'+m+'" stroke-width="3"/>';
    if(k==='round') return temples+'<g fill="rgba(190,230,245,.14)" stroke="'+m+'" stroke-width="3">'+
      '<circle cx="149" cy="70" r="11"/><circle cx="171" cy="70" r="11"/></g>'+
      '<path d="M160 66 h0 M159 65 C160 63 160 63 161 65" stroke="'+m+'" stroke-width="3" fill="none"/>'+
      '<path d="M143 78 L152 63 M166 78 L175 63" stroke="#bdf3fa" stroke-width="2" opacity=".55"/>';
    if(k==='square') return temples+'<g fill="rgba(190,230,245,.13)" stroke="'+m+'" stroke-width="4.4">'+
      '<rect x="137" y="59" width="22" height="19" rx="3"/><rect x="161" y="59" width="22" height="19" rx="3"/></g>'+
      '<path d="M143 76 L153 61 M167 76 L177 61" stroke="#bdf3fa" stroke-width="2" opacity=".5"/>';
    if(k==='classic') return temples+
      '<path d="M136 59 H158 L156 76 C150 82 140 80 137 72 Z" fill="'+m+'"/>'+
      '<path d="M184 59 H162 L164 76 C170 82 180 80 183 72 Z" fill="'+m+'"/>'+
      '<rect x="156" y="59" width="8" height="5" fill="'+m+'"/>'+
      '<path d="M141 76 L151 62 M166 76 L176 62" stroke="'+a+'" stroke-width="3" opacity=".8"/>';
    if(k==='rimless') return '<g fill="rgba(190,230,245,.18)">'+
      '<rect x="138" y="60" width="21" height="17" rx="6"/><rect x="161" y="60" width="21" height="17" rx="6"/></g>'+
      '<path d="M158 64 H162 M138 63 L132 61 M182 63 L188 61" stroke="'+m+'" stroke-width="2.2"/>'+
      '<path d="M143 76 L152 62 M167 76 L176 62" stroke="'+a+'" stroke-width="2" opacity=".7"/>';
    if(k==='shield'){
      var lens = g.pattern==='prism'
        ? '<path d="M136 58 H152 L146 82 C139 80 135 72 136 58 Z" fill="'+m+'"/>'+
          '<path d="M152 58 H170 L168 82 L146 82 Z" fill="'+a+'"/>'+
          '<path d="M170 58 H185 C186 72 180 81 168 82 Z" fill="'+(g.panel||m)+'"/>'
        : '<path d="M136 58 H185 C186 74 178 83 160 83 C142 83 135 74 136 58 Z" fill="'+m+'"/>';
      return temples+lens+'<rect x="134" y="54" width="53" height="6" rx="3" fill="#141a2e"/>'+
        '<path d="M142 80 L158 60 M164 82 L178 64" stroke="#eafcff" stroke-width="3.4" opacity=".75"/>';
    }
    if(k==='teardrop') return '<g fill="'+m+'" stroke="'+a+'" stroke-width="2.2">'+
      '<path d="M137 60 H158 C158 76 152 86 146 86 C139 86 136 74 137 60 Z"/>'+
      '<path d="M183 60 H162 C162 76 168 86 174 86 C181 86 184 74 183 60 Z"/></g>'+
      '<path d="M157 62 H163 M157 57 H163 M137 62 L132 60 M183 62 L188 60" stroke="'+a+'" stroke-width="2.2"/>'+
      '<path d="M142 80 L152 64 M167 80 L177 64" stroke="#eafcff" stroke-width="2.6" opacity=".75"/>';
    return '';
  }
  function bagExtraBackSVG(bag){
    var k=bag.style;
    if(k==='drawstring') return '<path d="M116 150 C110 200 112 252 124 282 C140 296 180 296 196 282 C208 252 210 200 204 150 C188 138 132 138 116 150 Z" fill="'+bag.main+'"/>'+
      '<path d="M116 150 C132 138 188 138 204 150 L198 168 C182 158 138 158 122 168 Z" fill="'+bag.dark+'"/>'+
      '<g stroke="'+bag.accent+'" stroke-width="3" fill="none"><path d="M130 146 C124 200 126 250 134 286"/>'+
      '<path d="M190 146 C196 200 194 250 186 286"/></g>';
    if(k==='rolltop'||k==='expedition'){
      var top = k==='expedition' ? 76 : 88;
      return '<path d="M102 150 L106 '+top+' H214 L218 150 L212 268 C210 286 196 294 180 294 L140 294 C124 294 110 286 108 268 Z" fill="'+bag.dark+'"/>'+
        '<path d="M102 150 L106 '+top+' H132 L126 294 C114 290 109 282 108 268 Z" fill="'+bag.main+'"/>'+
        '<path d="M218 150 L214 '+top+' H190 L196 294 C206 290 211 282 212 268 Z" fill="'+bag.main+'" opacity=".7"/>'+
        (k==='rolltop'
          ? '<rect x="104" y="82" width="112" height="22" rx="10" fill="'+bag.main+'"/>'+
            '<path d="M104 93 H216" stroke="'+bag.accent+'" stroke-width="3.4"/>'
          : '<path d="M108 108 C130 82 190 82 212 108 L210 128 H110 Z" fill="'+bag.main+'"/>'+
            '<path d="M100 268 L128 232 L148 256 L176 224 L202 254 L220 236 V294 H100 Z" fill="'+(bag.panel||bag.dark)+'"/>'+
            '<circle cx="196" cy="214" r="9" fill="'+bag.accent+'"/>')+
        '<rect x="92" y="222" width="17" height="48" rx="7" fill="'+bag.main+'"/>'+
        '<rect x="211" y="222" width="17" height="48" rx="7" fill="'+bag.main+'"/>'+
        '<rect x="95" y="200" width="11" height="28" rx="5" fill="'+bag.accent+'"/>';
    }
    return '';
  }
  function bagExtraFrontSVG(bag){
    var k=bag.style;
    if(k==='drawstring') return '<g fill="none" stroke="'+bag.accent+'" stroke-width="3.4">'+
      '<path d="M130 112 C122 160 122 220 132 282"/><path d="M190 112 C198 160 198 220 188 282"/></g>';
    if(k==='rolltop'||k==='expedition') return '<g fill="none" stroke="'+bag.main+'" stroke-width="12">'+
      '<path d="M128 108 C121 150 120 200 126 246"/><path d="M192 108 C199 150 200 200 194 246"/></g>'+
      '<g fill="none" stroke="'+bag.accent+'" stroke-width="2.6">'+
      '<path d="M128 108 C121 150 120 200 126 246"/><path d="M192 108 C199 150 200 200 194 246"/></g>'+
      '<path d="M124 182 H196" stroke="'+bag.dark+'" stroke-width="7"/>'+
      '<rect x="151" y="175" width="18" height="15" rx="3" fill="#22283f"/>'+
      '<path d="M124 238 H196" stroke="'+bag.dark+'" stroke-width="6"/>';
    if(k==='tote') return '<ellipse cx="62" cy="512" rx="48" ry="7" fill="#000" opacity=".4"/>'+
      '<g fill="none" stroke="'+bag.dark+'" stroke-width="5"><path d="M38 438 C38 404 52 392 62 392 C72 392 86 404 86 438"/></g>'+
      '<path d="M22 436 H102 L96 512 H28 Z" fill="'+bag.main+'"/>'+
      '<path d="M22 436 H44 L42 512 H28 Z" fill="'+bag.light+'" opacity=".7"/>'+
      '<rect x="22" y="436" width="80" height="12" fill="'+bag.dark+'"/>'+
      '<circle cx="62" cy="478" r="15" fill="none" stroke="'+bag.accent+'" stroke-width="3.4"/>'+
      '<path d="M52 478 h6 l3-7 5 13 3-6 h5" fill="none" stroke="'+bag.accent+'" stroke-width="2.6" stroke-linejoin="round"/>';
    if(k==='shoebag') return '<ellipse cx="262" cy="512" rx="50" ry="7" fill="#000" opacity=".4"/>'+
      '<path d="M218 452 C218 436 232 428 262 428 C292 428 306 436 306 452 L302 506 C300 514 292 516 284 516 L240 516 C232 516 224 514 222 506 Z" fill="'+bag.main+'"/>'+
      '<path d="M236 428 C240 408 284 408 288 428" fill="none" stroke="'+bag.dark+'" stroke-width="6"/>'+
      '<path d="M220 462 H304" stroke="'+bag.dark+'" stroke-width="4"/>'+
      '<g fill="'+bag.accent+'">'+[238,254,270,286].map(function(x){
        return '<circle cx="'+x+'" cy="488" r="3.4"/><circle cx="'+x+'" cy="500" r="3.4"/>'; }).join('')+'</g>'+
      '<rect x="244" y="470" width="36" height="8" rx="4" fill="'+bag.accent+'"/>';
    if(k==='belt') return '<path d="M116 238 C146 230 176 230 204 238 L204 250 C176 242 146 242 116 250 Z" fill="'+bag.dark+'"/>'+
      '<path d="M128 240 C146 232 176 232 192 240 C198 254 196 272 186 280 C168 288 150 288 134 280 C124 270 122 254 128 240 Z" fill="'+bag.main+'"/>'+
      '<path d="M130 254 C150 247 172 247 192 254" fill="none" stroke="'+bag.dark+'" stroke-width="3.6"/>'+
      '<circle cx="188" cy="255" r="3.6" fill="#dfe6ff"/>'+
      '<path d="M142 272 h36" stroke="'+bag.accent+'" stroke-width="3.4" stroke-linecap="round"/>';
    return '';
  }

  /* ---------- backgrounds ---------- */
  function bgSVG(item, u){
    var kind = item.art;
    var sky = {
      gym:['#1b2450','#111832','#0c1122'], track:['#14224a','#0e1834','#0a0f20'],
      studio:['#26205a','#181540','#100e2c'], city:['#101c40','#0d1530','#090e1e'],
      summit:['#3a2a63','#1d1c4a','#10142e'], court:['#1a2148','#141a3a','#0e1229'],
      library:['#191438','#130f2e','#0d0a20'], pool:['#0e2a44','#0c2238','#091a2c'],
      climb:['#1c2248','#151a38','#0f1329'], trail:['#2a2a5e','#1a1e48','#10142e'],
      tunnel:['#0d1229','#0b0f22','#080b18'], river:['#101c40','#0d1530','#090e1e'],
      aurora:['#141040','#0f1234','#0a0e24']
    }[kind] || ['#1b2450','#111832','#0c1122'];
    var s = '<defs><linearGradient id="sky'+u+'" x1="0" y1="0" x2="0" y2="1">'+
      '<stop offset="0" stop-color="'+sky[0]+'"/><stop offset=".55" stop-color="'+sky[1]+'"/>'+
      '<stop offset="1" stop-color="'+sky[2]+'"/></linearGradient></defs>'+
      '<rect width="320" height="540" fill="url(#sky'+u+')"/>';
    var extraBg = bgExtraSVG(kind);
    if(extraBg) return s + extraBg +
      '<ellipse cx="160" cy="510" rx="86" ry="11" fill="#000" opacity=".38"/>';
    if(kind==='gym'){
      /* arched window glow, wall panels, a rack and bench in silhouette */
      s += '<ellipse cx="160" cy="180" rx="150" ry="190" fill="#3fd8e8" opacity=".07"/>'+
        '<path d="M62 470 V150 a98 98 0 0 1 196 0 V470 Z" fill="#16204a"/>'+
        '<path d="M74 470 V156 a86 86 0 0 1 172 0 V470 Z" fill="#1a2757"/>'+
        '<g stroke="#3fd8e8" stroke-width="2" opacity=".22"><path d="M160 72 V470"/><path d="M117 82 V470"/><path d="M203 82 V470"/><path d="M76 190 H244"/><path d="M76 300 H244"/></g>'+
        '<g fill="#e8f6ff">'+[[105,120,1.6],[190,100,1.3],[225,150,1.6],[140,160,1.1],[95,230,1.1],[230,250,1.2]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".8"/>';}).join('')+'</g>'+
        '<circle cx="218" cy="116" r="13" fill="#dfe9ff" opacity=".9"/><circle cx="212" cy="112" r="11" fill="#1a2757"/>'+
        /* squat rack silhouette, left */
        '<g fill="#0a0f22"><rect x="18" y="250" width="7" height="222" rx="2"/><rect x="52" y="250" width="7" height="222" rx="2"/>'+
        '<rect x="14" y="244" width="50" height="7" rx="3"/><rect x="8" y="466" width="62" height="7" rx="3"/>'+
        '<rect x="2" y="286" width="76" height="5" rx="2.5"/>'+
        '<rect x="6" y="264" width="9" height="50" rx="4"/><rect x="17" y="272" width="7" height="34" rx="3"/>'+
        '<rect x="65" y="264" width="9" height="50" rx="4"/><rect x="56" y="272" width="7" height="34" rx="3"/></g>'+
        /* dumbbell rack, right */
        '<g fill="#0a0f22"><rect x="252" y="396" width="64" height="6" rx="3"/><rect x="252" y="438" width="64" height="6" rx="3"/>'+
        '<rect x="256" y="396" width="6" height="76"/><rect x="306" y="396" width="6" height="76"/></g>'+
        '<g fill="#232f5e">'+[268,292].map(function(x){return '<rect x="'+(x-11)+'" y="378" width="7" height="18" rx="3"/><rect x="'+(x+4)+'" y="378" width="7" height="18" rx="3"/><rect x="'+(x-5)+'" y="385" width="10" height="4"/>';}).join('')+
        [268,292].map(function(x){return '<rect x="'+(x-13)+'" y="414" width="8" height="24" rx="3"/><rect x="'+(x+5)+'" y="414" width="8" height="24" rx="3"/><rect x="'+(x-6)+'" y="424" width="12" height="4"/>';}).join('')+'</g>';
      /* Rack detail as it really is: hole spacing up both uprights,
         J-hooks under the bar, plate rims and hubs, a knurled shaft,
         hex dumbbell facets, and a foam roller and kettlebell on the
         rubber floor. Still night silhouette first, detail second. */
      s += '<g fill="#3a4670">'+[262,278,294,310,326,342,358,374,390,406,422,438].map(function(y){
          return '<circle cx="21.5" cy="'+y+'" r="1.7"/><circle cx="55.5" cy="'+y+'" r="1.7"/>';}).join('')+'</g>'+
        '<g fill="#232f5e"><rect x="14" y="282" width="16" height="5" rx="2"/><rect x="48" y="282" width="16" height="5" rx="2"/></g>'+
        '<rect x="2" y="287" width="76" height="2.2" fill="#5a6a9a"/>'+
        '<g fill="none" stroke="#46548a" stroke-width="1.6"><path d="M8 268 V310"/><path d="M72 268 V310"/><path d="M19 276 V302"/><path d="M61 276 V302"/></g>'+
        '<g fill="#2e3a68"><rect x="24" y="282" width="4" height="14" rx="1.5"/><rect x="52" y="282" width="4" height="14" rx="1.5"/></g>'+
        '<g fill="#3a4670" opacity=".9">'+[268,292].map(function(x){return '<path d="M'+(x-11)+' 378 h7 l-2 4 h-5 Z"/><path d="M'+(x+4)+' 378 h7 l-2 4 h-5 Z"/><path d="M'+(x-13)+' 414 h8 l-2 5 h-6 Z"/><path d="M'+(x+5)+' 414 h8 l-2 5 h-6 Z"/>';}).join('')+'</g>';
    } else if(kind==='track'){
      s += '<ellipse cx="160" cy="150" rx="170" ry="150" fill="#b79cff" opacity=".08"/>'+
        '<g fill="#e8f6ff">'+[[40,60,1.5],[90,36,1.2],[150,70,1.4],[215,44,1.6],[275,80,1.2],[60,130,1.1],[300,150,1.3],[185,110,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".85"/>';}).join('')+'</g>'+
        '<circle cx="262" cy="72" r="19" fill="#e6edff"/><circle cx="254" cy="66" r="16" fill="#14224a"/>'+
        /* floodlights */
        '<g stroke="#0a0f22" stroke-width="5"><path d="M34 470 V150"/><path d="M292 470 V150"/></g>'+
        '<g fill="#0d1430"><rect x="8" y="112" width="54" height="34" rx="5"/><rect x="266" y="112" width="54" height="34" rx="5"/></g>'+
        '<g fill="#bdf3fa">'+[18,35,52,276,293,310].map(function(x){return '<circle cx="'+x+'" cy="122" r="5"/><circle cx="'+x+'" cy="137" r="5"/>';}).join('')+'</g>'+
        '<path d="M35 146 L150 470 L-40 470 Z" fill="#3fd8e8" opacity=".06"/><path d="M293 146 L360 470 L180 470 Z" fill="#3fd8e8" opacity=".06"/>'+
        '<path d="M0 470 H320 V540 H0 Z" fill="#2b1d3d"/>'+
        '<g stroke="#ff9a7a" stroke-width="3" opacity=".75"><path d="M-10 496 H330"/><path d="M-10 524 H330"/></g>'+
        '<g stroke="#f3f5ff" stroke-width="3" opacity=".55"><path d="M60 470 L20 540"/><path d="M160 470 V540"/><path d="M262 470 L302 540"/></g>';
      return s + '<ellipse cx="160" cy="510" rx="86" ry="11" fill="#000" opacity=".38"/>';
    } else if(kind==='studio'){
      s += '<ellipse cx="160" cy="250" rx="128" ry="230" fill="#b79cff" opacity=".13"/>'+
        '<g fill="none" stroke="#b79cff"><circle cx="160" cy="252" r="128" stroke-width="2" opacity=".45"/>'+
        '<circle cx="160" cy="252" r="104" stroke-width="1.4" opacity=".28"/>'+
        '<circle cx="160" cy="252" r="152" stroke-width="1.2" opacity=".16"/></g>'+
        '<g stroke="#3fd8e8" stroke-width="3" stroke-linecap="round" opacity=".8"><path d="M26 90 V430"/><path d="M294 90 V430"/></g>'+
        '<g stroke="#ff9a7a" stroke-width="3" stroke-linecap="round" opacity=".65"><path d="M42 130 V400"/><path d="M278 130 V400"/></g>';
    } else if(kind==='city'){
      s += '<g fill="#e8f6ff">'+[[30,50,1.4],[80,90,1.1],[140,40,1.5],[205,80,1.1],[260,46,1.4],[300,110,1.1],[110,130,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".85"/>';}).join('')+'</g>'+
        '<circle cx="52" cy="76" r="16" fill="#e6edff"/><circle cx="45" cy="71" r="13" fill="#101c40"/>';
      var buildings = [[0,300,44],[38,238,36],[70,330,30],[228,318,32],[256,252,38],[290,300,32],[96,368,26],[202,376,24]];
      s += buildings.map(function(b,i){
        var wins='';
        for(var y=b[1]+16;y<452;y+=19){ for(var x=b[0]+7;x<b[0]+b[2]-6;x+=11){
          if(((x*7+y*13+i*29)%5)<2) wins+='<rect x="'+x+'" y="'+y+'" width="5" height="7" rx="1" fill="'+((x+y)%3?'#7fe6f2':'#ff9a7a')+'" opacity=".85"/>';
        }}
        return '<rect x="'+b[0]+'" y="'+b[1]+'" width="'+b[2]+'" height="'+(472-b[1])+'" fill="#0b1229"/>'+wins;
      }).join('')+
        '<path d="M160 472 V210" stroke="#0b1229" stroke-width="6"/><circle cx="160" cy="198" r="10" fill="#0b1229"/>'+
        '<circle cx="160" cy="198" r="4" fill="#3fd8e8"/><path d="M160 188 V168" stroke="#0b1229" stroke-width="3"/>';
    } else if(kind==='summit'){
      s += '<circle cx="160" cy="300" r="86" fill="#ff9a7a" opacity=".16"/><circle cx="160" cy="300" r="58" fill="#ffb59c" opacity=".20"/>'+
        '<g fill="#e8f6ff">'+[[36,56,1.4],[96,36,1.1],[230,48,1.4],[288,92,1.1],[60,130,1]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+p[2]+'" opacity=".8"/>';}).join('')+'</g>'+
        '<path d="M0 360 L70 268 L128 330 L196 240 L258 322 L320 262 V472 H0 Z" fill="#1b1e4c"/>'+
        '<path d="M196 240 L218 268 L205 274 L196 264 L186 276 L176 268 Z" fill="#cfd9ff" opacity=".9"/>'+
        '<path d="M70 268 L88 290 L78 295 L70 287 L61 297 L54 290 Z" fill="#cfd9ff" opacity=".75"/>'+
        '<path d="M0 430 L84 356 L160 420 L238 350 L320 416 V472 H0 Z" fill="#121737"/>';
    }
    /* floor + grounded shadow */
    s += '<path d="M0 470 H320 V540 H0 Z" fill="#0a0e20"/>'+
      '<path d="M0 470 H320" stroke="#3fd8e8" stroke-width="2" opacity=".18"/>'+
      '<ellipse cx="160" cy="512" rx="118" ry="15" fill="#3fd8e8" opacity=".07"/>'+
      '<ellipse cx="160" cy="510" rx="86" ry="11" fill="#000" opacity=".42"/>';
    if(kind==='gym') s +=
        /* foam roller: speckled EPP cylinder, hollow end toward us */
        '<g><ellipse cx="42" cy="506" rx="36" ry="4.5" fill="#000" opacity=".4"/>'+
        '<path d="M18 482 H62 C70 482 74 488 74 494 C74 500 70 505 62 505 H18 Z" fill="#17586e"/>'+
        '<path d="M18 482 H62 C68 482 72 485 73 489 H18 Z" fill="#2b8ea3"/>'+
        '<g fill="#0e3849" opacity=".8">'+[[26,490],[36,496],[46,489],[56,497],[66,491],[31,501],[52,502]].map(function(q){return '<circle cx="'+q[0]+'" cy="'+q[1]+'" r="1.5"/>';}).join('')+'</g>'+
        '<ellipse cx="18" cy="493.5" rx="6.5" ry="11.5" fill="#2b8ea3"/><ellipse cx="18" cy="493.5" rx="3.6" ry="7.5" fill="#0a2432"/></g>'+
        /* kettlebell: cast bell, window, and handle */
        '<g><ellipse cx="284" cy="508" rx="24" ry="4" fill="#000" opacity=".4"/>'+
        '<path d="M268 478 C268 462 276 455 284 455 C292 455 300 462 300 478" fill="none" stroke="#232a3c" stroke-width="7"/>'+
        '<path d="M268 476 C269 463 276 457 283 456" fill="none" stroke="#4a5468" stroke-width="2.2"/>'+
        '<path d="M262 506 C258 490 264 474 276 469 L292 469 C304 474 310 490 306 506 Z" fill="#1c2233"/>'+
        '<path d="M266 504 C263 491 267 479 276 474 C272 484 271 494 272 504 Z" fill="#454f6a" opacity=".85"/>'+
        '<rect x="274" y="486" width="20" height="5" rx="2.5" fill="#3fd8e8" opacity=".75"/></g>';

    return s;
  }

  /* ---------- effect aura (also bursts on correct answers in the UI) ---------- */
  function effectSVG(item){
    var k = item.art;
    if(k==='spark'){
      return '<g fill="#3fd8e8">'+[[58,150,7],[266,120,6],[48,300,5],[278,270,7],[76,430,5],[252,420,5]].map(function(p){
        return '<path d="M'+p[0]+' '+(p[1]-p[2])+' L'+(p[0]+p[2]*.28)+' '+(p[1]-p[2]*.28)+' L'+(p[0]+p[2])+' '+p[1]+' L'+(p[0]+p[2]*.28)+' '+(p[1]+p[2]*.28)+' L'+p[0]+' '+(p[1]+p[2])+' L'+(p[0]-p[2]*.28)+' '+(p[1]+p[2]*.28)+' L'+(p[0]-p[2])+' '+p[1]+' L'+(p[0]-p[2]*.28)+' '+(p[1]-p[2]*.28)+' Z" opacity=".9"/>';
      }).join('')+'</g>';
    }
    if(k==='pulse'){
      return '<path d="M8 292 H74 l10-26 14 52 10-26 h104 l10-26 14 52 10-26 h66" fill="none" stroke="#5ee6b0" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" opacity=".8"/>'+
        '<path d="M8 292 H74 l10-26 14 52 10-26 h104 l10-26 14 52 10-26 h66" fill="none" stroke="#5ee6b0" stroke-width="9" stroke-linejoin="round" opacity=".14"/>';
    }
    if(k==='rings'){
      return '<g fill="none"><circle cx="160" cy="268" r="132" stroke="#b79cff" stroke-width="3" opacity=".65"/>'+
        '<circle cx="160" cy="268" r="148" stroke="#3fd8e8" stroke-width="2" stroke-dasharray="4 10" opacity=".7"/>'+
        '<circle cx="160" cy="268" r="116" stroke="#ff9a7a" stroke-width="2" opacity=".4"/></g>'+
        '<circle cx="160" cy="120" r="5" fill="#3fd8e8"/><circle cx="288" cy="330" r="5" fill="#ff9a7a"/><circle cx="44" cy="372" r="5" fill="#5ee6b0"/>';
    }
    if(k==='confetti'){
      var cols=['#3fd8e8','#b79cff','#ff9a7a','#5ee6b0','#ff8fc0'];
      var out='';
      for(var i=0;i<34;i++){
        var x=(i*47+23)%306+7, y=(i*83+31)%440+24, r=(i*37)%70-35;
        if(x>92&&x<228&&y>60&&y<470) x = x<160? x-72 : x+72;
        out += i%3===0
          ? '<circle cx="'+x+'" cy="'+y+'" r="3.4" fill="'+cols[i%5]+'"/>'
          : '<rect x="'+x+'" y="'+y+'" width="9" height="4.5" rx="2" fill="'+cols[i%5]+'" transform="rotate('+r+' '+x+' '+y+')"/>';
      }
      return out;
    }
    if(k==='aura'){
      return '<ellipse cx="160" cy="272" rx="108" ry="238" fill="#3fd8e8" opacity=".10"/>'+
        '<ellipse cx="160" cy="272" rx="86" ry="222" fill="#b79cff" opacity=".10"/>'+
        '<g fill="none" stroke-linecap="round">'+
        '<path d="M66 470 C50 380 78 300 62 210 C52 152 70 100 92 62" stroke="#3fd8e8" stroke-width="3.5" opacity=".75"/>'+
        '<path d="M254 470 C270 380 242 300 258 210 C268 152 250 100 228 62" stroke="#b79cff" stroke-width="3.5" opacity=".75"/>'+
        '<path d="M86 486 C76 410 94 340 84 262" stroke="#5ee6b0" stroke-width="2.5" opacity=".6"/>'+
        '<path d="M234 486 C244 410 226 340 236 262" stroke="#ff9a7a" stroke-width="2.5" opacity=".6"/></g>'+
        '<g fill="#bdf3fa">'+[[70,180],[250,150],[58,330],[264,310],[92,70],[228,52]].map(function(p){return '<circle cx="'+p[0]+'" cy="'+p[1]+'" r="3"/>';}).join('')+'</g>';
    }
    return effectExtraSVG(item);
  }

  /* ---------- body geometry ----------
     Figure stands 34..506 in a 320x540 box. Head 34..98 (64 units) against
     a 472-unit figure is about 1:7.4, an adult ratio. Chin 98, shoulders
     122, waist 212, crotch 264, knees 370, ankles 476. */

  /* One arm, viewer-left coordinates; the right arm is the same path flipped.
     Slight bend at the elbow, wrist at hip level, hand to mid-thigh. */
  var ARM_PATH =
    'M116 118 '+
    'C102 120 93 132 89 150 '+          /* deltoid */
    'C86 172 84 192 85 206 '+           /* outer upper arm to elbow */
    'C86 230 89 250 92 267 '+           /* outer forearm */
    'L105 269 '+                         /* wrist */
    'C103 247 102 226 103 209 '+        /* inner forearm */
    'C107 187 113 164 121 146 '+        /* inner upper arm */
    'C125 134 125 123 116 118 Z';
  var HAND_PATH =
    'M92 265 '+
    'C90 277 90 289 92 298 '+
    'C94 304 99 306 103 304 '+
    'C107 302 108 297 108 290 '+
    'C108 285 109 280 110 276 '+        /* thumb side */
    'C112 282 113 285 115 285 '+
    'C117 285 116 277 112 270 '+
    'C109 265 104 263 100 263 Z';

  var ARM_R =
    'M204 118 C218 120 228 132 233 150 C237 172 239 192 238 205 '+
    'C233 229 228 249 224 264 L211 261 C214 240 217 221 218 207 '+
    'C214 184 207 162 200 146 C196 134 196 122 204 118 Z';
  var HAND_R =
    'M224 261 C227 273 228 285 226 295 C224 301 219 303 215 301 '+
    'C211 299 210 294 210 287 C210 282 209 277 208 273 '+
    'C206 279 205 282 203 282 C201 282 202 274 206 267 '+
    'C209 262 214 259 218 259 Z';
  function armSVG(side, sleeve){
    if(side==='R'){
      return '<path d="'+ARM_R+'" fill="'+SKIN.base+'"/>'+
        '<path d="M204 118 C218 120 228 132 233 150 C237 172 239 192 238 205 C233 229 228 249 224 264 L218 263 C224 216 224 156 212 121 Z" fill="'+SKIN.shade+'" opacity=".8"/>'+
        '<path d="M200 146 C207 162 214 184 218 207 C217 221 214 240 211 261 L207 260 C211 216 206 172 196 140 Z" fill="'+SKIN.light+'" opacity=".55"/>'+
        '<path d="M219 208 C226 210 233 209 238 205" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.6" opacity=".55"/>' +
        /* deltoid cap, triceps in shade, biceps and forearm extensors
           catching the light, tendons at the wrist */
        '<path d="M208 122 C220 126 229 138 232 154 C224 142 216 132 208 128 Z" fill="'+SKIN.hi+'" opacity=".35"/>' +
        '<path d="M232 156 C235 176 236 192 235 204 C230 188 228 172 229 158 Z" fill="'+SKIN.deep+'" opacity=".38"/>' +
        '<path d="M206 150 C212 168 216 186 217 202 C211 186 207 168 206 150 Z" fill="'+SKIN.hi+'" opacity=".30"/>' +
        '<path d="M224 214 C228 230 227 246 223 260 C226 244 226 228 224 214 Z" fill="'+SKIN.deep+'" opacity=".30"/>' +
        '<path d="M215 216 C218 232 217 246 214 258" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".35"/>' +
        '<path d="'+HAND_R+'" fill="'+SKIN.base+'"/>'+
        '<g stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".6" fill="none">'+
        '<path d="M214 283 V297"/><path d="M219 284 V299"/><path d="M223 283 V296"/></g>';
    }
    var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
    var s = '<g'+t+'>';
    /* skin arm + hand */
    s += '<path d="'+ARM_PATH+'" fill="'+SKIN.base+'"/>'+
      '<path d="M116 118 C102 120 93 132 89 150 C86 172 84 192 85 206 C86 230 89 250 92 267 L98 268 C93 218 94 156 106 121 Z" fill="'+SKIN.light+'" opacity=".75"/>'+
      '<path d="M121 146 C113 164 107 187 103 209 C102 226 103 247 105 269 L101 269 C98 222 103 172 114 138 Z" fill="'+SKIN.shade+'" opacity=".8"/>'+
      '<path d="M86 205 C92 209 98 210 103 209" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.6" opacity=".55"/>' +
      '<path d="M112 122 C101 126 93 138 90 154 C98 142 105 132 112 128 Z" fill="'+SKIN.hi+'" opacity=".40"/>' +
      '<path d="M89 156 C86 176 85 192 86 204 C91 188 93 172 92 158 Z" fill="'+SKIN.deep+'" opacity=".30"/>' +
      '<path d="M114 150 C109 168 105 186 104 202 C110 186 113 168 114 150 Z" fill="'+SKIN.hi+'" opacity=".25"/>' +
      '<path d="M95 214 C92 232 93 250 96 264 C92 248 92 230 95 214 Z" fill="'+SKIN.hi+'" opacity=".32"/>' +
      '<path d="M103 218 C101 234 101 250 103 262" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".35"/>' +
      '<path d="'+HAND_PATH+'" fill="'+SKIN.base+'"/>'+
      '<path d="M92 265 C90 277 90 289 92 298 C93 302 95 304 98 305 C95 292 95 279 97 265 Z" fill="'+SKIN.light+'" opacity=".7"/>'+
      '<g stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".6" fill="none">'+
      '<path d="M97 286 V300"/><path d="M102 287 V302"/><path d="M106 286 V298"/></g>';
    if(sleeve) s += sleeve;
    return s+'</g>';
  }

  function sleeveSVG(top, side){
    if(side==='R' && top.style!=='tee'){
      var d=sleeveColors(top), r='';
      r += '<path d="M192 110 C214 112 232 126 239 148 C244 170 245 194 243 208 C238 234 232 254 228 268 L208 264 C212 240 215 220 214 207 C210 182 202 156 193 138 C189 128 188 117 192 110 Z" fill="'+d.main+'"/>';
      r += '<path d="M192 110 C214 112 232 126 239 148 C243 170 244 194 243 208 C238 234 232 254 228 268 L221 267 C229 212 228 148 210 115 Z" fill="'+d.dark+'" opacity=".55"/>';
      r += '<g fill="none" stroke="'+d.dark+'" stroke-width="1.8" opacity=".8"><path d="M216 201 C226 205 235 204 242 200"/><path d="M214 217 C224 221 233 220 240 216"/></g>';
      if(d.style==='jacket'){
        r += '<path d="M232 130 C240 172 239 222 231 266" fill="none" stroke="'+d.accent+'" stroke-width="5"/>'+
             '<path d="M224 124 C232 168 231 220 224 265" fill="none" stroke="#f3f5ff" stroke-width="2.4" opacity=".9"/>';
      }
      if(d.style==='long'||d.style==='compression'){
        r += '<path d="M206 166 C218 170 231 168 240 162" fill="none" stroke="'+d.accent+'" stroke-width="2.4" opacity=".85"/>';
      }
      r += sleevePattern(d,'R');
      r += '<path d="M211 250 L231 254 L228 268 L208 264 Z" fill="'+d.dark+'"/>';
      return r;
    }
    var c=sleeveColors(top), style=top.style;
    if(style==='tee'||style==='polo') return '';   /* short sleeves are part of the torso silhouette */
    /* long sleeve: follows the arm, a little looser for hoodies and jackets */
    var s = '<path d="M126 112 C104 114 90 128 86 150 C83 172 83 192 85 206 '+
      'C86 230 90 252 93 '+(268)+ ' L112 270 C110 246 109 224 111 206 '+
      'C114 184 120 158 127 140 C130 130 130 120 126 112 Z" fill="'+c.main+'"/>';
    s += '<path d="M128 110 C106 112 90 126 84 148 C81 170 80 192 81 207 C82 232 86 253 89 268 L96 269 C89 212 90 148 108 115 Z" fill="'+c.light+'" opacity=".65"/>';
    s += '<path d="M128 138 C119 156 112 183 108 207 C106 224 107 246 109 270 L102 270 C99 218 105 164 118 124 Z" fill="'+c.dark+'" opacity=".7"/>';
    /* elbow creases */
    s += '<g fill="none" stroke="'+c.dark+'" stroke-width="1.8" opacity=".8">'+
      '<path d="M84 199 C92 204 100 205 107 203"/><path d="M85 215 C93 219 100 220 107 218"/></g>';
    if(style==='jacket'){
      s += '<path d="M90 130 C83 170 83 220 88 266" fill="none" stroke="'+c.accent+'" stroke-width="5"/>'+
           '<path d="M98 124 C91 168 91 220 95 267" fill="none" stroke="#f3f5ff" stroke-width="2.4" opacity=".9"/>';
    }
    if(style==='long'||style==='compression'){
      s += '<path d="M84 162 C93 168 106 170 117 166" fill="none" stroke="'+c.accent+'" stroke-width="2.4" opacity=".85"/>';
    }
    s += sleevePattern(c,'L');
    /* cuff */
    s += '<path d="M88 254 L109 256 L109 270 L89 268 Z" fill="'+c.dark+'"/>'+
         '<g stroke="'+c.main+'" stroke-width="1.4" opacity=".7"><path d="M98 255 V269"/><path d="M103 255 V270"/><path d="M108 256 V270"/></g>';
    return s;
  }

  function torsoSVG(top){
    var c=top, style=top.style;
    var hem = style==='hoodie' ? 252 : 248;
    var body = (style==='tee'||style==='polo')
      ? 'M144 103 C131 106 117 112 107 121 '+
        'C96 128 88 140 86 154 C85 162 85 169 87 176 L115 186 '+
        'C117 174 119 163 122 154 C120 184 121 218 120 '+hem+' '+
        'L200 '+hem+' C199 218 200 184 198 154 '+
        'C201 163 203 174 206 187 L237 178 C239 170 239 162 238 153 '+
        'C235 139 226 127 213 121 C203 112 189 106 176 103 '+
        'C171 112 149 112 144 103 Z'
      : 'M144 103 C130 106 115 113 106 124 '+
        'C112 148 117 176 120 204 C122 220 121 234 120 '+hem+' '+
        'L200 '+hem+' C199 234 198 220 200 204 C203 176 208 148 214 124 '+
        'C205 113 190 106 176 103 '+
        'C171 112 149 112 144 103 Z';
    var s='';
    if(style==='hoodie'||style==='windbreaker'){
      /* hood resting behind the neck and shoulders */
      s += '<path d="M126 128 C118 102 132 84 160 84 C188 84 202 102 194 128 C186 116 174 110 160 110 C146 110 134 116 126 128 Z" fill="'+c.dark+'"/>'+
           '<path d="M132 122 C128 102 140 90 160 90 C180 90 192 102 188 122 C180 112 171 108 160 108 C149 108 140 112 132 122 Z" fill="'+c.main+'"/>';
    }
    s += '<path d="'+body+'" fill="'+c.main+'"/>';
    var tu = ++svgUid;
    if(c.pattern){
      s += '<clipPath id="to'+tu+'"><path d="'+body+'"/></clipPath>'+
        '<g clip-path="url(#to'+tu+')">'+torsoPattern(c,tu)+'</g>';
    }
    if(style==='vest'){
      /* long sleeve underneath, then two zip vest panels over it */
      s += '<path d="'+body+'" fill="'+c.under+'"/>'+
        '<path d="M126 104 C112 110 106 124 111 144 C117 174 120 212 120 248 L161 248 L161 110 C148 102 136 100 126 104 Z" fill="'+c.main+'"/>'+
        '<path d="M194 104 C208 110 214 124 209 144 C203 174 200 212 200 248 L159 248 L159 110 C172 102 184 100 194 104 Z" fill="'+c.main+'"/>'+
        '<path d="M126 104 C112 110 106 124 111 144 C114 162 118 190 120 248 L132 248 C128 196 126 146 134 108 Z" fill="'+c.light+'" opacity=".7"/>';
    }
    /* light from the left, shade at the sides, soft folds */
    s += '<path d="M144 103 C130 106 116 113 107 123 C113 150 118 180 120 210 C121 224 120 236 120 '+hem+' L136 '+hem+' C132 198 132 148 141 108 Z" fill="'+c.light+'" opacity=".38"/>';
    s += '<path d="M213 123 C207 150 202 180 200 210 C199 224 200 236 200 '+hem+' L186 '+hem+' C190 200 192 150 197 112 C204 115 209 118 213 123 Z" fill="'+c.dark+'" opacity=".48"/>';
    s += '<g fill="none" stroke="'+c.dark+'" stroke-width="2" opacity=".5" stroke-linecap="round">'+
      '<path d="M127 182 C132 202 133 220 131 238"/><path d="M195 178 C191 200 190 218 192 236"/>'+
      '<path d="M140 232 C152 236 170 236 182 232" opacity=".5"/></g>';
    /* chest shape, kept subtle */
    s += '<path d="M128 158 C142 166 178 166 194 158 C186 172 136 172 128 158 Z" fill="'+c.dark+'" opacity=".28"/>';
    /* Cloth as cloth, on every top: the chest and stomach turning
       toward the light, tension folds running from each armpit to
       the waist with a lit ridge beside each shadow, the hem's own
       shadow and its stitching. */
    s += '<path d="M140 118 C150 112 170 112 180 118 C186 160 186 206 180 '+(hem-4)+' L140 '+(hem-4)+' C134 206 134 160 140 118 Z" fill="'+c.light+'" opacity=".20"/>'+
      '<g fill="'+c.dark+'"><path d="M122 156 C128 186 130 216 128 '+(hem-6)+' L122 '+(hem-6)+' C122 212 121 184 122 156 Z" opacity=".34"/>'+
      '<path d="M198 156 C192 186 190 216 192 '+(hem-6)+' L198 '+(hem-6)+' C198 212 199 184 198 156 Z" opacity=".42"/>'+
      '<path d="M136 196 C139 214 139 230 137 '+(hem-8)+' L133 '+(hem-8)+' C134 228 134 212 136 196 Z" opacity=".22"/>'+
      '<path d="M184 196 C181 214 181 230 183 '+(hem-8)+' L187 '+(hem-8)+' C186 228 186 212 184 196 Z" opacity=".25"/></g>'+
      '<g fill="none" stroke="'+c.light+'" stroke-width="1.6" opacity=".55" stroke-linecap="round">'+
      '<path d="M130 162 C135 190 136 218 134 '+(hem-10)+'"/><path d="M190 162 C185 190 184 218 186 '+(hem-10)+'"/></g>'+
      '<path d="M120 '+(hem-5)+' H200 V'+hem+' H120 Z" fill="'+c.dark+'" opacity=".38"/>'+
      '<path d="M123 '+(hem-11)+' H197" fill="none" stroke="'+c.dark+'" stroke-width="1.3" stroke-dasharray="3.4 2.6" opacity=".75"/>';

    if(style==='tee'||style==='polo'){
      s += '<path d="M87 176 L115 186 L113 193 L88 183 Z" fill="'+c.dark+'"/>'+
        '<path d="M237 178 L206 187 L208 194 L236 185 Z" fill="'+c.dark+'"/>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.2" opacity=".8">'+
        '<path d="M112 118 C106 132 104 146 106 160"/><path d="M208 118 C214 132 216 146 214 160"/></g>'+
        '<path d="M107 121 C96 128 88 140 86 154 C86 160 86 166 87 172 C92 148 100 132 114 122 Z" fill="'+c.light+'" opacity=".8"/>';
    }
    if(style==='tee'||style==='long'||style==='compression'||style==='crew'){
      /* ribbed crew collar */
      s += '<path d="M142 101 C148 114 172 114 178 101 C176 121 144 121 142 101 Z" fill="'+c.dark+'"/>'+
           '<path d="M145 104 C151 113 169 113 175 104" fill="none" stroke="'+c.accent+'" stroke-width="2.2"/>';
      if(c.graphic==='pulse'){
        s += '<path d="M132 186 H148 l5-12 8 24 5-12 h22" fill="none" stroke="'+c.accent+'" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>';
      } else if(c.graphic==='bar'){
        s += '<g fill="'+c.accent+'"><rect x="136" y="182" width="48" height="4.5" rx="2"/>'+
          '<rect x="130" y="172" width="6" height="24" rx="3"/><rect x="138" y="176" width="5" height="16" rx="2"/>'+
          '<rect x="184" y="172" width="6" height="24" rx="3"/><rect x="177" y="176" width="5" height="16" rx="2"/></g>';
      } else if(c.graphic==='ring'){
        s += '<circle cx="160" cy="186" r="15" fill="none" stroke="'+c.accent+'" stroke-width="3.4"/>'+
             '<circle cx="160" cy="186" r="8" fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".65"/>';
      }
      if(style==='long'||style==='compression'){
        s += '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".8">'+
          '<path d="M126 132 C138 142 144 158 146 178"/><path d="M194 132 C182 142 176 158 174 178"/></g>';
      }
      s += '<path d="M120 '+(hem-7)+' H200" stroke="'+c.dark+'" stroke-width="2.4" opacity=".8"/>';
    }
    if(style==='hoodie'){
      s += '<path d="M140 104 C146 120 174 120 180 104 C178 128 142 128 140 104 Z" fill="'+c.dark+'"/>'+
        /* drawstrings */
        '<g stroke="#e9edff" stroke-width="2.6" stroke-linecap="round" fill="none">'+
        '<path d="M151 118 C149 132 149 142 151 152"/><path d="M169 118 C171 132 171 142 169 152"/></g>'+
        '<circle cx="151" cy="155" r="3" fill="'+c.accent+'"/><circle cx="169" cy="155" r="3" fill="'+c.accent+'"/>'+
        /* kangaroo pocket */
        '<path d="M132 252 L140 210 H180 L188 252 Z" fill="'+c.main+'"/>'+
        '<path d="M132 252 L140 210 H180 L188 252" fill="none" stroke="'+c.dark+'" stroke-width="2.6"/>'+
        '<path d="M140 210 L152 226 M180 210 L168 226" stroke="'+c.dark+'" stroke-width="2.6" fill="none"/>'+
        '<path d="M120 240 H200 V252 H120 Z" fill="'+c.dark+'" opacity=".85"/>';
    }
    if(style==='zip'){
      s += '<path d="M142 100 H178 L176 122 H144 Z" fill="'+c.dark+'"/>'+
        '<path d="M160 104 V164" stroke="#dfe6ff" stroke-width="3"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.4">'+[112,120,128,136,144,152].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="158" width="8" height="13" rx="3" fill="#dfe6ff"/>'+
        '<path d="M120 200 C146 190 176 190 200 200 L200 214 C176 204 146 204 121 214 Z" fill="'+c.accent+'" opacity=".9"/>'+
        '<circle cx="182" cy="148" r="6" fill="none" stroke="'+c.accent+'" stroke-width="2.4"/>';
    }
    if(style==='jacket'){
      s += '<path d="M140 98 H180 L178 120 H142 Z" fill="'+c.dark+'"/>'+
        '<path d="M160 102 V248" stroke="#e9edff" stroke-width="3.2"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.3" opacity=".8">'+[118,134,150,166,182,198,214,230].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="112" width="8" height="14" rx="3" fill="#e9edff"/>'+
        '<g fill="none" stroke="'+c.accent+'" stroke-width="4"><path d="M110 134 C127 124 142 120 156 120"/><path d="M210 134 C193 124 178 120 164 120"/></g>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.4"><path d="M126 212 L142 204"/><path d="M194 212 L178 204"/></g>'+
        '<path d="M120 236 H200 V248 H120 Z" fill="'+c.dark+'"/>';
    }
    if(style==='polo'){
      s += '<path d="M142 100 L160 126 L148 132 L136 108 Z" fill="'+c.dark+'"/>'+
        '<path d="M178 100 L160 126 L172 132 L184 108 Z" fill="'+c.dark+'"/>'+
        '<rect x="154" y="122" width="12" height="42" fill="'+c.dark+'" opacity=".75"/>'+
        '<g fill="#e9edff"><circle cx="160" cy="132" r="2.6"/><circle cx="160" cy="146" r="2.6"/><circle cx="160" cy="160" r="2.6"/></g>'+
        '<circle cx="186" cy="152" r="7" fill="none" stroke="'+c.accent+'" stroke-width="2.6"/>'+
        '<path d="M120 241 H200" stroke="'+c.dark+'" stroke-width="2.4"/>';
    }
    if(style==='crew'){
      s += '<path d="M150 118 L160 134 L170 118" fill="none" stroke="'+c.dark+'" stroke-width="2.6"/>'+
        '<path d="M120 232 H200 V248 H120 Z" fill="'+c.dark+'"/>'+
        '<g stroke="'+c.main+'" stroke-width="1.6">'+[130,142,154,166,178,190].map(function(x){return '<path d="M'+x+' 233 V247"/>';}).join('')+'</g>'+
        '<circle cx="160" cy="182" r="14" fill="none" stroke="'+c.accent+'" stroke-width="3"/>'+
        '<path d="M150 182 h6 l3-7 4 13 3-6 h5" fill="none" stroke="'+c.accent+'" stroke-width="2.4" stroke-linejoin="round"/>';
    }
    if(style==='vest'){
      s += '<path d="M160 108 V248" stroke="#e9edff" stroke-width="3.2"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.3">'+[124,142,160,178,196,214,232].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="114" width="8" height="14" rx="3" fill="#e9edff"/>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.8"><path d="M111 144 C108 124 114 110 126 104"/>'+
        '<path d="M209 144 C212 124 206 110 194 104"/></g>'+
        '<rect x="126" y="196" width="24" height="30" rx="4" fill="none" stroke="'+c.dark+'" stroke-width="2.6"/>'+
        '<rect x="170" y="196" width="24" height="30" rx="4" fill="none" stroke="'+c.dark+'" stroke-width="2.6"/>'+
        '<path d="M126 150 H148 M172 150 H194" stroke="'+c.accent+'" stroke-width="3.4"/>';
    }
    if(style==='windbreaker'){
      s += '<path d="M141 98 H179 L177 120 H143 Z" fill="'+c.dark+'"/>'+
        '<path d="M160 102 V248" stroke="#e9edff" stroke-width="3.2"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.3" opacity=".8">'+[120,138,156,174,192,210,228].map(function(y){return '<path d="M156 '+y+' H164"/>';}).join('')+'</g>'+
        '<rect x="156" y="112" width="8" height="14" rx="3" fill="#e9edff"/>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="2.6"><path d="M124 208 L142 198"/><path d="M196 208 L178 198"/></g>'+
        '<path d="M120 236 H200 V248 H120 Z" fill="'+c.dark+'"/>';
    }
    return s;
  }

  function legsSVG(bottom){
    var c=bottom, style=bottom.style;
    /* hip block */
    var s = '<path d="M119 226 H201 C203 246 201 262 196 274 L124 274 C119 262 117 246 119 226 Z" fill="'+c.main+'"/>';
    function leg(side){
      var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
      var g='<g'+t+'>';
      if(style==='shorts'){
        /* leggings underneath, shorts over the thigh */
        g += '<path d="M121 250 C115 300 111 340 110 372 C108 410 108 444 109 476 L133 476 C134 440 136 406 139 374 C143 332 150 292 158 264 L158 250 Z" fill="#1c2138"/>';
        g += '<path d="M121 250 C115 300 111 340 110 372 C108 410 108 444 109 476 L117 476 C114 400 117 320 128 252 Z" fill="#2a3152" opacity=".8"/>';
        g += '<path d="M117 232 C112 272 109 306 110 338 L147 342 C150 312 154 284 159 262 L159 232 Z" fill="'+c.main+'"/>';
        g += '<path d="M117 232 C112 272 109 306 110 338 L121 339 C119 300 122 264 128 234 Z" fill="'+c.light+'" opacity=".7"/>';
        if(c.pattern==='colorblock'){
          g += '<path d="M110 302 L153 306 L147 342 L110 338 Z" fill="'+c.panel+'"/>'+
            '<path d="M110 302 L153 306" stroke="'+c.accent+'" stroke-width="4"/>';
        }
        g += '<path d="M110 328 L147 332 L147 342 L110 338 Z" fill="'+c.dark+'"/>';
        g += '<path d="M114 240 C110 278 108 308 109 336" fill="none" stroke="'+c.accent+'" stroke-width="4"/>';
        g += '<path d="M122 258 L140 249" stroke="'+c.dark+'" stroke-width="2.4" fill="none"/>';
        return g+'</g>';
      }
      var wide = style==='wide' ? 9 : style==='track' ? 4 : style==='cargo' ? 3 : style==='compression' ? -1 : 0;
      g += '<path d="M'+(121-wide)+' 238 C117 290 113 332 '+(112-wide)+' 370 '+
        'C111 408 111 444 '+(112-(style==='track'?2:0))+' 478 L138 478 '+
        'C139 442 141 406 143 372 C146 330 152 290 159 262 L159 238 Z" fill="'+c.main+'"/>';
      if(c.pattern){
        var lu = ++svgUid;
        var legClip = 'M'+(121-wide)+' 238 C117 290 113 332 '+(112-wide)+' 370 '+
          'C111 408 111 444 '+(112-(style==='track'?2:0))+' 478 L138 478 '+
          'C139 442 141 406 143 372 C146 330 152 290 159 262 L159 238 Z';
        g += '<clipPath id="lg'+lu+'"><path d="'+legClip+'"/></clipPath>'+
          '<g clip-path="url(#lg'+lu+')">'+legPattern(c,lu)+'</g>';
      }
      g += '<path d="M'+(120-wide)+' 238 C113 282 108 326 '+(108-wide)+' 368 C106 404 106 442 107 478 L116 478 C112 396 114 310 127 240 Z" fill="'+c.light+'" opacity=".6"/>';
      g += '<path d="M159 262 C151 290 144 330 140 372 C137 406 135 442 134 478 L127 478 C128 400 135 318 152 258 Z" fill="'+c.dark+'" opacity=".8"/>';
      /* knee + fabric folds */
      g += '<g fill="none" stroke="'+c.dark+'" stroke-width="2" opacity=".7" stroke-linecap="round">'+
        '<path d="M111 364 C119 370 131 370 139 365"/><path d="M113 300 C122 306 134 306 144 301" opacity=".5"/>'+
        '<path d="M109 424 C117 429 127 429 134 425" opacity=".5"/></g>';
      /* Quadriceps and calf turning in the light, the hollow behind
         the knee, creases where the cloth stacks at the ankle, and
         the outseam's stitching. */
      g += '<path d="M122 262 C118 300 116 336 117 366 C122 336 126 300 130 268 Z" fill="'+c.light+'" opacity=".34"/>'+
        '<path d="M118 384 C116 414 116 442 118 466 C122 440 124 412 125 388 Z" fill="'+c.light+'" opacity=".25"/>'+
        '<path d="M112 372 C120 378 132 378 140 373 C134 384 118 384 112 372 Z" fill="'+c.dark+'" opacity=".38"/>'+
        '<g fill="none" stroke="'+c.dark+'" stroke-width="1.7" opacity=".6" stroke-linecap="round">'+
        '<path d="M110 442 C118 447 128 447 135 443"/><path d="M126 300 C130 326 131 346 130 362" opacity=".6"/></g>'+
        '<path d="M'+(119-wide)+' 248 C115 320 114 400 115 470" fill="none" stroke="'+c.dark+'" stroke-width="1.2" stroke-dasharray="3.4 2.6" opacity=".7"/>';
      /* pocket */
      g += '<path d="M121 256 L140 247" stroke="'+c.dark+'" stroke-width="2.6" fill="none"/>';
      if(style==='track' && !c.pattern){
        g += '<path d="M114 240 C108 320 105 400 106 476" fill="none" stroke="'+c.accent+'" stroke-width="5"/>'+
             '<path d="M122 240 C116 320 113 400 114 476" fill="none" stroke="#f3f5ff" stroke-width="2.2" opacity=".85"/>';
      }
      if(style==='cargo'){
        g += '<rect x="105" y="316" width="32" height="40" rx="5" fill="'+c.main+'" stroke="'+c.dark+'" stroke-width="2.4"/>'+
             '<path d="M105 329 H137" stroke="'+c.dark+'" stroke-width="2.4"/>'+
             '<circle cx="121" cy="335" r="2.6" fill="'+c.accent+'"/>';
      }
      if(style==='tech' && !c.pattern){
        g += '<g fill="none" stroke="'+c.accent+'" stroke-width="2.2" opacity=".85">'+
          '<path d="M109 340 C120 348 133 348 142 342"/><path d="M107 446 L134 446"/></g>'+
          '<rect x="128" y="262" width="5" height="26" rx="2.5" fill="'+c.dark+'"/>';
      }
      if(style==='wide'){
        g += '<path d="M100 458 H140 L139 478 H102 Z" fill="'+c.dark+'"/>'+
             '<path d="M104 300 C112 340 112 400 106 456" fill="none" stroke="'+c.dark+'" stroke-width="2.4" opacity=".7"/>';
      }
      if(style==='joggers'||style==='cargo'||style==='tech'){
        g += '<path d="M106 458 H135 L134 478 H107 Z" fill="'+c.dark+'"/>'+
             '<g stroke="'+c.main+'" stroke-width="1.5" opacity=".8">'+[112,117,122,127].map(function(x){return '<path d="M'+x+' 459 V477"/>';}).join('')+'</g>';
      }
      return g+'</g>';
    }
    s += leg('L') + leg('R');
    /* waistband + drawcord, mostly under the top hem */
    s += '<path d="M120 226 H200 V240 H120 Z" fill="'+c.dark+'"/>';
    if(style!=='tech'){
      s += '<g stroke="#e9edff" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".9">'+
        '<path d="M154 240 C152 250 152 256 154 262"/><path d="M166 240 C168 250 168 256 166 262"/></g>';
    }
    s += '<path d="M160 240 V264" stroke="'+c.dark+'" stroke-width="2.2" opacity=".8"/>';
    return s;
  }

  function shoeSVG(shoes, side){
    var c=shoes, k=c.style||'trainer', panel=c.panel||c.dark;
    var t = side==='R' ? ' transform="translate(320 0) scale(-1 1)"' : '';
    var u = ++svgUid;
    var top = k==='hightop' ? 448 : k==='chunky' ? 468 : 473;
    var s = '<g'+t+'><g transform="translate(-5 0) rotate(-3 125 490)">';
    var upper = 'M108 502 C105 '+(top+16)+' 108 '+(top+6)+' 114 '+top+' L136 '+top+
      ' C142 '+(top+6)+' 144 '+(top+18)+' 142 502 Z';
    if(c.pattern==='gradient'){
      s += '<defs><linearGradient id="sh'+u+'" x1="0" y1="0" x2="1" y2="1">'+
        '<stop offset="0" stop-color="'+c.light+'"/><stop offset=".55" stop-color="'+panel+'"/>'+
        '<stop offset="1" stop-color="'+c.accent+'"/></linearGradient></defs>';
    }
    s += '<path d="'+upper+'" fill="'+(c.pattern==='gradient'?'url(#sh'+u+')':c.main)+'"/>';
    s += '<clipPath id="shc'+u+'"><path d="'+upper+'"/></clipPath><g clip-path="url(#shc'+u+')">';
    s += '<path d="M108 502 C105 '+(top+16)+' 108 '+(top+6)+' 114 '+top+' L121 '+top+
      ' C116 '+(top+10)+' 114 492 115 502 Z" fill="'+c.light+'" opacity=".85"/>';
    s += '<path d="M136 '+top+' C142 '+(top+6)+' 144 '+(top+18)+' 142 502 L134 502 C135 492 135 '+(top+10)+' 132 '+top+' Z" fill="'+c.dark+'" opacity=".75"/>';
    if(k==='knit'){
      var knit='';
      for(var y=top+6;y<502;y+=5) knit+='<path d="M104 '+y+' C116 '+(y-4)+' 134 '+(y+4)+' 148 '+y+'"/>';
      s += '<g fill="none" stroke="'+(c.pattern==='prism'?c.accent:c.dark)+'" stroke-width="1.7" opacity=".75">'+knit+'</g>';
    }
    if(c.pattern==='prism' && k!=='knit'){
      s += '<path d="M104 502 L125 '+top+' L132 502 Z" fill="'+panel+'"/>'+
           '<path d="M125 '+top+' L148 502 L132 502 Z" fill="'+(c.accent2||c.accent)+'"/>';
    }
    if(c.pattern==='retro'){
      s += '<rect x="102" y="'+(top+18)+'" width="48" height="8" fill="'+panel+'"/>'+
           '<rect x="102" y="'+(top+28)+'" width="48" height="5" fill="'+c.accent+'"/>';
    }
    if(c.pattern==='reflective'){
      s += '<rect x="102" y="482" width="48" height="7" fill="'+c.accent+'"/>'+
           '<rect x="102" y="493" width="48" height="4" fill="'+panel+'"/>';
    }
    if(c.pattern==='circuit'){
      s += '<g fill="none" stroke="'+c.accent+'" stroke-width="1.8"><path d="M112 498 V484 H126 V476"/>'+
           '<path d="M138 498 V488 H128"/></g><circle cx="126" cy="476" r="2.6" fill="'+panel+'"/>';
    }
    if(k==='court'||k==='trail'){
      s += '<path d="M104 490 C116 484 136 484 148 490 L148 504 H104 Z" fill="'+panel+'"/>'+
           '<path d="M104 490 C116 484 136 484 148 490" fill="none" stroke="'+c.accent+'" stroke-width="2.6"/>';
    }
    /* engineered mesh, the toe-box seam and a heel counter */
    var mesh='';
    for(var my=top+8;my<500;my+=6) for(var mx=110+((my/6)%2)*3;mx<144;mx+=6)
      mesh+='<circle cx="'+mx+'" cy="'+my+'" r="1"/>';
    s += '<g fill="'+c.dark+'" opacity=".35">'+mesh+'</g>'+
      '<path d="M104 492 C116 485 136 485 148 492" fill="none" stroke="'+c.dark+'" stroke-width="1.6" stroke-dasharray="3 2.4" opacity=".8"/>'+
      '<path d="M136 '+(top+4)+' C142 '+(top+14)+' 143 486 141 502 L134 502 C136 484 136 '+(top+20)+' 133 '+(top+6)+' Z" fill="'+c.dark+'" opacity=".45"/>';
    s += '</g>';
    s += '<ellipse cx="125" cy="'+(top+1)+'" rx="11" ry="4.5" fill="'+c.dark+'"/>'+
      '<ellipse cx="125" cy="'+(top+1)+'" rx="8" ry="3" fill="#141926"/>';
    if(k==='hightop'){
      s += '<path d="M107 464 C118 460 134 460 143 464 L143 476 C132 472 118 472 107 476 Z" fill="'+panel+'"/>'+
           '<rect x="119" y="462" width="13" height="12" rx="3" fill="#22283f"/>'+
           '<rect x="123" y="465" width="5" height="6" fill="'+c.accent+'"/>';
    }
    if(k==='slipon'){
      s += '<path d="M112 478 C120 472 132 472 139 478" fill="none" stroke="'+c.accent+'" stroke-width="4"/>'+
           '<rect x="121" y="458" width="7" height="16" rx="3.5" fill="'+c.accent+'"/>';
    } else {
      var ly = k==='hightop' ? 480 : top+6;
      s += '<path d="M117 '+(ly-3)+' L133 '+(ly-3)+' L130 '+(ly+13)+' H120 Z" fill="'+c.dark+'" opacity=".5"/>'+
        '<g stroke="#f3f5ff" stroke-width="2.6" stroke-linecap="round">'+
        '<path d="M118 '+ly+' H132"/><path d="M119 '+(ly+5)+' H131"/><path d="M120 '+(ly+10)+' H130"/></g>'+
        '<g fill="#2a3040">'+[0,5,10].map(function(dy,i){
          return '<circle cx="'+(117+i)+'" cy="'+(ly+dy)+'" r="1.5"/><circle cx="'+(133-i)+'" cy="'+(ly+dy)+'" r="1.5"/>';}).join('')+'</g>';
    }
    s += '<path d="M109 494 C118 489 134 489 142 494" fill="none" stroke="'+c.accent+'" stroke-width="3.2"/>';
    if(k==='racer'){
      s += '<path d="M102 500 C116 492 136 492 148 499 C150 506 144 512 132 513 L114 513 C104 512 100 507 102 500 Z" fill="#eef1ff"/>'+
           '<path d="M104 506 C120 500 138 501 148 505" fill="none" stroke="'+panel+'" stroke-width="4.4"/>'+
           '<path d="M106 510 H144" stroke="'+c.accent+'" stroke-width="2.6"/>';
    } else if(k==='chunky'){
      s += '<path d="M100 496 H150 C154 496 156 502 153 508 C150 514 142 515 132 515 H114 C104 515 98 510 100 496 Z" fill="#eef1ff"/>'+
           '<path d="M100 504 C116 498 136 510 154 503 L153 510 C136 516 116 506 101 511 Z" fill="'+c.accent+'"/>'+
           '<circle cx="140" cy="503" r="5" fill="'+panel+'"/>';
    } else if(k==='trail'){
      s += '<path d="M104 500 H146 C149 500 150 505 147 509 H106 C102 508 102 502 104 500 Z" fill="#22283f"/>'+
        '<g fill="#22283f">'+[108,120,132,142].map(function(x){
          return '<rect x="'+x+'" y="508" width="7" height="7" rx="2"/>'; }).join('')+'</g>'+
        '<path d="M104 504 H148" stroke="'+c.accent+'" stroke-width="2.6"/>';
    } else {
      s += '<path d="M106 500 H144 C146 500 147 502 146 505 C145 508 142 509 138 509 H112 C107 509 104 507 104 504 C104 501 105 500 106 500 Z" fill="#eef1ff"/>'+
           '<path d="M104 505 H146" stroke="'+c.accent+'" stroke-width="2.6"/>';
    }
    return s + '</g></g>';
  }


  function neckSVG(){
    return '<path d="M149 84 H171 L173 110 C180 114 186 118 190 124 L130 124 C134 118 140 114 147 110 Z" fill="'+SKIN.shade+'"/>'+
      '<path d="M151 84 H162 L161 116 L148 116 C149 105 150 94 151 84 Z" fill="'+SKIN.base+'"/>'+
      '<path d="M149 90 C155 97 165 97 171 90 L172 101 C165 107 155 107 148 101 Z" fill="'+SKIN.deep+'" opacity=".8"/>' +
      /* sternocleidomastoids running to the collarbones, trapezius
         falling away to each shoulder */
      '<g fill="none" stroke="'+SKIN.deep+'" stroke-width="2" opacity=".38" stroke-linecap="round">' +
      '<path d="M150 94 C152 104 155 112 158 118"/><path d="M170 94 C168 104 165 112 162 118"/></g>' +
      '<path d="M147 108 C140 112 134 118 130 124 L146 124 C145 118 146 112 147 108 Z" fill="'+SKIN.deep+'" opacity=".30"/>' +
      '<path d="M173 108 C180 112 186 118 190 124 L174 124 C175 118 174 112 173 108 Z" fill="'+SKIN.deep+'" opacity=".42"/>';
  }
  /* Hair and hijab, in two layers: what falls behind the face and over
     the shoulders, then what frames the face. The face itself never
     changes with body or hair: no makeup, no different features, just
     the same person with the traits they picked. Long hair and braids
     are side panels with the centre left open, so the collar, a zip,
     or a hoodie drawstring stays visible instead of a solid slab over
     the chest. A hijab does cover the neck and shoulders, because
     that is what it is, and hats and headphones still sit over it. */
  function hairBackSVG(style, c){
    if(style==='long'){
      var panel=function(m){   // m mirrors x about 160
        var x=function(v){ return m ? 320-v : v; };
        return '<path d="M'+x(160)+' 27 C'+x(137)+' 27 '+x(127)+' 44 '+x(128)+' 74 '+
          'C'+x(129)+' 108 '+x(125)+' 148 '+x(118)+' 186 C'+x(126)+' 194 '+x(138)+' 195 '+x(144)+' 188 '+
          'C'+x(141)+' 150 '+x(142)+' 110 '+x(145)+' 78 C'+x(148)+' 54 '+x(152)+' 38 '+x(160)+' 27 Z" fill="'+c.main+'"/>'+
          '<g fill="none" stroke="'+c.line+'" stroke-width="2.2" opacity=".85" stroke-linecap="round">'+
          '<path d="M'+x(134)+' 62 C'+x(133)+' 104 '+x(131)+' 146 '+x(126)+' 184"/>'+
          '<path d="M'+x(141)+' 56 C'+x(139)+' 100 '+x(138)+' 144 '+x(135)+' 188"/></g>'+
          '<path d="M'+x(130)+' 50 C'+x(129)+' 92 '+x(127)+' 138 '+x(122)+' 178" fill="none" stroke="'+c.hi+'" stroke-width="3" opacity=".7" stroke-linecap="round"/>';
      };
      return panel(false)+panel(true);
    }
    if(style==='braids'){
      var s='';
      /* Three braids a side: a thick strand, then the woven segments
         as a dashed lighter pass over the same path. */
      [[136,119,170],[142,132,184],[148,144,176],[184,201,170],[178,188,184],[172,176,176]]
      .forEach(function(b){
        var d='M'+b[0]+' 58 C'+b[0]+' 96 '+b[1]+' 128 '+b[1]+' '+b[2];
        s += '<path d="'+d+'" fill="none" stroke="'+c.main+'" stroke-width="9" stroke-linecap="round"/>'+
             '<path d="'+d+'" fill="none" stroke="'+c.hi+'" stroke-width="9" stroke-linecap="butt" stroke-dasharray="3 8" opacity=".5"/>'+
             '<path d="'+d+'" fill="none" stroke="'+c.line+'" stroke-width="2" stroke-dasharray="2 9" opacity=".8"/>';
      });
      return s;
    }
    if(style==='hijab'){
      return '<path d="M160 24 C134 24 124 46 126 78 C127 104 122 132 114 154 '+
          'C128 174 144 182 160 184 C176 182 192 174 206 154 C198 132 193 104 194 78 '+
          'C196 46 186 24 160 24 Z" fill="'+c.main+'"/>'+
        '<path d="M160 24 C140 24 130 40 129 70 C128 104 124 132 118 152 C126 164 136 172 146 177 '+
          'C136 132 134 66 146 30 C150 26 155 24 160 24 Z" fill="'+c.hi+'" opacity=".55"/>'+
        '<path d="M194 78 C193 104 198 132 206 154 C198 168 186 178 174 182 '+
          'C184 136 186 72 178 32 C188 40 195 56 194 78 Z" fill="'+c.line+'" opacity=".6"/>'+
        '<g fill="none" stroke="'+c.line+'" stroke-width="2.2" opacity=".75" stroke-linecap="round">'+
        '<path d="M138 118 C136 140 138 158 144 174"/><path d="M182 118 C184 140 182 158 176 174"/>'+
        '<path d="M160 126 C160 146 160 164 160 180"/></g>';
    }
    return '';
  }
  function hairFrontSVG(style, c){
    if(style==='bald'){
      return '<path d="M142 46 C147 37 155 33 163 33 C154 36 147 41 144 50 Z" fill="'+SKIN.hi+'" opacity=".8"/>';
    }
    if(style==='fade'){
      return '<path d="M135 70 C134 58 136 50 140 44 L146 48 C142 55 141 62 141 70 Z" fill="'+c.main+'" opacity=".42"/>'+
        '<path d="M185 70 C186 58 184 50 180 44 L174 48 C178 55 179 62 179 70 Z" fill="'+c.main+'" opacity=".42"/>'+
        '<path d="M136 56 C134 37 145 26 160 26 C175 26 186 37 184 56 '+
          'C181 47 172 43 160 43 C148 43 139 47 136 56 Z" fill="'+c.main+'"/>'+
        '<path d="M141 41 C147 32 155 29 163 29 C153 32 146 37 142 45 Z" fill="'+c.hi+'" opacity=".9"/>'+
        '<g stroke="'+c.line+'" stroke-width="1.3" opacity=".8" fill="none">'+
        '<path d="M147 35 C153 31 161 30 169 31"/><path d="M144 41 C152 36 164 35 174 37"/></g>';
    }
    if(style==='curly'){
      var s='';
      [[136,64,8],[138,50,10],[144,37,11],[156,30,12],[169,30,12],[180,38,11],
       [185,51,10],[185,65,8],[148,45,10],[161,41,11],[173,45,10]].forEach(function(q){
        s += '<circle cx="'+q[0]+'" cy="'+q[1]+'" r="'+q[2]+'" fill="'+c.main+'"/>';
      });
      s += '<g fill="none" stroke="'+c.hi+'" stroke-width="2.2" opacity=".85" stroke-linecap="round">';
      [[144,37],[156,30],[169,30],[180,38],[148,45],[173,45],[138,50],[185,51]].forEach(function(q){
        s += '<path d="M'+(q[0]-5)+' '+(q[1]+2)+' C'+(q[0]-5)+' '+(q[1]-4)+' '+(q[0]+4)+' '+(q[1]-5)+' '+(q[0]+5)+' '+(q[1]+1)+'"/>';
      });
      return s+'</g>';
    }
    if(style==='long'){
      return '<path d="M134 68 C131 40 143 26 160 26 C177 26 189 40 186 68 '+
          'C184 52 176 42 163 39 L160 50 L157 39 C144 42 136 52 134 68 Z" fill="'+c.main+'"/>'+
        '<g fill="none" stroke="'+c.hi+'" stroke-width="2.4" opacity=".8" stroke-linecap="round">'+
        '<path d="M157 36 C147 38 140 46 137 58"/><path d="M163 36 C173 38 180 46 183 58"/></g>';
    }
    if(style==='braids'){
      return '<path d="M134 66 C132 40 143 27 160 27 C177 27 188 40 186 66 '+
          'C183 52 174 45 160 45 C146 45 137 52 134 66 Z" fill="'+c.main+'"/>'+
        '<g fill="none" stroke="'+c.line+'" stroke-width="2.4" opacity=".9">'+
        '<path d="M160 28 V45"/><path d="M148 30 C146 36 145 41 145 47"/>'+
        '<path d="M172 30 C174 36 175 41 175 47"/><path d="M138 38 C137 44 137 50 138 56"/>'+
        '<path d="M182 38 C183 44 183 50 182 56"/></g>'+
        '<g fill="none" stroke="'+c.hi+'" stroke-width="2" opacity=".7">'+
        '<path d="M153 29 C152 35 152 40 152 45"/><path d="M167 29 C168 35 168 40 168 45"/></g>';
    }
    if(style==='hijab'){
      /* The wrap framing the face: brow band, side bands, and the fold
         under the chin, over the drape drawn behind. */
      return '<path d="M133 66 C131 38 143 25 160 25 C177 25 189 38 187 66 '+
          'C184 47 175 37 160 37 C145 37 136 47 133 66 Z" fill="'+c.main+'"/>'+
        '<path d="M133 60 C131 80 135 96 145 106 L152 100 C144 90 141 76 142 52 Z" fill="'+c.main+'"/>'+
        '<path d="M187 60 C189 80 185 96 175 106 L168 100 C176 90 179 76 178 52 Z" fill="'+c.main+'"/>'+
        '<path d="M143 96 C150 108 170 108 177 96 C178 114 170 124 160 124 C150 124 142 114 143 96 Z" fill="'+c.main+'"/>'+
        '<g fill="none" stroke="'+c.line+'" stroke-width="2.2" opacity=".8" stroke-linecap="round">'+
        '<path d="M136 58 C140 43 148 36 160 36 C172 36 180 43 184 58"/>'+
        '<path d="M146 104 C152 114 168 114 174 104"/></g>'+
        '<path d="M138 44 C144 33 152 28 160 28 C150 31 143 38 140 50 Z" fill="'+c.hi+'" opacity=".7"/>';
    }
    /* short cropped hair with a natural hairline, as first drawn */
    return '<path d="M135 64 C133 42 144 29 160 29 C176 29 187 42 185 64 '+
         'C184 59 183 55 181 52 C177 47 169 45 160 45 C151 45 143 47 139 52 '+
         'C137 55 136 59 135 64 Z" fill="'+c.main+'"/>'+
      '<path d="M140 44 C146 35 154 32 162 32 C152 35 145 40 141 48 Z" fill="'+c.hi+'" opacity=".9"/>'+
      '<g stroke="'+c.line+'" stroke-width="1.3" opacity=".8" fill="none">'+
         '<path d="M146 38 C152 34 160 33 168 34"/><path d="M142 44 C150 39 162 38 172 40"/></g>';
  }
  /* Facial hair in the picked hair colour, drawn under the mouth so the
     lips always stay visible. Stubble is the light jaw shadow the
     athlete was first drawn with, path for path. A hijab hides every
     style and keeps the pick for any other hair. */
  function facialHairSVG(style, hair){
    if(style==='stubble'){
      return '<path d="M139 74 C141 88 146 95 152 98 C157 100 163 100 168 98 C174 95 179 88 181 74 C179 86 174 91 168 93 C163 95 157 95 152 93 C146 91 141 86 139 74 Z" fill="'+hair.beard+'" opacity=".26"/>' +
        '<path d="M150 84 C155 82 165 82 170 84 C165 87 155 87 150 84 Z" fill="'+hair.beard+'" opacity=".15"/>';
    }
    if(style==='none') return '';
    var mustache = '<path d="M146 87.5 C150 83.5 156 82.8 160 85.4 C164 82.8 170 83.5 174 87.5 '+
      'C171.5 91 165 90.6 160 88.6 C155 90.6 148.5 91 146 87.5 Z" fill="'+hair.beard+'"/>';
    if(style==='mustache') return mustache;
    if(style==='goatee'){
      return '<path d="M150 90 C149 98 152 104 160 105 C168 104 171 98 170 90 '+
        'C166 93.5 154 93.5 150 90 Z" fill="'+hair.beard+'"/>'+
        '<g fill="none" stroke="'+hair.hi+'" stroke-width="1.3" opacity=".65" stroke-linecap="round">'+
        '<path d="M155 96 C155 99 156 101 157 103"/><path d="M165 96 C165 99 164 101 163 103"/></g>'+
        mustache;
    }
    if(style==='short-beard'){
      /* A close beard following the jaw, cheeks and mouth left clear. */
      return '<path d="M138 68 C138 82 141 92 148 97.5 C154 101 166 101 172 97.5 '+
        'C179 92 182 82 182 68 C180 76 178 82 174 86 C170 90 166 91 160 91 '+
        'C154 91 150 90 146 86 C142 82 140 76 138 68 Z" fill="'+hair.beard+'"/>'+
        '<g fill="none" stroke="'+hair.hi+'" stroke-width="1.3" opacity=".55" stroke-linecap="round">'+
        '<path d="M144 84 C146 90 149 94 153 96.5"/><path d="M176 84 C174 90 171 94 167 96.5"/>'+
        '<path d="M160 93 V99"/></g>'+ mustache;
    }
    /* Full beard: sideburns, real length below the chin, strand lines. */
    return '<path d="M137 64 C136 82 139 98 147 108 C153 115 167 115 173 108 '+
      'C181 98 184 82 183 64 C181 74 178 81 173.5 85.5 C169 90 165 91 160 91 '+
      'C155 91 151 90 146.5 85.5 C142 81 139 74 137 64 Z" fill="'+hair.beard+'"/>'+
      '<g fill="none" stroke="'+hair.hi+'" stroke-width="1.5" opacity=".6" stroke-linecap="round">'+
      '<path d="M144 86 C144 96 147 104 151 109"/><path d="M152 93 C152 101 154 107 157 111"/>'+
      '<path d="M168 93 C168 101 166 107 163 111"/><path d="M176 86 C176 96 173 104 169 109"/>'+
      '<path d="M160 94 V112"/></g>'+
      '<g fill="none" stroke="'+hair.line+'" stroke-width="1.3" opacity=".8" stroke-linecap="round">'+
      '<path d="M148 90 C148 99 150 106 154 110.5"/><path d="M172 90 C172 99 170 106 166 110.5"/></g>'+
      mustache;
  }
  /* The one thing a width warp cannot say on a front view is a chest, so
     a feminine body gets two soft drape shadows where a loose top falls
     from the chest, and a defined masculine body a fainter, straighter
     pair. Shadow only, in the garment's own dark tone, scaled by the
     shape slider and gone entirely at subtle: the clothes stay the
     same modest clothes on every body. */
  function chestDrapeSVG(appearance, top){
    var a = appearance, t = Math.max(0, Math.min(1, a.shape / 50));
    if(a.body==='feminine' && a.shape > 0){
      var o = Math.round((.22 + .36 * (a.shape / 100)) * t * 100) / 100;
      return '<g fill="none" stroke="'+top.dark+'" stroke-width="3.2" opacity="'+o+'" stroke-linecap="round">'+
        '<path d="M129 158 C135 172 148 176 157 169"/><path d="M191 158 C185 172 172 176 163 169"/></g>'+
        '<g fill="none" stroke="'+top.dark+'" stroke-width="2" opacity="'+Math.round(o*.6*100)/100+'" stroke-linecap="round">'+
        '<path d="M132 178 C138 188 148 191 156 187"/><path d="M188 178 C182 188 172 191 164 187"/></g>';
    }
    if(a.body==='masculine' && a.shape > 50){
      var m = Math.round(.34 * (a.shape - 50) / 50 * 100) / 100;
      return '<g fill="none" stroke="'+top.dark+'" stroke-width="2.8" opacity="'+m+'" stroke-linecap="round">'+
        '<path d="M128 162 C138 169 150 170 158 166"/><path d="M192 162 C182 169 170 170 162 166"/></g>';
    }
    return '';
  }
  function headSVG(appearance){
    var a = appearance || DEFAULT_APPEARANCE;
    var hair = appearanceOption('hairColor', a.hairColor);
    var s = hairBackSVG(a.hairStyle, hair);
    /* neck is drawn before the top, so collars sit over it */
    /* ears, covered by a hijab */
    if(a.hairStyle !== 'hijab'){
      s += '<ellipse cx="136" cy="72" rx="4.2" ry="7.5" fill="'+SKIN.shade+'"/><ellipse cx="184" cy="72" rx="4.2" ry="7.5" fill="'+SKIN.shade+'"/>'+
           '<ellipse cx="136" cy="72" rx="2.2" ry="4.5" fill="'+SKIN.deep+'" opacity=".7"/><ellipse cx="184" cy="72" rx="2.2" ry="4.5" fill="'+SKIN.deep+'" opacity=".7"/>';
    }
    /* face */
    s += '<path d="M160 34 C177 34 185 47 184 63 C183 78 179 90 170 96 C165 99 155 99 150 96 C141 90 137 78 136 63 C135 47 143 34 160 34 Z" fill="'+SKIN.base+'"/>';
    s += '<path d="M160 34 C146 34 138 44 137 60 C136 76 140 90 149 97 C143 78 143 54 150 38 Z" fill="'+SKIN.light+'" opacity=".8"/>';
    s += '<path d="M184 63 C183 78 179 90 170 96 C176 78 177 56 172 40 C180 45 184 53 184 63 Z" fill="'+SKIN.shade+'" opacity=".85"/>';
    /* cheek and brow planes: temples, cheekbones, the turn of the
       jaw and a chin, all in the picked tone and kept soft enough
       that this stays the same person */
    s += '<path d="M138 52 C141 46 147 42 153 41 C147 47 143 54 141 62 C139 59 138 56 138 52 Z" fill="'+SKIN.hi+'" opacity=".38"/>'+
      '<ellipse cx="146" cy="77" rx="6" ry="4" fill="'+SKIN.hi+'" opacity=".30" transform="rotate(-18 146 77)"/>'+
      '<ellipse cx="175" cy="77" rx="5" ry="3.6" fill="'+SKIN.hi+'" opacity=".16" transform="rotate(18 175 77)"/>'+
      '<path d="M140 82 C143 90 148 95 154 97 C148 97 142 92 140 86 Z" fill="'+SKIN.deep+'" opacity=".22"/>'+
      '<path d="M180 80 C178 89 173 95 166 97 C173 98 179 92 181 85 Z" fill="'+SKIN.deep+'" opacity=".34"/>'+
      '<ellipse cx="160" cy="96.4" rx="5.4" ry="2" fill="'+SKIN.hi+'" opacity=".25"/>'+
      '<g fill="none" stroke="'+SKIN.deep+'" stroke-width="1.2" opacity=".30" stroke-linecap="round">'+
      '<path d="M143 65 C147 63 152 63 156 65"/><path d="M164 65 C168 63 173 63 177 65"/></g>';
    /* the picked facial hair, hidden under a hijab with the pick kept */
    if(a.hairStyle !== 'hijab') s += facialHairSVG(a.facialHair, hair);
    s += hairFrontSVG(a.hairStyle, hair);
    /* brows */
    s += '<g fill="none" stroke="'+hair.brow+'" stroke-width="2.7" stroke-linecap="round">'+
         '<path d="M142 63 C147 60 153 60 157 62"/><path d="M163 62 C167 60 173 60 178 63"/></g>';
    /* eyes: small, almond, dark irises */
    [149.5,170.5].forEach(function(x){
      s += '<path d="M'+(x-5.6)+' 69 C'+(x-3)+' 66.6 '+(x+3)+' 66.6 '+(x+5.6)+' 69 C'+(x+3)+' 71.2 '+(x-3)+' 71.2 '+(x-5.6)+' 69 Z" fill="#e9e2d8"/>'+
        '<circle cx="'+x+'" cy="68.8" r="2.5" fill="#241408"/><circle cx="'+x+'" cy="68.8" r="1.3" fill="#0d0703"/>'+
        '<circle cx="'+(x+1.1)+'" cy="67.7" r=".9" fill="#fff" opacity=".95"/>'+
        '<path d="M'+(x-5.6)+' 69 C'+(x-3)+' 66.6 '+(x+3)+' 66.6 '+(x+5.6)+' 69" fill="none" stroke="#241408" stroke-width="1.7"/>';
    });
    /* nose */
    s += '<path d="M160 68 C159 74 158 78 156 81 C158 84 162 84 164 81 C162 78 161 74 160 68 Z" fill="'+SKIN.shade+'" opacity=".65"/>';
    s += '<path d="M158 69 C157 74 157 78 158 81" fill="none" stroke="'+SKIN.hi+'" stroke-width="1.8" opacity=".8"/>';
    s += '<g fill="'+SKIN.deep+'"><ellipse cx="155.5" cy="82.5" rx="2" ry="1.3"/><ellipse cx="164.5" cy="82.5" rx="2" ry="1.3"/></g>';
    s += '<path d="M153 82 C156 85 164 85 167 82" fill="none" stroke="'+SKIN.deep+'" stroke-width="1.4" opacity=".6"/>';
    /* mouth: closed, relaxed */
    s += '<path d="M151 89 C155 86.8 158 87 160 88 C162 87 165 86.8 169 89 C166 93.4 154 93.4 151 89 Z" fill="'+SKIN.lip+'"/>';
    s += '<path d="M151 88.6 C156 91 164 91 169 88.6" fill="none" stroke="'+SKIN.lipLine+'" stroke-width="1.6"/>';
    s += '<path d="M155 92 C158 93.2 162 93.2 165 92" fill="none" stroke="'+SKIN.lipHi+'" stroke-width="1.6" opacity=".9"/>';
    return s;
  }

  function hatSVG(hat){
    if(!hat || hat.style==='none') return '';
    var c=hat;
    if(['headband','visor','skullcap','bucket'].indexOf(c.style)>=0) return hatExtraSVG(c);
    if(c.style==='beanie'||c.style==='pom'){
      return (c.style==='pom' ? hatExtraSVG(c) : '')+
        '<path d="M133 58 C131 34 143 22 160 22 C177 22 189 34 187 58 Z" fill="'+c.main+'"/>'+
        '<path d="M133 58 C131 34 143 22 160 22 C148 26 141 40 141 58 Z" fill="'+c.light+'" opacity=".7"/>'+
        '<g stroke="'+c.dark+'" stroke-width="1.6" opacity=".7" fill="none">'+
        [146,154,162,170,178].map(function(x){return '<path d="M'+x+' 26 C'+(x-2)+' 36 '+(x-2)+' 46 '+x+' 56"/>';}).join('')+'</g>'+
        '<rect x="131" y="52" width="58" height="13" rx="6" fill="'+c.dark+'"/>'+
        '<g stroke="'+c.main+'" stroke-width="1.8">'+[139,147,155,163,171,179].map(function(x){return '<path d="M'+x+' 54 V63"/>';}).join('')+'</g>'+
        '<rect x="172" y="55" width="12" height="7" rx="2" fill="'+c.accent+'"/>';
    }
    /* cap, worn forwards: crown, panels, curved brim toward the viewer */
    var capArt = '<path d="M134 56 C132 34 144 23 160 23 C176 23 188 34 186 56 Z" fill="'+c.main+'"/>'+
      '<path d="M134 56 C132 34 144 23 160 23 C149 27 142 40 142 56 Z" fill="'+c.light+'" opacity=".75"/>'+
      '<g fill="none" stroke="'+c.dark+'" stroke-width="1.8" opacity=".85">'+
      '<path d="M160 24 V56"/><path d="M160 24 C150 32 145 43 144 56"/><path d="M160 24 C170 32 175 43 176 56"/></g>'+
      '<circle cx="160" cy="24" r="3.4" fill="'+c.dark+'"/>'+
      (c.style==='fivepanel' ? '<rect x="148" y="38" width="24" height="13" rx="3" fill="#f3f5ff"/><path d="M153 44.5 H159 l2-4 3 8 2-4 h3" fill="none" stroke="'+c.accent+'" stroke-width="2" stroke-linejoin="round"/>' :
        '<path d="M150 45 H156 l2.5-5 4 10 2.5-5 h6" fill="none" stroke="'+c.accent+'" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>')+
      '<path d="M128 62 C136 54 148 51 160 51 C172 51 184 54 192 62 C186 69 174 72 160 72 C146 72 134 69 128 62 Z" fill="'+c.dark+'"/>'+
      '<path d="M132 61 C140 55 150 53 160 53 C170 53 180 55 188 61 C180 66 170 68 160 68 C150 68 140 66 132 61 Z" fill="'+c.main+'"/>';
    if(c.style==='trucker'){
      var mesh='';
      for(var my=32;my<54;my+=6){ for(var mx=137;mx<150;mx+=6){
        mesh+='<circle cx="'+mx+'" cy="'+my+'" r="1.4" fill="'+c.dark+'"/>'+
              '<circle cx="'+(320-mx)+'" cy="'+my+'" r="1.4" fill="'+c.dark+'"/>'; } }
      capArt += mesh+'<rect x="147" y="34" width="26" height="17" rx="4" fill="#f3f5ff"/>'+
        '<path d="M152 42.5 h6 l2.5-5 4 10 2.5-5 h4" fill="none" stroke="'+c.accent+'" stroke-width="2.2" stroke-linejoin="round"/>';
    }
    if(c.style==='snapback'){
      capArt += '<path d="M124 58 H196 L198 70 C176 76 144 76 122 70 Z" fill="'+c.dark+'"/>'+
        '<path d="M124 58 H196" stroke="'+c.accent+'" stroke-width="3"/>';
    }
    if(c.pattern==='reflective'){
      capArt += '<path d="M128 62 C146 72 174 72 192 62" fill="none" stroke="'+c.accent+'" stroke-width="4"/>'+
        '<path d="M136 44 C150 38 170 38 184 44" fill="none" stroke="'+c.accent+'" stroke-width="3"/>';
    }
    if(c.pattern==='retro'){
      capArt += '<path d="M133 48 C148 42 172 42 187 48 L187 56 C172 50 148 50 133 56 Z" fill="'+c.panel+'"/>'+
        '<path d="M128 62 C146 72 174 72 192 62" fill="none" stroke="'+c.accent+'" stroke-width="4"/>';
    }
    if(c.pattern==='gradient'){
      capArt += '<path d="M134 46 C150 39 170 39 186 46 L186 58 C170 52 150 52 134 58 Z" fill="'+c.panel+'" opacity=".92"/>'+
        '<g fill="#e8f6ff">'+[[146,34],[168,29],[178,40]].map(function(q){
          return '<path d="'+starPath(q[0],q[1],3.6)+'"/>'; }).join('')+'</g>';
    }
    return capArt;
  }

  function glassesSVG(g){
    if(!g || g.style==='none') return '';
    var extraGlasses = glassesExtraSVG(g);
    if(extraGlasses) return extraGlasses;
    if(g.style==='clear'){
      return '<g fill="rgba(190,230,245,.14)" stroke="#22283f" stroke-width="2.6">'+
        '<rect x="139" y="61" width="20" height="16" rx="5"/><rect x="161" y="61" width="20" height="16" rx="5"/></g>'+
        '<path d="M159 65 C160 63.6 160 63.6 161 65" fill="none" stroke="#22283f" stroke-width="2.6"/>'+
        '<path d="M139 64 L134 62 M181 64 L186 62" stroke="#22283f" stroke-width="2.6"/>'+
        '<path d="M143 75 L151 63 M166 75 L174 63" stroke="#bdf3fa" stroke-width="2" opacity=".55"/>';
    }
    /* sport shades */
    return '<path d="M136 60 H184 C185 72 180 79 171 79 C165 79 162 76 160 72 C158 76 155 79 149 79 C140 79 135 72 136 60 Z" fill="#141a2e"/>'+
      '<path d="M139 63 H157 C157 71 154 76 148 76 C142 76 139 71 139 63 Z" fill="'+g.main+'" opacity=".92"/>'+
      '<path d="M163 63 H181 C181 71 178 76 172 76 C166 76 163 71 163 63 Z" fill="'+g.main+'" opacity=".92"/>'+
      '<path d="M142 74 L151 64 M167 74 L176 64" stroke="#eafcff" stroke-width="3" opacity=".75"/>'+
      '<rect x="135" y="58" width="50" height="4.5" rx="2.2" fill="#141a2e"/>'+
      (g.pattern==='gradient'
        ? '<path d="M139 70 C146 66 152 66 157 69 C156 75 152 77 148 77 C143 77 140 74 139 70 Z" fill="'+g.panel+'"/>'+
          '<path d="M163 70 C170 66 176 66 181 69 C180 75 176 77 172 77 C167 77 164 74 163 70 Z" fill="'+g.accent+'" opacity=".85"/>'
        : '');
  }

  function bagBackSVG(bag){
    if(!bag) return '';
    var extraBack = bagExtraBackSVG(bag);
    if(extraBack) return extraBack;
    if(bag.style==='backpack'){
      return '<path d="M104 150 C100 128 112 112 132 108 L188 108 C208 112 220 128 216 150 L212 252 C211 272 198 282 182 282 L138 282 C122 282 109 272 108 252 Z" fill="'+bag.dark+'"/>'+
        '<path d="M104 150 C100 128 112 112 132 108 L146 108 C128 116 118 134 118 160 L120 280 C113 276 109 266 108 252 Z" fill="'+bag.main+'"/>'+
        '<path d="M216 150 C220 128 208 112 188 108 L176 108 C194 116 203 134 203 160 L201 280 C208 276 211 266 212 252 Z" fill="'+bag.main+'" opacity=".65"/>'+
        '<rect x="96" y="216" width="16" height="44" rx="7" fill="'+bag.main+'"/><rect x="208" y="216" width="16" height="44" rx="7" fill="'+bag.main+'"/>'+
        '<rect x="99" y="196" width="10" height="26" rx="5" fill="'+bag.accent+'"/><rect x="101" y="190" width="6" height="8" rx="2" fill="#dfe6ff"/>'+
        (bag.pattern==='abstract'
          ? '<path d="'+blobPath(100,176,30,14)+'" fill="'+bag.panel+'"/>'+
            '<path d="'+blobPath(192,150,30,13)+'" fill="'+bag.panel+'"/>'+
            '<path d="'+blobPath(196,252,28,12)+'" fill="#5d42ad"/>'
          : '');
    }
    return '';
  }
  function bagFrontSVG(bag){
    if(!bag || bag.style==='none') return '';
    var extraFront = bagExtraFrontSVG(bag);
    if(extraFront) return extraFront;
    if(bag.style==='backpack'){
      return '<g fill="none" stroke="'+bag.main+'" stroke-width="11">'+
        '<path d="M128 112 C122 150 121 196 126 238"/><path d="M192 112 C198 150 199 196 194 238"/></g>'+
        '<g fill="none" stroke="'+bag.accent+'" stroke-width="2.6">'+
        '<path d="M128 112 C122 150 121 196 126 238"/><path d="M192 112 C198 150 199 196 194 238"/></g>'+
        '<path d="M124 176 H196" stroke="'+bag.dark+'" stroke-width="6"/>'+
        '<rect x="152" y="169" width="16" height="14" rx="3" fill="#22283f"/><rect x="157" y="173" width="6" height="6" fill="'+bag.accent+'"/>';
    }
    if(bag.style==='sling'){
      return '<path d="M196 110 C176 150 150 196 122 238" fill="none" stroke="'+bag.dark+'" stroke-width="10"/>'+
        '<path d="M196 110 C176 150 150 196 122 238" fill="none" stroke="'+bag.accent+'" stroke-width="2.4"/>'+
        '<path d="M92 238 C104 226 130 224 142 236 C150 252 148 278 138 292 C122 302 100 300 90 288 C84 270 84 252 92 238 Z" fill="'+bag.main+'"/>'+
        '<path d="M92 238 C104 226 130 224 142 236 C128 232 108 236 98 248 C90 260 89 278 92 292 C85 274 85 252 92 238 Z" fill="'+bag.light+'" opacity=".7"/>'+
        '<path d="M94 252 C110 242 130 242 144 250" fill="none" stroke="'+bag.dark+'" stroke-width="3.4"/>'+
        '<circle cx="140" cy="251" r="3.4" fill="#dfe6ff"/>'+
        '<rect x="104" y="268" width="26" height="16" rx="4" fill="none" stroke="'+bag.accent+'" stroke-width="2.6"/>';
    }
    if(bag.style==='duffel'){
      /* gym duffel on the floor beside his right foot */
      return '<ellipse cx="262" cy="508" rx="52" ry="8" fill="#000" opacity=".4"/>'+
        '<path d="M216 500 C212 474 228 458 262 458 C296 458 312 474 308 500 C306 508 298 512 288 512 L236 512 C226 512 218 508 216 500 Z" fill="'+bag.main+'"/>'+
        '<path d="M216 500 C212 474 228 458 262 458 C240 462 228 480 230 512 C222 511 218 507 216 500 Z" fill="'+bag.light+'" opacity=".7"/>'+
        '<ellipse cx="222" cy="485" rx="9" ry="24" fill="'+bag.dark+'"/><ellipse cx="302" cy="485" rx="9" ry="24" fill="'+bag.dark+'" opacity=".8"/>'+
        '<path d="M228 472 H296" stroke="'+bag.dark+'" stroke-width="4"/>'+
        '<g stroke="#dfe6ff" stroke-width="1.6">'+[240,252,264,276,288].map(function(x){return '<path d="M'+x+' 469 V475"/>';}).join('')+'</g>'+
        '<g fill="none" stroke="'+bag.dark+'" stroke-width="6"><path d="M242 512 V462 C242 444 252 436 262 436 C272 436 282 444 282 462 V512"/></g>'+
        '<path d="M236 492 H288" stroke="'+bag.accent+'" stroke-width="5"/>'+
        '<rect x="252" y="482" width="20" height="9" rx="3" fill="#f3f5ff"/>'+
        (bag.pattern==='retro'
          ? '<path d="M222 478 H302" stroke="'+bag.panel+'" stroke-width="8"/>'+
            '<path d="M222 502 H302" stroke="'+bag.panel+'" stroke-width="5"/>'
          : '');
    }
    return '';
  }

  function characterSVG(equipped, opts){
    opts = opts || {};
    var u = ++svgUid;
    /* Unknown or mismatched IDs fall back to the free default, so a
       damaged save still draws a whole person. */
    var get = function(slot){
      var item = equipped && ITEM_BY_ID[equipped[slot]];
      return item && item.slot === slot ? item : ITEM_BY_ID[DEFAULT_EQUIPPED[slot]];
    };
    var top=get('top'), bottom=get('bottom'), shoes=get('shoes'), hat=get('hat'),
        glasses=get('glasses'), bag=get('bag'), accessory=get('accessory'),
        bg=get('background'), frame=get('frame'), effect=get('effect');
    /* No appearance, or a damaged one, is the original athlete. SKIN is
       read by the arm, neck, and head art, so it is set for this render
       and put back after, and one person's tone can never leak into the
       next render. */
    var appearance = sanitizeAppearance(opts.appearance);
    var shape = shapeFor(appearance);
    var worn = function(svg){ return warpSVG(svg, shape); };
    var previousSkin = SKIN;
    SKIN = appearanceOption('skin', appearance.skin);
    var s = '';
    /* A tall athlete grows the stage upward: background and frame
       stretch together to the new top, the floor and shadow stay put,
       and the default stage is untouched, byte for byte. */
    var stageTop = stageTopFor(heightShiftFor(appearance.height));
    var stage = function(svg){
      return stageTop ? '<g transform="translate(0 ' + stageTop + ') scale(1 ' +
        Math.round((540 - stageTop) / 540 * 1000000) / 1000000 + ')">' + svg + '</g>' : svg;
    };
    try {
      s += stage(bgSVG(bg, u) + effectSVG(effect));
      s += worn(bagBackSVG(bag));
      s += worn(legsSVG(bottom));
      s += worn(shoeSVG(shoes,'L') + shoeSVG(shoes,'R'));
      s += accessorySVG(accessory,'floor');   // on the floor: never warped
      s += worn(neckSVG());
      s += worn(armSVG('L') + armSVG('R'));
      s += worn(torsoSVG(top) + chestDrapeSVG(appearance, top));
      if(top.style!=='tee' && top.style!=='polo'){
        s += worn(sleeveSVG(top,'L') + sleeveSVG(top,'R'));
      }
      /* A duffel, tote, or shoe bag stands on the floor beside the
         athlete; every other bag is worn and moves with the body. */
      s += ['duffel','tote','shoebag'].indexOf(bag.style) >= 0
        ? bagFrontSVG(bag) : worn(bagFrontSVG(bag));
      s += worn(accessorySVG(accessory,'body'));
      /* Head, hat, and glasses scale together about the chin, which puts
         the head at about 1:7.2 of the whole figure. */
      s += worn('<g transform="translate(160 100) scale(.94) translate(-160 -100)">' +
        headSVG(appearance) + hatSVG(hat) + glassesSVG(glasses) + accessorySVG(accessory,'head') + '</g>');
      s += stage(frameSVG(frame));
      /* Round 10 lighting model, presentation only: a warm coral key
         wash from the upper left and a cool cyan fill from the right,
         over the finished athlete. No path, anchor, geometry, or
         appearance option changes; the floor shadow already in the
         background art stays the contact shadow. */
      s += '<defs><radialGradient id="r10key" cx=".22" cy=".08" r=".85">' +
        '<stop offset="0" stop-color="#ff9a7a" stop-opacity=".13"/>' +
        '<stop offset=".55" stop-color="#ff9a7a" stop-opacity="0"/></radialGradient>' +
        '<radialGradient id="r10fill" cx=".95" cy=".3" r=".8">' +
        '<stop offset="0" stop-color="#3fd8e8" stop-opacity=".07"/>' +
        '<stop offset=".6" stop-color="#3fd8e8" stop-opacity="0"/></radialGradient></defs>' +
        '<rect x="0" y="' + stageTop + '" width="320" height="' + (540 - stageTop) +
        '" fill="url(#r10key)"/>' +
        '<rect x="0" y="' + stageTop + '" width="320" height="' + (540 - stageTop) +
        '" fill="url(#r10fill)"/>';
    } finally { SKIN = previousSkin; }
    /* No crop, or the whole portrait asked for by name, means the stage
       as tall as this athlete needs it. Real crops pass through. */
    var vb = (!opts.viewBox || opts.viewBox === '0 0 320 540')
      ? '0 ' + stageTop + ' 320 ' + (540 - stageTop) : opts.viewBox;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+vb+'" role="img" aria-label="'+
      escapeHtml(opts.label||'Your athlete')+'" preserveAspectRatio="xMidYMid meet">'+s+'</svg>';
  }


  /* ================= sound effects =================
     Short tones synthesized with Web Audio: no audio files and no
     assets. A pattern note is [frequency, offset in seconds, duration,
     wave, peak gain]. Gains stay modest and every note fades in and
     out, so nothing clicks. Correct is a bright two-note lift, wrong
     is a soft low fall, and power-up, streak, level-up, finish, and
     purchase each have their own small shape.

     The player never creates an AudioContext on load: play() is only
     called from a tap, click, or key handler, so the context is born
     inside a user interaction. With no Web Audio, a blocked context,
     or an unknown name it simply does nothing. The mute choice lives
     in its own storage key, so the saved-progress format and every
     stable id stay exactly as they were. Sound is on by default; only
     a stored "off" mutes it. */
  var SOUND_KEY = 'nasm-quiz-sound-v1';
  var SOUND_PATTERNS = {
    'correct': [[659.25, 0, 0.11, 'sine', 0.11], [880, 0.07, 0.18, 'sine', 0.11]],
    'wrong': [[220, 0, 0.16, 'sine', 0.065], [174.61, 0.09, 0.24, 'sine', 0.055]],
    'power-up': [[523.25, 0, 0.09, 'triangle', 0.09], [783.99, 0.06, 0.09, 'triangle', 0.09],
      [1046.5, 0.12, 0.17, 'triangle', 0.08]],
    'streak': [[523.25, 0, 0.10, 'sine', 0.10], [659.25, 0.06, 0.10, 'sine', 0.10],
      [783.99, 0.12, 0.10, 'sine', 0.10], [1046.5, 0.18, 0.22, 'sine', 0.11]],
    'level-up': [[392, 0, 0.12, 'triangle', 0.09], [523.25, 0.09, 0.12, 'triangle', 0.09],
      [659.25, 0.18, 0.12, 'triangle', 0.09], [783.99, 0.27, 0.28, 'triangle', 0.10]],
    'finish': [[523.25, 0, 0.14, 'sine', 0.10], [659.25, 0.11, 0.14, 'sine', 0.10],
      [783.99, 0.22, 0.14, 'sine', 0.10], [659.25, 0.36, 0.34, 'sine', 0.07],
      [783.99, 0.36, 0.34, 'sine', 0.07], [1046.5, 0.36, 0.38, 'sine', 0.09]],
    'purchase': [[880, 0, 0.10, 'sine', 0.09], [1174.66, 0.07, 0.12, 'sine', 0.08],
      [1567.98, 0.14, 0.20, 'sine', 0.06]]
  };
  /* The streaks the economy already marks: bonuses start at 3, coins
     and power-ups land at 5, 10, 15, and 20, then every 10. */
  function isStreakMilestone(streak) {
    return [3, 5, 10, 15, 20].indexOf(streak) >= 0 ||
      (streak >= 30 && streak % 10 === 0);
  }
  function createSoundPlayer(options) {
    options = options || {};
    var storage = options.storage || null;
    var key = options.key || SOUND_KEY;
    var context = null;
    var enabled = true;
    try { enabled = !storage || storage.getItem(key) !== 'off'; }
    catch (e) { enabled = true; }
    function play(name, delay) {
      var pattern = SOUND_PATTERNS[name];
      if (!enabled || !pattern) return false;
      try {
        if (!context) {
          var Ctor = typeof options.audioContext === 'function'
            ? options.audioContext() : options.audioContext;
          if (!Ctor) return false;
          context = new Ctor();
        }
        if (context.state === 'suspended' && context.resume) {
          var resumed = context.resume();
          if (resumed && resumed.catch) resumed.catch(function () { /* stay silent */ });
        }
        var start = context.currentTime + (delay || 0);
        pattern.forEach(function (note) {
          var at = start + note[1];
          var osc = context.createOscillator();
          var gain = context.createGain();
          osc.type = note[3];
          osc.frequency.setValueAtTime(note[0], at);
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(note[4], at + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + note[2]);
          osc.connect(gain);
          gain.connect(context.destination);
          osc.start(at);
          osc.stop(at + note[2] + 0.02);
        });
        return true;
      } catch (e) { return false; }
    }
    return {
      play: play,
      isEnabled: function () { return enabled; },
      toggle: function () {
        enabled = !enabled;
        try { if (storage) storage.setItem(key, enabled ? 'on' : 'off'); }
        catch (e) { /* private mode: the choice still holds for this visit */ }
        return enabled;
      }
    };
  }

  var NASMQuiz = {
    SAVE_KEY: SAVE_KEY, BACKUP_MARKER: BACKUP_MARKER,
    SOUND_KEY: SOUND_KEY, SOUND_PATTERNS: SOUND_PATTERNS,
    isStreakMilestone: isStreakMilestone, createSoundPlayer: createSoundPlayer,
    XP_CORRECT: XP_CORRECT, XP_WRONG: XP_WRONG,
    streakBonus: streakBonus, levelInfo: levelInfo, xpForNextLevel: xpForNextLevel,
    defaultSave: defaultSave, sanitizeSave: sanitizeSave,
    localDateStr: localDateStr, previousDateStr: previousDateStr,
    updateDailyStreak: updateDailyStreak, effectiveDailyStreak: effectiveDailyStreak,
    applyAnswer: applyAnswer, recordHistory: recordHistory,
    encodeBackup: encodeBackup, decodeBackup: decodeBackup,
    normalizeData: normalizeData, chapterSummary: chapterSummary, chapterLabel: chapterLabel,
    normalizeQuestionSet: normalizeQuestionSet, questionSetLabel: questionSetLabel,
    questionSetTag: questionSetTag, questionsForSet: questionsForSet,
    questionSetSummary: questionSetSummary, missedQuestionsForSet: missedQuestionsForSet,
    escapeHtml: escapeHtml, buildTermIndex: buildTermIndex,
    termMatcher: termMatcher, linkTerms: linkTerms, shuffle: shuffle,
    wrongReasonFor: wrongReasonFor, distractorReasons: distractorReasons,
    EXCHANGE_XP: EXCHANGE_XP, EXCHANGE_COINS: EXCHANGE_COINS,
    SHOP_SLOTS: SHOP_SLOTS, SHOP_ITEMS: SHOP_ITEMS, ITEM_BY_ID: ITEM_BY_ID,
    SHOP_RARITIES: SHOP_RARITIES,
    DEFAULT_EQUIPPED: DEFAULT_EQUIPPED, exchangeXP: exchangeXP,
    buyItem: buyItem, toggleEquip: toggleEquip, characterSVG: characterSVG,
    COINS_PER_CORRECT: COINS_PER_CORRECT, CHALLENGE_BONUS_COINS: CHALLENGE_BONUS_COINS,
    COIN_RUSH_COINS: COIN_RUSH_COINS, COIN_RUSH_CORRECT: COIN_RUSH_CORRECT,
    XP_BOOST_QUESTIONS: XP_BOOST_QUESTIONS, POWER_UPS: POWER_UPS,
    POWER_UP_BY_ID: POWER_UP_BY_ID, STARTER_POWER_UPS: STARTER_POWER_UPS,
    defaultActiveEffects: defaultActiveEffects, buyPowerUp: buyPowerUp,
    activatePowerUp: activatePowerUp, useElimination: useElimination,
    eliminateWrongChoices: eliminateWrongChoices,
    consumeSecondChance: consumeSecondChance, grantPowerUp: grantPowerUp,
    streakMilestoneCoins: streakMilestoneCoins, powerUpForStreak: powerUpForStreak,
    finishRoundRewards: finishRoundRewards, filterShopItems: filterShopItems,
    EFFECT_ANIMATIONS: EFFECT_ANIMATIONS,
    APPEARANCE_OPTIONS: APPEARANCE_OPTIONS, DEFAULT_APPEARANCE: DEFAULT_APPEARANCE,
    sanitizeAppearance: sanitizeAppearance,
    /* The warp itself, exported so tests can measure fitting directly. */
    shapeFor: shapeFor, warpSVG: warpSVG, widthAt: widthAt, heightShiftAt: heightShiftAt,
    APPEARANCE_SLIDERS: APPEARANCE_SLIDERS, appearanceSliderLabel: appearanceSliderLabel,
    heightShiftFor: heightShiftFor, stageTopFor: stageTopFor, stageViewBox: stageViewBox,
    FLASHCARD_XP: FLASHCARD_XP, buildFlashcards: buildFlashcards,
    filterFlashcards: filterFlashcards, cardStats: cardStats, markCard: markCard,
    flashcardFrontGuard: flashcardFrontGuard, flashcardFrontHTML: flashcardFrontHTML,
    definitionLeaks: definitionLeaks, termEntriesIn: termEntriesIn,
  };
  root.NASMQuiz = NASMQuiz;
  if (typeof module !== 'undefined' && module.exports) module.exports = NASMQuiz;
  if (typeof document === 'undefined') return;   // Node tests stop here

  /* ================= browser UI ================= */
  var DATA = normalizeData(root.QUIZ_DATA);
  var CHAPTERS = {};
  DATA.chapters.forEach(function (c) { CHAPTERS[c.id] = c; });
  var TERM_INDEX = buildTermIndex(DATA.glossary);
  var VISUALS = root.QUIZ_VISUALS || { diagrams: {}, questions: {} };
  var MATCHER = termMatcher(TERM_INDEX);
  var CARDS = buildFlashcards(DATA);
  var fc = { category: 'all', onlyLearning: false, shuffled: false, order: null,
    index: 0, flipped: false, confirmingReset: false };

  var app = document.getElementById('app');
  var screen = 'home';
  var quiz = null;          // the run in progress
  var lastResult = null;    // the finished run shown on the results screen
  var practiceView = null;  // last Practice view ('results' once a run has finished), for the Practice tab
  var confirmingReset = false;
  var profileMsg = null;
  var backupInValue = '';
  var termOpener = null;
  var toastTimer = null;
  /* Shop browsing. A category is picked by default, never all 160
     cosmetics at once: the full set is about 2.5 MB of inline SVG, which
     a phone should not have to lay out just for opening the tab. Even
     "All cosmetics" renders a page at a time. */
  var shopView = { category: 'top', rarity: 'all', ownership: 'all', sort: 'price-low' };
  var shopLimit = 36;
  var screenScroll = {};   // scroll place per screen, for tab returns

  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      return sanitizeSave(raw ? JSON.parse(raw) : null);
    } catch (e) { return defaultSave(); }
  }
  var save = loadSave();
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode */ }
  }
  var sound = createSoundPlayer({
    storage: typeof localStorage !== 'undefined' ? localStorage : null,
    audioContext: function () { return root.AudioContext || root.webkitAudioContext; }
  });
  /* Always in the header, so muting is one tap from any screen. The
     words carry the state, not the icon alone. */
  function soundToggle() {
    var on = sound.isEnabled();
    return '<button type="button" class="stat sound-toggle" data-action="sound-toggle"' +
      ' aria-pressed="' + (on ? 'true' : 'false') + '"' +
      ' aria-label="Sound effects ' + (on ? 'on. Tap to mute.' : 'off. Tap to turn them on.') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/>' +
      (on
        ? '<path d="M15 9.5a3.6 3.6 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
        : '<path d="m15.5 9.5 5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>') +
      '</svg>' + (on ? 'Sound on' : 'Muted') + '</button>';
  }
  function terms(text) { return linkTerms(text, TERM_INDEX, MATCHER); }
  function labelFor(question) {
    return CHAPTERS[question.chapter] ? chapterLabel(CHAPTERS[question.chapter])
      : (question.chapter || 'Course');
  }
  /* The pool every mode draws from: the picked set, or a named one for
     a run that must stay in the set it started in. */
  function poolFor(setName) {
    return questionsForSet(DATA.questions,
      setName == null ? save.questionSet : normalizeQuestionSet(setName));
  }
  /* Missed IDs that exist in the current data and belong to the picked
     set. Missed IDs from the other set, and unknown IDs, stay in the
     save and are simply not offered here. */
  function missedQuestions(setName) {
    return missedQuestionsForSet(DATA.questions, save.missedIds,
      setName == null ? save.questionSet : normalizeQuestionSet(setName));
  }
  /* Missed questions in the data that the picked set leaves out. That is
     only ever the expanded additions while Original is picked, because
     Expanded holds everything. The home screen names them so a smaller
     retry count never looks like lost progress. */
  function missedOutsideSet() {
    var inside = {};
    missedQuestions().forEach(function (q) { inside[q.id] = true; });
    return missedQuestions('expanded').filter(function (q) { return !inside[q.id]; });
  }
  function questionWord(n) { return n + (n === 1 ? ' question' : ' questions'); }
  function toast(text) {
    var el = document.getElementById('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }

  function renderHeader() {
    var li = levelInfo(save.lifetimeXP);
    document.getElementById('stats').innerHTML =
      '<span class="stat stat-level" title="Level ' + li.level + ', ' + li.remaining + ' XP to the next level">' +
        '<span class="stat-label">Level</span>' + li.level + '</span>' +
      '<span class="stat stat-xp" title="Lifetime XP">' + save.lifetimeXP + '<span class="stat-label">XP</span></span>' +
      '<span class="stat stat-coins" title="Coins, earned on correct answers and by exchanging XP in the shop.">' +
        coinIcon() + save.coins + '</span>' +
      '<span class="stat stat-streak" title="Correct answers in a row"><span class="stat-label">Streak</span>' +
        save.currentStreak + '</span>' +
      '<span class="stat stat-days" title="Days studied in a row"><span class="stat-label">Days</span>' +
        effectiveDailyStreak(save) + '</span>' + soundToggle();
    document.getElementById('level-fill').style.width = Math.round(li.fraction * 100) + '%';
    document.documentElement.setAttribute('data-theme', save.equipped.theme);
    ['home', 'cards', 'shop', 'profile'].forEach(function (s) {
      var tab = document.getElementById('tab-' + s);
      if (!tab) return;
      var current = s === 'home'
        ? (screen !== 'cards' && screen !== 'shop' && screen !== 'profile') : screen === s;
      if (current) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    });
  }

  function levelBar() {
    var li = levelInfo(save.lifetimeXP);
    return '<div class="level-line"><strong>Level ' + li.level + '</strong>' +
      '<span class="muted">' + li.intoLevel + ' / ' + li.needForNext + ' XP &middot; ' +
      li.remaining + ' XP to level ' + (li.level + 1) + '</span></div>' +
      '<div class="progress" role="progressbar" aria-label="Progress to level ' + (li.level + 1) +
      '" aria-valuemin="0" aria-valuemax="' + li.needForNext + '" aria-valuenow="' + li.intoLevel +
      '"><div style="width:' + Math.round(li.fraction * 100) + '%"></div></div>' +
      '<p class="small muted" style="margin:8px 0 0">Correct answers earn 10 XP and 2 coins, wrong ones still earn 2 XP, ' +
      'and streaks add bonuses. Lifetime XP (' + save.lifetimeXP + ' so far) never goes down.</p>';
  }

  /* ---------- question set selector ---------- */
  /* Real buttons with aria-pressed, a check mark, and the word Selected,
     so the picked set is never carried by colour alone. Every count is
     computed from the data, so a new chapter updates both cards. */
  function questionSetSelector() {
    var summaries = [questionSetSummary(DATA, 'original'), questionSetSummary(DATA, 'expanded')];
    var descriptions = {
      original: 'The original questions only. A shorter, focused run.',
      expanded: 'The original questions plus every expanded addition. More coverage per chapter.'
    };
    return '<section class="section"><h2 id="question-set-heading">Question set</h2>' +
      '<p class="muted">Pick a set before you start. Every mode below uses it, and your XP, ' +
      'level, streaks, history, and missed list stay exactly as they are whichever you pick.</p>' +
      '<div class="set-grid" role="group" aria-labelledby="question-set-heading">' +
      summaries.map(function (s) {
        var selected = save.questionSet === s.set;
        return '<button type="button" class="set-card' + (selected ? ' selected' : '') +
          '" data-action="question-set" data-question-set="' + s.set +
          '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="set-head"><span class="set-name">' + s.label + '</span>' +
          (selected ? '<span class="set-state">&#10003; Selected</span>' : '') + '</span>' +
          '<span class="set-counts">' + escapeHtml(s.countsText) + ' now</span>' +
          '<span class="set-desc">' + descriptions[s.set] + '</span></button>';
      }).join('') + '</div>' +
      (summaries[1].total === summaries[0].total
        ? '<p class="small muted set-note">No expanded additions are in the question data yet, ' +
          'so both sets hold the same questions for now.</p>'
        : '') +
      '</section>';
  }

  /* ---------- home ---------- */
  function renderHome() {
    if (!DATA.questions.length) {
      app.innerHTML = '<h1 tabindex="-1">NASM Study Guide</h1>' +
        '<section class="card section"><h2>No questions loaded yet</h2>' +
        '<p style="margin:0">The question data did not load, so there is nothing to quiz on right now. ' +
        'Your saved progress on this device is untouched. Check that data.js sits next to this page, then reload.</p></section>';
      return;
    }
    var pool = poolFor();
    var summary = questionSetSummary(DATA, save.questionSet);
    var missed = missedQuestions();
    var outside = missedOutsideSet();
    var quick = Math.min(10, pool.length);
    /* Named out loud so a smaller retry count in the Original set never
       looks like the expanded misses were deleted. They are not. */
    var outsideText = outside.length
      ? questionWord(outside.length) + ' you missed ' +
        (outside.length === 1 ? 'sits' : 'sit') +
        ' only in the Expanded set, kept on your missed list but not in this set.'
      : '';
    app.innerHTML =
      '<section class="hero"><div class="hero-text"><p class="eyebrow">Train the brain</p>' +
      '<h1 tabindex="-1">NASM Study Guide</h1>' +
      '<p class="subtitle">' + escapeHtml(chapterSummary(DATA.chapters)) + '</p></div>' +
      '<div class="hero-character">' +
      characterSVG(save.equipped, { label: 'Your athlete', appearance: save.appearance }) + '</div>' +
      '<p class="hero-copy">Practice questions written for this study guide, in two sets. You are using the ' +
      '<strong>' + summary.label + ' set</strong> right now: ' + escapeHtml(summary.countsText) + '. ' +
      'Tap any highlighted term for a plain English definition, earn XP, and keep the streak alive. ' +
      'New chapters get added here as you finish them, and your progress carries over. ' +
      'Correct answers pay coins as well, and XP exchanges for more in the shop, where your athlete gets new gear and study power-ups.</p></section>' +

      /* The daily start comes first (Round 6, N4, modified): the saved
         set and its count with a Change control, Quick 10 as a
         full-width primary, Retry missed just below it, then All
         chapters. The full set picker stays below with its selected
         check, disabled states, and the outside-set note intact. */
      '<section class="section daily-start" aria-label="Daily start">' +
      '<p class="daily-set">Your set: <strong>' + summary.label + '</strong> &middot; ' +
        escapeHtml(summary.countsText) +
        ' <button type="button" class="chip" data-action="change-set">Change set</button></p>' +
      '<button type="button" class="btn daily-quick" data-action="start" data-mode="quick"' +
        (pool.length ? '' : ' disabled') + '>Quick 10 &middot; ' + questionWord(quick) + '</button>' +
      '<p class="small muted daily-note">' + (quick === 10 ? 'Ten questions' : questionWord(quick)) +
        ' picked at random from the ' + summary.label + ' set. A good daily run.</p>' +
      (missed.length
        ? '<button type="button" class="mode-card retry daily-retry" data-action="start" data-mode="retry">' +
          '<span class="mode-name">Retry missed <span class="mode-count">' +
          questionWord(missed.length) + ' in this set</span></span>' +
          '<p>Only the missed questions in the ' + summary.label +
          ' set. Get one right and it leaves the list.' +
          (outsideText ? ' ' + outsideText : '') + '</p></button>'
        : '') +
      (!missed.length && outsideText
        ? '<p class="small muted set-note">No missed questions in the ' + summary.label +
          ' set. ' + outsideText + ' Pick Expanded in the set picker below to retry them.</p>'
        : '') +
      '<button type="button" class="mode-card daily-all" data-action="start" data-mode="all"' +
        (pool.length ? '' : ' disabled') + '>' +
        '<span class="mode-name">All chapters <span class="mode-count">' + questionWord(pool.length) + '</span></span>' +
        '<p>Every question in the ' + summary.label + ' set, shuffled. The full check.</p></button>' +
      '</section>' +

      '<div class="card level-card">' + levelBar() + '</div>' +

      questionSetSelector() +

      (DATA.chapters.length
        ? '<section class="section"><h2>By chapter</h2><div class="mode-grid chapter-grid">' +
          DATA.chapters.map(function (c) {
            var count = pool.filter(function (q) { return q.chapter === c.id; }).length;
            return '<button type="button" class="mode-card" data-action="start" data-mode="chapter" data-chapter="' +
              escapeHtml(c.id) + '"' + (count ? '' : ' disabled') + '>' +
              '<span class="mode-name"><span>' + (c.number != null
                ? '<span class="chapter-num">Chapter ' + c.number + '</span>' : escapeHtml(c.title)) +
              '</span><span class="mode-count">' + questionWord(count) + '</span></span>' +
              (c.number != null ? '<p>' + escapeHtml(c.title) + '</p>' : '') +
              (count ? '' : '<p>No questions in this set yet.</p>') + '</button>';
          }).join('') + '</div></section>'
        : '') +

      '<section class="section"><h2>Your numbers</h2>' + statsGrid() + '</section>';
  }

  function statsGrid() {
    var accuracy = save.totalAnswered ? Math.round(save.totalCorrect / save.totalAnswered * 100) + '%' : '-';
    var cells = [
      [save.lifetimeXP, 'Lifetime XP'],
      [save.currentStreak, 'Current streak'],
      [save.bestStreak, 'Best streak'],
      [effectiveDailyStreak(save), 'Day streak'],
      [save.totalAnswered, 'Answered'],
      [save.totalCorrect, 'Correct'],
      [accuracy, 'Accuracy'],
      [missedQuestions().length, 'Missed in the ' + questionSetLabel(save.questionSet) + ' set']
    ];
    return '<div class="kv-grid">' + cells.map(function (c) {
      return '<div class="kv"><div class="kv-num">' + c[0] + '</div><div class="kv-label">' + c[1] + '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- quiz ---------- */
  /* Every mode draws from one set: the picked set, unless a caller names
     the set a finished run started in, which is how Play again and the
     results retry stay in their own set. Even a retry list handed in by
     a caller is filtered back to that set, so no path can leak a
     question from the other one. */
  function startQuiz(mode, chapterId, retryQuestions, questionSet) {
    var set = questionSet == null ? save.questionSet : normalizeQuestionSet(questionSet);
    var pool = poolFor(set);
    var label, questions;
    if (mode === 'retry') {
      label = 'Retry missed';
      if (retryQuestions) {
        var inPool = {};
        pool.forEach(function (q) { inPool[q.id] = true; });
        questions = retryQuestions.filter(function (q) { return q && inPool[q.id]; });
      } else {
        questions = missedQuestions(set);
      }
    } else if (mode === 'quick') {
      label = 'Quick 10';
      questions = shuffle(pool).slice(0, 10);
    } else if (mode === 'chapter') {
      if (!CHAPTERS[chapterId]) return;
      label = chapterLabel(CHAPTERS[chapterId]);
      questions = pool.filter(function (q) { return q.chapter === chapterId; });
    } else {
      mode = 'all';
      label = 'All chapters';
      questions = pool;
    }
    if (!questions.length) { toast('No questions in that set yet.'); return; }
    /* Question order and choice order are shuffled per run. IDs never
       change, and each displayed choice remembers which original choice
       it is, so correctness and the missed list stay exact. */
    quiz = {
      mode: mode, chapterId: chapterId || null, label: label, questionSet: set,
      items: shuffle(questions).map(function (q) {
        return {
          question: q,
          choices: shuffle(q.choices.map(function (text, i) { return { text: text, original: i }; }))
        };
      }),
      index: 0, answers: [], chosen: null, xpEarned: 0, coinsEarned: 0,
      powerUpsEarned: [], finishRewards: null, finished: false,
      /* Per-question power-up state. Armed boosts themselves live in the
         save and survive a reload; which choices this question has
         crossed out belongs to the run, which does not. */
      eliminated: [], eliminationId: null, triedWrong: [],
      secondChanceUsed: false, notice: null,
      /* Disclosure place-keeping (Round 6, N2 + N3 part 2): the
         power-up bar, its help, and each question's other-choices
         panel remember whether they were left open. */
      powerOpen: false, powerHelpOpen: false, openDetails: {}
    };
    screen = 'quiz';
    render();
    pulseClass(app, 'question-in');
    window.scrollTo(0, 0);
    var h = app.querySelector('h1'); if (h) h.focus();
  }

  /* ---------- power-ups in the quiz ---------- */
  function powerUpIcon(item) {
    var paths = {
      double: '<text x="12" y="16" text-anchor="middle" font-size="10" font-weight="800" fill="currentColor">2x</text>',
      challenge: '<path d="M12 3l9 17H3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="18" r="1.3" fill="currentColor"/>',
      narrow: '<path d="M4 5h16l-6 7v6l-4 2v-8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
      clear: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
      shield: '<path d="M12 3l7 2.5v6c0 5-3 8-7 9.5C8 19.5 5 16.5 5 11.5v-6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
      second: '<path d="M19 12a7 7 0 1 1-2-4.9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M18 3v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
      rush: '<circle cx="9" cy="14" r="6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 14h2l1.2-2.4L11 16l1-2h1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
      boost: '<path d="M13 2L5 13.5h5L9 22l8-11.5h-5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
    };
    return '<svg class="power-icon" viewBox="0 0 24 24" aria-hidden="true">' +
      (paths[item.icon] || paths.boost) + '</svg>';
  }
  /* What one power-up button should say right now: armed, blocked and
     why, or ready. The reason is printed on the button, not hidden in a
     tooltip a phone cannot show. */
  function powerUpButtonState(id, answered) {
    var a = save.activeEffects;
    var active = {
      'double-xp': a.doubleXP ? 'Armed for this question' : '',
      'high-rep-challenge': a.challenge ? 'Armed for this question' : '',
      'streak-shield': a.streakShield ? 'Armed' : '',
      'second-chance': a.secondChance ? 'Armed' : '',
      'coin-rush': a.coinRushCorrectLeft
        ? 'On: ' + a.coinRushCorrectLeft + ' correct left' : '',
      'xp-boost': a.xpBoostQuestionsLeft
        ? 'On: ' + a.xpBoostQuestionsLeft + ' questions left' : ''
    }[id] || '';
    if ((id === 'clear-one' || id === 'narrow-it-down') && quiz.eliminationId) {
      return { disabled: true, active: quiz.eliminationId === id,
        note: quiz.eliminationId === id ? 'Used on this question' : 'One removal per question' };
    }
    if (active) return { disabled: true, active: true, note: active };
    if (answered) return { disabled: true, active: false, note: 'Before you answer' };
    if ((id === 'double-xp' || id === 'high-rep-challenge' || id === 'xp-boost') &&
        (a.doubleXP || a.challenge || a.xpBoostQuestionsLeft > 0)) {
      return { disabled: true, active: false, note: 'One XP boost at a time' };
    }
    if (!save.powerUps[id]) return { disabled: true, active: false, note: 'None left' };
    return { disabled: false, active: false, note: '' };
  }
  function powerUpBar(answered) {
    /* The eight controls live behind a disclosure now (Round 6, N2,
       modified): the always-open grid put roughly 300px between the
       question and its first choice on a phone. The summary row shows
       what is armed, the challenge warning stays outside and always
       visible, and the grid and help expand in place. Open state is
       remembered per question, so answering never collapses it. */
    var armed = POWER_UPS.filter(function (item) {
      return powerUpButtonState(item.id, answered).active;
    }).map(function (item) { return item.name; });
    return '<section class="power-bar" aria-label="Power-ups">' +
      (save.activeEffects.challenge
        ? '<p class="power-warning"><strong>High Rep Challenge armed.</strong> Right: triple XP plus 10 coins. ' +
          'Wrong: 0 XP and 0 coins for this question, and the challenge is used up. ' +
          'You never stake or lose coins or XP you already own.</p>' : '') +
      '<details class="power-disclosure"' + (quiz.powerOpen ? ' open' : '') + '>' +
      '<summary class="power-summary"><span class="power-summary-title">Power-ups</span>' +
      (armed.length
        ? '<span class="power-armed">Armed: ' + escapeHtml(armed.join(', ')) + '</span>'
        : '<span class="small muted">None armed</span>') +
      '</summary>' +
      '<div class="power-head">' +
      '<span class="small muted">Tap one before you answer. Armed boosts are saved, even if you leave.</span></div>' +
      '<div class="power-grid">' + POWER_UPS.map(function (item) {
        var state = powerUpButtonState(item.id, answered);
        return '<button type="button" class="power-btn' + (state.active ? ' active' : '') +
          '" data-action="power-up" data-id="' + item.id + '"' +
          (state.disabled ? ' disabled' : '') +
          ' aria-label="' + escapeHtml(item.name + '. ' + item.desc + ' You have ' +
            save.powerUps[item.id] + '.' + (state.note ? ' ' + state.note + '.' : '')) + '">' +
          '<span class="power-btn-top">' + powerUpIcon(item) +
          '<span class="power-count">x' + save.powerUps[item.id] + '</span></span>' +
          '<span class="power-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="power-short">' + escapeHtml(state.note || item.short) + '</span></button>';
      }).join('') + '</div>' +
      '<details class="power-help"' + (quiz.powerHelpOpen ? ' open' : '') + '><summary>How power-ups work</summary><ul>' +
      POWER_UPS.map(function (item) {
        return '<li><strong>' + escapeHtml(item.name) + '.</strong> ' + escapeHtml(item.desc) +
          ' <span class="muted">Earn one: ' + escapeHtml(item.earned) +
          ' Or buy one for ' + item.price + ' coins.</span></li>';
      }).join('') +
      '<li><strong>Stacking.</strong> One XP multiplier at a time, so Double XP, High Rep Challenge, ' +
      'and XP Boost never pile onto the same question. Coin Rush may run with any of them. ' +
      'One choice removal per question. Second Chance catches a wrong attempt first; the Streak ' +
      'Shield only matters if the final answer is still wrong.</li></ul></details></details></section>';
  }
  function resetQuestionPowerUps() {
    quiz.eliminated = []; quiz.eliminationId = null; quiz.triedWrong = [];
    quiz.secondChanceUsed = false; quiz.notice = null;
    quiz.powerOpen = false; quiz.powerHelpOpen = false;
  }

  /* Final-answer teaching block. This is only ever called once an answer
     is recorded, which is what keeps Second Chance honest: a caught
     first attempt records nothing and renders no feedback at all, so no
     reason, correct answer, or explanation can leak before the retry.
     On a miss, his own pick is explained first and prominently, then the
     correct answer and the existing explanation. The remaining
     distractors (all three after a correct pick) sit in a closed
     details element, so study depth is there without clutter and Next
     stays reachable. Term buttons live in the list, never the summary,
     so definitions cannot fight the expand/collapse tap. */
  function answerTeaching(item, record, chosenDisplay, letters) {
    var q = item.question;
    var chosenOriginal = item.choices[chosenDisplay].original;
    var html = '';
    if (!record.correct) {
      var reason = wrongReasonFor(q, chosenOriginal);
      if (reason) {
        html += '<div class="wrong-why"><strong class="wrong-why-head">' +
          'Why your answer is wrong</strong><p>' + terms(reason) + '</p></div>';
      }
      html += '<p class="correct-line"><strong>Correct answer:</strong> ' +
        terms(q.choices[q.answer]) + '</p>';
    }
    if (q.why) html += '<p style="margin:0">' + terms(q.why) + '</p>';
    var others = distractorReasons(q, item.choices,
      record.correct ? null : chosenOriginal);
    if (others.length) {
      html += '<details class="other-choices"' +
        (quiz.openDetails && quiz.openDetails[q.id] ? ' open' : '') +
        '><summary>Why the other choices are wrong</summary><ul>' +
        others.map(function (o) {
          return '<li><span class="other-letter">' +
            escapeHtml(letters[o.display] || String(o.display + 1)) + '</span>' +
            '<div><strong>' + terms(o.text) + '</strong><p>' + terms(o.reason) +
            '</p></div></li>';
        }).join('') + '</ul></details>';
    }
    return html;
  }


  /* Original schematic diagrams (visuals.js). Leak rule: before answering
     only the blank version is rendered, with no text, numbers, arrows,
     identifying icons, or category colours; the labelled version replaces
     it only once an answer is recorded, so Second Chance stays honest. */
  function questionVisual(questionId, labeled, blankNote) {
    var a = VISUALS.questions && VISUALS.questions[questionId];
    var d = a && VISUALS.diagrams && VISUALS.diagrams[labeled ? a.post : a.pre];
    if (!d || typeof d.svg !== 'function') return '';
    return '<figure class="quiz-visual' + (labeled ? ' labelled' : ' blank') + '">' +
      '<div class="quiz-visual-art" role="img" aria-label="' +
      escapeHtml(labeled ? d.alt : d.blankAlt) + '">' + d.svg(!!labeled) + '</div>' +
      '<figcaption>' + (labeled
        ? '<strong>' + terms(d.title) + '.</strong> ' + terms(d.caption)
        : (blankNote || 'Diagram, labels hidden. The labelled version appears after you answer.')) +
      '</figcaption></figure>';
  }

  function renderQuiz() {
    var item = quiz.items[quiz.index];
    var q = item.question;
    var answered = quiz.chosen !== null;
    var record = quiz.answers[quiz.index];
    var score = quiz.answers.filter(function (a) { return a && a.correct; }).length;
    var letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    app.innerHTML = '<div class="quiz-wrap">' +
      '<div class="quiz-top"><span class="quiz-count">' + (quiz.index + 1) + ' / ' + quiz.items.length + '</span>' +
      '<div class="progress" role="progressbar" aria-label="Quiz progress" aria-valuemin="0" aria-valuemax="' +
      quiz.items.length + '" aria-valuenow="' + quiz.answers.length + '"><div style="width:' +
      Math.round(quiz.answers.length / quiz.items.length * 100) + '%"></div></div>' +
      '<span class="quiz-count" title="Correct answers in a row">Streak ' + save.currentStreak + '</span></div>' +
      '<p class="quiz-score">Score so far: ' + score + ' correct of ' + quiz.answers.length +
      ' answered &middot; ' + escapeHtml(quiz.label) + ' &middot; ' +
      questionSetLabel(quiz.questionSet) + ' set</p>' +
      '<span class="chapter-tag">' + escapeHtml(labelFor(q)) + '</span>' +
      '<h1 class="question-text" tabindex="-1">' + terms(q.q) + '</h1>' +
      questionVisual(q.id, answered) +
      powerUpBar(answered) +
      (quiz.notice ? '<p class="quiz-notice" role="status">' + escapeHtml(quiz.notice) + '</p>' : '') +
      '<div class="choices">' + item.choices.map(function (choice, i) {
        var cls = 'choice', note = '', mark = letters[i] || String(i + 1);
        if (answered && choice.original === q.answer) {
          cls += ' correct locked'; mark = '&#10003;';
          note = '<span class="choice-note">&#10003; Correct answer</span>';
        } else if (answered && i === quiz.chosen) {
          cls += ' wrong locked'; mark = '&#10007;';
          note = '<span class="choice-note">&#10007; Your answer</span>';
        } else if (answered) cls += ' locked';
        var removed = quiz.eliminated.indexOf(i) >= 0;
        var tried = quiz.triedWrong.indexOf(i) >= 0;
        if (!answered && removed) {
          cls += ' eliminated locked'; mark = '&#10007;';
          note = '<span class="choice-note">Removed by ' +
            escapeHtml((POWER_UP_BY_ID[quiz.eliminationId] || {}).name || 'a power-up') + '</span>';
        } else if (!answered && tried) {
          cls += ' eliminated locked'; mark = '&#10007;';
          note = '<span class="choice-note">Second Chance: not this one. Try again.</span>';
        }
        var choiceOff = answered || removed || tried;
        /* The letter is the real button and the row around it is tappable,
           so a highlighted term inside the choice can be its own button
           instead of a button nested in a button. */
        return '<div class="' + cls + '" data-choice="' + i + '">' +
          '<button type="button" class="choice-letter" data-action="choice" data-index="' + i + '"' +
          (choiceOff ? ' disabled' : '') + ' aria-label="Choose ' + (letters[i] || i + 1) + ': ' +
          escapeHtml(choice.text) + '">' + mark + '</button>' +
          '<div class="choice-body">' + terms(choice.text) + note + '</div></div>';
      }).join('') + '</div>' +
      (answered
        ? '<div class="feedback ' + (record.correct ? 'good' : 'bad') + '" role="status">' +
          /* Verdict first, teaching next, rewards below (Round 6, N1):
             the reward chips used to sit between the verdict and the
             explanation, and focus jumped past all of it to Next. */
          '<div class="feedback-head" tabindex="-1">' +
          (record.correct ? '&#10003; Correct' : '&#10007; Not quite') + '</div>' +
          answerTeaching(item, record, quiz.chosen, letters) +
          '<div class="reward-row"><span class="xp-chip">+' + record.xp + ' XP' +
          (record.bonus && record.xp ? ' (includes +' + record.bonus + ' streak bonus)' : '') + '</span>' +
          '<span class="coin-chip">' + coinIcon() + ' +' + record.coins + ' coins</span>' +
          (record.notes && record.notes.length
            ? '<ul class="reward-notes">' + record.notes.map(function (n) {
                return '<li>' + escapeHtml(n) + '</li>'; }).join('') + '</ul>' : '') +
          '</div></div>' +
          '<div class="quiz-actions"><button type="button" class="quit-btn" data-action="quit-quiz">Quit quiz</button>' +
          '<button type="button" class="btn" id="next-btn" data-action="next">' +
          (quiz.index + 1 >= quiz.items.length ? 'See results' : 'Next question') + '</button></div>'
        : '<div class="quiz-actions"><button type="button" class="quit-btn" data-action="quit-quiz">Quit quiz</button>' +
          '<span class="small muted">Tap a highlighted term for its definition. It will not pick an answer.</span></div>') +
      '</div>';
  }

  function answerChoice(i) {
    if (!quiz || quiz.chosen !== null) return;
    var item = quiz.items[quiz.index];
    if (i < 0 || i >= item.choices.length) return;
    if (quiz.eliminated.indexOf(i) >= 0 || quiz.triedWrong.indexOf(i) >= 0) return;
    var q = item.question;
    var chosenOriginal = item.choices[i].original;
    var correct = chosenOriginal === q.answer;
    /* Second Chance first: a caught attempt records nothing, so totals,
       streaks, the missed list, XP, coins, and any armed multiplier are
       all untouched. Only the power-up is spent and the choice crossed
       out. */
    if (consumeSecondChance(save, correct, quiz.secondChanceUsed).secondChance) {
      quiz.secondChanceUsed = true;
      quiz.triedWrong.push(i);
      quiz.notice = 'Second Chance used. That attempt was not recorded. Pick another answer.';
      persist();
      render();
      sound.play('power-up');   // caught, not wrong: nothing was recorded
      return;
    }
    quiz.notice = null;
    var before = levelInfo(save.lifetimeXP).level;
    var result = applyAnswer(save, correct, q.id);
    var notes = [];
    if (result.multiplier === 'double-xp') notes.push('Double XP: ' + result.baseXP + ' XP became ' + result.xp + '.');
    if (result.multiplier === 'xp-boost') {
      notes.push('XP Boost: ' + result.baseXP + ' XP became ' + result.xp + '. ' +
        save.activeEffects.xpBoostQuestionsLeft + ' boosted questions left.');
    }
    if (result.multiplier === 'high-rep-challenge') {
      notes.push(correct
        ? 'High Rep Challenge landed: triple XP plus ' + result.challengeCoins + ' bonus coins.'
        : 'High Rep Challenge missed: 0 XP and 0 coins for this question. Nothing you owned was taken away.');
    }
    if (result.milestoneCoins) notes.push('Streak of ' + result.streak + ': +' + result.milestoneCoins + ' milestone coins.');
    if (result.rushCoins) {
      notes.push('Coin Rush: +' + result.rushCoins + ' coins. ' +
        save.activeEffects.coinRushCorrectLeft + ' correct answers left on it.');
    }
    if (result.shieldUsed) notes.push('Streak Shield spent. Your streak of ' + result.streak + ' stands.');
    if (result.powerUpEarned) {
      quiz.powerUpsEarned.push(result.powerUpEarned);
      notes.push('Power-up earned: ' + POWER_UP_BY_ID[result.powerUpEarned].name + '.');
    }
    quiz.chosen = i;
    quiz.answers[quiz.index] = {
      id: q.id, chosen: chosenOriginal, correct: correct, xp: result.xp,
      bonus: result.bonus, coins: result.coins, notes: notes
    };
    quiz.xpEarned += result.xp;
    quiz.coinsEarned += result.coins;
    persist();
    render();
    var feedbackEl = app.querySelector('.feedback');
    if (feedbackEl) feedbackEl.classList.add('fresh');
    var labelledVisual = app.querySelector('.quiz-visual.labelled');
    if (labelledVisual) labelledVisual.classList.add('draw-in');
    var row = app.querySelector('.choice[data-choice="' + i + '"]');
    if (correct) {
      /* Bigger at a streak milestone or a landed challenge, ordinary
         otherwise. The burst starts at the answer itself. */
      celebrate({
        origin: elementCenter(row),
        intensity: (result.milestoneCoins || result.challengeCoins) ? 2 : 1,
        xp: result.xp, coins: result.coins,
        levelUp: levelInfo(save.lifetimeXP).level > before
      });
    } else {
      wrongFeedback(row);
    }
    /* One answer sound per final answer: a milestone streak replaces
       the ordinary correct tone instead of stacking on it. A level-up
       follows once, briefly after, so both moments are heard. */
    sound.play(correct
      ? (isStreakMilestone(result.streak) ? 'streak' : 'correct') : 'wrong');
    var after = levelInfo(save.lifetimeXP).level;
    if (after > before) { toast('Level ' + after + '. Nice work.'); sound.play('level-up', 0.32); }
    /* Focus lands on the verdict, never on Next (Round 6, N1): Next
       sits below the whole teaching block, so focusing it scrolled
       straight past the explanation. The verdict is focused without
       scrolling, then nudged below the sticky header only when it
       would be covered or off-screen. Next stays in normal tab order.
       The Second Chance path returned far above, so this can never
       run for a caught attempt. */
    var verdict = app.querySelector('.feedback-head');
    if (verdict) {
      verdict.focus({ preventScroll: true });
      var head = document.querySelector('.site-header');
      var hh = head ? head.offsetHeight : 0;
      var vTop = verdict.getBoundingClientRect().top;
      if (vTop < hh + 12 || vTop > window.innerHeight) window.scrollBy(0, vTop - hh - 12);
    }
  }

  function nextQuestion() {
    if (quiz.index + 1 < quiz.items.length) {
      quiz.index++; quiz.chosen = null; resetQuestionPowerUps();
      render();
      pulseClass(app, 'question-in');
      window.scrollTo(0, 0);
      var h = app.querySelector('h1'); if (h) h.focus();
      return;
    }
    var justFinished = false;
    if (!quiz.finished) {
      justFinished = true;
      quiz.finished = true;
      var score = quiz.answers.filter(function (a) { return a && a.correct; }).length;
      quiz.finishRewards = finishRoundRewards(save, score, quiz.items.length);
      quiz.coinsEarned += quiz.finishRewards.coins;
      quiz.powerUpsEarned = quiz.powerUpsEarned.concat(quiz.finishRewards.powerUpsEarned);
      recordHistory(save, quiz.label, score, quiz.items.length, quiz.xpEarned, null, quiz.questionSet);
      persist();
      lastResult = quiz;
    }
    practiceView = 'results';
    screen = 'results';
    render();
    window.scrollTo(0, 0);
    if (quiz.finishRewards && quiz.finishRewards.perfect) {
      celebrate({ intensity: 3, xp: quiz.xpEarned, coins: quiz.coinsEarned,
        origin: elementCenter(app.querySelector('.score-hero')) });
    }
    if (justFinished) sound.play('finish');   // the guard above makes this once per run
    var heading = app.querySelector('h1'); if (heading) heading.focus();
  }

  /* ---------- results ---------- */
  function renderResults() {
    var r = lastResult;
    if (!r) { screen = 'home'; renderHome(); return; }
    var score = r.answers.filter(function (a) { return a && a.correct; }).length;
    var pct = Math.round(score / r.items.length * 100);
    var byChapter = {}, chapterOrder = [];
    r.items.forEach(function (item, i) {
      var key = item.question.chapter || '';
      if (!byChapter[key]) {
        byChapter[key] = { name: labelFor(item.question), right: 0, total: 0 };
        chapterOrder.push(key);
      }
      byChapter[key].total++;
      if (r.answers[i] && r.answers[i].correct) byChapter[key].right++;
    });
    chapterOrder.sort(function (a, b) {
      var ca = CHAPTERS[a], cb = CHAPTERS[b];
      if (ca && cb && ca.number != null && cb.number != null) return ca.number - cb.number;
      return ca ? -1 : cb ? 1 : 0;
    });
    var missed = r.items.map(function (item, i) { return { item: item, answer: r.answers[i] }; })
      .filter(function (x) { return x.answer && !x.answer.correct; });

    app.innerHTML = '<div class="quiz-wrap">' +
      '<section class="card score-hero"><p class="muted" style="margin:0">' + escapeHtml(r.label) +
      ' &middot; ' + questionSetLabel(r.questionSet) + ' set</p>' +
      '<h1 tabindex="-1" class="score-big">' + score + ' / ' + r.items.length + '</h1>' +
      '<p><strong>' + pct + '%</strong> &middot; <span class="xp-chip">+' + r.xpEarned + ' XP earned</span> ' +
      '<span class="coin-chip">' + coinIcon() + ' +' + (r.coinsEarned || 0) + ' coins earned</span></p>' +
      (r.finishRewards && (r.finishRewards.coins || r.powerUpsEarned.length)
        ? '<p class="small muted reward-summary">' +
          (r.finishRewards.finishCoins ? 'Finishing bonus +' + r.finishRewards.finishCoins + ' coins. ' : '') +
          (r.finishRewards.perfectCoins ? 'Perfect round +' + r.finishRewards.perfectCoins + ' coins. ' : '') +
          (r.powerUpsEarned.length ? 'Power-ups earned: ' + escapeHtml(r.powerUpsEarned.map(function (id) {
            return (POWER_UP_BY_ID[id] || {}).name || id; }).join(', ')) + '.' : '') + '</p>' : '') +
      '<p class="muted">' + (pct === 100 ? 'A clean sweep.' : pct >= 80 ? 'Strong run.' :
        pct >= 60 ? 'Solid. The review below is where the rest lives.' :
        'Good first pass. Read the review, then retry the missed ones.') + '</p>' +
      '<div style="text-align:left;max-width:440px;margin:16px auto 0">' + levelBar() + '</div>' +
      '<div class="btn-row" style="justify-content:center">' +
      (missed.length ? '<button type="button" class="btn" data-action="retry-result">Retry ' + missed.length + ' missed</button>' : '') +
      (r.mode === 'retry' ? '' : '<button type="button" class="btn secondary" data-action="start" data-mode="' +
        escapeHtml(r.mode) + '"' + (r.chapterId ? ' data-chapter="' + escapeHtml(r.chapterId) + '"' : '') +
        ' data-question-set="' + normalizeQuestionSet(r.questionSet) + '">Play again</button>') +
      '<button type="button" class="btn secondary" data-action="back-home">Back home</button>' +
      '</div></section>' +

      '<section class="section card"><h2>Chapter by chapter</h2>' +
      chapterOrder.map(function (k) {
        var c = byChapter[k];
        return '<div class="chapter-row"><span>' + escapeHtml(c.name) + '</span>' +
          '<span class="chapter-score">' + c.right + ' / ' + c.total + '</span>' +
          '<div class="progress" role="progressbar" aria-label="' + escapeHtml(c.name) +
          '" aria-valuemin="0" aria-valuemax="' + c.total + '" aria-valuenow="' + c.right + '">' +
          '<div style="width:' + Math.round(c.right / c.total * 100) + '%"></div></div></div>';
      }).join('') + '</section>' +

      (missed.length
        ? '<section class="section"><h2>Review what you missed</h2>' + missed.map(function (x) {
            var q = x.item.question;
            return '<article class="missed-item"><span class="chapter-tag">' + escapeHtml(labelFor(q)) + '</span>' +
              '<h3>' + terms(q.q) + '</h3>' +
              '<p class="your-answer">&#10007; You picked: ' + terms(q.choices[x.answer.chosen]) + '</p>' +
              (wrongReasonFor(q, x.answer.chosen)
                ? '<div class="wrong-why"><strong class="wrong-why-head">Why that is wrong</strong><p>' +
                  terms(wrongReasonFor(q, x.answer.chosen)) + '</p></div>' : '') +
              '<p class="right-answer">&#10003; Correct: ' + terms(q.choices[q.answer]) + '</p>' +
              (q.why ? '<p style="margin:0">' + terms(q.why) + '</p>' : '') + '</article>';
          }).join('') + '</section>'
        : '<section class="section card"><h2>Nothing missed</h2><p style="margin:0">Every question right. ' +
          'Try All chapters, or come back when the next chapter lands.</p></section>') +
      '</div>';
  }

  function activeEffectsText() {
    var a = save.activeEffects, parts = [];
    if (a.doubleXP) parts.push('Double XP');
    if (a.challenge) parts.push('High Rep Challenge');
    if (a.streakShield) parts.push('Streak Shield');
    if (a.secondChance) parts.push('Second Chance');
    if (a.coinRushCorrectLeft) parts.push('Coin Rush (' + a.coinRushCorrectLeft + ' correct left)');
    if (a.xpBoostQuestionsLeft) parts.push('XP Boost (' + a.xpBoostQuestionsLeft + ' questions left)');
    return parts.join(', ');
  }

  /* ---------- progress / profile ---------- */
  /* ---------- flashcards ----------
     The Healthcare Core Facts pattern in NASM colours: one card, tap to
     flip, Know it or Review again, filters and shuffle above it. Only
     the face showing is ever in the page, so the answer and the
     labelled diagram are not sitting hidden in the markup before the
     flip; the flip is a short turn-in animation on the new face.
     Dotted terms are real buttons with their own action, so tapping a
     definition never flips the card. */
  function fcDeck() {
    var deck = filterFlashcards(CARDS, save.cardMarks,
      { category: fc.category, onlyLearning: fc.onlyLearning, questionSet: save.questionSet });
    if (fc.shuffled && fc.order) {
      var byId = {};
      deck.forEach(function (c) { byId[c.id] = c; });
      var ordered = fc.order.map(function (id) { return byId[id]; }).filter(Boolean);
      deck.forEach(function (c) { if (fc.order.indexOf(c.id) < 0) ordered.push(c); });
      deck = ordered;
    }
    fc.index = Math.max(0, Math.min(fc.index, Math.max(0, deck.length - 1)));
    return deck;
  }
  function fcMove(step) {
    var deck = fcDeck();
    if (!deck.length) return;
    fc.index = (fc.index + step + deck.length) % deck.length;
    fc.flipped = false;
    render();
  }
  function fcMark(mark) {
    var deck = fcDeck();
    if (!deck.length) return;
    var card = deck[fc.index];
    var beforeLevel = levelInfo(save.lifetimeXP).level;
    var done = markCard(save, card.id, mark);
    if (!done.ok) return;
    persist();
    fc.flipped = false;
    /* Marking moves on. In the Review again filter a known card leaves
       the deck, so the same index is already the next card. */
    var after = fcDeck();
    if (after.length && !(fc.onlyLearning && mark === 'known'))
      fc.index = (fc.index + 1) % after.length;
    render();
    if (done.xp) toast('Know it. +' + done.xp + ' XP, the one time this card pays.');
    if (levelInfo(save.lifetimeXP).level > beforeLevel) sound.play('level-up');
  }
  function renderCards() {
    var pool = filterFlashcards(CARDS, save.cardMarks, { questionSet: save.questionSet });
    var deck = fcDeck();
    var overall = cardStats(pool, save.cardMarks);
    function chip(action, value, picked, label) {
      return '<button type="button" class="shop-chip' + (picked ? ' selected' : '') +
        '" data-action="' + action + '"' + (value != null ? ' data-value="' + escapeHtml(value) + '"' : '') +
        ' aria-pressed="' + (picked ? 'true' : 'false') + '">' + escapeHtml(label) + '</button>';
    }
    var categories = [{ id: 'all', name: 'All cards' }]
      .concat(DATA.chapters.filter(function (c) {
        return CARDS.some(function (x) { return x.category === c.id; });
      }).map(function (c) {
        return { id: c.id, name: c.number != null ? 'Chapter ' + c.number : c.title };
      }))
      .concat([{ id: 'terminology', name: 'Terminology' }]);
    var html = '<p class="eyebrow">Flashcards</p><h1 tabindex="-1">The chapters, as cards.</h1>' +
      '<p class="muted">Tap a card to flip it. Dotted words open their definition without ' +
      'flipping, and a diagram keeps its labels hidden until the flip. Chapter cards follow ' +
      'your picked question set; terminology is always here. Keyboard: arrow keys move, ' +
      'K marks Know it, R marks Review again.</p>' +
      '<p class="fc-stats"><strong>' + overall.known + ' known</strong> &middot; ' +
      overall.learning + ' to review again &middot; ' + overall.unmarked + ' unmarked, of ' +
      overall.total + ' cards in the ' + questionSetLabel(save.questionSet) + ' set</p>' +
      '<div class="fc-filters"><div class="appearance-row" role="group" aria-label="Card category">' +
      categories.map(function (c) {
        return chip('fc-category', c.id, fc.category === c.id, c.name);
      }).join('') + '</div>' +
      '<div class="appearance-row">' +
      chip('fc-learning', null, fc.onlyLearning, 'Review again only') +
      chip('fc-shuffle', null, fc.shuffled, fc.shuffled ? 'Shuffled, shuffle again' : 'Shuffle') +
      (fc.shuffled ? chip('fc-unshuffle', null, false, 'Back in order') : '') +
      '</div>' +
      '<div class="appearance-row" role="group" aria-label="Question set">' +
      ['original', 'expanded'].map(function (setName) {
        return '<button type="button" class="shop-chip' +
          (save.questionSet === setName ? ' selected' : '') +
          '" data-action="question-set" data-question-set="' + setName +
          '" aria-pressed="' + (save.questionSet === setName ? 'true' : 'false') + '">' +
          questionSetLabel(setName) + ' set</button>';
      }).join('') + '</div></div>';
    if (!deck.length) {
      app.innerHTML = html + '<section class="card section"><h2>No cards here</h2><p style="margin:0">' +
        (fc.onlyLearning
          ? 'Nothing is marked Review again in this filter. Either it is all known, or nothing is marked yet.'
          : 'No cards in this filter yet.') + '</p></section>' + fcResetRow();
      return;
    }
    var card = deck[fc.index];
    var mark = save.cardMarks[card.id];
    var where = card.kind === 'term' ? 'Terminology'
      : (CHAPTERS[card.category] ? chapterLabel(CHAPTERS[card.category]) : card.category);
    var visual = card.questionId
      ? questionVisual(card.questionId, fc.flipped,
          'Diagram, labels hidden. Flip the card for the labelled version.')
      : '';
    html += '<p class="fc-position">Card ' + (fc.index + 1) + ' of ' + deck.length +
      (mark ? ' &middot; <span class="fc-mark fc-mark-' + mark + '">' +
        (mark === 'known' ? 'Know it' : 'Review again') + '</span>' : '') + '</p>' +
      '<div class="progress fc-bar" role="progressbar" aria-label="Cards in this deck" aria-valuemin="0" ' +
      'aria-valuemax="' + deck.length + '" aria-valuenow="' + (fc.index + 1) + '"><div style="width:' +
      Math.round((fc.index + 1) / deck.length * 100) + '%"></div></div>' +
      '<div class="flashcard' + (fc.flipped ? ' flipped' : '') + '" id="flashcard">' +
      (fc.flipped
        ? '<div class="flashcard-face flashcard-back"><p class="fc-kicker">Answer &middot; ' +
          escapeHtml(where) + '</p>' +
          '<p class="fc-back-text"><strong>' + terms(card.back) + '</strong></p>' +
          (card.detail ? '<p class="fc-detail">' + terms(card.detail) + '</p>' : '') +
          visual + '<p class="fc-hint">Tap to flip back</p></div>'
        : '<div class="flashcard-face flashcard-front"><p class="fc-kicker">' + escapeHtml(where) + '</p>' +
          '<p class="fc-front-text">' + flashcardFrontHTML(card, TERM_INDEX, MATCHER) + '</p>' +
          visual + '<p class="fc-hint">Tap to flip</p></div>') +
      '</div>' +
      '<div class="fc-actions">' +
      '<button type="button" class="btn secondary" data-action="fc-prev" aria-label="Previous card">&larr; Previous</button>' +
      '<button type="button" class="btn secondary" data-action="fc-flip" aria-pressed="' +
      (fc.flipped ? 'true' : 'false') + '">' + (fc.flipped ? 'Show the front' : 'Flip the card') + '</button>' +
      '<button type="button" class="btn fc-review" data-action="fc-mark" data-mark="learning">Review again</button>' +
      '<button type="button" class="btn" data-action="fc-mark" data-mark="known">Know it</button>' +
      '<button type="button" class="btn secondary" data-action="fc-next" aria-label="Next card">Next &rarr;</button></div>' +
      '<p class="small muted">Marking a card moves to the next one. The first time a card is ' +
      'ever marked Know it, it pays ' + FLASHCARD_XP + ' XP. Cards never pay coins, so the quiz ' +
      'stays the way to earn the shop. Markings save on this device and ride in your backup code.</p>';
    app.innerHTML = html + fcResetRow();
  }
  function fcResetRow() {
    return fc.confirmingReset
      ? '<div class="reset-box"><p><strong>Clear every card marking?</strong> XP already earned ' +
        'stays, and a card that paid its 2 XP never pays it again.</p>' +
        '<div class="btn-row"><button type="button" class="btn danger" data-action="fc-reset-confirm">Yes, clear markings</button>' +
        '<button type="button" class="btn secondary" data-action="fc-reset-cancel">Keep markings</button></div></div>'
      : '<div class="btn-row"><button type="button" class="btn secondary small-btn" data-action="fc-reset">Reset flashcard markings</button></div>';
  }

  function renderProfile() {
    var summary = questionSetSummary(DATA, save.questionSet);
    app.innerHTML =
      '<h1 tabindex="-1">Progress</h1>' +
      '<p class="muted">Saved on this device only. ' + escapeHtml(chapterSummary(DATA.chapters)) +
      ', and adding chapters never resets any of this. You are using the <strong>' +
      summary.label + ' set</strong> (' + escapeHtml(summary.countsText) +
      '). You can change it on the Quiz tab, and switching never changes your progress.</p>' +
      '<div class="card level-card">' + levelBar() + '</div>' +
      '<section class="section shop-top">' +
      '<div class="character-card">' +
      characterSVG(save.equipped, { label: 'Your athlete, as currently dressed', appearance: save.appearance }) + '</div>' +
      '<div class="card"><h2>Your athlete</h2>' +
      '<p><strong>' + save.spendableXP + ' spendable XP</strong> &middot; <strong>' +
      save.coins + ' coins</strong> &middot; ' + save.ownedItems.length + ' of ' +
      SHOP_ITEMS.length + ' items owned.</p>' +
      '<ul class="equipped-list">' + SHOP_SLOTS.map(function (slot) {
        return '<li><span class="muted">' + slot.name + '</span><strong>' +
          escapeHtml((ITEM_BY_ID[save.equipped[slot.id]] || {}).name || 'Default') + '</strong></li>';
      }).join('') + '</ul>' +
      '<div class="btn-row"><button type="button" class="btn" data-action="nav" ' +
      'data-screen="shop">Open the shop</button></div>' +
      '<p class="small muted">Skin tone, hair, body, build, and height are free to ' +
      'change any time, at the top of the shop.</p></div></section>' +
      '<section class="section card"><h2>Power-ups</h2>' +
      '<p class="muted">Earned at streaks and on strong rounds, or bought at fixed coin prices. ' +
      'Armed boosts are saved with everything else.</p><ul class="equipped-list">' +
      POWER_UPS.map(function (item) {
        return '<li><span class="muted">' + escapeHtml(item.name) + '</span><strong>x' +
          save.powerUps[item.id] + '</strong></li>';
      }).join('') + '</ul>' +
      (activeEffectsText() ? '<p class="small" style="margin:10px 0 0"><strong>Armed now:</strong> ' +
        escapeHtml(activeEffectsText()) + '</p>' : '') + '</section>' +
      '<section class="section"><h2>Your numbers</h2>' + statsGrid() +
      '<p class="small muted" style="margin:10px 0 0">Flashcards: ' +
      cardStats(CARDS, save.cardMarks).known + ' known, ' +
      cardStats(CARDS, save.cardMarks).learning + ' to review again, of ' + CARDS.length +
      ' cards across both sets. Markings ride in your backup code.</p></section>' +

      '<section class="section card"><h2>Recent runs</h2>' +
      (save.history.length
        ? '<ul class="history-list">' + save.history.slice(0, 15).map(function (h) {
            return '<li><span>' + escapeHtml(h.mode) +
              (h.set ? ' <span class="muted small">' + questionSetLabel(h.set) + ' set</span>' : '') +
              (h.date ? ' <span class="muted small">' + escapeHtml(h.date) + '</span>' : '') + '</span>' +
              '<span class="history-score">' + h.score + ' / ' + h.total +
              (h.xp ? ' <span class="muted small">+' + h.xp + ' XP</span>' : '') + '</span></li>';
          }).join('') + '</ul>'
        : '<p style="margin:0" class="muted">No finished runs yet. A Quick 10 is a good first one.</p>') +
      '</section>' +

      '<section class="section card"><h2>Backup and restore</h2>' +
      '<p class="muted">Progress lives in this browser, so keep a backup code somewhere safe. ' +
      'Paste it on another device, or after clearing browser data, to bring everything back. ' +
      'Clearing Safari website data erases the save if you do not have the code.</p>' +
      '<label class="field-label" for="backup-out">Your backup code</label>' +
      '<textarea class="code-box" id="backup-out" readonly rows="4">' + escapeHtml(encodeBackup(save)) + '</textarea>' +
      '<div class="btn-row"><button type="button" class="btn secondary" data-action="copy-backup">Copy backup code</button></div>' +
      '<label class="field-label" for="backup-in">Restore from a code</label>' +
      '<textarea class="code-box" id="backup-in" rows="4" placeholder="Paste a NASM Study Guide backup code">' +
      escapeHtml(backupInValue) + '</textarea>' +
      '<div class="btn-row"><button type="button" class="btn" data-action="import-backup">Restore progress</button></div>' +
      (profileMsg ? '<p class="form-msg ' + profileMsg.kind + '" role="status">' + escapeHtml(profileMsg.text) + '</p>' : '') +
      '<p class="small muted" style="margin:12px 0 0">Restoring replaces the progress on this device with the code you paste, question set included. ' +
      'A code made before the two sets existed still restores and lands on the Original set, and a code made before the shop keeps every number, with spendable XP starting at the lifetime XP in the code. ' +
      'A code from a version with more chapters still works here. Questions this version does not have yet are kept in the save and simply not shown.</p>' +
      '</section>' +

      '<section class="section card"><h2>Reset</h2>' +
      '<p class="muted">Wipe XP, levels, streaks, history, the missed list, coins, power-ups, and every bought item on this device, and go back to the Original set with a fresh starter set of power-ups.</p>' +
      (confirmingReset
        ? '<div class="reset-box"><p><strong>Reset everything?</strong> This cannot be undone unless you kept a backup code.</p>' +
          '<div class="btn-row"><button type="button" class="btn danger" data-action="reset-confirm">Yes, reset my progress</button>' +
          '<button type="button" class="btn secondary" data-action="reset-cancel">Keep my progress</button></div></div>'
        : '<button type="button" class="btn danger" data-action="reset-ask">Reset progress</button>') +
      '</section>';
  }

  /* ---------- shop and character ---------- */
  function coinIcon() {
    return '<svg class="coin-icon" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10" fill="#14506b" stroke="#3fd8e8" stroke-width="2.4"/>' +
      '<path d="M5 12h4l2-4 3 8 2-4h3" fill="none" stroke="#5ee6b0" stroke-width="2.2" ' +
      'stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }

  /* Free customization, next to the athlete it changes. Traits a
     person picks for themselves, every combination allowed, nothing
     priced and nothing locked behind a level. Swatches carry their
     name for a screen reader and a tick when picked, so the choice is
     never colour alone. */
  function appearancePicker() {
    var a = save.appearance;
    function button(field, value, picked, inner, extra) {
      return '<button type="button" class="' + (extra && extra.swatch ? 'swatch' : 'shop-chip') +
        (picked ? ' selected' : '') + '" data-action="appearance" data-field="' + field +
        '" data-value="' + value + '" aria-pressed="' + (picked ? 'true' : 'false') + '"' +
        (extra && extra.label ? ' aria-label="' + escapeHtml(extra.label) + '" title="' +
          escapeHtml(extra.label) + '"' : '') +
        (extra && extra.swatch ? ' style="--swatch:' + extra.swatch + '"' : '') +
        (extra && extra.disabled ? ' disabled' : '') + '>' + inner + '</button>';
    }
    function group(title, controls, note) {
      return '<div class="appearance-group"><h3>' + title + '</h3>' +
        '<div class="appearance-row">' + controls + '</div>' +
        (note ? '<p class="small muted">' + note + '</p>' : '') + '</div>';
    }
    function chips(field) {
      return APPEARANCE_OPTIONS[field].map(function (o) {
        return button(field, o.id, a[field] === o.id, escapeHtml(o.name));
      }).join('');
    }
    function swatches(field, colour) {
      return APPEARANCE_OPTIONS[field].map(function (o) {
        var picked = a[field] === o.id;
        return button(field, o.id, picked,
          picked ? '<span aria-hidden="true">&#10003;</span>' : '',
          { swatch: colour(o), label: o.name });
      }).join('');
    }
    /* A real range input, so a thumb, arrow keys, and a screen reader
       all work. Dragging redraws the athlete beside it live and only
       the release re-renders the shop previews, so the drag never
       loses its grip. The value and its word sit next to the label. */
    function slider(field, low, high) {
      var cfg = APPEARANCE_SLIDERS[field];
      return '<div class="appearance-group"><div class="appearance-slider-head">' +
        '<label for="appearance-' + field + '">' + cfg.name + '</label>' +
        '<output id="appearance-value-' + field + '" for="appearance-' + field + '">' +
        a[field] + ' &middot; ' + appearanceSliderLabel(field, a[field]) + '</output></div>' +
        '<input type="range" class="appearance-slider" id="appearance-' + field + '" ' +
        'data-appearance-slider="' + field + '" min="' + cfg.min + '" max="' + cfg.max +
        '" step="' + cfg.step + '" value="' + a[field] + '" aria-valuetext="' + a[field] +
        ', ' + appearanceSliderLabel(field, a[field]) + '">' +
        '<div class="appearance-slider-ends" aria-hidden="true"><span>' + low +
        '</span><span>' + high + '</span></div></div>';
    }
    var hijab = a.hairStyle === 'hijab';
    return '<div class="card appearance-card"><h2>Your athlete</h2>' +
      '<p class="small muted">Free, always: no coins, no level, and every combination ' +
      'is yours to pick. It is saved on this device and rides in your backup code, and ' +
      'everything in the shop fits the body you pick.</p>' +
      group('Skin tone', swatches('skin', function (o) { return o.base; })) +
      group('Hair', chips('hairStyle')) +
      group('Hair or hijab colour', swatches('hairColor', function (o) { return o.main; })) +
      group('Body', chips('body')) +
      slider('shape', 'Subtle', 'Defined') +
      slider('height', 'Shorter', 'Taller') +
      slider('build', 'Slim', 'Big') +
      group('Facial hair',
        APPEARANCE_OPTIONS.facialHair.map(function (o) {
          return button('facialHair', o.id, a.facialHair === o.id, escapeHtml(o.name),
            { disabled: hijab });
        }).join(''),
        hijab ? 'Hidden under a hijab. Your pick comes back with any other hair.'
              : 'In your picked hair colour.') +
      '<div class="appearance-group"><button type="button" class="btn secondary small-btn" ' +
      'data-action="appearance-reset">Back to the original athlete</button></div>' +
      '</div>';
  }

  /* Preview crops, so a cap card shows the head and a shoe card the feet
     instead of a tiny full figure. Every preview is the athlete as
     currently dressed, with just this item swapped in. */
  var PREVIEW_VIEW = {
    top: '52 70 216 215', bottom: '66 205 188 315', shoes: '62 425 196 105',
    hat: '98 2 124 128', glasses: '98 2 124 128', bag: '0 0 320 540',
    background: '0 0 320 540', effect: '0 0 320 540',
    /* A frame lives on the portrait edge, so its preview is the whole
       portrait on purpose. Any crop would cut off the thing being sold. */
    frame: '0 0 320 540',
    accessory: '0 0 320 540'
  };
  /* Accessories sit in different places, so one crop cannot serve them
     all: headphones on the head, bottle and rope on the floor, wrist
     gear at the hands, the rest on the torso. */
  var ACCESSORY_VIEW = {
    headphones: '98 2 124 128',
    bottle: '0 378 190 162', rope: '0 398 200 142',
    wristbands: '52 188 216 150', watch: '52 188 216 150',
    gloves: '52 188 216 150', armband: '42 118 190 168',
    towel: '66 66 196 196', stopwatch: '66 66 196 196',
    none: '52 70 216 215'
  };
  function previewView(item) {
    var view = item.slot === 'accessory'
      ? (ACCESSORY_VIEW[item.style] || PREVIEW_VIEW.accessory)
      : (PREVIEW_VIEW[item.slot] || '0 0 320 540');
    /* A shorter or taller athlete moves inside the portrait, so a crop
       follows the part it is selling instead of framing where the
       average athlete's cap used to be. Whole portraits never move. */
    var shift = heightShiftFor(save.appearance.height);
    if (!shift || view === '0 0 320 540') return view;
    var box = view.split(' ').map(Number);
    box[1] += heightShiftAt(shift, box[1] + box[3] / 2);
    /* A tall athlete's stage starts above zero, and a cap crop may too. */
    box[1] = Math.max(stageTopFor(shift), Math.min(540 - box[3], Math.round(box[1])));
    return box.join(' ');
  }
  function itemPreview(item) {
    if (item.slot === 'theme') {
      var c = item.swatch;
      return '<div class="item-preview"><svg viewBox="0 0 320 200" role="img" aria-label="' +
        escapeHtml(item.name) + ' colours">' +
        '<rect width="320" height="200" fill="' + c[0] + '"/>' +
        '<rect x="26" y="30" width="268" height="34" rx="12" fill="' + c[1] + '"/>' +
        '<rect x="26" y="82" width="190" height="26" rx="10" fill="' + c[2] + '" opacity=".9"/>' +
        '<rect x="26" y="126" width="128" height="26" rx="10" fill="' + c[3] + '" opacity=".9"/>' +
        '<circle cx="272" cy="139" r="24" fill="none" stroke="' + c[1] + '" stroke-width="6"/></svg></div>';
    }
    var preview = {};
    Object.keys(DEFAULT_EQUIPPED).forEach(function (k) { preview[k] = save.equipped[k]; });
    preview[item.slot] = item.id;
    return '<div class="item-preview">' +
      characterSVG(preview, { viewBox: previewView(item), label: item.name + ' preview', appearance: save.appearance }) + '</div>';
  }

  function itemCard(item) {
    var owned = save.ownedItems.indexOf(item.id) >= 0;
    var equipped = save.equipped[item.slot] === item.id;
    var action;
    if (equipped && DEFAULT_EQUIPPED[item.slot] === item.id) {
      action = '<button type="button" class="btn small-btn secondary" disabled>Equipped</button>';
    } else if (equipped) {
      action = '<button type="button" class="btn small-btn secondary" data-action="equip" data-id="' +
        item.id + '">Take off</button>';
    } else if (owned) {
      action = '<button type="button" class="btn small-btn" data-action="equip" data-id="' +
        item.id + '">Equip</button>';
    } else if (save.coins >= item.price) {
      action = '<button type="button" class="btn small-btn" data-action="buy" data-id="' +
        item.id + '">Buy for ' + item.price + ' coins</button>';
    } else {
      action = '<button type="button" class="btn small-btn secondary" disabled>Need ' +
        (item.price - save.coins) + ' more coins</button>';
    }
    var rarity = SHOP_RARITIES.filter(function (r) { return r.id === item.rarity; })[0] ||
      SHOP_RARITIES[0];
    var slotName = (SHOP_SLOTS.filter(function (x) { return x.id === item.slot; })[0] || {}).name || '';
    return '<article class="item-card' + (equipped ? ' equipped' : '') + '" style="--rarity:' +
      rarity.color + '">' + itemPreview(item) +
      '<p class="item-meta"><span class="rarity-badge">' + escapeHtml(rarity.name) + '</span>' +
      '<span class="small muted">' + escapeHtml(slotName) + '</span></p>' +
      '<h3>' + escapeHtml(item.name) + '</h3>' +
      '<p class="small muted item-desc">' + escapeHtml(item.desc) + '</p>' +
      '<p class="item-price">' + (equipped ? '<span class="equipped-tag">&#10003; Equipped</span>'
        : owned ? '<span class="owned-tag">Owned</span>'
        : item.price === 0 ? 'Free' : coinIcon() + ' ' + item.price + ' coins') + '</p>' +
      (item.slot === 'effect'
        ? '<button type="button" class="btn small-btn secondary preview-btn" ' +
          'data-action="preview-effect" data-id="' + item.id + '">Preview effect</button>' : '') +
      action + '</article>';
  }

  function powerUpCard(item) {
    var afford = save.coins >= item.price;
    return '<article class="item-card power-card">' +
      '<div class="power-card-icon">' + powerUpIcon(item) + '</div>' +
      '<p class="item-meta"><span class="power-tag">Power-up</span>' +
      '<span class="small muted">You have x' + save.powerUps[item.id] + '</span></p>' +
      '<h3>' + escapeHtml(item.name) + '</h3>' +
      '<p class="small muted item-desc">' + escapeHtml(item.desc) + '</p>' +
      '<p class="small power-earned"><strong>Earn one:</strong> ' + escapeHtml(item.earned) + '</p>' +
      '<p class="item-price">' + coinIcon() + ' ' + item.price + ' coins</p>' +
      '<button type="button" class="btn small-btn' + (afford ? '' : ' secondary') +
      '" data-action="buy-power-up" data-id="' + item.id + '"' + (afford ? '' : ' disabled') + '>' +
      (afford ? 'Buy one for ' + item.price + ' coins'
        : 'Need ' + (item.price - save.coins) + ' more coins') + '</button></article>';
  }

  function shopControls() {
    var categories = [{ id: 'power-ups', name: 'Power-ups', count: POWER_UPS.length }]
      .concat(SHOP_SLOTS.map(function (slot) {
        return { id: slot.id, name: slot.name,
          count: SHOP_ITEMS.filter(function (i) { return i.slot === slot.id; }).length };
      }))
      .concat([{ id: 'all', name: 'All cosmetics', count: SHOP_ITEMS.length }]);
    function options(list, picked) {
      return list.map(function (o) {
        return '<option value="' + o[0] + '"' + (picked === o[0] ? ' selected' : '') +
          '>' + escapeHtml(o[1]) + '</option>';
      }).join('');
    }
    return '<div class="shop-chips" role="group" aria-label="Shop category">' +
      categories.map(function (c) {
        var on = shopView.category === c.id;
        return '<button type="button" class="shop-chip' + (on ? ' selected' : '') +
          '" data-action="shop-category" data-category="' + c.id +
          '" aria-pressed="' + (on ? 'true' : 'false') + '">' + escapeHtml(c.name) +
          ' <span class="chip-count">' + c.count + '</span></button>';
      }).join('') + '</div>' +
      (shopView.category === 'power-ups' ? '' :
        '<div class="shop-filters">' +
        '<label>Rarity<select id="shop-rarity" data-shop-filter="rarity">' +
        options([['all', 'All rarities']].concat(SHOP_RARITIES.map(function (r) {
          return [r.id, r.name]; })), shopView.rarity) + '</select></label>' +
        '<label>Show<select id="shop-ownership" data-shop-filter="ownership">' +
        options([['all', 'Everything'], ['owned', 'Owned'], ['unowned', 'Not owned']],
          shopView.ownership) + '</select></label>' +
        '<label>Sort<select id="shop-sort" data-shop-filter="sort">' +
        options([['price-low', 'Price, low first'], ['price-high', 'Price, high first'],
          ['rarity', 'Rarity, Legendary first'], ['name', 'Name']], shopView.sort) +
        '</select></label></div>');
  }

  function renderShop() {
    var blocks = Math.floor(save.spendableXP / EXCHANGE_XP);
    var body;
    if (shopView.category === 'power-ups') {
      body = '<section class="section"><h2>Power-ups</h2>' +
        '<p class="muted">Study helpers, separate from the ' + SHOP_ITEMS.length +
        ' cosmetics. Earned at streaks and on strong rounds, or bought here at fixed coin ' +
        'prices. Nothing random, no timer, and no power-up can ever take coins or XP you ' +
        'already own. Arm them in the quiz, before you answer.</p>' +
        (activeEffectsText() ? '<p><strong>Armed now:</strong> ' +
          escapeHtml(activeEffectsText()) + '</p>' : '') +
        '<div class="item-grid">' + POWER_UPS.map(powerUpCard).join('') + '</div></section>';
    } else {
      var found = filterShopItems(SHOP_ITEMS, shopView, save.ownedItems);
      var shown = found.slice(0, shopLimit);
      var heading = shopView.category === 'all' ? 'All cosmetics'
        : (SHOP_SLOTS.filter(function (x) { return x.id === shopView.category; })[0] || {}).name || 'Cosmetics';
      body = '<section class="section"><h2>' + escapeHtml(heading) + '</h2>' +
        '<p class="small muted" role="status">' + (found.length
          ? 'Showing ' + shown.length + ' of ' + found.length + ' items.'
          : 'Nothing matches those filters yet.') + '</p>' +
        (found.length
          ? '<div class="item-grid">' + shown.map(itemCard).join('') + '</div>' +
            (found.length > shown.length
              ? '<div class="btn-row"><button type="button" class="btn secondary" ' +
                'data-action="shop-more">Show ' + Math.min(36, found.length - shown.length) +
                ' more</button></div>' : '')
          : '<div class="card"><p style="margin:0 0 12px">Try another rarity, or show everything.</p>' +
            '<button type="button" class="btn secondary" data-action="shop-clear">Clear filters</button></div>') +
        '</section>';
    }
    app.innerHTML =
      '<h1 tabindex="-1">Shop</h1>' +
      '<p class="muted">Cosmetics and study power-ups, at fixed prices, bought with coins you earn by studying. ' +
      'No real money and nothing random. Your level runs on lifetime XP, so exchanging and ' +
      'spending never lowers it.</p>' +
      '<section class="shop-top">' +
      '<div class="character-card" data-athlete-stage>' + characterSVG(save.equipped, { label: 'Your athlete, as currently dressed', appearance: save.appearance }) + '</div>' +
      '<div class="shop-side">' + appearancePicker() +
      '<div class="card exchange-card"><h2>Coins and XP</h2>' +
      '<p>You have <strong>' + save.coins + ' coins</strong> and <strong>' +
      save.spendableXP + ' spendable XP</strong>. <strong>' + EXCHANGE_XP + ' XP = ' +
      EXCHANGE_COINS + ' coin.</strong> Lifetime XP (' + save.lifetimeXP +
      ') and your level stay exactly as they are.</p>' +
      '<p class="small muted">Coins also land directly: 2 per correct answer, +5 at a streak ' +
      'of 5, +10 at 10 and every 10 after, a finishing bonus, and more for a perfect round. ' +
      'A normal Quick 10, 8 right with the two misses breaking the streaks, pays 96 XP and ' +
      '20 direct coins: 39 coins in all once the XP is exchanged. A perfect Quick 10 pays 72 coins in all.</p>' +
      '<div class="btn-row">' +
      [50, 100, 250].map(function (n) {
        return '<button type="button" class="btn secondary small-btn" data-action="exchange" data-amount="' +
          n + '"' + (save.spendableXP >= n ? '' : ' disabled') + '>' + n + ' XP &rarr; ' +
          (n / EXCHANGE_XP * EXCHANGE_COINS) + ' coins</button>';
      }).join('') +
      '<button type="button" class="btn small-btn" data-action="exchange" data-amount="all"' +
      (blocks ? '' : ' disabled') + '>Exchange all' +
      (blocks ? ' (' + blocks * EXCHANGE_XP + ' XP &rarr; ' + blocks * EXCHANGE_COINS + ' coins)' : '') +
      '</button></div>' +
      '<p class="small muted" style="margin:12px 0 0">Owned: ' + save.ownedItems.length + ' of ' +
      SHOP_ITEMS.length + ' cosmetics, plus your power-ups.</p></div></div></section>' +
      shopControls() + body;
  }

  /* ---------- answer effects ----------
     One small engine, 17 families. The item carries its own fx and
     colors, EFFECT_ANIMATIONS says how many pieces a family uses, and
     the stylesheet gives each family its own shape and motion: radial
     streaks, pulse lines, rings, falling confetti, rising aura columns,
     flat ripples, starfall, orbs, comets, ribbons, a shockwave, bolts,
     flames, fireworks, prism shards, a launch trail, and a nebula.
     Decoration only, every time: pointer events are off, the layer
     removes itself, Next is never covered or delayed, and the whole
     thing is skipped for anyone who asks their device for reduced
     motion. The static feedback (marks, labels, XP and coin chips) is
     in the page either way, so nothing is carried by motion alone. */
  function reducedMotion() {
    return !!(window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function elementCenter(el) {
    if (!el || !el.getBoundingClientRect) return null;
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function pulseClass(el, cls) {
    if (!el || reducedMotion()) return;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  }
  function celebrate(options) {
    options = options || {};
    if (reducedMotion()) return false;
    var item = options.item || ITEM_BY_ID[save.equipped.effect] || {};
    var fx = EFFECT_ANIMATIONS[item.fx] ? item.fx : 'spark';
    var colors = item.colors && item.colors.length ? item.colors : ['#3fd8e8'];
    var intensity = Math.min(3, Math.max(1, options.intensity || 1));
    var origin = options.origin ||
      { x: window.innerWidth / 2, y: window.innerHeight * 0.38 };
    var count = Math.round(EFFECT_ANIMATIONS[fx].count * [1, 1.6, 2.4][intensity - 1]);
    var layer = document.createElement('div');
    layer.className = 'fx-layer fx-' + fx;
    layer.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < count; i++) {
      var bit = document.createElement('span');
      bit.className = 'fx-particle';
      var color = colors[i % colors.length];
      var angle = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      var reach = 80 + Math.random() * 130 + intensity * 25;
      var x = origin.x, y = origin.y;
      /* Where a family starts is half of what makes it itself. */
      if (fx === 'confetti' || fx === 'starfall') {
        x = origin.x + (Math.random() - 0.5) * Math.min(560, window.innerWidth * 0.9);
        y = Math.max(-20, origin.y - 220 - Math.random() * 120);
      } else if (fx === 'aura' || fx === 'flame' || fx === 'orbs' || fx === 'launch') {
        x = origin.x + (Math.random() - 0.5) * (fx === 'launch' ? 70 : 300);
        y = origin.y + 50 + Math.random() * 60;
      } else if (fx === 'lightning') {
        x = i % 2 ? window.innerWidth - 30 - Math.random() * 70 : 30 + Math.random() * 70;
        y = Math.max(40, origin.y - 140 + Math.random() * 120);
      } else if (fx === 'fireworks') {
        x = origin.x + [-170, 0, 170][i % 3];
        y = origin.y - 60 + (i % 3 === 1 ? -50 : 20);
        angle = (Math.floor(i / 3) / Math.max(1, Math.ceil(count / 3))) * Math.PI * 2;
      } else if (fx === 'comet' || fx === 'ribbons') {
        x = origin.x - 220 + Math.random() * 120;
        y = origin.y - 150 + Math.random() * 240;
      } else if (fx === 'pulse') {
        y = origin.y + (i - (count - 1) / 2) * 20;
      } else if (fx === 'prism' || fx === 'nebula') {
        x = origin.x + (Math.random() - 0.5) * 260;
        y = origin.y + (Math.random() - 0.5) * 180;
      }
      bit.style.left = x + 'px';
      bit.style.top = y + 'px';
      bit.style.setProperty('--fx-color', color);
      bit.style.setProperty('--dx', Math.round(Math.cos(angle) * reach) + 'px');
      bit.style.setProperty('--dy', Math.round(Math.sin(angle) * reach * 0.78) + 'px');
      bit.style.setProperty('--drift', Math.round(Math.random() * 140 - 70) + 'px');
      bit.style.setProperty('--rot', Math.round(angle * 180 / Math.PI) + 'deg');
      bit.style.setProperty('--spin', Math.round(Math.random() * 540 - 270) + 'deg');
      bit.style.setProperty('--scale', (0.7 + Math.random() * 0.9).toFixed(2));
      bit.style.setProperty('--i', i);
      bit.style.animationDelay =
        ((fx === 'rings' || fx === 'ripple' || fx === 'pulse') ? i * 0.13
          : Math.random() * 0.22) + 's';
      if (fx === 'pulse') {
        bit.innerHTML = '<svg viewBox="0 0 180 44" aria-hidden="true">' +
          '<path d="M2 22h48l10-16 14 32 10-16h30l8-10 10 20 8-10h38" fill="none" stroke="' +
          color + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      }
      layer.appendChild(bit);
    }
    /* The rising reward numbers. The same numbers sit still in the
       feedback chips, so this is a flourish, never the only copy. */
    if (options.xp != null || options.coins != null || options.label) {
      var pop = document.createElement('div');
      pop.className = 'fx-reward';
      pop.textContent = options.label ||
        ('+' + (options.xp || 0) + ' XP' +
          (options.coins ? '  +' + options.coins + ' coins' : ''));
      pop.style.left = origin.x + 'px';
      pop.style.top = Math.max(24, origin.y - 18) + 'px';
      layer.appendChild(pop);
    }
    document.body.appendChild(layer);
    setTimeout(function () { layer.remove(); }, 2100);
    /* Round 10: a soft screen-rim glow rides with the equipped effect —
       600ms at a soft peak, 900ms for the level-up variant, thin rim
       plus a soft inset in the effect's own first colour. Presentation
       only; the particle layer above is unchanged. */
    var glow = document.createElement('div');
    glow.className = 'celebration-glow' + (options.levelUp ? ' celebration-strong' : '');
    glow.setAttribute('aria-hidden', 'true');
    glow.style.setProperty('--fx-c1', colors[0]);
    document.body.appendChild(glow);
    setTimeout(function () { glow.remove(); }, 1600);
    return true;
  }
  /* A wrong answer gets one quiet nudge, not a punishment. Reduced
     motion gets none, and the cross, label, and explanation remain. */
  function wrongFeedback(el) {
    if (!el || reducedMotion() || !el.classList) return;
    el.classList.add('fx-wrong');
    setTimeout(function () { el.classList.remove('fx-wrong'); }, 260);
  }

  /* ---------- terminology panel ---------- */
  function openTerm(key, opener) {
    var entry = TERM_INDEX[key];
    if (!entry) return;
    termOpener = opener || null;
    document.getElementById('term-title').textContent = entry.term;
    var full = document.getElementById('term-full');
    full.textContent = entry.full || '';
    full.hidden = !entry.full || entry.full === entry.term;
    document.getElementById('term-def').textContent = entry.def || '';
    document.getElementById('term-example').textContent = entry.example || '';
    document.getElementById('term-example-wrap').hidden = !entry.example;
    document.getElementById('term-scrim').hidden = false;
    document.getElementById('term-panel').hidden = false;
    document.getElementById('term-close').focus();
  }
  function closeTerm() {
    var panel = document.getElementById('term-panel');
    if (panel.hidden) return;
    panel.hidden = true;
    document.getElementById('term-scrim').hidden = true;
    if (termOpener && document.contains(termOpener)) termOpener.focus({ preventScroll: true });
    termOpener = null;
  }

  /* ---------- routing and events ---------- */
  function render() {
    if (screen === 'quiz' && quiz) renderQuiz();
    else if (screen === 'results') renderResults();
    else if (screen === 'cards') renderCards();
    else if (screen === 'shop') renderShop();
    else if (screen === 'profile') renderProfile();
    else { screen = 'home'; renderHome(); }
    renderHeader();
  }
  function go(next) {
    /* A tab switch never ends a run. The Practice tab points at home in
       the markup, so while an unfinished run exists it lands back on
       that exact question instead, answers, score, streak, and place
       intact; the run object itself is never touched here. Only Quit
       quiz, finishing, starting another run, or resetting or importing
       progress ends it. Flashcard and shop state already live outside
       the screens, and scroll is remembered per screen, so leaving
       and coming back keeps the card, filters, section, and place. */
    if (next === 'home' && quiz && !quiz.finished) next = 'quiz';
    /* A finished run's review is a place, too (Round 6, N3 part 1):
       the Practice tab returns to the Results screen it was left on,
       rendered straight from lastResult. No finish logic runs again,
       so rewards and the finish sound can never replay. Explicit
       Back home, Quit, a new run, a reset, or an import clears the
       return target in their handlers. */
    else if (next === 'home' && practiceView === 'results' && lastResult) next = 'results';
    screenScroll[screen] = window.scrollY || 0;
    var changed = next !== screen;
    screen = next;
    if (next !== 'profile') { confirmingReset = false; profileMsg = null; backupInValue = ''; }
    closeTerm();
    render();
    if (changed) pulseClass(app, 'screen-in');
    window.scrollTo(0, screenScroll[screen] || 0);
    var h = app.querySelector('h1'); if (h) h.focus({ preventScroll: true });
  }

  document.addEventListener('click', function (event) {
    var el = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!el) {
      /* The whole choice row is tappable, except the term buttons inside
         it, which carry their own data-action and are handled below, so
         tapping a term never selects that choice. */
      var row = event.target.closest ? event.target.closest('.choice[data-choice]') : null;
      if (row && screen === 'quiz') answerChoice(Number(row.getAttribute('data-choice')));
      /* The card itself flips; term buttons inside it carry their own
         data-action and never reach here. */
      var cardEl = event.target.closest ? event.target.closest('.flashcard') : null;
      if (cardEl && screen === 'cards') { fc.flipped = !fc.flipped; render();
        if (fc.flipped) { var bv = app.querySelector('.flashcard-back .quiz-visual'); if (bv) bv.classList.add('draw-in'); } }
      return;
    }
    var action = el.getAttribute('data-action');
    if (action === 'term') { openTerm(el.getAttribute('data-term'), el); return; }
    if (action === 'close-term') { closeTerm(); return; }
    if (action === 'sound-toggle') {
      /* Header only, never a full render: the screen, run, card, shop
         place, and scroll all stay exactly where they were. */
      sound.toggle();
      renderHeader();
      var soundBtn = document.querySelector('[data-action="sound-toggle"]');
      if (soundBtn) soundBtn.focus({ preventScroll: true });
      return;
    }
    if (action === 'nav') { go(el.getAttribute('data-screen')); return; }
    if (action === 'change-set') {
      var setHeading = document.getElementById('question-set-heading');
      if (setHeading) {
        setHeading.setAttribute('tabindex', '-1');
        try { setHeading.scrollIntoView({ block: 'start' }); }
        catch (e) { setHeading.scrollIntoView(); }
        setHeading.focus({ preventScroll: true });
      }
      return;
    }
    if (action === 'back-home') { practiceView = null; go('home'); return; }
    if (action === 'quit-quiz') { quiz = null; practiceView = null; go('home'); return; }
    if (action === 'question-set') {
      /* Switching touches the picked set and nothing else in the save,
         and it never throws the flashcards back to the start: the card
         being looked at is found again by id in the new deck, flipped
         state and all, whether the set was changed here or on the home
         screen. Only a card the new set does not hold (an expanded
         addition, going back to Original) cannot be kept; then the
         place is clamped into the smaller deck and the new card starts
         unflipped, so its answer is never shown unasked. Focus goes
         back to the same control after the re-render, so a keyboard
         user is not dropped at the top of the page. */
      var deckBefore = fcDeck();
      var cardId = deckBefore[fc.index] && deckBefore[fc.index].id;
      save.questionSet = normalizeQuestionSet(el.getAttribute('data-question-set'));
      var deckAfter = fcDeck();   // also clamps fc.index into the new deck
      var cardAt = -1;
      deckAfter.forEach(function (c, i) { if (c.id === cardId) cardAt = i; });
      if (cardAt >= 0) fc.index = cardAt; else fc.flipped = false;
      persist();
      closeTerm();
      render();
      var card = app.querySelector('[data-action="question-set"][data-question-set="' +
        save.questionSet + '"]');
      if (card) card.focus();
      return;
    }
    if (action === 'start') {
      closeTerm();
      practiceView = null;
      /* data-question-set is only present on Play again, where it keeps
         the run in its own set. Home buttons leave it off and use the
         picked set. */
      startQuiz(el.getAttribute('data-mode'), el.getAttribute('data-chapter'), null,
        el.getAttribute('data-question-set'));
      return;
    }
    if (action === 'retry-result') {
      if (!lastResult) return;
      practiceView = null;
      var missed = lastResult.items
        .filter(function (item, i) { return lastResult.answers[i] && !lastResult.answers[i].correct; })
        .map(function (item) { return item.question; });
      closeTerm();
      startQuiz('retry', null, missed, lastResult.questionSet);
      return;
    }
    if (action === 'choice') { answerChoice(Number(el.getAttribute('data-index'))); return; }
    if (action === 'next') { closeTerm(); nextQuestion(); return; }

    if (action === 'fc-category') {
      fc.category = el.getAttribute('data-value') || 'all';
      fc.index = 0; fc.flipped = false; render(); return;
    }
    if (action === 'fc-learning') {
      fc.onlyLearning = !fc.onlyLearning; fc.index = 0; fc.flipped = false; render(); return;
    }
    if (action === 'fc-shuffle') {
      fc.shuffled = true;
      fc.order = shuffle(fcDeck().map(function (c) { return c.id; }));
      fc.index = 0; fc.flipped = false; render(); return;
    }
    if (action === 'fc-unshuffle') {
      fc.shuffled = false; fc.order = null; fc.index = 0; fc.flipped = false; render(); return;
    }
    if (action === 'fc-flip') { fc.flipped = !fc.flipped; render();
      if (fc.flipped) { var bv2 = app.querySelector('.flashcard-back .quiz-visual'); if (bv2) bv2.classList.add('draw-in'); }
      return; }
    if (action === 'fc-prev') { fcMove(-1); return; }
    if (action === 'fc-next') { fcMove(1); return; }
    if (action === 'fc-mark') { fcMark(el.getAttribute('data-mark')); return; }
    if (action === 'fc-reset') { fc.confirmingReset = true; render(); return; }
    if (action === 'fc-reset-cancel') { fc.confirmingReset = false; render(); return; }
    if (action === 'fc-reset-confirm') {
      /* Markings only: the rewarded list stands, so resetting can
         never farm the 2 XP a card paid once. */
      save.cardMarks = {}; fc.confirmingReset = false;
      fc.index = 0; fc.flipped = false; persist(); render(); return;
    }
    if (action === 'appearance') {
      /* Free traits: set one field, keep every other choice, and put
         focus back on the same control after the re-render. The
         sanitizer is the only gate, so a stray value changes nothing. */
      var field = el.getAttribute('data-field'), value = el.getAttribute('data-value');
      var candidate = Object.assign({}, save.appearance);
      candidate[field] = value;
      save.appearance = sanitizeAppearance(candidate);
      persist();
      render();
      var again = app.querySelector('[data-action="appearance"][data-field="' + field +
        '"][data-value="' + value + '"]');
      if (again && !again.disabled) again.focus();
      return;
    }
    if (action === 'appearance-reset') {
      save.appearance = Object.assign({}, DEFAULT_APPEARANCE);
      persist();
      render();
      var reset = app.querySelector('[data-action="appearance-reset"]');
      if (reset) reset.focus();
      return;
    }
    if (action === 'exchange') {
      var amount = el.getAttribute('data-amount');
      var done = exchangeXP(save, amount === 'all' ? 'all' : Number(amount));
      if (done.ok) {
        persist();
        toast(done.xp + ' XP exchanged for ' + done.coins + (done.coins === 1 ? ' coin.' : ' coins.'));
        sound.play('purchase');
      } else {
        toast('Not enough spendable XP for that exchange yet.');
      }
      render();
      return;
    }
    if (action === 'buy') {
      var bought = buyItem(save, el.getAttribute('data-id'));
      if (bought.ok) {
        persist();
        toast(bought.item.name + ' bought and equipped.');
        sound.play('purchase');
        if (bought.item.slot === 'effect') celebrate({ item: bought.item, intensity: 2 });
      } else if (bought.reason === 'coins') {
        toast('You need ' + bought.need + ' more coins for that one.');
      }
      render();
      return;
    }
    if (action === 'equip') {
      var changed = toggleEquip(save, el.getAttribute('data-id'));
      if (changed.ok) {
        persist();
        toast(changed.item.name + (changed.equipped ? ' equipped.' : ' taken off.'));
        if (changed.equipped && changed.item.slot === 'effect') celebrate({ item: changed.item, intensity: 2 });
      }
      render();
      pulseClass(app.querySelector('.character-card'), 'preview-in');
      return;
    }
    if (action === 'power-up') {
      if (!quiz || quiz.chosen !== null) return;
      var powerId = el.getAttribute('data-id');
      var powerItem = POWER_UP_BY_ID[powerId];
      if (!powerItem) return;
      var used;
      if (powerId === 'clear-one' || powerId === 'narrow-it-down') {
        var qItem = quiz.items[quiz.index];
        var correctAt = qItem.choices.map(function (c) { return c.original; })
          .indexOf(qItem.question.answer);
        used = useElimination(save, powerId, qItem.choices.length, correctAt, quiz.eliminated, null, quiz.triedWrong);
        if (used.ok) {
          quiz.eliminated = used.eliminated;
          quiz.eliminationId = powerId;
          quiz.notice = powerItem.name + ' removed ' + used.eliminated.length +
            (used.eliminated.length === 1 ? ' wrong choice.' : ' wrong choices.');
        }
      } else {
        used = activatePowerUp(save, powerId);
        if (used.ok) quiz.notice = powerItem.name + ' armed. ' + powerItem.short + '.';
      }
      if (used.ok) persist();
      else if (used.reason === 'empty') toast('No ' + powerItem.name + ' left. Earn one, or buy one in the shop.');
      else if (used.reason === 'conflict') toast('That cannot stack with what is already running.');
      else if (used.reason === 'active') toast(powerItem.name + ' is already armed.');
      render();
      if (used.ok) sound.play('power-up');   // successful use only, never a refusal
      return;
    }
    if (action === 'shop-category') {
      shopView.category = el.getAttribute('data-category');
      shopLimit = 36;
      render();
      var chip = app.querySelector('[data-action="shop-category"][data-category="' +
        shopView.category + '"]');
      if (chip) chip.focus();
      return;
    }
    if (action === 'shop-more') { shopLimit += 36; render(); return; }
    if (action === 'shop-clear') {
      shopView.rarity = 'all'; shopView.ownership = 'all'; shopLimit = 36;
      render();
      return;
    }
    if (action === 'preview-effect') {
      var effect = ITEM_BY_ID[el.getAttribute('data-id')];
      if (!effect) return;
      /* Plays the real animation without buying or equipping anything.
         Centred on the screen, because a card at the bottom of a phone
         would throw most of the burst off it. */
      var played = celebrate({ item: effect, intensity: 2,
        origin: { x: window.innerWidth / 2, y: window.innerHeight * 0.42 } });
      toast(played ? effect.name + ' preview.'
        : 'Reduced motion is on, so the ' + effect.name + ' animation is skipped.');
      return;
    }
    if (action === 'buy-power-up') {
      var got = buyPowerUp(save, el.getAttribute('data-id'));
      if (got.ok) {
        persist();
        toast(got.item.name + ' bought. You have x' + got.count + '.');
        sound.play('purchase');
      } else if (got.reason === 'coins') {
        toast('You need ' + got.need + ' more coins for that one.');
      }
      render();
      return;
    }
    if (action === 'copy-backup') {
      var box = document.getElementById('backup-out');
      box.focus(); box.select(); box.setSelectionRange(0, box.value.length);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(box.value).then(
          function () { toast('Backup code copied.'); },
          function () { toast('Code selected. Copy it from the box.'); });
      } else {
        try { document.execCommand('copy'); toast('Backup code copied.'); }
        catch (e) { toast('Code selected. Copy it from the box.'); }
      }
      return;
    }
    if (action === 'import-backup') {
      backupInValue = document.getElementById('backup-in').value;
      try {
        save = decodeBackup(backupInValue);
        quiz = null; lastResult = null; practiceView = null; confirmingReset = false; backupInValue = '';
        persist();
        profileMsg = { kind: 'good', text: 'Backup restored. Level ' + levelInfo(save.lifetimeXP).level +
          ', ' + save.lifetimeXP + ' lifetime XP, best streak ' + save.bestStreak + ', ' +
          questionSetLabel(save.questionSet) + ' set.' };
      } catch (e) {
        profileMsg = { kind: 'bad', text: e.message };
      }
      render();
      return;
    }
    if (action === 'reset-ask') { confirmingReset = true; render(); return; }
    if (action === 'reset-cancel') { confirmingReset = false; render(); return; }
    if (action === 'reset-confirm') {
      save = defaultSave(); quiz = null; lastResult = null; practiceView = null;
      fc.index = 0; fc.flipped = false; fc.confirmingReset = false;
      confirmingReset = false; profileMsg = null; backupInValue = '';
      persist(); render(); toast('Progress reset. Fresh start.');
      return;
    }
  });

  /* Sliders, live: every step of a drag saves the value, updates the
     word beside it, and redraws only the athlete stage, because a full
     shop re-render mid-drag would drop the thumb and rebuild every
     item preview. The change event on release does that full render,
     so previews catch up, and puts focus back on the same slider. */
  document.addEventListener('input', function (event) {
    var el = event.target;
    var field = el && el.getAttribute && el.getAttribute('data-appearance-slider');
    if (!field || !APPEARANCE_SLIDERS[field]) return;
    var candidate = Object.assign({}, save.appearance);
    candidate[field] = Number(el.value);
    save.appearance = sanitizeAppearance(candidate);
    persist();
    var word = save.appearance[field] + ', ' + appearanceSliderLabel(field, save.appearance[field]);
    el.setAttribute('aria-valuetext', word);
    var out = document.getElementById('appearance-value-' + field);
    if (out) out.textContent = save.appearance[field] + ' \u00b7 ' +
      appearanceSliderLabel(field, save.appearance[field]);
    var stageEl = app.querySelector('[data-athlete-stage]');
    if (stageEl) stageEl.innerHTML = characterSVG(save.equipped, { label: 'Your athlete, as currently dressed', appearance: save.appearance });
  });

  document.addEventListener('change', function (event) {
    var el = event.target;
    var sliderField = el && el.getAttribute && el.getAttribute('data-appearance-slider');
    if (sliderField && APPEARANCE_SLIDERS[sliderField]) {
      render();
      var back = document.getElementById('appearance-' + sliderField);
      if (back) back.focus();
      return;
    }
    if (!el || !el.getAttribute || !el.getAttribute('data-shop-filter')) return;
    shopView[el.getAttribute('data-shop-filter')] = el.value;
    shopLimit = 36;
    render();
    var again = document.getElementById(el.id);
    if (again) again.focus();
  });

  document.getElementById('term-scrim').addEventListener('click', closeTerm);
  /* Disclosure state is place, too (Round 6, N2 + N3 part 2): the
     power-up bar, its help, and the other-choices panel remember
     whether they were left open, keyed to this run and question, so
     a rebuild never slams shut a panel being read. The toggle event
     does not bubble, so this listens in the capture phase. */
  document.addEventListener('toggle', function (event) {
    var t = event.target;
    if (!t || !t.classList || !quiz) return;
    if (t.classList.contains('power-disclosure')) quiz.powerOpen = t.open;
    else if (t.classList.contains('power-help')) quiz.powerHelpOpen = t.open;
    else if (t.classList.contains('other-choices') && quiz.chosen !== null) {
      var item = quiz.items[quiz.index];
      if (item) { quiz.openDetails = quiz.openDetails || {}; quiz.openDetails[item.question.id] = t.open; }
    }
  }, true);
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeTerm();
    /* While a definition panel is open, card shortcuts stay out of the
       way entirely (Round 6, N5): arrows must not move the card behind
       the panel and strand focus on the hidden close button. */
    var termPanel = document.getElementById('term-panel');
    if (termPanel && !termPanel.hidden) return;
    if (screen !== 'cards' || event.metaKey || event.ctrlKey || event.altKey) return;
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') fcMove(-1);
    else if (event.key === 'ArrowRight') fcMove(1);
    else if ((event.key === 'k' || event.key === 'K') && tag !== 'BUTTON') fcMark('known');
    else if ((event.key === 'r' || event.key === 'R') && tag !== 'BUTTON') fcMark('learning');
  });

  render();

  /* Offline and home-screen support. Relative path, and only on http(s),
     so opening the file directly still works without a service worker. */
  if ('serviceWorker' in navigator &&
      (location.protocol === 'https:' || location.protocol === 'http:')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline is a bonus */ });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
