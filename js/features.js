/* ==========================================================================
   SoroChess — features.js
   1) Preferences (board theme, sound, evaluation bar)
   2) Sound engine built on the Web Audio API (no audio files needed)
   3) Live evaluation bar driven by Stockfish, with a material-count fallback
   4) Engine file check, so a missing Stockfish file is reported clearly
   5) Chess.com-style colours for the game-review summary and graph
   6) Flags and an experimental rating on the player rows
   7) A compact, fixed right-hand menu with pop-out lists

   This file only reads the game's globals (g, me, res, draw, SF_BASE,
   reviewEngine, initStockfish ...) and wraps draw(); it does not edit the
   game logic in index.html.
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var boardEl = $('board');
  if (!boardEl || typeof g === 'undefined') { return; }

  /* ------------------------------------------------------------------
     1. Preferences
     ------------------------------------------------------------------ */
  var PREFS_KEY = 'sorochess.prefs.v1';
  var prefs = { theme: 'soro', sound: true, volume: 0.6, evalbar: true, country: 'MA' };

  try {
    var saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (saved && typeof saved === 'object') {
      Object.keys(prefs).forEach(function (k) {
        if (k in saved && typeof saved[k] === typeof prefs[k]) { prefs[k] = saved[k]; }
      });
    }
  } catch (e) { /* storage blocked: keep defaults */ }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  var FLAGS = {
    MA: { name: 'Morocco', svg: '<rect width="30" height="20" fill="#c1272d"/><path d="M15 5 L17.94 14.05 L10.24 8.45 L19.76 8.45 L12.06 14.05 Z" fill="none" stroke="#006233" stroke-width="1.1"/>' },
    UA: { name: 'Ukraine', svg: '<rect width="30" height="10" fill="#0057b7"/><rect y="10" width="30" height="10" fill="#ffd700"/>' },
    FR: { name: 'France', svg: '<rect width="10" height="20" fill="#0055a4"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ef4135"/>' },
    DE: { name: 'Germany', svg: '<rect width="30" height="7" fill="#000"/><rect y="7" width="30" height="6.5" fill="#dd0000"/><rect y="13.5" width="30" height="6.5" fill="#ffce00"/>' },
    ES: { name: 'Spain', svg: '<rect width="30" height="20" fill="#aa151b"/><rect y="5" width="30" height="10" fill="#f1bf00"/>' },
    IT: { name: 'Italy', svg: '<rect width="10" height="20" fill="#009246"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ce2b37"/>' },
    JP: { name: 'Japan', svg: '<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/>' },
    PL: { name: 'Poland', svg: '<rect width="30" height="10" fill="#fff"/><rect y="10" width="30" height="10" fill="#dc143c"/>' }
  };

  var BOT_COUNTRY = {
    'Little Koko': 'JP',
    'Teacher Salma': 'MA',
    'Engineer Adam': 'FR',
    'Guard Omar': 'ES',
    'Ninja Lina': 'IT',
    'Captain Zed': 'UA',
    'Genius Nova': 'DE',
    'Titan Max': 'PL'
  };

  /* ------------------------------------------------------------------
     Layout: wrap the board so the evaluation bar sits beside it
     ------------------------------------------------------------------ */
  var wrap = document.createElement('div');
  wrap.id = 'board-wrap';
  var bar = document.createElement('div');
  bar.id = 'evalbar';
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', 'Evaluation bar: equal position');
  bar.title = 'Evaluation: 0.0';
  bar.innerHTML = '<div class="fill"></div><span class="w on">0.0</span><span class="b"></span>';
  boardEl.parentNode.insertBefore(wrap, boardEl);
  wrap.appendChild(bar);
  wrap.appendChild(boardEl);

  var fillEl = bar.querySelector('.fill');
  var lblWhite = bar.querySelector('.w');
  var lblBlack = bar.querySelector('.b');

  function applyPrefs() {
    var root = document.documentElement;
    if (prefs.theme === 'soro') { root.removeAttribute('data-board'); }
    else { root.setAttribute('data-board', prefs.theme); }
    wrap.classList.toggle('no-eval', !prefs.evalbar);
  }

  /* ------------------------------------------------------------------
     2. Sound engine (Web Audio)
     ------------------------------------------------------------------ */
  var Sound = (function () {
    var ctx = null, master = null, noiseBuf = null;

    function ensure() {
      if (!prefs.sound) { return null; }
      try {
        if (!ctx) {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) { return null; }
          ctx = new AC();
          master = ctx.createGain();
          master.connect(ctx.destination);
          var len = Math.floor(ctx.sampleRate * 0.25);
          noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
          var data = noiseBuf.getChannelData(0);
          for (var i = 0; i < len; i++) { data[i] = Math.random() * 2 - 1; }
        }
        if (ctx.state === 'suspended') { ctx.resume(); }
        master.gain.value = prefs.volume;
        return ctx;
      } catch (e) { return null; }
    }

    function tone(c, o) {
      var t0 = c.currentTime + (o.start || 0);
      var dur = o.dur || 0.12;
      var osc = c.createOscillator();
      var amp = c.createGain();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(o.f, t0);
      if (o.f2) { osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + dur); }
      amp.gain.setValueAtTime(0.0001, t0);
      amp.gain.linearRampToValueAtTime(o.gain || 0.4, t0 + 0.004);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(amp);
      amp.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    function noise(c, o) {
      var t0 = c.currentTime + (o.start || 0);
      var dur = o.dur || 0.06;
      var src = c.createBufferSource();
      var flt = c.createBiquadFilter();
      var amp = c.createGain();
      src.buffer = noiseBuf;
      flt.type = o.type || 'lowpass';
      flt.frequency.value = o.freq || 1800;
      flt.Q.value = o.q || 0.8;
      amp.gain.setValueAtTime(o.gain || 0.3, t0);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(flt);
      flt.connect(amp);
      amp.connect(master);
      src.start(t0);
      src.stop(t0 + dur + 0.02);
    }

    /* A wooden "tock": a click of noise plus a short falling tone. */
    function knock(c, start, strength) {
      var s = strength || 1;
      noise(c, { start: start, dur: 0.045, gain: 0.35 * s, freq: 2400 });
      tone(c, { start: start, f: 210, f2: 120, type: 'triangle', dur: 0.09, gain: 0.5 * s });
    }

    /* One wooden impact: a very short sharp click and a few fast-dying resonances.
       Small random changes keep two captures from sounding identical. */
    function clack(c, start, s) {
      var v = 0.96 + Math.random() * 0.08;
      noise(c, { start: start, dur: 0.014, gain: 0.7 * s, type: 'bandpass', freq: 3200 * v, q: 0.9 });
      noise(c, { start: start, dur: 0.05, gain: 0.45 * s, type: 'bandpass', freq: 950 * v, q: 1.4 });
      [[190, 0.09, 0.45], [520, 0.055, 0.22], [1180, 0.03, 0.12]].forEach(function (m) {
        tone(c, { start: start, f: m[0] * v, f2: m[0] * v * 0.92, dur: m[1], gain: m[2] * s });
      });
    }

    var recipes = {
      move: function (c) { knock(c, 0, 1); },
      /* Wood on wood: the attacking piece strikes the other one, then lands. */
      capture: function (c) {
        clack(c, 0, 1);
        clack(c, 0.055, 0.62);
      },
      capturecheck: function (c) {
        recipes.capture(c);
        tone(c, { start: 0.15, f: 740, dur: 0.16, gain: 0.3 });
        tone(c, { start: 0.25, f: 988, dur: 0.24, gain: 0.3 });
      },
      check: function (c) {
        knock(c, 0, 1);
        tone(c, { start: 0.09, f: 740, dur: 0.16, gain: 0.3 });
        tone(c, { start: 0.19, f: 988, dur: 0.24, gain: 0.3 });
      },
      castle: function (c) { knock(c, 0, 0.9); knock(c, 0.11, 1.1); },
      promote: function (c) {
        knock(c, 0, 1);
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
          tone(c, { start: 0.09 + i * 0.07, f: f, dur: 0.22, gain: 0.28 });
        });
      },
      win: function (c) {
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
          tone(c, { start: i * 0.12, f: f, type: 'triangle', dur: i === 3 ? 0.6 : 0.28, gain: 0.32 });
        });
      },
      lose: function (c) {
        [392, 329.63, 261.63, 196].forEach(function (f, i) {
          tone(c, { start: i * 0.16, f: f, type: 'triangle', dur: i === 3 ? 0.6 : 0.3, gain: 0.32 });
        });
      },
      draw: function (c) {
        tone(c, { f: 440, type: 'triangle', dur: 0.26, gain: 0.3 });
        tone(c, { start: 0.2, f: 330, type: 'triangle', dur: 0.4, gain: 0.3 });
      }
    };

    function play(name) {
      var c = ensure();
      if (!c) { return; }
      try { (recipes[name] || recipes.move)(c); } catch (e) { /* audio is optional */ }
    }

    return { play: play, unlock: ensure };
  })();

  /* Browsers keep audio locked until the first tap or click. */
  document.addEventListener('pointerdown', function () { Sound.unlock(); }, { once: true, capture: true });

  /* The old single-tone beep is replaced by the sounds above. */
  window.beep = function () {};

  function moveSound(m) {
    if (m.promotion) { return 'promote'; }
    if (g.in_check()) { return m.captured ? 'capturecheck' : 'check'; }
    if (m.flags.indexOf('k') > -1 || m.flags.indexOf('q') > -1) { return 'castle'; }
    if (m.captured) { return 'capture'; }
    return 'move';
  }

  /* 1 = the player won, 0 = lost, 0.5 = draw (resignation, time-out, mate or draw). */
  function userScore() {
    if (typeof res !== 'undefined' && res) { return res === 'd' ? 0.5 : (res === me ? 1 : 0); }
    if (typeof flag !== 'undefined' && flag) { return flag === me ? 0 : 1; }
    if (g.in_checkmate()) { return g.turn() === me ? 0 : 1; }
    return 0.5;
  }

  function outcomeSound() {
    var sc = userScore();
    return sc === 1 ? 'win' : sc === 0 ? 'lose' : 'draw';
  }

  /* ------------------------------------------------------------------
     3. Evaluation bar
     ------------------------------------------------------------------ */
  var PIECE_CP = { p: 100, n: 300, b: 320, r: 500, q: 900, k: 0 };
  var evalState = { engine: null, failed: false, pending: null, running: false, lastFen: '' };

  function materialCp() {
    var total = 0;
    g.board().forEach(function (row) {
      row.forEach(function (p) {
        if (p) { total += (p.color === 'w' ? 1 : -1) * PIECE_CP[p.type]; }
      });
    });
    return total;
  }

  /* e: { cp } or { mate } from White's point of view; { over:'w'|'b'|'d' } for finished games. */
  function showEval(e, approx) {
    var pct, text, tip;
    if (e.over) {
      pct = e.over === 'w' ? 100 : e.over === 'b' ? 0 : 50;
      text = e.over === 'w' ? '1-0' : e.over === 'b' ? '0-1' : '1/2';
      tip = 'Game over: ' + (e.over === 'd' ? 'draw' : (e.over === 'w' ? 'White' : 'Black') + ' wins');
    } else if (typeof e.mate === 'number') {
      pct = e.mate > 0 ? 100 : 0;
      text = 'M' + Math.abs(e.mate);
      tip = (e.mate > 0 ? 'White' : 'Black') + ' mates in ' + Math.abs(e.mate);
    } else {
      pct = 100 / (1 + Math.exp(-e.cp / 260));
      text = Math.abs(e.cp / 100).toFixed(1);
      tip = 'Evaluation: ' + (e.cp > 0 ? '+' : '') + (e.cp / 100).toFixed(1);
    }
    var whiteLeads = pct >= 50;
    fillEl.style.height = pct + '%';
    lblWhite.textContent = text;
    lblBlack.textContent = text;
    lblWhite.classList.toggle('on', whiteLeads);
    lblBlack.classList.toggle('on', !whiteLeads);
    bar.classList.toggle('approx', !!approx);
    if (approx) { tip += ' (approximate: material only)'; }
    bar.title = tip;
    bar.setAttribute('aria-label', 'Evaluation bar: ' + tip);
  }

  function syncOrientation() {
    bar.classList.toggle('flip', me === 'b');
  }

  function showTerminal() {
    if (g.in_checkmate()) { showEval({ over: g.turn() === 'w' ? 'b' : 'w' }); }
    else { showEval({ over: 'd' }); }
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function analyse(fen) {
    var chain;
    if (evalState.engine) {
      chain = Promise.resolve(evalState.engine);
    } else {
      chain = Promise.resolve().then(function () {
        if (!SF_BASE) { throw new Error('Stockfish needs the hosted site'); }
        var eng = reviewEngine();
        return eng.ask(['uci'], 'uciok', null, 45000).then(function () {
          return eng.ask(['setoption name Threads value 1', 'setoption name Hash value 8', 'isready'], 'readyok', null, 15000);
        }).then(function () { evalState.engine = eng; return eng; });
      });
    }
    return chain.then(function (eng) {
      var score = null;
      var turn = fen.split(' ')[1];
      return eng.ask(['position fen ' + fen, 'go movetime 450'], 'bestmove', function (line) {
        var m = line.match(/\bscore (cp|mate) (-?\d+)/);
        if (m && !/(lower|upper)bound/.test(line)) { score = { kind: m[1], val: parseInt(m[2], 10) }; }
      }, 10000).then(function () {
        if (!score) { throw new Error('Stockfish returned no score'); }
        var sign = turn === 'w' ? 1 : -1;
        return score.kind === 'cp' ? { cp: sign * score.val } : { mate: sign * score.val };
      });
    });
  }

  function stopEngine() {
    if (evalState.engine) {
      try { evalState.engine.stop(new Error('evaluation stopped')); } catch (e) { /* already gone */ }
      evalState.engine = null;
    }
  }

  function markFailed() {
    evalState.failed = true;
    stopEngine();
    if (!g.game_over()) { showEval({ cp: materialCp() }, true); }
  }

  function runEvalLoop() {
    evalState.running = true;
    (function next() {
      var fen = evalState.pending;
      if (!fen || !prefs.evalbar) { evalState.running = false; return; }
      evalState.pending = null;

      /* Let the bot finish thinking first so the two searches never compete for the CPU. */
      var waited = 0;
      (function waitForBot() {
        var botBusy = (typeof aiBusy !== 'undefined') && aiBusy;
        if (botBusy && waited < 8000 && !evalState.pending) {
          waited += 150;
          setTimeout(waitForBot, 150);
          return;
        }
        if (evalState.pending) { next(); return; }
        analyse(fen).then(function (out) {
          if (!evalState.pending && fen === evalState.lastFen) { showEval(out); }
        }).catch(function () {
          if (prefs.evalbar) { markFailed(); }
        }).then(function () {
          if (evalState.failed) { evalState.running = false; return; }
          next();
        });
      })();
    })();
  }

  function scheduleEval() {
    var inPuzzle = (typeof puzzleMode !== 'undefined') && !!puzzleMode;
    wrap.classList.toggle('in-puzzle', inPuzzle);
    syncOrientation();
    if (!prefs.evalbar || inPuzzle) { return; }

    var fen = g.fen();
    if (fen === evalState.lastFen) { return; }
    evalState.lastFen = fen;

    if (g.game_over()) { evalState.pending = null; showTerminal(); return; }
    if (evalState.failed) { showEval({ cp: materialCp() }, true); return; }

    evalState.pending = fen;
    if (!evalState.running) { runEvalLoop(); }
  }

  /* ------------------------------------------------------------------
     Hook into draw(): runs after every board redraw
     ------------------------------------------------------------------ */
  var lastLen = g.history().length;
  var endKey = '';
  var previousDraw = window.draw;

  window.draw = function () {
    var out = previousDraw.apply(this, arguments);
    try { showTaken(); } catch (e) { console.warn('SoroChess taken pieces:', e); }
    try { afterDraw(); } catch (e) { console.warn('SoroChess features:', e); }
    return out;
  };

  /* Captured pieces, chess.com style: each player's row shows what that player
     has taken, plus the material lead. Rebuilt from the move list, so undo works. */
  function showTaken() {
    var worth = { p: 1, n: 3, b: 3, r: 5, q: 9 };
    var order = ['p', 'n', 'b', 'r', 'q'];
    var taken = { w: [], b: [] };
    g.history({ verbose: true }).forEach(function (m) {
      if (m.captured) { taken[m.color].push(m.captured); }
    });
    var lead = 0;                                  /* positive = White is ahead */
    g.board().forEach(function (row) {
      row.forEach(function (p) {
        if (p && worth[p.type]) { lead += (p.color === 'w' ? 1 : -1) * worth[p.type]; }
      });
    });

    var hist = g.history({ verbose: true }), tail = hist[hist.length - 1];
    var newest = tail && tail.captured ? tail.color + tail.captured : '';

    [['top', me === 'w' ? 'b' : 'w'], ['bot', me]].forEach(function (pair) {
      var row = $(pair[0]), color = pair[1];
      if (!row) { return; }
      var box = row.querySelector('.sc-taken');
      if (!box) { box = makeEl('div', 'sc-taken'); row.appendChild(box); }
      box.textContent = '';
      var victim = color === 'w' ? 'b' : 'w';
      order.forEach(function (type) {
        var count = taken[color].filter(function (t) { return t === type; }).length;
        if (!count) { return; }
        var group = makeEl('i', 'sc-tgroup');
        for (var i = 0; i < count; i++) {
          group.insertAdjacentHTML('beforeend', '<svg class="piece-' + (victim === 'w' ? 'white' : 'black') +
            '" data-piece-color="' + victim + '" viewBox="0 0 45 45" aria-hidden="true">' + P[type] + BASE + '</svg>');
        }
        if (newest === color + type) { group.lastChild.classList.add('sc-new'); }
        box.appendChild(group);
      });
      var plus = color === 'w' ? lead : -lead;
      if (plus > 0 && (taken.w.length || taken.b.length)) { box.appendChild(makeEl('em', 'sc-lead', '+' + plus)); }
      box.setAttribute('aria-label', 'Captured pieces: ' + taken[color].length);
    });
  }

  function afterDraw() {
    var hist = g.history({ verbose: true });
    var len = hist.length;
    var movePlayed = false;
    var inPuzzle = (typeof puzzleMode !== 'undefined') && !!puzzleMode;
    var inReview = (typeof rv !== 'undefined') && !!rv;

    if (len === lastLen + 1) {
      Sound.play(moveSound(hist[len - 1]));
      movePlayed = true;
    }
    lastLen = len;

    var timedOut = (typeof flag !== 'undefined') && !!flag;
    var resigned = (typeof res !== 'undefined') && !!res;
    var finished = g.game_over() || resigned || timedOut;

    if (finished && !inPuzzle && !inReview) {
      var key = hist.map(function (h) { return h.san; }).join(' ') + '|' + (resigned ? res : '') + '|' + (timedOut ? flag : '');
      if (key !== endKey) {
        endKey = key;
        recordRating(key, len);
        setTimeout(function () { Sound.play(outcomeSound()); }, movePlayed ? 350 : 0);
      }
    } else if (!finished) {
      endKey = '';
    }
    scheduleEval();
  }

  /* ------------------------------------------------------------------
     4. Engine file check
     ------------------------------------------------------------------ */
  function setEngineStatus(text, state) {
    var el = $('engine-status');
    if (!el) { return; }
    el.textContent = text;
    el.dataset.state = state || '';
  }

  function checkEngineFiles() {
    if (typeof SF_BASE === 'undefined' || !SF_BASE) {
      setEngineStatus('Engine: preview mode. Stockfish only runs on the hosted site.', 'bad');
      return;
    }
    if (location.protocol === 'file:') {
      setEngineStatus('Engine: open the site through a web server or GitHub Pages. Stockfish cannot load from a local file.', 'bad');
      return;
    }
    var files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
    var missing = [];
    Promise.all(files.map(function (f) {
      return fetch(SF_BASE + f, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
        if (r.status === 404) { missing.push(f); }
      }).catch(function () { missing.push(f); });
    })).then(function () {
      if (missing.length) {
        setEngineStatus('Engine files missing next to index.html: ' + missing.join(', ') + '. The basic bot is used until they are uploaded.', 'bad');
      } else {
        setEngineStatus('Engine: Stockfish files found.', 'ok');
      }
    });
  }

  if (typeof initStockfish === 'function') {
    var originalInit = window.initStockfish;
    window.initStockfish = function () {
      var p = originalInit.apply(this, arguments);
      p.then(function () {
        setEngineStatus('Engine: Stockfish is running.', 'ok');
      }, function (err) {
        setEngineStatus('Engine failed to start (' + (err && err.message ? err.message : 'unknown error') + '). The basic bot is used.', 'bad');
      });
      return p;
    };
  }

  /* ------------------------------------------------------------------
     Appearance & sound panel
     ------------------------------------------------------------------ */
  var panel = document.createElement('div');
  panel.id = 'appearance';
  panel.className = 'panel';
  panel.innerHTML =
    '<h2>Appearance &amp; sound</h2>' +
    '<div class="row">' +
      '<label for="pref-theme">Board' +
        '<select id="pref-theme">' +
          '<option value="soro">Soro (default)</option>' +
          '<option value="green">Classic green</option>' +
          '<option value="wood">Wooden brown</option>' +
          '<option value="night">Night blue</option>' +
        '</select>' +
      '</label>' +
    '</div>' +
    '<div class="row">' +
      '<label for="pref-sound"><input type="checkbox" id="pref-sound"> Sound</label>' +
      '<label for="pref-volume">Volume <input type="range" id="pref-volume" min="0" max="100" step="5"></label>' +
      '<label for="pref-eval"><input type="checkbox" id="pref-eval"> Evaluation bar</label>' +
    '</div>' +
    '<div class="row">' +
      '<label for="pref-country">Your flag' +
        '<select id="pref-country">' + countryOptions() + '</select>' +
      '</label>' +
    '</div>' +
    '<p id="engine-status" role="status"></p>';

  var tools = document.querySelector('.board-tools');
  if (tools) { tools.insertAdjacentElement('afterend', panel); }
  else { boardEl.parentNode.appendChild(panel); }

  $('pref-theme').value = prefs.theme;
  $('pref-sound').checked = prefs.sound;
  $('pref-volume').value = String(Math.round(prefs.volume * 100));
  $('pref-eval').checked = prefs.evalbar;
  $('pref-country').value = prefs.country;

  $('pref-theme').addEventListener('change', function (e) { prefs.theme = e.target.value; savePrefs(); applyPrefs(); });
  $('pref-sound').addEventListener('change', function (e) {
    prefs.sound = e.target.checked;
    savePrefs();
    if (prefs.sound) { Sound.play('move'); }
  });
  $('pref-volume').addEventListener('input', function (e) {
    prefs.volume = Math.max(0, Math.min(1, Number(e.target.value) / 100));
    savePrefs();
  });
  $('pref-volume').addEventListener('change', function () { Sound.play('capture'); });
  $('pref-country').addEventListener('change', function (e) {
    prefs.country = e.target.value;
    savePrefs();
    if (typeof clocks === 'function') { clocks(); }
  });
  $('pref-eval').addEventListener('change', function (e) {
    prefs.evalbar = e.target.checked;
    savePrefs();
    applyPrefs();
    if (prefs.evalbar) { evalState.lastFen = ''; scheduleEval(); }
    else { evalState.pending = null; stopEngine(); }
  });


  /* ------------------------------------------------------------------
     5. Game review makeover (Chess.com-style colours)
     Runs after the game's own showReview() has built the panel, then
     restyles the summary table and the evaluation graph.
     ------------------------------------------------------------------ */
  var TAG_STYLE = {
    Best:       { color: '#81b64c', icon: '\u2605', ink: '#ffffff' },
    Good:       { color: '#96af8b', icon: '\u2713', ink: '#ffffff' },
    Book:       { color: '#a88865', icon: '\uD83D\uDCD6', ink: '#ffffff' },
    Inaccuracy: { color: '#f7c631', icon: '?!', ink: '#3b2f00' },
    Mistake:    { color: '#e58f2a', icon: '?', ink: '#ffffff' },
    Miss:       { color: '#ff7769', icon: '\u2715', ink: '#ffffff' },
    Blunder:    { color: '#ca3431', icon: '??', ink: '#ffffff' }
  };
  var GRAPH_DOTS = ['Blunder', 'Mistake', 'Miss', 'Inaccuracy'];

  function makeEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) { el.className = cls; }
    if (text !== undefined) { el.textContent = text; }
    return el;
  }

  function badge(name) {
    var st = TAG_STYLE[name];
    var b = makeEl('span', 'sc-badge', st ? st.icon : '');
    if (st) { b.style.background = st.color; b.style.color = st.ink; }
    return b;
  }

  function coachMessage(accuracy, blunders) {
    var text;
    if (accuracy >= 90) { text = 'Outstanding! You played almost like an engine.'; }
    else if (accuracy >= 80) { text = 'Great game! You spotted your chances and used them.'; }
    else if (accuracy >= 65) { text = 'A solid game. A few slips made the difference: check the dots on the graph.'; }
    else { text = 'A tough one, but every game teaches something. The red dots show the key moments.'; }
    if (blunders > 0) { text += ' You had ' + blunders + (blunders === 1 ? ' blunder.' : ' blunders.'); }
    return text;
  }

  function userMistakeCount(tag) {
    if (typeof rv === 'undefined' || !rv || !rv.moves) { return 0; }
    var mine = me === 'w' ? 0 : 1;
    return rv.moves.filter(function (m, i) { return i % 2 === mine && m.tag === tag; }).length;
  }

  function restyleSummary(rep) {
    var table = rep.querySelector('table');
    if (!table || table.dataset.styled) { return; }
    var rows = [];
    for (var i = 0; i < table.rows.length; i++) {
      var cells = [];
      for (var j = 0; j < table.rows[i].cells.length; j++) { cells.push(table.rows[i].cells[j].textContent); }
      rows.push(cells);
    }
    if (rows.length < 2) { return; }

    var vsPerson = (typeof online !== 'undefined') && !!online;
    var imported = !!window.pgnNames;
    var box = makeEl('div', 'sc-summary');
    box.dataset.styled = '1';

    var head = makeEl('div', 'sc-players');
    var userAccuracy = 0;
    [['w', 1, 'white'], ['b', 2, 'black']].forEach(function (p) {
      var color = p[0];
      var isUser = color === me;
      var label = rows[0][p[1]];
      var shown = (!isUser && !vsPerson && !imported) ? botName() : label.replace(/ \((White|Black)\)$/, '');
      var card = makeEl('div', 'sc-player ' + p[2]);

      var who = makeEl('span', 'sc-pname');
      var country = imported ? '' : (isUser ? prefs.country : (vsPerson ? '' : (BOT_COUNTRY[shown] || '')));
      if (country) { who.appendChild(flagEl(country)); }
      who.appendChild(document.createTextNode(shown));
      card.appendChild(who);

      if (!imported) {
        var ratingLine = makeEl('span', 'sc-prating');
        if (isUser) {
          ratingLine.textContent = String(ratingForDisplay());
          if (lastRated && lastRated.delta !== 0) {
            var d = makeEl('b', lastRated.delta > 0 ? 'sc-delta up' : 'sc-delta down', (lastRated.delta > 0 ? ' +' : ' ') + lastRated.delta);
            ratingLine.appendChild(d);
          }
        } else if (!vsPerson) {
          ratingLine.textContent = String(opponentRating());
        }
        if (ratingLine.textContent) { card.appendChild(ratingLine); }
      }

      var acc = makeEl('strong', 'sc-acc', rows[1][p[1]]);
      card.appendChild(acc);
      card.appendChild(makeEl('small', '', 'Accuracy'));
      head.appendChild(card);
      if (isUser) { userAccuracy = parseFloat(rows[1][p[1]]) || 0; }
    });

    var coach = makeEl('div', 'sc-coach');
    coach.appendChild(makeEl('span', 'sc-coach-face', '\uD83C\uDF93'));
    coach.appendChild(makeEl('p', 'sc-coach-bubble', coachMessage(userAccuracy, userMistakeCount('Blunder'))));
    box.appendChild(coach);
    box.appendChild(head);

    var list = makeEl('div', 'sc-rows');
    rows.slice(2).forEach(function (r) {
      var st = TAG_STYLE[r[0]];
      var row = makeEl('div', 'sc-row');
      row.appendChild(makeEl('span', 'sc-label', r[0]));
      [r[1], badge(r[0]), r[2]].forEach(function (cell, idx) {
        if (idx === 1) { row.appendChild(cell); return; }
        var n = makeEl('span', 'sc-count', cell);
        if (st) { n.style.color = st.color; }
        if (String(cell) === '0') { n.classList.add('zero'); }
        row.appendChild(n);
      });
      list.appendChild(row);
    });
    box.appendChild(list);

    table.parentNode.replaceChild(box, table);
  }

  function restyleGraph(rep) {
    var svg = rep.querySelector('#graph');
    if (!svg || svg.dataset.styled) { return; }
    svg.dataset.styled = '1';

    svg.insertAdjacentHTML('afterbegin',
      '<defs>' +
        '<linearGradient id="sc-bg" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#3f7fbf"/><stop offset="1" stop-color="#27507f"/>' +
        '</linearGradient>' +
        '<linearGradient id="sc-white" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d7e6f4"/>' +
        '</linearGradient>' +
      '</defs>');
    var rect = svg.querySelector('rect');
    var area = svg.querySelector('polygon');
    var mid = svg.querySelector('line');
    if (rect) { rect.setAttribute('fill', 'url(#sc-bg)'); }
    if (area) { area.setAttribute('fill', 'url(#sc-white)'); }
    if (mid) { mid.setAttribute('stroke', '#ffd34d'); mid.setAttribute('stroke-dasharray', '4 3'); mid.setAttribute('opacity', '0.8'); }

    /* Coloured dots for the moves that matter, drawn in HTML so they stay round. */
    var holder = svg.parentNode;
    holder.classList.add('sc-graph');
    if (typeof rv === 'undefined' || !rv || !rv.moves || !rv.share) { return; }
    var n = rv.moves.length;
    rv.moves.forEach(function (m, i) {
      if (GRAPH_DOTS.indexOf(m.tag) < 0) { return; }
      var dot = makeEl('i', 'sc-dot');
      dot.style.left = ((i + 1) / n * 100) + '%';
      dot.style.top = ((1 - rv.share[i + 1]) * 100) + '%';
      dot.style.background = TAG_STYLE[m.tag].color;
      dot.title = m.san + ': ' + m.tag;
      holder.appendChild(dot);
    });
  }

  function restyleReview() {
    var rep = $('rep');
    if (!rep) { return; }
    try { restyleSummary(rep); restyleGraph(rep); }
    catch (e) { console.warn('SoroChess review makeover:', e); }
  }

  if (typeof showReview === 'function') {
    var originalShowReview = window.showReview;
    window.showReview = function () {
      var out = originalShowReview.apply(this, arguments);
      restyleReview();
      return out;
    };
  }
  window.SoroFeatures = { restyleReview: restyleReview };

  /* A one second search per move gives a much sounder review than the 0.4 s default. */
  var levelSelect = $('an-level');
  if (levelSelect && levelSelect.querySelector('option[value="1000"]')) { levelSelect.value = '1000'; }


  /* ------------------------------------------------------------------
     6. Flags, experimental rating and player rows
     Flags are drawn as small SVG pictures, because Windows cannot show
     flag emoji. To change a bot's country, edit BOT_COUNTRY below.
     ------------------------------------------------------------------ */
  function countryOptions() {
    var html = '<option value="">No flag</option>';
    Object.keys(FLAGS).forEach(function (code) {
      html += '<option value="' + code + '">' + FLAGS[code].name + '</option>';
    });
    return html;
  }

  function flagEl(code) {
    var f = FLAGS[code];
    var el = makeEl('i', 'sc-flag');   /* an <i>, so the row's span:before avatar rule does not apply */
    if (f) {
      el.title = f.name;
      el.style.backgroundImage = 'url("data:image/svg+xml,' +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20" preserveAspectRatio="none">' + f.svg + '</svg>') + '")';
    }
    return el;
  }

  /* An experimental Elo kept in this browser: it rises and falls after each game against the computer. */
  var RATING_KEY = 'sorochess.rating.v1';
  var START_RATING = 800;
  var lastRated = null;   /* { prev, now, delta } for the game that just finished */

  function readRating() {
    try {
      var r = JSON.parse(localStorage.getItem(RATING_KEY) || 'null');
      if (r && typeof r.rating === 'number') { return r; }
    } catch (e) { /* ignore */ }
    return { rating: START_RATING, games: 0, last: '' };
  }

  function writeRating(r) {
    try { localStorage.setItem(RATING_KEY, JSON.stringify(r)); } catch (e) { /* ignore */ }
  }

  function recordRating(key, plies) {
    var vsComputer = (typeof online !== 'undefined') && !online;
    var started = (typeof ready !== 'undefined') && ready;
    if (!vsComputer || !started || plies < 2 || window.pgnNames) { return; }
    var r = readRating();
    if (r.last === key) { return; }
    var oppElo = Number($('lv') && $('lv').value) || 1000;
    var expected = 1 / (1 + Math.pow(10, (oppElo - r.rating) / 400));
    var next = Math.max(100, Math.round(r.rating + 32 * (userScore() - expected)));
    lastRated = { prev: r.rating, now: next, delta: next - r.rating };
    writeRating({ rating: next, games: r.games + 1, last: key });
  }

  /* The rating the player had when the current (or just finished) game started. */
  function ratingForDisplay() {
    var inReview = (typeof rv !== 'undefined') && !!rv;
    if (lastRated && (endKey || inReview)) { return lastRated.prev; }
    return readRating().rating;
  }

  function botName() {
    return (typeof botLabel === 'function') ? botLabel() : 'Soro Classic';
  }

  function opponentRating() {
    return Number($('lv') && $('lv').value) || null;
  }

  function decorateRow(id, color) {
    var row = $(id);
    var span = row && row.children[0];
    if (!span) { return; }
    var name = span.textContent;
    if (/^(White|Black): /.test(name) || !name) { return; }
    var vsPerson = (typeof online !== 'undefined') && !!online;
    var country = '', rating = null;
    if (color === me) { country = prefs.country; rating = ratingForDisplay(); }
    else if (!vsPerson) { country = BOT_COUNTRY[name] || ''; rating = opponentRating(); }
    span.textContent = '';
    if (country) { span.appendChild(flagEl(country)); }
    if (rating !== null) { span.appendChild(makeEl('em', 'sc-rating', '(' + rating + ')')); }
    span.appendChild(document.createTextNode(name));
  }

  function decorateRows() {
    try {
      decorateRow('top', me === 'w' ? 'b' : 'w');
      decorateRow('bot', me);
    } catch (e) { console.warn('SoroChess rows:', e); }
  }

  if (typeof clocks === 'function') {
    var originalClocks = window.clocks;
    window.clocks = function () {
      var out = originalClocks.apply(this, arguments);
      decorateRows();
      return out;
    };
  }

  /* ------------------------------------------------------------------
     7. Compact right-hand menu
     Four groups (Play, Puzzles, Learn, Progress). Hover, focus or tap a
     group to open its list beside the menu. The two puzzle challenge
     buttons live inside the Puzzles list. The menu stays fixed while the
     page scrolls, and the original links are moved, not copied, so
     every existing click handler keeps working.
     ------------------------------------------------------------------ */
  var RAIL_GROUPS = [
    { id: 'play',     label: 'Play',     icon: '\u265F',         acc: '#81b64c', items: ['play', 'online', 'bots'] },
    { id: 'puzzles',  label: 'Puzzles',  icon: '\uD83E\uDDE9',   acc: '#f5a623', items: ['puzzle-day', 'puzzle-rush', 'puzzle-battle', 'custom-puzzles'], challenges: true },
    { id: 'learn',    label: 'Learn',    icon: '\uD83C\uDF93',   acc: '#4f8fc4', items: ['lessons', 'coach', 'openings'] },
    { id: 'progress', label: 'Progress', icon: '\uD83D\uDCCA',   acc: '#a66bd8', items: ['stats', 'review', 'history', 'tournaments', 'variants'] }
  ];

  function buildRail() {
    var side = document.querySelector('.sidebar');
    if (!side || side.querySelector('.sc-rail')) { return; }

    var links = {};
    Array.prototype.forEach.call(side.querySelectorAll('a[data-nav]'), function (a) { links[a.dataset.nav] = a; });

    var rail = makeEl('div', 'sc-rail');
    var brand = side.querySelector('.side-brand');
    if (brand) { rail.appendChild(brand); }

    RAIL_GROUPS.forEach(function (grp) {
      var box = makeEl('div', 'sc-group');
      box.style.setProperty('--acc', grp.acc);

      var btn = makeEl('button', 'sc-gbtn');
      btn.type = 'button';
      btn.setAttribute('aria-haspopup', 'true');
      btn.setAttribute('aria-expanded', 'false');
      btn.appendChild(makeEl('span', 'sc-gicon', grp.icon));
      btn.appendChild(makeEl('span', 'sc-glabel', grp.label));
      btn.appendChild(makeEl('span', 'sc-gcaret', '\u2039'));

      var fly = makeEl('div', 'sc-fly');
      fly.appendChild(makeEl('p', 'sc-fly-title', grp.label));

      if (grp.challenges) {
        var ch = makeEl('div', 'sc-challenges');
        [$('rush-open'), $('hp-open')].forEach(function (b) { if (b) { ch.appendChild(b); } });
        if (ch.children.length) { fly.appendChild(ch); }
      }

      var list = makeEl('nav', 'side-nav sc-fly-list');
      list.setAttribute('aria-label', grp.label);
      grp.items.forEach(function (key) { if (links[key]) { list.appendChild(links[key]); } });
      fly.appendChild(list);

      box.appendChild(btn);
      box.appendChild(fly);
      rail.appendChild(box);
    });

    /* Hide the old menu content (kept in the page so nothing that points at it breaks). */
    Array.prototype.forEach.call(side.children, function (c) { c.classList.add('sc-old'); });
    side.insertBefore(rail, side.firstChild);

    var groups = Array.prototype.slice.call(rail.querySelectorAll('.sc-group'));
    function closeAll(except) {
      groups.forEach(function (gr) {
        if (gr !== except) {
          gr.classList.remove('open');
          gr.querySelector('.sc-gbtn').setAttribute('aria-expanded', 'false');
        }
      });
    }
    groups.forEach(function (gr) {
      var btn = gr.querySelector('.sc-gbtn');
      btn.addEventListener('click', function (e) {
        var willOpen = !gr.classList.contains('open');
        closeAll(gr);
        gr.classList.toggle('open', willOpen);
        btn.setAttribute('aria-expanded', String(willOpen));
        e.stopPropagation();
      });
      gr.querySelector('.sc-fly').addEventListener('click', function (e) {
        if (!e.target.closest('a, button')) { return; }
        rail.classList.add('quiet');          /* stay closed until the pointer leaves */
        setTimeout(function () {
          closeAll();
          if (document.activeElement && rail.contains(document.activeElement)) { document.activeElement.blur(); }
        }, 0);
      });
    });
    rail.addEventListener('mouseleave', function () { rail.classList.remove('quiet'); });
    document.addEventListener('click', function (e) { if (!rail.contains(e.target)) { closeAll(); } });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeAll(); } });
  }

  /* ------------------------------------------------------------------
     Bot strength. From 1320 up, Stockfish's own Elo limiter is used. Below
     that, it plays the 1320 setting but sometimes makes any legal move, more
     often the lower the rating. Elo values are approximations.
     ------------------------------------------------------------------ */
  function randomShare(elo) {
    var pts = [[100, 0.95], [250, 0.9], [600, 0.5], [1000, 0.22], [1320, 0]];
    if (elo >= 1320) { return 0; }
    for (var i = 1; i < pts.length; i++) {
      if (elo <= pts[i][0]) {
        var a = pts[i - 1], b = pts[i];
        return a[1] + (b[1] - a[1]) * Math.max(0, elo - a[0]) / (b[0] - a[0]);
      }
    }
    return 0;
  }

  if (typeof stockfishMove === 'function') {
    window.stockfishMove = function (fen, elo) {
      if (Math.random() < randomShare(elo)) {
        var list = new Chess(fen).moves({ verbose: true });
        var m = list[Math.floor(Math.random() * list.length)];
        if (m) {
          return new Promise(function (done) {
            setTimeout(function () { done(m.from + m.to + (m.promotion || '')); }, 600);
          });
        }
      }
      return initStockfish().then(function () {
        var limit = elo < 3000;
        var time = total ? Math.max(80, Math.min(800, Math.round(rem[g.turn()] * 1000 / 30))) : 800;
        sfWorker.postMessage('setoption name MultiPV value 1');
        sfWorker.postMessage('setoption name Skill Level value 20');
        sfWorker.postMessage('setoption name UCI_LimitStrength value ' + limit);
        if (limit) { sfWorker.postMessage('setoption name UCI_Elo value ' + Math.max(1320, elo)); }
        return waitStockfishReady().then(function () {
          return new Promise(function (resolve, reject) {
            var timer = setTimeout(function () {
              sfBestResolve = sfBestReject = null;
              reject(new Error('Stockfish move timed out'));
            }, time + 12000);
            sfBestResolve = function (uci) { clearTimeout(timer); resolve(uci); };
            sfBestReject = function (e) { clearTimeout(timer); reject(e); };
            sfWorker.postMessage('position fen ' + fen);
            sfWorker.postMessage('go movetime ' + time);
          });
        });
      });
    };
  }

  /* ------------------------------------------------------------------
     Bot picker: one button above Start game opens the list of opponents.
     ------------------------------------------------------------------ */
  function buildBotPicker() {
    var grid = $('bots'), setup = $('setup'), panel = $('bot-panel');
    if (!grid || !setup) { return; }
    var dlg = makeEl('dialog', 'sc-botdlg');
    var close = makeEl('button', 'sc-botclose', 'Close');
    close.type = 'button';
    close.onclick = function () { dlg.close(); };
    var cards = Array.prototype.slice.call(grid.children);
    cards.sort(function (a, b) {
      return parseInt(a.querySelector('small').textContent, 10) - parseInt(b.querySelector('small').textContent, 10);
    }).forEach(function (c) { grid.appendChild(c); });
    dlg.appendChild(makeEl('h2', '', 'Choose your bot'));
    dlg.appendChild(grid);
    if (panel) { dlg.appendChild(panel); }
    dlg.appendChild(close);
    document.body.appendChild(dlg);

    var open = makeEl('button', 'sc-botopen');
    open.type = 'button';
    function label() { open.textContent = '\u265F Bot: ' + botName() + ' (' + $('lv').value + ') \u25BE'; }
    open.onclick = function () { dlg.showModal(); };
    setup.parentNode.insertBefore(open, setup);
    grid.addEventListener('click', function (e) {
      if (e.target.closest('button')) { dlg.close(); label(); decorateRows(); }
    });
    dlg.addEventListener('close', function () { label(); decorateRows(); });
    var link = document.querySelector('a[data-nav="bots"]');
    if (link) { link.addEventListener('click', function () { setTimeout(function () { dlg.showModal(); }, 0); }); }
    label();
  }

  /* ------------------------------------------------------------------
     Hard puzzles: a big board, and two side cards where the one that must
     move lights up (instead of a "White to move" sentence).
     ------------------------------------------------------------------ */
  function buildPuzzleStage() {
    var box = $('hp'), board = $('hpb'), msg = $('hp-msg');
    if (!box || !board || !msg) { return; }
    function card(cls) {
      var el = makeEl('div', 'sc-turn ' + cls);
      el.innerHTML = '<svg viewBox="0 0 45 45" aria-hidden="true"></svg><span></span>';
      return el;
    }
    var them = card('them'), you = card('you');
    box.insertBefore(them, msg);
    box.insertBefore(you, msg.nextSibling);
    var actions = makeEl('div', 'sc-actions');
    ['hp-next', 'hp-close', 'hp-hint'].forEach(function (id) { if ($(id)) { actions.appendChild($(id)); } });
    box.appendChild(actions);

    function dress(el, color, name) {
      el.dataset.color = color;
      el.firstChild.innerHTML = P.k + BASE;
      el.lastChild.textContent = name;
    }
    function light(who) {
      them.classList.toggle('on', who === 'them');
      you.classList.toggle('on', who === 'you');
      you.setAttribute('aria-current', String(who === 'you'));
    }
    new MutationObserver(function () {
      var first = board.firstChild;
      if (!first) { return; }
      var mine = /^a8/.test(first.getAttribute('aria-label')) ? 'w' : 'b';
      var theirs = mine === 'w' ? 'b' : 'w';
      box.dataset.side = mine;
      dress(you, mine, 'You: ' + (mine === 'w' ? 'White' : 'Black'));
      dress(them, theirs, theirs === 'w' ? 'White' : 'Black');
      light('you');
    }).observe(board, { childList: true });
    new MutationObserver(function () {
      var t = msg.textContent;
      if (/to move$/.test(t)) { msg.textContent = ''; }
      else if (/Keep going/.test(t)) { light('them'); }
      else if (/^Loading|^Could not|Solved/.test(t)) { light(''); }
    }).observe(msg, { childList: true });
  }

  /* ------------------------------------------------------------------
     Pawn promotion: the player picks queen, rook, bishop or knight.
     ------------------------------------------------------------------ */
  if (typeof press === 'function') {
    var autoPress = window.press;
    var promo = makeEl('dialog', 'sc-promo');
    document.body.appendChild(promo);
    window.press = function (sq) {
      var from = sel;
      var needs = from && !res && !rv && ready && !flag && g.turn() === me &&
        g.moves({ square: from, verbose: true }).some(function (m) { return m.to === sq && m.promotion; });
      if (!needs) { return autoPress.apply(this, arguments); }
      if (promo.open) { return false; }
      var fen = g.fen();
      promo.textContent = '';
      [['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']].forEach(function (p) {
        var b = makeEl('button');
        b.type = 'button';
        b.innerHTML = '<svg class="' + (me === 'w' ? 'piece-white' : 'piece-black') + '" viewBox="0 0 45 45" aria-hidden="true">' + P[p[0]] + BASE + '</svg><span>' + p[1] + '</span>';
        b.onclick = function () {
          promo.close();
          if (g.fen() !== fen || res || flag) { return; }   /* game changed or ended meanwhile */
          var played = g.move({ from: from, to: sq, promotion: p[0] });
          if (!played) { return; }
          sel = null; redo = [];
          if (puzzleMode) { puzzleMovePlayed(played); return; }
          draw();
          if (online) { online(); } else { t = setTimeout(ai, 90); }
        };
        promo.appendChild(b);
      });
      promo.showModal();
      return false;
    };
  }

  buildPuzzleStage();
  applyPrefs();
  syncOrientation();
  checkEngineFiles();
  buildRail();
  buildBotPicker();
  decorateRows();
  showTaken();
  scheduleEval();
})();
