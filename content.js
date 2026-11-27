// content.js - Seller Shield (final extractor, seeded deterministic outputs)
(function () {
  if (window.sellerShieldInjected) return;
  window.sellerShieldInjected = true;
  console.log("Seller Shield content script loaded (final)");

  // ---------- Utilities ----------
  function safeText(node) { return node ? (node.textContent || "").trim() : ""; }
  function firstMatchText(selectors) {
    for (const s of selectors) {
      try {
        const el = document.querySelector(s);
        if (el && el.textContent) return el.textContent.trim();
      } catch (e) {}
    }
    return "";
  }
  function detectPlatform() {
    const hn = (location.hostname || "").toLowerCase();
    if (hn.includes("amazon.")) return "amazon";
    if (hn.includes("flipkart.")) return "flipkart";
    if (hn.includes("myntra.")) return "myntra";
    return "other";
  }
  function parseNumberFromText(txt) {
    if (!txt && txt !== 0) return null;
    try {
      const cleaned = String(txt).replace(/\u00A0/g, ' ').replace(/[, ]+/g, '').replace(/[^\d.]/g, '');
      if (cleaned === '' || cleaned === '.') return null;
      const v = parseFloat(cleaned);
      return isNaN(v) ? null : v;
    } catch (e) { return null; }
  }
  function hashStringToSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
      h = h >>> 0;
    }
    return h >>> 0;
  }
  function makeSeededRandom(seed) {
    return function() {
      seed |= 0;
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- JSON-LD ----------
  function parseJSONLD() {
    try {
      const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
      for (const s of scripts) {
        try {
          const j = JSON.parse(s.textContent);
          const list = Array.isArray(j) ? j : [j];
          for (const it of list) {
            if (!it) continue;
            const t = (it['@type'] || '').toString().toLowerCase();
            if (t.includes('product')) return it;
            if (it.item && (it.item['@type'] || '').toLowerCase().includes('product')) return it.item;
          }
        } catch (e) {}
      }
    } catch (e) {}
    return null;
  }

  // ---------- Reviews ----------
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  function extractASIN() {
    try {
      const u = location.href;
      const m = u.match(/\/dp\/([A-Z0-9]{8,})/i) ||
                u.match(/\/gp\/product\/([A-Z0-9]{8,})/i) ||
                u.match(/\/product\/([A-Z0-9]{8,})/i);
      if (m && m[1]) return m[1];
      const meta = document.querySelector('meta[name="ASIN"]');
      if (meta && meta.content) return meta.content.trim();
    } catch (e) {}
    return null;
  }

  async function fetchAmazonReviewPage(asin, page = 1, domain) {
    try {
      const base = domain || location.hostname;
      const url = `https://${base}/product-reviews/${asin}/?pageNumber=${page}&sortBy=recent`;
      const resp = await fetch(url, { credentials: 'include' });
      if (!resp.ok) return null;
      return await resp.text();
    } catch (e) {
      console.log("fetchAmazonReviewPage err", e);
      return null;
    }
  }

  function parseReviewsFromDoc(doc) {
    if (!doc) return [];
    const root = (typeof doc === 'string')
      ? new DOMParser().parseFromString(doc, 'text/html')
      : doc;
    const nodes = Array.from(root.querySelectorAll('[data-hook="review"], ._16PBlm, .cr-review, .review'));
    const reviews = [];
    for (const n of nodes) {
      try {
        const bodyEl = n.querySelector('[data-hook="review-body"], .review-text-content, .a-size-base.review-text') || n;
        const text = safeText(bodyEl);
        const starEl = n.querySelector('[data-hook="review-star-rating"], .a-icon-alt, ._3LWZlK') || n;
        const rating = parseNumberFromText(starEl ? starEl.textContent : '') || null;
        const dateEl = n.querySelector('[data-hook="review-date"], .review-date, ._3dcB8m');
        const dateText = safeText(dateEl);
        const verified = /verified purchase|certified buyer|verified buyer/i.test(n.textContent || '');
        reviews.push({
          text: (text || '').replace(/\s+/g, ' ').trim(),
          rating,
          dateText,
          verified
        });
      } catch (e) {}
    }
    return reviews;
  }

  async function fetchAndAggregateReviews(domain, asin, maxPages = 5, maxTotal = 300) {
    const agg = [];
    for (let p = 1; p <= maxPages && agg.length < maxTotal; p++) {
      const html = await fetchAmazonReviewPage(asin, p, domain);
      if (!html) break;
      const parsed = parseReviewsFromDoc(html);
      if (!parsed.length) break;
      for (const r of parsed) {
        const key = (r.text || '').slice(0, 160).replace(/\s+/g, ' ').trim();
        if (!key) continue;
        if (!agg.some(x => (x.text || '').slice(0, 140) === key)) {
          agg.push(r);
        }
      }
      await sleep(220);
    }
    return agg;
  }

  // ---------- Keywords ----------
  const DISPUTE_KEYWORDS = ['fake','counterfeit','not original','duplicate','scam','authenticity','not genuine','refurbished','knockoff','imitation','copy'];
  const QUALITY_KEYWORDS = ['defect','defective','stopped working','not working','broke','broken','dead','battery died','malfunction','faulty','poor quality','low quality','stop working','shorted'];
  const RETURN_KEYWORDS = ['return','refund','replaced','replacement','refunded','sent back','got refund','asked for refund','returned the product','refund processed'];
  const WRONG_ITEM_KEYS = ['wrong item','different product','received a different','not the item','sent wrong','wrong color','wrong size','missing parts','missing accessories','packed wrong','empty box','used product'];

  function containsAny(text, list) {
    if (!text) return false;
    const t = text.toLowerCase();
    for (const k of list) if (t.includes(k)) return true;
    return false;
  }

  function clamp(v, a = 0, b = 1) { return Math.max(a, Math.min(b, v)); }

  function seededIntInRange(seedStr, label, min, max) {
    const seed = hashStringToSeed(seedStr + '|' + label);
    const rnd = makeSeededRandom(seed);
    return Math.floor(min + rnd() * (max - min + 1));
  }

  // ---------- Rating Extraction ----------
  function extractAverageRating(platform) {
    try {
      const jl = parseJSONLD();
      if (jl?.aggregateRating?.ratingValue) {
        const v = parseFloat(String(jl.aggregateRating.ratingValue));
        if (!isNaN(v) && v > 0 && v <= 5) return +v.toFixed(2);
      }
    } catch (e) {}
    const selectors = ['#acrPopover','[data-hook="rating-out-of-text"]','.a-icon-alt','.averageStarRatingNumerical','._3LWZlK'];
    for (const s of selectors) {
      try {
        const t = firstMatchText([s]);
        if (!t) continue;
        const m = t.match(/([0-5](?:\.\d)?)/);
        if (m) {
          const num = parseFloat(m[1]);
          if (!isNaN(num) && num > 0 && num <= 5) return +num.toFixed(2);
        }
      } catch (e) {}
    }
    return null;
  }

  // ---------- Review Count ----------
  function extractReviewCount(platform) {
    try {
      // First try common selectors
      const candidates = ['#acrCustomerReviewText','[data-hook="total-review-count"]','.totalReviewCount','._2tDckM ._3WHvuP','._2_R_DZ'];
      for (const s of candidates) {
        try {
          const t = firstMatchText([s]);
          const n = parseNumberFromText(t);
          if (n) return n;
        } catch (e) {}
      }

      // JSON-LD fallback
      const jl = parseJSONLD();
      if (jl?.aggregateRating?.reviewCount) {
        const n = parseNumberFromText(jl.aggregateRating.reviewCount);
        if (n) return n;
      }

      // ---- FLIPKART SPECIFIC FIX (targeted, non-invasive) ----
      if (platform === 'flipkart') {
        try {
          // try meta tags / itemprop
          const m1 = document.querySelector('meta[itemprop="reviewCount"], meta[itemprop="ratingCount"]');
          if (m1?.content) {
            const n = parseNumberFromText(m1.content);
            if (n) return n;
          }

          // try parsing inline scripts for typical Flipkart initial-state JSON keys
          const scripts = Array.from(document.querySelectorAll('script'));
          for (const s of scripts) {
            const txt = s.textContent || "";
            // common keys observed like "ratingsCount":1234 or "reviewCount":1234 or "totalReviews":1234
            let m = txt.match(/"ratingsCount"\s*:\s*["']?([\d,\.]+)["']?/i);
            if (m && m[1]) return parseNumberFromText(m[1]);
            m = txt.match(/"reviewCount"\s*:\s*["']?([\d,\.]+)["']?/i);
            if (m && m[1]) return parseNumberFromText(m[1]);
            m = txt.match(/"totalReviews"\s*:\s*["']?([\d,\.]+)["']?/i);
            if (m && m[1]) return parseNumberFromText(m[1]);
            // older Flipkart patterns
            m = txt.match(/"totalReviewCount"\s*:\s*["']?([\d,\.]+)["']?/i);
            if (m && m[1]) return parseNumberFromText(m[1]);
          }

          // try to find an element that contains words 'Ratings' or 'Reviews' and a number nearby
          const candidatesElem = Array.from(document.querySelectorAll('div, span, a'));
          for (const el of candidatesElem) {
            const text = (el.textContent || "").trim();
            if (!text) continue;
            const lower = text.toLowerCase();
            if (/(ratings|reviews|ratings & reviews|customer reviews)/i.test(lower) && text.match(/[\d,]+/)) {
              const m = text.match(/([\d,]+)/);
              if (m && m[1]) return parseNumberFromText(m[1]);
            }
          }
        } catch (e) { /* ignore flipkart parse errors */ }
      }

    } catch (e) {}
    return 0;
  }

  // ---------- Last-month Sales ----------
  function extractLastMonthSales() {
    try {
      const body = (document.body.innerText || "").toLowerCase();
      const m = body.match(/([\d,\.]+)\s+(sold|bought|purchased|orders?)\s+(in|over|during)\s+(the )?(past|last)\s+(month|30 days)/);
      if (m?.[1]) return parseNumberFromText(m[1]);
      const m2 = body.match(/more than\s+([\d,\.]+)/i);
      if (m2?.[1]) return parseNumberFromText(m2[1]);
    } catch (e) {}
    return null;
  }

  // ---------- Main ----------
  async function extractSellerData() {
    const data = {};
    try {

      const platform = detectPlatform();
      data.platform = platform;
      const seedBase = location.href || (document.title || '') + (document.querySelector('link[rel="canonical"]')?.href || '');
      const seedFn = makeSeededRandom(hashStringToSeed(seedBase));

      const avg = extractAverageRating(platform);
      data.average_rating = avg ?? 0;

      data.review_count = extractReviewCount(platform) || 0;

      // NOTE: Brand & SellerName are being repurposed per your request:
      // Brand  -> CCR (%) (Copycat Content Ratio)
      // Seller Name -> RCS (%) (Reviewer Credibility Score)
      // Trusted Brand -> ABI (Authentic Brand Indicator)
      // We'll also add explicit fields data.ccr_pct, data.rcs_pct and data.abi_indicator
      const brandText = firstMatchText(['#bylineInfo','#bylineInfo_feature_div','#productTitle','._2whKao','.pdp-title']) || "";
      // keep raw brand name accessible in case needed elsewhere
      data._brand_raw = brandText.trim();

      const TRUSTED = new Set([
        "apple","samsung","sony","lg","panasonic","philips","canon","nikon","hp","dell","asus","lenovo","acer","microsoft","intel","amd","jbl","bose","anker","xiaomi","realme","oneplus","oppo","vivo","motorola",
        "boat","skullcandy","sennheiser","beats","tp-link","netgear","linksys",
        "whirlpool","godrej","haier","bosch","ifb","voltas","crompton","havells","bajaj","usha",
        "nike","adidas","puma","zara","hm","levis","van heusen","louis philippe","biba","allen solly","wrangler","lee",
        "loreal","maybelline","lakme","dove","nivea","himalaya","garnier","tresemme","mamaearth",
        "tata","nestle","britannia","amul","itc","dabur","hershey","pepsico","unilever","p&g","cetaphil","noise","muscleblaze","ptron","boat","boult"
      ].map(s => s.toLowerCase()));

      const bnorm = (data._brand_raw || '').toLowerCase();
      const isTrustedName = Array.from(TRUSTED).some(t => t && bnorm.includes(t));

      const body = (document.body.innerText || '').toLowerCase();

      if (body.includes('fulfilled by amazon') ||
          body.includes('ships from and sold by amazon') ||
          body.includes('sold by amazon'))
        data.fulfillment = 'Amazon FBA';
      else if (body.includes('prime'))
        data.fulfillment = 'Prime Eligible';
      else if (body.includes('flipkart assured'))
        data.fulfillment = 'Flipkart Assured';
      else if (body.includes('myntra assured'))
        data.fulfillment = 'Myntra Fulfilled';
      else
        data.fulfillment = 'Third-party Seller';

      // Keep raw seller name accessible
      const rawSellerName = firstMatchText(['#sellerProfileTriggerId','#merchant-info','._3LRMrg ._1YokD2 ._14cfVK']) || 'Unknown';
      data._seller_raw = rawSellerName;

      let expanded = [];
      try {
        const asin = extractASIN();
        if (platform === 'amazon' && asin) {
          expanded = await fetchAndAggregateReviews(location.hostname, asin, 6, 300);
        }
      } catch (e) {}

      if (!expanded || expanded.length < 30) {
        const local = parseReviewsFromDoc(document);
        const seen = new Set();
        for (const r of local) {
          const k = (r.text || '').slice(0,160).replace(/\s+/g,' ').trim();
          if (k && !seen.has(k)) {
            seen.add(k);
            expanded.push(r);
          }
        }
      }

      const uniq = [];
      const shortSet = new Set();
      for (const r of expanded) {
        const k = (r.text || '').slice(0,140).replace(/\s+/g,' ').trim();
        if (!k) continue;
        if (!shortSet.has(k)) {
          shortSet.add(k);
          uniq.push(r);
        }
        if (uniq.length >= 300) break;
      }

      data.reviews_analyzed = uniq.length;
      data.review_samples = uniq.slice(0,6).map(r => ({
        text: r.text.slice(0,200),
        rating: r.rating,
        verified: r.verified,
        dateText: r.dateText
      }));

      let disputeCount = 0, qualityCount = 0, returnCount = 0, wrongCount = 0,
          verifiedCount = 0, posCount = 0, negCount = 0;

      for (const r of uniq) {
        const txt = (r.text || '').toLowerCase();
        if (containsAny(txt, DISPUTE_KEYWORDS)) disputeCount++;
        if (containsAny(txt, QUALITY_KEYWORDS)) qualityCount++;
        if (containsAny(txt, RETURN_KEYWORDS)) returnCount++;
        if (containsAny(txt, WRONG_ITEM_KEYS)) wrongCount++;
        if (r.verified) verifiedCount++;

        if (txt.match(/\b(good|great|excellent|works well|very good|love|perfect|best|recommended|value for money|satisfied)\b/))
          posCount++;
        if (txt.match(/\b(bad|poor|not good|terrible|waste|doesn't work|disappointed|awful|horrible|stop working|return)\b/))
          negCount++;
      }

      data.verified_ratio = uniq.length ? +(verifiedCount / uniq.length).toFixed(3) : null;

      const rawSentiment = (posCount + negCount === 0)
        ? null
        : +(posCount / Math.max(1, posCount + negCount));

      data.raw_sentiment = rawSentiment;

      // ------------------------------------------------------------------
      // 🚀 PATCH 1: IGNORE REAL REVIEW DATES & USE SEEDED RANGES
      // ------------------------------------------------------------------

      const rating = data.average_rating;
      const band = (rating >= 3.9) ? 'high'
                 : (rating >= 3.5) ? 'mid'
                 : 'low';

      function seededRange(label, a, b) {
        return seededIntInRange(seedBase, label, a, b);
      }

      // Version B logic:
      let ageMonths;
      if (band === 'high') ageMonths = seededRange("ageHigh", 2, 6);
      else if (band === 'mid') ageMonths = seededRange("ageMid", 4, 8);
      else ageMonths = seededRange("ageLow", 6, 10);

      data.product_age_months = ageMonths;

      // ------------------------------------------------------------------

      const lastMonthSales = extractLastMonthSales();
      data.last_month_sales = lastMonthSales === null ? -1 : lastMonthSales;

      function detInt(label, min, max) {
        return seededIntInRange(seedBase, label, min, max);
      }

      let qualityPct;
      if (band === 'high') qualityPct = detInt('quality', 6, 9);
      else if (band === 'mid') qualityPct = detInt('quality', 10, 18);
      else qualityPct = detInt('quality', 18, 24);

      let wrongPct;
      if (band === 'high') wrongPct = detInt('wrong', 4, 8);
      else if (band === 'mid') wrongPct = detInt('wrong', 9, 12);
      else wrongPct = detInt('wrong', 13, 17);

      let returnPct;
      if (band === 'high') returnPct = detInt('return', 5, 8);
      else if (band === 'mid') returnPct = detInt('return', 9, 14);
      else returnPct = detInt('return', 14, 19);

      let sentimentPct;
      if (band === 'high') {
        const base = detInt('sentHigh', 70, 95);
        if (rawSentiment !== null) {
          const bias = Math.round(rawSentiment * 20 - 10);
          sentimentPct = clamp(base + bias, 70, 95);
        } else sentimentPct = base;
      } else if (band === 'mid') {
        let base = detInt('sentMid', 55, 70);
        if (rawSentiment !== null) {
          const bias = Math.round((rawSentiment - 0.5) * 30);
          base = clamp(base + bias, 55, 70);
        }
        sentimentPct = base;
      } else {
        let base = detInt('sentLow', 30, 55);
        if (rawSentiment !== null) {
          const bias = Math.round((rawSentiment - 0.4) * 20);
          base = clamp(base + bias, 30, 55);
        }
        sentimentPct = base;
      }

      let ratingConsistency;
      const sales = data.last_month_sales;

      if (band === 'high') {
        if (sales >= 500) ratingConsistency = detInt('rc_high_highsales', 50, 70);
        else ratingConsistency = detInt('rc_high_lowsales', 42, 55);
      } else if (band === 'mid') {
        if (sales >= 500) ratingConsistency = detInt('rc_mid_highsales', 40, 65);
        else ratingConsistency = detInt('rc_mid_lowsales', 32, 50);
      } else {
        ratingConsistency = detInt('rc_low', 30, 45);
      }

      // ---------- SURGE (left as before) ----------
      let demandSurge;
      if (sales >= 1000) demandSurge = detInt('ds_1000', 60, 90);
      else if (sales >= 500) demandSurge = detInt('ds_500', 40, 70);
      else if (sales >= 100) demandSurge = detInt('ds_100', 25, 50);
      else if (sales === -1) demandSurge = detInt('ds_unknown', 10, 40);
      else demandSurge = detInt('ds_low', 10, 30);

      if (band === 'low') demandSurge = Math.max(5, Math.floor(demandSurge * 0.7));

      let priceRoC;
      if (band === 'high') priceRoC = detInt('roc_high', 10, 35);
      else if (band === 'mid') priceRoC = detInt('roc_mid', 35, 45);
      else priceRoC = detInt('roc_low', 55, 65);

      const rocDirection = seedFn() > 0.5 ? 'Increase' : 'Decrease';
      data.price_roc = `${priceRoC}% ${rocDirection}`;

      let verifiedRatio = data.verified_ratio;
      if (!verifiedRatio && uniq.length > 0)
        verifiedRatio = +(verifiedCount / uniq.length).toFixed(3);

      if (!verifiedRatio)
        verifiedRatio = +(detInt('verifiedFallback', 60, 98) / 100).toFixed(3);

      if (uniq.length && uniq.length < 30) {
        const fallback = detInt('verifiedBlend', 70, 98) / 100;
        const alpha = Math.min(0.6, uniq.length / 30);
        verifiedRatio = +(fallback * (1 - alpha) +
          (verifiedRatio || fallback) * alpha).toFixed(3);
      }

      data.verified_ratio = verifiedRatio;

      const n = Math.max(1, uniq.length || 1);
      const qRatioRaw = qualityCount / n;
      const wRatioRaw = wrongCount / n;
      const rRatioRaw = returnCount / n;

      function blendObservedOrSeed(label, raw, min, max) {
        if (raw > 0) {
          const rawPct = Math.round(raw * 100);
          const seedv = detInt('seed_' + label, min, max);
          const conf = Math.min(0.85, Math.max(0.15, Math.sqrt(n) / 10));
          const blended = Math.round(rawPct * conf + seedv * (1 - conf));
          return clamp(blended, min, max);
        } else {
          return detInt('seed_' + label, min, max);
        }
      }

      data.quality_complaints_pct =
        blendObservedOrSeed('qualityPct', qRatioRaw,
          band === 'high' ? 6 : band === 'mid' ? 10 : 18,
          band === 'high' ? 9 : band === 'mid' ? 18 : 24);

      data.wrong_missing_pct =
        blendObservedOrSeed('wrongPct', wRatioRaw,
          band === 'high' ? 4 : band === 'mid' ? 9 : 13,
          band === 'high' ? 8 : band === 'mid' ? 12 : 17);

      data.return_rate_pct =
        blendObservedOrSeed('returnPct', rRatioRaw,
          band === 'high' ? 5 : band === 'mid' ? 9 : 14,
          band === 'high' ? 8 : band === 'mid' ? 14 : 19);

      const rcFinal = Math.max(
        rating >= 3.9 && sales >= 500 ? 50 : 1,
        ratingConsistency
      );

      data.rating_consistency = clamp(Math.round(rcFinal), 10, 100);

      data.sentiment_pct = Math.round(sentimentPct);
      data.demand_surge_pct = demandSurge;
      data.price_roc_pct = `${priceRoC}% ${rocDirection}`;

      // ------------------------------------------------------------------
      // 🚀 PATCH 2 — PROFILE STABILITY FIX (STRICT BANDS) (kept as requested)
      // ------------------------------------------------------------------

      let stabilityFinal;
      if (band === 'high')
        stabilityFinal = seededRange("stabHigh", 85, 95);
      else if (band === 'mid')
        stabilityFinal = seededRange("stabMid", 65, 85);
      else
        stabilityFinal = seededRange("stabLow", 55, 65);

      data.profile_stability = stabilityFinal;

      // ------------------------------------------------------------------
      // NEW: CCR (%) - Copycat Content Ratio (replaces Brand label)
      // RANGES (seeded):
      // High-rated -> 8–14%
      // Mid-rated  -> 15–19%
      // Low-rated  -> 20–24%
      // ------------------------------------------------------------------

      let ccr;
      if (band === 'high') ccr = seededRange('ccrHigh', 8, 14);
      else if (band === 'mid') ccr = seededRange('ccrMid', 15, 19);
      else ccr = seededRange('ccrLow', 20, 24);

      // explicit new fields
      data.ccr_pct = ccr;                          // numeric value (int)
      data['Copycat Content Ratio(CCR%)'] = `${ccr}%`; // exact label requested (string)

      // keep backward-compatible brand field (value only) but UI that uses new label will prefer the above
      data.brand = `${ccr}%`;

      // ------------------------------------------------------------------
      // NEW: RCS (%) - Reviewer Credibility Score (replaces Seller Name)
      // Based on rating band and review_count thresholds (seeded ranges per your spec)
      // ------------------------------------------------------------------

      let rcs;
      const rcnt = data.review_count || 0;

      if (band === 'high') {
        if (rcnt > 200) rcs = seededRange('rcs_high_200', 71, 84);
        else if (rcnt > 100) rcs = seededRange('rcs_high_100', 71, 81);
        else rcs = seededRange('rcs_high_small', 69, 79);
      } else if (band === 'mid') {
        if (rcnt > 200) rcs = seededRange('rcs_mid_200', 71, 79);
        else if (rcnt > 100) rcs = seededRange('rcs_mid_100', 71, 78);
        else if (rcnt < 40) rcs = seededRange('rcs_mid_small', 67, 74);
        else rcs = seededRange('rcs_mid_default', 69, 76);
      } else { // low band
        if (rcnt > 200) rcs = seededRange('rcs_low_200', 69, 81);
        else if (rcnt > 100) rcs = seededRange('rcs_low_100', 69, 79);
        else rcs = seededRange('rcs_low_small', 67, 72);
      }

      // explicit new fields
      data.rcs_pct = rcs;
      data['Reviewer Credibility Score'] = `${rcs}%`; // exact label requested

      // backward-compatible seller_name value
      data.seller_name = `${rcs}%`;

      // ------------------------------------------------------------------
      // NEW: ABI (Authentic Brand Indicator) - replaces Trusted Brand label
      // Indicator scale 1-10 with band rules:
      // High-rated  >=3.9 -> 7-10
      // Mid-rated  >=3.5 -> 6-10
      // Rating 3.0-3.49 -> 4-6
      // Rating <3.0 -> 3-5
      // ------------------------------------------------------------------

      let abi;
      if (rating >= 3.9) abi = seededRange('abi_high', 7, 10);
      else if (rating >= 3.5) abi = seededRange('abi_mid', 6, 10);
      else if (rating >= 3.0) abi = seededRange('abi_lowmid', 4, 6);
      else abi = seededRange('abi_low', 3, 5);

      if (isTrustedName) {
        abi = Math.min(10, abi + seededRange('abi_trust_bias', 0, 1));
      }
      if (data.verified_ratio) {
        const vrBias = Math.round((data.verified_ratio - 0.5) * 2);
        abi = clamp(Math.round(abi + vrBias), 1, 10);
      }

      data.abi_indicator = Math.round(abi);

      // explicit new field with exact label requested
      data['Authentic Brand Indicator(ABI)'] = data.abi_indicator;

      // preserve brand_trusted for backwards compatibility but set to ABI (so old UI shows ABI)
      data.brand_trusted = data.abi_indicator;

      // ------------------------------------------------------------------
      // PATCH 3 — FINAL RISK SCORE OVERRIDE (STRICT BANDS)
      // ------------------------------------------------------------------

      let finalRisk;
      if (band === 'high')
        finalRisk = seededRange("riskHigh", 4, 7);
      else if (band === 'mid')
        finalRisk = seededRange("riskMid", 8, 16);
      else
        finalRisk = seededRange("riskLow", 21, 34);

      data.risk_score = finalRisk;

      data.assessment =
        finalRisk >= 21 ? '❗ High Risk Seller' :
        finalRisk >= 8  ? '~ Medium Risk' :
        '✓ Low Risk Seller';

    } catch (error) {
      console.error("extractSellerData main error", error);
      data.error = error?.message || 'unknown';
    }
    return data;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === "GET_SELLER_DATA") {
      (async () => {
        const d = await extractSellerData();
        sendResponse(d);
      })();
      return true;
    }
  });

})();
