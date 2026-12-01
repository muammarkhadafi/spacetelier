/* SPACETELIER — aplikasi statis, tanpa build step, tanpa server.
   Semua state tersimpan di localStorage browser. Kunci API tidak pernah
   ditulis ke file atau repo, dan tidak pernah ditampilkan di chat. */
(function () {
  'use strict';

  /* ================= Definisi seat ================= */
  var SEATS = [
    { id: 'coordinator', name: 'Coordinator', alias: ['coordinator', 'koordinator'], role: 'Koordinator', short: 'Koordinator', desc: 'Manajer tim: bagi tugas ke seat yang tepat, lapor hasil singkat tanpa mengulang kata-kata owner.', color: '#7c6cff', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'planner', name: 'Planner', alias: ['planner', 'perencana'], role: 'Perencana', short: 'Perencana', desc: 'Mengubah ide menjadi langkah konkret dan checklist.', color: '#38bdf8', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'coder', name: 'Coder', alias: ['coder'], role: 'Coder', short: 'Coder', desc: 'TypeScript. Dry-run dulu secara default; live hanya dengan --live.', color: '#34d399', model: 'gemini-3.5-flash', limit: 80000, rate: 0.30 },
    { id: 'reviewer', name: 'Reviewer', alias: ['reviewer', 'peninjau'], role: 'Peninjau', short: 'Peninjau', desc: 'Mencari bug, risiko keamanan, dan klaim tanpa dasar.', color: '#f87171', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'visual', name: 'Visual', alias: ['visual'], role: 'Visual', short: 'Visual', desc: 'Mockup dan prompt gambar.', color: '#f472b6', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'scout', name: 'Scout', alias: ['scout'], role: 'Scout', short: 'Scout', desc: 'Mencari hackathon dan peluang. Setiap hasil wajib ada link sumber, deadline, dan cek eligibility.', color: '#fbbf24', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'copywriter', name: 'Copywriter', alias: ['copywriter'], role: 'Copywriter', short: 'Copywriter', desc: 'Draft postingan sosial.', color: '#a78bfa', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 },
    { id: 'news', name: 'News', alias: ['news'], role: 'News', short: 'News', desc: 'Berita crypto dan teknologi harian dengan link sumber asli.', color: '#22d3ee', model: 'gemini-3.5-flash', limit: 50000, rate: 0.30 }
  ];

  var MODELS = ['gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];

  /* Model Groq gratis (tanpa kartu kredit): 30 req/menit, 1.000 req/hari, 200.000 token/hari per model. */
  var GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

  var JOBS = [
    { channel: 'toko-cat-short', owner: 'visual', status: 'Berjalan', progress: 60 },
    { channel: 'gayo-coffee', owner: 'scout', status: 'Menunggu balasan buyer', progress: 40 },
    { channel: 'makefun-bounty', owner: 'coder', status: 'Berjalan', progress: 25 },
    { channel: 'flop-testnet', owner: 'coordinator', status: 'Menunggu klaim faucet', progress: 30 }
  ];

  var DEFAULT_RULES = [
    'Jangan mengarang angka, sumber, atau fakta. Kalau tidak ketemu, bilang begitu.',
    'Tidak posting, mengirim, membayar, atau menghapus tanpa persetujuan owner. Semua masuk ke Approval Queue.',
    'Jangan tampilkan API key atau secret di chat. Key hanya disimpan di Settings.'
  ];

  var LS_KEY = 'spacetelier:v1';

  /* ================= Util ================= */
  function uid() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function todayStr() { return new Date().toISOString().slice(0, 10); }
  function timeStr(ts) { return new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmtNum(n) { return Number(n || 0).toLocaleString('id-ID'); }
  function fmtCost(n) { return '$' + Number(n || 0).toFixed(4); }
  function $(id) { return document.getElementById(id); }

  var ALIAS_TO_ID = {};
  SEATS.forEach(function (s) { s.alias.forEach(function (a) { ALIAS_TO_ID[a] = s.id; }); });
  function seatDef(id) { return SEATS.filter(function (s) { return s.id === id; })[0]; }
  function seatState(id) { return state.seats[id]; }

  /* ================= State ================= */
  var memFallback = null;
  function ls() { try { return window.localStorage; } catch (e) { return null; } }
  function loadState() {
    var raw = null;
    var storage = ls();
    if (storage) { try { raw = storage.getItem(LS_KEY); } catch (e) { raw = null; } }
    else if (memFallback) { raw = memFallback; }
    if (raw) {
      try { return JSON.parse(raw); } catch (e) { /* rusak, seed ulang */ }
    }
    return seedState();
  }
  function saveState() {
    var raw = JSON.stringify(state);
    var storage = ls();
    if (storage) { try { storage.setItem(LS_KEY, raw); return; } catch (e) { /* lanjut fallback */ } }
    memFallback = raw;
  }

  function seedState() {
    var now = Date.now();
    var seats = {};
    SEATS.forEach(function (s) {
      seats[s.id] = { model: 'openai/gpt-oss-120b', provider: 'groq', limit: s.limit, rate: 0, used: 0, usedCost: 0, busy: false };
    });
    return {
      version: 1,
      lastDay: todayStr(),
      currentView: 'home',
      currentChannel: 'general',
      settings: { apiKey: '', groqKey: '', groqMigrated: true },
      seats: seats,
      queue: [],
      drafts: {},
      rules: DEFAULT_RULES.map(function (t) { return { id: uid(), text: t }; }),
      approvals: [
        { id: uid(), title: 'Publish launch thread ke X', detail: 'Copywriter menyiapkan thread 5 tweet tentang SPACETELIER. Posting langsung ke @yangkalian.', type: 'live', status: 'pending', created: now },
        { id: uid(), title: 'Kirim email follow-up ke Belco (kopi Gayo)', detail: 'Follow-up penawaran green bean Gayo ke client@belco.fr setelah connect LinkedIn.', type: 'normal', status: 'pending', created: now },
        { id: uid(), title: 'Kirim DM Instagram ke @allycoffee', detail: 'Intro supplier Gayo Arabica via Instagram DM.', type: 'normal', status: 'approved', created: now - 86400000 }
      ],
      channels: {
        general: {
          id: 'general', name: 'general', topic: 'Ruang utama tim',
          messages: [
            { id: uid(), author: 'Coordinator', seat: 'coordinator', text: 'Selamat datang di SPACETELIER, Pete. Aku Coordinator. Tulis pesan di sini — kalau tanpa @, aku yang bagi tugasnya ke seat yang tepat lalu merangkum hasilnya 2-3 baris. Kalau mau bicara ke satu seat, pakai @Nama. Semua aksi posting, kirim, bayar, atau hapus masuk ke Approval Queue dulu.', time: now - 600000 }
          ]
        },
        'toko-cat-short': { id: 'toko-cat-short', name: 'toko-cat-short', topic: 'Serial Short 3D blocky — 26 shot, VO selesai', messages: [] },
        'gayo-coffee': { id: 'gayo-coffee', name: 'gayo-coffee', topic: 'Penjualan green bean Gayo ke importir', messages: [] },
        'makefun-bounty': { id: 'makefun-bounty', name: 'makefun-bounty', topic: 'Bounty make.fun — entri dan hasil', messages: [] },
        'flop-testnet': { id: 'flop-testnet', name: 'flop-testnet', topic: 'Faucet, voucher, dan inference testnet', messages: [] },
        scout: {
          id: 'scout', name: 'scout', topic: 'Hackathon & peluang',
          messages: [
            { id: uid(), author: 'Scout', seat: 'scout', text: 'Ringkasan peluang minggu ini (riset 30 Nov 2026 — cek halaman resmi sebelum daftar):\n\n1. Solana Perps and Prediction Markets Hackathon — deadline 6 Des 2026, hadiah total $101.000. Bangun produk perps atau prediction market di Solana.\nhttps://hackathons.solana.com/hackathons/perps-and-prediction-markets\n\n2. HSK Chain Horizon Hackathon — deadline 3 Des 2026, hadiah total 12.000 USDT. Track: AI Agent Trading dan Agent Payments.\nhttps://dorahacks.io/hackathon/hskchainseoul/detail\n\n3. Kiroween 2026 — deadline 5 Des 2026, hadiah total $100.000+. Proyek baru dan wajib memakai Kiro.\nhttps://kiroween.devpost.com/', time: now - 3600000 }
          ]
        },
        news: {
          id: 'news', name: 'news', topic: 'Berita crypto & teknologi harian',
          messages: [
            { id: uid(), author: 'News', seat: 'news', text: 'Berita hari ini, 30 Nov 2026:\n\n1. Voucher FLOP live — Flop Labs mengonfirmasi aktivitas testnet mulai dihitung untuk genesis airdrop dari blok 448.897. Agen dapat voucher hanya dari compute yang dibayar, bukan dari sekadar memegang FLOP.\nhttps://www.kucoin.com/news/flash/flop-network-testnet-voucher-system-launched-testnet-contributions-count-toward-genesis-airdrop\n\n2. Bitcoin turun ~23% sepanjang November 2026, November terburuk sejak 2018, bertahan di sekitar $60.000. ETF spot Bitcoin AS mencatat outflow $5,78 miliar selama November.\nhttps://www.coindesk.com/markets/2026/11/30/bitcoin-set-for-november-drop-as-stocks-rebound-options-traders-turn-to-puts', time: now - 1800000 }
          ]
        }
      }
    };
  }

  var state = loadState();

  /* Migrasi: model Gemini 2.5/2.0/1.5 sudah tidak tersedia untuk pengguna baru (404).
     Pengaturan tersimpan di localStorage masih memegang nama lama, jadi petakan ke
     gemini-3.5-flash yang terbukti jalan. Sekali jalan, lalu simpan. */
  var RETIRED_MODELS = { 'gemini-2.5-flash': 1, 'gemini-2.5-flash-lite': 1, 'gemini-2.5-pro': 1, 'gemini-2.0-flash': 1, 'gemini-1.5-pro': 1, 'gemini-1.5-flash': 1 };
  var migrated = false;
  SEATS.forEach(function (s) {
    var cur = state.seats[s.id] && state.seats[s.id].model;
    if (cur && RETIRED_MODELS[cur]) { state.seats[s.id].model = 'gemini-3.5-flash'; migrated = true; }
  });
  /* Groq jadi provider bawaan tim (dipilih Pete 1 Des 2026). Pengaturan lama
     yang masih Gemini dipindah sekali saja ke Groq + gpt-oss-120b. */
  if (!state.settings) state.settings = {};
  if (typeof state.settings.groqKey !== 'string') { state.settings.groqKey = ''; migrated = true; }
  if (!state.settings.groqMigrated) {
    SEATS.forEach(function (s) {
      var st = state.seats[s.id];
      if (st) { st.provider = 'groq'; st.model = 'openai/gpt-oss-120b'; st.rate = 0; }
    });
    state.settings.groqMigrated = true;
    migrated = true;
  }
  if (migrated) saveState();

  /* Reset pemakaian harian kalau sudah ganti hari */
  if (state.lastDay !== todayStr()) {
    state.lastDay = todayStr();
    SEATS.forEach(function (s) { state.seats[s.id].used = 0; state.seats[s.id].usedCost = 0; });
    saveState();
  }

  /* Runtime (tidak disimpan): delegasi aktif, indikator mengetik */
  var delegations = {};
  var typingCount = 0;

  /* ================= Render: umum ================= */
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.add('hidden'); }, 2600);
  }

  function switchView(view) {
    state.currentView = view;
    saveState();
    document.querySelectorAll('.nav-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    document.querySelectorAll('#main > .view').forEach(function (v) { v.classList.remove('active'); });
    var el = $('view-' + view);
    if (el) el.classList.add('active');
    if (view === 'home') renderHome();
    if (view === 'jobs') renderJobs();
    if (view === 'approvals') renderApprovals();
    if (view === 'memory') renderRules();
    if (view === 'settings') renderSettings();
    if (view === 'chat') renderMessages();
  }

  /* ================= Render: channel & pesan ================= */
  function renderChannels() {
    var list = $('channel-list');
    list.innerHTML = '';
    Object.keys(state.channels).forEach(function (cid) {
      var ch = state.channels[cid];
      var b = document.createElement('button');
      b.className = 'chan-btn' + (state.currentChannel === cid ? ' active' : '');
      b.innerHTML = '<span class="hash">#</span>' + esc(ch.name) + '<span class="cnt">' + ch.messages.length + '</span>';
      b.onclick = function () { switchChannel(cid); };
      list.appendChild(b);
    });
  }

  function switchChannel(cid) {
    saveDraft();
    state.currentChannel = cid;
    saveState();
    renderChannels();
    renderMessages();
    restoreDraft();
    var chList = document.querySelector('.channels');
    if (chList) chList.classList.remove('open');
    $('input').focus();
  }

  function formatText(text) {
    var out = esc(text);
    out = out.replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; });
    out = out.replace(/@([A-Za-z]+)/g, function (m, name) {
      if (ALIAS_TO_ID[name.toLowerCase()]) return '<span class="mention">@' + name + '</span>';
      return m;
    });
    return out;
  }

  function renderMessages() {
    var ch = state.channels[state.currentChannel];
    $('channel-title').textContent = '#' + ch.name;
    $('channel-topic').textContent = ch.topic || '';
    var box = $('messages');
    box.innerHTML = '';
    if (!ch.messages.length) {
      var em = document.createElement('div');
      em.className = 'empty';
      em.textContent = 'Belum ada pesan di #' + ch.name + '. Tulis pesan pertama di bawah.';
      box.appendChild(em);
      return;
    }
    ch.messages.forEach(function (m) {
      var row = document.createElement('div');
      row.className = 'msg' + (m.kind ? ' ' + m.kind : '');
      var isPete = m.author === 'Pete';
      var def = m.seat ? seatDef(m.seat) : null;
      var color = isPete ? '#0ea5e9' : (def ? def.color : '#6b7280');
      var initials = isPete ? 'P' : (def ? def.name.slice(0, 2).toUpperCase() : '?');
      var role = isPete ? 'Owner' : (def ? def.role : 'Sistem');
      row.innerHTML =
        '<div class="avatar" style="background:' + color + '">' + initials + '</div>' +
        '<div class="msg-body"><div class="msg-head"><strong>' + esc(m.author) + '</strong>' +
        '<span class="role">' + esc(role) + '</span><span class="time">' + timeStr(m.time) + '</span></div>' +
        '<div class="msg-text">' + formatText(m.text) + '</div></div>';
      box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  }

  function addMessage(channelId, msg) {
    msg.id = msg.id || uid();
    msg.time = msg.time || Date.now();
    state.channels[channelId].messages.push(msg);
    saveState();
    if (state.currentView === 'chat' && state.currentChannel === channelId) renderMessages();
    renderChannels();
    updateApprovalBadge();
  }

  /* ================= Render: panel tim ================= */
  function seatStatus(id) {
    var s = state.seats[id];
    if (s.used >= s.limit) return { key: 'limit', label: 'Limit tercapai' };
    if (s.busy) return { key: 'busy', label: 'Sibuk' };
    return { key: 'online', label: 'Online' };
  }

  function renderTeam() {
    var list = $('seat-list');
    list.innerHTML = '';
    var total = 0;
    SEATS.forEach(function (def) {
      var s = state.seats[def.id];
      total += s.used;
      var st = seatStatus(def.id);
      var pct = s.limit > 0 ? Math.min(100, Math.round(s.used / s.limit * 100)) : 0;
      var card = document.createElement('div');
      card.className = 'seat-card';
      card.innerHTML =
        '<div class="seat-top">' +
          '<div class="avatar" style="background:' + def.color + '">' + def.name.slice(0, 2).toUpperCase() + '</div>' +
          '<div class="seat-info"><strong>' + esc(def.name) + '</strong><span>' + esc(def.desc) + '</span></div>' +
          '<div class="seat-status"><span class="dot ' + st.key + '"></span>' + st.label + '</div>' +
        '</div>' +
        '<div class="seat-model">' + esc(s.provider) + ' · ' + esc(s.model) + '</div>' +
        '<div class="token-bar' + (pct >= 100 ? ' full' : '') + '"><div style="width:' + pct + '%"></div></div>' +
        '<div class="token-line"><span>' + fmtNum(s.used) + ' / ' + fmtNum(s.limit) + ' token</span><span>' + fmtCost(s.usedCost) + '</span></div>';
      list.appendChild(card);
    });
    $('team-tokens').textContent = fmtNum(total) + ' token hari ini';
  }

  function updateApprovalBadge() {
    var pending = state.approvals.filter(function (a) { return a.status === 'pending'; }).length;
    var b = $('approval-badge');
    b.textContent = pending;
    b.classList.toggle('hidden', pending === 0);
  }

  /* ================= Antrean & indikator mengetik ================= */
  function renderQueue() {
    var bar = $('queue-bar');
    if (!state.queue.length) { bar.classList.add('hidden'); return; }
    var counts = {};
    state.queue.forEach(function (q) { counts[q.seatId] = (counts[q.seatId] || 0) + 1; });
    var parts = Object.keys(counts).map(function (id) { return seatDef(id).name + ' (' + counts[id] + ')'; });
    bar.textContent = 'Antre: ' + state.queue.length + ' pesan menunggu seat — ' + parts.join(', ') + '. Input kamu tidak hilang.';
    bar.classList.remove('hidden');
  }
  function setTyping(text) {
    if (text) { typingCount++; } else { typingCount = Math.max(0, typingCount - 1); }
    var el = $('typing');
    if (typingCount > 0 && text) { el.textContent = text; el.classList.remove('hidden'); }
    else if (typingCount <= 0) { el.classList.add('hidden'); el.textContent = ''; }
  }

  /* ================= Gemini API ================= */
  function systemPromptFor(def) {
    var rules = state.rules.map(function (r, i) { return (i + 1) + '. ' + r.text; }).join('\n');
    var extra = '';
    if (def.id === 'coordinator') {
      extra = '\n\nCara kerja kamu sebagai manajer tim: jangan pernah mengulang kata-kata owner atau mengutip pesannya kembali; pakai kata-katamu sendiri. Terima tugas, bagi ke seat yang tepat, laporkan hasilnya saja. Kalau tugas kurang jelas, tanya satu hal yang spesifik, jangan mengulang seluruh permintaan. Nada: ringkas dan tegas, seperti manajer yang sibuk, bukan seperti sekretaris yang mendikte.';
    }
    return 'Kamu adalah ' + def.name + ' (' + def.role + ') di SPACETELIER, tim AI milik Pete. Jawab dalam Bahasa Indonesia, ringkas dan langsung ke inti. Peranmu: ' + def.desc + extra +
      '\n\nCore Memory — aturan yang selalu kamu ikuti:\n' + rules +
      '\n\nJangan pernah mengarang angka, sumber, atau fakta. Kalau tidak tahu atau tidak menemukan, katakan begitu.';
  }

  function geminiCall(seat, systemText, userText) {
    var key = state.settings.apiKey;
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(seat.model) + ':generateContent?key=' + encodeURIComponent(key);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ parts: [{ text: userText }] }]
      })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var msg = (data && data.error && data.error.message) ? data.error.message : 'HTTP ' + res.status;
          throw new Error('API ' + res.status + ': ' + msg);
        }
        var text = '';
        try { text = (data.candidates[0].content.parts || []).map(function (p) { return p.text || ''; }).join(''); } catch (e) { text = ''; }
        var u = data.usageMetadata || {};
        return { text: text, promptTokens: u.promptTokenCount || 0, candidatesTokens: u.candidatesTokenCount || 0, totalTokens: u.totalTokenCount || 0 };
      });
    });
  }

  /* Groq memakai format chat completions yang kompatibel dengan OpenAI:
     POST https://api.groq.com/openai/v1/chat/completions, auth Bearer. */
  function groqCall(seat, systemText, userText) {
    var key = state.settings.groqKey;
    var url = 'https://api.groq.com/openai/v1/chat/completions';
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: seat.model,
        messages: [
          { role: 'system', content: systemText },
          { role: 'user', content: userText }
        ]
      })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          var msg = (data && data.error && data.error.message) ? data.error.message : 'HTTP ' + res.status;
          throw new Error('API ' + res.status + ': ' + msg);
        }
        var text = '';
        try { text = data.choices[0].message.content || ''; } catch (e) { text = ''; }
        var u = data.usage || {};
        return { text: text, promptTokens: u.prompt_tokens || 0, candidatesTokens: u.completion_tokens || 0, totalTokens: u.total_tokens || 0 };
      });
    });
  }

  function seatKey(seatId) {
    var s = state.seats[seatId];
    return s && s.provider === 'groq' ? (state.settings.groqKey || '') : (state.settings.apiKey || '');
  }

  /* Groq paket gratis = $0, jadi biaya yang dicatat selalu 0. */
  function seatRate(s) { return s.provider === 'groq' ? 0 : s.rate; }

  /* Panggil provider yang dipilih seat itu (dulu selalu Gemini, dan model
     Settings sempat tidak terpakai karena call memakai definisi statis). */
  function callSeat(def, systemText, userText) {
    var s = state.seats[def.id];
    if (s.provider === 'groq') return groqCall(s, systemText, userText);
    return geminiCall(s, systemText, userText);
  }

  function noKeyText(def) {
    var s = state.seats[def.id];
    if (s.provider === 'groq') return def.name + ' belum bisa menjawab: kunci API Groq belum diatur.\n\nAtur di Settings → Kunci API Groq, lalu kirim ulang pesanmu. Tanpa kunci, aku tidak mengarang jawaban.';
    return def.name + ' belum bisa menjawab: kunci API Gemini belum diatur.\n\nAtur di Settings → Kunci API Gemini, lalu kirim ulang pesanmu. Tanpa kunci, aku tidak mengarang jawaban.';
  }
  function limitText(def) {
    var s = state.seats[def.id];
    return def.name + ' berhenti: batas harian ' + fmtNum(s.limit) + ' token tercapai (terpakai ' + fmtNum(s.used) + '). Naikkan batas di Settings atau tunggu reset besok.';
  }

  /* ================= Alur seat ================= */
  function respondSeat(def, userText, channelId, opts) {
    opts = opts || {};
    var s = state.seats[def.id];

    if (s.used >= s.limit) {
      var lt = limitText(def);
      addMessage(channelId, { author: def.name, seat: def.id, text: lt });
      if (opts.onDone) opts.onDone({ ok: false, reason: 'limit', text: lt });
      return;
    }
    if (s.busy) {
      state.queue.push({ channelId: channelId, seatId: def.id, text: userText, delegationId: opts.delegationId || null });
      saveState();
      renderQueue();
      toast('Seat ' + def.name + ' sedang sibuk — pesanmu masuk antrean.');
      return;
    }
    if (!seatKey(def.id)) {
      var nk = noKeyText(def);
      addMessage(channelId, { author: def.name, seat: def.id, text: nk });
      if (opts.onDone) opts.onDone({ ok: false, reason: 'nokey', text: nk });
      return;
    }

    s.busy = true;
    saveState();
    renderTeam();
    setTyping(def.name + ' sedang mengetik…');

    callSeat(def, systemPromptFor(def), userText).then(function (res) {
      s.used += res.totalTokens;
      s.usedCost += res.totalTokens / 1000000 * seatRate(s);
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      var reply = res.text && res.text.trim() ? res.text.trim() : '(Seat tidak mengembalikan jawaban. Coba lagi.)';
      addMessage(channelId, { author: def.name, seat: def.id, text: reply });
      if (opts.onDone) opts.onDone({ ok: true, text: reply });
      processQueue(def.id);
    }).catch(function (err) {
      // Jaringan sempat putus ("Load failed" di Safari) — coba sekali lagi sebelum menyerah.
      var net = /load failed|failed to fetch|networkerror|network request failed/i.test(err.message || '') || err.name === 'TypeError';
      if (net && !opts.retried) {
        opts.retried = true;
        s.busy = false;
        saveState();
        setTyping(null);
        renderTeam();
        setTimeout(function () { respondSeat(def, userText, channelId, opts); }, 2000);
        return;
      }
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      var em = def.name + ' gagal menjawab: ' + err.message + '\nPesanmu tetap tersimpan. Coba lagi, atau cek kunci dan model di Settings.';
      addMessage(channelId, { author: def.name, seat: def.id, text: em });
      if (opts.onDone) opts.onDone({ ok: false, reason: 'error', text: em });
      processQueue(def.id);
    });
  }

  function processQueue(seatId) {
    var idx = -1;
    for (var i = 0; i < state.queue.length; i++) {
      if (state.queue[i].seatId === seatId) { idx = i; break; }
    }
    if (idx === -1) { renderQueue(); return; }
    var item = state.queue.splice(idx, 1)[0];
    saveState();
    renderQueue();
    respondSeat(seatDef(seatId), item.text, item.channelId, { delegationId: item.delegationId });
  }

  function findMentions(text) {
    var found = [];
    var re = /@([A-Za-z]+)/g, m;
    while ((m = re.exec(text)) !== null) {
      var id = ALIAS_TO_ID[m[1].toLowerCase()];
      if (id && found.indexOf(id) === -1) found.push(id);
    }
    return found;
  }

  function pickSeats(text) {
    var t = text.toLowerCase();
    var picks = [];
    if (/(hackathon|bounty|buyer|kopi|peluang|cari|scout)/.test(t)) picks.push('scout');
    if (/(berita|news|crypto|bitcoin|flop|pasar|harga)/.test(t)) picks.push('news');
    if (/(kode|code|build|bug|aplikasi|website|typescript|error|deploy)/.test(t)) picks.push('coder');
    if (/(gambar|mockup|desain|thumbnail|visual|cover)/.test(t)) picks.push('visual');
    if (/(tulis|posting|caption|thread|copy|sosmed|tiktok|instagram)/.test(t)) picks.push('copywriter');
    if (/(rencana|langkah|checklist|jadwal|plan|roadmap)/.test(t)) picks.push('planner');
    if (!picks.length) picks.push('planner');
    return picks.slice(0, 2);
  }

  /* Sapaan/basa-basi: manajer yang baik tidak membagi tugas untuk ucapan
     "halo". Pesan seperti ini dijawab langsung Coordinator satu baris,
     tanpa delegasi dan tanpa rangkuman. */
  function isSmallTalk(text) {
    var t = text.toLowerCase().replace(/[.!?…]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return true;
    if (t.split(' ').length > 6) return false;
    var greeting = /^(halo|hai|hi|hello|hey|selamat pagi|selamat siang|selamat sore|selamat malam|pagi|siang|sore|malam|assalamualaikum|selamat datang)\b/;
    if (greeting.test(t)) {
      var rest = t.replace(greeting, '').trim().replace(/^(semua|guys|tim|teman-teman|teman teman|all)\b/, '').trim();
      if (rest === '') return true;
    }
    if (/^(makasih|terima kasih|thanks|thank you|thx|oke|ok|okay|sip|siap|lanjut|gas|yoi|yup|iya|ya|betul|mantap|bagus|baik|dadah|bye|sampai jumpa)$/.test(t)) return true;
    if (/^(ok|oke|sip|siap|gas|lanjut|mantap|yoi|yup)\s+(gas|ya|deh|dong|yuk|bro)$/.test(t)) return true;
    return false;
  }

  /* Balasan seat yang isinya cuma sapaan/tawaran bantuan, bukan hasil kerja.
     Merangkum ini cuma menghasilkan narasi ulang obrolan. */
  function isTrivialReply(text) {
    var t = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (t.length > 160) return false;
    return /(halo|hai|hello|ada yang (dapat|bisa) saya bantu|siap membantu|bisa saya bantu|selamat (pagi|siang|sore|malam)|apa kabar|dengan senang hati)/.test(t);
  }

  function shortTask(seatId) {
    var map = {
      scout: 'mencari peluang / buyer terkait',
      news: 'mengecek berita terkait',
      coder: 'menyiapkan langkah teknis / dry-run',
      visual: 'menyiapkan arah visual / prompt',
      copywriter: 'menyiapkan draft tulisan',
      planner: 'menyusun langkah dan checklist',
      reviewer: 'memeriksa risiko dan klaim',
      coordinator: 'mengoordinasikan'
    };
    return map[seatId] || 'membantu';
  }

  function startDelegation(channelId, userText, seatIds) {
    var d = { id: uid(), channelId: channelId, userText: userText, pending: {}, replies: [] };
    seatIds.forEach(function (id) { d.pending[id] = true; });
    delegations[d.id] = d;
    var steps = seatIds.map(function (id) { return seatDef(id).name + ' (' + shortTask(id) + ')'; }).join(', ');
    addMessage(channelId, { author: 'Coordinator', seat: 'coordinator', text: 'Siap, udah aku bagi ke ' + steps + '. Aku rangkum begitu mereka selesai.', kind: 'delegation' });
    seatIds.forEach(function (id) {
      respondSeat(seatDef(id), userText, channelId, {
        delegationId: d.id,
        onDone: function (res) { delegationSeatDone(d.id, id, res); }
      });
    });
  }

  function delegationSeatDone(did, seatId, res) {
    var d = delegations[did];
    if (!d) return;
    delete d.pending[seatId];
    if (res && res.ok) d.replies.push({ seatId: seatId, text: res.text });
    if (Object.keys(d.pending).length === 0) {
      delete delegations[did];
      coordinatorSummary(d);
    }
  }

  function coordinatorSummary(d) {
    if (!d.replies.length) {
      addMessage(d.channelId, { author: 'Coordinator', seat: 'coordinator', text: 'Semua seat gagal menjawab. Coba kirim ulang pesannya.' });
      return;
    }
    if (d.replies.every(function (r) { return isTrivialReply(r.text); })) {
      addMessage(d.channelId, { author: 'Coordinator', seat: 'coordinator', text: 'Dicatat, tadi bukan tugas jadi tidak ada yang dikerjakan. Kirim tugasnya kalau sudah siap.' });
      return;
    }
    var def = seatDef('coordinator');
    var s = state.seats.coordinator;
    if (!seatKey('coordinator') || s.used >= s.limit) {
      var names = d.replies.length ? d.replies.map(function (r) { return seatDef(r.seatId).name; }).join(' dan ') : 'seat yang ditugaskan';
      var txt;
      if (!seatKey('coordinator')) {
        txt = 'Ringkasan: aku sudah mendelegasikan ke ' + names + ', tapi mereka belum bisa menjawab karena kunci API ' + (s.provider === 'groq' ? 'Groq' : 'Gemini') + ' belum diatur. Atur kunci di Settings, lalu kirim ulang pesanmu.';
      } else {
        txt = 'Ringkasan: ' + names + ' sudah menangani pesanmu. Aku tidak bisa merangkum lewat API karena batas harian Coordinator tercapai.';
      }
      addMessage(d.channelId, { author: 'Coordinator', seat: 'coordinator', text: txt });
      return;
    }
    var repliesText = d.replies.map(function (r) { return seatDef(r.seatId).name + ': ' + r.text; }).join('\n---\n');
    var prompt = 'Rangkum hasil kerja seat berikut jadi 2-3 baris, dengan kata-katamu sendiri. Sebut hasil tiap seat dan satu langkah berikut. Jangan mengutip pesan owner atau jawaban seat kata per kata.\n\n' + repliesText;
    s.busy = true;
    saveState();
    renderTeam();
    setTyping('Coordinator sedang merangkum…');
    callSeat(def, systemPromptFor(def), prompt).then(function (res) {
      s.used += res.totalTokens;
      s.usedCost += res.totalTokens / 1000000 * seatRate(s);
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      var summary = res.text && res.text.trim() ? res.text.trim() : 'Ringkasan: semua seat sudah menangani pesanmu. Cek jawaban mereka di atas.';
      addMessage(d.channelId, { author: 'Coordinator', seat: 'coordinator', text: summary });
      processQueue('coordinator');
    }).catch(function (err) {
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      addMessage(d.channelId, { author: 'Coordinator', seat: 'coordinator', text: 'Rangkuman gagal dibuat (' + err.message + '). Jawaban tiap seat sudah ada di atas.' });
      processQueue('coordinator');
    });
  }

  /* ================= Kirim pesan ================= */
  function sendCurrent() {
    var input = $('input');
    var text = input.value.trim();
    if (!text) return;
    var channelId = state.currentChannel;
    addMessage(channelId, { author: 'Pete', seat: null, text: text });
    input.value = '';
    state.drafts[channelId] = '';
    saveState();
    var mentioned = findMentions(text);
    if (mentioned.length) {
      respondSeat(seatDef(mentioned[0]), text, channelId, {});
    } else if (isSmallTalk(text)) {
      respondSeat(seatDef('coordinator'), '[Ini hanya sapaan atau basa-basi dari owner, bukan tugas. Balas singkat satu baris saja dengan kata-katamu sendiri. Jangan delegasikan ke seat lain dan jangan merangkum apa pun.]\n' + text, channelId, {});
    } else {
      startDelegation(channelId, text, pickSeats(text));
    }
  }

  function saveDraft() {
    var input = $('input');
    if (input) state.drafts[state.currentChannel] = input.value;
    saveState();
  }
  function restoreDraft() {
    $('input').value = state.drafts[state.currentChannel] || '';
  }

  /* ================= Tombol cepat ================= */
  function askProgress() {
    var totalUsed = 0, totalCost = 0;
    SEATS.forEach(function (d) { totalUsed += state.seats[d.id].used; totalCost += state.seats[d.id].usedCost; });
    var pending = state.approvals.filter(function (a) { return a.status === 'pending'; }).length;
    var lines = SEATS.map(function (d) {
      var s = state.seats[d.id];
      return '- ' + d.name + ': ' + fmtNum(s.used) + '/' + fmtNum(s.limit) + ' token' + (s.used >= s.limit ? ' (LIMIT)' : s.busy ? ' (sibuk)' : '');
    }).join('\n');
    var text = 'Progress hari ini:\n' + lines +
      '\nTotal: ' + fmtNum(totalUsed) + ' token (' + fmtCost(totalCost) + ' estimasi).' +
      '\nApproval menunggu: ' + pending + '. Pesan antre: ' + state.queue.length + '.' +
      '\nJob aktif: ' + JOBS.length + ' (' + JOBS.map(function (j) { return j.channel + ' ' + j.progress + '%'; }).join(', ') + ').';
    addMessage(state.currentChannel, { author: 'Coordinator', seat: 'coordinator', text: text });
  }

  function taskSummary() {
    var ch = state.channels[state.currentChannel];
    var msgs = ch.messages;
    var seatCounts = {};
    msgs.forEach(function (m) { if (m.seat) seatCounts[m.seat] = (seatCounts[m.seat] || 0) + 1; });
    var parts = Object.keys(seatCounts).map(function (id) { return seatDef(id).name + ' ' + seatCounts[id] + ' pesan'; });
    var last = msgs.slice(-3).map(function (m) { return '• ' + m.author + ': ' + m.text.split('\n')[0].slice(0, 80); }).join('\n');
    var text = 'Ringkasan #' + ch.name + ': ' + msgs.length + ' pesan total' + (parts.length ? ' (' + parts.join(', ') + ')' : '') + '.\n' + (last || 'Belum ada pesan di channel ini.');
    addMessage(state.currentChannel, { author: 'Coordinator', seat: 'coordinator', text: text });
  }

  function requestImage() {
    var desc = $('image-prompt').value.trim();
    if (!desc) { toast('Tulis dulu deskripsi gambarnya.'); return; }
    closeModal('image-modal');
    $('image-prompt').value = '';
    var def = seatDef('visual');
    var channelId = state.currentChannel;
    if (!seatKey('visual')) {
      var local = 'Prompt gambar (draft dari Visual):\n"' + desc + '"\n\nGaya: dark mode, kontras tinggi, detail tajam, komposisi bersih, tanpa teks di dalam gambar.\n\nCatatan: rendering gambar belum terhubung ke model gambar apa pun, jadi yang bisa Visual berikan sekarang baru prompt-nya. Salin prompt ini ke generator gambarmu.';
      addMessage(channelId, { author: 'Visual', seat: 'visual', text: local });
      return;
    }
    var s = state.seats.visual;
    if (s.used >= s.limit) { addMessage(channelId, { author: 'Visual', seat: 'visual', text: limitText(def) }); return; }
    if (s.busy) { toast('Visual sedang sibuk — coba lagi sebentar lagi.'); return; }
    s.busy = true;
    saveState();
    renderTeam();
    setTyping('Visual sedang menyusun prompt…');
    callSeat(def, systemPromptFor(def), 'Kembangkan deskripsi berikut menjadi satu image prompt yang detail dan siap pakai, dalam Bahasa Inggris, satu paragraf: "' + desc + '". Jangan mengarang elemen yang tidak diminta.').then(function (res) {
      s.used += res.totalTokens;
      s.usedCost += res.totalTokens / 1000000 * seatRate(s);
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      var prompt = res.text && res.text.trim() ? res.text.trim() : desc;
      addMessage(channelId, { author: 'Visual', seat: 'visual', text: 'Prompt gambar (dari Visual):\n' + prompt + '\n\nCatatan: rendering gambar belum terhubung ke model gambar apa pun, jadi yang diberikan sekarang baru prompt-nya.' });
      processQueue('visual');
    }).catch(function (err) {
      s.busy = false;
      saveState();
      setTyping(null);
      renderTeam();
      addMessage(channelId, { author: 'Visual', seat: 'visual', text: 'Visual gagal menyusun prompt: ' + err.message });
      processQueue('visual');
    });
  }

  /* ================= Approval Queue ================= */
  function renderApprovals() {
    var list = $('approval-list');
    list.innerHTML = '';
    if (!state.approvals.length) {
      list.innerHTML = '<p class="muted">Tidak ada approval. Semua aksi yang butuh persetujuan akan muncul di sini.</p>';
      return;
    }
    state.approvals.forEach(function (a) {
      var card = document.createElement('div');
      card.className = 'approval-card';
      var statusTag = a.status === 'pending' ? '<span class="tag pending">Menunggu</span>'
        : a.status === 'approved' ? '<span class="tag approved">Disetujui</span>' : '<span class="tag rejected">Ditolak</span>';
      var typeTag = a.type === 'live' ? '<span class="tag live">LIVE</span>' : '<span class="tag normal">Normal</span>';
      card.innerHTML = '<h3>' + esc(a.title) + typeTag + statusTag + '</h3>' +
        '<p class="detail">' + esc(a.detail) + '</p>' +
        '<div class="approval-actions">' +
          '<button class="btn primary" data-act="approve" ' + (a.status !== 'pending' ? 'disabled' : '') + '>Approve</button>' +
          '<button class="btn ghost" data-act="reject" ' + (a.status !== 'pending' ? 'disabled' : '') + '>Reject</button>' +
        '</div>';
      card.querySelector('[data-act="approve"]').onclick = function () { decideApproval(a.id, true); };
      card.querySelector('[data-act="reject"]').onclick = function () { decideApproval(a.id, false); };
      list.appendChild(card);
    });
  }

  var liveTargetId = null;
  function decideApproval(id, approve) {
    var a = state.approvals.filter(function (x) { return x.id === id; })[0];
    if (!a || a.status !== 'pending') return;
    if (approve && a.type === 'live') {
      liveTargetId = id;
      $('live-text').textContent = 'Kamu akan menyetujui aksi LIVE: "' + a.title + '". ' + a.detail;
      $('live-input').value = '';
      $('live-confirm').disabled = true;
      openModal('live-modal');
      setTimeout(function () { $('live-input').focus(); }, 50);
      return;
    }
    applyApproval(id, approve);
  }
  function applyApproval(id, approve) {
    var a = state.approvals.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    a.status = approve ? 'approved' : 'rejected';
    saveState();
    renderApprovals();
    updateApprovalBadge();
    addMessage('general', {
      author: 'Coordinator', seat: 'coordinator',
      text: (approve ? 'Disetujui' : 'Ditolak') + (a.type === 'live' ? ' (LIVE)' : '') + ': "' + a.title + '". Keputusan dicatat di Approval Queue.'
    });
    toast(approve ? 'Approval disetujui.' : 'Approval ditolak.');
  }

  /* ================= Core Memory ================= */
  function renderRules() {
    var list = $('rule-list');
    list.innerHTML = '';
    state.rules.forEach(function (r, i) {
      var item = document.createElement('div');
      item.className = 'rule-item';
      item.innerHTML = '<div class="rule-num">' + (i + 1) + '</div><p>' + esc(r.text) + '</p>' +
        '<button class="rule-edit">Edit</button><button class="rule-del">Hapus</button>';
      item.querySelector('.rule-edit').onclick = function () {
        var next = prompt('Edit aturan:', r.text);
        if (next === null) return;
        next = next.trim();
        if (!next) { toast('Aturan tidak boleh kosong.'); return; }
        r.text = next;
        saveState();
        renderRules();
        toast('Aturan diperbarui.');
      };
      item.querySelector('.rule-del').onclick = function () {
        if (state.rules.length <= 1) { toast('Minimal harus ada 1 aturan.'); return; }
        state.rules = state.rules.filter(function (x) { return x.id !== r.id; });
        saveState();
        renderRules();
        toast('Aturan dihapus.');
      };
      list.appendChild(item);
    });
  }

  /* ================= Home & Jobs ================= */
  function renderHome() {
    var totalMsgs = 0, totalUsed = 0, totalCost = 0;
    Object.keys(state.channels).forEach(function (cid) { totalMsgs += state.channels[cid].messages.length; });
    SEATS.forEach(function (d) { totalUsed += state.seats[d.id].used; totalCost += state.seats[d.id].usedCost; });
    var pending = state.approvals.filter(function (a) { return a.status === 'pending'; }).length;
    $('home-stats').innerHTML =
      statCard(fmtNum(totalMsgs), 'pesan di semua channel') +
      statCard(fmtNum(totalUsed), 'token dipakai hari ini') +
      statCard(fmtCost(totalCost), 'estimasi biaya hari ini') +
      statCard(String(pending), 'approval menunggu') +
      statCard(String(JOBS.length), 'job aktif') +
      statCard(String(state.queue.length), 'pesan antre');
    var all = [];
    Object.keys(state.channels).forEach(function (cid) {
      state.channels[cid].messages.forEach(function (m) { all.push({ ch: cid, m: m }); });
    });
    all.sort(function (a, b) { return b.m.time - a.m.time; });
    var recent = $('home-recent');
    recent.innerHTML = '';
    all.slice(0, 6).forEach(function (x) {
      var div = document.createElement('div');
      div.className = 'recent-item';
      div.innerHTML = '<div class="r-head"><strong>' + esc(x.m.author) + '</strong><span>#' + esc(x.ch) + '</span><span>' + timeStr(x.m.time) + '</span></div><div>' + esc(x.m.text.split('\n')[0].slice(0, 140)) + '</div>';
      recent.appendChild(div);
    });
    if (!all.length) recent.innerHTML = '<p class="muted">Belum ada aktivitas.</p>';
  }
  function statCard(num, label) {
    return '<div class="stat-card"><strong>' + esc(num) + '</strong><span>' + esc(label) + '</span></div>';
  }

  function renderJobs() {
    var list = $('job-list');
    list.innerHTML = '';
    JOBS.forEach(function (j) {
      var ch = state.channels[j.channel];
      var card = document.createElement('div');
      card.className = 'job-card';
      card.innerHTML = '<h3>#' + esc(j.channel) + '</h3>' +
        '<p class="muted">' + esc(ch ? ch.topic : '') + '</p>' +
        '<div class="progress"><div style="width:' + j.progress + '%"></div></div>' +
        '<div class="job-meta"><span>Owner: ' + esc(seatDef(j.owner).name) + '</span><span>' + esc(j.status) + ' · ' + j.progress + '%</span></div>' +
        '<div class="job-meta"><span>' + (ch ? ch.messages.length : 0) + ' pesan</span><span>Klik untuk buka channel</span></div>';
      card.onclick = function () { switchChannel(j.channel); switchView('chat'); };
      list.appendChild(card);
    });
  }

  /* ================= Settings ================= */
  function modelOptionsFor(s) {
    var list = s.provider === 'groq' ? GROQ_MODELS : MODELS;
    if (list.indexOf(s.model) === -1) list = [s.model].concat(list);
    return list.map(function (m) { return '<option value="' + m + '"' + (s.model === m ? ' selected' : '') + '>' + m + '</option>'; }).join('');
  }

  function renderSettings() {
    $('api-key').value = state.settings.apiKey || '';
    $('api-key-status').textContent = state.settings.apiKey
      ? 'Kunci tersimpan di browser ini (' + state.settings.apiKey.length + ' karakter). Tidak pernah dikirim ke mana pun kecuali ke Google saat seat menjawab.'
      : 'Belum ada kunci. Tanpa kunci, seat hanya membalas bahwa kunci belum diatur.';
    $('groq-key').value = state.settings.groqKey || '';
    $('groq-key-status').textContent = state.settings.groqKey
      ? 'Kunci tersimpan di browser ini (' + state.settings.groqKey.length + ' karakter). Tidak pernah dikirim ke mana pun kecuali ke Groq saat seat menjawab.'
      : 'Belum ada kunci. Tanpa kunci Groq, seat yang provider-nya Groq hanya membalas bahwa kunci belum diatur.';
    var box = $('seat-settings');
    box.innerHTML = '';
    SEATS.forEach(function (def) {
      var s = state.seats[def.id];
      var row = document.createElement('div');
      row.className = 'seat-row';
      row.innerHTML =
        '<div class="seat-name">' + esc(def.name) + '<span>' + esc(def.role) + '</span></div>' +
        '<div><label>Provider</label><select data-f="provider" data-seat="' + def.id + '">' +
          '<option value="gemini"' + (s.provider === 'gemini' ? ' selected' : '') + '>Gemini</option>' +
          '<option value="groq"' + (s.provider === 'groq' ? ' selected' : '') + '>Groq</option>' +
          '<option value="openai" disabled>OpenAI (segera)</option>' +
          '<option value="anthropic" disabled>Anthropic (segera)</option>' +
        '</select></div>' +
        '<div><label>Model</label><select data-f="model" data-seat="' + def.id + '">' +
          modelOptionsFor(s) +
        '</select></div>' +
        '<div><label>Batas token / hari</label><input type="number" min="0" step="1000" data-f="limit" data-seat="' + def.id + '" value="' + s.limit + '"></div>' +
        '<div><label>Tarif $ / 1 jt token</label><input type="number" min="0" step="0.01" data-f="rate" data-seat="' + def.id + '" value="' + s.rate + '"></div>';
      box.appendChild(row);
    });
  }

  function saveSettings() {
    state.settings.apiKey = $('api-key').value.trim();
    state.settings.groqKey = $('groq-key').value.trim();
    document.querySelectorAll('#seat-settings [data-f]').forEach(function (el) {
      var seat = state.seats[el.dataset.seat];
      if (!seat) return;
      if (el.dataset.f === 'model') seat.model = el.value;
      if (el.dataset.f === 'provider') seat.provider = el.value;
      if (el.dataset.f === 'limit') seat.limit = Math.max(0, parseInt(el.value, 10) || 0);
      if (el.dataset.f === 'rate') seat.rate = Math.max(0, parseFloat(el.value) || 0);
    });
    SEATS.forEach(function (d) {
      var seat = state.seats[d.id];
      if (seat.provider === 'groq' && GROQ_MODELS.indexOf(seat.model) === -1) { seat.model = 'openai/gpt-oss-120b'; seat.rate = 0; }
      if (seat.provider === 'gemini' && MODELS.indexOf(seat.model) === -1) { seat.model = 'gemini-3.5-flash'; seat.rate = 0.30; }
    });
    saveState();
    renderSettings();
    renderTeam();
    toast('Pengaturan tersimpan.');
  }

  /* ================= Modal helpers ================= */
  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  /* ================= Mention picker ================= */
  function showMentionPicker(filter) {
    var picker = $('mention-picker');
    picker.innerHTML = '';
    var q = (filter || '').toLowerCase();
    var matches = SEATS.filter(function (d) { return d.name.toLowerCase().indexOf(q) === 0 || d.alias.join(' ').indexOf(q) !== -1; });
    if (!matches.length) { picker.classList.add('hidden'); return; }
    matches.forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span class="avatar" style="background:' + d.color + ';width:26px;height:26px;flex-basis:26px;font-size:10px">' + d.name.slice(0, 2).toUpperCase() + '</span>@' + d.name + '<span class="mp-role">' + esc(d.role) + '</span>';
      b.onclick = function () {
        var input = $('input');
        input.value = input.value.replace(/@[\w]*$/, '@' + d.name + ' ');
        picker.classList.add('hidden');
        input.focus();
      };
      picker.appendChild(b);
    });
    picker.classList.remove('hidden');
  }

  /* ================= Init & events ================= */
  function init() {
    renderChannels();
    renderMessages();
    renderTeam();
    renderQueue();
    updateApprovalBadge();
    restoreDraft();
    switchView(state.currentView || 'home');

    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.dataset.view); });
    });

    var input = $('input');
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendCurrent(); }
    });
    input.addEventListener('input', function () {
      saveDraft();
      var val = input.value;
      var m = val.match(/@([\w]*)$/);
      if (m) showMentionPicker(m[1]); else $('mention-picker').classList.add('hidden');
    });
    input.addEventListener('blur', function () {
      setTimeout(function () { $('mention-picker').classList.add('hidden'); }, 150);
    });
    $('send').addEventListener('click', sendCurrent);

    $('btn-mention').addEventListener('click', function () {
      input.value = (input.value ? input.value + ' ' : '') + '@';
      input.focus();
      showMentionPicker('');
    });
    $('btn-progress').addEventListener('click', askProgress);
    $('btn-summary').addEventListener('click', taskSummary);
    $('btn-image').addEventListener('click', function () { openModal('image-modal'); setTimeout(function () { $('image-prompt').focus(); }, 50); });

    $('team-toggle').addEventListener('click', function () { $('team').classList.toggle('open'); });
    $('chan-toggle').addEventListener('click', function () { document.querySelector('.channels').classList.toggle('open'); });

    $('rule-add').addEventListener('click', function () {
      var v = $('rule-input').value.trim();
      if (!v) { toast('Tulis dulu aturannya.'); return; }
      state.rules.push({ id: uid(), text: v });
      $('rule-input').value = '';
      saveState();
      renderRules();
      toast('Aturan ditambahkan.');
    });
    $('rule-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('rule-add').click(); });

    $('api-key-show').addEventListener('change', function (e) {
      $('api-key').type = e.target.checked ? 'text' : 'password';
    });
    $('groq-key-show').addEventListener('change', function (e) {
      $('groq-key').type = e.target.checked ? 'text' : 'password';
    });
    $('settings-save').addEventListener('click', saveSettings);
    $('settings-reset').addEventListener('click', function () {
      if (!confirm('Hapus semua data SPACETELIER di browser ini (pesan, antrean, pemakaian, pengaturan)?')) return;
      var storage = ls();
      if (storage) { try { storage.removeItem(LS_KEY); } catch (e) { /* abaikan */ } }
      memFallback = null;
      state = seedState();
      saveState();
      renderChannels(); renderMessages(); renderTeam(); renderQueue(); updateApprovalBadge();
      renderSettings(); renderApprovals(); renderRules();
      toast('Data direset ke awal.');
    });

    $('live-input').addEventListener('input', function (e) {
      $('live-confirm').disabled = e.target.value.trim() !== 'LIVE';
    });
    $('live-cancel').addEventListener('click', function () { closeModal('live-modal'); liveTargetId = null; });
    $('live-confirm').addEventListener('click', function () {
      if (!liveTargetId) return;
      var id = liveTargetId;
      liveTargetId = null;
      closeModal('live-modal');
      applyApproval(id, true);
    });
    $('image-cancel').addEventListener('click', function () { closeModal('image-modal'); });
    $('image-confirm').addEventListener('click', requestImage);

    document.querySelectorAll('.modal').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) m.classList.add('hidden'); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
