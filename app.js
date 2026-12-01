/* Token Launch Radar — the board, its filters and one detail view per protocol.
   Renders entirely from window.RADAR (data.js, written by main.ts from the same board the
   gate checks), so what the page shows and what board.json says can never drift apart. */

(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) return;

  /* ---------- formatting ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtMoney(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + trimNum(n / 1e9) + 'B';
    if (n >= 1e6) return '$' + trimNum(n / 1e6) + 'M';
    if (n >= 1e3) return '$' + trimNum(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function trimNum(x) {
    return (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.0+$|(\.\d)0$/, '$1');
  }
  function fmtFull(n) {
    return n == null ? '—' : '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtPct(x) {
    if (x == null) return '<span class="flat">—</span>';
    var cls = x > 0.05 ? 'up' : x < -0.05 ? 'dn' : 'flat';
    return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
  }
  function fmtAge(days) {
    if (days == null) return 'untracked';
    if (days < 90) return days + ' days';
    if (days < 730) return (days / 30.44).toFixed(1) + ' mo';
    return (days / 365.25).toFixed(1) + ' yrs';
  }
  function fmtMult(x) { return '×' + x.toFixed(2); }

  /* ---------- header + KPIs ---------- */

  document.getElementById('m-asof').textContent = R.as_of;
  document.getElementById('m-model').textContent = R.model_version;
  document.getElementById('k-scanned').textContent = R.scanned;
  document.getElementById('k-board').textContent = R.board_size;
  document.getElementById('k-watch').innerHTML = R.watchlist_covered + ' <span class="of">/ ' + R.watchlist_size + '</span>';
  document.getElementById('k-total').textContent = fmtMoney(R.total_implied_usd);
  document.getElementById('k-mult').textContent = fmtMult(R.global_multiple);

  /* ---------- board state + controls ---------- */

  var state = { q: '', cat: '', chain: '', watch: false, sort: 'rank' };
  var rows = R.rows;

  var catSel = document.getElementById('f-cat');
  var chainSel = document.getElementById('f-chain');
  var cats = {}, chains = {};
  rows.forEach(function (r) {
    if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });
  catSel.innerHTML = '<option value="">All categories</option>' + Object.keys(cats).sort().map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>';
  }).join('');
  chainSel.innerHTML = '<option value="">All chains</option>' + Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>';
  }).join('');

  var body = document.getElementById('board-body');
  var emptyEl = document.getElementById('board-empty');
  var countEl = document.getElementById('f-count');

  function visible() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.watch && !r.on_watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      if (key === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (key === 'change') return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d);
      if (key === 'readiness') return b.readiness - a.readiness;
      if (key === 'age') return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days);
      return a.rank - b.rank;
    });
    return out;
  }

  function chainChips(list) {
    var shown = list.slice(0, 2).map(function (c) { return '<span class="chain">' + esc(c) + '</span>'; }).join('');
    if (list.length > 2) shown += '<span class="chain more">+' + (list.length - 2) + '</span>';
    return shown;
  }

  function renderBoard() {
    var vis = visible();
    var maxLog = Math.log10(Math.max.apply(null, vis.map(function (r) { return r.implied_value_usd; }).concat([10])));
    body.innerHTML = vis.map(function (r) {
      var w = Math.max(7, Math.round(100 * Math.log10(Math.max(r.implied_value_usd, 10)) / maxLog));
      var top = r.rank <= 3 ? ' class="top' + r.rank + '"' : '';
      return '<tr' + top + ' data-slug="' + esc(r.slug) + '">' +
        '<td><span class="rank">' + r.rank + '</span></td>' +
        '<td><span class="pname"><span class="nm">' + esc(r.name) + '</span>' +
          (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '') +
          '</span></td>' +
        '<td class="cat">' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td><span class="chains">' + chainChips(r.chains) + '</span></td>' +
        '<td class="num">' + fmtMoney(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + fmtMult(r.multiple) + '</td>' +
        '<td class="num implied"><span class="bar" style="width:' + w + '%"></span><span class="val">' + fmtMoney(r.implied_value_usd) + '</span></td>' +
        '<td><span class="ready' + (r.readiness >= 70 ? ' hot' : '') + '"><span class="meter"><i style="width:' + r.readiness + '%"></i></span><span class="score">' + r.readiness + '</span></span></td>' +
        '</tr>';
    }).join('');
    emptyEl.hidden = vis.length > 0;
    countEl.innerHTML = 'Showing <b>' + vis.length + '</b> of ' + rows.length + ' ranked launches';
  }

  document.getElementById('f-q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('f-watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderBoard(); });
  document.getElementById('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  Array.prototype.forEach.call(document.querySelectorAll('th.sortable'), function (th) {
    th.addEventListener('click', function () {
      state.sort = th.getAttribute('data-sort');
      document.getElementById('f-sort').value = state.sort;
      renderBoard();
    });
  });
  body.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) location.hash = '#/p/' + tr.getAttribute('data-slug');
  });

  /* ---------- detail view ---------- */

  var detailEl = document.getElementById('view-detail');
  var boardEl = document.getElementById('view-board');
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  function splitStep(text) {
    var m = /^(.*?)\s+Cost:\s*(.+?)\.\s*Time:\s*(.+)$/.exec(text);
    if (!m) return { action: text, cost: null, time: null };
    return { action: m[1], cost: m[2], time: m[3].replace(/\.$/, '') };
  }

  /* The pricing equation's two evidence notes, worded so the arithmetic a reader can
     check is the arithmetic the model actually did: the growth line names the counted
     figure when the raw week ran past the model's cap band, and the multiple line
     never calls an empty sample a median. */
  function pctText(x) { return (x > 0 ? '+' : '') + x.toFixed(1) + '%'; }
  function growthNote(r) {
    if (r.change_7d == null) return 'no 7-day change reported, counted as 0.0%';
    if (Math.abs(r.change_7d - r.growth_pct) > 0.001) return 'the 7-day TVL change of ' + pctText(r.change_7d) + ', counted at ' + pctText(r.growth_pct) + ' — one week is capped, so a single spike cannot carry a price';
    return 'from the 7-day TVL change of ' + pctText(r.change_7d);
  }
  function multNote(r) {
    var cat = esc(r.category || 'Uncategorised');
    if (r.multiple_sample === 0) return 'no live ' + cat + ' token clears the sample bar in this snapshot, so the all-market median prices this row';
    if (r.multiple_sample === 1) return 'the one live ' + cat + ' token, shrunk hard toward the market median — a single name is a hint, not a price';
    return 'median of ' + r.multiple_sample + ' live ' + cat + ' tokens, shrunk to the market median';
  }

  function renderDetail(r) {
    var peers = (R.peers[r.category || 'Uncategorised'] || []);
    var multRow = null;
    R.multiples.forEach(function (m) { if (m.category === (r.category || 'Uncategorised')) multRow = m; });
    var readyWord;
    if (r.readiness >= 70) {
      readyWord = r.change_7d == null ? 'Hot — large and seasoned; no 7-day tape reported'
        : r.change_7d <= -1 ? 'Hot — large and seasoned; the last week cooled'
        : 'Hot — large, seasoned and moving';
    } else if (r.readiness >= 45) {
      readyWord = 'Building — worth a working position';
    } else {
      readyWord = 'Early — small or young; size positions down';
    }

    var peerRows = peers.map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.symbol ? ' <span class="flat">(' + esc(p.symbol) + ')</span>' : '') + '</td>' +
        '<td class="r">' + fmtMoney(p.tvl_usd) + '</td><td class="r">' + fmtMoney(p.mcap_usd) + '</td><td class="r">' + fmtMult(p.ratio) + '</td></tr>';
    }).join('');

    var steps = r.farm_steps.map(function (s, i) {
      var parts = splitStep(s);
      var chips = '';
      if (parts.cost) chips += '<span class="chip">Cost · ' + esc(parts.cost) + '</span>';
      if (parts.time) chips += '<span class="chip time">Time · ' + esc(parts.time) + '</span>';
      return '<li><span class="n">' + (i + 1) + '</span><span class="s-body">' + esc(parts.action) +
        (chips ? '<span class="chips">' + chips + '</span>' : '') + '</span></li>';
    }).join('');

    detailEl.innerHTML =
      '<button class="back" id="d-back">← Back to the board</button>' +
      '<section class="hero">' +
        '<div class="hero-main">' +
          '<div class="hero-rank"><span class="rk">RANK #' + r.rank + ' OF ' + R.board_size + '</span>' +
          (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '') + '</div>' +
          '<h1>' + esc(r.name) + '</h1>' +
          '<span class="slugline">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · records no token yet</span>' +
          '<div class="tagrow">' + r.chains.map(function (c) { return '<span class="chain">' + esc(c) + '</span>'; }).join('') + '</div>' +
        '</div>' +
        '<div class="hero-value"><span class="hv-label">Implied launch value</span>' +
          '<span class="hv">' + fmtMoney(r.implied_value_usd) + '</span>' +
          '<span class="hv-sub">' + fmtFull(r.implied_value_usd) + ' if it launched on this record</span></div>' +
      '</section>' +
      '<section class="statgrid">' +
        '<div class="stat"><span class="s-label">TVL</span><div class="s-value">' + fmtMoney(r.tvl_usd) + '</div><div class="s-sub">' + fmtFull(r.tvl_usd) + ' locked, per the snapshot</div></div>' +
        '<div class="stat"><span class="s-label">7-day TVL change</span><div class="s-value">' + fmtPct(r.change_7d) + '</div><div class="s-sub">the momentum the model prices in</div></div>' +
        '<div class="stat"><span class="s-label">Without a token for</span><div class="s-value">' + fmtAge(r.age_days) + '</div><div class="s-sub">' + (r.listed_at ? 'tracked by DefiLlama since ' + esc(r.listed_at) : 'listing date not reported') + '</div></div>' +
        '<div class="stat"><span class="s-label">Readiness</span><div class="s-value">' + r.readiness + ' / 100</div><div class="s-sub">' + readyWord + '</div></div>' +
      '</section>' +
      '<div class="cols">' +
        '<section class="panel"><h2>How this value is priced</h2>' +
          '<p class="p-sub">Every input is read from the snapshot. The multiple is what live ' + esc(r.category || 'uncategorised') + ' tokens actually trade at against their TVL.</p>' +
          '<div class="eq">' +
            '<div class="eq-row"><span class="e-name"><b>TVL</b>the protocol&rsquo;s own locked value</span><span class="e-val">' + fmtFull(r.tvl_usd) + '</span></div>' +
            '<div class="eq-row"><span class="e-op">×</span><span class="e-name"><b>Category multiple ' + fmtMult(r.multiple) + '</b>' + multNote(r) + '</span><span class="e-val">' + fmtMult(r.multiple) + '</span></div>' +
            '<div class="eq-row"><span class="e-op">×</span><span class="e-name"><b>Growth ' + fmtMult(r.growth_multiplier) + '</b>' + growthNote(r) + '</span><span class="e-val">' + fmtMult(r.growth_multiplier) + '</span></div>' +
            '<div class="eq-row"><span class="e-op">×</span><span class="e-name"><b>Seasoning ' + fmtMult(r.maturity_multiplier) + '</b>' + fmtAge(r.age_days) + ' without a token, against a 3-year yardstick</span><span class="e-val">' + fmtMult(r.maturity_multiplier) + '</span></div>' +
          '</div>' +
          '<div class="eq-total"><span class="t-name">Implied launch value</span><span class="t-val">' + fmtFull(r.implied_value_usd) + '</span></div>' +
          (peers.length ?
            '<h2 style="margin-top:20px">Priced against these live tokens</h2>' +
            '<p class="p-sub">Same category, token already trading — the market&rsquo;s own market-cap / TVL ratios. ' + (peers.length < r.multiple_sample ? 'The five largest by market cap are shown; the multiple&rsquo;s median counts all ' + r.multiple_sample + ' live names in the sample.' : 'Every live name in the sample is shown.') + '</p>' +
            '<table class="peers"><thead><tr><th>Live protocol</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">MCap / TVL</th></tr></thead><tbody>' + peerRows + '</tbody></table>'
            : '<p class="p-sub" style="margin-top:16px">No live protocol in this category clears the sample bar, so this row is priced at the all-market median multiple of ' + fmtMult(R.global_multiple) + '.</p>') +
        '</section>' +
        '<section class="panel"><h2>The farm plan</h2>' +
          '<p class="p-sub">Concrete steps, in order, with what they cost and how long they take. One wallet, real usage, no Sybil splitting.</p>' +
          '<div class="farmhead">' +
            '<span class="chip cap">Working capital · ' + fmtFull(r.farm_capital_usd) + '</span>' +
            '<span class="chip cap">Cheapest chain · ' + esc(r.farm_chain) + '</span>' +
            '<span class="chip cap">Season · about 10 weeks</span>' +
          '</div>' +
          '<ol class="steps">' + steps + '</ol>' +
        '</section>' +
      '</div>';

    document.getElementById('d-back').addEventListener('click', function () {
      location.hash = '#/';
    });
    window.scrollTo(0, 0);
  }

  /* ---------- routing ---------- */

  function applyFilterHash(params) {
    state.cat = params.get('cat') || '';
    state.chain = params.get('chain') || '';
    state.watch = params.get('watch') === '1';
    state.q = params.get('q') || '';
    state.sort = params.get('sort') || 'rank';
    catSel.value = state.cat;
    chainSel.value = state.chain;
    document.getElementById('f-watch').checked = state.watch;
    document.getElementById('f-q').value = state.q;
    document.getElementById('f-sort').value = state.sort;
  }

  function route() {
    var hash = location.hash || '#/';
    if (hash.indexOf('#/p/') === 0) {
      var r = bySlug[decodeURIComponent(hash.slice(4))];
      if (r) {
        renderDetail(r);
        boardEl.hidden = true;
        detailEl.hidden = false;
        return;
      }
    }
    if (hash.indexOf('#/f') === 0) {
      var at = hash.indexOf('?');
      applyFilterHash(new URLSearchParams(at >= 0 ? hash.slice(at + 1) : ''));
    }
    detailEl.hidden = true;
    boardEl.hidden = false;
    renderBoard();
  }

  window.addEventListener('hashchange', route);
  route();
})();
