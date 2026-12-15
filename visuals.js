'use strict';
/* Original diagrams for the NASM Study Guide, Chapters 1-3 only,
   drawn as inline SVG in the site's midnight-indigo style. Realism pass
   (Dec 11, 2026): anything with a real-world form is drawn as that form,
   with volume shading and no cartoon outlines -- an anatomical heart
   and lungs, a cuff, gauge and bulb, a stadiometer ruler, hex
   dumbbells, iron plates on a knurled bar, a stability ball and a
   medicine ball. Abstract ideas (scope, sales, motivation) have no
   real-world form, so they get dimensional professional panels instead
   of invented objects. SVG illustration, not photographs. No copied
   textbook or NASM images, and nothing beyond the topics the questions
   in data.js actually cover. (These chapters do not cover stages of
   change, SMART goals, self-efficacy, or decisional balance, so there
   are deliberately no diagrams for those.)

   Leak rule, same as the NHA site: every diagram has a blank version,
   svg(false), used before a question is answered. Blank versions
   contain no text at all (enforced by test-visuals.js) and drop every
   answer-bearing detail: labels, numbers, arrows, identifying icons,
   and category colours, leaving only a neutral layout skeleton. The
   labelled version, svg(true), appears only after answering. */
(function (root) {
  var C = { bg:'#161c31', panel:'#202842', panel2:'#273153', ink:'#f3f5ff',
    muted:'#c0c7e4', line:'#39456f', cyan:'#3fd8e8', violet:'#b79cff',
    coral:'#ff9a7a', pink:'#ff8fc0', mint:'#5ee6b0', deep:'#0c101f',
    neutral:'#2a3357', neutral2:'#232c4c' };
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function txt(x,y,s,o){o=o||{};return '<text x="'+x+'" y="'+y+'" font-size="'+(o.size||14)+
    '" fill="'+(o.fill||C.ink)+'" text-anchor="'+(o.anchor||'middle')+'" font-weight="'+
    (o.weight||700)+'">'+esc(s)+'</text>';}
  function lines(x,y,arr,o){o=o||{};var h=o.gap||17;
    return arr.map(function(s,i){return txt(x,y+i*h,s,o);}).join('');}
  function ln(x1,y1,x2,y2,stroke,w,dash){return '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+
    '" stroke="'+stroke+'" stroke-width="'+(w||2)+'" stroke-linecap="round"'+
    (dash?' stroke-dasharray="'+dash+'"':'')+'/>';}
  function circ(x,y,r,fill,stroke,w){return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+
    (fill||'none')+'" stroke="'+(stroke||'none')+'" stroke-width="'+(w||0)+'"/>';}
  function rect(x,y,w,h,r,fill,stroke,sw){return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+
    h+'" rx="'+(r||0)+'" fill="'+(fill||'none')+'" stroke="'+(stroke||'none')+
    '" stroke-width="'+(sw||0)+'"/>';}
  function path(d,stroke,w,fill){return '<path d="'+d+'" stroke="'+(stroke||'none')+
    '" stroke-width="'+(w||2)+'" fill="'+(fill||'none')+
    '" stroke-linecap="round" stroke-linejoin="round"/>';}
  function arrow(x1,y1,x2,y2,color){var a=Math.atan2(y2-y1,x2-x1),L=9;
    return ln(x1,y1,x2,y2,color,2.5)+'<polygon points="'+x2+','+y2+' '+
      (x2-L*Math.cos(a-.45))+','+(y2-L*Math.sin(a-.45))+' '+
      (x2-L*Math.cos(a+.45))+','+(y2-L*Math.sin(a+.45))+'" fill="'+color+'"/>';}

  /* Shared materials. IDs and stops are identical in every diagram, so
     several inline copies on one page can never disagree. Anatomical
     and equipment materials are emitted only when labelled, so a blank
     diagram carries nothing but its neutral skeleton. */
  function defs(labeled){
    var g='<defs>'+
      '<linearGradient id="nv-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a2138"/><stop offset=".55" stop-color="#151b30"/><stop offset="1" stop-color="#101527"/></linearGradient>'+
      '<linearGradient id="nv-panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#283259"/><stop offset=".12" stop-color="#222b4c"/><stop offset="1" stop-color="#1a213e"/></linearGradient>'+
      '<linearGradient id="nv-neutral" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#262f52"/><stop offset="1" stop-color="#1e2644"/></linearGradient>'+
      '<radialGradient id="nv-node" cx=".35" cy=".3" r=".95"><stop offset="0" stop-color="#2e3a68"/><stop offset=".6" stop-color="#222b4c"/><stop offset="1" stop-color="#18203a"/></radialGradient>';
    if(labeled) g+=
      '<linearGradient id="nv-steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6ebf2"/><stop offset=".35" stop-color="#aeb8c6"/><stop offset=".55" stop-color="#6f7a8c"/><stop offset=".8" stop-color="#98a3b4"/><stop offset="1" stop-color="#525c6e"/></linearGradient>'+
      '<linearGradient id="nv-iron" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#454c5c"/><stop offset=".3" stop-color="#262b36"/><stop offset=".75" stop-color="#171b23"/><stop offset="1" stop-color="#333a48"/></linearGradient>'+
      '<radialGradient id="nv-heart" cx=".34" cy=".26" r="1"><stop offset="0" stop-color="#d96a5e"/><stop offset=".45" stop-color="#a83a36"/><stop offset=".8" stop-color="#7c2729"/><stop offset="1" stop-color="#5d1d22"/></radialGradient>'+
      '<radialGradient id="nv-lung" cx=".38" cy=".24" r="1"><stop offset="0" stop-color="#c98a8d"/><stop offset=".5" stop-color="#9c5d68"/><stop offset="1" stop-color="#6b3d4e"/></radialGradient>'+
      '<radialGradient id="nv-ball" cx=".32" cy=".26" r="1"><stop offset="0" stop-color="#7fd4de"/><stop offset=".35" stop-color="#2b8ea3"/><stop offset=".75" stop-color="#17586e"/><stop offset="1" stop-color="#0e3849"/></radialGradient>'+
      '<radialGradient id="nv-med" cx=".32" cy=".26" r="1"><stop offset="0" stop-color="#e08a6d"/><stop offset=".4" stop-color="#a34c34"/><stop offset=".8" stop-color="#6e3020"/><stop offset="1" stop-color="#4c2014"/></radialGradient>'+
      '<radialGradient id="nv-face" cx=".4" cy=".34" r="1"><stop offset="0" stop-color="#fbfaf5"/><stop offset=".7" stop-color="#e8e6dc"/><stop offset="1" stop-color="#c9c6b8"/></radialGradient>'+
      '<linearGradient id="nv-cuff" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3b4a78"/><stop offset=".4" stop-color="#26325c"/><stop offset="1" stop-color="#161f3e"/></linearGradient>'+
      '<radialGradient id="nv-cell" cx=".38" cy=".3" r="1"><stop offset="0" stop-color="#c9a8d8"/><stop offset=".55" stop-color="#8d68ad"/><stop offset="1" stop-color="#5c4278"/></radialGradient>';
    return g+'</defs>';
  }
  function shadow(cx,cy,rx,ry){return '<ellipse cx="'+cx+'" cy="'+cy+'" rx="'+rx+'" ry="'+(ry||4)+'" fill="#000" opacity=".35"/>';}
  /* Hex dumbbell as it sits on a rack: faceted cast-iron heads, a
     knurled steel handle, light catching the top facets. */
  function dumbbell(cx,cy,k){
    function head(x){return '<polygon points="'+(x-7)+',-9 '+(x-2)+',-15 '+(x+5)+',-15 '+(x+8)+',-8 '+(x+8)+',8 '+(x+5)+',15 '+(x-2)+',15 '+(x-7)+',9" fill="url(#nv-iron)"/>'+
      '<polygon points="'+(x-7)+',-9 '+(x-2)+',-15 '+(x+5)+',-15 '+(x+8)+',-8 '+(x+1)+',-6" fill="#5a6376" opacity=".85"/>'+
      '<polygon points="'+(x-7)+',9 '+(x+1)+',7 '+(x+8)+',8 '+(x+5)+',15 '+(x-2)+',15" fill="#0e1118" opacity=".7"/>'+
      '<path d="M'+(x-7)+' -9 L'+(x+1)+' -6 L'+(x+1)+' 7 L'+(x-7)+' 9" fill="none" stroke="#0c0f16" stroke-width="1" opacity=".6"/>';}
    var knurl=''; for(var x=-14;x<=14;x+=4) knurl+='<path d="M'+x+' -3 L'+(x+3)+' 3 M'+(x+3)+' -3 L'+x+' 3"/>';
    return '<g transform="translate('+cx+' '+cy+') scale('+(k||1)+')">'+shadow(0,18,36,4)+
      '<rect x="-24" y="-3.4" width="48" height="6.8" rx="3" fill="url(#nv-steel)"/>'+
      '<g stroke="#454e60" stroke-width=".8" opacity=".75">'+knurl+'</g>'+head(-27)+head(27)+'</g>';
  }
  /* Loaded barbell seen from the front: knurled shaft, smooth sleeves,
     collars, and iron plates with a raised rim and hub. */
  function barbell(cx,cy,k,plates){
    var s='<g transform="translate('+cx+' '+cy+') scale('+(k||1)+')">'+shadow(0,26,52,4)+
      '<rect x="-58" y="-2.6" width="116" height="5.2" rx="2.4" fill="url(#nv-steel)"/>';
    var knurl=''; for(var x=-26;x<=22;x+=4) knurl+='<path d="M'+x+' -2.4 L'+(x+3)+' 2.4 M'+(x+3)+' -2.4 L'+x+' 2.4"/>';
    s+='<g stroke="#454e60" stroke-width=".7" opacity=".7">'+knurl+'</g>';
    [-1,1].forEach(function(m){
      var x=31;
      (plates||[24,19]).forEach(function(r){
        s+='<rect x="'+(m>0?x:-x-7)+'" y="'+(-r)+'" width="7" height="'+(2*r)+'" rx="3" fill="url(#nv-iron)"/>'+
           '<rect x="'+(m>0?x+1.4:-x-3.2)+'" y="'+(-r+3)+'" width="1.8" height="'+(2*r-6)+'" rx=".9" fill="#6a7386" opacity=".8"/>'+
           '<rect x="'+(m>0?x:-x-7)+'" y="-5" width="7" height="10" rx="2" fill="#3c4352"/>';
        x+=8.5;
      });
      s+='<rect x="'+(m>0?x+1:-x-6)+'" y="-6.5" width="5" height="13" rx="1.6" fill="url(#nv-steel)"/>';
    });
    return s+'</g>';
  }
  function stabilityBall(cx,cy,r){
    return shadow(cx,cy+r+2,r*.92,4)+circ(cx,cy,r,'url(#nv-ball)')+
      '<g fill="none" stroke="#0e3849" stroke-width="1.4" opacity=".55">'+
      '<path d="M'+(cx-r)+' '+cy+' C'+(cx-r*.4)+' '+(cy+r*.28)+' '+(cx+r*.4)+' '+(cy+r*.28)+' '+(cx+r)+' '+cy+'"/>'+
      '<path d="M'+(cx-r*.86)+' '+(cy-r*.5)+' C'+(cx-r*.3)+' '+(cy-r*.24)+' '+(cx+r*.3)+' '+(cy-r*.24)+' '+(cx+r*.86)+' '+(cy-r*.5)+'"/></g>'+
      '<ellipse cx="'+(cx-r*.38)+'" cy="'+(cy-r*.46)+'" rx="'+(r*.3)+'" ry="'+(r*.16)+'" fill="#dff7fa" opacity=".55" transform="rotate(-28 '+(cx-r*.38)+' '+(cy-r*.46)+')"/>';
  }
  function medBall(cx,cy,r){
    return shadow(cx,cy+r+2,r*.92,4)+circ(cx,cy,r,'url(#nv-med)')+
      '<g fill="none" stroke="#4c2014" stroke-width="1.3" opacity=".55">'+
      '<path d="M'+(cx-r)+' '+cy+' C'+(cx-r*.35)+' '+(cy-r*.3)+' '+(cx+r*.35)+' '+(cy-r*.3)+' '+(cx+r)+' '+cy+'"/>'+
      '<path d="M'+(cx-r)+' '+cy+' C'+(cx-r*.35)+' '+(cy+r*.34)+' '+(cx+r*.35)+' '+(cy+r*.34)+' '+(cx+r)+' '+cy+'"/>'+
      '<path d="M'+cx+' '+(cy-r)+' C'+(cx-r*.3)+' '+(cy-r*.3)+' '+(cx-r*.3)+' '+(cy+r*.3)+' '+cx+' '+(cy+r)+'"/></g>'+
      '<g fill="none" stroke="#e8c9a8" stroke-width="1.1" stroke-dasharray="3 3" opacity=".8">'+
      '<path d="M'+(cx-r+3)+' '+(cy-3)+' C'+(cx-r*.35)+' '+(cy-r*.36)+' '+(cx+r*.35)+' '+(cy-r*.36)+' '+(cx+r-3)+' '+(cy-3)+'"/></g>'+
      '<ellipse cx="'+(cx-r*.4)+'" cy="'+(cy-r*.5)+'" rx="'+(r*.28)+'" ry="'+(r*.14)+'" fill="#ffe3d2" opacity=".5" transform="rotate(-28 '+(cx-r*.4)+' '+(cy-r*.5)+')"/>';
  }
  /* Anatomical heart, anterior view: aortic arch with its three
     branches, pulmonary trunk, superior vena cava, the right
     ventricle facing the viewer, the left ventricle running to an
     apex that points down and to the subject's left, and coronary
     vessels in the grooves. */
  function heartArt(cx,cy){
    return '<g transform="translate('+cx+' '+cy+')">'+shadow(2,36,26,4)+
      '<g fill="none" stroke-linecap="round">'+
      '<path d="M-17 -6 C-19 -16 -18 -24 -15 -31" stroke="#4d6488" stroke-width="8"/>'+
      '<path d="M-18 -8 C-20 -17 -19 -24 -16 -30" stroke="#7189ad" stroke-width="2.4"/>'+
      '<path d="M3 -10 C3 -20 4 -27 9 -31 C16 -36 24 -31 24 -22 C24 -16 22 -11 20 -7" stroke="#8e2f2e" stroke-width="9"/>'+
      '<path d="M1 -12 C1 -21 3 -28 8 -32 C14 -36 20 -34 22 -28" stroke="#c65a4e" stroke-width="2.6"/>'+
      '<g stroke="#8e2f2e" stroke-width="3.4"><path d="M6 -33 C5 -38 5 -40 4 -43"/><path d="M13 -35 C13 -39 13 -41 14 -44"/><path d="M20 -32 C22 -36 24 -38 26 -40"/></g>'+
      '<path d="M-6 -8 C-11 -16 -18 -19 -26 -19 M-6 -8 C-2 -17 3 -20 10 -21" stroke="#55698c" stroke-width="6.5"/>'+
      '<path d="M-7 -10 C-12 -17 -18 -20 -24 -20" stroke="#7d92b4" stroke-width="2"/></g>'+
      '<path d="M-22 -12 C-27 -2 -25 10 -17 20 C-11 28 -2 34 5 37 C8 38 11 37 13 33 C21 21 25 6 23 -8 C22 -17 14 -21 6 -18 C1 -16 -3 -16 -8 -18 C-15 -20 -20 -18 -22 -12 Z" fill="url(#nv-heart)"/>'+
      '<path d="M6 -18 C14 -21 22 -17 23 -8 C25 6 21 21 13 33 C11 37 8 38 5 37 C12 22 13 2 6 -18 Z" fill="#5d1d22" opacity=".55"/>'+
      '<path d="M-22 -12 C-20 -18 -15 -20 -8 -18 C-14 -6 -15 8 -11 22 C-19 14 -25 0 -22 -12 Z" fill="#e0806f" opacity=".45"/>'+
      '<path d="M-20 -4 C-10 0 4 1 16 -3" fill="none" stroke="#d9b48c" stroke-width="3" opacity=".5" stroke-linecap="round"/>'+
      '<g fill="none" stroke="#7e2430" stroke-linecap="round">'+
      '<path d="M2 -2 C4 8 6 20 7 33" stroke-width="2.4"/>'+
      '<g stroke-width="1.4"><path d="M3 5 C-3 8 -8 12 -11 17"/><path d="M5 14 C0 17 -4 21 -6 26"/><path d="M4 8 C9 10 13 14 16 19"/><path d="M-18 -3 C-14 3 -12 9 -11 15"/><path d="M16 -3 C18 3 18 9 16 15"/></g></g>'+
      '<ellipse cx="-12" cy="-2" rx="6" ry="12" fill="#ffd9c9" opacity=".28" transform="rotate(14 -12 -2)"/></g>';
  }
  /* Lungs with the trachea and its rings, main bronchi branching
     inside, the cardiac notch on the subject's left, and fissures
     between the lobes. */
  function lungsArt(cx,cy){
    function lung(m){
      var x=function(v){return m*v;};
      return '<path d="M'+x(6)+' -14 C'+x(10)+' -26 '+x(20)+' -32 '+x(27)+' -27 C'+x(35)+' -21 '+x(37)+' -2 '+x(35)+' 16 C'+x(34)+' 28 '+x(29)+' 35 '+x(21)+' 35 C'+x(13)+' 35 '+x(8)+' 30 '+x(7)+' 20'+(m>0?' C10 12 10 6 6 0':'')+' C'+x(5)+' -5 '+x(5)+' -9 '+x(6)+' -14 Z" fill="url(#nv-lung)"/>'+
        '<path d="M'+x(27)+' -27 C'+x(35)+' -21 '+x(37)+' -2 '+x(35)+' 16 C'+x(34)+' 28 '+x(29)+' 35 '+x(21)+' 35 C'+x(28)+' 18 '+x(29)+' -6 '+x(27)+' -27 Z" fill="#4e2c3c" opacity=".5"/>'+
        '<g fill="none" stroke="#e3c3bb" stroke-linecap="round" opacity=".85">'+
        '<path d="M'+x(8)+' -8 C'+x(15)+' -12 '+x(21)+' -18 '+x(25)+' -24" stroke-width="2.2"/>'+
        '<path d="M'+x(8)+' -8 C'+x(16)+' -4 '+x(24)+' 0 '+x(30)+' 2" stroke-width="2.2"/>'+
        '<path d="M'+x(8)+' -6 C'+x(13)+' 4 '+x(17)+' 16 '+x(19)+' 29" stroke-width="2.4"/>'+
        '<g stroke-width="1.2" opacity=".8"><path d="M'+x(18)+' -14 C'+x(22)+' -10 '+x(26)+' -8 '+x(30)+' -8"/><path d="M'+x(14)+' 8 C'+x(20)+' 10 '+x(25)+' 14 '+x(29)+' 19"/><path d="M'+x(16)+' 20 C'+x(12)+' 24 '+x(10)+' 28 '+x(10)+' 32"/></g></g>'+
        '<path d="M'+x(7)+' 4 C'+x(17)+' 8 '+x(27)+' 14 '+x(35)+' 22" fill="none" stroke="#5a3547" stroke-width="1.6" opacity=".7"/>'+
        (m<0?'<path d="M-7 -6 C-17 -4 -27 -1 -36 2" fill="none" stroke="#5a3547" stroke-width="1.6" opacity=".7"/>':'');
    }
    var rings=''; for(var y=-42;y<=-18;y+=5) rings+='<path d="M-5 '+y+' C-2 '+(y+2)+' 2 '+(y+2)+' 5 '+y+'"/>';
    return '<g transform="translate('+cx+' '+cy+')">'+shadow(0,39,34,4)+lung(-1)+lung(1)+
      '<rect x="-5" y="-45" width="10" height="32" rx="4" fill="#c9a49b"/>'+
      '<rect x="-5" y="-45" width="3.4" height="32" rx="1.7" fill="#e6c9c0"/>'+
      '<g fill="none" stroke="#8f6a66" stroke-width="1.6">'+rings+'</g>'+
      '<path d="M0 -14 C-4 -10 -7 -8 -11 -6 M0 -14 C4 -10 7 -8 11 -6" fill="none" stroke="#c9a49b" stroke-width="6" stroke-linecap="round"/></g>';
  }
  /* A cell among its neighbours: membrane, cytoplasm, a large
     nucleus with its nucleolus, mitochondria and rough endoplasmic
     reticulum, as a stained slide reads. */
  function cellArt(cx,cy){
    return '<g transform="translate('+cx+' '+cy+')">'+shadow(0,36,32,4)+
      '<g opacity=".55"><circle cx="-30" cy="18" r="15" fill="#5c4278"/><circle cx="-30" cy="18" r="6" fill="#3c2a55"/>'+
      '<circle cx="31" cy="-16" r="13" fill="#5c4278"/><circle cx="31" cy="-16" r="5" fill="#3c2a55"/>'+
      '<circle cx="28" cy="24" r="11" fill="#4c3768"/><circle cx="28" cy="24" r="4.4" fill="#33234a"/></g>'+
      '<path d="M0 -33 C17 -35 31 -22 33 -5 C35 12 26 29 10 34 C-6 39 -24 31 -31 15 C-38 -1 -33 -20 -19 -28 C-13 -31 -7 -32 0 -33 Z" fill="url(#nv-cell)"/>'+
      '<path d="M0 -33 C17 -35 31 -22 33 -5 C35 12 26 29 10 34 C-6 39 -24 31 -31 15 C-38 -1 -33 -20 -19 -28 C-13 -31 -7 -32 0 -33 Z" fill="none" stroke="#d9c2ea" stroke-width="2" opacity=".8"/>'+
      '<g fill="none" stroke="#e2cdef" stroke-width="1.6" opacity=".75"><path d="M-24 -16 C-16 -22 -6 -23 2 -20"/><path d="M-26 -8 C-18 -14 -8 -15 0 -12"/><path d="M8 24 C16 22 22 16 25 8"/></g>'+
      '<g fill="#e8a37c" opacity=".9"><ellipse cx="-20" cy="12" rx="7" ry="3.4" transform="rotate(-30 -20 12)"/>'+
      '<ellipse cx="18" cy="-20" rx="6.4" ry="3.2" transform="rotate(24 18 -20)"/><ellipse cx="22" cy="18" rx="5.6" ry="2.8" transform="rotate(-48 22 18)"/></g>'+
      '<g fill="none" stroke="#8a4f30" stroke-width="1.1" opacity=".85"><path d="M-25 15 C-21 11 -17 13 -15 9"/><path d="M13 -22 C17 -19 20 -21 23 -18"/></g>'+
      '<circle cx="1" cy="1" r="16" fill="#3c2a55"/><circle cx="1" cy="1" r="16" fill="none" stroke="#2a1c40" stroke-width="2.4"/>'+
      '<g fill="#5a4478"><circle cx="-6" cy="-6" r="3.4"/><circle cx="8" cy="8" r="3"/><circle cx="-8" cy="7" r="2.6"/><circle cx="10" cy="-7" r="2.4"/></g>'+
      '<circle cx="3" cy="0" r="6.4" fill="#241638"/><ellipse cx="-3" cy="-8" rx="6" ry="3.4" fill="#cdb2e4" opacity=".35" transform="rotate(-30 -3 -8)"/></g>';
  }
  /* A glucose meter with its test strip in: moulded case, screen,
     button, and the drop on the strip pad. No invented reading. */
  function meterArt(cx,cy){
    return '<g transform="translate('+cx+' '+cy+')">'+shadow(0,40,24,4)+
      '<rect x="-4.5" y="24" width="9" height="18" rx="1.6" fill="#e8e6dc"/>'+
      '<rect x="-4.5" y="24" width="9" height="7" fill="#2b8ea3"/>'+
      '<path d="M0 31 C4 36 4.6 40 0 41.6 C-4.6 40 -4 36 0 31 Z" fill="#8e2328"/>'+
      '<ellipse cx="-1.4" cy="37" rx="1.2" ry="2" fill="#e0806f" opacity=".8"/>'+
      '<rect x="-19" y="-38" width="38" height="66" rx="13" fill="#232a3c"/>'+
      '<rect x="-19" y="-38" width="38" height="66" rx="13" fill="none" stroke="#4a5468" stroke-width="1.6"/>'+
      '<path d="M-19 -25 C-19 -33 -14 -38 -6 -38 L-9 28 L-13 28 C-17 28 -19 24 -19 18 Z" fill="#39435a" opacity=".9"/>'+
      '<rect x="-13" y="-30" width="26" height="24" rx="3" fill="#101820"/>'+
      '<rect x="-11" y="-28" width="22" height="20" rx="2" fill="#9fb4a4"/>'+
      '<g fill="#24302a"><rect x="-7" y="-22" width="3.4" height="9" rx="1"/><rect x="-1.7" y="-22" width="3.4" height="9" rx="1" opacity=".45"/><rect x="3.6" y="-22" width="3.4" height="9" rx="1" opacity=".45"/></g>'+
      '<path d="M-11 -28 L2 -28 L-6 -8 L-11 -8 Z" fill="#ffffff" opacity=".28"/>'+
      '<circle cx="0" cy="8" r="8.5" fill="#161c2a"/><circle cx="0" cy="8" r="8.5" fill="none" stroke="#4a5468" stroke-width="1.4"/>'+
      '<path d="M0 3 V13 M-5 8 H5" stroke="#7d8aa4" stroke-width="1.6" stroke-linecap="round"/>'+
      '<rect x="-8" y="22" width="16" height="3" rx="1.5" fill="#0d1119"/></g>';
  }
  function open(h,labeled){
    return '<svg viewBox="0 0 520 '+(h||300)+'" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">'+
      defs(labeled)+rect(0,0,520,h||300,18,'url(#nv-bg)',C.line,1.5)+
      circ(472,18,86,'rgba(63,216,232,.10)')+circ(24,(h||300)-8,76,'rgba(124,92,255,.12)');
  }
  /* A card that is coloured only when labelled; blank cards are all the
     same neutral indigo so colour can never carry the answer. */
  function card(x,y,w,h,labeled,accent){
    return rect(x+2,y+5,w,h,14,'rgba(0,0,0,.32)')+
      rect(x,y,w,h,14,labeled?'url(#nv-panel)':'url(#nv-neutral)',C.line,1.2)+
      ln(x+14,y+1.4,x+w-14,y+1.4,'rgba(220,228,255,.20)',1.4)+
      rect(x,y,w,5,2.5,labeled?accent:C.neutral);
  }
  function orb(x,y,r,labeled,color){
    return circ(x,y+2,r,'rgba(0,0,0,.30)')+circ(x,y,r,labeled?color:C.neutral,C.line,1.2)+
      (labeled?'<ellipse cx="'+(x-r*.34)+'" cy="'+(y-r*.42)+'" rx="'+(r*.42)+'" ry="'+(r*.2)+
        '" fill="#ffffff" opacity=".38" transform="rotate(-24 '+(x-r*.34)+' '+(y-r*.42)+')"/>':'');
  }
  function head(labeled,title,sub){
    return labeled ? txt(260,34,title,{size:17,weight:850})+
      (sub?txt(260,56,sub,{size:12.5,fill:C.muted}):'') : '';
  }

  var DIAGRAMS = {

    opt: {
      title: 'The OPT model',
      alt: 'Five rising steps. Level one, stabilization: phase 1 Stabilization Endurance. Level two, strength: phase 2 Strength Endurance, phase 3 Muscular Development, phase 4 Maximal Strength. Level three, power: phase 5 Power.',
      blankAlt: 'Unlabelled diagram of five rising steps, with no names or numbers.',
      caption: 'Five phases across three levels: stabilization, then strength, then power. Stabilization Endurance always comes first, Power last.',
      svg: function (labeled) {
        var s = open(342,labeled) + head(labeled,'Optimum Performance Training (OPT) model','five phases · three levels');
        var phases = [
          [['Stabilization','Endurance'],C.cyan],[['Strength','Endurance'],C.mint],
          [['Muscular','Development'],C.violet],[['Maximal','Strength'],C.pink],
          [['Power',''],C.coral]];
        for (var i=0;i<5;i++){
          var x=28+i*95, h=120+i*24, y=294-h;
          s += card(x,y,86,h,labeled,phases[i][1]);
          s += orb(x+43,y+23,13,labeled,phases[i][1]);
          if (labeled){
            s += txt(x+43,y+28,String(i+1),{size:14,fill:C.deep,weight:850});
            s += lines(x+43,y+54,phases[i][0].filter(Boolean),{size:11.5,weight:800,gap:14});
            /* The gear that belongs to the phase, standing on one
               floor line: balance work, then iron that gets heavier,
               then a ball you throw. Labelled only. */
            s += [function(){return stabilityBall(x+43,266,21);},
                  function(){return dumbbell(x+43,272,.82);},
                  function(){return dumbbell(x+43,264,1)+dumbbell(x+43,284,.78);},
                  function(){return barbell(x+43,268,.72,[25,20,14]);},
                  function(){return medBall(x+43,267,20);}][i]();
          }
        }
        if (labeled){
          s += txt(71,326,'Stabilization',{size:12,fill:C.cyan,weight:800});
          s += txt(261,326,'Strength',{size:12,fill:C.violet,weight:800});
          s += txt(451,326,'Power',{size:12,fill:C.coral,weight:800});
          s += ln(28,310,114,310,C.cyan,2)+ln(123,310,399,310,C.violet,2)+ln(408,310,494,310,C.coral,2);
        }
        return s+'</svg>';
      }
    },

    ncd: {
      title: 'Noncommunicable disease',
      alt: 'Four main groups of noncommunicable disease: cardiovascular disease, cancers, chronic respiratory disease including COPD, and diabetes. Long lasting and not contagious, often three months or more.',
      blankAlt: 'Unlabelled diagram of four plain panels, with no names.',
      caption: 'The four main groups. Long lasting, not contagious, often three months or more. COPD sits in chronic respiratory; hypertension and high cholesterol are not separate main groups.',
      svg: function (labeled) {
        var s = open(290,labeled) + head(labeled,'Noncommunicable disease','long lasting · not contagious · often 3 months or more');
        var g = [
          [['Cardio-','vascular'],C.coral,'heart'],[['Cancers',''],C.violet,'cell'],
          [['Chronic','respiratory'],C.cyan,'lungs'],[['Diabetes',''],C.mint,'drop']];
        for (var i=0;i<4;i++){
          var x=24+i*121;
          s += card(x,82,110,150,labeled,g[i][1]);
          s += circ(x+55,130,40,labeled?'rgba(8,11,24,.45)':C.neutral,C.line,1.2);
          if (labeled){
            var cx=x+55, cy=132;
            s += {heart:heartArt,cell:cellArt,lungs:lungsArt,drop:meterArt}[g[i][2]](cx,cy);
            s += lines(cx,196,g[i][0].filter(Boolean),{size:13,weight:800,gap:16});
            if (i===2) s += txt(cx,226,'includes COPD',{size:10.5,fill:C.muted});
          }
        }
        if (labeled) s += txt(260,268,'Acute is the opposite: sudden and short, clearing in days',{size:12.5,fill:C.muted});
        return s+'</svg>';
      }
    },

    bmi: {
      title: 'Body mass index (BMI)',
      alt: 'BMI scale: underweight below 18.5, healthy 18.5 to 24.9, overweight 25 to 29.9, class I obesity 30 to 34.9, class II 35 to 39.9, class III 40 and above. BMI cannot tell muscle from fat.',
      blankAlt: 'Unlabelled scale made of plain segments, with no numbers or names.',
      caption: 'Kilograms divided by meters squared, or 703 x pounds divided by inches squared. It cannot tell muscle from fat, so it can misclassify a muscular athlete.',
      svg: function (labeled) {
        var s = open(270,labeled) + head(labeled,'Body mass index (BMI)','weight relative to height');
        var seg = [[['Under-','weight'],'<18.5',C.cyan],[['Healthy'],'18.5–24.9',C.mint],[['Over-','weight'],'25–29.9',C.cyan],
          [['Class I','obesity'],'30–34.9',C.violet],[['Class II','obesity'],'35–39.9',C.pink],
          [['Class III','obesity'],'40+',C.coral]];
        for (var i=0;i<6;i++){
          var x=16+i*82;
          s += rect(x+2,109,76,54,10,'rgba(0,0,0,.35)')+
            rect(x,104,76,54,10,labeled?seg[i][2]:'url(#nv-neutral)',C.line,1.2)+
            (labeled?rect(x+3,107,70,14,7,'rgba(255,255,255,.18)')+
              rect(x+3,142,70,13,7,'rgba(10,14,34,.16)'):'');
          if (labeled){
            s += txt(x+38,137,seg[i][1],{size:11.5,fill:C.deep,weight:850});
            s += lines(x+38,184,seg[i][0],{size:11.5,weight:800,gap:15});
          }
        }
        if (labeled){
          s += txt(260,238,'Muscle and fat read the same here — a muscular athlete can land in overweight',{size:12,fill:C.muted});
          /* The stadiometer ruler the height comes off, and the iron
             that explains the note below. */
          var ticks=''; for(var tx=28;tx<=492;tx+=8) ticks+='<path d="M'+tx+' 84 V'+(tx%40===28?74:79)+'"/>';
          s += rect(24,70,472,16,3,'url(#nv-steel)')+
            '<g stroke="#39424f" stroke-width="1.4">'+ticks+'</g>'+
            '<rect x="248" y="64" width="24" height="28" rx="4" fill="#232a3c" stroke="#4a5468" stroke-width="1.4"/>'+
            '<rect x="256" y="70" width="8" height="16" rx="2" fill="#9fb4a4"/>';
          s += dumbbell(62,40,.78);
          s += shadow(462,58,34,4)+'<polygon points="432,38 492,38 500,56 424,56" fill="#2b3348"/>'+
            '<polygon points="432,38 492,38 496,48 428,48" fill="#454f6a"/>'+
            '<rect x="446" y="40" width="32" height="9" rx="2" fill="#101820"/>'+
            '<rect x="449" y="42" width="26" height="5" rx="1" fill="#9fb4a4"/>'+
            '<g stroke="#161d30" stroke-width="1.6"><path d="M434 52 H490"/></g>';
        }
        return s+'</svg>';
      }
    },

    bp: {
      title: 'Blood pressure categories',
      alt: 'Normal below 120 over 80. Elevated 120 to 129 systolic with diastolic below 80. Stage 1 hypertension 130 to 139 or 80 to 89. Stage 2 hypertension 140 or higher or 90 or higher. Crisis above 180 and or above 120. Either number can set the category.',
      blankAlt: 'Unlabelled diagram of five plain panels beside a gauge, with no numbers.',
      caption: 'The categories used in these questions. Either number can set the category: 126/76 is elevated, 134/84 is stage 1. Activity may lower systolic by about 4 to 9 mmHg on average.',
      svg: function (labeled) {
        var s = open(345,labeled) + head(labeled,'Blood pressure','systolic / diastolic · either number counts');
        var rows = [['Normal','below 120 / 80',C.mint],['Elevated','120–129 and below 80',C.cyan],
          ['Stage 1 hypertension','130–139 or 80–89',C.violet],['Stage 2 hypertension','140+ or 90+',C.pink],['Crisis','above 180 and/or above 120',C.coral]];
        for (var i=0;i<5;i++){
          var y=78+i*52;
          s += card(148,y,348,42,labeled,rows[i][2]);
          s += orb(172,y+21,9,labeled,rows[i][2]);
          if (labeled){
            s += txt(192,y+27,rows[i][0],{size:13.5,weight:850,anchor:'start'});
            s += txt(482,y+27,rows[i][1],{size:11.5,fill:C.muted,anchor:'end'});
          }
        }
        if (labeled){
          /* Aneroid sphygmomanometer: fabric cuff with its hook-and-loop
             panel and artery mark, twin tubes, the inflation bulb with
             its valve, and a dial with a real tick ring and needle. */
          var dial='';
          for(var a=0;a<=30;a++){
            var t=(-225+a*9)*Math.PI/180, big=a%5===0;
            dial+='<path d="M'+(78+Math.cos(t)*(big?26:29)).toFixed(1)+' '+(112+Math.sin(t)*(big?26:29)).toFixed(1)+
              ' L'+(78+Math.cos(t)*33).toFixed(1)+' '+(112+Math.sin(t)*33).toFixed(1)+'"/>';
          }
          s += '<g fill="none" stroke="#1c2233" stroke-width="5" stroke-linecap="round">'+
              '<path d="M66 196 C50 176 52 160 64 148"/><path d="M92 198 C112 186 116 168 104 150"/></g>'+
            '<g fill="none" stroke="#39435a" stroke-width="1.8" stroke-linecap="round">'+
              '<path d="M64 196 C49 176 51 161 62 149"/><path d="M90 198 C109 186 113 169 102 151"/></g>'+
            shadow(78,282,52,5)+
            '<path d="M34 200 C34 192 40 188 48 188 L108 188 C116 188 122 192 122 200 L122 262 C122 272 116 278 106 278 L50 278 C40 278 34 272 34 262 Z" fill="url(#nv-cuff)"/>'+
            '<g stroke="#141c36" stroke-width="1.2" opacity=".65">'+[202,214,226,238,250,262].map(function(y){return '<path d="M36 '+y+' H120"/>';}).join('')+'</g>'+
            '<rect x="46" y="198" width="46" height="70" rx="4" fill="#1b2547"/>'+
            '<g fill="#2e3a68">'+[206,218,230,242,254].map(function(y){return [52,62,72,82].map(function(x){return '<circle cx="'+x+'" cy="'+y+'" r="1.5"/>';}).join('');}).join('')+'</g>'+
            '<rect x="98" y="198" width="14" height="70" rx="3" fill="#d8d5c9"/>'+
            '<path d="M105 206 V260" stroke="#8e2328" stroke-width="2.6"/>'+
            '<path d="M100 214 L105 206 L110 214" fill="none" stroke="#8e2328" stroke-width="2.4"/>'+
            '<path d="M34 200 C34 192 40 188 48 188 L58 188 C50 216 50 250 56 278 L50 278 C40 278 34 272 34 262 Z" fill="#4a5a8e" opacity=".55"/>'+
            /* bulb and valve */
            '<g transform="rotate(24 122 238)"><ellipse cx="122" cy="244" rx="13" ry="20" fill="#1c2233"/>'+
            '<ellipse cx="117" cy="236" rx="4.4" ry="11" fill="#454f6a" opacity=".9"/>'+
            '<rect x="118" y="216" width="8" height="12" rx="2" fill="url(#nv-steel)"/>'+
            '<circle cx="132" cy="220" r="5.4" fill="url(#nv-steel)"/></g>'+
            /* dial */
            circ(78,114,42,'rgba(0,0,0,.4)')+circ(78,112,42,'url(#nv-steel)')+
            circ(78,112,37,'url(#nv-face)')+
            '<g stroke="#2a3040" stroke-width="1.6">'+dial+'</g>'+
            '<path d="M78 112 L58 88" stroke="#1c2233" stroke-width="3" stroke-linecap="round"/>'+
            '<path d="M78 112 L86 122" stroke="#1c2233" stroke-width="3.6" stroke-linecap="round"/>'+
            circ(78,112,5,'#39435a')+circ(76.4,110.4,1.8,'#aeb8c6')+
            '<path d="M50 84 C58 76 70 72 82 73 C70 80 60 90 54 102 C49 96 47 90 50 84 Z" fill="#ffffff" opacity=".5"/>';
        }
        return s+'</svg>';
      }
    },

    scope: {
      title: 'Scope of practice',
      alt: 'Inside a trainer scope: signed health history, apparently healthy or medically cleared clients, safe individual programs, general nutrition and lifestyle information, current CPR and AED. Outside: diagnosing, treating pain, disease, or mental illness, nutrition therapy. Unusual pain means stop and refer.',
      blankAlt: 'Unlabelled diagram of two plain panels, with no words or marks.',
      caption: 'Diagnosing and treating are never included. Unusual pain means stop the session and refer out: rehabilitation to a physical therapist, nutrition therapy to a registered dietitian nutritionist.',
      svg: function (labeled) {
        var s = open(320,labeled) + head(labeled,'Scope of practice','');
        var cols = [
          [24,C.mint,'Inside',['Signed health history','Healthy / cleared clients','Safe individual programs','General nutrition info','CPR / AED current'],'check'],
          [268,C.coral,'Outside — refer',['Diagnosing anything','Treating pain or disease','Treating mental illness','Nutrition therapy','Prescribing treatment'],'cross']];
        cols.forEach(function(c){
          s += card(c[0],58,228,228,labeled,c[1]);
          if (!labeled) return;
          s += txt(c[0]+114,90,c[2],{size:15,weight:850,fill:c[1]});
          c[3].forEach(function(t,i){
            var y=126+i*34;
            s += circ(c[0]+26,y,12,'rgba(8,11,24,.5)',c[1],1.4);
            s += c[4]==='check'
              ? path('M'+(c[0]+20)+' '+y+' l5 5 l9 -11',c[1],3)
              : path('M'+(c[0]+20)+' '+(y-6)+' l12 12 M'+(c[0]+32)+' '+(y-6)+' l-12 12',c[1],3);
            s += txt(c[0]+46,y+5,t,{size:12.5,anchor:'start',weight:750});
          });
        });
        return s+'</svg>';
      }
    },

    business: {
      title: 'Sales process and marketing tools',
      alt: 'Sales process in order: identify needs, communicate solutions, ask for a financial commitment. Below, a SWOT analysis of strengths, weaknesses, opportunities and threats, beside the Four Ps: product, price, promotion and place.',
      blankAlt: 'Unlabelled diagram of three panels above two panels, with no words or arrows.',
      caption: 'Needs first, money last. SWOT and the Four P’s are different tools, and marketing itself communicates features, advantages, and benefits.',
      svg: function (labeled) {
        var s = open(330,labeled) + head(labeled,'Sales process','');
        var steps = [[['Identify','needs'],C.cyan],[['Communicate','solutions'],C.violet],
          [['Ask for a financial','commitment'],C.coral]];
        steps.forEach(function(st,i){
          var x=24+i*166;
          s += card(x,58,142,72,labeled,st[1]);
          if (labeled){
            s += orb(x+71,80,11,true,st[1])+txt(x+71,85,String(i+1),{size:12,fill:C.deep,weight:850});
            s += lines(x+71,108,st[0],{size:12,weight:800,gap:14});
            if (i<2) s += arrow(x+146,94,x+162,94,C.muted);
          }
        });
        var boxes = [[24,C.mint,'SWOT analysis',['Strengths','Weaknesses','Opportunities','Threats']],
          [268,C.pink,'The Four P’s',['Product','Price','Promotion','Place']]];
        boxes.forEach(function(b){
          s += card(b[0],158,228,140,labeled,b[1]);
          if (!labeled) return;
          s += txt(b[0]+114,186,b[2],{size:14.5,weight:850,fill:b[1]});
          b[3].forEach(function(t,i){
            var x=b[0]+18+(i%2)*104, y=202+Math.floor(i/2)*44;
            s += rect(x,y,96,34,17,'rgba(255,255,255,.06)',C.line,1)+
              txt(x+48,y+22,t,{size:11.5,weight:800});
          });
        });
        return s+'</svg>';
      }
    },

    sdt: {
      title: 'Self-determination theory',
      alt: 'Three needs around motivation: competence, feeling capable; relatedness, feeling connected; autonomy, having choice and control.',
      blankAlt: 'Unlabelled diagram of three plain circles around a center circle.',
      caption: 'Competence, relatedness, and autonomy. Choice feeds autonomy, growing skill feeds competence, and being known by the group feeds relatedness.',
      svg: function (labeled) {
        var s = open(320,labeled) + head(labeled,'Self-determination theory','three needs');
        var n = [[260,118,C.cyan,'Competence','feeling capable'],
          [124,240,C.mint,'Relatedness','feeling connected'],
          [396,240,C.coral,'Autonomy','choice and control']];
        s += circ(260,208,44,'rgba(0,0,0,.32)')+circ(260,205,44,labeled?'url(#nv-node)':'url(#nv-neutral)',C.line,1.4);
        if (labeled) s += lines(260,200,['Moti-','vation'],{size:13,weight:850,gap:15});
        n.forEach(function(c){
          if (labeled) s += ln(260,205,c[0],c[1],C.line,2,'5 5');
          s += circ(c[0],c[1]+4,56,'rgba(0,0,0,.32)')+circ(c[0],c[1],56,labeled?'url(#nv-node)':'url(#nv-neutral)',labeled?c[2]:C.line,2)+
            (labeled?'<ellipse cx="'+(c[0]-18)+'" cy="'+(c[1]-30)+'" rx="24" ry="10" fill="#ffffff" opacity=".10" transform="rotate(-22 '+(c[0]-18)+' '+(c[1]-30)+')"/>':'');
          if (labeled) s += txt(c[0],c[1]+2,c[3],{size:13.5,weight:850,fill:c[2]})+
            txt(c[0],c[1]+22,c[4],{size:10,fill:C.muted});
        });
        return s+'</svg>';
      }
    },

    motivation: {
      title: 'Motivation',
      alt: 'Amotivation is little or no drive. Extrinsic motivation leans on outside rewards. Intrinsic motivation comes from enjoying the work itself. Motivation has intensity, how strong the drive is, and direction, what it targets. Ambivalence is mixed feelings.',
      blankAlt: 'Unlabelled diagram of three plain panels and a bar, with no words.',
      caption: 'Extrinsic and intrinsic can coexist and shift, and intrinsic links to long-term adherence. Ambivalence is mixed feelings, not missing drive.',
      svg: function (labeled) {
        var s = open(320,labeled) + head(labeled,'Motivation','intensity · direction');
        var cols = [[24,C.violet,['Amo-','tivation'],['little or','no drive'],18],
          [190,C.cyan,['Extrinsic',''],['outside rewards','and recognition'],58],
          [356,C.mint,['Intrinsic',''],['the work itself','feels satisfying'],96]];
        cols.forEach(function(c){
          s += card(c[0],76,140,150,labeled,c[1]);
          /* A graduated glass column: the fill has a meniscus, a
             highlight down the glass, and tick marks beside it.
             Blank columns all stand at one neutral height. */
          var bh=labeled?Math.round(c[4]*.76):42, gx=c[0]+52;
          s += rect(gx-3,126,42,88,12,'rgba(8,11,24,.55)',C.line,1.2)+
            rect(gx,208-bh,36,bh,8,labeled?c[1]:C.neutral)+
            (labeled?'<ellipse cx="'+(gx+18)+'" cy="'+(208-bh+3)+'" rx="17" ry="4.4" fill="#ffffff" opacity=".45"/>'+
              rect(gx+4,131,7,78,3.5,'rgba(255,255,255,.22)')+
              '<g stroke="'+C.muted+'" stroke-width="1.4" opacity=".7">'+
              [140,157,174,191,208].map(function(y){return '<path d="M'+(gx+44)+' '+y+' h9"/>';}).join('')+'</g>':'');
          if (labeled){
            s += lines(c[0]+70,104,c[2].filter(Boolean),{size:13.5,weight:850,fill:c[1],gap:15});
          }
        });
        if (labeled){
          cols.forEach(function(c){ s += lines(c[0]+70,248,c[3],{size:11.5,fill:C.muted,gap:14}); });
          s += arrow(70,296,360,296,C.coral)+txt(392,301,'direction',{size:12,fill:C.coral,weight:800});
          s += txt(260,68,'bar height = intensity, how strong the drive is',{size:11,fill:C.muted});
        }
        return s+'</svg>';
      }
    },

    adherence: {
      title: 'Barriers, goals, and support',
      alt: 'Barriers: physical ones like illness, injury, transport and a safe place, and perceived ones like time and energy. Goals: process goals are the behavior, outcome goals the end result, one or two short term goals. Support: instrumental, emotional, informational and companionship.',
      blankAlt: 'Unlabelled diagram of three plain columns, with no words.',
      caption: 'Time is the top barrier at all ages; a time log and attainable goals help. Adjusting a goal is not failure if it stays attainable.',
      svg: function (labeled) {
        var s = open(330,labeled) + head(labeled,'Sticking with it','');
        var cols = [
          [20,C.coral,'Barriers',[['Physical','illness · injury'],['','transport · safe place'],['Perceived','time · energy']]],
          [184,C.cyan,'Goals',[['Process','the behavior'],['Outcome','the end result'],['Start','1–2 short-term']]],
          [348,C.mint,'Support',[['Instrumental','rides · childcare'],['Emotional','encouragement'],['Informational','accurate advice'],['Companionship','train together']]]];
        cols.forEach(function(c){
          s += card(c[0],58,152,240,labeled,c[1]);
          if (!labeled) return;
          s += txt(c[0]+76,88,c[2],{size:15,weight:850,fill:c[1]});
          c[3].forEach(function(r,i){
            var y=122+i*46;
            if (r[0]) s += txt(c[0]+76,y,r[0],{size:12.5,weight:850});
            s += txt(c[0]+76,y+(r[0]?18:0),r[1],{size:10.5,fill:C.muted});
          });
        });
        return s+'</svg>';
      }
    }
  };

  function assign(map, diagram, ids) {
    ids.split(' ').forEach(function (id) { if (id) map[id] = { pre: diagram, post: diagram }; });
  }
  var QUESTIONS = {};
  assign(QUESTIONS, 'opt', 'ch1-q02 ch1-q16');
  assign(QUESTIONS, 'ncd', 'ch1-q04 ch1-q19 ch1-q20 ch1-q25 ch1-q35');
  assign(QUESTIONS, 'bmi', 'ch1-q05 ch1-q06 ch1-q21 ch1-q22 ch1-q33');
  assign(QUESTIONS, 'bp', 'ch1-q07 ch1-q23 ch1-q24 ch1-q31 ch1-q32');
  assign(QUESTIONS, 'scope', 'ch1-q13 ch1-q28 ch1-q29 ch3-q30 ch1-q42');
  assign(QUESTIONS, 'business', 'ch2-q08 ch2-q14 ch2-q24 ch2-q27 ch2-q29 ch2-q33 ch2-q34 ch2-q35 ch2-q36 ch2-q37 ch2-q38 ch2-q39');
  assign(QUESTIONS, 'sdt', 'ch3-q04 ch3-q18 ch3-q19');
  assign(QUESTIONS, 'motivation', 'ch3-q02 ch3-q03 ch3-q16 ch3-q17 ch3-q23 ch3-q32 ch3-q33 ch3-q34');
  assign(QUESTIONS, 'adherence', 'ch3-q07 ch3-q08 ch3-q10 ch3-q11 ch3-q20 ch3-q21 ch3-q22 ch3-q25 ch3-q38 ch3-q39 ch3-q42');

  root.QUIZ_VISUALS = { diagrams: DIAGRAMS, questions: QUESTIONS };
})(typeof window !== 'undefined' ? window : globalThis);
