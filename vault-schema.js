// Shared vault definitions: item types, their fields, validation and password strength.
// Loaded by the main process (require) and by the vault UI (<script>), so both agree on one model.
(function (root) {
  // kind: text | secret | url | multiline | totp. secret/totp = never searchable. copy = copy button shown
  // (for totp, copying gives the current code, not the key).
  const TYPES = {
    login: {
      label: 'Login', plural: 'Logins', icon: 'key',
      fields: [
        { key: 'username', label: 'Username', kind: 'text', copy: true },
        { key: 'password', label: 'Password', kind: 'secret', copy: true, generate: true },
        { key: 'url', label: 'Website', kind: 'url', copy: true },
        { key: 'totp', label: 'One-time code', kind: 'totp', copy: true },
      ],
      subtitle: it => it.username || it.url || '',
    },
    note: { label: 'Secure note', plural: 'Secure notes', icon: 'note', fields: [], subtitle: () => 'Secure note' },
    card: {
      label: 'Card', plural: 'Cards', icon: 'card',
      fields: [
        { key: 'cardholder', label: 'Cardholder name', kind: 'text', copy: true },
        { key: 'number', label: 'Card number', kind: 'secret', copy: true },
        { key: 'expiry', label: 'Expiry (MM/YY)', kind: 'text', copy: true },
        { key: 'cvv', label: 'Security code', kind: 'secret', copy: true },
        { key: 'pin', label: 'PIN', kind: 'secret', copy: true },
      ],
      subtitle: it => (it.number ? '•••• ' + String(it.number).replace(/\D/g, '').slice(-4) : it.cardholder || ''),
    },
    identity: {
      label: 'Identity', plural: 'Identities', icon: 'id',
      fields: [
        { key: 'fullName', label: 'Full name', kind: 'text', copy: true },
        { key: 'email', label: 'Email', kind: 'text', copy: true },
        { key: 'phone', label: 'Phone', kind: 'text', copy: true },
        { key: 'company', label: 'Company', kind: 'text', copy: true },
        { key: 'address', label: 'Address', kind: 'multiline', copy: true },
      ],
      subtitle: it => it.fullName || it.email || '',
    },
  };

  const MAX = { text: 1000, secret: 1000, totp: 1000, url: 2000, multiline: 10000, notes: 20000, tags: 20, custom: 50, history: 20 };
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);

  // Bring any stored item (including v1 logins) to the current shape. Unknown keys are dropped.
  function normalize(raw) {
    const type = TYPES[raw.type] ? raw.type : 'login';
    const it = {
      id: str(raw.id, 64), type,
      title: str(raw.title, MAX.text),
      notes: str(raw.notes, MAX.notes),
      favorite: !!raw.favorite,
      folderId: raw.folderId ? str(raw.folderId, 64) : null,
      tags: [...new Set((Array.isArray(raw.tags) ? raw.tags : []).map(t => str(t, 40).trim().toLowerCase()).filter(Boolean))].slice(0, MAX.tags),
      custom: (Array.isArray(raw.custom) ? raw.custom : []).slice(0, MAX.custom).map(c => ({
        id: str(c.id, 64), label: str(c.label, 200), value: str(c.value, MAX.secret), secret: !!c.secret,
      })).filter(c => c.label.trim() || c.value),
      history: (Array.isArray(raw.history) ? raw.history : []).slice(0, MAX.history)
        .map(h => ({ password: str(h.password, MAX.secret), changedAt: +h.changedAt || 0 })),
      created: +raw.created || Date.now(), updated: +raw.updated || +raw.created || Date.now(),
      lastUsed: +raw.lastUsed || 0, deletedAt: +raw.deletedAt || 0,
    };
    for (const f of TYPES[type].fields) it[f.key] = str(raw[f.key], MAX[f.kind]);
    return it;
  }

  // Non-secret text an item can be found by. Passwords, card numbers, CVVs and notes are never included.
  function searchText(it, folderName) {
    const parts = [it.title, TYPES[it.type].label, folderName || '', ...it.tags];
    for (const f of TYPES[it.type].fields) if (f.kind !== 'secret' && f.kind !== 'totp') parts.push(it[f.key]);
    for (const c of it.custom) parts.push(c.label, c.secret ? '' : c.value);
    if (it.type === 'card') parts.push(TYPES.card.subtitle(it));
    return parts.join(' ').toLowerCase();
  }

  const displayTitle = it => it.title || it.url || TYPES[it.type].label;

  // Password strength 0-4 without a dictionary dependency: estimated entropy minus penalties for
  // the patterns attackers try first (common passwords, repeats, sequences, keyboard rows, years).
  const COMMON = ['password', 'passw0rd', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon',
    'football', 'baseball', 'sunshine', 'princess', 'master', 'shadow', 'superman', 'trustno1', 'abc123', 'login',
    'starwars', 'whatever', 'freedom', 'hello', 'secret', 'pakistan', 'google', 'facebook', 'windows', 'computer'];
  function strength(pw) {
    pw = String(pw || '');
    if (!pw) return { score: 0, label: 'Empty', bits: 0 };
    const low = pw.toLowerCase();
    let pool = 0;
    if (/[a-z]/.test(pw)) pool += 26;
    if (/[A-Z]/.test(pw)) pool += 26;
    if (/[0-9]/.test(pw)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
    // a common word is one guess for an attacker, not N random characters: count each as a single symbol
    const leet = low.replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/\$|5/g, 's');
    const found = COMMON.filter(w => leet.includes(w));
    const effLen = found.reduce((n, w) => n - w.length + 1, pw.length);
    let bits = Math.max(1, effLen) * Math.log2(Math.max(pool, 2));
    const unique = new Set(pw).size;
    if (unique < pw.length / 2) bits *= unique / (pw.length / 2);           // aaaa1111
    if (/(.)\1{2,}/.test(pw)) bits -= 10;                                     // repeated runs
    if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|asdf|zxcv)/i.test(pw)) bits -= 15;
    if (/(19|20)\d\d/.test(pw)) bits -= 8;                                    // years
    if (found.length && effLen <= found.length + 4) bits = Math.min(bits, 25);  // mostly a common word: weak however it's dressed up
    bits = Math.max(0, Math.round(bits));
    const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
    return { score, bits, label: ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'][score] };
  }

  const api = { TYPES, MAX, normalize, searchText, displayTitle, strength };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VaultSchema = api;
})(this);
