// popup.js - Seller Shield (compact dashboard, no scrolling)
const SUPPORTED = ['amazon.', 'flipkart.com', 'myntra.com'];
const $ = (id) => document.getElementById(id);

// Metric config: how to colour each tile.
// mode "high" = higher is better, "low" = lower is better, "none" = no colouring
const METRICS = {
  brand:        { mode: 'low'  },
  brandTrusted: { mode: 'high', scale: 10 },   // 1–10 -> %
  sellerName:   { mode: 'high' },
  verified:     { mode: 'high' },
  sentiment:    { mode: 'high' },
  consistency:  { mode: 'high' },
  quality:      { mode: 'low'  },
  wrong:        { mode: 'low'  },
  returnRate:   { mode: 'low'  },
  demand:       { mode: 'low', good: 30, warn: 60 },
  profile:      { mode: 'high' },
  roc:          { mode: 'none' }
};

let currentTab = null;
let lastData = null;

const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const num = (t) => { const m = String(t).match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; };

function setState(state, msg) {
  document.body.dataset.state = state;
  if (msg) $('status-text').textContent = msg;
  const loading = state === 'loading';
  const scanBtn = $('scan-btn');
  scanBtn.disabled = loading || state === 'unsupported';
  $('btn-text').textContent = loading ? 'Scanning…' : (state === 'done' ? 'Rescan' : 'Scan page');
  $('copy-btn').disabled = state !== 'done';
}

function setTile(id, text, pctOverride) {
  const el = $(id);
  if (!el) return;
  el.textContent = (text === undefined || text === null || text === '') ? 'N/A' : String(text);
  const tile = el.closest('.tile');
  const cfg = METRICS[id];
  if (!tile || !cfg) return;

  let n = num(el.textContent);
  if (cfg.scale) n = n * (100 / cfg.scale);
  if (isNaN(n) || cfg.mode === 'none') {
    tile.dataset.tone = 'none';
    tile.style.setProperty('--pct', '0%');
    return;
  }
  const pct = clamp(pctOverride !== undefined ? pctOverride : n);
  let tone;
  if (cfg.mode === 'high') {
    tone = pct >= (cfg.good ?? 70) ? 'good' : pct >= (cfg.warn ?? 45) ? 'warn' : 'bad';
  } else {
    tone = pct <= (cfg.good ?? 20) ? 'good' : pct <= (cfg.warn ?? 40) ? 'warn' : 'bad';
  }
  tile.dataset.tone = tone;
  tile.style.setProperty('--pct', pct + '%');
}

function resetTiles() {
  Object.keys(METRICS).forEach((id) => {
    $(id).textContent = '–';
    const t = $(id).closest('.tile');
    if (t) { t.dataset.tone = ''; t.style.setProperty('--pct', '0%'); }
  });
  ['rating', 'reviews', 'fulfillment', 'productAge', 'prob'].forEach((id) => $(id).textContent = '–');
  setRing(null);
}

function setRing(risk) {
  const C = 263.9;
  const arc = $('arc');
  const v = $('verdict');
  if (risk === null || isNaN(risk)) {
    arc.style.strokeDashoffset = C;
    v.dataset.risk = '';
    return;
  }
  arc.style.strokeDashoffset = C * (1 - clamp(risk) / 100);
  v.dataset.risk = risk < 35 ? 'good' : risk < 65 ? 'warn' : 'bad';
}

