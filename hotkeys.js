// Global shortcut definitions and rules, shared by the main process (require) and the settings UI (<script>).
// Shortcuts are stored as Electron accelerators, e.g. "Control+Shift+Space".
(function (root) {
  const ACTIONS = [
    { id: 'clip', label: 'Open clipboard', def: 'Alt+C' },
    { id: 'shot', label: 'Screenshot an area', def: 'Alt+S' },
    { id: 'search', label: 'Search apps & files', def: 'Alt+Space' },
    { id: 'quick', label: 'Password quick access', def: 'Control+Shift+Space' },
    { id: 'vault', label: 'Open password vault', def: 'Alt+V' },
  ];
  const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Super'];
  const KEY_RE = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|num[0-9]|Space|Tab|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|[`\-=[\]\\;',./])$/;
  // Windows itself owns these; grabbing them would break the desktop.
  const RESERVED = ['Alt+Tab', 'Alt+F4', 'Control+Alt+Delete', 'Control+Shift+Escape', 'Super+L', 'Super+D', 'Super+Tab', 'Super+R', 'Super+E', 'Alt+Shift+Tab', 'Control+Escape'];

  // "ctrl + shift + space" / "Control+Shift+Space" -> "Control+Shift+Space"; throws a readable error if invalid.
  function normalize(accel) {
    const parts = String(accel || '').split('+').map(p => p.trim()).filter(Boolean);
    const alias = { ctrl: 'Control', control: 'Control', alt: 'Alt', shift: 'Shift', win: 'Super', super: 'Super', meta: 'Super', cmd: 'Super' };
    const mods = new Set();
    let key = null;
    for (const p of parts) {
      const m = alias[p.toLowerCase()];
      if (m) { mods.add(m); continue; }
      if (key) throw new Error('Use one key plus modifiers (Ctrl, Alt, Shift, Win).');
      key = p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
      if (/^Num\d$/.test(key)) key = key.toLowerCase();
    }
    if (!key || !KEY_RE.test(key)) throw new Error('Press a letter, number, F-key or Space together with Ctrl, Alt or Win.');
    if (!/^F\d+$/.test(key) && !mods.has('Control') && !mods.has('Alt') && !mods.has('Super')) {
      throw new Error('Add Ctrl, Alt or Win, so the shortcut doesn’t get in the way of typing.');
    }
    const out = [...MOD_ORDER.filter(m => mods.has(m)), key].join('+');
    if (RESERVED.includes(out)) throw new Error(display(out) + ' is used by Windows.');
    return out;
  }

  const display = accel => (accel ? accel.split('+').map(p => ({ Control: 'Ctrl', Super: 'Win' }[p] || p)).join(' + ') : 'Off');

  // Stored overrides ('' = turned off) on top of the defaults.
  const effective = (stored = {}) => Object.fromEntries(ACTIONS.map(a => [a.id, a.id in stored ? stored[a.id] : a.def]));

  // KeyboardEvent -> accelerator, or null while only modifiers are held. Uses e.code so it ignores keyboard layout.
  const CODES = { Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End',
    PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Backquote: '`', Minus: '-',
    Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/' };
  function fromEvent(e) {
    const c = e.code || '';
    const key = (c.match(/^Key([A-Z])$/) || [])[1] || (c.match(/^Digit(\d)$/) || [])[1] || ((c.match(/^Numpad(\d)$/) || [])[1] ? 'num' + c.slice(-1) : '')
      || (/^F\d+$/.test(c) ? c : '') || CODES[c];
    if (!key) return null;
    return [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super', key].filter(Boolean).join('+');
  }

  const api = { ACTIONS, normalize, display, effective, fromEvent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Hotkeys = api;
})(this);
