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
    const SK = 'nautilus-sessao', base = CFG.url.replace(/\/+$/, '');
    try { ses = JSON.parse(localStorage.getItem(SK)); } catch {}
    const keep = s => { ses = s; try { s ? localStorage.setItem(SK, JSON.stringify(s)) : localStorage.removeItem(SK); } catch {} };
    const raw = async (path, { method = 'GET', body, token, prefer } = {}) => {
      let res;
      try {
        res = await fetch(base + path, { method, cache: 'no-store', signal: AbortSignal.timeout(15000), body: body && JSON.stringify(body),
          headers: { apikey: CFG.chave, ...(token || !CFG.chave.startsWith('sb_') ? { Authorization: 'Bearer ' + (token || CFG.chave) } : {}), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) } });
      } catch { throw { code: 'unavailable' }; }
      const t = await res.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
      if (!res.ok) throw { code: res.status >= 500 || res.status === 429 ? 'unavailable' : 'invalid_argument', status: res.status, message: j?.message || j?.msg || j?.error_description };
      return j;
    };
    const auth = (type, body) => raw('/auth/v1/token?grant_type=' + type, { method: 'POST', body })
      .then(j => keep({ a: j.access_token, r: j.refresh_token, e: Date.now() + (j.expires_in - 60) * 1000 }));
    let ref = null;
    const api = async (path, o) => {
      if (ses && ses.e < Date.now()) {
        ref ||= auth('refresh_token', { refresh_token: ses.r }).finally(() => { ref = null; });
        try { await ref; } catch (e) { if (e.code !== 'unavailable') { keep(null); location.reload(); } throw e; }
      }
      return raw(path, { ...o, token: ses?.a });
    };
    const rpc = (f, body = {}) => api('/rest/v1/rpc/' + f, { method: 'POST', body });
    const ALL = ['orders', 'closings', 'rooms', 'items', 'users'];
    const pend = new Map(); let since = '1970-01-01T00:00:00Z', timer = 0, run = null;
    const pull = async () => {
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
        since = max; const first = !loaded; loaded = true;
        for (const c of ALL) if (first || seen.has(c)) { if (next[c]) cache[c] = next[c]; fire(c); }
      } else {
        const [l, codes] = await Promise.all([api('/rest/v1/docs?select=col,id,data&col=in.(rooms,items,users)&data=not.is.null&limit=1000'), rpc('codes_today')]);
        const n = { orders: {}, closings: {}, rooms: {}, items: {}, users: {} };
        for (const x of l) n[x.col][x.id] = x.data;
        // o hóspede não recebe os pedidos dos outros, só os códigos já usados hoje
        for (const c of codes || []) n.orders['c' + c] = { code: c, at: Date.now(), status: 'entregue', items: [], room: 999 };
        const old = cache, first = !loaded; cache = n; loaded = true;
        for (const c of ALL) if (first || JSON.stringify(Object.keys(old[c] || {})) !== JSON.stringify(Object.keys(n[c])) || JSON.stringify(old[c]) !== JSON.stringify(n[c]) && c !== 'orders') fire(c);
      }
    };
    const tick = () => { clearTimeout(timer); run ||= pull().catch(() => {}).finally(() => { run = null; timer = setTimeout(tick, document.hidden ? 60000 : ses ? 4000 : 20000); }); return run; };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    const put = async (c, id, d) => {
      const k = c + '/' + id;
      if (!ses) {
        if (d && c === 'orders') await rpc('place_order', { p_id: id, p: d });
        else if (d && c === 'users') await rpc('add_user', { p_id: id, p_name: d.name });
        else throw { code: 'invalid_argument' };
      } else {
        pend.set(k, (pend.get(k) || 0) + 1);
        try { await api('/rest/v1/docs?on_conflict=col,id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { col: c, id, data: d } }); }
        finally { const n = pend.get(k) - 1; n ? pend.set(k, n) : pend.delete(k); }
      }
      const a = { ...read(c) }; if (d) a[id] = d; else delete a[id]; write(c, a);
    };
    db = { collection: c => query(c), doc: p => { const [c, id] = p.split('/'); return { set: d => put(c, id, d), delete: () => put(c, id, null) }; } };
    tick();
    // entrada da equipe: a pessoa digita só o usuário; por dentro ele vira um endereço interno, que não recebe e-mail
    const login = u => { u = u.trim().toLowerCase(); return u.includes('@') ? u : u + '@nautilus.internal'; };
    addEventListener('DOMContentLoaded', () => {
      if (ses) {
        const s = document.createElement('section'); s.innerHTML = '<h2>Acesso da equipe</h2><div class="act"><button type="button">Sair deste aparelho</button></div>';
        s.querySelector('button').onclick = () => { raw('/auth/v1/logout?scope=local', { method: 'POST', token: ses.a }).catch(() => {}); keep(null); location.hash = 'inicio'; location.reload(); };
        document.getElementById('ajustes').append(s); return;
      }
      const b = document.createElement('button'); b.className = 'q'; b.id = 'entrar'; b.textContent = 'Equipe'; b.style.cssText = 'align-self:flex-end;margin-top:12px';
      document.getElementById('inicio').append(b);
      const d = document.createElement('dialog');
      d.innerHTML = '<form style="display:grid;gap:10px"><div class="dh"><h2>Entrar como equipe</h2><button type="button" id="lgX">Voltar</button></div><label for="lgE">Usuário</label><input id="lgE" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required><label for="lgP">Senha</label><input id="lgP" type="password" autocomplete="current-password" required><p id="lgM" role="alert"></p><button class="go big">Entrar</button></form>';
      document.body.append(d); const $ = i => document.getElementById(i);
      b.onclick = () => d.showModal(); $('lgX').onclick = () => d.close();
      d.querySelector('form').onsubmit = async e => {
        e.preventDefault(); $('lgM').textContent = 'Entrando…';
        try {
          await auth('password', { email: login($('lgE').value), password: $('lgP').value });
          if (!await rpc('is_staff')) { keep(null); $('lgM').textContent = 'Este usuário não está na lista da equipe.'; return; }
          location.hash = 'painel'; location.reload();
        } catch (x) { keep(null); $('lgM').textContent = x.code === 'unavailable' ? 'Sem conexão. Tente de novo.' : 'Usuário ou senha incorretos.'; }
      };
    });
  }
  const user = ON ? { isOwner: async () => !!ses, can: async () => null } : null;
  window.claude = { use: async n => (n === 'user' ? user : n === 'db' ? db : n === 'dictation' ? dictation : null) };
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost')
    addEventListener('load', () => navigator.serviceWorker?.register('sw.js'));
})();
