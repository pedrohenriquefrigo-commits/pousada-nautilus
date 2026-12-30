// Dá ao app o que ele precisa fora do Claude:
//  db        = pedidos guardados neste aparelho (localStorage)
//  dictation = microfone do próprio navegador (Web Speech API)
// Com config.js preenchido, os pedidos vão para o banco online (Supabase) e aparecem em todos os aparelhos.
(() => {
  const KEY = 'nautilus:', subs = [], CFG = window.NAUTILUS_NUVEM || {}, ON = !!(CFG.url && CFG.chave);
  let cache = {}, loaded = false;
  const read = c => ON ? cache[c] || {} : local(c);
  const local = c => { try { return JSON.parse(localStorage.getItem(KEY + c)) || {}; } catch { return {}; } };
  const snap = (c, by, dir, max) => {
    let l = Object.entries(read(c));
    if (by) l.sort((a, b) => (a[1][by] - b[1][by]) * (dir === 'desc' ? -1 : 1));
    if (max) l = l.slice(0, max);
    const docs = l.map(([id, d]) => ({ id, exists: true, data: () => d }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: ON && !loaded } };
  };
  const fire = c => subs.filter(s => s.c === c).forEach(s => s.f(snap(c, s.by, s.dir, s.max)));
  const write = (c, all) => {
    if (ON) { cache[c] = all; fire(c); return; }
    try { localStorage.setItem(KEY + c, JSON.stringify(all)); } catch { throw { code: 'quota_exceeded' }; }
    fire(c);
  };
  const query = (c, by, dir, max) => ({
    orderBy: (f, d) => query(c, f, d, max), limit: n => query(c, by, dir, n),
    get: async () => snap(c, by, dir, max),
    onSnapshot(f) { subs.push({ c, f, by, dir, max }); setTimeout(() => f(snap(c, by, dir, max))); },
  });
  let db = {
    collection: c => query(c),
    doc: p => { const [c, id] = p.split('/'); return {
      set: async d => write(c, { ...read(c), [id]: d }),
      delete: async () => { const a = read(c); delete a[id]; write(c, a); },
    }; },
  };
  addEventListener('storage', e => { if (!ON && e.key?.startsWith(KEY)) fire(e.key.slice(KEY.length)); });
  navigator.storage?.persist?.().catch(() => {});

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let dictation = null;
  if (SR) {
    let part = () => {}, fin = () => {}, state = () => {}, rec = null, on = false;
    const CODE = { 'not-allowed': 'not_granted', 'service-not-allowed': 'not_granted', 'audio-capture': 'not_granted', 'language-not-supported': 'unavailable', network: 'upstream_error' };
    dictation = {
      onPartial: f => { part = f; }, onFinal: f => { fin = f; }, onState: f => { state = f; },
      start: ({ language } = {}) => new Promise((ok, no) => {
        on = true; state({ state: 'starting' });
        let started = false, err = '', done = false;
        // alguns aparelhos abrem o microfone e nunca respondem: não deixa a tela presa
        const watch = setTimeout(() => { on = false; const r = rec; try { r?.abort(); } catch {} setTimeout(() => finish('upstream_error'), 500); }, 10000);
        const finish = why => {
          if (done) return; done = true; clearTimeout(watch); on = false; rec = null;
          state({ state: 'idle', reason: why || 'stopped' });
          if (!started) no({ code: why || 'upstream_error' });
        };
        const listen = () => {
          let text = '';
          rec = new SR(); rec.lang = language || 'pt-BR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
          rec.onstart = () => { if (!started) { started = true; state({ state: 'listening' }); ok(); } };
          rec.onresult = e => {
            // alguns Androids repetem a frase inteira a cada resultado: fica só a versão mais completa
            text = [...e.results].map(r => r[0].transcript.trim()).reduce((a, t) => t.toLowerCase().startsWith(a.toLowerCase()) ? t : a + ' ' + t, '');
            clearTimeout(watch); part({ text });
          };
          rec.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') err = CODE[e.error] || 'upstream_error'; };
          rec.onend = () => {
            if (text) fin({ text: ' ' + text });
            // a pessoa fez uma pausa: segue ouvindo até o app mandar parar
            if (on && text && !err) { try { listen(); return; } catch {} }
            finish(err);
          };
          rec.start();
        };
        try { listen(); } catch { finish('upstream_error'); }
      }),
      stop: async () => { on = false; try { rec?.stop(); } catch {} },
    };
  }
  // ---------- banco online ----------
  let ses = null;
  if (ON) {
    const SK = 'nautilus-equipe', base = CFG.url.replace(/\/+$/, '');
    const chaveDe = t => (/(?:^|#)equipe-([A-Za-z0-9]{24,64})$/.exec(String(t).trim()) || [])[1];
    const keep = k => { ses = k || null; try { k ? localStorage.setItem(SK, k) : localStorage.removeItem(SK); } catch {} };
    try { ses = localStorage.getItem(SK); } catch {}
    // link da equipe: guarda o acesso neste aparelho e tira a chave do endereço
    { const k = chaveDe(location.hash); if (k) { keep(k); history.replaceState(null, '', '#painel'); } }
    const raw = async (path, { method = 'GET', body, prefer, chave = ses } = {}) => {
      let res;
      try {
        res = await fetch(base + path, { method, cache: 'no-store', signal: AbortSignal.timeout(15000), body: body && JSON.stringify(body),
          headers: { apikey: CFG.chave, ...(CFG.chave.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + CFG.chave }), ...(chave ? { 'x-equipe': chave } : {}), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) } });
      } catch { throw { code: 'unavailable' }; }
      const t = await res.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
      if (!res.ok) throw { code: res.status >= 500 || res.status === 429 ? 'unavailable' : 'invalid_argument', status: res.status, message: j?.message || j?.msg || j?.error_description };
      return j;
    };
    const api = raw;
    const rpc = (f, body = {}) => api('/rest/v1/rpc/' + f, { method: 'POST', body });
    const ALL = ['orders', 'closings', 'rooms', 'items', 'users'];
    const pend = new Map(); let since = '1970-01-01T00:00:00Z', timer = 0, run = null, veio = false;
    // ---------- sem internet: fila de envio ----------
    // cada pedido novo entra na fila antes de ser enviado; o código (id) é único, então reenviar não duplica
    const FK = 'nautilus-fila', BK = 'nautilus-base'; let memFila = [], rede = true;
    const fila = () => { try { return JSON.parse(localStorage.getItem(FK)) || []; } catch { return memFila; } };
    const setFila = l => { memFila = l; try { localStorage.setItem(FK, JSON.stringify(l)); } catch {} aviso(); };
    const tira = x => setFila(fila().filter(y => y.id !== x.id));
    const manda = async x => {
      if (x.c === 'users' && !ses) await rpc('add_user', { p_id: x.id, p_name: x.d.name });
      else if (!ses) await rpc('place_order', { p_id: x.id, p: x.d });
      else await api('/rest/v1/docs?on_conflict=col,id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { col: x.c, id: x.id, data: x.d } });
    };
    // definitivo = o banco recusou o conteúdo; o resto tenta de novo depois
    const definitivo = e => e.status === 400 && !/muitos pedidos/.test(e.message || '');
    let enviando = null;
    const esvazia = () => enviando ||= (async () => {
      let n = 0;
      for (const x of fila()) {
        if (x.erro) continue;
        try { await manda(x); tira(x); if (x.c === 'orders') n++; rede = true; }
        catch (e) {
          if (definitivo(e)) { x.c === 'users' ? tira(x) : setFila(fila().map(y => y.id === x.id ? { ...y, erro: (e.message || 'recusado').split('\n')[0].replace(/^ERROR:\s*/, '') } : y)); continue; }
          rede = false; break;
        }
      }
      aviso(n);
    })().finally(() => { enviando = null; });
    let some = 0;
    const aviso = (n = 0) => {
      const el = document.getElementById('rede'); if (!el) return;
      const l = fila().filter(x => x.c === 'orders'), ruim = l.filter(x => x.erro), p = l.length - ruim.length;
      const q = k => k === 1 ? '1 pedido' : k + ' pedidos';
      const t = [];
      if (!rede) t.push('Sem conexão.' + (!loaded ? ' O primeiro acesso precisa de internet.' : ses ? ' O painel pode estar desatualizado.' : ' Você pode pedir normalmente.'));
      if (p) t.push(q(p) + (p === 1 ? ' guardado' : ' guardados') + ' neste aparelho, à espera de envio. Não feche a página.');
      if (n && !p) { t.push(q(n) + (n === 1 ? ' que estava guardado foi enviado.' : ' que estavam guardados foram enviados.')); some = Date.now() + 8000; setTimeout(aviso, 8200); }
      if (!t.length && !ruim.length && Date.now() < some) return;
      el.textContent = t.join(' ');
      for (const x of ruim) {
        const d = document.createElement('div'), b = document.createElement('button');
        d.style.cssText = 'margin-top:6px;font-weight:600'; b.style.marginLeft = '10px'; b.type = 'button'; b.textContent = 'Entendi';
        d.textContent = 'O pedido ' + (x.d.code || '') + ' não foi aceito (' + x.erro + '). Avise a equipe.'; b.onclick = () => tira(x); d.append(b); el.append(d);
      }
      el.hidden = !el.childNodes.length;
    };
    addEventListener('DOMContentLoaded', () => {
      const el = document.createElement('div'); el.id = 'rede'; el.hidden = true; el.setAttribute('role', 'status');
      el.style.cssText = 'background:var(--rust);color:#fff;padding:10px 16px;text-align:center;font-weight:600';
      document.getElementById('msg').after(el); aviso();
    });
    addEventListener('online', () => { rede = true; esvazia().then(tick); });
    addEventListener('offline', () => { rede = false; aviso(); });
    // cardápio, preços e usuários ficam guardados, para o app abrir sem internet
    try { const g = JSON.parse(localStorage.getItem(BK)); if (g) { cache = { orders: {}, closings: {}, ...g }; loaded = true; } } catch {}
    const guarda = () => { try { localStorage.setItem(BK, JSON.stringify({ rooms: cache.rooms || {}, items: cache.items || {}, users: cache.users || {} })); } catch {} };
    const junta = () => { for (const x of fila()) if (!x.erro) (cache[x.c] ||= {})[x.id] ||= x.d; };
    junta();
    const novo = async (c, id, d) => {
      const x = { c, id, d }; setFila([...fila(), x]);
      if (navigator.onLine === false) { rede = false; aviso(); return 'fila'; }
      const envio = manda(x).then(() => { tira(x); rede = true; return ''; }, e => { if (definitivo(e)) { tira(x); throw e; } rede = false; aviso(); return 'fila'; });
      // internet lenta: depois de 7 s a pessoa é liberada e o envio segue por trás
      return Promise.race([envio, new Promise(ok => setTimeout(ok, 7000, 'fila'))]);
    };
    let conferido = false;
    const pull = async () => {
      if (ses && !conferido) {
        if (!await rpc('is_staff')) { keep(null); location.hash = 'inicio'; location.reload(); return; }
        conferido = true;
      }
      if (ses) {
        // só o que mudou; volta 10 s para não perder gravações simultâneas
        const from = new Date(Math.max(0, Date.parse(since) - 10000)).toISOString(), next = {}, seen = new Set(); let max = since;
        for (let off = 0; ; off += 1000) {
          const l = await api(`/rest/v1/docs?select=col,id,data,updated_at&updated_at=gte.${encodeURIComponent(from)}&order=updated_at.asc,col.asc,id.asc&limit=1000&offset=${off}`);
          for (const x of l) {
            if (x.updated_at > max) max = x.updated_at;
            if (pend.has(x.col + '/' + x.id)) continue;
            const c = next[x.col] ||= { ...cache[x.col] };
            if (JSON.stringify(c[x.id] ?? null) !== JSON.stringify(x.data)) { x.data ? c[x.id] = x.data : delete c[x.id]; seen.add(x.col); }
          }
          if (l.length < 1000) break;
        }
        since = max; const first = !veio; loaded = veio = true;
        for (const c of ALL) if (first || seen.has(c)) { if (next[c]) cache[c] = next[c]; fire(c); }
      } else {
        const [l, codes] = await Promise.all([api('/rest/v1/docs?select=col,id,data&col=in.(rooms,items,users)&data=not.is.null&limit=1000'), rpc('codes_today')]);
        const n = { orders: {}, closings: {}, rooms: {}, items: {}, users: {} };
        for (const x of l) n[x.col][x.id] = x.data;
        // o hóspede não recebe os pedidos dos outros, só os códigos já usados hoje
        for (const c of codes || []) n.orders['c' + c] = { code: c, at: Date.now(), status: 'entregue', items: [], room: 999 };
        const old = cache, first = !veio; cache = n; junta(); loaded = veio = true;
        for (const c of ALL) if (first || JSON.stringify(Object.keys(old[c] || {})) !== JSON.stringify(Object.keys(n[c])) || JSON.stringify(old[c]) !== JSON.stringify(n[c]) && c !== 'orders') fire(c);
      }
    };
    const tick = () => { clearTimeout(timer); run ||= esvazia().then(pull).then(() => { rede = true; guarda(); aviso(); }, e => { if (e?.code === 'unavailable') { rede = false; aviso(); } }).finally(() => { run = null; timer = setTimeout(tick, document.hidden ? 60000 : ses ? 4000 : 20000); }); return run; };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    const put = async (c, id, d) => {
      const k = c + '/' + id; let res;
      if (d && (c === 'orders' || c === 'users') && !read(c)[id]) res = await novo(c, id, d);
      else if (!ses) throw { code: 'invalid_argument' };
      else {
        if (fila().some(x => x.id === id && !x.erro)) await esvazia();
        pend.set(k, (pend.get(k) || 0) + 1);
        try { await api('/rest/v1/docs?on_conflict=col,id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { col: c, id, data: d } }); }
        finally { const n = pend.get(k) - 1; n ? pend.set(k, n) : pend.delete(k); }
      }
      const a = { ...read(c) }; if (d) a[id] = d; else delete a[id]; write(c, a);
      return res;
    };
    db = { collection: c => query(c), doc: p => { const [c, id] = p.split('/'); return { set: d => put(c, id, d), delete: () => put(c, id, null) }; } };
    tick();
    addEventListener('hashchange', () => { if (chaveDe(location.hash)) location.reload(); });
    // acesso da equipe: por link, sem usuário nem senha
    addEventListener('DOMContentLoaded', () => {
      if (ses) {
        const s = document.createElement('section'), link = location.href.split('#')[0] + '#equipe-' + ses;
        s.innerHTML = '<h2>Acesso da equipe</h2><p class="soft">Quem abre o link da equipe entra direto no painel, sem senha. Mande só para quem trabalha aqui.</p><div class="act"><button type="button">Copiar link da equipe</button><button type="button">Sair deste aparelho</button></div><p role="status"></p>';
        const [c, x] = s.querySelectorAll('button'), m = s.querySelector('[role=status]');
        c.onclick = () => navigator.clipboard.writeText(link).then(() => { m.textContent = 'Link copiado.'; }, () => { m.textContent = link; m.style.overflowWrap = 'anywhere'; });
        x.onclick = () => { keep(null); location.hash = 'inicio'; location.reload(); };
        document.getElementById('ajustes').append(s); return;
      }
      const b = document.createElement('button'); b.className = 'q'; b.id = 'entrar'; b.textContent = 'Equipe'; b.style.cssText = 'align-self:flex-end;margin-top:12px';
      document.getElementById('inicio').append(b);
      const d = document.createElement('dialog');
      d.innerHTML = '<form style="display:grid;gap:10px"><div class="dh"><h2>Área da equipe</h2><button type="button" id="lgX">Voltar</button></div><p>Abra o link da equipe neste aparelho uma vez, e ele fica liberado. Se preferir, cole o link aqui.</p><label for="lgE">Link da equipe</label><input id="lgE" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" required><p id="lgM" role="alert"></p><button class="go big">Entrar</button></form>';
      document.body.append(d); const $ = i => document.getElementById(i);
      b.onclick = () => d.showModal(); $('lgX').onclick = () => d.close();
      d.querySelector('form').onsubmit = async e => {
        e.preventDefault(); const k = chaveDe($('lgE').value);
        if (!k) { $('lgM').textContent = 'Este não é o link da equipe.'; return; }
        $('lgM').textContent = 'Conferindo…';
        try {
          if (!await raw('/rest/v1/rpc/is_staff', { method: 'POST', body: {}, chave: k })) { $('lgM').textContent = 'Este link não vale mais.'; return; }
          keep(k); location.hash = 'painel'; location.reload();
        } catch { $('lgM').textContent = 'Sem conexão. Tente de novo.'; }
      };
    });
  }
  // ---------- instalar como app ----------
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (!instalado) {
    let convite = null;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'instalar'; btn.className = 'q'; btn.textContent = 'Instalar app'; btn.hidden = !ios;
    btn.onclick = async () => {
      if (convite) { const c = convite; convite = null; c.prompt(); const r = await c.userChoice.catch(() => null); btn.hidden = r?.outcome === 'accepted'; return; }
      const d = document.createElement('dialog');
      d.innerHTML = '<div class="dh"><h2>Instalar no iPhone ou iPad</h2><button type="button">Voltar</button></div><ol style="font-size:18px;line-height:1.7;padding-left:22px"><li>Abra esta página no Safari.</li><li>Toque em Compartilhar.</li><li>Toque em “Adicionar à Tela de Início”.</li><li>Abra o app pelo ícone uma vez, com internet.</li></ol><p class="soft">Se a voz não funcionar pelo ícone, use os botões do cardápio ou abra pelo Safari.</p>';
      d.querySelector('button').onclick = () => d.close(); d.onclose = () => d.remove(); document.body.append(d); d.showModal();
    };
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); convite = e; btn.hidden = false; });
    addEventListener('appinstalled', () => { btn.hidden = true; });
    addEventListener('DOMContentLoaded', () => document.getElementById('who').after(btn));
  }
  const user = ON ? { isOwner: async () => !!ses, can: async () => null } : null;
  window.claude = { use: async n => (n === 'user' ? user : n === 'db' ? db : n === 'dictation' ? dictation : null) };
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost')
    addEventListener('load', () => navigator.serviceWorker?.register('sw.js'));
})();
