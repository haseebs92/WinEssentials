  const bg = document.getElementById('bg'), sel = document.getElementById('sel'), dim = document.getElementById('dim'), size = document.getElementById('size');
  let start = null, rect = null;
  api.on('img', url => { bg.onload = () => api.send('capture-ready'); bg.src = url; });

  addEventListener('mousedown', e => { start = { x: e.clientX, y: e.clientY }; });
  addEventListener('mousemove', e => {
    if (!start) return;
    const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY);
    rect = { x, y, w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) };
    Object.assign(sel.style, { display: 'block', left: x + 'px', top: y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
    dim.style.display = 'none';
    size.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)}`;
  });
  addEventListener('mouseup', () => {
    if (rect && rect.w > 2 && rect.h > 2) return api.send('capture-done', rect);
    start = rect = null; sel.style.display = 'none'; dim.style.display = '';
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') api.send('capture-done', null); });
