(function () {
  'use strict';

  const MAX_LINE = 1024;
  const MAX_MOVE = 10000;
  const LH = 20;
  const PAD_T = 6;
  const PAD_L = 12;
  const INDENT = '  ';

  const COMMANDS = [
    { name: 'STRING', signature: 'STRING text', doc: 'Types the text exactly as written. Everything after the first space is typed. Only ASCII characters can be typed; trailing spaces are dropped.', example: 'STRING Hello world' },
    { name: 'STRINGLN', signature: 'STRINGLN text', doc: 'Types the text, then presses Enter.', example: 'STRINGLN git status' },
    { name: 'KEY', signature: 'KEY combo', doc: 'Taps a key or a combination of keys joined with +, e.g. CTRL+C, CTRL+SHIFT+ESC, ALT+F4, or a single character such as a.', example: 'KEY CTRL+SHIFT+ESC' },
    { name: 'HOLD', signature: 'HOLD combo', doc: 'Presses keys and keeps them down until RELEASE or until the macro stops.', example: 'HOLD SHIFT' },
    { name: 'RELEASE', signature: 'RELEASE [combo | ALL]', doc: 'Releases the given keys. With no keys, or ALL, releases every key.', example: 'RELEASE SHIFT' },
    { name: 'DELAY', signature: 'DELAY ms', doc: 'Waits the given number of milliseconds (1000 = one second).', example: 'DELAY 500' },
    { name: 'MOVE', signature: 'MOVE x y', doc: 'Moves the mouse by x, y pixels from where it is. Negative x is left, negative y is up. Each value -10000 to 10000.', example: 'MOVE 100 -50' },
    { name: 'CLICK', signature: 'CLICK [LEFT | RIGHT | MIDDLE]', doc: 'Clicks a mouse button. LEFT when no button is given.', example: 'CLICK RIGHT' },
    { name: 'DOUBLECLICK', signature: 'DOUBLECLICK [LEFT | RIGHT | MIDDLE]', doc: 'Double-clicks a mouse button. LEFT when no button is given.', example: 'DOUBLECLICK' },
    { name: 'MOUSEDOWN', signature: 'MOUSEDOWN [LEFT | RIGHT | MIDDLE]', doc: 'Presses a mouse button and keeps it down (for dragging) until MOUSEUP.', example: 'MOUSEDOWN' },
    { name: 'MOUSEUP', signature: 'MOUSEUP [LEFT | RIGHT | MIDDLE]', doc: 'Releases a mouse button pressed with MOUSEDOWN.', example: 'MOUSEUP' },
    { name: 'SCROLL', signature: 'SCROLL n', doc: 'Turns the mouse wheel: positive scrolls up, negative scrolls down (-127 to 127 per command).', example: 'SCROLL -5' },
    { name: 'DO', signature: 'DO [n]', doc: 'Starts a block that repeats n times, or forever when n is left out. The block ends at the matching LOOP. Blocks can be nested.', example: 'DO 3' },
    { name: 'LOOP', signature: 'LOOP', doc: 'Ends a DO block. Without an open DO it restarts the whole macro (toggle and hold pins) or ends the run (once pins).', example: 'LOOP' },
  ];
  const CMD_MAP = new Map(COMMANDS.map(c => [c.name, c]));

  const KEY_LIST = [
    ['CTRL', 'Left Control'], ['SHIFT', 'Left Shift'], ['ALT', 'Left Alt'], ['GUI', 'Windows / Command key'],
    ['ENTER', 'Enter'], ['ESC', 'Escape'], ['TAB', 'Tab'], ['SPACE', 'Space bar'],
    ['BACKSPACE', 'Backspace'], ['DELETE', 'Delete'], ['INSERT', 'Insert'],
    ['UP', 'Arrow up'], ['DOWN', 'Arrow down'], ['LEFT', 'Arrow left'], ['RIGHT', 'Arrow right'],
    ['HOME', 'Home'], ['END', 'End'], ['PAGEUP', 'Page Up'], ['PAGEDOWN', 'Page Down'],
    ['F1', 'Function key 1'], ['F2', 'Function key 2'], ['F3', 'Function key 3'], ['F4', 'Function key 4'],
    ['F5', 'Function key 5'], ['F6', 'Function key 6'], ['F7', 'Function key 7'], ['F8', 'Function key 8'],
    ['F9', 'Function key 9'], ['F10', 'Function key 10'], ['F11', 'Function key 11'], ['F12', 'Function key 12'],
    ['RCTRL', 'Right Control'], ['RSHIFT', 'Right Shift'], ['RALT', 'Right Alt (AltGr)'],
    ['CAPSLOCK', 'Caps Lock'], ['NUMLOCK', 'Num Lock'], ['SCROLLLOCK', 'Scroll Lock'],
    ['PRINTSCREEN', 'Print Screen'], ['PAUSE', 'Pause / Break'], ['MENU', 'Context menu key'],
    ['CONTROL', 'Same as CTRL'], ['WIN', 'Same as GUI (Windows key)'], ['WINDOWS', 'Same as GUI (Windows key)'],
    ['CMD', 'Same as GUI (Command key)'], ['RETURN', 'Same as ENTER'], ['ESCAPE', 'Same as ESC'], ['DEL', 'Same as DELETE'],
  ];
  const KEY_DOC = new Map(KEY_LIST);
  const KEY_NAMES = new Set(['CTRL', 'CONTROL', 'SHIFT', 'ALT', 'GUI', 'WIN', 'WINDOWS', 'CMD', 'RCTRL', 'RSHIFT', 'RALT',
    'ENTER', 'RETURN', 'ESC', 'ESCAPE', 'TAB', 'BACKSPACE', 'DELETE', 'DEL', 'INSERT', 'SPACE', 'UP', 'DOWN', 'LEFT',
    'RIGHT', 'HOME', 'END', 'PAGEUP', 'PAGEDOWN', 'CAPSLOCK', 'PRINTSCREEN', 'SCROLLLOCK', 'PAUSE', 'NUMLOCK', 'MENU']);
  const BUTTONS = [['LEFT', 'Left button (default)'], ['RIGHT', 'Right button'], ['MIDDLE', 'Middle button / wheel']];
  const BUTTON_OPS = new Set(['CLICK', 'DOUBLECLICK', 'MOUSEDOWN', 'MOUSEUP']);
  const KEY_OPS = new Set(['KEY', 'HOLD', 'RELEASE']);
  const SEV_RANK = { info: 1, warning: 2, error: 3 };

  function isWs(c) { return c === 32 || (c >= 9 && c <= 13); }
  function trimSpan(s) {
    let l = 0, r = s.length;
    while (l < r && isWs(s.charCodeAt(l))) l++;
    while (r > l && isWs(s.charCodeAt(r - 1))) r--;
    return [l, r];
  }
  function trimA(s) { const [l, r] = trimSpan(s); return s.slice(l, r); }
  function upA(s) { return s.replace(/[a-z]+/g, m => m.toUpperCase()); }
  function utf8Len(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }
  function atol(s) {
    let i = 0;
    while (i < s.length && isWs(s.charCodeAt(i))) i++;
    let neg = false;
    if (s[i] === '+' || s[i] === '-') { neg = s[i] === '-'; i++; }
    let v = 0;
    while (i < s.length && s[i] >= '0' && s[i] <= '9') { v = v * 10 + (s.charCodeAt(i) - 48); if (v > 2147483648) v = 2147483648; i++; }
    v = neg ? -v : v;
    return Math.max(-2147483648, Math.min(2147483647, v));
  }
  function parseIntA(s) {
    const t = trimA(s);
    if (!t) return null;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (!(c >= '0' && c <= '9') && !(i === 0 && c === '-')) return null;
    }
    return atol(t);
  }
  function keyOf(part) {
    const t = trimA(part);
    if (!t) return { ok: false };
    if (t.length === 1 && t.charCodeAt(0) < 0x80) return { ok: true };
    const u = upA(t);
    if (KEY_NAMES.has(u)) return { ok: true, name: u };
    if (u[0] === 'F') {
      const n = atol(u.slice(1));
      if (n >= 1 && n <= 12) return { ok: true, name: 'F' + n, odd: !/^F([1-9]|1[0-2])$/.test(u) };
    }
    return { ok: false };
  }

  function analyzeLine(raw) {
    const res = { tokens: [], diags: [], op: null, ok: false, count: 0, opFrom: 0, opTo: 0, from: 0, to: 0 };
    const tok = (from, to, t) => { if (to > from) res.tokens.push({ from, to, t }); };
    const diag = (from, to, severity, message) => res.diags.push({ from, to, severity, message });
    if (raw.length > MAX_LINE / 3 && utf8Len(raw) > MAX_LINE) {
      diag(0, raw.length, 'error', 'line is longer than ' + MAX_LINE + ' bytes (' + utf8Len(raw) + '); the device cannot read it');
    }
    if (raw.charCodeAt(0) === 64) {
      tok(0, raw.length, 'bad');
      const sp = raw.indexOf(' ');
      diag(0, sp < 0 ? raw.length : sp, 'error', 'lines starting with @ are reserved for the device connection');
      return res;
    }
    const [L, R] = trimSpan(raw);
    res.from = L; res.to = R;
    if (L === R) return res;
    if (raw[L] === '#') { tok(L, R, 'com'); return res; }
    const line = raw.slice(L, R);
    const sp = line.indexOf(' ');
    const opRaw = sp < 0 ? line : line.slice(0, sp);
    const op = upA(opRaw);
    const opFrom = L, opTo = L + opRaw.length;
    const arg = sp < 0 ? '' : line.slice(sp + 1);
    const aOff = sp < 0 ? R : L + sp + 1;
    const [aL, aR] = trimSpan(arg);
    const argRange = aL < aR ? [aOff + aL, aOff + aR] : [opFrom, opTo];
    res.op = op; res.opFrom = opFrom; res.opTo = opTo; res.ok = true;
    const err = (range, msg) => { res.ok = false; diag(range[0], range[1], 'error', msg); };

    const keys = () => {
      const n = arg.length;
      let start = 0;
      while (start <= n) {
        let plus = arg.indexOf('+', start + 1);
        if (plus < 0) plus = n;
        const part = arg.slice(start, plus);
        const [pl, pr] = trimSpan(part);
        const k = keyOf(part);
        if (k.ok) {
          tok(aOff + start + pl, aOff + start + pr, 'key');
          if (k.odd) diag(aOff + start + pl, aOff + start + pr, 'warning', "the device reads '" + trimA(part) + "' as " + k.name);
        } else {
          let range;
          if (pl < pr) { range = [aOff + start + pl, aOff + start + pr]; tok(range[0], range[1], 'bad'); }
          else if (plus < n) range = [aOff + plus, aOff + plus + 1];
          else if (start > 0) range = [aOff + start - 1, aOff + start];
          else range = [opFrom, opTo];
          err(range, "unknown key '" + part + "'");
        }
        if (plus < n) tok(aOff + plus, aOff + plus + 1, 'op');
        start = plus + 1;
      }
    };
    const num = (s, off, check) => {
      const [l, r] = trimSpan(s);
      const v = parseIntA(s);
      tok(off + l, off + r, v === null || (check && !check(v)) ? 'bad' : 'num');
      return v;
    };

    switch (op) {
      case 'STRING':
      case 'STRINGLN': {
        tok(opFrom, opTo, 'cmd');
        tok(aOff, R, 'str');
        let first = -1, last = -1;
        for (let i = 0; i < arg.length; i++) {
          if (arg.charCodeAt(i) > 127) { if (first < 0) first = i; last = i; }
        }
        if (first >= 0) {
          const hi = arg.charCodeAt(last);
          const end = last + (hi >= 0xd800 && hi <= 0xdbff ? 2 : 1);
          diag(aOff + first, aOff + end, 'warning', 'the USB keyboard can only type ASCII; non-ASCII characters here will send wrong keys');
        }
        if (R < raw.length && sp >= 0) diag(R, raw.length, 'info', 'trailing spaces are removed by the device and will not be typed');
        break;
      }
      case 'KEY':
      case 'HOLD':
        tok(opFrom, opTo, 'cmd');
        keys();
        break;
      case 'RELEASE': {
        tok(opFrom, opTo, 'cmd');
        const a = upA(arg.slice(aL, aR));
        if (a === 'ALL') tok(aOff + aL, aOff + aR, 'key');
        else if (a !== '') keys();
        break;
      }
      case 'DELAY': {
        tok(opFrom, opTo, 'cmd');
        const v = num(arg, aOff, x => x >= 0);
        if (v === null || v < 0) err(argRange, 'DELAY needs milliseconds');
        break;
      }
      case 'MOVE': {
        tok(opFrom, opTo, 'cmd');
        const a = arg.slice(aL, aR);
        const base = aOff + aL;
        const s2 = a.indexOf(' ');
        if (s2 < 0) {
          if (a) tok(base, base + a.length, 'bad');
          err(argRange, 'MOVE needs x y');
          break;
        }
        const inRange = v => Math.abs(v) <= MAX_MOVE;
        const xs = a.slice(0, s2), ys = a.slice(s2 + 1);
        const x = num(xs, base, inRange);
        const y = num(ys, base + s2 + 1, inRange);
        if (x === null || y === null) { err(argRange, 'MOVE needs x y'); break; }
        if (!inRange(x) || !inRange(y)) {
          const yr = trimSpan(ys);
          const from = !inRange(x) ? base : base + s2 + 1 + yr[0];
          const to = !inRange(y) ? base + s2 + 1 + yr[1] : base + s2;
          err([from, to], 'MOVE x and y must be between -' + MAX_MOVE + ' and ' + MAX_MOVE);
        }
        break;
      }
      case 'CLICK':
      case 'DOUBLECLICK':
      case 'MOUSEDOWN':
      case 'MOUSEUP': {
        tok(opFrom, opTo, 'cmd');
        const b = upA(arg.slice(aL, aR));
        if (b === '' || b === 'LEFT' || b === 'RIGHT' || b === 'MIDDLE') tok(aOff + aL, aOff + aR, 'btn');
        else { tok(aOff + aL, aOff + aR, 'bad'); err(argRange, 'button must be LEFT, RIGHT or MIDDLE'); }
        break;
      }
      case 'SCROLL': {
        tok(opFrom, opTo, 'cmd');
        const v = num(arg, aOff);
        if (v === null) err(argRange, 'SCROLL needs a number (+ up, - down)');
        else if (Math.abs(v) > 127) diag(argRange[0], argRange[1], 'warning', 'SCROLL moves at most 127 per command; this scrolls ' + (v < 0 ? -127 : 127));
        break;
      }
      case 'DO': {
        tok(opFrom, opTo, 'ctl');
        if (aL < aR) {
          const v = num(arg, aOff, x => x >= 1);
          if (v === null || v < 1) err(argRange, 'DO needs a count of 1 or more (or nothing = forever)');
          else res.count = v;
        }
        break;
      }
      case 'LOOP':
        tok(opFrom, opTo, 'ctl');
        if (aL < aR) {
          tok(aOff + aL, aOff + aR, 'mut');
          diag(aOff + aL, aOff + aR, 'warning', "LOOP ignores '" + arg.slice(aL, aR) + "'; put the count on the DO line (e.g. DO 5)");
        }
        break;
      default:
        tok(opFrom, opTo, 'bad');
        err([opFrom, opTo], "unknown command '" + op + "'");
    }
    return res;
  }

  function lintAnalyses(ans, mode) {
    const out = [];
    const pairs = new Map();
    const n = ans.length;
    const delayAt = new Int32Array(n + 1);
    for (let i = 0, d = 0; i <= n; i++) {
      delayAt[i] = d;
      if (i < n && ans[i].ok && ans[i].op === 'DELAY') d++;
    }
    const push = (i, from, to, severity, message) => out.push({ line: i + 1, from, to, severity, message, source: 'lint' });
    const stack = [];
    let dead = null, deadReported = false;
    for (let i = 0; i < n; i++) {
      const a = ans[i];
      for (const d of a.diags) push(i, d.from, d.to, d.severity, d.message);
      if (!a.op) continue;
      if (dead && !deadReported) {
        deadReported = true;
        const why = dead.bare
          ? (mode === 'once' ? 'the LOOP on line ' + (dead.line + 1) + ' ends the run' : 'the LOOP on line ' + (dead.line + 1) + ' restarts the macro')
          : 'the loop starting on line ' + (dead.line + 1) + ' repeats forever';
        push(i, a.from, a.to, 'warning', 'this line never runs: ' + why);
      }
      if (!a.ok) continue;
      if (a.op === 'DO') stack.push(i);
      else if (a.op === 'LOOP') {
        if (stack.length) {
          const j = stack.pop();
          pairs.set(i, j); pairs.set(j, i);
          if (ans[j].count === 0) {
            if (delayAt[i] - delayAt[j + 1] === 0) {
              push(j, ans[j].opFrom, ans[j].opTo, 'warning', 'this DO repeats forever with no DELAY inside, so it runs as fast as the device can; add a DELAY (e.g. DELAY 20) unless that is intended');
            }
            if (!dead) dead = { line: j, bare: false };
          }
        } else {
          if (mode === 'once') push(i, a.opFrom, a.opTo, 'info', "LOOP without DO ends the run on a 'once' pin (on toggle and hold pins it restarts the macro)");
          else if (mode === 'hold') push(i, a.opFrom, a.opTo, 'info', 'LOOP without DO starts the macro over from the top while the button is held');
          else push(i, a.opFrom, a.opTo, 'info', 'LOOP without DO starts the macro over from the top until the button is pressed again');
          if (mode !== 'once' && delayAt[i] === 0) {
            push(i, a.opFrom, a.opTo, 'warning', 'the macro repeats with no DELAY anywhere, so it runs as fast as the device can; add a DELAY (e.g. DELAY 20) unless that is intended');
          }
          if (!dead) dead = { line: i, bare: true };
        }
      }
    }
    for (const j of stack) push(j, ans[j].opFrom, ans[j].opTo, 'error', 'DO without matching LOOP');
    out.sort((x, y) => x.line - y.line || x.from - y.from || SEV_RANK[y.severity] - SEV_RANK[x.severity]);
    return { diags: out, pairs };
  }

  function lint(text, o) {
    const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    return lintAnalyses(lines.map(analyzeLine), (o && o.mode) || 'toggle').diags;
  }

  const CSS = `
.med-root{--med-bg:var(--ed-bg,#ffffff);--med-gutter-bg:var(--ed-gutter-bg,#f6f7f9);--med-text:var(--ed-text,#1f2328);--med-muted:var(--ed-muted,#8a919a);--med-line:var(--ed-line,#e1e4e8);--med-active-line:var(--ed-active-line,rgba(30,60,120,.05));--med-selection:var(--ed-selection,rgba(37,99,235,.24));--med-accent:var(--ed-accent,#2563eb);--med-error:var(--ed-error,#d1242f);--med-warning:var(--ed-warning,#b76e00);--med-info:var(--ed-info,#2f6fd6);--med-cmd:var(--ed-tok-command,#0550ae);--med-ctl:var(--ed-tok-control,#8250df);--med-key:var(--ed-tok-key,#0b7a6c);--med-num:var(--ed-tok-number,#b35900);--med-str:var(--ed-tok-string,#1a7f37);--med-com:var(--ed-tok-comment,#6e7781);--med-btn:var(--ed-tok-button,#a0430a);--med-font:var(--ed-font,ui-monospace,"Cascadia Code","JetBrains Mono","SF Mono",Consolas,Menlo,"Liberation Mono",monospace)}
@media (prefers-color-scheme:dark){.med-root{--med-bg:var(--ed-bg,#1b1e23);--med-gutter-bg:var(--ed-gutter-bg,#1f2329);--med-text:var(--ed-text,#d6dae0);--med-muted:var(--ed-muted,#7d8590);--med-line:var(--ed-line,#30363d);--med-active-line:var(--ed-active-line,rgba(255,255,255,.045));--med-selection:var(--ed-selection,rgba(76,154,255,.32));--med-accent:var(--ed-accent,#4c9aff);--med-error:var(--ed-error,#f85149);--med-warning:var(--ed-warning,#d29922);--med-info:var(--ed-info,#58a6ff);--med-cmd:var(--ed-tok-command,#79c0ff);--med-ctl:var(--ed-tok-control,#d2a8ff);--med-key:var(--ed-tok-key,#56d4bc);--med-num:var(--ed-tok-number,#ffa657);--med-str:var(--ed-tok-string,#7ee787);--med-com:var(--ed-tok-comment,#8b949e);--med-btn:var(--ed-tok-button,#f0b37e)}}
.med-root{position:relative;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--med-bg);color:var(--med-text);font-family:var(--med-font);font-size:13px;line-height:${LH}px;text-align:left;box-sizing:border-box}
.med-root *,.med-root *::before,.med-root *::after{box-sizing:border-box}
.med-scroller{position:absolute;inset:0;overflow:auto;overscroll-behavior:contain}
.med-inner{display:flex;min-width:100%;width:max-content;min-height:100%}
.med-gutter{position:sticky;left:0;z-index:3;flex:none;background:var(--med-gutter-bg);border-right:1px solid var(--med-line);color:var(--med-muted);padding:${PAD_T}px 0 ${LH * 3}px;user-select:none;-webkit-user-select:none;font-variant-numeric:tabular-nums;cursor:default}
.med-gl{position:relative;height:${LH}px;padding:0 12px 0 22px;text-align:right;white-space:nowrap}
.med-gl.med-cur{color:var(--med-text);background:var(--med-active-line)}
.med-gi{position:absolute;left:7px;top:6px;width:9px;height:9px;display:none}
.med-gl[data-sev]{cursor:help}.med-gl[data-sev] .med-gi{display:block}
.med-gl[data-sev=error] .med-gi{background:var(--med-error);border-radius:50%}
.med-gl[data-sev=warning] .med-gi{background:var(--med-warning);clip-path:polygon(50% 0,100% 100%,0 100%);top:5px;width:10px;height:10px;left:6px}
.med-gl[data-sev=info] .med-gi{border:2px solid var(--med-info);border-radius:50%}
.med-content{position:relative;flex:1 0 auto;cursor:text}
.med-bg{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0}
.med-active,.med-flash{position:absolute;left:0;right:0;height:${LH}px}
.med-active{background:var(--med-active-line)}
.med-flash{background:color-mix(in srgb,var(--med-accent) 30%,transparent);opacity:0}
.med-flash.med-on{animation:med-flash 1.4s ease-out}
@keyframes med-flash{0%,25%{opacity:1}100%{opacity:0}}
.med-layer{position:relative;z-index:1;display:block;width:max-content;min-width:100%;margin:0;padding:${PAD_T}px 40px ${LH * 3}px ${PAD_L}px;white-space:pre;pointer-events:none;font:inherit;font-feature-settings:"liga" 0,"calt" 0;font-variant-ligatures:none;tab-size:4;letter-spacing:0;color:var(--med-text)}
.med-line{height:${LH}px;white-space:pre;overflow:visible}
.med-root textarea.med-input{all:unset;position:absolute;inset:0;z-index:2;display:block;box-sizing:border-box;width:100%;height:100%;min-width:0;max-width:none;flex:none;margin:0;border:0;border-radius:0;padding:${PAD_T}px 0 0 ${PAD_L}px;overflow:hidden;resize:none;outline:none;box-shadow:none;background:transparent;color:transparent;-webkit-text-fill-color:transparent;caret-color:var(--med-text);font-family:var(--med-font);font-size:13px;font-weight:400;font-style:normal;line-height:${LH}px;font-feature-settings:"liga" 0,"calt" 0;font-variant-ligatures:none;letter-spacing:0;word-spacing:0;text-transform:none;text-indent:0;white-space:pre;overflow-wrap:normal;word-break:normal;tab-size:4;cursor:text}
.med-root textarea.med-input::selection{background:var(--med-selection);color:transparent;-webkit-text-fill-color:transparent}
.med-t-cmd{color:var(--med-cmd);font-weight:600}
.med-t-ctl{color:var(--med-ctl);font-weight:600}
.med-t-key{color:var(--med-key)}
.med-t-op{color:var(--med-muted)}
.med-t-num{color:var(--med-num)}
.med-t-str{color:var(--med-str)}
.med-t-com{color:var(--med-com);font-style:italic}
.med-t-btn{color:var(--med-btn)}
.med-t-mut{color:var(--med-muted)}
.med-t-bad{color:var(--med-error)}
.med-sq-error,.med-sq-warning,.med-sq-info{text-decoration-line:underline;text-decoration-thickness:1px;text-underline-offset:3px;text-decoration-skip-ink:none}
.med-sq-error{text-decoration-style:wavy;text-decoration-color:var(--med-error)}
.med-sq-warning{text-decoration-style:wavy;text-decoration-color:var(--med-warning)}
.med-sq-info{text-decoration-style:dotted;text-decoration-thickness:2px;text-decoration-color:var(--med-info)}
.med-m{background:color-mix(in srgb,var(--med-accent) 16%,transparent);outline:1px solid color-mix(in srgb,var(--med-accent) 55%,transparent);border-radius:2px}
.med-popup,.med-tip{position:fixed;z-index:2147483000;background:var(--med-bg);color:var(--med-text);border:1px solid var(--med-line);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.08);font-family:var(--med-font);font-size:12.5px;line-height:1.45}
.med-popup{width:360px;max-width:calc(100vw - 16px);overflow:hidden;display:flex;flex-direction:column}
.med-popup[hidden],.med-tip[hidden]{display:none}
.med-list{max-height:${8 * 26 + 8}px;overflow-y:auto;padding:4px;overscroll-behavior:contain}
.med-opt{display:flex;align-items:center;gap:8px;height:26px;padding:0 8px;border-radius:5px;cursor:pointer;white-space:nowrap}
.med-opt:hover{background:var(--med-active-line)}
.med-opt[aria-selected=true]{background:color-mix(in srgb,var(--med-accent) 18%,transparent)}
.med-ic{flex:none;width:18px;height:18px;border-radius:4px;display:grid;place-items:center;font-size:10px;font-weight:700;color:var(--med-bg)}
.med-ic-cmd{background:var(--med-cmd)}.med-ic-ctl{background:var(--med-ctl)}.med-ic-snip{background:var(--med-accent)}.med-ic-key{background:var(--med-key)}.med-ic-btn{background:var(--med-btn)}
.med-ol{flex:none}.med-ol b{color:var(--med-accent);font-weight:700}
.med-od{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:right;color:var(--med-muted);font-size:11.5px}
.med-doc{border-top:1px solid var(--med-line);padding:8px 12px 10px;background:var(--med-gutter-bg)}
.med-doc code,.med-tip code{font-family:var(--med-font);font-weight:600;color:var(--med-cmd)}
.med-doc p,.med-tip p{margin:4px 0 0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:12.5px;color:var(--med-text)}
.med-hint{padding:4px 12px 6px;color:var(--med-muted);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:11px;border-top:1px solid var(--med-line)}
.med-tip{max-width:min(460px,calc(100vw - 16px));padding:8px 12px;pointer-events:none}
.med-tip-row{display:flex;gap:8px;align-items:flex-start;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.med-tip-row+.med-tip-row,.med-tip-row+.med-tip-doc,.med-tip-doc+.med-tip-row{margin-top:6px}
.med-tip-row+.med-tip-doc{border-top:1px solid var(--med-line);padding-top:6px}
.med-dot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:5px}
.med-dot-error{background:var(--med-error)}.med-dot-warning{background:var(--med-warning)}.med-dot-info{background:var(--med-info)}
.med-src{color:var(--med-muted);font-size:11px;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.med-flash.med-on{animation:none;opacity:1}.med-root *{scroll-behavior:auto!important}}
`;

  function injectStyles() {
    if (document.getElementById('med-styles')) return;
    const s = document.createElement('style');
    s.id = 'med-styles';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function esc(s) { return s.replace(/[&<>"]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;')); }

  const CMD_ITEMS = COMMANDS.map(c => ({ kind: c.name === 'DO' || c.name === 'LOOP' ? 'ctl' : 'cmd', label: c.name, detail: c.signature, cmd: c }));
  CMD_ITEMS.push(
    { kind: 'snip', label: 'DO n … LOOP', filter: ['DO', 'LOOP'], detail: 'repeat a block n times', snippet: 'count', cmd: { signature: 'DO 3\n  …\nLOOP', doc: 'Inserts a DO … LOOP block. Type the count, then press Tab to jump into the body.' } },
    { kind: 'snip', label: 'DO … LOOP', filter: ['DO', 'LOOP'], detail: 'repeat a block forever', snippet: 'forever', cmd: { signature: 'DO\n  …\nLOOP', doc: 'Inserts a block that repeats until the macro is stopped. Put a DELAY inside it.' } }
  );
  const KEY_ITEMS = KEY_LIST.map(([n, d]) => ({ kind: 'key', label: n, detail: d }));
  const ALL_ITEM = { kind: 'key', label: 'ALL', detail: 'release every key' };
  const BUTTON_ITEMS = BUTTONS.map(([n, d]) => ({ kind: 'btn', label: n, detail: d }));

  function scoreOf(label, p) {
    if (!p) return { s: 1, hits: [] };
    const L = label.toUpperCase();
    if (L === p) return { s: 4, hits: range0(p.length) };
    if (L.startsWith(p)) return { s: 3, hits: range0(p.length) };
    if (p.length < 2) return { s: 0 };
    const hits = [];
    let j = 0;
    for (let i = 0; i < L.length && j < p.length; i++) if (L[i] === p[j]) { hits.push(i); j++; }
    return j === p.length && hits[0] === 0 ? { s: 2, hits } : { s: 0 };
  }
  function range0(n) { const a = []; for (let i = 0; i < n; i++) a.push(i); return a; }

  let uidSeq = 0;

  function create(host, opts) {
    opts = opts || {};
    injectStyles();
    const uid = 'med' + (++uidSeq);
    const root = document.createElement('div');
    root.className = 'med-root';
    root.innerHTML =
      '<div class="med-scroller"><div class="med-inner">' +
      '<div class="med-gutter"></div>' +
      '<div class="med-content"><div class="med-bg"><div class="med-active"></div><div class="med-flash"></div></div>' +
      '<div class="med-layer" aria-hidden="true"></div>' +
      '<textarea class="med-input" aria-label="Macro script" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-autocomplete="list"></textarea>' +
      '</div></div></div>' +
      '<div class="med-popup" hidden><div class="med-list" role="listbox" aria-label="Suggestions"></div><div class="med-doc" hidden></div><div class="med-hint">Enter or Tab to insert · Esc to close</div></div>' +
      '<div class="med-tip" role="tooltip" hidden></div>';
    host.appendChild(root);

    const scroller = root.querySelector('.med-scroller');
    const gutter = root.querySelector('.med-gutter');
    const layer = root.querySelector('.med-layer');
    const ta = root.querySelector('.med-input');
    const activeEl = root.querySelector('.med-active');
    const flashEl = root.querySelector('.med-flash');
    const popEl = root.querySelector('.med-popup');
    const listEl = root.querySelector('.med-list');
    const docEl = root.querySelector('.med-doc');
    const tipEl = root.querySelector('.med-tip');
    listEl.id = uid + '-list';
    tipEl.id = uid + '-tip';

    let lines = [];
    const gutterEls = [];
    let mode = opts.mode || 'toggle';
    let merged = [];
    let lintTimer = 0;
    let programmatic = 0;
    let docId = null;
    const states = new Map();
    let matched = [];
    let curLine = -1;
    let snippet = null;
    let escArmed = false;
    let destroyed = false;
    const EMPTY = [];

    function makeLine(text) {
      const el = document.createElement('div');
      el.className = 'med-line';
      const L = { text, an: analyzeLine(text), el, key: '', diags: EMPTY, dev: null, match: false };
      paint(L);
      return L;
    }

    function lineHtml(L) {
      const text = L.text;
      const toks = L.an.tokens;
      const diags = L.diags;
      const n = text.length;
      const pts = new Set([0, n]);
      for (const t of toks) { pts.add(t.from); pts.add(t.to); }
      let eolSev = 0;
      for (const d of diags) {
        const f = Math.min(d.from, n), t = Math.min(d.to, n);
        if (t > f) { pts.add(f); pts.add(t); } else eolSev = Math.max(eolSev, SEV_RANK[d.severity]);
      }
      const m = L.match ? [L.an.opFrom, L.an.opTo] : null;
      if (m) { pts.add(m[0]); pts.add(m[1]); }
      const arr = Array.from(pts).sort((a, b) => a - b);
      let html = '';
      let ti = 0;
      for (let k = 0; k < arr.length - 1; k++) {
        const s = arr[k], e = arr[k + 1];
        if (e <= s) continue;
        while (ti < toks.length && toks[ti].to <= s) ti++;
        const t = ti < toks.length && toks[ti].from <= s ? toks[ti] : null;
        let sev = 0;
        for (const d of diags) if (d.from <= s && Math.min(d.to, n) >= e) sev = Math.max(sev, SEV_RANK[d.severity]);
        let cls = t ? 'med-t-' + t.t : '';
        if (sev) cls += ' med-sq-' + SEV_NAME[sev];
        if (m && s >= m[0] && e <= m[1]) cls += ' med-m';
        const chunk = esc(text.slice(s, e));
        html += cls ? '<span class="' + cls.trim() + '">' + chunk + '</span>' : chunk;
      }
      if (eolSev) html += '<span class="med-sq-' + SEV_NAME[eolSev] + '"> </span>';
      return html;
    }

    function paint(L) {
      let key = L.match ? 'm' : '';
      for (const d of L.diags) key += d.from + ',' + d.to + d.severity[0] + ';';
      if (L.painted && key === L.key) return;
      L.painted = true;
      L.key = key;
      L.el.innerHTML = lineHtml(L);
    }

    function lineSev(L) {
      let r = 0;
      for (const d of L.diags) r = Math.max(r, SEV_RANK[d.severity]);
      return r ? SEV_NAME[r] : '';
    }

    function syncGutter(from, to) {
      const n = lines.length;
      if (gutterEls.length !== n) {
        const frag = document.createDocumentFragment();
        while (gutterEls.length < n) {
          const g = document.createElement('div');
          g.className = 'med-gl';
          g._i = gutterEls.length;
          g.innerHTML = '<span class="med-gi"></span>';
          g.appendChild(document.createTextNode(String(gutterEls.length + 1)));
          gutterEls.push(g);
          frag.appendChild(g);
        }
        gutter.appendChild(frag);
        while (gutterEls.length > n) gutterEls.pop().remove();
        const digits = Math.max(2, String(n).length);
        gutter.style.width = 'calc(' + digits + 'ch + 34px)';
        scroller.style.scrollPaddingLeft = gutter.style.width;
        to = n;
      }
      for (let i = from; i < Math.min(to, n); i++) {
        const sev = lineSev(lines[i]);
        const g = gutterEls[i];
        if ((g.getAttribute('data-sev') || '') !== sev) {
          if (sev) g.setAttribute('data-sev', sev); else g.removeAttribute('data-sev');
        }
      }
    }

    function syncLines() {
      const nl = ta.value.split('\n');
      const old = lines;
      const max = Math.min(old.length, nl.length);
      let p = 0;
      while (p < max && old[p].text === nl[p]) p++;
      let s = 0;
      while (s < old.length - p && s < nl.length - p && old[old.length - 1 - s].text === nl[nl.length - 1 - s]) s++;
      const removed = old.slice(p, old.length - s);
      const added = nl.slice(p, nl.length - s).map(makeLine);
      if (!removed.length && !added.length) return false;
      for (const L of removed) L.el.remove();
      const ref = s ? old[old.length - s].el : null;
      const frag = document.createDocumentFragment();
      for (const L of added) frag.appendChild(L.el);
      layer.insertBefore(frag, ref);
      lines = old.slice(0, p).concat(added, old.slice(old.length - s));
      const countChanged = removed.length !== added.length;
      syncGutter(p, countChanged ? lines.length : p + added.length);
      if (countChanged && curLine >= 0 && gutterEls[curLine]) gutterEls[curLine].classList.remove('med-cur');
      if (countChanged) curLine = -1;
      return true;
    }

    function runLint() {
      clearTimeout(lintTimer);
      lintTimer = 0;
      const res = lintAnalyses(lines.map(L => L.an), mode);
      const all = res.diags.slice();
      for (let i = 0; i < lines.length; i++) {
        const dev = lines[i].dev;
        if (!dev) continue;
        for (const message of dev) {
          const k = all.findIndex(d => d.line === i + 1 && d.source === 'lint' && d.severity === 'error' && d.message === message);
          let from, to;
          if (k >= 0) { from = all[k].from; to = all[k].to; all.splice(k, 1); }
          else { const an = lines[i].an; from = an.from; to = an.to; if (to <= from) { from = 0; to = lines[i].text.length; } }
          all.push({ line: i + 1, from, to, severity: 'error', message, source: 'device' });
        }
      }
      all.sort((x, y) => x.line - y.line || x.from - y.from || SEV_RANK[y.severity] - SEV_RANK[x.severity]);
      merged = all;
      const per = new Map();
      for (const d of all) {
        let a = per.get(d.line - 1);
        if (!a) per.set(d.line - 1, a = []);
        a.push(d);
      }
      for (let i = 0; i < lines.length; i++) {
        const L = lines[i];
        L.diags = per.get(i) || EMPTY;
        paint(L);
      }
      syncGutter(0, lines.length);
      updateMatch(true);
      if (opts.onDiagnostics) {
        try { opts.onDiagnostics(merged.map(d => Object.assign({}, d))); } catch (e) { console.error(e); }
      }
    }

    function scheduleLint() {
      clearTimeout(lintTimer);
      lintTimer = setTimeout(runLint, 150);
    }

    function lineStart(idx) {
      let o = 0;
      for (let i = 0; i < idx; i++) o += lines[i].text.length + 1;
      return o;
    }
    function posOf(off) {
      let o = 0;
      for (let i = 0; i < lines.length; i++) {
        const len = lines[i].text.length;
        if (off <= o + len) return { line: i, col: off - o, start: o };
        o += len + 1;
      }
      const last = lines.length - 1;
      return { line: last, col: lines[last].text.length, start: o - lines[last].text.length - 1 };
    }

    function locate(el, col) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n, acc = 0, last = null;
      while ((n = w.nextNode())) {
        if (acc + n.length >= col) return [n, col - acc];
        acc += n.length;
        last = n;
      }
      return last ? [last, last.length] : [el, 0];
    }
    function colRects(idx, from, to) {
      const el = lines[idx].el;
      const r = document.createRange();
      const a = locate(el, from), b = locate(el, to);
      r.setStart(a[0], a[1]);
      r.setEnd(b[0], b[1]);
      return Array.from(r.getClientRects());
    }
    function colX(idx, col) {
      if (col <= 0 || !lines[idx].text) return 0;
      const rects = colRects(idx, 0, Math.min(col, lines[idx].text.length));
      if (!rects.length) return 0;
      return rects[rects.length - 1].right - lines[idx].el.getBoundingClientRect().left;
    }

    function ensureVisible() {
      if (destroyed) return;
      const off = ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd;
      const p = posOf(off);
      const top = PAD_T + p.line * LH;
      if (top - PAD_T < scroller.scrollTop) scroller.scrollTop = p.line === 0 ? 0 : top - 4;
      else if (top + LH + 4 > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + LH + 4 - scroller.clientHeight;
      const x = PAD_L + colX(p.line, p.col);
      const gw = gutter.offsetWidth;
      const view = scroller.clientWidth - gw;
      if (x - 16 < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, x - 48);
      else if (x + 16 > scroller.scrollLeft + view) scroller.scrollLeft = x + 48 - view;
    }
    let revealQueued = false;
    function queueReveal() {
      if (revealQueued) return;
      revealQueued = true;
      requestAnimationFrame(() => { revealQueued = false; ensureVisible(); if (pop.open) positionPopup(); });
    }

    function findPartner(idx) {
      const a = lines[idx].an;
      let depth = 0;
      if (a.op === 'DO') {
        for (let j = idx + 1; j < lines.length; j++) {
          const b = lines[j].an;
          if (!b.ok) continue;
          if (b.op === 'DO') depth++;
          else if (b.op === 'LOOP') { if (!depth) return j; depth--; }
        }
      } else {
        for (let j = idx - 1; j >= 0; j--) {
          const b = lines[j].an;
          if (!b.ok) continue;
          if (b.op === 'LOOP') depth++;
          else if (b.op === 'DO') { if (!depth) return j; depth--; }
        }
      }
      return -1;
    }

    function updateMatch(force) {
      const p = posOf(ta.selectionStart);
      const idx = p.line;
      if (idx !== curLine || force) {
        if (curLine >= 0 && gutterEls[curLine]) gutterEls[curLine].classList.remove('med-cur');
        curLine = idx;
        if (gutterEls[idx]) gutterEls[idx].classList.add('med-cur');
        activeEl.style.top = (PAD_T + idx * LH) + 'px';
      }
      activeEl.style.display = ta.selectionStart === ta.selectionEnd ? '' : 'none';
      const want = [];
      const a = lines[idx] && lines[idx].an;
      if (a && a.ok && (a.op === 'DO' || a.op === 'LOOP')) {
        const j = findPartner(idx);
        if (j >= 0) want.push(lines[idx], lines[j]);
      }
      for (const L of matched) if (want.indexOf(L) < 0) { L.match = false; paint(L); }
      for (const L of want) if (!L.match) { L.match = true; paint(L); }
      matched = want;
    }
    let matchQueued = false;
    function queueMatch() {
      if (matchQueued) return;
      matchQueued = true;
      requestAnimationFrame(() => { matchQueued = false; if (!destroyed) updateMatch(false); });
    }

    function edit(text, start, end, selStart, selEnd) {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(start, end);
      programmatic++;
      let ok = false;
      try {
        ok = text === '' ? (start === end ? true : document.execCommand('delete', false)) : document.execCommand('insertText', false, text);
      } catch (e) { ok = false; }
      if (!ok) {
        ta.setRangeText(text, start, end, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      programmatic--;
      if (selStart != null) ta.setSelectionRange(selStart, selEnd == null ? selStart : selEnd);
      queueReveal();
      queueMatch();
    }

    function touchedLines() {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const a = posOf(s), b = posOf(e);
      let last = b.line;
      if (e > s && b.col === 0 && b.line > a.line) last--;
      return { first: a.line, last, s, e };
    }

    function rewriteLines(first, last, fn, keepStartAtLineStart) {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const base = lineStart(first);
      const changes = [];
      const out = [];
      for (let i = first; i <= last; i++) {
        const t = lines[i].text;
        const ch = fn(t, i);
        if (ch) { out.push(t.slice(0, ch.at) + ch.ins + t.slice(ch.at + ch.del)); changes.push(ch); }
        else { out.push(t); changes.push(null); }
      }
      const oldBlock = lines.slice(first, last + 1).map(L => L.text).join('\n');
      const newBlock = out.join('\n');
      if (oldBlock === newBlock) return;
      const map = (off, isStart) => {
        const p = posOf(off);
        if (p.line < first) return off;
        let shift = 0;
        for (let i = first; i < Math.min(p.line, last + 1); i++) { const c = changes[i - first]; if (c) shift += c.ins.length - c.del; }
        if (p.line > last) return off + shift;
        const c = changes[p.line - first];
        let col = p.col;
        const keep = c && (col < c.at || (col === c.at && isStart && keepStartAtLineStart && c.del === 0 && s !== e));
        if (c && !keep) col = col >= c.at + c.del ? col + c.ins.length - c.del : c.at;
        return lineStart(p.line) + shift + col;
      };
      const ns = map(s, true), ne = map(e, false);
      edit(newBlock, base, base + oldBlock.length, ns, ne);
    }

    function indent() {
      const s = ta.selectionStart, e = ta.selectionEnd;
      if (s === e) {
        const p = posOf(s);
        const n = INDENT.length - (p.col % INDENT.length);
        edit(' '.repeat(n), s, e);
        return;
      }
      const t = touchedLines();
      rewriteLines(t.first, t.last, txt => (txt.length ? { at: 0, del: 0, ins: INDENT } : null), true);
    }

    function outdent() {
      const t = touchedLines();
      rewriteLines(t.first, t.last, txt => {
        if (txt[0] === '\t') return { at: 0, del: 1, ins: '' };
        let n = 0;
        while (n < INDENT.length && txt[n] === ' ') n++;
        return n ? { at: 0, del: n, ins: '' } : null;
      });
    }

    function toggleComment() {
      const t = touchedLines();
      const idxs = [];
      for (let i = t.first; i <= t.last; i++) if (trimA(lines[i].text)) idxs.push(i);
      if (!idxs.length) {
        const p = posOf(ta.selectionStart);
        const txt = lines[p.line].text;
        const ind = txt.length - txt.replace(/^[ \t]*/, '').length;
        rewriteLines(p.line, p.line, () => ({ at: ind, del: 0, ins: '# ' }));
        return;
      }
      const all = idxs.every(i => /^\s*#/.test(lines[i].text));
      if (all) {
        rewriteLines(t.first, t.last, txt => {
          const at = txt.indexOf('#');
          if (at < 0 || trimA(txt.slice(0, at))) return null;
          return { at, del: txt[at + 1] === ' ' ? 2 : 1, ins: '' };
        });
      } else {
        let min = Infinity;
        for (const i of idxs) min = Math.min(min, lines[i].text.length - lines[i].text.replace(/^[ \t]*/, '').length);
        rewriteLines(t.first, t.last, txt => (trimA(txt) ? { at: min, del: 0, ins: '# ' } : null));
      }
    }

    function newline() {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const p = posOf(s);
      const txt = lines[p.line].text;
      let ind = (txt.match(/^[ \t]*/) || [''])[0];
      if (ind.length > p.col) ind = ind.slice(0, p.col);
      const a = lines[p.line].an;
      if (a.op === 'DO' && p.col > a.opFrom) ind += INDENT;
      edit('\n' + ind, s, e);
    }

    function smartBackspace() {
      const s = ta.selectionStart;
      if (s !== ta.selectionEnd) return false;
      const p = posOf(s);
      if (p.col === 0) return false;
      const before = lines[p.line].text.slice(0, p.col);
      if (!/^ +$/.test(before)) return false;
      const n = p.col % INDENT.length || INDENT.length;
      edit('', s - n, s);
      return true;
    }

    function loopDedent() {
      const s = ta.selectionStart;
      if (s !== ta.selectionEnd) return;
      const p = posOf(s);
      const L = lines[p.line];
      if (upA(trimA(L.text)) !== 'LOOP') return;
      if (p.col !== trimSpan(L.text)[1]) return;
      let depth = 0, target = null;
      for (let j = p.line - 1; j >= 0; j--) {
        const b = lines[j].an;
        if (!b.ok) continue;
        if (b.op === 'LOOP') depth++;
        else if (b.op === 'DO') { if (!depth) { target = (lines[j].text.match(/^[ \t]*/) || [''])[0]; break; } depth--; }
      }
      if (target == null) return;
      const cur = (L.text.match(/^[ \t]*/) || [''])[0];
      if (cur === target) return;
      const st = p.start;
      edit(target, st, st + cur.length, st + target.length + 4);
    }

    const pop = { open: false, items: [], active: -1, ctx: null, navigated: false };

    function getContext() {
      const s = ta.selectionStart;
      if (s !== ta.selectionEnd) return null;
      const p = posOf(s);
      const text = lines[p.line].text;
      const before = text.slice(0, p.col);
      const lead = before.length - before.replace(/^[ \t\v\f\r]*/, '').length;
      const t = before.slice(lead);
      if (t[0] === '#' || before[0] === '@') return null;
      const sp = t.indexOf(' ');
      const ls = p.start;
      if (sp < 0) {
        if (!/^[A-Za-z]*$/.test(t)) return null;
        let end = p.col;
        while (end < text.length && /[A-Za-z]/.test(text[end])) end++;
        return { kind: 'command', prefix: t, from: ls + lead, to: ls + end, line: p.line, indent: text.slice(0, lead), rest: text.slice(end) };
      }
      const op = upA(t.slice(0, sp));
      const argBefore = t.slice(sp + 1);
      const argOff = ls + lead + sp + 1;
      if (KEY_OPS.has(op)) {
        let ps = argBefore.lastIndexOf('+') + 1;
        if (ps === 1 && argBefore.length === 1) return null;
        const raw = argBefore.slice(ps);
        const ws = raw.length - raw.replace(/^[ \t]*/, '').length;
        const prefix = raw.slice(ws);
        if (!/^[A-Za-z0-9]*$/.test(prefix)) return null;
        let end = p.col;
        while (end < text.length && /[A-Za-z0-9]/.test(text[end])) end++;
        return { kind: 'key', prefix, from: argOff + ps + ws, to: ls + end, line: p.line, allowAll: op === 'RELEASE' && ps === 0, argEmpty: !trimA(argBefore) };
      }
      if (BUTTON_OPS.has(op)) {
        const ws = argBefore.length - argBefore.replace(/^[ \t]*/, '').length;
        const prefix = argBefore.slice(ws);
        if (!/^[A-Za-z]*$/.test(prefix)) return null;
        let end = p.col;
        while (end < text.length && /[A-Za-z]/.test(text[end])) end++;
        return { kind: 'button', prefix, from: argOff + ws, to: ls + end, line: p.line, argEmpty: !prefix };
      }
      return null;
    }

    function itemsFor(ctx) {
      const src = ctx.kind === 'command' ? CMD_ITEMS : ctx.kind === 'key' ? (ctx.allowAll ? KEY_ITEMS.concat([ALL_ITEM]) : KEY_ITEMS) : BUTTON_ITEMS;
      const P = ctx.prefix.toUpperCase();
      const out = [];
      src.forEach((it, i) => {
        let sc;
        if (it.filter) {
          sc = { s: 0 };
          for (const f of it.filter) { const r = scoreOf(f, P); if (r.s > sc.s) sc = r; }
          if (sc.s > 3) sc.s = 3.5;
          sc = { s: sc.s, hits: it.label.toUpperCase().startsWith(P) ? range0(P.length) : [] };
        } else sc = scoreOf(it.label, P);
        if (sc.s > 0) out.push({ it, s: sc.s, hits: sc.hits, i });
      });
      out.sort((a, b) => b.s - a.s || a.i - b.i);
      return out;
    }

    function openPopup(manual) {
      const ctx = getContext();
      if (!ctx || (!manual && ctx.kind === 'command' && !ctx.prefix)) { closePopup(); return false; }
      const items = itemsFor(ctx);
      if (!items.length || (!manual && items.length === 1 && items[0].s === 4)) { closePopup(); return false; }
      const keepLabel = pop.open && pop.navigated && pop.items[pop.active] ? pop.items[pop.active].it.label : null;
      pop.ctx = ctx;
      pop.items = items;
      pop.navigated = false;
      pop.active = ctx.kind === 'key' && ctx.prefix.length === 1 && !manual ? -1 : 0;
      if (keepLabel) {
        const k = items.findIndex(x => x.it.label === keepLabel);
        if (k >= 0) { pop.active = k; pop.navigated = true; }
      }
      pop.open = true;
      renderPopup();
      popEl.hidden = false;
      ta.setAttribute('aria-controls', listEl.id);
      positionPopup();
      hideTip();
      return true;
    }

    function closePopup() {
      if (!pop.open) return;
      pop.open = false;
      pop.items = [];
      popEl.hidden = true;
      ta.removeAttribute('aria-activedescendant');
      ta.removeAttribute('aria-controls');
    }

    function renderPopup() {
      let html = '';
      pop.items.forEach((x, i) => {
        const it = x.it;
        let label = '';
        for (let k = 0; k < it.label.length; k++) {
          const c = esc(it.label[k]);
          label += x.hits && x.hits.indexOf(k) >= 0 ? '<b>' + c + '</b>' : c;
        }
        const icon = it.kind === 'snip' ? '{}' : it.kind === 'key' ? 'K' : it.kind === 'btn' ? 'M' : it.kind === 'ctl' ? '↻' : 'C';
        html += '<div class="med-opt" role="option" id="' + uid + '-o' + i + '" data-i="' + i + '" aria-selected="' + (i === pop.active) + '">' +
          '<span class="med-ic med-ic-' + it.kind + '" aria-hidden="true">' + icon + '</span>' +
          '<span class="med-ol">' + label + '</span><span class="med-od">' + esc(it.detail || '') + '</span></div>';
      });
      listEl.innerHTML = html;
      syncActive();
    }

    function syncActive() {
      const opts2 = listEl.children;
      for (let i = 0; i < opts2.length; i++) opts2[i].setAttribute('aria-selected', String(i === pop.active));
      const cur = pop.items[pop.active];
      if (cur) {
        ta.setAttribute('aria-activedescendant', uid + '-o' + pop.active);
        const el = opts2[pop.active];
        if (el.offsetTop < listEl.scrollTop + 4) listEl.scrollTop = el.offsetTop - 4;
        else if (el.offsetTop + el.offsetHeight > listEl.scrollTop + listEl.clientHeight - 4) listEl.scrollTop = el.offsetTop + el.offsetHeight - listEl.clientHeight + 4;
      } else ta.removeAttribute('aria-activedescendant');
      const docItem = cur || pop.items[0];
      if (docItem && docItem.it.cmd) {
        docEl.hidden = false;
        docEl.innerHTML = '<code>' + esc(docItem.it.cmd.signature).replace(/\n/g, '<br>').replace(/ {2}/g, '&nbsp;&nbsp;') + '</code><p>' + esc(docItem.it.cmd.doc) + '</p>';
      } else docEl.hidden = true;
    }

    function positionPopup() {
      if (!pop.open || !pop.ctx) return;
      const p = posOf(pop.ctx.from);
      const L = lines[p.line];
      if (!L) return;
      const lr = L.el.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      if (lr.bottom < sr.top || lr.top > sr.bottom) { closePopup(); return; }
      const x = lr.left + colX(p.line, p.col) - 35;
      const ph = popEl.offsetHeight, pw = popEl.offsetWidth;
      let top = lr.bottom + 2;
      if (top + ph > window.innerHeight - 4 && lr.top - ph - 2 > 4) top = lr.top - ph - 2;
      const left = Math.max(4, Math.min(x, window.innerWidth - pw - 4));
      popEl.style.top = top + 'px';
      popEl.style.left = left + 'px';
    }

    function moveActive(d) {
      const n = pop.items.length;
      if (!n) return;
      if (pop.active < 0) pop.active = d > 0 ? 0 : n - 1;
      else pop.active = Math.max(0, Math.min(n - 1, pop.active + d));
      pop.navigated = true;
      syncActive();
    }

    function accept(i) {
      const x = pop.items[i];
      const ctx = pop.ctx;
      closePopup();
      if (!x || !ctx) return;
      const it = x.it;
      if (it.snippet) {
        const ind = ctx.indent || '';
        if (it.snippet === 'count') {
          const text = 'DO 3\n' + ind + INDENT + '\n' + ind + 'LOOP';
          edit(text, ctx.from, ctx.to, ctx.from + 3, ctx.from + 4);
          const bodyPos = ctx.from + 5 + ind.length + INDENT.length;
          snippet = { distFromEnd: ta.value.length - bodyPos };
        } else {
          const text = 'DO\n' + ind + INDENT + '\n' + ind + 'LOOP';
          edit(text, ctx.from, ctx.to, ctx.from + 3 + ind.length + INDENT.length);
        }
        return;
      }
      if (ctx.kind === 'command') {
        const name = it.label;
        const next = ta.value[ctx.to];
        const space = name !== 'LOOP' && next !== ' ';
        edit(name + (space ? ' ' : ''), ctx.from, ctx.to, ctx.from + name.length + (name !== 'LOOP' ? 1 : 0));
        if (name === 'LOOP') loopDedent();
        else if (KEY_OPS.has(name) || BUTTON_OPS.has(name)) openPopup(true);
        return;
      }
      edit(it.label, ctx.from, ctx.to, ctx.from + it.label.length);
    }

    function tipHtmlForDiags(ds) {
      return ds.map(d => '<div class="med-tip-row"><span class="med-dot med-dot-' + d.severity + '" aria-hidden="true"></span><span>' +
        esc(d.message) + (d.source === 'device' ? ' <span class="med-src">(device)</span>' : '') + '</span></div>').join('');
    }

    let tipKey = '', tipTimer = 0, hoverRaf = 0, hoverPt = null;
    function hideTip() {
      clearTimeout(tipTimer);
      tipKey = '';
      if (!tipEl.hidden) tipEl.hidden = true;
      ta.removeAttribute('aria-describedby');
    }
    function showTip(key, html, rect, delay) {
      if (key === tipKey) return;
      hideTip();
      tipKey = key;
      tipTimer = setTimeout(() => {
        if (tipKey !== key || pop.open) return;
        tipEl.innerHTML = html;
        tipEl.hidden = false;
        const h = tipEl.offsetHeight, w = tipEl.offsetWidth;
        let top = rect.bottom + 4;
        if (top + h > window.innerHeight - 4) top = Math.max(4, rect.top - h - 4);
        tipEl.style.top = top + 'px';
        tipEl.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - w - 4)) + 'px';
        ta.setAttribute('aria-describedby', tipEl.id);
      }, delay);
    }

    function inRects(rects, x, y, top, bottom) {
      for (const r of rects) if (x >= r.left - 1 && x <= r.right + 1 && y >= top && y <= bottom) return r;
      return null;
    }

    function hoverAt(x, y) {
      const lr = layer.getBoundingClientRect();
      const idx = Math.floor((y - lr.top - PAD_T) / LH);
      const L = lines[idx];
      if (!L) { hideTip(); return; }
      const er = L.el.getBoundingClientRect();
      const hits = [];
      let anchor = null;
      for (const d of L.diags) {
        let rects;
        if (d.to > d.from) rects = colRects(idx, d.from, Math.min(d.to, L.text.length));
        else { const ex = er.left + colX(idx, L.text.length); rects = [{ left: ex, right: ex + 8, top: er.top, bottom: er.bottom }]; }
        const r = inRects(rects, x, y, er.top, er.bottom);
        if (r) { hits.push(d); anchor = anchor || r; }
      }
      let doc = '', docKey = '';
      const a = L.an;
      if (a.op && CMD_MAP.has(a.op)) {
        const r = inRects(colRects(idx, a.opFrom, a.opTo), x, y, er.top, er.bottom);
        if (r) {
          const c = CMD_MAP.get(a.op);
          doc = '<div class="med-tip-doc"><code>' + esc(c.signature) + '</code><p>' + esc(c.doc) + '</p></div>';
          docKey = 'c' + a.opFrom;
          anchor = anchor || r;
        }
      }
      if (!doc) {
        for (const t of a.tokens) {
          if (t.t !== 'key' && t.t !== 'btn') continue;
          const r = inRects(colRects(idx, t.from, t.to), x, y, er.top, er.bottom);
          if (!r) continue;
          const name = upA(L.text.slice(t.from, t.to));
          let desc = t.t === 'btn' ? (BUTTONS.find(b => b[0] === name) || [0, ''])[1] : KEY_DOC.get(name) || (name === 'ALL' ? 'every key' : '');
          if (!desc && t.t === 'key' && L.text.slice(t.from, t.to).length === 1) desc = "the '" + L.text.slice(t.from, t.to).toLowerCase() + "' key";
          if (desc) { doc = '<div class="med-tip-doc"><code>' + esc(name) + '</code><p>' + esc(desc) + '</p></div>'; docKey = 'k' + t.from; anchor = anchor || r; }
          break;
        }
      }
      if (!hits.length && !doc) { hideTip(); return; }
      const key = idx + ':' + hits.map(d => d.from + d.message).join('|') + docKey + L.key;
      showTip(key, tipHtmlForDiags(hits) + doc, { left: anchor.left, top: er.top, bottom: er.bottom }, 350);
    }

    ta.addEventListener('mousemove', e => {
      if (e.buttons || pop.open) { hideTip(); return; }
      hoverPt = [e.clientX, e.clientY];
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; if (hoverPt) hoverAt(hoverPt[0], hoverPt[1]); });
    });
    ta.addEventListener('mouseleave', () => { hoverPt = null; hideTip(); });

    gutter.addEventListener('mousemove', e => {
      const g = e.target.closest && e.target.closest('.med-gl');
      const L = g && lines[g._i];
      if (!L || !L.diags.length) { if (tipKey.startsWith('g')) hideTip(); return; }
      const r = g.firstChild.getBoundingClientRect();
      showTip('g' + g._i + L.key, tipHtmlForDiags(L.diags), { left: r.left, top: r.top, bottom: r.bottom }, 120);
    });
    gutter.addEventListener('mouseleave', hideTip);
    gutter.addEventListener('mousedown', e => {
      const g = e.target.closest && e.target.closest('.med-gl');
      if (!g || !lines[g._i] || e.button !== 0) return;
      e.preventDefault();
      const st = lineStart(g._i);
      const en = g._i + 1 < lines.length ? st + lines[g._i].text.length + 1 : st + lines[g._i].text.length;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(st, en);
      closePopup();
      queueMatch();
    });

    listEl.addEventListener('mousedown', e => e.preventDefault());
    listEl.addEventListener('click', e => {
      const o = e.target.closest('.med-opt');
      if (o) accept(Number(o.getAttribute('data-i')));
    });

    ta.addEventListener('input', e => {
      if (destroyed) return;
      const changed = syncLines();
      if (changed) {
        for (const L of matched) if (lines.indexOf(L) < 0) L.match = false;
        scheduleLint();
      }
      queueMatch();
      queueReveal();
      hideTip();
      if (opts.onChange) { try { opts.onChange(ta.value); } catch (err) { console.error(err); } }
      if (programmatic) return;
      if (snippet && ta.value.length - snippet.distFromEnd < 0) snippet = null;
      const type = e.inputType || '';
      if (e.isComposing || type === 'insertCompositionText') return;
      if (type === 'insertText' && e.data) {
        const ch = e.data[e.data.length - 1];
        if (/[pP]/.test(ch)) loopDedent();
        if (pop.open) {
          if (!openPopup(false)) closePopup();
          return;
        }
        const ctx = getContext();
        if (!ctx) return;
        const letter = /[A-Za-z0-9]/.test(ch);
        if (ctx.kind === 'command' && /[A-Za-z]/.test(ch)) openPopup(false);
        else if (ctx.kind === 'key' && (letter || ch === '+' || (ch === ' ' && ctx.argEmpty && !ctx.prefix))) openPopup(false);
        else if (ctx.kind === 'button' && (letter || (ch === ' ' && ctx.argEmpty))) openPopup(false);
      } else if (type.startsWith('delete') && pop.open) {
        const ctx = getContext();
        if (!ctx || (ctx.kind === 'command' && !ctx.prefix)) closePopup();
        else openPopup(pop.ctx && pop.ctx.kind !== 'command');
      } else closePopup();
    });

    ta.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      hideTip();
      if (pop.open) {
        const k = e.key;
        if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); moveActive(k === 'ArrowDown' ? 1 : -1); return; }
        if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); moveActive(k === 'PageDown' ? 7 : -7); return; }
        if (k === 'Escape') { e.preventDefault(); closePopup(); return; }
        if (k === 'Tab' && !e.shiftKey && !mod && !e.altKey) { e.preventDefault(); accept(pop.active < 0 ? 0 : pop.active); return; }
        if (k === 'Enter' && !mod && !e.altKey && !e.shiftKey) {
          const cur = pop.items[pop.active];
          if (cur && (pop.navigated || cur.it.label.toUpperCase() !== pop.ctx.prefix.toUpperCase())) { e.preventDefault(); accept(pop.active); return; }
          closePopup();
        }
        if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'Home' || k === 'End') closePopup();
      }
      if (mod && !e.altKey && !e.shiftKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (opts.onSave) { try { opts.onSave(); } catch (err) { console.error(err); } }
        return;
      }
      if (mod && !e.altKey && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); toggleComment(); return; }
      if (mod && !e.altKey && (e.key === ' ' || e.code === 'Space')) { e.preventDefault(); openPopup(true); return; }
      if (e.key === 'Escape') { snippet = null; escArmed = true; return; }
      if (e.key === 'Tab' && !mod && !e.altKey) {
        if (escArmed) { escArmed = false; return; }
        e.preventDefault();
        if (!e.shiftKey && snippet) {
          const pos = ta.value.length - snippet.distFromEnd;
          snippet = null;
          if (pos >= ta.selectionEnd) { ta.setSelectionRange(pos, pos); queueMatch(); queueReveal(); return; }
        }
        if (e.shiftKey) outdent(); else indent();
        return;
      }
      escArmed = false;
      if (e.key === 'Enter' && !mod && !e.altKey) { e.preventDefault(); snippet = null; newline(); return; }
      if (e.key === 'Backspace' && !mod && !e.altKey && smartBackspace()) { e.preventDefault(); return; }
      queueReveal();
    });

    ta.addEventListener('mousedown', () => { closePopup(); snippet = null; escArmed = false; hideTip(); });
    ta.addEventListener('blur', () => { closePopup(); hideTip(); });
    ta.addEventListener('scroll', () => { if (ta.scrollTop || ta.scrollLeft) { ta.scrollTop = 0; ta.scrollLeft = 0; } });
    ta.addEventListener('select', queueMatch);
    scroller.addEventListener('scroll', () => { hideTip(); if (pop.open) positionPopup(); });
    const onSel = () => { if (document.activeElement === ta) queueMatch(); };
    document.addEventListener('selectionchange', onSel);
    const onWinScroll = e => { if (pop.open && !popEl.contains(e.target)) positionPopup(); };
    window.addEventListener('scroll', onWinScroll, true);
    window.addEventListener('resize', onWinScroll);

    lines = [makeLine('')];
    layer.appendChild(lines[0].el);
    syncGutter(0, 1);
    updateMatch(true);

    function setValue(text, id) {
      if (docId != null) {
        states.set(docId, { st: scroller.scrollTop, sl: scroller.scrollLeft, s: ta.selectionStart, e: ta.selectionEnd, d: ta.selectionDirection });
      }
      docId = id == null ? null : id;
      closePopup();
      hideTip();
      snippet = null;
      text = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
      programmatic++;
      ta.value = text;
      programmatic--;
      for (const L of lines) L.dev = null;
      syncLines();
      for (const L of lines) L.match = false;
      matched = [];
      curLine = -1;
      const st = docId != null ? states.get(docId) : null;
      const len = ta.value.length;
      if (st) ta.setSelectionRange(Math.min(st.s, len), Math.min(st.e, len), st.d);
      else ta.setSelectionRange(0, 0);
      runLint();
      scroller.scrollTop = st ? st.st : 0;
      scroller.scrollLeft = st ? st.sl : 0;
    }

    function setDeviceErrors(list) {
      for (const L of lines) L.dev = null;
      for (const d of list || []) {
        const i = Number(d && d.line) - 1;
        if (!(i >= 0 && i < lines.length) || !d.message) continue;
        (lines[i].dev || (lines[i].dev = [])).push(String(d.message));
      }
      runLint();
    }

    function revealLine(n) {
      const idx = Math.max(0, Math.min(lines.length - 1, (Number(n) || 1) - 1));
      const st = lineStart(idx);
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(st, st);
      closePopup();
      const top = PAD_T + idx * LH;
      if (top < scroller.scrollTop || top + LH > scroller.scrollTop + scroller.clientHeight) {
        scroller.scrollTop = Math.max(0, top - Math.round(scroller.clientHeight / 3));
      }
      scroller.scrollLeft = 0;
      updateMatch(true);
      flashEl.style.top = top + 'px';
      flashEl.classList.remove('med-on');
      void flashEl.offsetWidth;
      flashEl.classList.add('med-on');
      clearTimeout(flashEl._t);
      flashEl._t = setTimeout(() => flashEl.classList.remove('med-on'), 1400);
    }

    return {
      getValue: () => ta.value,
      setValue,
      focus: () => ta.focus({ preventScroll: true }),
      setMode: m => { mode = m || 'toggle'; runLint(); },
      setDeviceErrors,
      getDiagnostics: () => { if (lintTimer) runLint(); return merged.map(d => Object.assign({}, d)); },
      revealLine,
      textarea: ta,
      destroy: () => {
        destroyed = true;
        clearTimeout(lintTimer);
        document.removeEventListener('selectionchange', onSel);
        window.removeEventListener('scroll', onWinScroll, true);
        window.removeEventListener('resize', onWinScroll);
        root.remove();
      },
    };
  }

  const SEV_NAME = ['', 'info', 'warning', 'error'];

  window.MacroEditor = {
    create,
    lint,
    COMMANDS: COMMANDS.map(c => Object.assign({}, c)),
    KEYS: KEY_LIST.map(([name, doc]) => ({ name, doc })),
  };
})();