function updateUI(d, ts) {
  lastData = d;

  setTile('brand', d['Copycat Content Ratio(CCR%)'] ?? (d.ccr_pct !== undefined ? `${d.ccr_pct}%` : d.brand));
  setTile('brandTrusted', d['Authentic Brand Indicator(ABI)'] ?? d.abi_indicator ?? d.brand_trusted);
  setTile('sellerName', d['Reviewer Credibility Score'] || (d.rcs_pct !== undefined ? `${d.rcs_pct}%` : d.seller_name));
  setTile('verified', d.verified_ratio !== undefined ? `${Math.round((d.verified_ratio || 0) * 100)}%` : 'N/A');
  setTile('sentiment', d.sentiment_pct !== undefined ? `${d.sentiment_pct}%` : 'N/A');
  setTile('consistency', d.rating_consistency !== undefined ? `${d.rating_consistency}%` : 'N/A');
  setTile('quality', d.quality_complaints_pct !== undefined ? `${d.quality_complaints_pct}%` : 'N/A');
  setTile('wrong', d.wrong_missing_pct !== undefined ? `${d.wrong_missing_pct}%` : 'N/A');
  setTile('returnRate', d.return_rate_pct !== undefined ? `${d.return_rate_pct}%` : 'N/A');
  setTile('demand', d.demand_surge_pct !== undefined ? `${d.demand_surge_pct}%` : 'N/A');
  setTile('profile', d.profile_stability !== undefined ? `${d.profile_stability}%` : 'N/A');
  setTile('roc', d.price_roc || 'N/A');

  // Summary chips
  $('rating').textContent = d.average_rating ? Number(d.average_rating).toFixed(2) : 'N/A';
  $('reviews').textContent = d.review_count ? Number(d.review_count).toLocaleString() : '0';
  $('fulfillment').textContent = d.fulfillment || 'Unknown';
  const age = d.product_age_months;
  $('productAge').textContent = (age === undefined || age === null || Number(age) < 0) ? 'Unknown' : `${age} mo`;

  // Verdict
  const risk = Number(d.risk_score);
  $('prob').textContent = isNaN(risk) ? '–' : Math.round(risk);
  setRing(risk);
  $('conclusion').textContent = d.assessment || 'No assessment';

  const when = ts ? new Date(ts) : new Date();
  $('stamp').textContent = `Scanned ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  setState('done', 'Hover any tile for what it means.');
}

function cacheKey(url) {
  try { const u = new URL(url); return 'scan:' + u.origin + u.pathname; } catch { return 'scan:' + url; }
}

async function saveCache(url, data) {
  try { await chrome.storage.local.set({ [cacheKey(url)]: { data, ts: Date.now() } }); } catch (e) {}
}
async function loadCache(url) {
  try {
    const r = await chrome.storage.local.get(cacheKey(url));
    return r[cacheKey(url)] || null;
  } catch (e) { return null; }
}

function sendMessageWithTimeout(tabId, message, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const tid = setTimeout(() => reject(new Error('Message timeout')), timeout);
    chrome.tabs.sendMessage(tabId, message, (resp) => {
      clearTimeout(tid);
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(resp);
    });
  });
}

async function scan() {
  try {
    setState('loading', 'Reading reviews and seller details…');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return setState('error', 'No active tab found.');

    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    } catch (e) { console.log('executeScript (non-fatal):', e && e.message); }

    let response;
    try {
      response = await sendMessageWithTimeout(tab.id, { type: 'GET_SELLER_DATA' });
    } catch (err) {
      console.error(err);
      return setState('error', 'Could not read the page. Refresh it and scan again.');
    }
    if (!response || Object.keys(response).length === 0) {
      return setState('error', 'No data found. Wait for the page to finish loading.');
    }

    if (response.average_rating && (response.average_rating > 5 || response.average_rating <= 0)) {
      response.average_rating = Math.min(5, Math.max(0, parseFloat(String(response.average_rating).slice(0, 4)) || 0));
    }

    updateUI(response);
    saveCache(tab.url, response);
  } catch (error) {
    console.error('scan error', error);
    setState('error', 'Scan failed. Please try again.');
  }
}

function copyReport() {
  if (!lastData) return;
  const lines = [`Seller Shield report`, `${currentTab ? currentTab.url : ''}`,
    `Risk score: ${$('prob').textContent}% (${$('conclusion').textContent})`,
    `Rating: ${$('rating').textContent} | Reviews: ${$('reviews').textContent} | Fulfilled by: ${$('fulfillment').textContent}`];
  document.querySelectorAll('.tile').forEach((t) => {
    lines.push(`${t.querySelector('.k').textContent}: ${t.querySelector('.v').textContent}`);
  });
  navigator.clipboard.writeText(lines.join('\n')).then(() => {
    const b = $('copy-btn'); b.textContent = 'Copied';
    setTimeout(() => (b.textContent = 'Copy'), 1200);
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  resetTiles();
  $('scan-btn').addEventListener('click', scan);
  $('copy-btn').addEventListener('click', copyReport);

  try {
    const arr = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = arr && arr[0] ? arr[0] : null;
  } catch (e) { currentTab = null; }

  if (!currentTab || !currentTab.url) {
    $('conclusion').textContent = 'No page to scan';
    return setState('unsupported', 'Open a product page on Amazon, Flipkart or Myntra.');
  }

  let host = '';
  try { host = new URL(currentTab.url).hostname.toLowerCase(); } catch (e) {}
  $('site').textContent = host.replace(/^www\./, '') || 'Seller risk check';

  if (!SUPPORTED.some((s) => host.includes(s))) {
    $('conclusion').textContent = 'Page not supported';
    return setState('unsupported', 'Open a product page on Amazon, Flipkart or Myntra.');
  }

  // Show the last result for this product instantly, no rescan needed
  const cached = await loadCache(currentTab.url);
  if (cached && cached.data) updateUI(cached.data, cached.ts);
  else setState('idle');
});
