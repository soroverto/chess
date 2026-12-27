/* ==========================================================================
   SoroChess — features.js
   1) Preferences (board theme, sound, evaluation bar)
   2) Sound engine built on the Web Audio API (no audio files needed)
   3) Live evaluation bar driven by Stockfish, with a material-count fallback
   4) Engine file check, so a missing Stockfish file is reported clearly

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
  var prefs = { theme: 'soro', sound: true, volume: 0.6, evalbar: true };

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

    var recipes = {
      move: function (c) { knock(c, 0, 1); },
      capture: function (c) {
        noise(c, { dur: 0.11, gain: 0.6, freq: 1500 });
        tone(c, { f: 170, f2: 80, type: 'triangle', dur: 0.14, gain: 0.6 });
        tone(c, { f: 330, f2: 200, type: 'square', dur: 0.05, gain: 0.1 });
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
    if (g.in_check()) { return 'check'; }
    if (m.flags.indexOf('k') > -1 || m.flags.indexOf('q') > -1) { return 'castle'; }
    if (m.captured) { return 'capture'; }
    return 'move';
  }

  function outcomeSound() {
    if (typeof res !== 'undefined' && res) {
      if (res === 'd') { return 'draw'; }
      return res === me ? 'win' : 'lose';
    }
    if (g.in_checkmate()) { return g.turn() === me ? 'lose' : 'win'; }
    return 'draw';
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
    try { afterDraw(); } catch (e) { console.warn('SoroChess features:', e); }
    return out;
  };

  function afterDraw() {
    var hist = g.history({ verbose: true });
    var len = hist.length;
    var movePlayed = false;
    var inPuzzle = (typeof puzzleMode !== 'undefined') && !!puzzleMode;

    if (len === lastLen + 1) {
      Sound.play(moveSound(hist[len - 1]));
      movePlayed = true;
    }
    lastLen = len;

    var finished = g.game_over() || (typeof res !== 'undefined' && !!res);
    if (finished && !inPuzzle) {
      var key = hist.map(function (h) { return h.san; }).join(' ') + '|' + (typeof res !== 'undefined' && res ? res : '');
      if (key !== endKey) {
        endKey = key;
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
    '<p id="engine-status" role="status"></p>';

  var tools = document.querySelector('.board-tools');
  if (tools) { tools.insertAdjacentElement('afterend', panel); }
  else { boardEl.parentNode.appendChild(panel); }

  $('pref-theme').value = prefs.theme;
  $('pref-sound').checked = prefs.sound;
  $('pref-volume').value = String(Math.round(prefs.volume * 100));
  $('pref-eval').checked = prefs.evalbar;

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
  $('pref-eval').addEventListener('change', function (e) {
    prefs.evalbar = e.target.checked;
    savePrefs();
    applyPrefs();
    if (prefs.evalbar) { evalState.lastFen = ''; scheduleEval(); }
    else { evalState.pending = null; stopEngine(); }
  });

  applyPrefs();
  syncOrientation();
  checkEngineFiles();
  scheduleEval();
})();
