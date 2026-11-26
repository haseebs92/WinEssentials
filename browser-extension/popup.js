// Popup: shows the logins Clipboard Panel has for the current site, and fills one on click.
const main = document.getElementById('main');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ask = msg => chrome.runtime.sendMessage(msg);
const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;

async function show() {
  const r = await ask({ type: 'list' });
  try { document.getElementById('site').textContent = new URL(r.url).hostname.replace(/^www\./, ''); } catch {}
  if (r.error === 'not-installed') {
    main.innerHTML = `<p class="muted err">${esc(r.message)}</p>${r.detail ? `<p class="muted" style="font-size:11.5px">Browser said: ${esc(r.detail)}</p>` : ''}
      <button class="btn" id="retry">Try again</button>`;
    document.getElementById('retry').onclick = show;
    return;
  }
  if (r.error === 'not-paired') {
    main.innerHTML = `<p class="muted">Connect this browser to Clipboard Panel. You'll be asked to approve it in the app.</p><button class="btn" id="pair">Connect</button>`;
    document.getElementById('pair').onclick = pair;
    return;
  }
  if (r.status === 'none') { main.innerHTML = '<p class="muted">Create your vault in Clipboard Panel first.</p>'; return; }
  if (r.status === 'locked') {
    main.innerHTML = '<p class="muted">Your vault is locked.</p><button class="btn" id="unlock">Unlock in Clipboard Panel</button>';
    document.getElementById('unlock').onclick = () => { ask({ type: 'unlock' }); window.close(); };
    return;
  }
  if (r.error) { main.innerHTML = `<p class="muted err">${esc(r.message || r.error)}</p>`; return; }
  if (!r.logins.length) { main.innerHTML = '<p class="muted">No saved logins for this site.</p>'; return; }
  main.innerHTML = r.logins.map(l => `<button class="row" data-id="${esc(l.id)}">
    <span class="tile" style="background:hsl(${hue(l.title)} 52% 44%)">${esc((l.title.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase())}</span>
    <span class="meta"><div class="t">${esc(l.title)}</div><div class="s">${esc(l.username || 'No username')}</div></span></button>`).join('');
  main.querySelector('.row').focus();
  main.onclick = async e => {
    const b = e.target.closest('.row');
    if (!b) return;
    const f = await ask({ type: 'fill', id: b.dataset.id });
    if (f.ok) window.close(); else main.insertAdjacentHTML('afterbegin', `<p class="muted err">${esc(f.message || f.error)}</p>`);
  };
}

async function pair() {
  const { code } = await ask({ type: 'code' });
  main.innerHTML = `<p class="muted">Approve this browser in the Clipboard Panel window that just opened. Check it shows the same code:</p><div class="code">${esc(code)}</div>`;
  const r = await ask({ type: 'pair' });
  if (r.paired) return show();
  main.innerHTML = `<p class="muted err">${esc(r.message || 'Not approved.')}</p><button class="btn" id="pair">Try again</button>`;
  document.getElementById('pair').onclick = pair;
}
show();
