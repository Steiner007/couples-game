// Guess My Answer: a party guessing game where every player uses their own phone.
// One phone hosts the room and runs the game; the others join over PeerJS with the room code.
// On each turn one player picks a category and answers in secret; everyone else guesses.
// Answers and guesses stay on the host phone until the reveal.
(function () {
  'use strict';
  const PFX = 'guessmyanswer-v1-';
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { } }
  };
  const rid = n => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const COLORS = ['#e2711d', '#2667c9', '#b5179e', '#1b8a6b', '#7b3fe4', '#c81d5d', '#8a5a00', '#0f7c99', '#5a7d0a', '#d1495b'];
  const ART = window.GMA_ART || {};
  const CATS = window.GMA_CATS;
  const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
  const qOf = (cid, i) => { const s = CAT[cid].qs[i].split('||'); return { cid, i, t: s[0], o: s.length > 1 ? s.slice(1) : null }; };
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

  // ---------- this phone ----------
  const me = ls.get('gma_me', null) || { pid: 'p' + rid(8), name: '' };
  ls.set('gma_me', me);
  const S = { role: null, code: null, pub: null, conn: 'idle', draft: '', choice: null, sentKey: null, lastKey: null, joinTries: 0 };
  let peer = null, hubConn = null, retryT = null;
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); };
  const hubId = code => PFX + code.toLowerCase();
  const inviteUrl = () => location.origin + location.pathname + '?room=' + S.code;

  // ---------- host: the game itself ----------
  let H = null; const conns = new Map();
  const freshHost = code => ({ code, host: me.pid, phase: 'lobby', seq: 0, players: {}, order: [], settings: { on: Object.fromEntries(CATS.map(c => [c.id, !!c.on])), turns: 2, timer: 10 }, turn: 0, q: null, answers: {}, right: {}, scores: {}, used: {}, last: null });
  const saveHost = () => { if (H) ls.set('gma_host_' + H.code, H); };
  const subject = st => st.order.length ? st.order[st.turn % st.order.length] : null;
  const totalTurns = st => st.settings.turns * st.order.length;
  const round = st => Math.floor(st.turn / Math.max(1, st.order.length)) + 1;
  const inGame = (st, id) => st.order.includes(id);
  const needed = st => st.order.filter(id => st.players[id] && st.players[id].online);

  function draw(cid) {
    const n = CAT[cid].qs.length;
    let used = H.used[cid] || [];
    let pool = []; for (let i = 0; i < n; i++) if (!used.includes(i)) pool.push(i);
    if (!pool.length) { used = []; pool = Array.from({ length: n }, (_, i) => i); }
    const i = pick(pool); used.push(i); H.used[cid] = used;
    const seen = ls.get('gma_seen', {}); seen[cid] = [...new Set([...(seen[cid] || []), i])]; if (seen[cid].length >= n) seen[cid] = [i]; ls.set('gma_seen', seen);
    return qOf(cid, i);
  }

  const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]/g, ' ').replace(/\b(the|a|an|my|our|probably|maybe|i think)\b/g, ' ').replace(/\s+/g, ' ').trim();
  function autoMatch(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    if (x === y || x.replace(/ /g, '') === y.replace(/ /g, '')) return true;
    if (x.replace(/s\b/g, '') === y.replace(/s\b/g, '')) return true;
    return Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x));
  }

  function setQuestion(cid) {
    H.q = draw(cid); H.answers = {}; H.right = {}; H.phase = 'q'; startClock();
  }
  // Question timer: the host keeps the clock and reveals when it runs out (with a moment for last answers to arrive).
  let clockT = null;
  const timerSecs = () => (H && H.settings && H.settings.timer != null ? H.settings.timer : 10);
  function startClock() { H.qEnd = H.phase === 'q' && timerSecs() ? Date.now() + timerSecs() * 1000 : null; }
  function armClock() {
    clearTimeout(clockT);
    if (!H || H.phase !== 'q' || !H.qEnd) return;
    const turn = H.turn, key = H.qEnd;
    clockT = setTimeout(() => { if (H && H.phase === 'q' && H.turn === turn && H.qEnd === key) { doReveal(); hostPublish(); } }, Math.max(0, H.qEnd - Date.now()) + 1500);
  }
  function doReveal() {
    const sub = subject(H), ans = H.answers[sub];
    H.right = {};
    for (const id of H.order) if (id !== sub && id in H.answers) H.right[id] = H.q.o ? H.answers[id] === ans : autoMatch(ans, H.answers[id]);
    H.phase = 'reveal';
  }
  function maybeReveal() {
    if (H.phase !== 'q') return;
    const sub = subject(H);
    if (!(sub in H.answers)) return;
    if (needed(H).every(id => id in H.answers)) doReveal();
  }
  function nextTurn() {
    const sub = subject(H); let any = false;
    for (const [id, ok] of Object.entries(H.right)) if (ok && H.players[id]) { H.scores[id] = (H.scores[id] || 0) + 1; any = true; }
    if (any) H.scores[sub] = (H.scores[sub] || 0) + 1;
    H.last = { sub, q: H.q.t, got: Object.keys(H.right).filter(id => H.right[id]) };
    H.turn++; H.q = null; H.answers = {}; H.right = {};
    if (H.turn >= totalTurns(H)) { H.phase = 'end'; return; }
    H.phase = 'pick';
  }
  function startGame() {
    H.order = Object.entries(H.players).sort((a, b) => a[1].order - b[1].order).map(e => e[0]);
    H.scores = Object.fromEntries(H.order.map(id => [id, 0]));
    H.turn = 0; H.q = null; H.answers = {}; H.right = {}; H.last = null; H.phase = 'pick';
  }

  function hostHandle(pid, m) {
    if (!H || !m || typeof m !== 'object') return;
    const isHost = pid === me.pid, P = H.players, sub = subject(H), isSub = pid === sub;
    switch (m.t) {
      case 'hello': {
        const name = String(m.name || '').trim().slice(0, 20) || 'Player';
        if (!P[pid]) P[pid] = { name, order: H.seq++, online: true };
        P[pid].name = name; P[pid].online = true;
        if (H.phase !== 'lobby' && H.phase !== 'end' && !inGame(H, pid)) { H.order.push(pid); H.scores[pid] = H.scores[pid] || 0; }
        break;
      }
      case 'leave':
        if (P[pid]) { P[pid].online = false; if (H.phase === 'lobby') delete P[pid]; }
        if (H.phase === 'q') maybeReveal();
        break;
      case 'settings':
        if (!isHost || H.phase !== 'lobby') return;
        if (m.cat && CAT[m.cat]) { H.settings.on[m.cat] = !H.settings.on[m.cat]; if (!CATS.some(c => H.settings.on[c.id])) H.settings.on.fav = true; }
        if ([1, 2, 3, 5].includes(m.turns)) H.settings.turns = m.turns;
        if ([0, 10, 20].includes(m.timer)) H.settings.timer = m.timer;
        break;
      case 'start':
        if (!isHost || H.phase !== 'lobby' || Object.keys(P).length < 2) return;
        startGame(); break;
      case 'pick': {
        if (!(isSub || isHost) || (H.phase !== 'pick' && H.phase !== 'q')) return;
        let cid = m.cid;
        const on = CATS.filter(c => H.settings.on[c.id]).map(c => c.id);
        if (cid === 'any') cid = pick(on);
        if (!on.includes(cid)) return;
        setQuestion(cid); break;
      }
      case 'newq':
        if (!(isSub || isHost) || H.phase !== 'q') return;
        setQuestion(H.q.cid); break;
      case 'backpick':
        if (!(isSub || isHost) || H.phase !== 'q') return;
        H.phase = 'pick'; H.q = null; H.answers = {}; break;
      case 'answer': {
        if (H.phase !== 'q' || !inGame(H, pid) || m.key !== H.q.cid + H.q.i) return;
        let v = m.v;
        if (H.q.o) { if (!H.q.o.includes(v)) return; } else { v = String(v || '').trim().slice(0, 60); if (!v) return; }
        H.answers[pid] = v; maybeReveal(); break;
      }
      case 'unanswer':
        if (H.phase !== 'q') return;
        delete H.answers[pid]; break;
      case 'reveal':
        if (!(isSub || isHost) || H.phase !== 'q' || !(sub in H.answers)) return;
        doReveal(); break;
      case 'toggle':
        if (!(isSub || isHost) || H.phase !== 'reveal' || !(m.id in H.right)) return;
        H.right[m.id] = !H.right[m.id]; break;
      case 'next':
        if (!(isSub || isHost) || H.phase !== 'reveal') return;
        nextTurn(); break;
      case 'skipturn':
        if (!isHost || (H.phase !== 'pick' && H.phase !== 'q')) return;
        H.right = {}; H.q = H.q || { t: '' }; nextTurn(); break;
      case 'endgame':
        if (!isHost || H.phase === 'lobby') return;
        H.phase = 'end'; break;
      case 'again':
        if (!isHost || H.phase !== 'end') return;
        for (const [id, p] of Object.entries(P)) if (!p.online) delete P[id];
        H.phase = 'lobby'; H.order = []; H.scores = {}; H.turn = 0; H.last = null; break;
      case 'addbot':
        if (!isHost || H.phase !== 'lobby') return;
        addBot(); break;
      case 'rmbot':
        if (!isHost || H.phase !== 'lobby' || !P[m.id] || !P[m.id].bot) return;
        delete P[m.id]; break;
      default: return;
    }
    hostPublish();
  }

  function publicState() {
    const reveal = H.phase === 'reveal';
    return {
      code: H.code, host: H.host, phase: H.phase, players: H.players, order: H.order, settings: H.settings,
      turn: H.turn, total: totalTurns(H), round: round(H), sub: subject(H),
      q: H.q && H.q.t ? { cid: H.q.cid, i: H.q.i, t: H.q.t, o: H.q.o, key: H.q.cid + H.q.i } : null,
      done: Object.keys(H.answers),
      left: H.phase === 'q' && H.qEnd ? Math.max(0, H.qEnd - Date.now()) : null,
      res: reveal ? { ans: H.answers[subject(H)], guesses: Object.fromEntries(Object.entries(H.answers).filter(e => e[0] !== subject(H))), right: H.right } : null,
      scores: H.scores, last: H.last
    };
  }
  function hostPublish() {
    saveHost();
    const pub = publicState();
    S.pub = pub; setDeadline(); render();
    const msg = { t: 'state', s: pub };
    for (const c of conns.values()) { try { if (c.open) c.send(msg); } catch (e) { } }
    armClock();
    setTimeout(botTick, 0);
  }

  function startHost(code, resume) {
    S.role = 'host'; S.code = code; ls.set('gma_session', { code, role: 'host' });
    H = (resume && ls.get('gma_host_' + code, null)) || freshHost(code);
    H.host = me.pid;
    for (const p of Object.values(H.players)) p.online = !!p.bot;
    if (H.settings.timer == null) H.settings.timer = 10;
    if (H.phase === 'q') startClock();
    hostHandle(me.pid, { t: 'hello', name: me.name });
    let tries = 0;
    const open = () => {
      S.conn = 'wait'; status();
      try { peer = new Peer(hubId(code), { debug: 0 }); } catch (e) { S.conn = 'bad'; status('Can\'t reach the game server'); return; }
      peer.on('open', () => { tries = 0; S.conn = 'ok'; status(); });
      peer.on('connection', c => {
        c.on('data', m => {
          if (!m || typeof m !== 'object') return;
          if (m.t === 'hello' && typeof m.pid === 'string') {
            const old = conns.get(m.pid); if (old && old !== c) { try { old.close(); } catch (e) { } }
            c._pid = m.pid; conns.set(m.pid, c);
            hostHandle(m.pid, m);
            return;
          }
          if (c._pid) hostHandle(c._pid, m);
        });
        const gone = () => { if (c._pid && conns.get(c._pid) === c) { conns.delete(c._pid); if (H && H.players[c._pid]) { H.players[c._pid].online = false; if (H.phase === 'q') maybeReveal(); hostPublish(); } } };
        c.on('close', gone); c.on('error', gone);
      });
      peer.on('error', err => {
        const t = err && err.type;
        if (t === 'unavailable-id') { try { peer.destroy(); } catch (e) { } if (++tries < 8) retryT = setTimeout(open, 2000); else { S.conn = 'bad'; status('Room code is busy'); } }
        else if (t === 'browser-incompatible') { S.conn = 'bad'; status('This browser can\'t connect'); }
        else if (peer && peer.disconnected && !peer.destroyed) { S.conn = 'wait'; status(); setTimeout(() => { try { peer.reconnect(); } catch (e) { } }, 1000); }
      });
      peer.on('disconnected', () => { S.conn = 'wait'; status(); setTimeout(() => { try { if (peer && peer.disconnected && !peer.destroyed) peer.reconnect(); } catch (e) { } }, 1000); });
    };
    open();
  }

  // ---------- test bots, so one phone can try the whole game ----------
  const BOT_NAMES = ['Robo Rita', 'Beep Bonnie', 'Bolt Benny', 'Gizmo Gina', 'Sprocket Sam', 'Widget Wendy'];
  const BOT_WORDS = ['Pizza', 'Tacos', 'Blue', 'Dogs', 'The beach', 'Ice cream', 'Christmas', 'Soccer', 'Pancakes', 'Chocolate', 'Fly', 'Disney World'];
  const botT = {};
  function addBot() {
    const used = new Set(Object.values(H.players).map(p => p.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || 'Bot ' + (H.seq + 1);
    H.players['bot' + rid(6)] = { name, order: H.seq++, online: true, bot: true };
  }
  function botTick() {
    if (!H) return;
    const sub = subject(H), sp = H.players[sub];
    if (H.phase === 'pick' && sp && sp.bot) {
      const key = 'pick' + H.turn; if (botT[key]) return;
      botT[key] = setTimeout(() => { if (H && H.phase === 'pick' && subject(H) === sub) hostHandle(sub, { t: 'pick', cid: 'any' }); }, 1200);
    }
    if (H.phase !== 'q') return;
    const q = H.q;
    for (const id of H.order) {
      const p = H.players[id]; if (!p || !p.bot || id in H.answers) continue;
      const key = id + '|' + H.turn + '|' + q.cid + q.i; if (botT[key]) continue;
      botT[key] = setTimeout(() => {
        if (!H || H.phase !== 'q' || H.q !== q || id in H.answers) return;
        const real = H.answers[sub];
        if (id !== sub && real == null && !timerSecs()) { delete botT[key]; return; } // wait for the answer first (no wait when the clock is running)
        let v = q.o ? pick(q.o) : pick(BOT_WORDS);
        if (id !== sub && real != null && Math.random() < 0.45) v = real;
        hostHandle(id, { t: 'answer', key: q.cid + q.i, v });
      }, 700 + Math.random() * 1400);
    }
  }

  // ---------- guest ----------
  function startGuest(code) {
    S.role = 'guest'; S.code = code; S.joinTries = 0; ls.set('gma_session', { code, role: 'guest' });
    S.conn = 'wait'; status(); render();
    try { peer = new Peer({ debug: 0 }); } catch (e) { S.conn = 'bad'; status('Can\'t reach the game server'); return; }
    peer.on('open', () => connectHub());
    peer.on('error', err => {
      const t = err && err.type;
      if (t === 'peer-unavailable') { S.joinTries++; status(S.joinTries > 3 ? 'Looking for room ' + code + '…' : null); render(); clearTimeout(retryT); retryT = setTimeout(connectHub, 2000); return; }
      if (t === 'browser-incompatible') { S.conn = 'bad'; status('This browser can\'t connect'); return; }
      if (peer && peer.disconnected && !peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) { } }, 1000);
    });
    peer.on('disconnected', () => { setTimeout(() => { try { if (peer && peer.disconnected && !peer.destroyed) peer.reconnect(); } catch (e) { } }, 1000); });
  }
  function connectHub() {
    if (!peer || peer.destroyed || S.role !== 'guest') return;
    if (hubConn && hubConn.open) return;
    const c = peer.connect(hubId(S.code), { serialization: 'json', reliable: true });
    hubConn = c; let opened = false;
    const t = setTimeout(() => { if (!opened && hubConn === c) { try { c.close(); } catch (e) { } hubConn = null; S.slow = (S.slow || 0) + 1; render(); connectHub(); } }, 9000);
    c.on('open', () => { opened = true; clearTimeout(t); S.conn = 'ok'; S.joinTries = 0; S.slow = 0; status(); c.send({ t: 'hello', pid: me.pid, name: me.name }); });
    c.on('data', m => { if (m && m.t === 'state' && m.s) { S.pub = m.s; setDeadline(); render(); } });
    const gone = () => { clearTimeout(t); if (hubConn !== c) return; hubConn = null; S.conn = 'wait'; status(); if (S.role === 'guest') { clearTimeout(retryT); retryT = setTimeout(connectHub, 1500); } };
    c.on('close', gone); c.on('error', gone);
  }
  function send(m) {
    if (S.role === 'host') { hostHandle(me.pid, m); return true; }
    if (hubConn && hubConn.open) { try { hubConn.send(m); return true; } catch (e) { } }
    toast('Reconnecting to the room, try again in a second.'); return false;
  }
  function leaveRoom() {
    if (S.role === 'guest') send({ t: 'leave' });
    clearTimeout(retryT);
    try { peer && peer.destroy(); } catch (e) { }
    if (S.role === 'host' && S.code) ls.del('gma_host_' + S.code);
    peer = null; hubConn = null; conns.clear(); H = null;
    ls.del('gma_session'); S.role = null; S.code = null; S.pub = null; S.conn = 'idle'; S.lastKey = null;
    history.replaceState(null, '', location.pathname);
    status(); render();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !peer) return;
    try { if (peer.disconnected && !peer.destroyed) peer.reconnect(); } catch (e) { }
    if (S.role === 'guest' && !(hubConn && hubConn.open)) connectHub();
  });

  // ---------- view helpers ----------
  function status(text) {
    const el = $('#st'); if (!el) return;
    if (!S.role) { el.innerHTML = ''; return; }
    const cls = S.conn === 'ok' ? 'ok' : S.conn === 'bad' ? 'bad' : '';
    const t = text || (S.conn === 'ok' ? 'Room ' + S.code : S.conn === 'bad' ? 'Not connected' : 'Connecting…');
    el.innerHTML = '<span class="dot ' + cls + '"></span>' + esc(t);
  }
  const P = () => (S.pub && S.pub.players) || {};
  const nameOf = id => id === me.pid ? 'You' : ((P()[id] && P()[id].name) || 'Someone');
  const realName = id => (P()[id] && P()[id].name) || 'Someone';
  const colorOf = id => COLORS[((P()[id] && P()[id].order) || 0) % COLORS.length];
  const av = (id, cls) => '<span class="av ' + (cls || '') + '" style="background:' + colorOf(id) + (P()[id] && P()[id].bot ? ';border-radius:9px' : '') + '">' + esc(realName(id).slice(0, 1).toUpperCase()) + '</span>';
  const isHost = () => S.role === 'host';
  const amSub = () => S.pub && S.pub.sub === me.pid;
  const canRun = () => isHost() || amSub();
  const ic = k => ART[k] ? '<span class="ic" aria-hidden="true">' + ART[k] + '</span>' : '';
  const catStyle = c => '--c:' + c.c + ';--k:' + c.k;
  const sortedScores = () => { const p = S.pub; return [...p.order].sort((a, b) => (p.scores[b] || 0) - (p.scores[a] || 0)); };
  function scoreboard() {
    const p = S.pub, max = Math.max(1, ...p.order.map(id => p.scores[id] || 0));
    return '<div class="score">' + sortedScores().map(id => '<div><span class="n">' + esc(realName(id)) + (id === me.pid ? ' (you)' : '') + '</span><span class="bar"><i style="width:' + ((p.scores[id] || 0) / max * 100) + '%"></i></span><span class="p">' + (p.scores[id] || 0) + '</span></div>').join('') + '</div>';
  }

  function viewKey() {
    const p = S.pub;
    if (!S.role) return 'home';
    if (!p) return 'joining';
    if (p.phase === 'lobby') return 'lobby';
    if (p.phase === 'pick') return 'pick|' + p.turn + '|' + amSub();
    if (p.phase === 'q') return ['q', p.turn, p.q.key, amSub(), S.sentKey === p.q.key && p.done.includes(me.pid), p.order.includes(me.pid)].join('|');
    if (p.phase === 'reveal') return 'reveal|' + p.turn;
    return 'end';
  }

  // ---------- question timer on this phone ----------
  function setDeadline() { const p = S.pub; S.deadline = p && p.phase === 'q' && p.left != null ? Date.now() + p.left : null; }
  function tickTimer() {
    const el = $('#qtimer'), p = S.pub;
    if (!el || !p || p.phase !== 'q' || S.deadline == null) { if (el) el.innerHTML = ''; return; }
    const ms = Math.max(0, S.deadline - Date.now()), total = (p.settings.timer || 10) * 1000, secs = Math.ceil(ms / 1000);
    el.className = 'timer' + (secs <= 3 ? ' low' : '');
    el.innerHTML = '<span class="tb"><i style="width:' + Math.min(100, ms / total * 100) + '%"></i></span><b>' + (ms > 0 ? secs + 's' : 'Time!') + '</b>';
    const key = p.turn + '|' + p.q.key;
    if (ms <= 0 && S.autoKey !== key) {
      S.autoKey = key;
      const sent = S.sentKey === p.q.key && p.done.includes(me.pid);
      if (!sent && p.order.includes(me.pid)) {
        const v = p.q.o ? S.choice : S.draft.trim();
        if (v != null && v !== '' && send({ t: 'answer', key: p.q.key, v })) { S.sentKey = p.q.key; S.sentAt = Date.now(); S.locked = v; render(); }
      }
    }
  }
  setInterval(tickTimer, 200);

  function render() {
    const app = $('#app'); if (!app) return;
    const p = S.pub;
    if (p && p.phase === 'q' && S.curQ !== p.turn + '|' + p.q.key) { S.curQ = p.turn + '|' + p.q.key; S.draft = ''; S.choice = null; S.sentKey = null; }
    if (p && p.phase === 'q' && S.sentKey && !p.done.includes(me.pid) && S.sentAt && Date.now() - S.sentAt > 4000) S.sentKey = null;
    const k = viewKey();
    if (k !== S.lastKey) { S.lastKey = k; app.innerHTML = page(k); if (app.firstElementChild) app.firstElementChild.classList.add('pop'); window.scrollTo(0, 0); }
    live();
  }
  function page(k) {
    if (k === 'home') return homePage();
    if (k === 'joining') return '<div class="panel"><h2>Joining room ' + esc(S.code) + '…</h2><p class="small soft" id="jn">Hang tight.</p><button class="btn ghost" data-a="leave">Cancel</button></div>';
    if (k === 'lobby') return lobbyPage();
    if (k.startsWith('pick')) return pickPage();
    if (k.startsWith('q|')) return qPage();
    if (k.startsWith('reveal')) return revealPage();
    return endPage();
  }

  // ---------- pages ----------
  function homePage() {
    const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    return '<nav class="gsw" aria-label="Pick a game"><a href="../">Read My Mind<small>Couples</small></a><span aria-current="page">Guess My Answer<small>Family and friends</small></span></nav>' +
      '<div class="hero">' + (ART.hero || '') + '</div>' +
      '<div><h1>Guess My Answer</h1><p class="soft" style="margin-top:8px">Everyone on their own phone. On your turn, pick a category and answer in secret. Everyone else guesses what you said.</p></div>' +
      '<div class="panel"><label for="nm"><h3>Your name</h3></label><input type="text" id="nm" maxlength="20" autocomplete="off" placeholder="Type your name" value="' + esc(me.name) + '" enterkeyhint="go">' +
      (code ? '<button class="btn pri" data-a="join" data-code="' + code + '">Join room ' + code + '</button><button class="btn ghost" data-a="create">Start a new room instead</button>'
        : '<button class="btn pri" data-a="create">Start a room</button><div class="row"><input type="text" id="cd" maxlength="4" placeholder="Code" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase;flex:1 1 0"><button class="btn" data-a="join" style="flex:1 1 0">Join</button></div>') +
      '</div>' +
      (standalone() ? '' : '<button class="btn ghost" data-a="install">Put it on your Home Screen</button>');
  }

  function lobbyPage() {
    const p = S.pub, host = isHost();
    return '<div class="panel center"><p class="soft">Room code</p><div class="code">' + esc(p.code) + '</div>' +
      '<p class="small soft">Everyone opens this page on their phone and types the code, or you send them the link.</p>' +
      '<button class="btn" data-a="invite">Send the invite link</button></div>' +
      '<div class="panel"><h3>Players</h3><div class="people" id="lobbyPeople"></div>' +
      (host ? '<button class="btn ghost" data-a="addbot">Add a test bot</button>' : '') + '</div>' +
      (host ? '<div class="panel"><h3>Categories</h3><p class="small soft">Tap to turn on or off. On your turn you pick one of these.</p><div class="cats" id="lobbyCats"></div></div>' +
        '<div class="panel"><h3>Turns each</h3><div class="seg" id="lobbyTurns"></div></div>' +
        '<div class="panel"><h3>Time per question</h3><div class="seg" id="lobbyTimer" style="grid-template-columns:repeat(3,minmax(0,1fr))"></div></div>' +
        '<button class="btn pri" data-a="start" id="startBtn">Start the game</button>'
        : '<div class="panel center" style="padding:22px"><div class="res-art">' + (ART.think || '') + '</div><p class="soft">Waiting for ' + esc(realName(p.host)) + ' to start the game.</p></div>') +
      '<button class="btn ghost" data-a="leave">Leave room</button>';
  }

  function pickPage() {
    const p = S.pub, sub = p.sub, cats = CATS.filter(c => p.settings.on[c.id]);
    const head = '<div class="row" style="align-items:center"><p class="soft small">Round ' + p.round + ' of ' + p.settings.turns + '</p>' + (isHost() ? '<button class="btn ghost" data-a="menu" style="min-height:40px;padding:6px;font-size:14px;flex:0 0 auto;width:auto">Host menu</button>' : '') + '</div>' + lastLine();
    if (amSub()) return head + '<div><h2>Your turn! Pick a category</h2><p class="soft" style="margin-top:6px">You\'ll answer in secret. Everyone else guesses what you said.</p></div>' +
      '<div class="cats">' + cats.map(c => '<button class="cat" style="' + catStyle(c) + '" data-a="pick" data-cid="' + c.id + '">' + ic(c.id) + '<b>' + esc(c.name) + '</b></button>').join('') +
      '<button class="cat wide" data-a="pick" data-cid="any">' + ic('any') + '<b>Surprise me</b></button></div>' +
      '<div class="panel"><h3>Scores</h3>' + scoreboard() + '</div>';
    return head + '<div class="wait"><div class="big-av" style="background:' + colorOf(sub) + '">' + esc(realName(sub).slice(0, 1).toUpperCase()) + '</div><div class="who">' + esc(realName(sub)) + '</div><p class="soft">is picking a category. Get ready to guess!</p>' +
      (isHost() && P()[sub] && !P()[sub].bot ? '<button class="btn ghost" data-a="hostpick" style="max-width:320px">Pick for ' + esc(realName(sub)) + '</button>' : '') + '</div>' +
      '<div class="panel"><h3>Scores</h3>' + scoreboard() + '</div>';
  }
  function lastLine() {
    const l = S.pub.last; if (!l) return '';
    const got = l.got.map(realName);
    return '<p class="small soft">Last turn: ' + (got.length ? esc(got.join(', ')) + ' guessed ' + esc(realName(l.sub)) + ' right.' : 'nobody guessed ' + esc(realName(l.sub)) + '.') + '</p>';
  }

  function qCard(q, label) {
    const c = CAT[q.cid];
    return '<div class="card" style="' + catStyle(c) + '"><div class="top"><span class="l">' + ic(q.cid) + esc(c.name) + '</span><span>' + esc(label) + '</span></div><div class="q">' + esc(q.t) + '</div>';
  }
  function qPage() {
    const p = S.pub, q = p.q, sub = p.sub, mine = amSub(), playing = p.order.includes(me.pid);
    const locked = S.sentKey === q.key && p.done.includes(me.pid);
    const label = mine ? 'Your answer' : 'About ' + realName(sub);
    let body;
    if (!playing) body = '<p class="soft">You\'ll join in on the next turn.</p>';
    else if (locked) body = '<p style="font-weight:800">Locked in: ' + esc(S.locked) + '</p><button class="btn" data-a="change" style="background:#f1ece2">Change it</button>';
    else if (q.o) body = '<div class="opts">' + q.o.map((o, i) => '<button class="btn opt" data-a="opt" data-i="' + i + '" aria-pressed="' + (S.choice === o) + '">' + esc(o) + '</button>').join('') + '</div><button class="btn pri" data-a="lock" id="lockb"' + (S.choice == null ? ' disabled' : '') + '>' + (mine ? 'Lock in my answer' : 'Lock in my guess') + '</button>';
    else body = '<label class="small" for="ans" style="font-weight:800">' + (mine ? 'Your real answer, in secret' : 'What did ' + esc(realName(sub)) + ' say?') + '</label><input type="text" id="ans" maxlength="60" autocomplete="off" placeholder="' + (mine ? 'Type your answer' : 'Type your guess') + '" value="' + esc(S.draft) + '" enterkeyhint="done"><button class="btn pri" data-a="lock" id="lockb"' + (S.draft.trim() ? '' : ' disabled') + '>' + (mine ? 'Lock in my answer' : 'Lock in my guess') + '</button>';
    return '<p class="soft">' + (mine ? 'Your turn. Answer for real, no one can see it yet.' : 'Guess what ' + esc(realName(sub)) + ' will say.') + '</p>' +
      qCard(q, label) + '<div class="body"><div class="timer" id="qtimer"></div>' + body + '</div></div>' +
      '<div class="panel"><p class="small soft center">Locked in</p><div class="locks" id="locks"></div>' +
      (canRun() ? '<button class="btn ghost" data-a="reveal" id="revealNow">Reveal now</button>' : '') + '</div>' +
      (mine ? '<div class="row"><button class="btn ghost" data-a="newq">New question</button><button class="btn ghost" data-a="backpick">Other category</button></div>' : '') +
      (isHost() ? '<button class="btn ghost" data-a="menu">Host menu</button>' : '');
  }

  function revealPage() {
    const p = S.pub, r = p.res, sub = p.sub, run = canRun();
    const ids = p.order.filter(id => id !== sub && id in r.guesses);
    const anyRight = ids.some(id => r.right[id]);
    const myRight = r.right[me.pid];
    const head = me.pid === sub ? (anyRight ? 'They know you!' : 'Nobody got you!') : (me.pid in r.guesses ? (myRight ? 'You got it!' : 'Not this time') : 'The reveal');
    return '<div class="center" style="display:flex;flex-direction:column;align-items:center;gap:8px"><div class="res-art" id="resArt">' + ((me.pid === sub ? anyRight : myRight) ? ART.match : ART.miss) + '</div><h2 id="resHead">' + esc(head) + '</h2></div>' +
      qCard(p.q, 'The reveal') + '<div class="body"><div class="answer"><small>' + esc(realName(sub)) + (sub === me.pid ? ' (you)' : '') + ' said</small>' + (r.ans == null ? 'No answer in time' : esc(r.ans)) + '</div><div id="guesses" style="display:flex;flex-direction:column;gap:10px"></div>' +
      (ids.length ? '' : '<p class="soft">No guesses came in this time.</p>') +
      (run ? '<p class="small" style="opacity:.75">' + (ids.length ? 'Tap a guess to mark it right or wrong if it was close enough.' : '') + '</p><button class="btn pri" data-a="next">' + (p.turn + 1 >= p.total ? 'Give points and see the winner' : 'Give points, next turn') + '</button>' : '<p class="small" style="opacity:.75">' + esc(realName(sub)) + ' gets to mark close guesses, then starts the next turn.</p>') +
      '</div></div>' +
      '<p class="hint">Each right guess gets 1 point, and ' + esc(realName(sub)) + ' gets 1 point if anyone got it.</p>' +
      '<div class="panel"><h3>Scores so far</h3>' + scoreboard() + '</div>';
  }

  function endPage() {
    const p = S.pub, sorted = sortedScores(), top = p.scores[sorted[0]] || 0, win = sorted.filter(id => (p.scores[id] || 0) === top);
    return '<div class="wait"><div class="res-art" style="width:120px;height:120px">' + (ART.trophy || '') + '</div><p class="soft">' + (win.length > 1 ? 'It\'s a tie!' : 'Winner') + '</p><div class="who">' + win.map(id => esc(realName(id))).join(' &amp; ') + '</div><p class="soft">' + top + ' point' + (top === 1 ? '' : 's') + '</p></div>' +
      '<div class="panel"><h3>Final scores</h3>' + scoreboard() + '</div>' +
      (isHost() ? '<button class="btn pri" data-a="again">Play again</button>' : '<p class="hint">' + esc(realName(p.host)) + ' can start another game.</p>') +
      '<button class="btn ghost" data-a="leave">Leave room</button>';
  }

  // Parts that change without a full redraw, so a half-typed answer isn't lost.
  function live() {
    const p = S.pub; if (!p) return;
    const jn = $('#jn'); if (jn) jn.textContent = S.slow ? 'Still connecting. Make sure the host\'s phone has the game open.' : S.joinTries > 3 ? 'Can\'t find that room yet. Check the code with the host.' : 'Hang tight.';
    const lp = $('#lobbyPeople');
    if (lp) lp.innerHTML = Object.entries(p.players).sort((a, b) => a[1].order - b[1].order).map(([id, pl]) => '<div class="person' + (pl.online ? '' : ' off') + '">' + av(id) + '<span class="grow">' + esc(pl.name) + (id === me.pid ? ' (you)' : '') + '</span><span class="tag">' + (id === p.host ? 'Host' : pl.bot ? 'Test bot' : pl.online ? '' : 'Away') + '</span>' + (isHost() && pl.bot ? '<button class="btn x" data-a="rmbot" data-id="' + id + '">Remove</button>' : '') + '</div>').join('') +
      (Object.keys(p.players).length < 2 ? '<p class="small soft">Waiting for at least one more player.</p>' : '');
    const lc = $('#lobbyCats');
    if (lc) lc.innerHTML = CATS.map(c => '<button class="cat" style="' + catStyle(c) + '" data-a="cat" data-cid="' + c.id + '" aria-pressed="' + !!p.settings.on[c.id] + '">' + ic(c.id) + '<b>' + esc(c.name) + '</b><span>' + c.qs.length + ' questions' + (c.id === 'adult' ? ' · off for kids' : '') + '</span></button>').join('');
    const lt = $('#lobbyTurns');
    if (lt) lt.innerHTML = [1, 2, 3, 5].map(n => '<button class="btn" data-a="turns" data-n="' + n + '" aria-pressed="' + (p.settings.turns === n) + '">' + n + '</button>').join('');
    const ltm = $('#lobbyTimer');
    if (ltm) { const tv = p.settings.timer == null ? 10 : p.settings.timer; ltm.innerHTML = [[10, '10 sec'], [20, '20 sec'], [0, 'Off']].map(([n, t]) => '<button class="btn" data-a="timer" data-n="' + n + '" aria-pressed="' + (tv === n) + '">' + t + '</button>').join(''); }
    const sb = $('#startBtn'); if (sb) sb.disabled = Object.keys(p.players).length < 2;
    const lk = $('#locks');
    if (lk && p.phase === 'q') {
      lk.innerHTML = p.order.filter(id => p.players[id] && (p.players[id].online || p.done.includes(id))).map(id => '<span class="lk' + (p.done.includes(id) ? ' done' : '') + '">' + av(id) + esc(nameOf(id)) + (id === p.sub ? ' (answer)' : '') + '</span>').join('');
      const rn = $('#revealNow'); if (rn) rn.disabled = !p.done.includes(p.sub);
    }
    const g = $('#guesses');
    if (g && p.phase === 'reveal') {
      const r = p.res, run = canRun(), ids = p.order.filter(id => id !== p.sub && id in r.guesses);
      const fresh = !g.dataset.k || g.dataset.k !== String(p.turn);
      g.dataset.k = p.turn;
      g.innerHTML = ids.map((id, i) => '<button class="btn guess ' + (r.right[id] ? 'yes' : 'no') + '" style="--i:' + (fresh ? i : 0) + (fresh ? '' : ';animation:none') + '" data-a="toggle" data-id="' + id + '"' + (run ? '' : ' disabled') + '><span><small>' + esc(nameOf(id)) + ' guessed</small>' + esc(r.guesses[id]) + '</span><span class="mark">' + (r.right[id] ? '✓' : '✗') + '</span></button>').join('');
      const anyRight = ids.some(id => r.right[id]), mine = p.sub === me.pid ? anyRight : !!r.right[me.pid];
      const ra = $('#resArt'); if (ra) ra.innerHTML = mine ? ART.match : ART.miss;
      const rh = $('#resHead'); if (rh) rh.textContent = p.sub === me.pid ? (anyRight ? 'They know you!' : 'Nobody got you!') : (me.pid in r.guesses ? (r.right[me.pid] ? 'You got it!' : 'Not this time') : 'The reveal');
    }
  }

  // ---------- actions ----------
  function begin(asHost) {
    const nm = $('#nm'); const name = (nm ? nm.value : me.name).trim().slice(0, 20);
    if (!name) { toast('Type your name first.'); if (nm) nm.focus(); return false; }
    me.name = name; ls.set('gma_me', me);
    return true;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    const p = S.pub, a = b.dataset.a;
    switch (a) {
      case 'create': if (begin()) { history.replaceState(null, '', location.pathname); startHost(rid(4), false); } break;
      case 'join': {
        if (!begin()) return;
        const code = (b.dataset.code || ($('#cd') && $('#cd').value) || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        if (code.length !== 4) { toast('Room codes are 4 letters.'); return; }
        history.replaceState(null, '', location.pathname + '?room=' + code);
        startGuest(code); break;
      }
      case 'leave': leaveRoom(); break;
      case 'install': installHelp(); break;
      case 'invite': {
        const url = inviteUrl();
        if (navigator.share) navigator.share({ title: 'Guess My Answer', text: 'Join my Guess My Answer game, room ' + S.code, url }).catch(() => { });
        else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Link copied. Paste it in a text.'), () => toast(url));
        else toast(url);
        break;
      }
      case 'addbot': send({ t: 'addbot' }); break;
      case 'rmbot': send({ t: 'rmbot', id: b.dataset.id }); break;
      case 'cat': send({ t: 'settings', cat: b.dataset.cid }); break;
      case 'turns': send({ t: 'settings', turns: +b.dataset.n }); break;
      case 'timer': send({ t: 'settings', timer: +b.dataset.n }); break;
      case 'start': send({ t: 'start' }); break;
      case 'pick': send({ t: 'pick', cid: b.dataset.cid }); break;
      case 'hostpick': hostPickMenu(); break;
      case 'opt': S.choice = p.q.o[+b.dataset.i]; document.querySelectorAll('.opt').forEach(x => x.setAttribute('aria-pressed', x === b)); { const l = $('#lockb'); if (l) l.disabled = false; } break;
      case 'lock': {
        const v = p.q.o ? S.choice : S.draft.trim();
        if (v == null || v === '') return;
        if (send({ t: 'answer', key: p.q.key, v })) { S.sentKey = p.q.key; S.sentAt = Date.now(); S.locked = v; render(); }
        break;
      }
      case 'change': if (send({ t: 'unanswer' })) { S.sentKey = null; S.lastKey = null; render(); } break;
      case 'reveal': send({ t: 'reveal' }); break;
      case 'newq': send({ t: 'newq' }); break;
      case 'backpick': send({ t: 'backpick' }); break;
      case 'toggle': send({ t: 'toggle', id: b.dataset.id }); break;
      case 'next': send({ t: 'next' }); break;
      case 'menu': hostMenu(); break;
      case 'again': send({ t: 'again' }); break;
    }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'ans') { S.draft = e.target.value; const l = $('#lockb'); if (l) l.disabled = !S.draft.trim(); }
    if (e.target.id === 'nm') { me.name = e.target.value.trim().slice(0, 20); ls.set('gma_me', me); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'ans') { e.preventDefault(); const l = $('#lockb'); if (l && !l.disabled) l.click(); }
    if (e.target.id === 'cd') { e.preventDefault(); $('[data-a=join]').click(); }
    if (e.target.id === 'nm' && !S.role) { e.preventDefault(); const j = $('[data-a=join][data-code]'); (j || $('[data-a=create]')).click(); }
  });

  function modal(html, onPick) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card">' + html + '</div>';
    m.addEventListener('click', e => { const g = e.target.closest('[data-g]'); if (!g && e.target !== m) return; m.remove(); if (g && onPick) onPick(g.dataset.g); });
    document.body.appendChild(m);
  }
  function hostMenu() {
    const q = S.pub.phase === 'q' && !amSub();
    modal('<h3>Host menu</h3><p class="small">Use these if someone stepped away or you want to wrap up.</p>' +
      (q ? '<button class="btn" data-g="newq">Give ' + esc(realName(S.pub.sub)) + ' a new question</button><button class="btn" data-g="backpick">Let ' + esc(realName(S.pub.sub)) + ' pick another category</button>' : '') +
      '<button class="btn" data-g="skip">Skip ' + esc(realName(S.pub.sub)) + '\'s turn</button><button class="btn" data-g="end">End the game now</button><button class="btn" data-g="leave">Leave and close the room</button><button class="btn pri" data-g="x">Back to the game</button>',
      g => { if (g === 'newq') send({ t: 'newq' }); if (g === 'backpick') send({ t: 'backpick' }); if (g === 'skip') send({ t: 'skipturn' }); if (g === 'end') send({ t: 'endgame' }); if (g === 'leave') leaveRoom(); });
  }
  function hostPickMenu() {
    const p = S.pub;
    modal('<h3>Pick for ' + esc(realName(p.sub)) + '</h3><p class="small">Handy if their phone is acting up.</p>' + CATS.filter(c => p.settings.on[c.id]).map(c => '<button class="btn" data-g="' + c.id + '">' + esc(c.name) + '</button>').join('') + '<button class="btn" data-g="x">Cancel</button>',
      g => { if (g !== 'x') send({ t: 'pick', cid: g }); });
  }
  function installHelp() {
    modal('<h3>Add it to your Home Screen</h3><ol style="padding-left:20px;margin:0">' +
      '<li>Tap the <b>Share</b> button (the square with an arrow, at the top in Chrome or the bottom in Safari).</li>' +
      '<li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. It opens full screen like any other app.</li></ol>' +
      '<button class="btn pri" data-g="x">Got it</button>');
  }

  // ---------- boot ----------
  if (typeof Peer !== 'function') { $('#app').innerHTML = '<div class="panel">The game didn\'t load all the way. Refresh the page to try again.</div>'; return; }
  const sess = ls.get('gma_session', null);
  const urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (sess && sess.code && (!urlRoom || urlRoom === sess.code) && me.name) {
    if (sess.role === 'host') startHost(sess.code, true); else startGuest(sess.code);
  } else render();
  status();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  window.__gma = { S, get H() { return H; }, me };
})();
