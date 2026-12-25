// Read My Mind: a couples guessing game where every player uses their own phone.
// The room's host phone holds the game and sends the public state to every other phone over PeerJS.
// Answers stay on the host until the reveal, so nobody's phone shows them early.
(function () {
  'use strict';
  const PFX = 'readmymind-v1-';
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { } }
  };
  const rid = n => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const COLORS = ['#c81d5d', '#7b3fe4', '#1b8a6b', '#e2711d', '#2667c9', '#b5179e', '#8a5a00', '#0f7c99'];
  const A = window.ART || {};
  const art = (k, size, cls) => A[k] ? '<div class="art ' + (cls || '') + '" style="width:' + size + 'px;height:' + size + 'px">' + A[k] + '</div>' : '';
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const LV = Object.fromEntries(window.LEVELS.map(l => [l[0], l]));
  const LV_ORDER = window.LEVELS.map(l => l[0]);
  const BANK = window.QUESTIONS.map((q, i) => ({ id: 'b' + i, t: q[1], o: q[2] ? q[2].split('|') : null, l: window.CAT_LEVEL[q[0]] }));

  // ---------- this phone ----------
  const me = ls.get('rmm_me', null) || { pid: 'p' + rid(8), name: '' };
  ls.set('rmm_me', me);
  const S = { role: null, code: null, pub: null, conn: 'idle', draft: '', pick: null, sentKey: null, lastKey: null, gateOk: ls.get('rmm_adult', false), joinTries: 0 };
  let peer = null, hubConn = null, retryT = null;

  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); };
  const hubId = code => PFX + code.toLowerCase();
  const inviteUrl = () => location.origin + location.pathname + '?room=' + S.code;

  // ---------- host: the game itself ----------
  let H = null; const conns = new Map();
  const freshHost = code => ({ code, phase: 'lobby', seq: 0, players: {}, settings: { lv: { easy: true, play: true, spicy: false, deep: true }, ramp: true, per: 5, mix: true, timer: 10 }, custom: [], deck: [], round: 0, answers: {}, log: [] });
  const saveHost = () => { if (H) ls.set('rmm_host_' + H.code, H); };

  function couplesOf(st) {
    const out = [];
    for (const [id, p] of Object.entries(st.players)) {
      const q = p.partner && st.players[p.partner];
      if (q && q.partner === id && p.order < q.order) out.push([id, p.partner]);
    }
    return out.sort((a, b) => st.players[a[0]].order - st.players[b[0]].order);
  }
  const subjectOf = (c, round) => round % 2 === 0 ? c : [c[1], c[0]];
  const ckey = c => [c[0], c[1]].sort().join('|');
  // Who answers and who guesses this round. Normal rounds: each couple's subject and their spouse.
  // Mixed-couples bonus rounds: each subject is guessed by a spouse from another couple.
  // Each bonus round (q.bn = 0, 1, 2…) switches which partner answers and moves the guessing on to the next couple over,
  // so over a game everyone guesses for every other couple, not always the same one.
  function pairsFor(st, round, q) {
    const bonus = !!(q && q.bonus), bn = (q && q.bn) || 0;
    const cs = couplesOf(st).map(c => subjectOf(c, bonus ? bn : round));
    if (!bonus || cs.length < 2) return cs.map(([a, b]) => ({ a, b }));
    const off = 1 + (Math.floor(bn / 2) % (cs.length - 1));
    return cs.map(([a], i) => ({ a, b: cs[(i + off) % cs.length][1] }));
  }
  const spouseOf = (st, id) => { const p = st.players[id]; return p && p.partner; };

  function buildDeck() {
    const used = new Set(ls.get('rmm_used', []));
    const total = H.settings.per * 2;
    const levels = LV_ORDER.filter(l => H.settings.lv[l]);
    const pools = {};
    for (const l of levels) {
      const all = shuffle(BANK.filter(q => q.l === l));
      pools[l] = [...all.filter(q => !used.has(q.id)), ...all.filter(q => used.has(q.id))];
    }
    const custom = shuffle(H.custom.map(c => ({ id: c.id, t: c.t, o: c.o, l: 'yours' })));
    let deck = [];
    const nCustom = Math.min(custom.length, Math.ceil(total / 3));
    const rest = total - nCustom;
    if (levels.length) {
      const per = levels.map((l, i) => Math.floor(rest / levels.length) + (i < rest % levels.length ? 1 : 0));
      levels.forEach((l, i) => { deck.push(...pools[l].slice(0, per[i])); });
    }
    const cu = custom.slice(0, nCustom);
    if (H.settings.ramp) { cu.forEach(c => deck.splice(Math.floor(Math.random() * (deck.length + 1)), 0, c)); }
    else { deck = shuffle([...deck, ...cu]); }
    deck = deck.slice(0, total);
    if (H.settings.mix && couplesOf(H).length >= 2 && total >= 4) {
      const inDeck = new Set(deck.map(q => q.id));
      const lv = LV_ORDER.filter(l => H.settings.lv[l]);
      const pool = shuffle(BANK.filter(q => (lv.length ? lv : ['easy', 'play']).includes(q.l) && !inDeck.has(q.id)));
      const bonus = [...pool.filter(q => !used.has(q.id)), ...pool.filter(q => used.has(q.id))].slice(0, Math.floor(total / 4)).map((q, k) => Object.assign({}, q, { bonus: true, bn: k }));
      const out = [];
      deck.forEach((q, i) => { out.push(q); if ((i + 1) % 4 === 0 && bonus.length) out.push(bonus.shift()); });
      deck = out;
    }
    H.deck = deck;
  }
  function markUsed(q) { if (!q || q.l === 'yours') return; const u = ls.get('rmm_used', []); if (!u.includes(q.id)) { u.push(q.id); ls.set('rmm_used', u.slice(-400)); } }

  const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]/g, ' ').replace(/\b(the|a|an|my|our)\b/g, ' ').replace(/\s+/g, ' ').trim();
  function autoMatch(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    if (x.replace(/ /g, '') === y.replace(/ /g, '')) return 1;
    if (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))) return 1;
    return 0;
  }

  function activeIds() { return couplesOf(H).flat(); }
  function doReveal() {
    const q = H.deck[H.round];
    const mult = q.bonus ? 2 : 1;
    const res = pairsFor(H, H.round, q).map(({ a, b }) => {
      const ans = H.answers[a], guess = H.answers[b];
      let pts = 0;
      if (ans != null && guess != null && ans !== '__skip' && guess !== '__skip') pts = (q.o ? (ans === guess ? 1 : 0) : autoMatch(ans, guess)) * mult;
      return { a, b, ans: ans == null ? null : ans, guess: guess == null ? null : guess, pts, typed: !q.o, mult, bonus: !!q.bonus };
    });
    H.log[H.round] = { q, res };
    H.phase = 'reveal';
    markUsed(q);
  }

  // Question timer: the host keeps the clock and reveals when it runs out (with a moment for last answers to arrive).
  let clockT = null;
  const timerSecs = () => (H && H.settings && H.settings.timer != null ? H.settings.timer : 10);
  function startClock() { H.qEnd = H.phase === 'q' && timerSecs() ? Date.now() + timerSecs() * 1000 : null; }
  function armClock() {
    clearTimeout(clockT);
    if (!H || H.phase !== 'q' || !H.qEnd) return;
    const round = H.round, key = H.qEnd;
    clockT = setTimeout(() => { if (H && H.phase === 'q' && H.round === round && H.qEnd === key) { doReveal(); hostPublish(); } }, Math.max(0, H.qEnd - Date.now()) + 1500);
  }

  function hostHandle(pid, m) {
    if (!H || !m || typeof m !== 'object') return;
    const isHost = pid === me.pid;
    const P = H.players;
    switch (m.t) {
      case 'hello': {
        const name = String(m.name || 'Player').slice(0, 20).trim() || 'Player';
        if (!P[pid]) P[pid] = { name, partner: null, order: H.seq++, online: true };
        else { P[pid].name = name; P[pid].online = true; }
        // two people in the room: pair them up so a couple can start right away
        const ids = Object.keys(P);
        if (H.phase === 'lobby' && ids.length === 2 && !P[ids[0]].partner && !P[ids[1]].partner) { P[ids[0]].partner = ids[1]; P[ids[1]].partner = ids[0]; }
        break;
      }
      case 'pair': {
        if (H.phase !== 'lobby' || !P[pid]) break;
        const to = m.to && P[m.to] && m.to !== pid ? m.to : null;
        const unpair = id => { const o = P[id] && P[id].partner; if (o && P[o] && P[o].partner === id) P[o].partner = null; if (P[id]) P[id].partner = null; };
        unpair(pid); if (to) { unpair(to); P[pid].partner = to; P[to].partner = pid; }
        break;
      }
      case 'addbot': {
        if (!isHost || H.phase !== 'lobby') break;
        if (m.kind === 'couple') { const x = addBot(null); addBot(x); }
        else { const lone = Object.keys(P).find(id => !P[id].bot && !P[id].partner && id === me.pid) || Object.keys(P).find(id => !P[id].bot && !P[id].partner); addBot(lone || null); }
        break;
      }
      case 'kick': {
        if (!isHost || H.phase !== 'lobby' || !P[m.id] || !P[m.id].bot) break;
        const o = P[m.id].partner; if (o && P[o]) P[o].partner = null; delete P[m.id];
        break;
      }
      case 'leave': { if (P[pid] && H.phase === 'lobby' && !isHost) { const o = P[pid].partner; if (o && P[o]) P[o].partner = null; delete P[pid]; } break; }
      case 'settings': {
        if (!isHost || H.phase !== 'lobby') break;
        const s = m.s || {};
        if (s.lv) for (const k of LV_ORDER) if (k in s.lv) H.settings.lv[k] = !!s.lv[k];
        if ('ramp' in s) H.settings.ramp = !!s.ramp;
        if ('mix' in s) H.settings.mix = !!s.mix;
        if ([3, 5, 8, 10].includes(s.per)) H.settings.per = s.per;
        if ([0, 10, 20].includes(s.timer)) H.settings.timer = s.timer;
        break;
      }
      case 'addq': {
        if (!isHost) break;
        const t = String(m.q || '').trim().slice(0, 160); if (!t) break;
        const o = String(m.o || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 6);
        H.custom.push({ id: 'c' + rid(6), t, o: o.length >= 2 ? o : null });
        ls.set('rmm_custom', H.custom);
        break;
      }
      case 'delq': { if (!isHost) break; H.custom = H.custom.filter(c => c.id !== m.id); ls.set('rmm_custom', H.custom); break; }
      case 'start': {
        if (!isHost || H.phase !== 'lobby') break;
        if (!couplesOf(H).length) { toast('Pick who is married to who first.'); return; }
        if (!LV_ORDER.some(l => H.settings.lv[l]) && !H.custom.length) { toast('Turn on at least one level.'); return; }
        buildDeck(); H.round = 0; H.answers = {}; H.log = []; H.phase = 'q'; startClock();
        break;
      }
      case 'answer': {
        if (H.phase !== 'q' || m.round !== H.round || !activeIds().includes(pid)) break;
        const q = H.deck[H.round];
        let v = m.v;
        if (v === '__skip') { }
        else if (q.o) { v = Number.isInteger(v) && v >= 0 && v < q.o.length ? v : null; }
        else { v = String(v || '').trim().slice(0, 120) || null; }
        if (v == null) break;
        H.answers[pid] = v;
        if (activeIds().every(id => id in H.answers)) doReveal();
        break;
      }
      case 'unanswer': { if (H.phase === 'q' && m.round === H.round) delete H.answers[pid]; break; }
      case 'reveal': { if (isHost && H.phase === 'q') doReveal(); break; }
      case 'skip': {
        if (!isHost || H.phase !== 'q') break;
        const cur = H.deck[H.round];
        const pool = shuffle(BANK.filter(q => q.l === cur.l && !H.deck.some(d => d.id === q.id)));
        const used = new Set(ls.get('rmm_used', []));
        let next = pool.find(q => !used.has(q.id)) || pool[0];
        if (next && cur.bonus) next = Object.assign({}, next, { bonus: true, bn: cur.bn || 0 });
        if (next) { markUsed(cur); H.deck[H.round] = next; H.answers = {}; startClock(); } else toast('No more questions at this level.');
        break;
      }
      case 'verdict': {
        const L = H.log[H.round];
        if (H.phase !== 'reveal' || !L || m.round !== H.round) break;
        const r = L.res.find(x => x.a === pid || (isHost && x.a === m.a));
        if (r && r.typed && [0, 0.5, 1].includes(m.pts) && (r.a === pid || isHost)) r.pts = m.pts * (r.mult || 1);
        break;
      }
      case 'next': {
        if (!isHost || H.phase !== 'reveal') break;
        H.round++; H.answers = {};
        H.phase = H.round >= H.deck.length ? 'end' : 'q';
        startClock();
        break;
      }
      case 'endgame': { if (!isHost || (H.phase !== 'q' && H.phase !== 'reveal')) break; if (H.phase === 'q') H.deck = H.deck.slice(0, H.round); else H.deck = H.deck.slice(0, H.round + 1); H.phase = 'end'; break; }
      case 'again': { if (!isHost) break; H.phase = 'lobby'; H.log = []; H.deck = []; H.round = 0; H.answers = {}; break; }
      default: return;
    }
    hostPublish();
  }

  function scoresOf(st) {
    const out = {};
    for (const c of couplesOf(st)) out[ckey(c)] = { c, pts: 0, sync: 0, n: 0, bonus: 0, by: { [c[0]]: 0, [c[1]]: 0 }, cnt: { [c[0]]: 0, [c[1]]: 0 } };
    st.log.forEach(L => {
      if (!L) return;
      for (const r of L.res) {
        const sp = spouseOf(st, r.b); if (!sp) continue;
        const o = out[ckey([r.b, sp])]; if (!o) continue;
        o.pts += r.pts;
        if (r.bonus) o.bonus += r.pts; else { o.sync += r.pts; o.n += 1; o.by[r.b] = (o.by[r.b] || 0) + r.pts; o.cnt[r.b] = (o.cnt[r.b] || 0) + 1; }
      }
    });
    return Object.values(out);
  }

  function publicState() {
    const q = (H.phase === 'q' || H.phase === 'reveal') ? H.deck[H.round] : null;
    return {
      code: H.code, phase: H.phase, players: H.players, settings: H.settings,
      custom: H.custom.map(c => ({ id: c.id, t: c.t, o: c.o })),
      round: H.round, total: H.deck.length || H.settings.per * 2,
      q: q ? { t: q.t, o: q.o, l: q.l, bonus: !!q.bonus, bn: q.bn || 0 } : null,
      done: Object.keys(H.answers),
      left: H.phase === 'q' && H.qEnd ? Math.max(0, H.qEnd - Date.now()) : null,
      log: H.phase === 'end' ? H.log : [],
      res: H.phase === 'reveal' ? H.log[H.round] : null,
      scores: scoresOf(H)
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
    S.role = 'host'; S.code = code; ls.set('rmm_session', { code, role: 'host' });
    H = (resume && ls.get('rmm_host_' + code, null)) || freshHost(code);
    if (!H.custom || !H.custom.length) H.custom = ls.get('rmm_custom', []);
    for (const p of Object.values(H.players)) p.online = !!p.bot;
    if (H.settings.timer == null) H.settings.timer = 10;
    if (H.phase === 'q') startClock();
    hostHandle(me.pid, { t: 'hello', name: me.name });
    let tries = 0;
    const open = () => {
      S.conn = 'wait'; status();
      peer = new Peer(hubId(code), { debug: 0 });
      peer.on('open', () => { tries = 0; S.conn = 'ok'; status();  });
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
        const gone = () => { if (c._pid && conns.get(c._pid) === c) { conns.delete(c._pid); if (H.players[c._pid]) { H.players[c._pid].online = false; hostPublish(); } } };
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


  // ---------- bots, so one phone can test the whole game ----------
  const BOT_NAMES = ['Robo Rita', 'Robo Rick', 'Beep Bonnie', 'Bolt Benny', 'Gizmo Gina', 'Sprocket Sam', 'Widget Wendy', 'Turbo Ted'];
  const BOT_WORDS = ['Pizza', 'Tacos', 'The beach', 'Blue', 'Netflix', 'Coffee', 'Sleeping in', 'Disney World', 'Pancakes', 'Football', 'Chocolate', 'A road trip'];
  const botTimers = {};
  function botTick() {
    if (!H || H.phase !== 'q') return;
    const q = H.deck[H.round]; if (!q) return;
    for (const { a, b } of pairsFor(H, H.round, q)) for (const id of [a, b]) {
      const p = H.players[id]; if (!p || !p.bot || id in H.answers) continue;
      if (id === b && !(a in H.answers) && !timerSecs()) continue; // wait for the person they're guessing about (no wait when the clock is running)
      const key = id + '|' + H.round + '|' + q.t; if (botTimers[key]) continue;
      botTimers[key] = setTimeout(() => {
        if (!H || H.phase !== 'q' || H.deck[H.round] !== q || id in H.answers) return;
        let v;
        const subjAns = H.answers[a];
        if (id === b && subjAns != null && subjAns !== '__skip' && Math.random() < 0.55) v = subjAns; // a lucky guess
        else v = q.o ? Math.floor(Math.random() * q.o.length) : BOT_WORDS[Math.floor(Math.random() * BOT_WORDS.length)];
        hostHandle(id, { t: 'answer', round: H.round, v });
      }, (id === b ? 900 : 600) + Math.random() * 1000);
    }
  }
  function addBot(partnerOf) {
    const used = new Set(Object.values(H.players).map(p => p.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || 'Bot ' + (H.seq + 1);
    const id = 'bot' + rid(6);
    H.players[id] = { name, partner: null, order: H.seq++, online: true, bot: true };
    if (partnerOf && H.players[partnerOf] && !H.players[partnerOf].partner) { H.players[id].partner = partnerOf; H.players[partnerOf].partner = id; }
    return id;
  }

  // ---------- guest ----------
  function startGuest(code) {
    S.role = 'guest'; S.code = code; S.joinTries = 0; ls.set('rmm_session', { code, role: 'guest' });
    S.conn = 'wait'; status(); render();
    peer = new Peer({ debug: 0 });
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
    peer = null; hubConn = null; conns.clear(); H = null;
    ls.del('rmm_session'); S.role = null; S.code = null; S.pub = null; S.conn = 'idle'; S.lastKey = null;
    history.replaceState(null, '', location.pathname);
    status(); render();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !peer) return;
    try { if (peer.disconnected && !peer.destroyed) peer.reconnect(); } catch (e) { }
    if (S.role === 'guest' && !(hubConn && hubConn.open)) connectHub();
  });

  // ---------- view ----------
  function status(text) {
    const el = $('#st'); if (!el) return;
    if (!S.role) { el.innerHTML = ''; return; }
    const cls = S.conn === 'ok' ? 'ok' : S.conn === 'bad' ? 'bad' : '';
    const t = text || (S.conn === 'ok' ? 'Room ' + S.code : S.conn === 'bad' ? 'Not connected' : 'Connecting…');
    el.innerHTML = '<span class="dot ' + cls + '"></span>' + esc(t);
  }
  const P = () => (S.pub && S.pub.players) || {};
  const nameOf = id => (P()[id] && P()[id].name) || 'Someone';
  const colorOf = id => COLORS[((P()[id] && P()[id].order) || 0) % COLORS.length];
  const av = id => '<span class="av" style="background:' + colorOf(id) + (P()[id] && P()[id].bot ? ';border-radius:10px' : '') + '">' + esc(nameOf(id).slice(0, 1).toUpperCase()) + '</span>';
  const fill = (t, a, b) => esc(t).replace(/\{A\}/g, esc(nameOf(a))).replace(/\{B\}/g, esc(nameOf(b)));
  const fmt = n => (n % 1 ? (Math.floor(n) ? Math.floor(n) : '') + '½' : String(n));
  const myPair = () => { const p = S.pub; if (!p || !p.q) return null; return pairsFor(p, p.round, p.q).find(x => x.a === me.pid || x.b === me.pid) || null; };
  const myCouple = () => { const pub = S.pub; if (!pub) return null; return couplesOf(pub).find(c => c.includes(me.pid)) || null; };

  function viewKey() {
    const p = S.pub;
    if (!S.role) return 'home';
    if (!p) return 'joining';
    if (p.phase === 'lobby') return 'lobby';
    if (p.phase === 'q') { const pr = myPair(); const sub = pr ? pr.a === me.pid : 'w'; const gate = p.q.l === 'spicy' && !S.gateOk; return ['q', p.round, p.q.t, sub, S.sentKey === qKey() || p.done.includes(me.pid), gate].join('|'); }
    if (p.phase === 'reveal') return 'reveal|' + p.round;
    return 'end';
  }
  const qKey = () => S.pub ? S.pub.round + '|' + (S.pub.q && S.pub.q.t) : '';

  // ---------- question timer on this phone ----------
  function setDeadline() { const p = S.pub; S.deadline = p && p.phase === 'q' && p.left != null ? Date.now() + p.left : null; }
  function tickTimer() {
    const el = $('#lv-timer'); const p = S.pub;
    if (!el || !p || p.phase !== 'q' || S.deadline == null) { if (el) el.innerHTML = ''; return; }
    const ms = Math.max(0, S.deadline - Date.now()), total = (p.settings.timer || 10) * 1000, secs = Math.ceil(ms / 1000);
    el.className = 'timer' + (secs <= 3 ? ' low' : '');
    el.innerHTML = '<span class="tb"><i style="width:' + Math.min(100, ms / total * 100) + '%"></i></span><b>' + (ms > 0 ? secs + 's' : 'Time!') + '</b>';
    if (ms <= 0 && S.autoKey !== qKey()) {
      S.autoKey = qKey();
      const sent = S.sentKey === qKey() || p.done.includes(me.pid);
      if (!sent && myPair() && !(p.q.l === 'spicy' && !S.gateOk)) {
        const v = p.q.o ? S.pick : S.draft.trim();
        if (v != null && v !== '' && send({ t: 'answer', round: p.round, v })) { S.sentKey = qKey(); render(); }
      }
    }
  }
  setInterval(tickTimer, 200);

  function render() {
    const app = $('#app'); if (!app) return;
    if (S.pub && S.pub.phase === 'q' && S.curQ !== qKey()) { S.curQ = qKey(); S.draft = ''; S.pick = null; S.sentKey = null; }
    const k = viewKey();
    if (k !== S.lastKey) { S.lastKey = k; if (k.startsWith('reveal')) S.anim = null; app.innerHTML = page(k); app.firstElementChild && app.firstElementChild.classList.add('pop'); window.scrollTo(0, 0); }
    live();
  }

  function page(k) {
    if (k === 'home') return homePage();
    if (k === 'joining') return '<div class="card"><h2>Joining room ' + esc(S.code) + '…</h2><p class="small" id="jn">Hang tight.</p><button class="ghost btn" data-a="leave">Cancel</button></div>';
    if (k === 'lobby') return lobbyPage();
    if (k.startsWith('q|')) return qPage();
    if (k.startsWith('reveal')) return revealPage();
    return endPage();
  }

  function homePage() {
    const qs = new URLSearchParams(location.search);
    const code = (qs.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    return '<nav class="gsw" aria-label="Pick a game"><span aria-current="page">Read My Mind<small>Couples</small></span><a href="fun/">Guess My Answer<small>Family and friends</small></a></nav>' +
      '<div class="hero"><svg viewBox="0 0 240 150" aria-hidden="true">' +
      '<g><rect x="18" y="20" width="96" height="62" rx="22" fill="#ffc93c"/><path d="M42 82 l-8 22 24-22z" fill="#ffc93c"/><text x="66" y="61" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="34" fill="#2a0b17">?</text></g>' +
      '<g><rect x="126" y="44" width="96" height="62" rx="22" fill="#fff"/><path d="M196 106 l10 22-26-22z" fill="#fff"/><path d="M174 92c-10-7-15-12-15-18a7 7 0 0 1 15-2.6 7 7 0 0 1 15 2.6c0 6-5 11-15 18z" fill="#c81d5d"/></g>' +
      '</svg><h2>How well do you know each other?</h2><p>Same question on every phone. One of you answers, your spouse guesses.</p></div>' +
      '<div class="card"><label for="nm">Your name</label><input id="nm" type="text" maxlength="20" autocomplete="given-name" value="' + esc(me.name) + '" placeholder="First name">' +
      '<div class="gap"></div>' +
      (code ? '' : '<button class="btn pri" data-a="create">Create a room</button><div class="or">or join one</div>') +
      '<label for="cd">Room code</label><div class="row"><input id="cd" type="text" maxlength="4" autocapitalize="characters" autocomplete="off" value="' + esc(code) + '" placeholder="ABCD" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="' + (code ? 'pri' : 'hot') + '" data-a="join" style="flex:0 0 auto">Join</button></div>' +
      (code ? '<div class="gap"></div><button class="ghost btn" data-a="create">Create my own room instead</button>' : '') +
      '</div>' + (standalone() ? '' : '<button class="ghost btn" data-a="install" style="color:#fff">Put it on your Home Screen</button>');
  }

  function lobbyPage() {
    const host = S.role === 'host';
    return '<div class="card" style="text-align:center">' + art('lobby', 96, 'mid') + '<div class="small">Room code</div><div class="code">' + esc(S.code) + '</div>' +
      '<div class="row"><button class="hot" data-a="invite">Send invite link</button><button data-a="copycode">Copy code</button></div>' +
      '<p class="small" style="margin:10px 0 0">Everyone opens the link on their own phone and types their name.</p></div>' +
      '<div class="card"><h3 style="margin-bottom:6px">Players</h3><div id="lv-players"></div></div>' +
      (host ? '<div class="card" id="lv-settings"></div>' +
        '<div class="card custom"><h3>Add your own question</h3><p class="small" style="margin:4px 0 10px">Write it as a question for the person answering, like "Favorite thing about our first house?"</p>' +
        '<input id="cq" type="text" maxlength="160" placeholder="Your question"><div class="gap"></div>' +
        '<input id="co" type="text" maxlength="200" placeholder="Choices, split by commas (leave blank to type answers)"><div class="gap"></div>' +
        '<button class="btn" data-a="addq">Add question</button><ul id="lv-custom"></ul></div>' : '<div class="card" id="lv-settings"></div>') +
      '<div id="lv-start"></div>' +
      '<button class="ghost btn" data-a="leave" style="color:#fff">Leave room</button>';
  }

  function qPage() {
    const p = S.pub, q = p.q, pr = myPair();
    const lvName = q.bonus ? 'Bonus: mixed couples, 2 points' : q.l === 'yours' ? 'Your question' : (LV[q.l] ? LV[q.l][1] : '');
    const head = '<div class="prog"><i style="width:' + Math.round(p.round / p.total * 100) + '%"></i></div>';
    const qart = art(q.bonus ? 'bonus' : (A[q.l] ? q.l : 'easy'), 88, 'mid');
    const tag = qart + '<span class="lvtag' + (q.l === 'spicy' || q.bonus ? ' spicy' : '') + '">Question ' + (p.round + 1) + ' of ' + p.total + ' · ' + esc(lvName) + '</span>';
    if (q.l === 'spicy' && !S.gateOk) {
      return head + '<div class="card qcard">' + tag + '<div class="qtext">This one\'s spicy</div><p class="small">Spicy questions are for married adults 18 and older.</p>' +
        '<div class="opts"><button class="btn hot" data-a="adult">I\'m 18 or older, show it</button><button class="btn" data-a="skipme">Skip it for me</button></div></div>' + hostBar();
    }
    if (!pr) return head + '<div class="card qcard">' + tag + '<div class="timer" id="lv-timer"></div><div class="who">You\'re watching this one</div><div class="qtext">' + esc(q.t.replace(/\{A\}/g, 'them').replace(/\{B\}/g, 'their spouse')) + '</div><p class="small">Only married couples answer. Join a couple in the next game.</p><div class="wait" id="lv-wait"></div></div>' + hostBar();
    const a = pr.a, b = spouseOf(p, a), isSub = a === me.pid;
    const sent = S.sentKey === qKey() || p.done.includes(me.pid);
    const who = q.bonus
      ? (isSub ? 'Answer about yourself. This time ' + esc(nameOf(pr.b)) + ' is guessing for you.' : 'Bonus! Guess what ' + esc(nameOf(a)) + ' says. ' + esc(nameOf(a)) + ' is married to ' + esc(nameOf(b)) + '.')
      : (isSub ? 'Answer about yourself. ' + esc(nameOf(b)) + ' is guessing.' : 'Your guess. ' + esc(nameOf(a)) + ' is answering this:');
    let body;
    if (sent) {
      body = art('lock', 72, 'mid') + '<div class="locked">Locked in</div><p class="small" style="text-align:center;margin:0 0 4px">Waiting on everyone else</p><div class="wait" id="lv-wait"></div><div class="gap"></div><button class="ghost btn" data-a="change">Change my answer</button>';
    } else if (q.o) {
      body = '<div class="opts">' + q.o.map((o, i) => '<button class="opt' + (S.pick === i ? ' on' : '') + '" data-a="pick" data-i="' + i + '">' + fill(o, a, b) + '</button>').join('') + '</div>' +
        '<div class="gap"></div><button class="btn pri" data-a="lock" id="lockb"' + (S.pick == null ? ' disabled' : '') + '>Lock it in</button><div class="wait" id="lv-wait"></div>';
    } else {
      body = '<div class="gap"></div><textarea id="ans" maxlength="120" placeholder="' + (isSub ? 'Your answer' : 'Your guess') + '">' + esc(S.draft) + '</textarea>' +
        '<div class="gap"></div><button class="btn pri" data-a="lock" id="lockb"' + (S.draft.trim() ? '' : ' disabled') + '>Lock it in</button><div class="wait" id="lv-wait"></div>';
    }
    return head + '<div class="card qcard">' + tag + '<div class="timer" id="lv-timer"></div><div class="who">' + who + '</div><div class="qtext">' + (isSub ? fill(q.t, a, b) : '“' + fill(q.t, a, b) + '”') + '</div>' + body + '</div>' + hostBar();
  }
  const hostBar = () => (S.role === 'host' ? '<div class="row"><button data-a="skip">New question</button><button data-a="reveal">Reveal now</button></div><div class="gap"></div><button class="ghost btn" data-a="endgame" style="color:#fff">End game now</button>' : '') + '<button class="ghost btn" data-a="leave" style="color:#fff">Leave room</button>';

  const showAns = (q, v, a, b) => v == null ? '<i>No answer</i>' : v === '__skip' ? '<i>Skipped</i>' : q.o ? fill(q.o[v] || '', a, b) : esc(v);
  function revealPage() {
    const p = S.pub;
    return '<div class="prog"><i style="width:' + Math.round((p.round + 1) / p.total * 100) + '%"></i></div>' +
      '<div class="card stage" style="text-align:center"><span class="lvtag' + (p.res && p.res.q.bonus ? ' spicy' : '') + '">Question ' + (p.round + 1) + ' of ' + p.total + (p.res && p.res.q.bonus ? ' · Bonus, 2 points' : '') + '</span>' +
      '<div class="lbl" id="st-intro">The question was…</div><div class="qtext hide" id="st-q" style="font-size:26px"></div><div id="st-blocks"></div>' +
      '<button class="ghost btn" data-a="skipanim" id="st-skip">Skip ahead</button></div>' +
      '<div id="st-after" class="hide"><div class="card board"><h3>Scores</h3><div id="lv-board"></div></div>' +
      (S.role === 'host' ? '<button class="btn pri" data-a="next">' + (p.round + 1 >= p.total ? 'See final scores' : 'Next question') + '</button>' : '<p class="small" style="text-align:center;color:#fff">The host moves to the next question.</p>') + '</div>';
  }
  // The staged reveal: the question, the first answer, a pause, then the guess, couple by couple.
  const sleep = ms => new Promise(r => setTimeout(r, S.anim && S.anim.skip ? 0 : ms));
  function revealOrder(res) { return [...res].sort((x, y) => (y.a === me.pid || y.b === me.pid) - (x.a === me.pid || x.b === me.pid)); }
  function resultPart(r, i, animate) {
    const q = S.pub.res.q, m = r.mult || 1, mineSub = r.a === me.pid;
    const cls = r.pts >= m ? 'hit' : r.pts > 0 ? 'close' : 'miss';
    const tag = r.pts >= m ? 'Got it +' + m : r.pts > 0 ? 'Close +' + fmt(r.pts) : 'Missed';
    const head = r.b === me.pid ? (r.pts >= m ? 'You read their mind!' : r.pts > 0 ? 'So close' : 'Not this time') : (r.pts >= m ? 'They got it!' : r.pts > 0 ? 'So close' : 'Nope!');
    const vd = S.anim && S.anim.done && r.typed && (mineSub || S.role === 'host') && r.ans != null && r.guess != null && r.ans !== '__skip' && r.guess !== '__skip'
      ? '<div class="small" style="margin-top:10px">' + (mineSub ? 'You' : esc(nameOf(r.a))) + ' decide' + (mineSub ? '' : 's') + ': did ' + esc(nameOf(r.b)) + ' get it?</div><div class="vd">' + [[1, 'Got it'], [0.5, 'Close'], [0, 'Nope']].map(([v, t]) => '<button class="' + (r.pts === v * m ? 'on' : '') + '" data-a="verdict" data-v="' + v + '" data-s="' + esc(r.a) + '">' + t + '</button>').join('') + '</div>' : '';
    return '<div class="sans g ' + cls + (animate ? (cls === 'miss' ? ' shake' : ' pop') : '') + '"><small>' + esc(nameOf(r.b)) + ' guessed</small><b>' + showAns(q, r.guess, r.a, r.b) + '</b></div>' +
      '<div class="sres">' + art(cls === 'miss' ? 'miss' : 'match', 64, animate ? 'pop' : '') + '<div><div class="f" style="font-size:22px">' + head + '</div><span class="tag ' + cls + '">' + tag + '</span></div></div>' + vd;
  }
  async function runReveal() {
    const p = S.pub; if (!p || !p.res) return;
    const round = p.round, token = {}; S.anim = { round, token, done: false, skip: false };
    const alive = () => S.anim && S.anim.token === token && S.pub && S.pub.phase === 'reveal' && S.pub.round === round;
    const q = p.res.q, res = revealOrder(p.res.res);
    await sleep(900); if (!alive()) return;
    const qe = $('#st-q'); qe.innerHTML = esc(q.t.replace(/\{A\}/g, 'you').replace(/\{B\}/g, 'your spouse')); qe.classList.remove('hide'); qe.classList.add('pop');
    const box = $('#st-blocks');
    if (q.bonus) { await sleep(700); if (!alive()) return; box.insertAdjacentHTML('beforeend', '<p class="small pop" style="font-weight:800;color:var(--pink);margin:10px 0 0">Bonus round: everyone guessed for someone else\'s spouse.</p>'); }
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      await sleep(i ? 1200 : 1100); if (!alive()) return;
      box.insertAdjacentHTML('beforeend', '<div class="sblock" id="sb-' + i + '"><div class="couple" style="justify-content:center;margin-bottom:8px">' + av(r.a) + av(r.b) + '</div>' +
        '<div class="sans a pop"><small>' + esc(nameOf(r.a)) + ' said</small><b>' + showAns(q, r.ans, r.a, spouseOf(S.pub, r.a)) + '</b></div><div id="sw-' + i + '"></div></div>');
      if (!S.anim.skip) $('#sb-' + i).scrollIntoView({ behavior: 'smooth', block: 'center' });
      await sleep(1300); if (!alive()) return;
      $('#sw-' + i).innerHTML = '<div class="lbl pop">Let\'s see if ' + esc(nameOf(r.b)) + ' got it right<span class="dots"><i>.</i><i>.</i><i>.</i></span></div>';
      await sleep(1700); if (!alive()) return;
      $('#sw-' + i).innerHTML = '<div id="rp-' + i + '">' + resultPart(r, i, !S.anim.skip) + '</div>';
    }
    await sleep(600); if (!alive()) return;
    S.anim.done = true;
    const sk = $('#st-skip'); if (sk) sk.classList.add('hide');
    const af = $('#st-after'); if (af) { af.classList.remove('hide'); af.classList.add('pop'); }
    live();
  }

  const titleFor = pct => pct >= 90 ? 'Basically one brain' : pct >= 75 ? 'Seriously in sync' : pct >= 60 ? 'Pretty dialed in' : pct >= 40 ? 'Still full of surprises' : 'Time for a date night';
  function endPage() {
    const p = S.pub, sc = [...p.scores].sort((x, y) => y.pts - x.pts);
    const mine = sc.find(s => s.c.includes(me.pid)) || sc[0];
    let top = '';
    if (mine) {
      const pct = mine.n ? Math.round(mine.sync / mine.n * 100) : 0;
      top = '<div class="card" style="text-align:center">' + art('trophy', 120, 'mid') + '<div class="small">' + esc(nameOf(mine.c[0])) + ' and ' + esc(nameOf(mine.c[1])) + '</div><div class="big">' + pct + '%</div><div class="title">' + titleFor(pct) + '</div>' +
        '<p class="small" style="margin:4px 0 0">' + mine.c.map(id => esc(nameOf(id)) + ' guessed ' + fmt(mine.by[id] || 0) + ' of ' + ((mine.cnt && mine.cnt[id]) || 0)).join(' · ') + (mine.bonus ? '<br>Bonus rounds: +' + fmt(mine.bonus) + ' points' : '') + '</p></div>';
    }
    const board = sc.length > 1 ? '<div class="card board"><h3>Final standings</h3>' + boardHtml(sc) + '</div>' : '';
    return top + board + '<div class="card"><h3 style="margin-bottom:8px">The ones you missed</h3><div id="lv-miss"></div></div>' +
      (S.role === 'host' ? '<button class="btn pri" data-a="again">Play again</button><div class="gap"></div>' : '<p class="small" style="text-align:center;color:#fff">The host can start another game.</p>') +
      '<button class="ghost btn" data-a="leave" style="color:#fff">Leave room</button>';
  }
  function boardHtml(sc) {
    const max = Math.max(1, ...sc.map(s => s.n));
    return sc.map((s, i) => '<div class="r"><span class="f" style="width:22px">' + (i + 1) + '</span><div class="n"><span class="couple">' + av(s.c[0]) + av(s.c[1]) + ' ' + esc(nameOf(s.c[0])) + ' &amp; ' + esc(nameOf(s.c[1])) + '</span><div class="bar"><i style="width:' + Math.round(s.pts / max * 100) + '%"></i></div></div><span class="pts">' + fmt(s.pts) + '</span></div>').join('');
  }

  function live() {
    const p = S.pub, k = S.lastKey || '';
    if (k === 'joining') { const j = $('#jn'); if (j) j.textContent = S.joinTries > 3 ? 'Can\'t find room ' + S.code + ' yet. Check the code, and make sure the host\'s phone is open to the game.' : S.slow ? 'Found the room, still linking up. If this keeps going, put both phones on the same Wi-Fi.' : 'Hang tight.'; return; }
    if (!p) return;
    if (k === 'lobby') {
      const ids = Object.keys(p.players).sort((x, y) => p.players[x].order - p.players[y].order);
      const others = id => ids.filter(x => x !== id);
      $('#lv-players').innerHTML = ids.map(id => {
        const pl = p.players[id], mine = id === me.pid;
        const sel = mine ? '<select data-a="pair" aria-label="Who is your spouse"><option value="">My spouse is…</option>' + others(id).map(o => '<option value="' + esc(o) + '"' + (pl.partner === o ? ' selected' : '') + '>' + esc(p.players[o].name) + '</option>').join('') + '</select>' : '';
        const sub = pl.partner && p.players[pl.partner] ? 'Married to ' + esc(p.players[pl.partner].name) : 'Not paired yet';
        return '<div class="pl">' + av(id) + '<div class="nm">' + esc(pl.name) + (mine ? ' (you)' : '') + (id === hostPid() ? ' · host' : '') + (pl.online ? '' : ' · offline') + '<small>' + (pl.bot ? 'Test bot · ' : '') + sub + '</small></div>' + (mine && ids.length > 1 ? '<div style="flex:0 0 46%">' + sel + '</div>' : '') + (pl.bot && S.role === 'host' ? '<button data-a="kick" data-id="' + esc(id) + '" style="min-height:40px;padding:6px 12px;font-size:14px">Remove</button>' : '') + '</div>';
      }).join('') + (ids.length < 2 ? '<p class="small">Waiting for your spouse to join. Send them the invite link.</p>' : '') +
        (S.role === 'host' ? '<div class="small" style="margin:12px 0 6px;font-weight:800">Try it alone</div><div class="row"><button data-a="addbot" data-k="spouse">Add bot spouse</button><button data-a="addbot" data-k="couple">Add bot couple</button></div>' : '');
      const st = p.settings;
      if (S.role === 'host') {
        $('#lv-settings').innerHTML = '<h3>Question levels</h3><p class="small" style="margin:4px 0 10px">Pick any mix.</p><div class="lv">' +
          window.LEVELS.map(l => '<button data-a="lvl" data-l="' + l[0] + '" class="' + (st.lv[l[0]] ? 'on' : '') + '">' + (A[l[0]] ? '<span class="lvart">' + A[l[0]] + '</span>' : '') + '<span style="flex:1"><b>' + esc(l[1]) + '</b><span class="d">' + esc(l[2]) + '</span></span><span class="box">' + (st.lv[l[0]] ? '✓' : '') + '</span></button>').join('') + '</div>' +
          '<div class="gap"></div><label>Order</label><div class="chips"><button class="chip' + (st.ramp ? ' on' : '') + '" data-a="ramp" data-v="1">Start easy, then ramp up</button><button class="chip' + (!st.ramp ? ' on' : '') + '" data-a="ramp" data-v="0">Mix them all</button></div>' +
          (couplesOf(p).length >= 2 ? '<div class="gap"></div><label>Mixed couples bonus</label><div class="chips"><button class="chip' + (st.mix ? ' on' : '') + '" data-a="mix" data-v="1">On: every 4th question you guess for someone else\'s spouse</button><button class="chip' + (!st.mix ? ' on' : '') + '" data-a="mix" data-v="0">Off</button></div>' : '') + '<div class="gap"></div><label>Time per question</label><div class="chips">' + [[10, '10 seconds'], [20, '20 seconds'], [0, 'No timer']].map(([v, t]) => '<button class="chip' + ((st.timer == null ? 10 : st.timer) === v ? ' on' : '') + '" data-a="timer" data-v="' + v + '">' + t + '</button>').join('') + '</div>' + '<div class="gap"></div><label>Questions each</label><div class="chips">' + [3, 5, 8, 10].map(n => '<button class="chip' + (st.per === n ? ' on' : '') + '" data-a="per" data-v="' + n + '">' + n + ' each (' + n * 2 + ' total)</button>').join('') + '</div>';
        $('#lv-custom').innerHTML = p.custom.map(c => '<li><span>' + esc(c.t) + (c.o ? ' <span class="small">(' + esc(c.o.join(', ')) + ')</span>' : '') + '</span><button data-a="delq" data-id="' + esc(c.id) + '">Remove</button></li>').join('');
      } else {
        $('#lv-settings').innerHTML = '<h3>Game</h3><p style="margin:6px 0 0">' + LV_ORDER.filter(l => st.lv[l]).map(l => esc(LV[l][1])).join(', ') + ' · ' + st.per + ' questions each' + (st.ramp ? ' · starts easy' : '') + (st.mix && couplesOf(p).length >= 2 ? ' · mixed couples bonus' : '') + ((st.timer == null ? 10 : st.timer) ? ' · ' + (st.timer == null ? 10 : st.timer) + ' seconds per question' : '') + '</p>' + (st.lv.spicy ? '<p class="small" style="margin:6px 0 0">This room includes Spicy questions for married adults 18 and older. You can skip any of them.</p>' : '');
      }
      const cs = couplesOf(p), unp = ids.filter(id => !cs.flat().includes(id));
      $('#lv-start').innerHTML = S.role === 'host'
        ? '<button class="btn pri" data-a="start"' + (cs.length ? '' : ' disabled') + '>Start game</button><p class="small" style="text-align:center;color:#fff;margin:8px 0 12px">' + (cs.length ? cs.length + (cs.length > 1 ? ' couples' : ' couple') + ' ready' + (unp.length ? '. ' + unp.map(nameOf).map(esc).join(', ') + ' will watch' : '') : 'Pair up at least one couple to start') + '</p>'
        : '<p class="small" style="text-align:center;color:#fff;margin:0 0 12px">Waiting for the host to start.</p>';
    } else if (k.startsWith('q|')) {
      const w = $('#lv-wait');
      if (w) { const act = couplesOf(p).flat(); w.innerHTML = act.map(id => '<span class="' + (p.done.includes(id) ? 'done' : '') + '">' + esc(nameOf(id)) + (p.done.includes(id) ? ' ✓' : '') + '</span>').join(''); }
    } else if (k.startsWith('reveal') && p.res) {
      if (!S.anim || S.anim.round !== p.round || !$('#st-blocks')) { runReveal(); return; }
      if (!S.anim.done) return;
      revealOrder(p.res.res).forEach((r, i) => { const el = $('#rp-' + i); if (el) el.innerHTML = resultPart(r, i, false); });
      $('#lv-board').innerHTML = boardHtml([...p.scores].sort((x, y) => y.pts - x.pts));
    } else if (k === 'end') {
      const c = myCouple();
      const miss = (p.log || []).filter(Boolean).flatMap(L => L.res.filter(r => r.pts < (r.mult || 1) && (!c || c.includes(r.a) || c.includes(r.b))).map(r => ({ q: L.q, r })));
      const m = $('#lv-miss');
      if (m) m.innerHTML = miss.length ? miss.map(({ q, r }) => '<div class="res"><div class="small" style="font-weight:800">' + fill(q.t, r.a, r.b) + '</div><div class="ab" style="margin-top:6px"><div><small>' + esc(nameOf(r.a)) + ' said</small><b>' + showAns(q, r.ans, r.a, r.b) + '</b></div><div><small>' + esc(nameOf(r.b)) + ' guessed</small><b>' + showAns(q, r.guess, r.a, r.b) + '</b></div></div></div>').join('') : '<p style="margin:0">None. Every guess was right.</p>';
    }
  }
  const hostPid = () => { const ps = P(); let best = null; for (const [id, p] of Object.entries(ps)) if (best == null || p.order < ps[best].order) best = id; return best; };

  // ---------- input ----------
  function needName() {
    const n = ($('#nm') && $('#nm').value || '').trim().slice(0, 20);
    if (!n) { toast('Type your name first.'); $('#nm') && $('#nm').focus(); return false; }
    me.name = n; ls.set('rmm_me', me); return true;
  }
  async function shareInvite() {
    const url = inviteUrl(), text = 'Play Read My Mind with me. Room code ' + S.code;
    try { if (navigator.share) { await navigator.share({ title: 'Read My Mind', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    copy(url, 'Invite link copied');
  }
  function copy(t, msg) {
    const done = () => toast(msg);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => toast(t));
    else toast(t);
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
    const a = b.dataset.a, p = S.pub;
    switch (a) {
      case 'create': if (!needName()) return; history.replaceState(null, '', location.pathname); startHost(rid(4), false); break;
      case 'join': {
        if (!needName()) return;
        const code = ($('#cd').value || '').toUpperCase().replace(/[^A-Z]/g, '');
        if (code.length !== 4) { toast('Room codes are 4 letters.'); return; }
        startGuest(code); break;
      }
      case 'leave': leaveRoom(); break;
      case 'invite': shareInvite(); break;
      case 'copycode': copy(S.code, 'Code copied'); break;
      case 'lvl': {
        const l = b.dataset.l, on = !p.settings.lv[l];
        if (l === 'spicy' && on && !S.gateOk) { gate(() => send({ t: 'settings', s: { lv: { spicy: true } } })); return; }
        send({ t: 'settings', s: { lv: { [l]: on } } }); break;
      }
      case 'ramp': send({ t: 'settings', s: { ramp: b.dataset.v === '1' } }); break;
      case 'mix': send({ t: 'settings', s: { mix: b.dataset.v === '1' } }); break;
      case 'per': send({ t: 'settings', s: { per: +b.dataset.v } }); break;
      case 'timer': send({ t: 'settings', s: { timer: +b.dataset.v } }); break;
      case 'addq': {
        const q = $('#cq').value.trim(); if (!q) { toast('Type a question first.'); return; }
        send({ t: 'addq', q, o: $('#co').value }); $('#cq').value = ''; $('#co').value = ''; toast('Question added'); break;
      }
      case 'delq': send({ t: 'delq', id: b.dataset.id }); break;
      case 'addbot': send({ t: 'addbot', kind: b.dataset.k }); break;
      case 'kick': send({ t: 'kick', id: b.dataset.id }); break;
      case 'start': send({ t: 'start' }); break;
      case 'pick': {
        S.pick = +b.dataset.i;
        document.querySelectorAll('.opt').forEach(o => o.classList.toggle('on', +o.dataset.i === S.pick));
        const l = $('#lockb'); if (l) l.disabled = false; break;
      }
      case 'lock': {
        const v = p.q.o ? S.pick : S.draft.trim();
        if (v == null || v === '') return;
        if (send({ t: 'answer', round: p.round, v })) { S.sentKey = qKey(); render(); }
        break;
      }
      case 'change': if (send({ t: 'unanswer', round: p.round })) { S.sentKey = null; S.lastKey = null; render(); } break;
      case 'adult': S.gateOk = true; ls.set('rmm_adult', true); S.lastKey = null; render(); break;
      case 'skipme': { if (myCouple() && send({ t: 'answer', round: p.round, v: '__skip' })) { S.sentKey = qKey(); } toast('Skipped. You\'ll see the next one.'); break; }
      case 'skip': send({ t: 'skip' }); break;
      case 'reveal': send({ t: 'reveal' }); break;
      case 'verdict': send({ t: 'verdict', round: p.round, pts: +b.dataset.v, a: b.dataset.s }); break;
      case 'next': send({ t: 'next' }); break;
      case 'skipanim': if (S.anim) S.anim.skip = true; break;
      case 'again': send({ t: 'again' }); break;
      case 'endgame': send({ t: 'endgame' }); break;
      case 'install': installHelp(); break;
    }
  });
  document.addEventListener('change', e => { if (e.target.matches('select[data-a=pair]')) send({ t: 'pair', to: e.target.value || null }); });
  document.addEventListener('input', e => {
    if (e.target.id === 'ans') { S.draft = e.target.value; const l = $('#lockb'); if (l) l.disabled = !S.draft.trim(); }
    if (e.target.id === 'nm') { me.name = e.target.value.trim().slice(0, 20); ls.set('rmm_me', me); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'cd') { e.preventDefault(); $('[data-a=join]').click(); }
    if (e.key === 'Enter' && e.target.id === 'nm' && !S.role) { e.preventDefault(); const j = new URLSearchParams(location.search).get('room'); $(j ? '[data-a=join]' : '[data-a=create]').click(); }
  });

  function installHelp() {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card"><h3>Add it to your Home Screen</h3><ol style="padding-left:20px;margin:10px 0">' +
      '<li>Tap the <b>Share</b> button (the square with an arrow, at the top in Chrome or the bottom in Safari).</li>' +
      '<li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. It opens full screen like any other app.</li></ol>' +
      '<button class="btn pri" data-g="n">Got it</button></div>';
    m.addEventListener('click', e => { if (e.target.closest('[data-g]') || e.target === m) m.remove(); });
    document.body.appendChild(m);
  }
  function gate(then) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="card"><h3>Turn on Spicy questions?</h3><p>These are flirty questions meant for married adults 18 and older. Anyone can skip one when it comes up.</p><div class="opts"><button class="btn hot" data-g="y">I\'m 18 or older, turn them on</button><button class="btn" data-g="n">Cancel</button></div></div>';
    m.addEventListener('click', e => { const g = e.target.closest('[data-g]'); if (!g && e.target !== m) return; m.remove(); if (g && g.dataset.g === 'y') { S.gateOk = true; ls.set('rmm_adult', true); then(); } });
    document.body.appendChild(m);
  }

  // ---------- boot ----------
  if (typeof Peer !== 'function') { $('#app').innerHTML = '<div class="card">The game didn\'t load all the way. Refresh the page to try again.</div>'; return; }
  const sess = ls.get('rmm_session', null);
  const urlRoom = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (sess && sess.code && (!urlRoom || urlRoom === sess.code) && me.name) {
    if (sess.role === 'host') startHost(sess.code, true); else startGuest(sess.code);
  } else render();
  status();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
  window.__rmm = { S, get H() { return H; }, me };
})();
