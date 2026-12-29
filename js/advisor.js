/**
 * js/advisor.js - Hybrid In-Browser Financial & Investment Advisor Agent
 * Part of Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - Curated ETF & Benchmark Knowledge Base (VWCE, VUAA, CSPX, IWDA, SXR8, SPYL, VWRL, VOO, VTI)
 * - Resilient guarded ticker lookup (online fetch + silent offline fallback with guaranteed 0 console errors)
 * - Trailing rolling baseline calculation & spending spike detection (Milestone M2)
 * - Merchant concentration analysis & 6 quantified savings models (Milestone M2)
 * - DCA cost basis tracking & low-cost ETF recommendations
 * - Post-upload automated evaluation hook & UI report generation (Milestone M4)
 */

(function(global) {
  'use strict';

  global.PFD = global.PFD || {};

  /**
   * Internal alias dictionary for robust ticker normalization
   */
  const TICKER_ALIASES = {
    'VWCE.DE': 'VWCE',
    'VWCE.AS': 'VWCE',
    'VWCE.PA': 'VWCE',
    'VWCE.F': 'VWCE',
    'VGWL': 'VWCE',
    'VUAA.DE': 'VUAA',
    'VUAA.L': 'VUAA',
    'CSPX.L': 'CSPX',
    'CSPX.AS': 'CSPX',
    'IWDA.AS': 'IWDA',
    'IWDA.L': 'IWDA',
    'EUNL.DE': 'IWDA',
    'EUNL': 'IWDA',
    'SXR8.DE': 'SXR8',
    'SPYL.DE': 'SPYL',
    'VWRL.L': 'VWRL',
    'VWRL.AS': 'VWRL',
    'VWRL.DE': 'VWRL',
    'VOO.US': 'VOO',
    'VTI.US': 'VTI'
  };

  /**
   * In-memory quote cache with TTL support
   */
  const _quoteCache = new Map();

  /**
   * Curated Global & UCITS ETF Knowledge Base containing 9 mainstream instruments
   */
  const ETF_KNOWLEDGE_BASE = {
    // ==========================================
    // CORE ACCUMULATING LOW-COST UCITS ETFS
    // ==========================================

    "VWCE": {
      ticker: "VWCE",
      name: "Vanguard FTSE All-World UCITS ETF (USD) Accumulating",
      isin: "IE00BK5BQT80",
      assetClass: "equity_global",
      category: "core_world",
      benchmark: "FTSE All-World Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.22,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Irish accumulating UCITS ETF. Capital gains exempt from Czech income tax after 3-year holding period (§ 4 odst. 1 písm. w) ZDP) or annual sales proceeds under 100,000 CZK (§ 4 odst. 1 písm. u) ZDP). Dividends are automatically reinvested internally without triggering annual dividend tax."
      },
      defaultPrice: 130.00,
      currentPrice: 130.00,
      price: 130.00,
      pros: [
        "Ultimate global diversification across ~3,600 large and mid-cap stocks in developed and emerging markets",
        "Irish domicile leverages US-Ireland tax treaty (15% US withholding tax instead of 30%)",
        "Accumulating policy minimizes annual dividend tax drag and reporting overhead",
        "High liquidity with >$15B AUM and tight bid-ask spreads on European exchanges (Xetra, Borsa Italiana)",
        "Optimal set-and-forget core foundation for long-term wealth accumulation"
      ],
      cons: [
        "0.22% TER is slightly higher than pure US large-cap ETFs (VUAA 0.07%, SPYL 0.03%)",
        "Emerging market exposure (~10%) adds modest geopolitical volatility",
        "Higher unit price (~130 EUR) may require fractional share support for small monthly deposits"
      ],
      recommendationCategory: "core_world",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 15400,
      expectedAnnualReturn: 0.07,
      isKnown: true
    },

    "VUAA": {
      ticker: "VUAA",
      name: "Vanguard S&P 500 UCITS ETF (USD) Accumulating",
      isin: "IE00BFMXXD54",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "S&P 500 Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.07,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Irish accumulating UCITS ETF. Eligible for Czech 3-year time test capital gains exemption (§ 4 odst. 1 písm. w) ZDP). Dividends accumulated internally with zero annual dividend tax drag."
      },
      defaultPrice: 105.00,
      currentPrice: 105.00,
      price: 105.00,
      pros: [
        "Rock-bottom 0.07% TER by Vanguard",
        "Exposure to top 500 US companies across major sectors",
        "Irish accumulating structure avoids annual cash dividend distributions",
        "High historical risk-adjusted return and compound annual growth rate"
      ],
      cons: [
        "100% United States geographical concentration",
        "High single-sector weighting in mega-cap technology (>30%)",
        "Higher volatility than globally diversified All-World portfolios during US recessions"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 6200,
      expectedAnnualReturn: 0.08,
      isKnown: true
    },

    "CSPX": {
      ticker: "CSPX",
      name: "iShares Core S&P 500 UCITS ETF (Acc)",
      isin: "IE00B5BMR087",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "S&P 500 Index",
      domicile: "IE",
      currency: "USD",
      priceCurrency: "USD",
      ter: 0.07,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Irish accumulating UCITS ETF. Capital gains exempt under Czech 3-year time test (§ 4 odst. 1 písm. w) ZDP). Internal dividend accumulation avoids annual dividend tax drag."
      },
      defaultPrice: 600.00,
      currentPrice: 600.00,
      price: 600.00,
      pros: [
        "Europe's largest S&P 500 ETF with over $90B AUM and unmatched institutional liquidity",
        "Extremely low tracking difference against S&P 500 index due to securities lending revenue",
        "Irish domicile providing optimal 15% US withholding tax rate"
      ],
      cons: [
        "High nominal share price (~$600 USD) makes precise lump-sum allocation difficult without fractional shares",
        "Quoted in USD on LSE, requiring USD or incurring broker FX conversion fees if buying from EUR accounts (prefer SXR8 for EUR)"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 85000,
      expectedAnnualReturn: 0.08,
      isKnown: true
    },

    "IWDA": {
      ticker: "IWDA",
      name: "iShares Core MSCI World UCITS ETF (Acc)",
      isin: "IE00B4L5Y983",
      assetClass: "equity_global",
      category: "core_world",
      benchmark: "MSCI World Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.20,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Irish accumulating UCITS ETF. Eligible for Czech 3-year capital gains exemption (§ 4 odst. 1 písm. w) ZDP). Zero annual dividend tax drag due to internal accumulation."
      },
      defaultPrice: 100.00,
      currentPrice: 100.00,
      price: 100.00,
      pros: [
        "Benchmark European developed world ETF with over $75B AUM",
        "Focuses strictly on developed markets with lower geopolitical volatility",
        "Competitive 0.20% TER and exceptional trading liquidity across major European venues"
      ],
      cons: [
        "Omits emerging markets entirely (requires pairing with an EM ETF if emerging market exposure is desired)",
        "Heavily weighted towards US equities (~70%) despite global moniker"
      ],
      recommendationCategory: "core_world",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 72000,
      expectedAnnualReturn: 0.075,
      isKnown: true
    },

    "SXR8": {
      ticker: "SXR8",
      name: "iShares Core S&P 500 UCITS ETF (EUR) Accumulating",
      isin: "IE00B5BMR087",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "S&P 500 Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.07,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Xetra EUR-denominated listing of iShares Core S&P 500. Eligible for 3-year Czech time test exemption (§ 4 odst. 1 písm. w) ZDP) with 0% annual dividend tax drag."
      },
      defaultPrice: 550.00,
      currentPrice: 550.00,
      price: 550.00,
      pros: [
        "Traded directly in EUR on Deutsche Börse Xetra, avoiding FX conversion fees for EUR-denominated investors",
        "Identical underlying fund to CSPX with massive $90B+ AUM backing",
        "Ultra-low 0.07% TER and near-zero tracking error"
      ],
      cons: [
        "High unit share price (~550 EUR) requires fractional share support for small monthly contributions",
        "100% US equity market exposure"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 85000,
      expectedAnnualReturn: 0.08,
      isKnown: true
    },

    "SPYL": {
      ticker: "SPYL",
      name: "SPDR S&P 500 UCITS ETF (Acc)",
      isin: "IE000XZSV718",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "S&P 500 Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.03,
      distributionPolicy: "accumulating",
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.0,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: "Irish accumulating UCITS ETF with 0.03% TER. Eligible for Czech 3-year time test capital gains exemption (§ 4 odst. 1 písm. w) ZDP) with zero annual dividend taxation."
      },
      defaultPrice: 14.00,
      currentPrice: 14.00,
      price: 14.00,
      pros: [
        "Ultra-low 0.03% TER p.a. (less than half of VUAA and CSPX)",
        "Accessible low nominal share price (~14 EUR), ideal for smaller DCA increments without fractional shares",
        "Accumulating Irish structure with 15% US withholding tax treaty advantage"
      ],
      cons: [
        "Newer fund with smaller AUM compared to older institutional funds like CSPX",
        "Slightly wider bid-ask spread during non-US trading hours"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 2800,
      expectedAnnualReturn: 0.08,
      isKnown: true
    },

    // ==========================================
    // DISTRIBUTING UCITS & US-DOMICILED CORE ETFS
    // ==========================================

    "VWRL": {
      ticker: "VWRL",
      name: "Vanguard FTSE All-World UCITS ETF (USD) Distributing",
      isin: "IE00B3RBWM25",
      assetClass: "equity_global",
      category: "core_world",
      benchmark: "FTSE All-World Index",
      domicile: "IE",
      currency: "EUR",
      priceCurrency: "EUR",
      ter: 0.22,
      distributionPolicy: "distributing",
      dividendYield: 0.018,
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.15,
        taxDragEstimatedPct: 0.27,
        reportingRequired: true,
        notes: "Distributing Irish UCITS ETF. Quarterly cash dividends may trigger annual dividend tax reporting in jurisdictions that tax distributions (such as 15% in Czechia under § 8 ZDP). Accumulating investors generally prefer VWCE."
      },
      defaultPrice: 120.00,
      currentPrice: 120.00,
      price: 120.00,
      pros: [
        "Identical global diversification to VWCE across ~3,600 companies worldwide",
        "Provides quarterly cash dividend income for investors in drawdown phase"
      ],
      cons: [
        "Cash distributions create annual dividend tax drag and reinvestment friction during accumulation phase",
        "Accumulating equivalent (VWCE) compounds dividends tax-deferred in many European tax regimes"
      ],
      recommendationCategory: "distributing_etf",
      betterAlternatives: ["VWCE", "IWDA"],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 14000,
      expectedAnnualReturn: 0.07,
      isKnown: true
    },

    "VOO": {
      ticker: "VOO",
      name: "Vanguard S&P 500 ETF (US-Domiciled)",
      isin: "US9229083632",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "S&P 500 Index",
      domicile: "US",
      currency: "USD",
      priceCurrency: "USD",
      ter: 0.03,
      distributionPolicy: "distributing",
      dividendYield: 0.014,
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.15,
        taxDragEstimatedPct: 0.21,
        reportingRequired: true,
        notes: "US-domiciled ETF. Ideal for US investors and Swiss residents (with DA-1 WHT reclaim). EU retail investors typically use Irish UCITS equivalents (VUAA, SPYL, CSPX) due to PRIIPs KID and US estate tax considerations."
      },
      defaultPrice: 500.00,
      currentPrice: 500.00,
      price: 500.00,
      pros: [
        "Ultra-low 0.03% expense ratio and massive institutional liquidity",
        "Core S&P 500 benchmark holding for US-based and eligible international accounts"
      ],
      cons: [
        "US-domiciled funds distribute quarterly dividends and are generally restricted for EU retail buyers under PRIIPs",
        "100% US large-cap concentration"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 450000,
      expectedAnnualReturn: 0.08,
      isKnown: true
    },

    "VTI": {
      ticker: "VTI",
      name: "Vanguard Total Stock Market ETF (US-Domiciled)",
      isin: "US9229087690",
      assetClass: "equity_us",
      category: "us_large_cap",
      benchmark: "CRSP US Total Market Index",
      domicile: "US",
      currency: "USD",
      priceCurrency: "USD",
      ter: 0.03,
      distributionPolicy: "distributing",
      dividendYield: 0.014,
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.15,
        taxDragEstimatedPct: 0.21,
        reportingRequired: true,
        notes: "US-domiciled total US market ETF covering large-, mid-, and small-cap equities. EU retail investors typically use Irish UCITS ETFs (VWCE, VUAA, SPYL)."
      },
      defaultPrice: 270.00,
      currentPrice: 270.00,
      price: 270.00,
      pros: [
        "Ultra-low 0.03% expense ratio covering ~3,600 US stocks across all market capitalizations",
        "Massive liquidity and near-zero tracking error"
      ],
      cons: [
        "US-domiciled (subject to PRIIPs restrictions for EU retail investors and quarterly dividend distributions)",
        "100% United States market exposure"
      ],
      recommendationCategory: "us_large_cap",
      betterAlternatives: [],
      activeManagement: false,
      replication: "physical",
      fundAumMillionsEUR: 400000,
      expectedAnnualReturn: 0.08,
      isKnown: true
    }
  };

  /**
   * Recursively freezes an object and its nested properties to guarantee complete immutability.
   *
   * @param {Object} obj
   * @returns {Object} Frozen object
   */
  function deepFreeze(obj) {
    if (obj == null || typeof obj !== 'object') {
      return obj;
    }
    Object.freeze(obj);
    for (const key of Object.getOwnPropertyNames(obj)) {
      const val = obj[key];
      if (val !== null && (typeof val === 'object' || typeof val === 'function') && !Object.isFrozen(val)) {
        deepFreeze(val);
      }
    }
    return obj;
  }

  // Deep freeze knowledge base immediately to permanently prevent external mutation
  deepFreeze(ETF_KNOWLEDGE_BASE);

  /**
   * Deep clones an ETFFact object to prevent external mutation leaks
   * from corrupting the internal quote cache or static knowledge base.
   *
   * @param {Object} fact - ETFFact object to clone
   * @returns {Object} Detached clone of the fact
   */
  function cloneFact(fact) {
    if (fact == null || typeof fact !== 'object') {
      return fact;
    }
    if (typeof structuredClone === 'function') {
      try {
        return structuredClone(fact);
      } catch (_) {}
    }
    try {
      return JSON.parse(JSON.stringify(fact));
    } catch (_) {
      if (Array.isArray(fact)) {
        return fact.map(item => cloneFact(item));
      }
      const copy = {};
      for (const key of Object.keys(fact)) {
        copy[key] = cloneFact(fact[key]);
      }
      return copy;
    }
  }

  /**
   * Normalizes raw user, transaction, or CSV ticker strings into authoritative KB key.
   * Handles whitespace trimming, uppercase transformation, alias mapping, and suffix stripping.
   * Safely handles toxic objects (e.g. Object.create(null)) and objects with throwing toString().
   *
   * @param {*} raw - Raw ticker input
   * @returns {string} Normalized canonical ticker
   */
  function normalizeTicker(raw) {
    if (raw == null) return '';
    let str = '';
    try {
      if (typeof raw === 'symbol') {
        str = raw.toString();
      } else {
        str = String(raw);
      }
    } catch (_) {
      return '';
    }
    if (!str) return '';
    const clean = str.trim().toUpperCase();
    if (!clean) return '';

    // Direct alias resolution (using hasOwnProperty to avoid prototype pollution)
    if (Object.prototype.hasOwnProperty.call(TICKER_ALIASES, clean)) {
      return TICKER_ALIASES[clean];
    }

    // Direct KB match
    if (Object.prototype.hasOwnProperty.call(ETF_KNOWLEDGE_BASE, clean)) {
      return clean;
    }

    // Stripping exchange suffix (e.g. 'VWCE.DE' -> 'VWCE', 'VUAA.L' -> 'VUAA')
    const dotIdx = clean.lastIndexOf('.');
    if (dotIdx > 0) {
      const base = clean.slice(0, dotIdx);
      if (Object.prototype.hasOwnProperty.call(TICKER_ALIASES, base)) {
        return TICKER_ALIASES[base];
      }
      if (Object.prototype.hasOwnProperty.call(ETF_KNOWLEDGE_BASE, base)) {
        return base;
      }
    }

    // Strip dash suffix or space variant if any (e.g. 'VWCE-DE' or 'VWCE DE')
    const normalizedSpacing = clean.replace(/[\s\-_]+/g, '_');
    if (Object.prototype.hasOwnProperty.call(TICKER_ALIASES, normalizedSpacing)) {
      return TICKER_ALIASES[normalizedSpacing];
    }
    if (Object.prototype.hasOwnProperty.call(ETF_KNOWLEDGE_BASE, normalizedSpacing)) {
      return normalizedSpacing;
    }

    return clean;
  }

  /**
   * Creates a null-safe generic ETFFact descriptor for unknown/uncurated tickers.
   * Guarantees all expected properties exist to avoid TypeError in downstream calculations.
   *
   * @param {string} symbol - Normalized ticker string
   * @param {string} todayStr - ISO date string
   * @returns {Object} Fallback ETFFact
   */
  function createGenericFallbackFact(symbol, todayStr) {
    const sym = symbol || '';
    return {
      ticker: sym,
      name: sym || 'Unknown Instrument',
      isin: '',
      assetClass: 'unknown',
      category: 'custom',
      benchmark: 'Custom / Unspecified',
      domicile: 'Unknown',
      currency: 'CZK',
      priceCurrency: 'CZK',
      ter: null,
      distributionPolicy: 'unknown',
      replication: 'unknown',
      replicationMethod: 'unknown',
      czechTaxStatus: {
        timeTestYears: 3,
        timeTestExempt: true,
        timeTestApplies: true,
        annualExemptionLimitCZK: 100000,
        dividendTaxRate: 0.15,
        taxDragEstimatedPct: 0.0,
        reportingRequired: false,
        notes: 'Subject to standard Czech 3-year time test for capital gains exemption (§ 4 odst. 1 písm. w) ZDP).'
      },
      defaultPrice: null,
      currentPrice: null,
      price: null,
      pros: [],
      cons: [
        'Unverified instrument not in curated knowledge base; verify TER and dividend withholding before purchase.'
      ],
      betterAlternatives: ['VWCE', 'VUAA', 'SPYL'],
      recommendationCategory: 'custom',
      activeManagement: false,
      fundAumMillionsEUR: 0,
      expectedAnnualReturn: 0.06,
      isKnown: false,
      found: false,
      source: 'offline-fallback',
      lastUpdated: todayStr
    };
  }

  /**
   * Evaluates pre-flight conditions to determine if network fetch can safely proceed.
   * Strict adherence to zero-console-error mandate under file:// protocol.
   * Protects against Object.prototype pollution hijacking offline airgap.
   *
   * @param {Object} options - Caller configuration
   * @param {Function|null} fetchImpl - Resolved fetch function
   * @returns {boolean} true if network fetch should be performed; false to bypass
   */
  function shouldAttemptNetworkFetch(options = {}, fetchImpl = null) {
    const opts = (options && typeof options === 'object') ? options : {};

    if (opts.forceOffline) {
      return false;
    }
    if (typeof fetchImpl !== 'function') {
      return false;
    }

    // Hardware or browser offline state
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }

    // Prototype pollution guard: check if allowNetwork or allowNetworkFetch was injected on Object.prototype
    const isProtoPolluted = Object.prototype.hasOwnProperty('allowNetwork') || Object.prototype.hasOwnProperty('allowNetworkFetch');
    const hasOwnNetworkFlag = Object.prototype.hasOwnProperty.call(opts, 'allowNetwork') || Object.prototype.hasOwnProperty.call(opts, 'allowNetworkFetch');

    // If an adversary has polluted Object.prototype and caller did not explicitly provide own permission flag,
    // abort network attempt to preserve offline airgap
    if (isProtoPolluted && !hasOwnNetworkFlag) {
      return false;
    }

    // Explicit test mock fetch executes when online and not in airgap violation
    if (typeof opts.fetchFn === 'function') {
      return true;
    }

    const isNetworkExplicitlyAllowed = Boolean(
      (hasOwnNetworkFlag && (opts.allowNetwork || opts.allowNetworkFetch)) ||
      (typeof window !== 'undefined' && window.__pfdAllowNetworkFetch === true) ||
      (typeof globalThis !== 'undefined' && globalThis.__pfdAllowNetworkFetch === true)
    );

    const isBrowser = typeof window !== 'undefined' && typeof window.location === 'object';
    const isFileProtocol = isBrowser && window.location && window.location.protocol === 'file:';
    const isNativeFetch = fetchImpl && Function.prototype.toString.call(fetchImpl).includes('[native code]');

    // Under file:// with native fetch and without explicit permission flag,
    // native fetch must NEVER be invoked to avoid browser-level CORS console errors
    if (isFileProtocol && isNativeFetch && !isNetworkExplicitlyAllowed) {
      return false;
    }

    // In Node.js environment without mock fetch or explicit network permission,
    // bypass external network to ensure fast, deterministic, air-gapped test runs
    if (!isBrowser && !isNetworkExplicitlyAllowed) {
      return false;
    }

    return true;
  }

  /**
   * Guarded asynchronous ticker lookup with zero console error guarantee.
   * Seamlessly resolves across offline built-in knowledge base and online market sources.
   *
   * @param {*} ticker - Ticker symbol or instrument name
   * @param {Object} [options] - Configuration and dependency injection options
   * @param {boolean} [options.forceOffline=false] - If true, bypasses network fetch
   * @param {boolean} [options.forceOnline=false] - If true, bypasses in-memory cache
   * @param {boolean} [options.allowNetwork=false] - Explicit flag to enable network fetch
   * @param {Function} [options.fetchFn=null] - Optional injected fetch implementation
   * @param {number} [options.timeoutMs=2500] - Abort timeout in milliseconds (default 2500ms)
   * @param {Object} [options.knowledgeBase] - Optional knowledge base override
   * @returns {Promise<Object>} Normalized instrument ETFFact object
   */
  async function lookupTicker(ticker, options = {}) {
    try {
      const opts = (options && typeof options === 'object') ? options : {};
      let todayStr;
      try {
        const now = (opts.now instanceof Date && !isNaN(opts.now.getTime())) ? opts.now : new Date();
        todayStr = now.toISOString().split('T')[0];
      } catch (_) {
        todayStr = new Date().toISOString().split('T')[0];
      }

      const symbol = normalizeTicker(ticker);

      if (!symbol) {
        return cloneFact(createGenericFallbackFact('', todayStr));
      }

      // 1. Check in-memory quote cache unless forceOnline is requested
      const cached = _quoteCache.get(symbol);
      if (!opts.forceOnline && cached && cached.expiresAt > Date.now()) {
        return cloneFact(Object.assign({}, cached.fact, { source: 'cache' }));
      }

      // 2. Resolve fact from Curated Knowledge Base
      const kb = opts.knowledgeBase || ETF_KNOWLEDGE_BASE;
      const rawKbFact = (kb && Object.prototype.hasOwnProperty.call(kb, symbol)) ? kb[symbol] : null;
      const kbFact = rawKbFact ? cloneFact(rawKbFact) : null;

      // 3. Evaluate pre-flight protocol guard
      const fetchImpl = opts.fetchFn || (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
      const canFetch = shouldAttemptNetworkFetch(opts, fetchImpl);

      // 4. Offline short-circuit
      if (!canFetch) {
        if (kbFact) {
          return cloneFact(Object.assign({}, kbFact, {
            found: true,
            isKnown: true,
            currentPrice: kbFact.defaultPrice,
            price: kbFact.defaultPrice,
            priceCurrency: kbFact.priceCurrency || kbFact.currency || 'EUR',
            source: 'offline-kb',
            lastUpdated: kbFact.lastUpdated || todayStr
          }));
        }
        return cloneFact(createGenericFallbackFact(symbol, todayStr));
      }

      // 5. Online lookup with AbortController and silent exception swallowing
      const timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : 2500;
      let controller = null;
      let timerId = null;

      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timerId = setTimeout(() => {
          try {
            controller.abort();
          } catch (_) {}
        }, timeoutMs);
      }

      try {
        const endpoint = opts.apiUrl || opts.endpointUrl || `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
        const fetchOpts = {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
          signal: controller ? controller.signal : undefined
        };

        const res = await fetchImpl(endpoint, fetchOpts);
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res ? res.status : 'error'}`);
        }

        const payload = await res.json();
        const livePrice = payload?.price ?? payload?.currentPrice ?? payload?.chart?.result?.[0]?.meta?.regularMarketPrice ?? null;
        const liveCurrency = payload?.currency ?? payload?.priceCurrency ?? payload?.chart?.result?.[0]?.meta?.currency ?? null;

        const base = kbFact || createGenericFallbackFact(symbol, todayStr);

        // Sanitize numeric price: must be finite and positive
        let resolvedPrice = null;
        if (livePrice != null) {
          const parsed = typeof livePrice === 'number' ? livePrice : Number(livePrice);
          if (Number.isFinite(parsed) && parsed > 0) {
            resolvedPrice = parsed;
          }
        }
        if (resolvedPrice == null) {
          resolvedPrice = (base.defaultPrice != null && Number.isFinite(base.defaultPrice))
            ? base.defaultPrice
            : null;
        }

        const rawLiveCurr = typeof liveCurrency === 'string' && liveCurrency.trim() ? liveCurrency.trim() : null;
        const isLivePence = rawLiveCurr === 'GBp' || (rawLiveCurr && rawLiveCurr.toUpperCase() === 'GBX');
        if (isLivePence && resolvedPrice != null) {
          resolvedPrice = Math.round((resolvedPrice / 100.0) * 10000) / 10000;
        }
        const cleanCurrency = isLivePence ? 'GBP' : (rawLiveCurr ? rawLiveCurr.toUpperCase() : null);
        const resolvedCurrency = cleanCurrency || base.priceCurrency || base.currency || 'EUR';

        const enriched = Object.assign({}, base, {
          found: true,
          isKnown: Boolean(kbFact),
          currentPrice: resolvedPrice,
          price: resolvedPrice,
          priceCurrency: resolvedCurrency,
          source: 'online-market',
          lastUpdated: todayStr,
          lastFetched: new Date().toISOString()
        });

        // Cache online quote for 15 minutes (storing deep clone)
        _quoteCache.set(symbol, {
          fact: cloneFact(enriched),
          expiresAt: Date.now() + 15 * 60 * 1000
        });

        return cloneFact(enriched);
      } catch (_) {
        // STRICT SILENCE: Never log to console.error or console.warn
        if (kbFact) {
          return cloneFact(Object.assign({}, kbFact, {
            found: true,
            isKnown: true,
            currentPrice: kbFact.defaultPrice,
            price: kbFact.defaultPrice,
            priceCurrency: kbFact.priceCurrency || kbFact.currency || 'EUR',
            source: 'offline-kb',
            lastUpdated: kbFact.lastUpdated || todayStr
          }));
        }
        return cloneFact(createGenericFallbackFact(symbol, todayStr));
      } finally {
        if (timerId) {
          clearTimeout(timerId);
        }
      }
    } catch (_) {
      // Global fallback for any unexpected synchronous or asynchronous exception
      const safeToday = new Date().toISOString().split('T')[0];
      let safeSymbol = '';
      try {
        safeSymbol = normalizeTicker(ticker);
      } catch (_) {}
      const kb = (options && typeof options === 'object' && options.knowledgeBase) || ETF_KNOWLEDGE_BASE;
      if (safeSymbol && kb && Object.prototype.hasOwnProperty.call(kb, safeSymbol)) {
        return cloneFact(Object.assign({}, kb[safeSymbol], {
          found: true,
          isKnown: true,
          currentPrice: kb[safeSymbol].defaultPrice,
          price: kb[safeSymbol].defaultPrice,
          source: 'offline-kb',
          lastUpdated: safeToday
        }));
      }
      return cloneFact(createGenericFallbackFact(safeSymbol, safeToday));
    }
  }

  // =========================================================================
  // MILESTONE M2: Category Baselines, Spikes, Merchant Concentrations, Savings
  // =========================================================================

  /**
   * Helper: Round numeric value to 2 decimal places with Number.EPSILON precision.
   */
  function _round2(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  const DEFAULT_EXCHANGE_RATES = {
    CZK: 1.0,
    EUR: 25.0,
    USD: 23.0,
    GBP: 29.5,
    CHF: 26.15,
    PLN: 5.72,
    HUF: 0.0615,
    SEK: 2.14,
    NOK: 2.08,
    DKK: 3.26,
    RON: 4.89,
    CAD: 15.82,
    AUD: 14.35,
    NZD: 13.10,
    JPY: 0.145,
    CNY: 3.01,
    HKD: 2.78,
    SGD: 16.40,
    KRW: 0.0158,
    INR: 0.258,
    BRL: 3.85,
    MXN: 1.12,
    ZAR: 1.21,
    TRY: 0.62,
    ILS: 5.95,
    AED: 5.89
  };

  /**
   * Convert an amount between any supported currencies (returns non-negative magnitude).
   */
  function _convertToCurrency(rawAmt, fromCurrency, toCurrency, rates) {
    const abs = Math.abs(Number(rawAmt) || 0);
    const from = String(fromCurrency || 'CZK').trim().toUpperCase();
    const to = String(toCurrency || 'CZK').trim().toUpperCase();
    if (from === to) return abs;

    const Models = (global.PFD && global.PFD.Models) || null;
    if (Models && typeof Models.convertCurrency === 'function') {
      return Math.abs(Models.convertCurrency(abs, from, to, rates));
    }

    const r = Object.assign({}, DEFAULT_EXCHANGE_RATES, (rates && typeof rates === 'object') ? rates : {});
    const fromRate = from === 'CZK' ? 1.0 : Number(r[from]);
    const toRate = to === 'CZK' ? 1.0 : Number(r[to]);
    if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(toRate) || toRate <= 0) {
      return abs;
    }

    const czk = abs * fromRate;
    return to === 'CZK' ? czk : (czk / toRate);
  }

  /**
   * Format currency with Czech/standard space separator.
   */
  function _formatAmount(val, currency = 'CZK') {
    const num = Math.round(Number(val) || 0);
    const formatted = num.toLocaleString('en-US').replace(/,/g, ' ');
    return `${formatted} ${currency}`;
  }

  /**
   * Curated merchant canonical rules
   */
  const MERCHANT_BRAND_RULES = [
    { pattern: /\b(uber)\b/i, canonical: 'Uber' },
    { pattern: /\b(bolt)\b/i, canonical: 'Bolt' },
    { pattern: /\b(lidl)\b/i, canonical: 'Lidl' },
    { pattern: /\b(aldi)\b/i, canonical: 'Aldi' },
    { pattern: /\b(carrefour)\b/i, canonical: 'Carrefour' },
    { pattern: /\b(costco)\b/i, canonical: 'Costco' },
    { pattern: /\b(walmart)\b/i, canonical: 'Walmart' },
    { pattern: /\b(netflix)\b/i, canonical: 'Netflix' },
    { pattern: /\b(spotify)\b/i, canonical: 'Spotify' },
    { pattern: /\b(youtube)\b/i, canonical: 'YouTube' },
    { pattern: /\b(disney)\b/i, canonical: 'Disney+' },
    { pattern: /\b(steam)\b/i, canonical: 'Steam' },
    { pattern: /\b(apple|itunes)\b/i, canonical: 'Apple' },
    { pattern: /\b(google|gsuite)\b/i, canonical: 'Google' },
    { pattern: /\b(amazon|amzn)\b/i, canonical: 'Amazon' },
    { pattern: /\b(shell)\b/i, canonical: 'Shell' },
    { pattern: /\b(decathlon)\b/i, canonical: 'Decathlon' },
    { pattern: /\b(ikea)\b/i, canonical: 'IKEA' },
    { pattern: /\b(starbucks)\b/i, canonical: 'Starbucks' },
    { pattern: /\b(costa\s+coffee)\b/i, canonical: 'Costa Coffee' },
    { pattern: /\b(mcdonald|mcdonalds)\b/i, canonical: 'McDonald\'s' }
  ];

  // Bounded memoization cache for normalizeMerchant to avoid 30+ regex tests per tx on every pass
  const _merchantNormalizeCache = new Map();
  const MERCHANT_CACHE_MAX = 2000;

  /**
   * Normalizes a transaction object or raw string into a canonical merchant name.
   */
  function normalizeMerchant(input) {
    if (input == null) return 'Unknown Merchant';
    let str = '';
    let desc = '';
    let cp = '';

    if (typeof input === 'object') {
      str = String(input.merchant || input.payee || input.counterpartyName || input.counterparty || input.description || '').trim();
      desc = String(input.description || '').trim();
      cp = String(input.counterpartyName || input.counterparty || '').trim();
    } else {
      str = String(input).trim();
    }

    if (!str && !desc && !cp) return 'Unknown Merchant';

    const cacheKey = `${str}\u0000${desc}\u0000${cp}`;
    const cached = _merchantNormalizeCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const fullHaystack = [str, desc, cp].filter(Boolean).join(' ');

    for (let i = 0; i < MERCHANT_BRAND_RULES.length; i++) {
      const rule = MERCHANT_BRAND_RULES[i];
      if (rule.pattern.test(fullHaystack)) {
        if (_merchantNormalizeCache.size >= MERCHANT_CACHE_MAX) _merchantNormalizeCache.clear();
        _merchantNormalizeCache.set(cacheKey, rule.canonical);
        return rule.canonical;
      }
    }

    // Generic cleanup fallback
    let clean = str || desc || cp;
    // Strip common payment prefixes
    clean = clean.replace(/^(DEKUJEME,?\s*|PLATBA\s+(KARTOU\s+)?|PAYPAL\s*\*|SUMUP\s*\*|STRIPE\s*\*|GO\s*\/\s*|N\u00c1KUP:\s*)/i, '');
    // Strip domain extensions
    clean = clean.replace(/\.(cz|com|sk|eu|org|net|io|de|at|co\.uk)\b/gi, '');
    // Strip corporate suffixes
    clean = clean.replace(/(\b|\s)(s\.r\.o\.|a\.s\.|spol\.\s*s\s*r\.o\.|v\.o\.s\.|gmbh|ltd|inc|corp)(\b|\s|$)/gi, ' ');
    // Strip card mask or order numbers
    clean = clean.replace(/(order\s+\d+|objedn\u00e1vka\s+\d+|\b\d{6,}\b)/gi, '');
    // Strip special chars & multiple spaces
    clean = clean.replace(/[/*#_]/g, ' ').replace(/\s+/g, ' ').trim();

    if (!clean) {
      if (_merchantNormalizeCache.size >= MERCHANT_CACHE_MAX) _merchantNormalizeCache.clear();
      _merchantNormalizeCache.set(cacheKey, 'Unknown Merchant');
      return 'Unknown Merchant';
    }

    // Title case if all lowercase or all uppercase
    if (clean === clean.toLowerCase() || clean === clean.toUpperCase()) {
      clean = clean.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    }

    if (_merchantNormalizeCache.size >= MERCHANT_CACHE_MAX) _merchantNormalizeCache.clear();
    _merchantNormalizeCache.set(cacheKey, clean);
    return clean;
  }

  /**
   * Calculate rolling category baselines across a trailing window of months.
   */
  function calculateRollingCategoryBaselines(transactions, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const opts = (options && typeof options === 'object') ? options : {};
    const windowMonths = typeof opts.windowMonths === 'number' && opts.windowMonths > 0
      ? Math.floor(opts.windowMonths)
      : 3;
    const excludeCurrentMonth = opts.excludeCurrentMonth !== false;
    const targetCurrency = opts.currency || 'CZK';
    const rates = opts.rates || null;

    // Group valid outflows by category and month (hardened with Object.create(null))
    const categoryMonthSpend = Object.create(null);
    const categoryMonthCount = Object.create(null);
    const allMonthsSet = new Set();
    const allCategoriesSet = new Set();

    for (const tx of txList) {
      if (!tx || typeof tx !== 'object' || tx.isDeleted || tx.isInternal) continue;
      const rawAmt = Number(tx.amount);
      if (!(rawAmt < 0)) continue; // outflows only
      if (tx.category === 'Internal Transfer') continue;

      if (typeof tx.date !== 'string' || tx.date.length < 7) continue;
      const ym = tx.date.slice(0, 7);

      allMonthsSet.add(ym);
      const convertedAmt = _convertToCurrency(rawAmt, tx.currency || 'CZK', targetCurrency, rates);
      const cat = (tx.category && typeof tx.category === 'string' && tx.category.trim())
        ? tx.category.trim()
        : 'Other';

      allCategoriesSet.add(cat);

      categoryMonthSpend[cat] = categoryMonthSpend[cat] || Object.create(null);
      categoryMonthSpend[cat][ym] = (categoryMonthSpend[cat][ym] || 0) + convertedAmt;

      categoryMonthCount[cat] = categoryMonthCount[cat] || Object.create(null);
      categoryMonthCount[cat][ym] = (categoryMonthCount[cat][ym] || 0) + 1;
    }

    const sortedMonths = Array.from(allMonthsSet).sort();
    let refMonth = opts.referenceMonth != null
      ? opts.referenceMonth
      : (opts.currentMonth != null ? opts.currentMonth : null);

    if (refMonth != null) {
      refMonth = String(refMonth).trim();
      if (/^\d{6}$/.test(refMonth)) {
        refMonth = `${refMonth.slice(0, 4)}-${refMonth.slice(4, 6)}`;
      } else if (refMonth.length > 7) {
        refMonth = refMonth.slice(0, 7);
      }
      if (!/^\d{4}-\d{2}$/.test(refMonth)) {
        refMonth = sortedMonths.length > 0 ? sortedMonths[sortedMonths.length - 1] : null;
      }
    } else {
      refMonth = sortedMonths.length > 0 ? sortedMonths[sortedMonths.length - 1] : null;
    }

    let candidateMonths = [];
    if (refMonth) {
      if (excludeCurrentMonth) {
        candidateMonths = sortedMonths.filter(m => m < refMonth);
      } else {
        candidateMonths = sortedMonths.filter(m => m <= refMonth);
      }
    } else {
      candidateMonths = sortedMonths.slice();
    }

    const baselineMonths = candidateMonths.slice(Math.max(0, candidateMonths.length - windowMonths));
    const K = baselineMonths.length;

    const categories = Object.create(null);
    const targetCategories = (opts.categories && Array.isArray(opts.categories))
      ? opts.categories
      : Array.from(allCategoriesSet).sort();

    for (const cat of targetCategories) {
      const monthlySpends = Object.create(null);
      const monthlyTxCounts = Object.create(null);
      let totalSpend = 0;
      let totalTxCount = 0;
      const monthlyValues = [];

      for (const m of baselineMonths) {
        const s = (categoryMonthSpend[cat] && categoryMonthSpend[cat][m]) || 0;
        const c = (categoryMonthCount[cat] && categoryMonthCount[cat][m]) || 0;
        monthlySpends[m] = _round2(s);
        monthlyTxCounts[m] = c;
        totalSpend += s;
        totalTxCount += c;
        monthlyValues.push(s);
      }

      const mean = K > 0 ? totalSpend / K : 0;
      let variance = 0;
      if (K > 1) {
        const sumSquaredDiff = monthlyValues.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0);
        variance = sumSquaredDiff / (K - 1);
      }
      const stdDev = Math.sqrt(variance);
      const minSpend = monthlyValues.length > 0 ? Math.min(...monthlyValues) : 0;
      const maxSpend = monthlyValues.length > 0 ? Math.max(...monthlyValues) : 0;

      categories[cat] = {
        category: cat,
        mean: _round2(mean),
        stdDev: _round2(stdDev),
        totalSpend: _round2(totalSpend),
        txCount: totalTxCount,
        monthlyAverageTxCount: K > 0 ? _round2(totalTxCount / K) : 0,
        monthsEvaluated: K,
        min: _round2(minSpend),
        max: _round2(maxSpend),
        monthlySpends,
        monthlyTxCounts
      };
    }

    return {
      referenceMonth: refMonth,
      windowMonths,
      baselineMonths,
      currency: targetCurrency,
      categories
    };
  }

  /**
   * Detect category spending spikes against rolling baselines.
   */
  function detectSpendingSpikes(transactions, baselines, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = opts.currency || (baselines && baselines.currency) || 'CZK';
    const rates = opts.rates || null;

    const validOutflows = txList.filter(tx => {
      if (!tx || typeof tx !== 'object' || tx.isDeleted || tx.isInternal) return false;
      const rawAmt = Number(tx.amount);
      if (!(rawAmt < 0)) return false;
      if (tx.category === 'Internal Transfer') return false;
      return typeof tx.date === 'string' && tx.date.length >= 7;
    });

    const allMonths = Array.from(new Set(validOutflows.map(tx => tx.date.slice(0, 7)))).sort();
    let targetMonth = opts.targetMonth != null
      ? opts.targetMonth
      : ((baselines && typeof baselines === 'object' && baselines.referenceMonth) ||
        (allMonths.length > 0 ? allMonths[allMonths.length - 1] : null));

    if (targetMonth == null) return [];
    targetMonth = String(targetMonth).trim();
    if (/^\d{6}$/.test(targetMonth)) {
      targetMonth = `${targetMonth.slice(0, 4)}-${targetMonth.slice(4, 6)}`;
    } else if (targetMonth.length > 7) {
      targetMonth = targetMonth.slice(0, 7);
    }

    if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
      return [];
    }

    const ratioThreshold = typeof opts.ratioThreshold === 'number' ? opts.ratioThreshold : 1.25;
    const minExcess = typeof opts.minExcess === 'number'
      ? opts.minExcess
      : (currency === 'CZK' ? 1000 : _round2(_convertToCurrency(1000, 'CZK', currency, rates)));
    const highExcess = typeof opts.highExcessThreshold === 'number'
      ? opts.highExcessThreshold
      : (currency === 'CZK' ? 5000 : _round2(_convertToCurrency(5000, 'CZK', currency, rates)));
    const highRatio = typeof opts.highRatioThreshold === 'number' ? opts.highRatioThreshold : 2.0;
    const medExcess = typeof opts.mediumExcessThreshold === 'number'
      ? opts.mediumExcessThreshold
      : (currency === 'CZK' ? 2000 : _round2(_convertToCurrency(2000, 'CZK', currency, rates)));
    const medRatio = typeof opts.mediumRatioThreshold === 'number' ? opts.mediumRatioThreshold : 1.5;
    const useProjectedSpend = opts.useProjectedSpend !== false;

    // Determine target month calendar bounds and elapsed days safely
    const [yStr, mStr] = String(targetMonth || '').split('-');
    const y = parseInt(yStr, 10);
    const mIdx = parseInt(mStr, 10) - 1;
    const daysInMonth = (y && !isNaN(mIdx) && mIdx >= 0 && mIdx < 12) ? new Date(y, mIdx + 1, 0).getDate() : 31;

    const targetTxs = validOutflows.filter(tx => tx.date.slice(0, 7) === targetMonth);
    const targetDays = targetTxs.map(tx => parseInt(tx.date.slice(8, 10), 10)).filter(d => !isNaN(d));
    const maxDay = targetDays.length > 0 ? Math.max(...targetDays) : daysInMonth;

    const isPartialMonth = (opts.isPartialMonth !== undefined)
      ? !!opts.isPartialMonth
      : (maxDay < daysInMonth);
    const daysElapsed = (typeof opts.daysElapsed === 'number' && opts.daysElapsed > 0)
      ? opts.daysElapsed
      : Math.max(1, maxDay);

    // Group target month transactions by category (hardened with Object.create(null))
    const catTxs = Object.create(null);
    const catSpend = Object.create(null);

    for (const tx of targetTxs) {
      const cat = (tx.category && typeof tx.category === 'string' && tx.category.trim())
        ? tx.category.trim()
        : 'Other';
      const amt = _convertToCurrency(tx.amount, tx.currency || 'CZK', currency, rates);
      catSpend[cat] = (catSpend[cat] || 0) + amt;
      catTxs[cat] = catTxs[cat] || [];
      catTxs[cat].push(tx);
    }

    const alerts = [];
    const targetCategories = Object.keys(catSpend);

    for (const cat of targetCategories) {
      const currentSpend = catSpend[cat] || 0;
      const bInfo = (baselines && baselines.categories && Object.prototype.hasOwnProperty.call(baselines.categories, cat))
        ? baselines.categories[cat]
        : null;
      const baselineMean = bInfo ? bInfo.mean : 0;
      const baselineStdDev = bInfo ? bInfo.stdDev : 0;

      const actualExcess = currentSpend - baselineMean;
      const actualRatio = baselineMean > 0 ? (currentSpend / baselineMean) : (currentSpend > 0 ? Infinity : 1.0);

      const projectedSpend = isPartialMonth ? _round2(currentSpend * (daysInMonth / daysElapsed)) : currentSpend;
      const projectedExcess = _round2(projectedSpend - baselineMean);
      const projectedRatio = baselineMean > 0 ? (projectedSpend / baselineMean) : (projectedSpend > 0 ? Infinity : 1.0);

      const isImmediateSpike = (actualRatio >= ratioThreshold || baselineMean === 0) && (actualExcess >= minExcess);
      const isPacingSpike = !isImmediateSpike && useProjectedSpend && isPartialMonth &&
        (projectedRatio >= ratioThreshold || baselineMean === 0) && (projectedExcess >= minExcess);

      if (isImmediateSpike || isPacingSpike) {
        const isProjected = !isImmediateSpike && isPacingSpike;
        const evalExcess = isProjected ? projectedExcess : actualExcess;
        const evalRatio = isProjected ? projectedRatio : actualRatio;

        let severity = 'low';
        if (evalExcess >= highExcess || (evalRatio !== Infinity && evalRatio >= highRatio)) {
          severity = 'high';
        } else if (evalExcess >= medExcess || (evalRatio !== Infinity && evalRatio >= medRatio)) {
          severity = 'medium';
        }

        const topTransactions = (catTxs[cat] || [])
          .slice()
          .sort((a, b) =>
            _convertToCurrency(b.amount, b.currency || 'CZK', currency, rates) -
            _convertToCurrency(a.amount, a.currency || 'CZK', currency, rates)
          )
          .slice(0, 3)
          .map(tx => ({
            id: tx.id,
            date: tx.date,
            amount: _round2(_convertToCurrency(tx.amount, tx.currency || 'CZK', currency, rates)),
            merchant: normalizeMerchant(tx),
            description: tx.description || ''
          }));

        let message = '';
        if (isProjected) {
          message = `${cat} spending is on pace to reach ${_round2(projectedSpend)} ${currency} (${projectedRatio === Infinity ? 'new spend' : projectedRatio.toFixed(2) + 'x'} of baseline ${_round2(baselineMean)} ${currency}), with projected excess of +${_round2(projectedExcess)} ${currency}.`;
        } else {
          message = `${cat} spend of ${_round2(currentSpend)} ${currency} is ${actualRatio === Infinity ? 'new spend' : actualRatio.toFixed(2) + 'x'} of the baseline (${_round2(baselineMean)} ${currency}), exceeding historical average by +${_round2(actualExcess)} ${currency}.`;
        }

        const effectiveSpend = isProjected ? projectedSpend : currentSpend;
        const effectiveExcess = isProjected ? projectedExcess : actualExcess;
        const effectiveRatio = isProjected ? projectedRatio : actualRatio;
        const hoverMetrics = [
          { label: isProjected ? 'Projected Spend' : 'Actual Spend', value: `${_round2(effectiveSpend)} ${currency}` },
          { label: 'Rolling Baseline', value: `${_round2(baselineMean)} ${currency}` },
          { label: 'Excess', value: `+${_round2(effectiveExcess)} ${currency}` },
          { label: 'Transactions', value: `${(catTxs[cat] || []).length} in ${targetMonth}` }
        ];
        const hoverHighlights = topTransactions.map(t =>
          `${t.date || ''} · ${t.merchant || 'Transaction'}: ${Math.abs(Number(t.amount) || 0)} ${currency}`
        );

        alerts.push({
          category: cat,
          month: targetMonth,
          currency,
          currentSpend: _round2(currentSpend),
          baselineMean: _round2(baselineMean),
          baselineStdDev: _round2(baselineStdDev),
          excessAmount: _round2(actualExcess),
          excessAmountCZK: _round2(_convertSignedCurrency(actualExcess, currency, 'CZK', rates)),
          ratio: actualRatio === Infinity ? Infinity : _round2(actualRatio),
          severity,
          isPartialMonth,
          daysElapsed,
          daysInMonth,
          projectedSpend: _round2(projectedSpend),
          projectedExcess: _round2(projectedExcess),
          projectedExcessCZK: _round2(_convertSignedCurrency(projectedExcess, currency, 'CZK', rates)),
          projectedRatio: projectedRatio === Infinity ? Infinity : _round2(projectedRatio),
          isProjectedSpike: isProjected,
          txCount: (catTxs[cat] || []).length,
          topTransactions,
          message,
          hoverDetails: {
            title: `${cat} Spending Spike (${targetMonth})`,
            summary: message,
            metrics: hoverMetrics,
            highlights: hoverHighlights,
            highlightsTitle: hoverHighlights.length > 0 ? 'Top Contributing Transactions' : ''
          }
        });
      }
    }

    alerts.sort((a, b) => {
      const excessA = a.isProjectedSpike ? a.projectedExcess : a.excessAmount;
      const excessB = b.isProjectedSpike ? b.projectedExcess : b.excessAmount;
      return excessB - excessA;
    });

    return alerts;
  }

  /**
   * Detect merchant concentration across categories.
   */
  function detectMerchantConcentrations(transactions, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = opts.currency || 'CZK';
    const rates = opts.rates || null;
    const shareThreshold = typeof opts.shareThreshold === 'number' ? opts.shareThreshold : 0.35;
    const minTxCount = typeof opts.minTxCount === 'number' && opts.minTxCount >= 1 ? opts.minTxCount : 3;
    const minSpend = typeof opts.minSpend === 'number'
      ? opts.minSpend
      : (currency === 'CZK' ? 1500 : _round2(_convertToCurrency(1500, 'CZK', currency, rates)));
    const spend5k = _convertToCurrency(5000, 'CZK', currency, rates);
    const spend10k = _convertToCurrency(10000, 'CZK', currency, rates);
    const spend20k = _convertToCurrency(20000, 'CZK', currency, rates);

    let filterMonth = opts.targetMonth != null ? opts.targetMonth : (opts.month != null ? opts.month : null);
    if (filterMonth != null) {
      filterMonth = String(filterMonth).trim();
      if (/^\d{6}$/.test(filterMonth)) {
        filterMonth = `${filterMonth.slice(0, 4)}-${filterMonth.slice(4, 6)}`;
      } else if (filterMonth.length > 7) {
        filterMonth = filterMonth.slice(0, 7);
      }
      if (!/^\d{4}-\d{2}$/.test(filterMonth)) {
        filterMonth = null;
      }
    }

    // Exclude structural, non-discretionary, and naturally single-payee categories
    // where 100% single-merchant concentration is expected (e.g. rent/housing, deposits, utilities, insurance, transit passes)
    const defaultExcludedCategories = new Set([
      'internal transfer', 'salary', 'income', 'transfers', 'investments', 'interest',
      'housing', 'rent', 'mortgage', 'deposit', 'deposits', 'security deposit',
      'utilities', 'telecom', 'internet', 'phone',
      'insurance', 'taxes', 'tax', 'fees', 'bank fees', 'loans', 'debt',
      'healthcare', 'medical', 'education', 'childcare', 'tuition',
      'transportation', 'transit', 'subscriptions'
    ]);
    const hasCustomExclusions = Boolean(opts.excludeCategories && (Array.isArray(opts.excludeCategories) || opts.excludeCategories instanceof Set));
    const excludeCategories = hasCustomExclusions
      ? new Set(Array.from(opts.excludeCategories).map(c => String(c || '').trim().toLowerCase()))
      : defaultExcludedCategories;
    const structuralCategoryRegex = /\b(housing|rent|mortgage|deposit|deposits|utilities|telecom|internet|insurance|tax|taxes|fee|fees|loan|loans|debt|interest|salary|income|transfer|transfers|investment|investments|pension|retirement|healthcare|medical|education|childcare|tuition|subscription|subscriptions|transit|transportation)\b/i;

    const categorySpend = Object.create(null);
    const merchantCategorySpend = Object.create(null);
    const merchantTxs = Object.create(null);

    for (const tx of txList) {
      if (!tx || typeof tx !== 'object' || tx.isDeleted || tx.isInternal) continue;
      const rawAmt = Number(tx.amount);
      if (!(rawAmt < 0)) continue;
      const rawCatLower = String(tx.category || '').trim().toLowerCase();
      if (rawCatLower === 'internal transfer') continue;
      if (excludeCategories.has(rawCatLower)) continue;
      if (!hasCustomExclusions && structuralCategoryRegex.test(rawCatLower)) continue;

      if (typeof tx.date !== 'string' || tx.date.length < 7) continue;
      if (filterMonth && !tx.date.startsWith(filterMonth)) continue;

      const cat = (tx.category && typeof tx.category === 'string' && tx.category.trim())
        ? tx.category.trim()
        : 'Other';
      if (opts.categories && Array.isArray(opts.categories) && !opts.categories.includes(cat)) {
        continue;
      }

      const amt = _convertToCurrency(rawAmt, tx.currency || 'CZK', currency, rates);
      const merchant = normalizeMerchant(tx);

      categorySpend[cat] = (categorySpend[cat] || 0) + amt;
      merchantCategorySpend[cat] = merchantCategorySpend[cat] || Object.create(null);
      merchantCategorySpend[cat][merchant] = (merchantCategorySpend[cat][merchant] || 0) + amt;

      const key = `${cat}:::${merchant}`;
      merchantTxs[key] = merchantTxs[key] || [];
      merchantTxs[key].push(tx);
    }

    const concentrations = [];

    for (const cat of Object.keys(merchantCategorySpend)) {
      const catTotal = categorySpend[cat] || 0;
      if (catTotal <= 0) continue;

      for (const merchant of Object.keys(merchantCategorySpend[cat])) {
        const mSpend = merchantCategorySpend[cat][merchant];
        const share = mSpend / catTotal;

        if (share >= shareThreshold && mSpend >= minSpend) {
          const key = `${cat}:::${merchant}`;
          const txs = merchantTxs[key] || [];
          const txCount = txs.length;
          // Ignore one-off or rare purchases (mathematically 100% share with 1-2 transactions is not a concentration habit)
          if (txCount < minTxCount) continue;
          const avgAmount = txCount > 0 ? _round2(mSpend / txCount) : 0;

          const sortedDates = txs.map(t => (t && typeof t.date === 'string') ? t.date : '').filter(Boolean).sort();
          const firstDate = sortedDates[0] || null;
          const lastDate = sortedDates[sortedDates.length - 1] || null;

          let severity = 'medium';
          let leakType = 'vendor_lock_in';
          let warning = '';
          let actionableRecommendation = '';

          const sharePct = (share * 100).toFixed(1);

          const catLower = String(cat || '').toLowerCase();
          if (catLower === 'food delivery') {
            leakType = 'convenience_markup';
            severity = (mSpend >= spend5k || share >= 0.70) ? 'high' : 'medium';
            warning = `Food delivery is ${sharePct}% concentrated on ${merchant} (${_round2(mSpend)} ${currency} across ${txCount} orders). Platform markups, delivery fees, and tips add ~20-30% overhead compared to grocery home cooking or direct takeout.`;
            actionableRecommendation = `Cap food delivery orders to ${currency === 'CZK' ? '1,500' : _round2(_convertToCurrency(1500, 'CZK', currency, rates))} ${currency}/month and consolidate meal planning to avoid impulse delivery fees.`;
          } else if (catLower === 'groceries' && (mSpend >= spend20k || share >= 0.60)) {
            leakType = 'delivery_premium';
            severity = (mSpend >= spend20k || share >= 0.60) ? 'high' : 'medium';
            warning = `${merchant} accounts for ${sharePct}% of total grocery outlay (${_round2(mSpend)} ${currency} over ${txCount} orders, avg ${avgAmount} ${currency}/order). Heavy reliance on a single grocery provider can incur higher unit prices and delivery premiums.`;
            actionableRecommendation = `Compare unit prices across supermarkets and consolidate orders into scheduled weekly restocks to curb basket creep.`;
          } else if (catLower === 'shopping') {
            leakType = 'frequent_micro_ordering';
            severity = (txCount >= 10 || mSpend >= spend20k) ? 'high' : 'medium';
            warning = `${merchant} dominates ${sharePct}% of discretionary shopping (${_round2(mSpend)} ${currency} across ${txCount} orders). Frequent one-click purchases indicate frictionless impulse ordering.`;
            actionableRecommendation = `Implement a mandatory 48-hour cooling-off rule before purchasing non-essential discretionary items on ${merchant}.`;
          } else if (catLower === 'dining & cafes' || catLower.includes('dining')) {
            leakType = 'frictionless_dining';
            severity = 'medium';
            warning = `${merchant} accounts for ${sharePct}% of dining spend (${_round2(mSpend)} ${currency} across ${txCount} visits). Frequent dining visits add up quickly over a billing cycle.`;
            actionableRecommendation = `Review monthly dining outlay and set a dedicated weekly dining/cafe allowance.`;
          } else {
            severity = (share >= 0.75 || mSpend >= spend10k) ? 'high' : 'medium';
            warning = `${merchant} accounts for ${sharePct}% of total spending in '${cat}' (${_round2(mSpend)} ${currency} across ${txCount} transactions). High vendor concentration exposes budget to price hikes and vendor lock-in.`;
            actionableRecommendation = `Audit spending with ${merchant} to verify alternatives or negotiate terms/discounts where applicable.`;
          }

          concentrations.push({
            merchant,
            category: cat,
            totalSpend: _round2(mSpend),
            categoryTotalSpend: _round2(catTotal),
            share: _round2(share),
            sharePercentage: _round2(share * 100),
            txCount,
            avgTransactionAmount: avgAmount,
            firstTransactionDate: firstDate,
            lastTransactionDate: lastDate,
            severity,
            isLeak: true,
            leakType,
            warning,
            actionableRecommendation,
            currency,
            period: filterMonth || 'all_time',
            hoverDetails: {
              title: `${merchant} · ${cat} Concentration`,
              summary: warning || `${merchant} accounts for ${_round2(share * 100)}% of ${cat} spending.`,
              metrics: [
                { label: 'Merchant Spend', value: `${_round2(mSpend)} ${currency}` },
                { label: 'Category Total', value: `${_round2(catTotal)} ${currency}` },
                { label: 'Category Share', value: `${_round2(share * 100)}%` },
                { label: 'Orders (Avg)', value: `${txCount} (${avgAmount} ${currency})` }
              ],
              highlights: actionableRecommendation ? [actionableRecommendation] : [],
              highlightsTitle: actionableRecommendation ? 'Recommended Action' : ''
            }
          });
        }
      }
    }

    concentrations.sort((a, b) => b.totalSpend - a.totalSpend);
    return concentrations;
  }

  /**
   * Helper: Convert a CZK-denominated internal value to display currency and format it.
   */
  function _formatCZKInCurrency(czkVal, currency, rates) {
    const targetCurr = String(currency || 'EUR').trim().toUpperCase();
    const val = targetCurr === 'CZK'
      ? (Number(czkVal) || 0)
      : _convertToCurrency(czkVal, 'CZK', targetCurr, rates);
    return _formatAmount(val, targetCurr);
  }

  /**
   * Helper: Model 1 — Spike Trimming Savings Calculator
   */
  function _computeSpikeTrimmingSavings(transactions, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const displayCurr = String(options.currency || 'EUR').trim().toUpperCase();
    const rates = options.rates || DEFAULT_EXCHANGE_RATES;
    const fmt = (czkVal) => _formatCZKInCurrency(czkVal, displayCurr, rates);
    let spikes = options.spikes;

    if (!Array.isArray(spikes)) {
      const baselines = calculateRollingCategoryBaselines(txList, { ...options, currency: 'CZK' });
      spikes = detectSpendingSpikes(txList, baselines, { ...options, currency: 'CZK' });
    }

    if (!Array.isArray(spikes) || spikes.length === 0) {
      return null;
    }

    const totalExcessCZK = spikes.reduce((sum, sp) => {
      let exCZK = 0;
      if (typeof sp.excessAmountCZK === 'number') {
        exCZK = sp.isProjectedSpike ? (sp.projectedExcessCZK || sp.excessAmountCZK) : sp.excessAmountCZK;
      } else {
        const ex = sp.isProjectedSpike ? (sp.projectedExcess || sp.excessAmount) : sp.excessAmount;
        const spCurrency = sp.currency || options.currency || 'CZK';
        exCZK = _convertToCurrency(ex, spCurrency, 'CZK', rates);
      }
      return sum + Math.max(0, Number(exCZK) || 0);
    }, 0);

    const monthlySavingsCZK = _round2(totalExcessCZK);
    const annualSavingsCZK = _round2(monthlySavingsCZK * 12);

    if (annualSavingsCZK <= 0) return null;

    const targetMonth = options.targetMonth || (spikes[0] && spikes[0].month) || 'recent';
    const formatSpikeExcess = (s) => {
      const exCZK = typeof s.excessAmountCZK === 'number'
        ? (s.isProjectedSpike ? (s.projectedExcessCZK || s.excessAmountCZK) : s.excessAmountCZK)
        : _convertToCurrency(s.isProjectedSpike ? (s.projectedExcess || s.excessAmount) : s.excessAmount, s.currency || displayCurr, 'CZK', rates);
      return fmt(exCZK);
    };

    return {
      id: 'rec_spike_trimming',
      modelType: 'spike_trimming',
      title: `Trim Category Spikes to Recover ${fmt(monthlySavingsCZK)}/mo`,
      category: 'Category Spike',
      priority: annualSavingsCZK >= 20000 ? 'urgent' : (annualSavingsCZK >= 10000 ? 'high' : 'medium'),
      annualSavingsCZK,
      monthlySavingsCZK,
      scoreBoost: '+5 pts',
      description: `Historical baseline evaluation detected ${spikes.length} spending spike(s) exceeding normal averages by +${fmt(monthlySavingsCZK)}/mo. Trimming outlier spending in spiked categories (${spikes.map(s => s.category).join(', ')}) back to trailing averages saves ${fmt(annualSavingsCZK)}/year.`,
      actionableSteps: [
        `Audit spending in top spiked categories: ${spikes.map(s => `${s.category} (+${formatSpikeExcess(s)})`).join(', ')}.`,
        `Reset category budgets to their rolling baseline mean for the next billing cycle.`,
        `Postpone non-essential discretionary purchases in affected categories until next month.`
      ],
      actionType: 'budget_cap',
      metrics: {
        spikeCount: spikes.length,
        spikes,
        targetMonth
      }
    };
  }

  /**
   * Helper: Model 2 — Food Delivery Capping Savings Calculator
   */
  function _computeFoodDeliveryCappingSavings(transactions, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const displayCurr = String(options.currency || 'EUR').trim().toUpperCase();
    const capMonthly = typeof options.deliveryCapMonthly === 'number'
      ? options.deliveryCapMonthly
      : 1500;
    const rates = options.rates || DEFAULT_EXCHANGE_RATES;
    const fmt = (czkVal) => _formatCZKInCurrency(czkVal, displayCurr, rates);

    const deliveryTxs = txList.filter(tx => {
      if (!tx || typeof tx !== 'object' || tx.isDeleted || tx.isInternal) return false;
      const amt = Number(tx.amount);
      if (!(amt < 0)) return false;
      if (tx.category === 'Internal Transfer') return false;
      if (options.excludeCurrentMonth && options.referenceMonth && typeof tx.date === 'string' && tx.date.slice(0, 7) === options.referenceMonth) {
        return false;
      }
      const cat = String(tx.category || '').toLowerCase();
      const hay = `${tx.description || ''} ${tx.merchant || ''}`.toLowerCase();
      return cat === 'food delivery' ||
        hay.includes('food delivery') || hay.includes('uber eats') ||
        hay.includes('doordash') || hay.includes('deliveroo') ||
        hay.includes('grubhub') || hay.includes('just eat');
    });

    if (deliveryTxs.length === 0 && typeof options.deliveryMonthlyAverage !== 'number' && typeof options.deliverySpendCZK !== 'number') {
      return null;
    }

    let monthlySpendCZK = 0;
    let totalSpendCZK = 0;
    let txCount = deliveryTxs.length;

    if (typeof options.deliveryMonthlyAverage === 'number') {
      monthlySpendCZK = options.deliveryMonthlyAverage;
      totalSpendCZK = monthlySpendCZK * (options.monthsCount || 1);
    } else {
      totalSpendCZK = (typeof options.deliverySpendCZK === 'number')
        ? options.deliverySpendCZK
        : deliveryTxs.reduce((sum, tx) => sum + _convertToCurrency(tx.amount, tx.currency || 'CZK', 'CZK', rates), 0);

      const distinctMonths = new Set(deliveryTxs.map(t => (t && typeof t.date === 'string') ? t.date.slice(0, 7) : ''));
      distinctMonths.delete('');
      if (options.excludeCurrentMonth && options.referenceMonth) {
        distinctMonths.delete(options.referenceMonth);
      }
      const monthsCount = (typeof options.monthsCount === 'number' && options.monthsCount > 0)
        ? options.monthsCount
        : Math.max(1, distinctMonths.size || 1);

      monthlySpendCZK = totalSpendCZK / monthsCount;
    }

    if (monthlySpendCZK <= capMonthly) {
      return null;
    }

    const monthlySavingsCZK = _round2(monthlySpendCZK - capMonthly);
    const annualSavingsCZK = _round2(monthlySavingsCZK * 12);

    return {
      id: 'rec_food_delivery_capping',
      modelType: 'food_delivery_capping',
      title: `Cap Food Delivery at ${fmt(capMonthly)}/mo`,
      category: 'Food Delivery',
      priority: annualSavingsCZK >= 20000 ? 'urgent' : (annualSavingsCZK >= 10000 ? 'high' : 'medium'),
      annualSavingsCZK,
      monthlySavingsCZK,
      scoreBoost: '+4 pts',
      description: `Historical food delivery spending averages ${fmt(monthlySpendCZK)}/month across ${txCount} orders. Capping delivery orders at ${fmt(capMonthly)}/month eliminates platform markups, delivery fees, and tips, saving ${fmt(monthlySavingsCZK)}/mo (${fmt(annualSavingsCZK)}/yr).`,
      actionableSteps: [
        `Set a hard monthly food delivery budget cap of ${fmt(capMonthly)}.`,
        `Consolidate takeout orders and switch to direct pickup or home meal prep.`,
        `Limit food delivery apps to scheduled weekend treats rather than weekday convenience.`
      ],
      actionType: 'budget_cap',
      metrics: {
        totalDeliverySpendCZK: _round2(totalSpendCZK),
        monthlyAverageCZK: _round2(monthlySpendCZK),
        targetCapMonthlyCZK: capMonthly,
        orderCount: txCount
      }
    };
  }

  /**
   * Helper: Model 3 — Zombie Subscriptions Savings Calculator
   */
  function _computeZombieSubscriptionSavings(recurring, transactions, options = {}) {
    const recList = Array.isArray(recurring) ? recurring : [];
    const txList = Array.isArray(transactions) ? transactions : [];
    const displayCurr = String(options.currency || 'EUR').trim().toUpperCase();
    const rates = options.rates || DEFAULT_EXCHANGE_RATES;
    const fmt = (czkVal) => _formatCZKInCurrency(czkVal, displayCurr, rates);
    const todayIso = new Date().toISOString().slice(0, 10);
    let dynamicRefDate = todayIso;
    for (let i = 0; i < txList.length; i++) {
      const d = txList[i] && typeof txList[i].date === 'string' ? txList[i].date.slice(0, 10) : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > dynamicRefDate) {
        dynamicRefDate = d;
      }
    }
    const refDate = (typeof options.referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.referenceDate))
      ? options.referenceDate
      : dynamicRefDate;
    const cadenceDays = { monthly: 35, quarterly: 100, 'bi-annually': 195, annually: 380 };

    const subs = recList.filter(r => r && typeof r === 'object' && r.group === 'subscription');
    const pausedSubs = [];
    for (let i = 0; i < subs.length; i++) {
      const item = subs[i];
      const isPaused = item.active === false || Number(item.amount || 0) === 0;
      if (!isPaused) continue;
      const cadence = (item.cadence && cadenceDays[item.cadence]) ? item.cadence : 'monthly';
      const windowDays = cadenceDays[cadence] || 35;
      const rawName = String(item.name || '').toLowerCase();

      let kw = '';
      if (rawName.includes('spotify')) kw = 'spotify';
      else if (rawName.includes('netflix')) kw = 'netflix';
      else if (rawName.includes('youtube')) kw = 'youtube';
      else if (rawName.includes('disney')) kw = 'disney';
      else if (rawName.includes('apple')) kw = 'apple';
      else if (rawName.includes('icloud')) kw = 'icloud';
      else if (rawName.includes('google one')) kw = 'google one';
      else if (rawName.includes('amazon prime')) kw = 'amazon prime';
      else kw = rawName.split('(')[0].trim();

      pausedSubs.push({ item, cadence, windowDays, kw, latestTx: null });
    }

    // Single-pass scan over debit transactions to find latest match for every paused subscription
    if (pausedSubs.length > 0) {
      for (let i = 0; i < txList.length; i++) {
        const t = txList[i];
        if (!t || typeof t !== 'object' || t.isDeleted || Number(t.amount) >= 0 || t.isInternal) continue;
        const text = `${t.description || ''} ${t.merchant || ''}`.toLowerCase();
        const tDate = t.date || '';
        for (let j = 0; j < pausedSubs.length; j++) {
          const ps = pausedSubs[j];
          if (ps.kw && text.includes(ps.kw)) {
            if (!ps.latestTx || tDate > (ps.latestTx.date || '')) {
              ps.latestTx = t;
            }
          }
        }
      }
    }

    const refMs = new Date(`${refDate}T12:00:00Z`).getTime();
    const activeLeaks = [];
    const dormantCancelled = [];
    const cadenceMonthlyDivisor = { monthly: 1, quarterly: 3, 'bi-annually': 6, annually: 12 };

    for (let j = 0; j < pausedSubs.length; j++) {
      const { item, cadence, windowDays, latestTx } = pausedSubs[j];
      const monthDiv = cadenceMonthlyDivisor[cadence] || 1;
      let daysElapsed = null;
      if (latestTx && latestTx.date && !isNaN(refMs)) {
        const txMs = new Date(`${latestTx.date}T12:00:00Z`).getTime();
        if (!isNaN(txMs)) {
          daysElapsed = Math.round((refMs - txMs) / (1000 * 60 * 60 * 24));
        }
      }

      const withinWindow = daysElapsed !== null && daysElapsed >= 0 && daysElapsed <= windowDays;
      if (withinWindow && latestTx) {
        const rawChargeCZK = _convertToCurrency(latestTx.amount, latestTx.currency || 'CZK', 'CZK', rates);
        const leakAmount = _round2(rawChargeCZK / monthDiv);
        activeLeaks.push({
          id: item.id,
          name: item.name,
          latestDate: latestTx.date,
          amount: leakAmount,
          cadence,
          daysElapsed
        });
      } else {
        let priorMonthly = 0;
        if (latestTx) {
          priorMonthly = _round2(_convertToCurrency(latestTx.amount, latestTx.currency || 'CZK', 'CZK', rates) / monthDiv);
        } else if (item.amount > 0) {
          priorMonthly = _round2(_convertToCurrency(item.amount, item.currency || 'CZK', 'CZK', rates) / monthDiv);
        }
        dormantCancelled.push({
          id: item.id,
          name: item.name,
          priorMonthly,
          latestDate: latestTx ? latestTx.date : null,
          daysElapsed
        });
      }
    }

    const activeLeakMonthlyCZK = _round2(activeLeaks.reduce((sum, l) => sum + (l.amount || 0), 0));
    const dormantMonthlyCZK = _round2(dormantCancelled.reduce((sum, d) => sum + (d.priorMonthly || 0), 0));

    if (activeLeakMonthlyCZK === 0 && dormantMonthlyCZK === 0) {
      return null;
    }

    let monthlySavingsCZK = 0;
    if (options.onlyActiveLeaks) {
      monthlySavingsCZK = activeLeakMonthlyCZK;
    } else if (options.onlyDormant || options.targetSubs === 'dormant') {
      monthlySavingsCZK = dormantMonthlyCZK;
    } else if (activeLeakMonthlyCZK > 0) {
      monthlySavingsCZK = activeLeakMonthlyCZK;
    } else {
      monthlySavingsCZK = dormantMonthlyCZK;
    }

    if (monthlySavingsCZK <= 0) return null;

    const annualSavingsCZK = _round2(monthlySavingsCZK * 12);
    const priority = activeLeaks.length > 0
      ? (annualSavingsCZK >= 20000 ? 'urgent' : 'high')
      : (annualSavingsCZK >= 10000 ? 'high' : 'medium');

    const leakNames = activeLeaks.map(l => l.name).join(', ');
    const dormantNames = dormantCancelled.map(d => d.name).join(', ');

    return {
      id: 'rec_zombie_subs',
      modelType: 'zombie_subscriptions',
      title: activeLeaks.length > 0
        ? `Cancel ${activeLeaks.length} Active Billing Leak${activeLeaks.length === 1 ? '' : 's'} (${leakNames})`
        : `Permanently Eliminate ${dormantCancelled.length} Dormant Subscription${dormantCancelled.length === 1 ? '' : 's'}`,
      category: 'Subscription Hygiene',
      priority,
      annualSavingsCZK,
      monthlySavingsCZK,
      scoreBoost: activeLeaks.length > 0 ? '+6 pts' : '+3 pts',
      description: activeLeaks.length > 0
        ? `Services marked as paused in your budget (${leakNames}) were billed within their cadence window, leaking ${fmt(activeLeakMonthlyCZK)}/mo (${fmt(activeLeakMonthlyCZK * 12)}/yr). Cancelling these charges terminates ongoing drain.`
        : `Unused/paused services (${dormantNames}) represent potential recurring savings of ${fmt(dormantMonthlyCZK)}/mo (${fmt(dormantMonthlyCZK * 12)}/yr). Ensuring they remain cancelled prevents accidental reactivation.`,
      actionableSteps: [
        ...(activeLeaks.map(l => `Cancel active subscription with ${l.name} to stop ongoing ${fmt(l.amount)} charge.`)),
        `Verify billing statements to confirm no dormant recurring debits remain active.`
      ],
      actionType: 'cancel_service',
      metrics: {
        activeLeaks,
        dormantCancelled,
        activeLeakMonthlyCZK,
        dormantMonthlyCZK
      }
    };
  }

  /**
   * Helper: Model 5 — Emergency Buffer Surplus / Cash Drag Deployment Calculator
   */
  function _computeBufferSurplusSavings(assets, fixedExpenses, options = {}) {
    const displayCurr = String(options.currency || 'EUR').trim().toUpperCase();
    const rates = options.rates || DEFAULT_EXCHANGE_RATES;
    const fmt = (czkVal) => _formatCZKInCurrency(czkVal, displayCurr, rates);
    const fixedMonthly = (typeof options.fixedExpenses === 'number')
      ? options.fixedExpenses
      : (typeof fixedExpenses === 'number' ? fixedExpenses : 0);

    if (fixedMonthly <= 0) {
      return null;
    }

    const bufferTargetMonths = typeof options.bufferTargetMonths === 'number' ? options.bufferTargetMonths : 6;
    const bufferMaxCZK = _round2(fixedMonthly * bufferTargetMonths);

    let liquidSavingsCZK = 0;
    if (typeof options.liquidSavingsCZK === 'number') {
      liquidSavingsCZK = options.liquidSavingsCZK;
    } else if (assets && typeof assets === 'object') {
      if (Array.isArray(assets)) {
        const item = assets.find(a => a && typeof a === 'object' && (a.id === 'asset_savings' || a.type === 'savings' || (a.name && String(a.name).toLowerCase().includes('savings'))));
        if (item && Number.isFinite(Number(item.value))) {
          liquidSavingsCZK = _convertToCurrency(Number(item.value || 0), item.currency || 'CZK', 'CZK', rates);
        }
      } else if (assets.liquid && Array.isArray(assets.liquid)) {
        const item = assets.liquid.find(a => a && typeof a === 'object' && (a.id === 'asset_savings' || (a.name && String(a.name).toLowerCase().includes('savings'))));
        if (item && Number.isFinite(Number(item.value))) {
          liquidSavingsCZK = _convertToCurrency(Number(item.value || 0), item.currency || 'CZK', 'CZK', rates);
        }
      }
    }

    const surplusCZK = Math.max(0, _round2(liquidSavingsCZK - bufferMaxCZK));
    if (surplusCZK <= 0) {
      return null;
    }

    const etfYield = typeof options.etfYieldPct === 'number' ? options.etfYieldPct : 0.07;
    const annualSavingsCZK = _round2(surplusCZK * etfYield);
    const monthlySavingsCZK = _round2(annualSavingsCZK / 12);

    return {
      id: 'rec_buffer_surplus',
      modelType: 'buffer_surplus',
      benefitType: 'investment_return',
      title: `Deploy ${fmt(surplusCZK)} Cash Drag into Global Equity ETF`,
      category: 'Capital Efficiency',
      priority: annualSavingsCZK >= 20000 ? 'urgent' : (annualSavingsCZK >= 10000 ? 'high' : 'medium'),
      annualSavingsCZK,
      monthlySavingsCZK,
      scoreBoost: 'Wealth Accelerator',
      description: `Your savings account holds ${fmt(liquidSavingsCZK)} against a 6-month upper buffer ceiling of ${fmt(bufferMaxCZK)} (${bufferTargetMonths} months of fixed costs at ${fmt(fixedMonthly)}/mo). Deploying the ${fmt(surplusCZK)} idle surplus via DCA into accumulating global equities (VWCE) at an expected ${Math.round(etfYield * 100)}% p.a. generates ~${fmt(annualSavingsCZK)}/year (${fmt(monthlySavingsCZK)}/mo).`,
      actionableSteps: [
        `Retain ${fmt(bufferMaxCZK)} in the high-yield savings account as your 6-month liquidity cushion.`,
        `Set up a 12-month DCA schedule transferring ${fmt(Math.round(surplusCZK / 12))}/month into a low-cost global index ETF (e.g. VWCE).`,
        `Automate the recurring transfer to minimize cash drag and market timing risk.`
      ],
      actionType: 'dca_transfer',
      metrics: {
        liquidSavingsCZK,
        fixedExpensesMonthly: fixedMonthly,
        bufferTargetMonths,
        bufferMaxCZK,
        surplusCZK,
        etfYieldPct: etfYield
      }
    };
  }

  /**
   * Helper: Model 6 — Low-Cost ETF TER Savings Calculator (Generic High-Fee & Active Fund Detection)
   */
  function _computeLowCostETFSavings(assets, recurring, options = {}) {
    const recList = Array.isArray(recurring) ? recurring : [];
    const displayCurr = String(options.currency || 'EUR').trim().toUpperCase();
    const rates = options.rates || DEFAULT_EXCHANGE_RATES;
    const fmt = (czkVal) => _formatCZKInCurrency(czkVal, displayCurr, rates);
    const benchmarkTER = 0.22; // Core global index ETF benchmark (e.g. VWCE)

    let highFeeHoldingsValueCZK = 0;
    let highFeeHoldingsAnnualSavingsCZK = 0;
    const detectedLabels = [];

    if (typeof options.highFeeHoldingsValueCZK === 'number' && options.highFeeHoldingsValueCZK > 0) {
      highFeeHoldingsValueCZK = options.highFeeHoldingsValueCZK;
      const customDelta = typeof options.terDeltaRate === 'number' ? options.terDeltaRate : 0.0128; // ~1.50% - 0.22%
      highFeeHoldingsAnnualSavingsCZK = _round2(highFeeHoldingsValueCZK * customDelta);
      detectedLabels.push('High-Fee Funds');
    } else {
      const holdingsList = [];
      if (assets && typeof assets === 'object') {
        if (assets.ibkr && typeof assets.ibkr === 'object') {
          for (const accKey of Object.keys(assets.ibkr)) {
            if (Array.isArray(assets.ibkr[accKey])) holdingsList.push(...assets.ibkr[accKey]);
          }
        }
        if (Array.isArray(assets.liquid)) holdingsList.push(...assets.liquid);
        if (Array.isArray(assets.nonLiquid)) holdingsList.push(...assets.nonLiquid);
      }
      if (Array.isArray(assets)) {
        for (const a of assets) {
          if (a && typeof a === 'object') {
            if (Array.isArray(a.holdings)) holdingsList.push(...a.holdings);
            else holdingsList.push(a);
          }
        }
      }

      for (const h of holdingsList) {
        if (!h || typeof h !== 'object') continue;
        const sym = normalizeTicker(h.symbol || h.ticker || '');
        const kb = sym ? ETF_KNOWLEDGE_BASE[sym] : null;
        const nameLower = `${h.name || ''} ${h.note || ''} ${h.institution || ''}`.toLowerCase();
        const isActiveBankFund = /\b(mutual fund|bank fund|active fund|managed fund|podílový fond|podielovy fond)\b/i.test(nameLower);
        const explicitTer = Number(h.ter ?? h.estimatedTER ?? (kb ? kb.ter : NaN));
        const effectiveTer = Number.isFinite(explicitTer) ? explicitTer : (isActiveBankFund ? 1.50 : 0);
        const isHighFee = effectiveTer >= 0.75 || isActiveBankFund;
        const isDistributingWithAlt = kb && kb.distributionPolicy === 'distributing' && Array.isArray(kb.betterAlternatives) && kb.betterAlternatives.length > 0;

        if (!isHighFee && !isDistributingWithAlt) continue;

        let valCZK = 0;
        const rawVal = Number(h.marketValue ?? h.value ?? 0);
        if (rawVal > 0) {
          const curr = h.currency || 'CZK';
          valCZK = _convertToCurrency(rawVal, curr, 'CZK', rates);
        } else if (Number(h.shares) > 0 && Number(h.lastPrice || h.avgPrice) > 0) {
          const p = Number(h.lastPrice || h.avgPrice);
          const mv = Number(h.shares) * p;
          valCZK = _convertToCurrency(mv, h.currency || 'EUR', 'CZK', rates);
        }
        if (valCZK <= 0) continue;

        const terDelta = Math.max(0, (effectiveTer - benchmarkTER) / 100);
        const divDrag = isDistributingWithAlt && kb.czechTaxStatus ? ((kb.czechTaxStatus.taxDragEstimatedPct || 0) / 100) : 0;
        const annualSave = _round2(valCZK * (terDelta + divDrag));
        if (annualSave > 0) {
          highFeeHoldingsValueCZK = _round2(highFeeHoldingsValueCZK + valCZK);
          highFeeHoldingsAnnualSavingsCZK = _round2(highFeeHoldingsAnnualSavingsCZK + annualSave);
          const label = sym || h.name || 'Active Mutual Fund';
          if (!detectedLabels.includes(label)) detectedLabels.push(label);
        }
      }
    }

    let activeFundMonthlyFlowCZK = 0;
    if (typeof options.activeFundMonthlyFlowCZK === 'number') {
      activeFundMonthlyFlowCZK = options.activeFundMonthlyFlowCZK;
    } else {
      for (const r of recList) {
        if (!r || typeof r !== 'object' || r.active === false) continue;
        const rText = `${r.id || ''} ${r.name || ''} ${r.notes || ''}`.toLowerCase();
        if (r.group === 'investment' && /\b(mutual fund|bank fund|active fund|managed fund|podílový fond|podielovy fond)\b/i.test(rText)) {
          activeFundMonthlyFlowCZK += _convertToCurrency(r.amount || 0, r.currency || 'CZK', 'CZK', rates);
        }
      }
    }

    const activeFundAnnualFlowCZK = _round2(activeFundMonthlyFlowCZK * 12);
    const activeFundTERDelta = 0.0128; // ~1.50% active fund TER - 0.22% index ETF TER
    const activeFundFlowTERSavingsCZK = _round2(activeFundAnnualFlowCZK * activeFundTERDelta);
    const activeFundEntryFeeSavingsCZK = _round2(activeFundAnnualFlowCZK * 0.015);
    const activeFundTotalAnnualSavingsCZK = _round2(activeFundFlowTERSavingsCZK + activeFundEntryFeeSavingsCZK);

    const totalAnnualSavingsCZK = _round2(highFeeHoldingsAnnualSavingsCZK + activeFundTotalAnnualSavingsCZK);
    const totalMonthlySavingsCZK = _round2(totalAnnualSavingsCZK / 12);

    if (totalAnnualSavingsCZK <= 0) {
      return null;
    }

    const steps = [];
    const descParts = [];
    if (activeFundTotalAnnualSavingsCZK > 0) {
      if (!detectedLabels.includes('Active Bank Funds')) detectedLabels.push('Active Bank Funds');
      descParts.push(`switching active mutual fund contributions (${fmt(activeFundMonthlyFlowCZK)}/mo) to low-cost index ETFs saves ${fmt(activeFundTotalAnnualSavingsCZK)}/yr`);
      steps.push(`Redirect monthly ${fmt(activeFundMonthlyFlowCZK)} active fund standing order to a low-cost brokerage index ETF (e.g. VWCE / VUAA).`);
    }
    if (highFeeHoldingsAnnualSavingsCZK > 0) {
      descParts.push(`transitioning higher-fee/distributing positions to low-cost accumulating index ETFs saves ${fmt(highFeeHoldingsAnnualSavingsCZK)}/yr`);
      steps.push(`Route new contributions into low-cost accumulating index ETFs (e.g. VWCE 0.22% TER or VUAA 0.07% TER).`);
      steps.push(`Review local capital gains holding-period rules before selling existing positions.`);
    }

    return {
      id: 'rec_etf_ter_savings',
      modelType: 'etf_ter_savings',
      title: `Switch High-Fee Funds (${detectedLabels.slice(0, 3).join(', ')}) to Low-Cost ETFs`,
      category: 'Portfolio Optimization',
      priority: totalAnnualSavingsCZK >= 3000 ? 'medium' : 'opportunity',
      annualSavingsCZK: totalAnnualSavingsCZK,
      monthlySavingsCZK: totalMonthlySavingsCZK,
      scoreBoost: '+2 pts',
      description: `Transitioning high-fee funds to low-cost accumulating index ETFs reduces ongoing fee and dividend drag: ${descParts.join('; ')}.`,
      actionableSteps: steps,
      actionType: 'portfolio_switch',
      metrics: {
        highFeeHoldingsValueCZK,
        highFeeHoldingsAnnualSavingsCZK,
        activeFundMonthlyFlowCZK,
        activeFundAnnualFlowCZK,
        activeFundFlowTERSavingsCZK,
        activeFundEntryFeeSavingsCZK,
        activeFundTotalAnnualSavingsCZK,
        activeFundTERDelta,
        benchmarkTER
      }
    };
  }

  /**
   * Master Quantified Savings Calculator across all 6 models with prioritization engine.
   */
  function calculateQuantifiedSavings(state, options = {}) {
    if (!state || typeof state !== 'object') return [];
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = String(opts.currency || (state.settings && state.settings.currency) || 'EUR').trim().toUpperCase();
    const rates = opts.rates || (state.exchangeRates && state.exchangeRates) || DEFAULT_EXCHANGE_RATES;
    const modelOpts = Object.assign({}, opts, { currency, rates });

    const txList = Array.isArray(state.transactions) ? state.transactions : [];
    const recList = Array.isArray(state.recurring) ? state.recurring : [];
    const assets = (state.assets && typeof state.assets === 'object') ? state.assets : {};

    const rawRecs = [];

    // Model 1: Category Spike Trimming
    const spikeRec = _computeSpikeTrimmingSavings(txList, modelOpts);
    if (spikeRec && spikeRec.annualSavingsCZK > 0) rawRecs.push(spikeRec);

    // Model 2: Food Delivery Capping
    const deliveryRec = _computeFoodDeliveryCappingSavings(txList, modelOpts);
    if (deliveryRec && deliveryRec.annualSavingsCZK > 0) rawRecs.push(deliveryRec);

    // Model 3: Zombie Subscriptions
    const subRec = _computeZombieSubscriptionSavings(recList, txList, modelOpts);
    if (subRec && subRec.annualSavingsCZK > 0) rawRecs.push(subRec);

    // Model 5: Emergency Buffer Surplus / Cash Drag
    let fixedExpenses = (state.budgetBaseline && Number(state.budgetBaseline.fixedExpenses) > 0)
      ? Number(state.budgetBaseline.fixedExpenses)
      : undefined;
    if (fixedExpenses === undefined) {
      const recurringFixedCZK = recList.reduce((sum, r) => {
        if (!r || typeof r !== 'object' || r.active === false || r.group !== 'fixed') return sum;
        const amt = Number(r.amount) || 0;
        if (amt <= 0) return sum;
        return sum + _convertToCurrency(amt, r.currency || 'CZK', 'CZK', rates);
      }, 0);
      if (recurringFixedCZK > 0) {
        fixedExpenses = _round2(recurringFixedCZK);
      } else if (state.budgetBaseline && Number(state.budgetBaseline.emergencyBufferMax) > 0) {
        fixedExpenses = _round2(Number(state.budgetBaseline.emergencyBufferMax) / 6);
      }
    }
    const bufferRec = _computeBufferSurplusSavings(assets, fixedExpenses, modelOpts);
    if (bufferRec && bufferRec.annualSavingsCZK > 0) rawRecs.push(bufferRec);

    // Model 6: Low-Cost ETF TER Savings
    const etfRec = _computeLowCostETFSavings(assets, recList, modelOpts);
    if (etfRec && etfRec.annualSavingsCZK > 0) rawRecs.push(etfRec);

    // Filter out dismissed recommendation IDs
    let filteredRecs = rawRecs;
    if (Array.isArray(opts.dismissedRecommendationIds) && opts.dismissedRecommendationIds.length > 0) {
      const dismissed = new Set(opts.dismissedRecommendationIds);
      filteredRecs = rawRecs.filter(r => !dismissed.has(r.id));
    }

    // Sort strictly by annualSavingsCZK descending
    filteredRecs.sort((a, b) => {
      const diff = (b.annualSavingsCZK || 0) - (a.annualSavingsCZK || 0);
      if (Math.abs(diff) > 0.001) return diff;
      const priorityWeights = { urgent: 4, high: 3, medium: 2, opportunity: 1 };
      const pDiff = (priorityWeights[b.priority] || 0) - (priorityWeights[a.priority] || 0);
      if (pDiff !== 0) return pDiff;
      return String(a.id).localeCompare(String(b.id));
    });

    // Apply currency conversions to recommendations
    const results = filteredRecs.map(rec => {
      const annualCZK = rec.annualSavingsCZK;
      const monthlyCZK = rec.monthlySavingsCZK;
      const annualVal = currency === 'CZK' ? annualCZK : _round2(_convertToCurrency(annualCZK, 'CZK', currency, rates));
      const monthlyVal = currency === 'CZK' ? monthlyCZK : _round2(_convertToCurrency(monthlyCZK, 'CZK', currency, rates));

      const benefitType = rec.benefitType || (rec.modelType === 'buffer_surplus' ? 'investment_return' : 'savings');
      const verb = benefitType === 'investment_return' ? 'Est. Return' : 'Save';
      const formatted = currency === 'CZK'
        ? `${verb} ${Math.round(monthlyVal).toLocaleString('en-US').replace(/,/g, ' ')} CZK/mo (${Math.round(annualVal).toLocaleString('en-US').replace(/,/g, ' ')} CZK/yr)`
        : `${verb} ${Math.round(monthlyVal).toLocaleString('en-US')} ${currency}/mo (${Math.round(annualVal).toLocaleString('en-US')} ${currency}/yr)`;

      const steps = Array.isArray(rec.actionSteps) ? rec.actionSteps.filter(Boolean) : [];
      const impactLabel = benefitType === 'investment_return' ? 'Est. Return' : 'Est. Savings';

      return {
        ...rec,
        benefitType,
        currency,
        annualSavings: annualVal,
        monthlySavings: monthlyVal,
        impactFormatted: formatted,
        hoverDetails: {
          title: rec.title || 'Prioritized Action Item',
          summary: rec.description || formatted,
          metrics: [
            { label: `Monthly ${impactLabel}`, value: `${_round2(monthlyVal)} ${currency}/mo` },
            { label: `Annual ${impactLabel}`, value: `${_round2(annualVal)} ${currency}/yr` },
            { label: 'Category', value: rec.category || rec.targetCategory || 'Optimization' },
            { label: 'Priority', value: String(rec.priority || 'medium').toUpperCase() }
          ],
          highlights: steps,
          highlightsTitle: steps.length > 0 ? 'Action Steps' : ''
        }
      };
    });

    return results;
  }

  /**
   * Master Spending Evaluation combining baselines, spikes, merchant concentration, and quantified savings.
   */
  function evaluateSpending(state, options = {}) {
    const safeState = (state && typeof state === 'object') ? state : {};
    const txList = Array.isArray(safeState.transactions) ? safeState.transactions : [];
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = opts.currency || (safeState.settings && safeState.settings.currency) || 'EUR';

    const baselines = calculateRollingCategoryBaselines(txList, {
      ...opts,
      currency
    });

    const spikes = detectSpendingSpikes(txList, baselines, {
      ...opts,
      currency
    });

    const merchantConcentrations = detectMerchantConcentrations(txList, {
      ...opts,
      currency
    });

    const quantifiedSavings = calculateQuantifiedSavings(safeState, {
      ...opts,
      currency,
      spikes
    });

    // Keep true cost/fee/tax savings mutually exclusive from expected investment return upside (e.g. cash-drag ETF yield)
    const savingsOnlyRecs = quantifiedSavings.filter(r => r.benefitType !== 'investment_return' && r.modelType !== 'buffer_surplus');
    const returnUpsideRecs = quantifiedSavings.filter(r => r.benefitType === 'investment_return' || r.modelType === 'buffer_surplus');

    const totalMonthlySavingsCZK = _round2(savingsOnlyRecs.reduce((sum, r) => sum + (r.monthlySavingsCZK || 0), 0));
    const totalAnnualSavingsCZK = _round2(savingsOnlyRecs.reduce((sum, r) => sum + (r.annualSavingsCZK || 0), 0));
    const totalMonthlySavings = currency === 'CZK' ? totalMonthlySavingsCZK : _round2(_convertToCurrency(totalMonthlySavingsCZK, 'CZK', currency, opts.rates || safeState.exchangeRates));
    const totalAnnualSavings = currency === 'CZK' ? totalAnnualSavingsCZK : _round2(_convertToCurrency(totalAnnualSavingsCZK, 'CZK', currency, opts.rates || safeState.exchangeRates));

    const totalAnnualReturnUpsideCZK = _round2(returnUpsideRecs.reduce((sum, r) => sum + (r.annualSavingsCZK || 0), 0));
    const totalAnnualReturnUpside = currency === 'CZK' ? totalAnnualReturnUpsideCZK : _round2(_convertToCurrency(totalAnnualReturnUpsideCZK, 'CZK', currency, opts.rates || safeState.exchangeRates));

    return {
      evaluatedAt: new Date().toISOString(),
      targetMonth: opts.targetMonth || (baselines && baselines.referenceMonth) || null,
      currency,
      baselines,
      spikes,
      merchantConcentrations,
      quantifiedSavings,
      savingsOnlyRecs,
      returnUpsideRecs,
      totalMonthlySavingsCZK,
      totalAnnualSavingsCZK,
      totalMonthlySavings,
      totalAnnualSavings,
      totalAnnualReturnUpsideCZK,
      totalAnnualReturnUpside,
      topSpike: spikes.length > 0 ? spikes[0] : null,
      topMerchantConcentration: merchantConcentrations.length > 0 ? merchantConcentrations[0] : null
    };
  }

  /**
   * Helper: Round number to 4 decimal places (for fractional shares)
   */
  function _round4(val) {
    return Math.round((Number(val) || 0) * 10000) / 10000;
  }

  /**
   * Helper: Standard monthly compounding future value calculation:
   * FV = P0 * (1 + r/12)^n + PMT * [((1 + r/12)^n - 1) / (r/12)]
   */
  function _computeMonthlyFV(P0, PMT, annualRate, months) {
    const p0 = Number(P0) || 0;
    const pmt = Number(PMT) || 0;
    const n = Math.max(0, Math.floor(months || 0));
    const r = Number(annualRate) || 0;
    if (n === 0) return p0;
    if (r === 0) return p0 + pmt * n;
    const i = r / 12.0;
    const factor = Math.pow(1 + i, n);
    return p0 * factor + pmt * ((factor - 1) / i);
  }

  // =========================================================================
  // MILESTONE M3: Investment Transfers & DCA Cost Basis Tracking Engine
  // =========================================================================

  const INVESTMENT_DESTINATIONS = {
    ibkr_secondary: {
      key: 'ibkr_secondary',
      name: 'Brokerage - Secondary Portfolio',
      assetId: 'assets.ibkr.secondary',
      defaultTicker: 'VWCE',
      defaultQuoteCurrency: 'EUR'
    },
    ibkr_main: {
      key: 'ibkr_main',
      name: 'Brokerage - Main Account',
      assetId: 'assets.ibkr.main',
      defaultTicker: 'VWCE',
      defaultQuoteCurrency: 'EUR'
    },
    pension: {
      key: 'pension',
      name: 'Pension / Retirement Fund',
      assetId: 'asset_pension',
      defaultTicker: 'PENSION',
      defaultQuoteCurrency: 'CZK'
    },
    bank_fund: {
      key: 'bank_fund',
      name: 'Active Bank / Mutual Fund',
      assetId: null,
      defaultTicker: 'MUTUAL_FUND',
      defaultQuoteCurrency: 'EUR'
    },
    brokerage: {
      key: 'brokerage',
      name: 'Online Brokerage',
      assetId: null,
      defaultTicker: 'VWCE',
      defaultQuoteCurrency: 'EUR'
    },
    other: {
      key: 'other',
      name: 'Other Investment Account',
      assetId: null,
      defaultTicker: 'CUSTOM',
      defaultQuoteCurrency: 'EUR'
    }
  };

  function _isInvestmentTransfer(tx) {
    if (!tx || typeof tx !== 'object' || tx.isDeleted) return false;
    const rawAmt = Number(tx.amount);
    if (!(rawAmt < 0)) return false; // Outflow debits only

    if (tx.isInvestmentTransfer === true) return true;
    if (tx.category === 'Investments') return true;
    if (tx.ticker && String(tx.ticker).trim()) return true;

    if (typeof global !== 'undefined' && global.PFD && global.PFD.Assets && typeof global.PFD.Assets.isInvestmentTransfer === 'function') {
      try {
        if (global.PFD.Assets.isInvestmentTransfer(tx)) return true;
      } catch (_) {}
    }

    if (tx.isInternal && !tx.isInvestmentTransfer && !tx.ticker && tx.category !== 'Investments') {
      return false;
    }

    const searchTokens = [
      tx.counterpartyAccount,
      tx.counterpartyName,
      tx.payee,
      tx.merchant,
      tx.description,
      tx.notes,
      tx.note,
      tx.rawTxType,
      tx.rawCategory,
      tx.account
    ].filter(Boolean).map(s => String(s).toLowerCase()).join(' ');

    if (!searchTokens) return false;

    if (/\b(interactive brokers|ibkr|vanguard|fidelity|schwab|xtb|trading 212|brokerage)\b/i.test(searchTokens)) return true;
    if (/\b(penzijní|penzijni|pension|dps|401k|ira|sipp|isa)\b/i.test(searchTokens)) return true;
    if (/\b(mutual fund|bank fund|podílový fond)\b/i.test(searchTokens)) return true;
    if (/\b(vwce|vuaa|cspx|iwda|sxr8|spyl|vwrl|voo|vti)\b/i.test(searchTokens)) return true;

    return false;
  }

  function _resolveInvestmentDestination(tx) {
    const searchTokens = [
      tx.counterpartyAccount,
      tx.counterpartyName,
      tx.payee,
      tx.merchant,
      tx.description,
      tx.notes,
      tx.note,
      tx.rawTxType,
      tx.rawCategory,
      tx.account
    ].filter(Boolean).map(s => String(s).toLowerCase()).join(' ');

    if (/\b(secondary|ibkr secondary)\b/i.test(searchTokens)) {
      return 'ibkr_secondary';
    }
    if (/\b(interactive brokers|ibkr|ibkr main)\b/i.test(searchTokens)) {
      return 'ibkr_main';
    }
    if (/\b(penzijní|penzijni|pension|dps)\b/i.test(searchTokens)) {
      return 'pension';
    }
    if (/\b(mutual fund|bank fund|podílový fond)\b/i.test(searchTokens)) {
      return 'bank_fund';
    }
    if (/\b(vanguard|fidelity|schwab|xtb|trading 212|brokerage)\b/i.test(searchTokens)) {
      return 'brokerage';
    }
    return 'other';
  }

  function _findMatchingHolding(assets, destKey, ticker) {
    if (!assets || typeof assets !== 'object') return null;
    const sym = ticker ? normalizeTicker(ticker) : '';

    if (destKey === 'ibkr_main' && assets.ibkr && Array.isArray(assets.ibkr.main)) {
      const found = assets.ibkr.main.find(h => h && normalizeTicker(h.symbol) === sym);
      if (found) return found;
    }
    if (destKey === 'ibkr_secondary' && assets.ibkr && Array.isArray(assets.ibkr.secondary)) {
      const found = assets.ibkr.secondary.find(h => h && normalizeTicker(h.symbol) === sym);
      if (found) return found;
    }

    const list = Array.isArray(assets) ? assets : (Array.isArray(assets.liquid) ? assets.liquid : []);
    const dest = INVESTMENT_DESTINATIONS[destKey];
    if (dest && dest.assetId) {
      const found = list.find(a => a && (a.id === dest.assetId || (typeof a.name === 'string' && a.name.toLowerCase().includes(destKey))));
      if (found) return found;
    }
    if (sym && list.length > 0) {
      const found = list.find(a => a && (normalizeTicker(a.symbol) === sym || (typeof a.name === 'string' && a.name.toUpperCase().includes(sym))));
      if (found) return found;
    }
    return null;
  }

  function analyzeInvestmentTransfers(transactions, assets, options = {}) {
    const txList = Array.isArray(transactions) ? transactions : [];
    const opts = (options && typeof options === 'object') ? options : {};
    const targetCurrency = opts.currency ? String(opts.currency).trim().toUpperCase() : 'CZK';
    const rates = (opts.rates && typeof opts.rates === 'object') ? opts.rates : DEFAULT_EXCHANGE_RATES;
    const customQuotes = (opts.quotes && typeof opts.quotes === 'object' && opts.quotes !== null) ? opts.quotes : {};

    // 1. Identify investment transfers
    const investmentTxs = txList.filter(_isInvestmentTransfer);

    if (investmentTxs.length === 0) {
      return {
        analyzedAt: new Date().toISOString(),
        currency: targetCurrency,
        rates,
        overallCostBasis: null,
        summary: {
          totalTransfersCount: 0,
          totalInvested: 0,
          totalInvestedCZK: 0,
          firstTransferDate: null,
          lastTransferDate: null,
          activeMonthsCount: 0,
          spanMonthsCount: 0,
          averageMonthlyInvestment: 0,
          averageMonthlyInvestmentCZK: 0,
          monthlyDeposits: {},
          monthlyMean: 0,
          monthlyStdDev: 0,
          coefficientOfVariation: 0,
          consistencyScore: 100,
          consistencyRating: 'insufficient_data',
          tranchesWithPriceCount: 0,
          tranchesBelowAverageCount: 0,
          tranchesAboveAverageCount: 0,
          overallCostBasis: null
        },
        tranches: [],
        byDestination: {},
        byTicker: {}
      };
    }

    // 2. Build preliminary tranches and resolve tickers / purchase prices
    const preliminaryTranches = [];
    const tickerCapitalMap = {};
    const tickerSharesMap = {};
    const tickerQuoteCurrMap = {};

    for (const tx of investmentTxs) {
      const destKey = _resolveInvestmentDestination(tx);
      const dest = INVESTMENT_DESTINATIONS[destKey] || INVESTMENT_DESTINATIONS.other;

      const searchStr = [
        tx.counterpartyAccount,
        tx.counterpartyName,
        tx.payee,
        tx.merchant,
        tx.description,
        tx.notes,
        tx.note,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' ');

      let rawTicker = '';
      if (tx.ticker && String(tx.ticker).trim()) {
        rawTicker = String(tx.ticker).trim();
      } else {
        const m = searchStr.match(/\b(vwce|vuaa|cspx|iwda|sxr8|spyl|vwrl|voo|vti)\b/i);
        if (m) {
          rawTicker = m[1].toUpperCase();
        } else {
          rawTicker = dest.defaultTicker;
        }
      }
      const ticker = normalizeTicker(rawTicker) || 'CUSTOM';

      let quoteCurrency = dest.defaultQuoteCurrency || targetCurrency;
      if (ETF_KNOWLEDGE_BASE[ticker]) {
        quoteCurrency = ETF_KNOWLEDGE_BASE[ticker].priceCurrency || ETF_KNOWLEDGE_BASE[ticker].currency || quoteCurrency;
      }
      tickerQuoteCurrMap[ticker] = quoteCurrency;

      const holding = _findMatchingHolding(assets, destKey, ticker);

      let purchasePrice = null;
      let priceSource = 'none';

      if (typeof tx.stockPrice === 'number' && tx.stockPrice > 0) {
        purchasePrice = tx.stockPrice;
        priceSource = 'recorded_tx';
      } else if (typeof tx.purchasePrice === 'number' && tx.purchasePrice > 0) {
        purchasePrice = tx.purchasePrice;
        priceSource = 'recorded_tx';
      } else if (typeof tx.price === 'number' && tx.price > 0) {
        purchasePrice = tx.price;
        priceSource = 'recorded_tx';
      } else if (typeof customQuotes[ticker] === 'number' && customQuotes[ticker] > 0) {
        purchasePrice = customQuotes[ticker];
        priceSource = 'options_quotes';
      } else if (typeof customQuotes[rawTicker] === 'number' && customQuotes[rawTicker] > 0) {
        purchasePrice = customQuotes[rawTicker];
        priceSource = 'options_quotes';
      } else if (holding && typeof holding.lastPrice === 'number' && holding.lastPrice > 0) {
        purchasePrice = holding.lastPrice;
        priceSource = 'holding';
      } else if (holding && typeof holding.avgPrice === 'number' && holding.avgPrice > 0) {
        purchasePrice = holding.avgPrice;
        priceSource = 'holding';
      } else if (ETF_KNOWLEDGE_BASE[ticker] && typeof ETF_KNOWLEDGE_BASE[ticker].currentPrice === 'number') {
        purchasePrice = ETF_KNOWLEDGE_BASE[ticker].currentPrice;
        priceSource = 'knowledge_base';
      } else if (ETF_KNOWLEDGE_BASE[ticker] && typeof ETF_KNOWLEDGE_BASE[ticker].defaultPrice === 'number') {
        purchasePrice = ETF_KNOWLEDGE_BASE[ticker].defaultPrice;
        priceSource = 'knowledge_base';
      }

      const rawAmt = Math.abs(Number(tx.amount) || 0);
      const txCurr = String(tx.currency || 'CZK').trim().toUpperCase();

      const amountTarget = _round2(_convertToCurrency(rawAmt, txCurr, targetCurrency, rates));
      const amountCZK = _round2(_convertToCurrency(rawAmt, txCurr, 'CZK', rates));

      const amountQuote = _round2(_convertToCurrency(rawAmt, txCurr, quoteCurrency, rates));

      let sharesAcquired = null;
      if (purchasePrice != null && purchasePrice > 0) {
        sharesAcquired = _round4(amountQuote / purchasePrice);
        tickerSharesMap[ticker] = (tickerSharesMap[ticker] || 0) + sharesAcquired;
        tickerCapitalMap[ticker] = (tickerCapitalMap[ticker] || 0) + amountQuote;
      }

      preliminaryTranches.push({
        id: tx.id || `inv_tx_${Math.random().toString(36).slice(2, 9)}`,
        date: tx.date || null,
        rawAmount: rawAmt,
        rawCurrency: txCurr,
        amountTarget,
        amountCZK,
        amountQuote,
        targetCurrency,
        quoteCurrency,
        destinationKey: destKey,
        destinationName: dest.name,
        assetId: dest.assetId,
        ticker,
        purchasePrice,
        priceSource,
        sharesAcquired,
        holdingAveragePrice: holding ? (holding.avgPrice ?? holding.lastPrice ?? null) : null,
        merchant: normalizeMerchant(tx),
        description: tx.description || ''
      });
    }

    preliminaryTranches.sort((a, b) => {
      const da = a.date || '';
      const db = b.date || '';
      return da > db ? 1 : (da < db ? -1 : 0);
    });

    // 3. Compute weighted average cost basis per ticker
    const tickerCostBasis = {};
    for (const tick of Object.keys(tickerCapitalMap)) {
      const totShares = tickerSharesMap[tick] || 0;
      const totCap = tickerCapitalMap[tick] || 0;
      tickerCostBasis[tick] = totShares > 0 ? _round2(totCap / totShares) : null;
    }

    // 4. Enrich tranches with timing and market quote evaluation
    const enrichedTranches = [];
    const byDestination = {};
    const byTicker = {};

    for (const t of preliminaryTranches) {
      const tick = t.ticker;
      const quoteCurr = t.quoteCurrency;
      const costBasis = tickerCostBasis[tick] ?? t.holdingAveragePrice ?? null;

      let currentMarketPrice = null;
      if (typeof customQuotes[tick] === 'number' && customQuotes[tick] > 0) {
        currentMarketPrice = customQuotes[tick];
      } else if (ETF_KNOWLEDGE_BASE[tick] && typeof ETF_KNOWLEDGE_BASE[tick].currentPrice === 'number') {
        currentMarketPrice = ETF_KNOWLEDGE_BASE[tick].currentPrice;
      } else if (ETF_KNOWLEDGE_BASE[tick] && typeof ETF_KNOWLEDGE_BASE[tick].defaultPrice === 'number') {
        currentMarketPrice = ETF_KNOWLEDGE_BASE[tick].defaultPrice;
      } else if (t.holdingAveragePrice != null) {
        currentMarketPrice = t.holdingAveragePrice;
      }

      let costDelta = null;
      let costDeltaPct = null;
      let timingEvaluation = 'unknown';

      if (t.purchasePrice != null && costBasis != null && costBasis > 0) {
        costDelta = _round2(t.purchasePrice - costBasis);
        costDeltaPct = _round2(((t.purchasePrice - costBasis) / costBasis) * 100);
        if (costDelta < -0.001) {
          timingEvaluation = 'bought_below_average';
        } else if (costDelta > 0.001) {
          timingEvaluation = 'bought_above_average';
        } else {
          timingEvaluation = 'at_average';
        }
      }

      let marketDelta = null;
      let marketDeltaPct = null;
      let unrealizedGainQuote = null;
      let unrealizedGainTarget = null;
      let performanceStatus = 'unknown';

      if (t.purchasePrice != null && currentMarketPrice != null && t.purchasePrice > 0) {
        marketDelta = _round2(currentMarketPrice - t.purchasePrice);
        marketDeltaPct = _round2(((currentMarketPrice - t.purchasePrice) / t.purchasePrice) * 100);
        if (t.sharesAcquired != null) {
          unrealizedGainQuote = _round2(t.sharesAcquired * (currentMarketPrice - t.purchasePrice));
          unrealizedGainTarget = _round2(_convertSignedCurrency(unrealizedGainQuote, quoteCurr, targetCurrency, rates));
        }
        if (marketDelta > 0.001) {
          performanceStatus = 'gain';
        } else if (marketDelta < -0.001) {
          performanceStatus = 'loss';
        } else {
          performanceStatus = 'even';
        }
      }

      const enrichedTranche = Object.assign({}, t, {
        weightedCostBasis: costBasis,
        costDelta,
        costDeltaPct,
        timingEvaluation,
        currentMarketPrice,
        marketDelta,
        marketDeltaPct,
        unrealizedGainQuote,
        unrealizedGainTarget,
        performanceStatus
      });

      enrichedTranches.push(enrichedTranche);

      // Group by destination
      if (!byDestination[t.destinationKey]) {
        byDestination[t.destinationKey] = {
          destinationKey: t.destinationKey,
          destinationName: t.destinationName,
          assetId: t.assetId,
          ticker: t.ticker,
          quoteCurrency: t.quoteCurrency,
          totalTransfers: 0,
          totalInvested: 0,
          totalInvestedCZK: 0,
          totalInvestedQuoteCurrency: 0,
          totalSharesAcquired: 0,
          weightedAveragePrice: null,
          holdingAveragePrice: t.holdingAveragePrice,
          currentMarketPrice,
          activeMonthsCount: 0,
          averageMonthlyInvestment: 0,
          firstTransferDate: null,
          lastTransferDate: null,
          tranches: []
        };
      }
      const dEntry = byDestination[t.destinationKey];
      dEntry.totalTransfers += 1;
      dEntry.totalInvested = _round2(dEntry.totalInvested + t.amountTarget);
      dEntry.totalInvestedCZK = _round2(dEntry.totalInvestedCZK + t.amountCZK);
      dEntry.totalInvestedQuoteCurrency = _round2(dEntry.totalInvestedQuoteCurrency + t.amountQuote);
      if (t.sharesAcquired != null) {
        dEntry.totalSharesAcquired = _round4(dEntry.totalSharesAcquired + t.sharesAcquired);
      }
      if (!dEntry.firstTransferDate || String(t.date || '').localeCompare(dEntry.firstTransferDate) < 0) {
        dEntry.firstTransferDate = t.date;
      }
      if (!dEntry.lastTransferDate || String(t.date || '').localeCompare(dEntry.lastTransferDate) > 0) {
        dEntry.lastTransferDate = t.date;
      }
      dEntry.tranches.push(enrichedTranche);

      // Group by ticker
      if (!byTicker[t.ticker]) {
        byTicker[t.ticker] = {
          ticker: t.ticker,
          quoteCurrency: t.quoteCurrency,
          totalTransfers: 0,
          totalInvestedTarget: 0,
          totalInvestedCZK: 0,
          totalInvestedQuoteCurrency: 0,
          totalSharesAcquired: 0,
          weightedAverageCostBasis: null,
          currentMarketPrice,
          costVsMarketDeltaPct: null,
          unrealizedGainTarget: null,
          tranches: []
        };
      }
      const tickEntry = byTicker[t.ticker];
      tickEntry.totalTransfers += 1;
      tickEntry.totalInvestedTarget = _round2(tickEntry.totalInvestedTarget + t.amountTarget);
      tickEntry.totalInvestedCZK = _round2(tickEntry.totalInvestedCZK + t.amountCZK);
      tickEntry.totalInvestedQuoteCurrency = _round2(tickEntry.totalInvestedQuoteCurrency + t.amountQuote);
      if (t.sharesAcquired != null) {
        tickEntry.totalSharesAcquired = _round4(tickEntry.totalSharesAcquired + t.sharesAcquired);
      }
      tickEntry.tranches.push(enrichedTranche);
    }

    for (const k of Object.keys(byDestination)) {
      const d = byDestination[k];
      if (d.totalSharesAcquired > 0) {
        d.weightedAveragePrice = _round2(d.totalInvestedQuoteCurrency / d.totalSharesAcquired);
      }
      const mSet = new Set(d.tranches.map(t => (t.date ? String(t.date || '').slice(0, 7) : '')).filter(Boolean));
      d.activeMonthsCount = mSet.size;
      d.averageMonthlyInvestment = d.activeMonthsCount > 0 ? _round2(d.totalInvested / d.activeMonthsCount) : 0;
    }

    for (const tick of Object.keys(byTicker)) {
      const te = byTicker[tick];
      if (te.totalSharesAcquired > 0) {
        te.weightedAverageCostBasis = _round2(te.totalInvestedQuoteCurrency / te.totalSharesAcquired);
      }
      if (te.currentMarketPrice != null && te.weightedAverageCostBasis != null && te.weightedAverageCostBasis > 0) {
        te.costVsMarketDeltaPct = _round2(((te.currentMarketPrice - te.weightedAverageCostBasis) / te.weightedAverageCostBasis) * 100);
        if (te.totalSharesAcquired > 0) {
          const uq = (te.currentMarketPrice - te.weightedAverageCostBasis) * te.totalSharesAcquired;
          te.unrealizedGainTarget = _round2(_convertSignedCurrency(uq, te.quoteCurrency, targetCurrency, rates));
        }
      }
    }

    // 5. Summary metrics & Consistency scoring
    const totalTransfersCount = enrichedTranches.length;
    const totalInvested = _round2(enrichedTranches.reduce((sum, t) => sum + t.amountTarget, 0));
    const totalInvestedCZK = _round2(enrichedTranches.reduce((sum, t) => sum + t.amountCZK, 0));

    const firstTransferDate = enrichedTranches[0]?.date || null;
    const lastTransferDate = enrichedTranches[enrichedTranches.length - 1]?.date || null;

    const monthlyDeposits = {};
    for (const t of enrichedTranches) {
      const ym = t.date ? String(t.date || '').slice(0, 7) : 'Unknown';
      monthlyDeposits[ym] = _round2((monthlyDeposits[ym] || 0) + t.amountTarget);
    }

    const activeMonths = Object.keys(monthlyDeposits);
    const K = activeMonths.length;
    const monthlyValues = activeMonths.map(m => monthlyDeposits[m]);

    let monthlyMean = 0;
    let monthlyStdDev = 0;
    let cv = 0;
    let consistencyScore = 0;
    let consistencyRating = 'insufficient_data';

    let spanMonthsCount = K;
    if (firstTransferDate && lastTransferDate) {
      const s1 = String(firstTransferDate);
      const s2 = String(lastTransferDate);
      if (s1.length >= 7 && s2.length >= 7) {
        const y1 = parseInt(s1.slice(0, 4), 10);
        const m1 = parseInt(s1.slice(5, 7), 10);
        const y2 = parseInt(s2.slice(0, 4), 10);
        const m2 = parseInt(s2.slice(5, 7), 10);
        if (Number.isFinite(y1) && Number.isFinite(m1) && Number.isFinite(y2) && Number.isFinite(m2)) {
          spanMonthsCount = Math.max(1, (y2 - y1) * 12 + (m2 - m1) + 1);
        }
      }
    }

    if (K >= 2) {
      monthlyMean = _round2(monthlyValues.reduce((a, b) => a + b, 0) / K);
      const variance = monthlyValues.reduce((acc, v) => acc + Math.pow(v - monthlyMean, 2), 0) / (K - 1);
      monthlyStdDev = _round2(Math.sqrt(variance));
      cv = monthlyMean > 0 ? _round4(monthlyStdDev / monthlyMean) : 0;

      // Robust DCA Consistency Score (0-100):
      // 70% weight: Monthly Cadence (fraction of calendar months in span with active investments)
      // 30% weight: Baseline Stability using winsorized values (capped at 2x median so extra lump-sum top-ups don't penalize consistency!)
      const cadenceRatio = spanMonthsCount > 0 ? Math.min(1, K / spanMonthsCount) : 1;
      const cadenceScore = Math.round(cadenceRatio * 70);

      const sortedVals = monthlyValues.slice().sort((a, b) => a - b);
      const mid = Math.floor(sortedVals.length / 2);
      const medianVal = sortedVals.length % 2 === 0
        ? (sortedVals[mid - 1] + sortedVals[mid]) / 2
        : sortedVals[mid];
      const upperCap = medianVal > 0 ? medianVal * 2.0 : monthlyMean * 2.0;
      const cappedVals = monthlyValues.map(v => Math.min(v, upperCap));
      const cappedMean = cappedVals.reduce((a, b) => a + b, 0) / K;
      const cappedVar = cappedVals.reduce((acc, v) => acc + Math.pow(v - cappedMean, 2), 0) / (K - 1);
      const robustCv = cappedMean > 0 ? Math.sqrt(cappedVar) / cappedMean : 0;
      const stabilityScore = Math.round(30 * Math.max(0, 1 - Math.min(1.0, robustCv)));

      consistencyScore = Math.max(0, Math.min(100, cadenceScore + stabilityScore));
      if (consistencyScore >= 85) {
        consistencyRating = 'exceptional';
      } else if (consistencyScore >= 70) {
        consistencyRating = 'consistent';
      } else if (consistencyScore >= 50) {
        consistencyRating = 'moderate';
      } else {
        consistencyRating = 'irregular';
      }
    } else if (K === 1) {
      monthlyMean = monthlyValues[0];
      monthlyStdDev = 0;
      cv = 0;
      consistencyScore = 100;
      consistencyRating = 'insufficient_data';
    }

    const averageMonthlyInvestment = K > 0 ? _round2(totalInvested / K) : 0;
    const averageMonthlyInvestmentCZK = K > 0 ? _round2(totalInvestedCZK / K) : 0;

    const tranchesWithPriceCount = enrichedTranches.filter(t => t.purchasePrice != null && t.purchasePrice > 0).length;
    const tranchesBelowAverageCount = enrichedTranches.filter(t => t.timingEvaluation === 'bought_below_average').length;
    const tranchesAboveAverageCount = enrichedTranches.filter(t => t.timingEvaluation === 'bought_above_average').length;

    let primaryTicker = 'VWCE';
    if (!byTicker['VWCE']) {
      const sortedTicks = Object.keys(byTicker).sort((a, b) => byTicker[b].totalTransfers - byTicker[a].totalTransfers);
      primaryTicker = sortedTicks[0] || null;
    }
    const overallCostBasis = primaryTicker && byTicker[primaryTicker]?.weightedAverageCostBasis != null
      ? byTicker[primaryTicker].weightedAverageCostBasis
      : null;

    return {
      analyzedAt: new Date().toISOString(),
      currency: targetCurrency,
      rates,
      overallCostBasis,
      summary: {
        totalTransfersCount,
        totalInvested,
        totalInvestedCZK,
        firstTransferDate,
        lastTransferDate,
        activeMonthsCount: K,
        spanMonthsCount,
        averageMonthlyInvestment,
        averageMonthlyInvestmentCZK,
        monthlyDeposits,
        monthlyMean,
        monthlyStdDev,
        coefficientOfVariation: cv,
        consistencyScore,
        consistencyRating,
        tranchesWithPriceCount,
        tranchesBelowAverageCount,
        tranchesAboveAverageCount,
        overallCostBasis
      },
      tranches: enrichedTranches,
      byDestination,
      byTicker
    };
  }

  // =========================================================================
  // MILESTONE M3: Better ETF / UCITS Switching Recommendations & Tax Arbitrage
  // =========================================================================

  function getBetterETFSuggestions(holdings, recurringInvestments, options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const targetCurrency = opts.currency ? String(opts.currency).trim().toUpperCase() : 'CZK';
    const rates = (opts.rates && typeof opts.rates === 'object') ? opts.rates : DEFAULT_EXCHANGE_RATES;
    const rGross = (typeof opts.expectedAnnualReturn === 'number') ? opts.expectedAnnualReturn : 0.07;

    const flattenedHoldings = [];
    if (holdings && typeof holdings === 'object') {
      if (Array.isArray(holdings)) {
        flattenedHoldings.push(...holdings);
      } else {
        if (holdings.ibkr && typeof holdings.ibkr === 'object') {
          for (const accKey of Object.keys(holdings.ibkr)) {
            if (Array.isArray(holdings.ibkr[accKey])) flattenedHoldings.push(...holdings.ibkr[accKey]);
          }
        }
        if (Array.isArray(holdings.liquid)) {
          flattenedHoldings.push(...holdings.liquid);
        }
        if (Array.isArray(holdings.nonLiquid)) {
          flattenedHoldings.push(...holdings.nonLiquid);
        }
      }
    }

    const recList = Array.isArray(recurringInvestments) ? recurringInvestments : [];

    function _getMonthlyContribution(symbol, assetName = '') {
      const symNorm = normalizeTicker(symbol);
      const nameLower = String(assetName || '').toLowerCase();
      for (const r of recList) {
        if (!r || r.active === false) continue;
        const rName = String(r.name || '').toLowerCase();
        if (r.ticker && normalizeTicker(r.ticker) === symNorm) {
          return _round2(_convertToCurrency(r.amount, r.currency || 'CZK', targetCurrency, rates));
        }
        if (symNorm === 'ACTIVE_BANK_FUND' && r.group === 'investment' && /\b(mutual fund|bank fund|active fund|managed fund|podílový fond|podielovy fond)\b/i.test(rName)) {
          return _round2(_convertToCurrency(r.amount, r.currency || 'CZK', targetCurrency, rates));
        }
        if (nameLower && rName && rName === nameLower) {
          return _round2(_convertToCurrency(r.amount, r.currency || 'CZK', targetCurrency, rates));
        }
      }
      return 0;
    }

    function _resolveHoldingValue(h, symbol) {
      if (typeof h.marketValue === 'number' && h.marketValue > 0) {
        const hCurr = String(h.currency || 'CZK').trim().toUpperCase();
        return {
          target: _round2(_convertToCurrency(h.marketValue, hCurr, targetCurrency, rates)),
          czk: _round2(_convertToCurrency(h.marketValue, hCurr, 'CZK', rates))
        };
      }
      if (typeof h.value === 'number' && h.value > 0) {
        const hCurr = String(h.currency || 'CZK').trim().toUpperCase();
        return {
          target: _round2(_convertToCurrency(h.value, hCurr, targetCurrency, rates)),
          czk: _round2(_convertToCurrency(h.value, hCurr, 'CZK', rates))
        };
      }
      if (typeof h.shares === 'number' && h.shares > 0) {
        const p = Number(h.lastPrice ?? h.avgPrice ?? 0);
        const hCurr = String(h.currency || h.priceCurrency || 'EUR').trim().toUpperCase();
        const totalVal = h.shares * p;
        return {
          target: _round2(_convertToCurrency(totalVal, hCurr, targetCurrency, rates)),
          czk: _round2(_convertToCurrency(totalVal, hCurr, 'CZK', rates))
        };
      }
      return { target: 0, czk: 0 };
    }

    const suggestions = [];
    const taxRes = String(opts.taxResidence || (opts.state && opts.state.settings && opts.state.settings.taxResidence) || '').toUpperCase().trim();
    const isCzech = taxRes === 'CZ';

    for (const h of flattenedHoldings) {
      if (!h || typeof h !== 'object') continue;
      let rawSym = h.symbol || h.ticker || '';
      const hNameLower = `${h.name || ''} ${h.note || ''} ${h.institution || ''}`.toLowerCase();
      const isGenericActiveFund = /\b(mutual fund|bank fund|active fund|managed fund|podílový fond|podielovy fond)\b/i.test(hNameLower) ||
        (Number(h.ter ?? h.estimatedTER) >= 0.75);

      if (!rawSym && isGenericActiveFund) {
        rawSym = 'ACTIVE_BANK_FUND';
      }
      const sym = normalizeTicker(rawSym);
      if (!sym) continue;

      let kbEntry = ETF_KNOWLEDGE_BASE[sym] || null;
      if (!kbEntry && isGenericActiveFund) {
        kbEntry = {
          ticker: sym,
          name: h.name || 'Active Mutual Fund',
          isin: h.isin || 'N/A',
          ter: Number(h.ter ?? h.estimatedTER) || 1.50,
          category: 'bank_fund',
          domicile: 'EU',
          distributionPolicy: h.distributionPolicy || 'accumulating',
          entryFeeRate: typeof h.entryFeeRate === 'number' ? h.entryFeeRate : 0.015,
          betterAlternatives: ['VWCE', 'IWDA']
        };
      }
      if (!kbEntry || !Array.isArray(kbEntry.betterAlternatives) || kbEntry.betterAlternatives.length === 0) {
        continue;
      }

      const hVal = _resolveHoldingValue(h, sym);
      const monthlyContribution = _getMonthlyContribution(sym, h.name || '');
      const annualContribution = _round2(monthlyContribution * 12);
      const monthlyContributionCZK = _round2(_convertToCurrency(monthlyContribution, targetCurrency, 'CZK', rates));
      const annualContributionCZK = _round2(monthlyContributionCZK * 12);

      const primaryRecSymbol = kbEntry.betterAlternatives[0];
      const recKbEntry = ETF_KNOWLEDGE_BASE[primaryRecSymbol] || {
        ticker: primaryRecSymbol,
        name: primaryRecSymbol,
        isin: 'N/A',
        ter: 0.22,
        category: 'Passive UCITS ETF',
        domicile: 'Ireland',
        distributionPolicy: 'accumulating',
        exchange: 'XETRA (EUR)'
      };

      const terCurrent = kbEntry.ter || 0;
      const terRec = recKbEntry.ter || 0;
      const terDeltaPct = _round2(Math.max(0, terCurrent - terRec));
      const terDeltaRate = terDeltaPct / 100;

      const entryFeeRate = (typeof kbEntry.entryFeeRate === 'number') ? kbEntry.entryFeeRate : 0;

      const divTaxDragRate = (kbEntry.distributionPolicy === 'distributing')
        ? ((kbEntry.czechTaxStatus && typeof kbEntry.czechTaxStatus.taxDragEstimatedPct === 'number')
            ? (kbEntry.czechTaxStatus.taxDragEstimatedPct / 100)
            : (kbEntry.dividendYield ? kbEntry.dividendYield * 0.15 : 0.0025))
        : 0;

      const avgCapTarget = hVal.target + annualContribution / 2;
      const avgCapCZK = hVal.czk + annualContributionCZK / 2;

      const annualFeeSavings = _round2(avgCapTarget * terDeltaRate);
      const annualFeeSavingsCZK = _round2(avgCapCZK * terDeltaRate);

      const annualEntryFeeSavings = _round2(annualContribution * entryFeeRate);
      const annualEntryFeeSavingsCZK = _round2(annualContributionCZK * entryFeeRate);

      const annualDividendTaxSavings = _round2(avgCapTarget * divTaxDragRate);
      const annualDividendTaxSavingsCZK = _round2(avgCapCZK * divTaxDragRate);

      const totalAnnualSavings = _round2(annualFeeSavings + annualEntryFeeSavings + annualDividendTaxSavings);
      const totalAnnualSavingsCZK = _round2(annualFeeSavingsCZK + annualEntryFeeSavingsCZK + annualDividendTaxSavingsCZK);

      const rCurrent = rGross - (terCurrent / 100) - divTaxDragRate;
      const pmtCurrent = monthlyContribution * (1 - entryFeeRate);
      const pmtCurrentCZK = monthlyContributionCZK * (1 - entryFeeRate);

      const rRec = rGross - (terRec / 100);
      const pmtRec = monthlyContribution;
      const pmtRecCZK = monthlyContributionCZK;

      const curFV10 = Math.round(_computeMonthlyFV(hVal.target, pmtCurrent, rCurrent, 120));
      const recFV10 = Math.round(_computeMonthlyFV(hVal.target, pmtRec, rRec, 120));
      const delta10 = Math.max(0, recFV10 - curFV10);

      const curFV10CZK = Math.round(_computeMonthlyFV(hVal.czk, pmtCurrentCZK, rCurrent, 120));
      const recFV10CZK = Math.round(_computeMonthlyFV(hVal.czk, pmtRecCZK, rRec, 120));
      const delta10CZK = Math.max(0, recFV10CZK - curFV10CZK);

      const curFV20 = Math.round(_computeMonthlyFV(hVal.target, pmtCurrent, rCurrent, 240));
      const recFV20 = Math.round(_computeMonthlyFV(hVal.target, pmtRec, rRec, 240));
      const delta20 = Math.max(0, recFV20 - curFV20);

      const curFV20CZK = Math.round(_computeMonthlyFV(hVal.czk, pmtCurrentCZK, rCurrent, 240));
      const recFV20CZK = Math.round(_computeMonthlyFV(hVal.czk, pmtRecCZK, rRec, 240));
      const delta20CZK = Math.max(0, recFV20CZK - curFV20CZK);

      const taxCitations = isCzech
        ? ['Czech Income Tax Act No. 586/1992 Coll. (ZDP), § 4(1)(w)', 'Czech Income Tax Act No. 586/1992 Coll. (ZDP), § 8']
        : ['Local capital gains holding-period & dividend taxation rules'];
      let divTaxSummary = '';
      let capGainsSummary = '';
      let transitionStrategy = {};

      if (kbEntry.distributionPolicy === 'distributing') {
        divTaxSummary = isCzech
          ? `${sym} distributes cash dividends, which trigger annual 15% Czech dividend tax reporting (§ 8 ZDP). Accumulating UCITS ETFs (${primaryRecSymbol}) reinvest dividends internally with 0% annual tax drag.`
          : `${sym} distributes cash dividends, which can create annual dividend tax drag and reinvestment overhead. Accumulating index ETFs (${primaryRecSymbol}) automatically reinvest dividends internally.`;
        capGainsSummary = isCzech
          ? `The 3-year Czech holding-period exemption (§ 4(1)(w) ZDP) covers capital gains upon sale, not distributed cash dividends.`
          : `Check local capital gains holding-period rules before liquidating appreciated positions.`;
        transitionStrategy = {
          phase: 'Freeze & Redirect',
          action: isCzech
            ? `Hold existing ${sym} shares until they satisfy the 3-year holding-period test, and direct all new monthly contributions into ${primaryRecSymbol}.`
            : `Keep existing ${sym} shares to avoid unnecessary capital gains tax, and route all new contributions into ${primaryRecSymbol}.`,
          freezeExisting: true,
          redirectMonthly: true,
          rationale: `Freezing existing holdings while redirecting new cash flows avoids triggering premature capital gains taxes while compounding future contributions more efficiently.`
        };
      } else {
        divTaxSummary = `This active fund carries an elevated ongoing expense ratio (${terCurrent.toFixed(2)}% TER${entryFeeRate > 0 ? ` plus ~${(entryFeeRate * 100).toFixed(1)}% entry fee` : ''}) compared to ${primaryRecSymbol} (${terRec.toFixed(2)}% TER).`;
        capGainsSummary = isCzech
          ? `Capital gains are exempt from Czech income tax after the 3-year holding period (§ 4(1)(w) ZDP).`
          : `Verify local long-term capital gains rules before selling existing fund units.`;
        transitionStrategy = {
          phase: 'Stop Standing Order & Redirect',
          action: `Redirect recurring contributions${monthlyContribution > 0 ? ` (${monthlyContribution} ${targetCurrency}/month)` : ''} from ${kbEntry.name} into low-cost accumulating index ETF ${primaryRecSymbol}. Hold existing units until tax-optimal exit.`,
          freezeExisting: true,
          redirectMonthly: true,
          rationale: `Redirecting ongoing contributions eliminates entry-fee drag and reduces annual management fees by ${terDeltaPct.toFixed(2)}% p.a.`
        };
      }

      suggestions.push({
        id: `sug_switch_${sym.toLowerCase()}_to_${primaryRecSymbol.toLowerCase()}`,
        currentInstrument: {
          symbol: sym,
          name: kbEntry.name,
          isin: kbEntry.isin,
          ter: terCurrent,
          type: kbEntry.type || kbEntry.category,
          domicile: kbEntry.domicile,
          dividendPolicy: kbEntry.dividendPolicy || kbEntry.distributionPolicy,
          holdingValue: hVal.target,
          holdingValueCZK: hVal.czk,
          monthlyContribution,
          annualContribution
        },
        recommendedInstrument: {
          symbol: primaryRecSymbol,
          name: recKbEntry.name,
          isin: recKbEntry.isin,
          ter: terRec,
          type: recKbEntry.type || recKbEntry.category,
          domicile: recKbEntry.domicile,
          dividendPolicy: recKbEntry.dividendPolicy || recKbEntry.distributionPolicy,
          exchange: recKbEntry.exchange || 'XETRA (EUR)'
        },
        betterAlternatives: kbEntry.betterAlternatives,
        savings: {
          terDeltaPct,
          annualFeeSavings,
          annualFeeSavingsCZK,
          annualEntryFeeSavings,
          annualEntryFeeSavingsCZK,
          annualDividendTaxSavings,
          annualDividendTaxSavingsCZK,
          totalAnnualSavings,
          totalAnnualSavingsCZK
        },
        projections: {
          horizon10Years: {
            currentFV: curFV10,
            recommendedFV: recFV10,
            wealthDelta: delta10,
            wealthDeltaCZK: delta10CZK
          },
          horizon20Years: {
            currentFV: curFV20,
            recommendedFV: recFV20,
            wealthDelta: delta20,
            wealthDeltaCZK: delta20CZK
          }
        },
        taxArbitrage: {
          statutoryCitations: taxCitations,
          dividendTaxSummary: divTaxSummary,
          capitalGainsTimeTestSummary: capGainsSummary
        },
        transitionStrategy
      });
    }

    // Apply learned preferredTickers / rejectedIds / completedIds if provided in options
    const fb = _resolveFeedback(options && options.advisorFeedback ? options.advisorFeedback : (options && options.state && options.state.advisorFeedback));
    const filteredSuggestions = suggestions.filter(s => {
      if (fb.rejectedIds.includes(s.id) || fb.completedIds.includes(s.id)) return false;
      const curSym = s.currentInstrument && s.currentInstrument.symbol ? String(s.currentInstrument.symbol).toUpperCase() : '';
      if (curSym && fb.learnedPreferences.preferredTickers.includes(curSym)) return false;
      if (curSym && (fb.rejectedIds.includes(`etf_switch_${curSym}`) || fb.completedIds.includes(`etf_switch_${curSym}`))) return false;
      return true;
    });

    filteredSuggestions.sort((a, b) => b.savings.totalAnnualSavingsCZK - a.savings.totalAnnualSavingsCZK);

    return filteredSuggestions;
  }

  // =========================================================================
  // RECURRING ITEM PURCHASE & PROVIDER ALTERNATIVES ENGINE
  // =========================================================================

  const RECURRING_ALTERNATIVES_CATALOG = Object.freeze([
    {
      matchIds: ['rec_electricity'],
      matchKeywords: ['electricity', 'electric', 'power', 'utilities', 'utility', 'energy', 'elektřina', 'elektrina'],
      group: 'fixed',
      currentProvider: 'Standard Variable Utility Tariff',
      alternativeProvider: 'Competitive Fixed-Rate Energy Tariff (Annual Comparison)',
      savingsRate: 0.16,
      minMonthlySavingsCZK: 250,
      switchingEffort: 'Low (15 mins online)',
      categoryTag: 'Energy & Utilities',
      rationale: 'Comparing indefinite-term or standard utility tariffs against competitive fixed-term supplier offers typically reduces energy bills by ~12–18% with zero supply interruption.'
    },
    {
      matchIds: ['rec_internet'],
      matchKeywords: ['internet', 'broadband', 'fiber', 'fibre', 'wifi'],
      group: 'fixed',
      currentProvider: 'Standard Retail Broadband Tariff',
      alternativeProvider: 'Competitive Fiber ISP or Retention Desk Tariff',
      savingsRate: 0.20,
      switchingEffort: 'Low (10 mins call/online)',
      categoryTag: 'Telecom & Fiber',
      rationale: 'Requesting a retention tariff from your current ISP or switching to a promotional fiber plan typically reduces monthly broadband costs by ~15–25%.'
    },
    {
      matchIds: ['sub_netflix'],
      matchKeywords: ['netflix'],
      group: 'subscription',
      isBundleConsolidation: true,
      currentProvider: 'Standard Standalone Streaming Plan',
      alternativeProvider: 'Consolidated Shared Tier or Annual / Ad-Supported Plan',
      savingsRate: 0.25,
      switchingEffort: 'Low (5 mins in account settings)',
      categoryTag: 'Streaming Optimization',
      rationale: 'Reviewing active streaming tiers, consolidating duplicate household accounts, or rotating subscriptions month-to-month reduces ongoing streaming spend by ~20–35%.'
    },
    {
      matchIds: ['sub_spotify'],
      matchKeywords: ['spotify', 'apple music', 'deezer', 'music streaming'],
      group: 'subscription',
      isMusicStreaming: true,
      currentProvider: 'Standalone Individual Music Streaming',
      alternativeProvider: 'Shared Family Plan or Bundled Music Tier',
      savingsRate: 0.30,
      switchingEffort: 'Low (5 mins in account settings)',
      categoryTag: 'Media & Audio Streaming',
      rationale: 'Switching from an individual music plan to a shared Family/Duo plan or using music streaming already bundled with an existing media membership typically cuts costs by 25–50%.'
    },
    {
      matchIds: ['sub_disney'],
      matchKeywords: ['disney', 'apple tv', 'prime video', 'video streaming'],
      group: 'subscription',
      currentProvider: 'Monthly Rolling Video Streaming Plan',
      alternativeProvider: 'Annual Prepaid Tier (12 Months for ~10) or Rotating Monthly Access',
      savingsRate: 0.20,
      switchingEffort: 'Low (2 mins in billing settings)',
      categoryTag: 'Annual Billing Discount',
      rationale: 'Switching from monthly rolling billing to an annual prepaid tier typically saves ~17–20% per year (around 2 months free) for identical streaming access.'
    },
    {
      matchIds: [],
      matchKeywords: ['grocery delivery', 'delivery pass', 'instacart'],
      group: 'subscription',
      currentProvider: 'Monthly Grocery Delivery Membership',
      alternativeProvider: 'Annual Membership Tier or Scheduled Free-Delivery Thresholds',
      savingsRate: 0.25,
      switchingEffort: 'Low (2 mins in app settings)',
      categoryTag: 'Delivery Membership',
      rationale: 'Consolidating grocery deliveries into scheduled orders above free-delivery thresholds or switching to annual membership billing cuts delivery subscription overhead.'
    },
    {
      matchIds: [],
      matchKeywords: ['credit card fee', 'card fee', 'account fee', 'bank fee', 'poplatek za kartu', 'správa karty'],
      group: 'subscription',
      currentProvider: 'Paid Monthly Card / Account Maintenance Fee',
      alternativeProvider: 'Bank Fee-Waiver Tier or Zero-Fee Digital Bank Card',
      targetMonthlyCZK: 0,
      savingsRate: 1.0,
      switchingEffort: 'Low (5 mins in mobile banking)',
      categoryTag: 'Banking Fees',
      rationale: 'Most retail banks waive monthly card maintenance fees when meeting basic activity criteria, and zero-fee digital bank cards eliminate recurring maintenance charges altogether.'
    },
    {
      matchIds: [],
      matchKeywords: ['coaching', 'masterclass', 'learning', 'membership'],
      group: 'subscription',
      currentProvider: 'Monthly Rolling Learning / Membership Subscription',
      alternativeProvider: 'Annual Commitment Tier (-20% Discount) or Seasonal Active/Pause Rotation',
      savingsRate: 0.20,
      switchingEffort: 'Low (5 mins in member portal)',
      categoryTag: 'Education & Memberships',
      rationale: 'Online learning and membership platforms typically offer ~20% discounts on annual billing or allow pausing during off-peak months.'
    },
    {
      matchIds: ['var_groceries'],
      matchKeywords: ['groceries', 'potraviny', 'supermarket'],
      group: 'variable',
      currentProvider: 'Frequent Convenience & Express Grocery Purchases',
      alternativeProvider: 'Planned Weekly Supermarket & Bulk Staples Shopping',
      savingsRate: 0.12,
      switchingEffort: 'Medium (Weekly staple list)',
      categoryTag: 'Groceries & Staples',
      rationale: 'Shifting non-perishable household staples (coffee, pantry, cleaning, dairy) from convenience trips to weekly supermarket or bulk purchases saves ~12% on unit basket prices.'
    },
    {
      matchIds: ['var_transportation'],
      matchKeywords: ['transportation', 'transport', 'transit', 'fuel', 'commute'],
      group: 'variable',
      currentProvider: 'Ad-Hoc Fuel, Parking & Single-Ride Transit Mix',
      alternativeProvider: 'Annual Public Transit Pass & Low-Margin Fuel Routing',
      savingsRate: 0.15,
      switchingEffort: 'Low (Transit pass / fuel routing)',
      categoryTag: 'Mobility & Fuel',
      rationale: 'Combining an annual local transit pass with competitive fuel stations and commuter discounts typically reduces monthly transport outlay by ~15%.'
    },
    {
      matchIds: ['rec_bank_fund'],
      matchKeywords: ['mutual fund', 'bank fund', 'active fund', 'podílový fond', 'podielovy fond'],
      group: 'investment',
      currentProvider: 'Active Bank Mutual Fund (1.50%+ p.a. TER & Entry Fee)',
      alternativeProvider: 'Direct Low-Cost Accumulating Index ETF (0.03–0.22% TER)',
      savingsRate: 0.15,
      switchingEffort: 'Low (Standing order redirect)',
      categoryTag: 'Investment Platform Routing',
      rationale: 'Redirecting recurring mutual fund contributions to a low-cost brokerage index ETF eliminates bank entry fees and cuts ongoing fund management drag from ~1.50%+ p.a. to 0.03–0.22% p.a.'
    }
  ]);

  /**
   * Suggest alternatives to purchase recurring items from where a better/cheaper provider,
   * billing tier, or bundle option is available.
   * @param {Array} recurringItems
   * @param {Object} [options]
   * @returns {Array<Object>} Ranked array of recurring item purchase alternatives
   */
  function suggestRecurringAlternatives(recurringItems, options = {}) {
    const items = Array.isArray(recurringItems)
      ? recurringItems
      : (recurringItems && Array.isArray(recurringItems.recurring) ? recurringItems.recurring : []);
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = opts.currency || 'CZK';
    const rates = opts.rates || null;
    const fb = _resolveFeedback(opts.advisorFeedback || (recurringItems && recurringItems.advisorFeedback));

    const activeItems = items.filter(it => it && typeof it === 'object' && it.active !== false && Number(it.amount) > 0);
    const hasYouTubePremium = activeItems.some(it => String(it.name || '').toLowerCase().includes('youtube'));
    const alternatives = [];
    const handledIds = new Set();

    // 1. Check for Duplicate Netflix Plans Consolidation if 2+ Netflix items are active
    const netflixItems = activeItems.filter(it =>
      it.id === 'sub_netflix' ||
      String(it.name || '').toLowerCase().includes('netflix')
    );
    if (netflixItems.length >= 2) {
      const combinedCZK = _round2(netflixItems.reduce((s, it) => s + _convertToCurrency(Number(it.amount) || 0, it.currency || 'CZK', 'CZK', rates), 0));
      const altId = 'alt_sub_netflix_bundle';
      const isSuppressed = fb.rejectedIds.includes(altId) ||
        fb.completedIds.includes(altId) ||
        netflixItems.some(it => fb.learnedPreferences.acceptedProviders.includes(String(it.id)));
      netflixItems.forEach(it => handledIds.add(it.id));

      if (!isSuppressed && combinedCZK > 0) {
        const monthlySavingsCZK = _round2(combinedCZK * 0.30);
        const altMonthlyCZK = _round2(Math.max(0, combinedCZK - monthlySavingsCZK));
        const annualSavingsCZK = _round2(monthlySavingsCZK * 12);
        const conv = (v) => currency === 'CZK' ? _round2(v) : _round2(_convertToCurrency(v, 'CZK', currency, rates));
        alternatives.push({
          id: altId,
          recurringId: netflixItems[0].id,
          relatedIds: netflixItems.map(i => i.id),
          itemName: netflixItems.map(i => i.name).join(' + '),
          group: 'subscription',
          categoryTag: 'Streaming Consolidation',
          currentProvider: `${netflixItems.length} Separate Netflix Plans (${netflixItems.map(i => i.name).join(' & ')})`,
          alternativeProvider: 'Consolidated Single Netflix Plan + Extra Member Slot',
          currency,
          currentMonthlyCZK: combinedCZK,
          alternativeMonthlyCZK: altMonthlyCZK,
          monthlySavingsCZK,
          annualSavingsCZK,
          currentMonthly: conv(combinedCZK),
          alternativeMonthly: conv(altMonthlyCZK),
          monthlySavings: conv(monthlySavingsCZK),
          annualSavings: conv(annualSavingsCZK),
          savingsPct: Math.round((monthlySavingsCZK / combinedCZK) * 100),
          switchingEffort: 'Low (5 mins in account settings)',
          rationale: 'Consolidating multiple standalone Netflix subscriptions into a single primary plan with an official Extra Member slot preserves separate logins at ~30% lower combined cost.',
          hoverDetails: {
            title: `${netflixItems.map(i => i.name).join(' + ')} → Consolidated Plan`,
            summary: 'Consolidating multiple standalone Netflix subscriptions into a single primary plan with an official Extra Member slot preserves separate logins at ~30% lower combined cost.',
            metrics: [
              { label: 'Monthly Savings', value: `${conv(monthlySavingsCZK)} ${currency}/mo` },
              { label: 'Annual Savings', value: `${conv(annualSavingsCZK)} ${currency}/yr` },
              { label: 'Reduction', value: `-${Math.round((monthlySavingsCZK / combinedCZK) * 100)}%` },
              { label: 'Switching Effort', value: 'Low (5 mins)' }
            ],
            highlights: [],
            highlightsTitle: ''
          }
        });
      }
    }

    // 2. Evaluate each remaining active recurring item against RECURRING_ALTERNATIVES_CATALOG
    for (const item of activeItems) {
      const itemId = String(item.id || '').trim();
      if (handledIds.has(itemId)) continue;

      const nameNorm = String(item.name || '').trim().toLowerCase();
      const cadenceRaw = String(item.cadence || 'monthly').toLowerCase().trim();
      const cadenceDiv = (cadenceRaw === 'annually' || cadenceRaw === 'annual' || cadenceRaw === 'yearly')
        ? 12
        : ((cadenceRaw === 'bi-annually' || cadenceRaw === 'semi-annually' || cadenceRaw === 'semiannually') ? 6 : (cadenceRaw === 'quarterly' ? 3 : 1));
      const amountCZK = _round2(_convertToCurrency((Number(item.amount) || 0) / cadenceDiv, item.currency || 'CZK', 'CZK', rates));
      if (amountCZK <= 0) continue;

      // Skip items that have no realistic retail switch (e.g. core Rent, statutory pension/retirement)
      if (itemId === 'rec_rent' || (item.group === 'investment' && /\b(pension|penzij|retirement|401k|ira)\b/i.test(nameNorm))) {
        continue;
      }

      const altId = `alt_${itemId || nameNorm.replace(/[^a-z0-9]+/g, '_')}`;
      if (fb.rejectedIds.includes(altId) || fb.completedIds.includes(altId) || fb.learnedPreferences.acceptedProviders.includes(itemId) || fb.learnedPreferences.acceptedProviders.includes(nameNorm)) {
        continue;
      }

      let matchedSpec = null;
      for (const spec of RECURRING_ALTERNATIVES_CATALOG) {
        if (spec.isBundleConsolidation && netflixItems.length >= 2) continue;
        if (Array.isArray(spec.matchIds) && spec.matchIds.includes(itemId)) {
          matchedSpec = spec;
          break;
        }
        if (Array.isArray(spec.matchKeywords) && spec.matchKeywords.some(kw => nameNorm.includes(kw))) {
          matchedSpec = spec;
          break;
        }
      }

      // Data-driven overlap detection when user actually has YouTube Premium AND another standalone music service
      if (matchedSpec && matchedSpec.isMusicStreaming && hasYouTubePremium) {
        matchedSpec = Object.assign({}, matchedSpec, {
          alternativeProvider: 'YouTube Music (Included in Active YouTube Subscription) or Family Share',
          savingsRate: 0.65,
          categoryTag: 'Duplicate Media Overlap',
          rationale: 'You already have an active YouTube subscription, which includes ad-free YouTube Music at no extra charge. Using the bundled music service or switching to a shared family plan eliminates duplicate audio streaming costs.'
        });
      }

      // Generic fallback for any other subscription >= 150 CZK eq./mo
      if (!matchedSpec && item.group === 'subscription' && amountCZK >= 150) {
        matchedSpec = {
          group: 'subscription',
          currentProvider: `${item.name} (Monthly Plan)`,
          alternativeProvider: `${item.name} Annual Billing Plan (-17% to -20%) or Shared Family Plan`,
          savingsRate: 0.18,
          switchingEffort: 'Low (5 mins in billing settings)',
          categoryTag: 'Subscription Billing Optimization',
          rationale: `Switching ${item.name} from monthly billing to an annual prepaid tier or shared plan typically saves 2 months per year (~17–20%).`
        };
      }

      if (!matchedSpec) continue;

      let monthlySavingsCZK = 0;
      let altMonthlyCZK = amountCZK;

      if (typeof matchedSpec.targetMonthlyCZK === 'number' && amountCZK > matchedSpec.targetMonthlyCZK) {
        const targetDiff = _round2(amountCZK - matchedSpec.targetMonthlyCZK);
        const rateDiff = _round2(amountCZK * (matchedSpec.savingsRate || 0.15));
        monthlySavingsCZK = matchedSpec.targetMonthlyCZK === 0 ? amountCZK : Math.max(rateDiff, targetDiff);
        altMonthlyCZK = _round2(Math.max(0, amountCZK - monthlySavingsCZK));
      } else {
        monthlySavingsCZK = _round2(amountCZK * (matchedSpec.savingsRate || 0.15));
        altMonthlyCZK = _round2(Math.max(0, amountCZK - monthlySavingsCZK));
      }

      if (monthlySavingsCZK <= 0) continue;

      const annualSavingsCZK = _round2(monthlySavingsCZK * 12);
      const conv = (v) => currency === 'CZK' ? _round2(v) : _round2(_convertToCurrency(v, 'CZK', currency, rates));

      alternatives.push({
        id: altId,
        recurringId: itemId,
        itemName: item.name,
        group: item.group || matchedSpec.group || 'subscription',
        categoryTag: matchedSpec.categoryTag || 'Provider Alternative',
        currentProvider: matchedSpec.currentProvider,
        alternativeProvider: matchedSpec.alternativeProvider,
        currency,
        currentMonthlyCZK: amountCZK,
        alternativeMonthlyCZK: altMonthlyCZK,
        monthlySavingsCZK,
        annualSavingsCZK,
        currentMonthly: conv(amountCZK),
        alternativeMonthly: conv(altMonthlyCZK),
        monthlySavings: conv(monthlySavingsCZK),
        annualSavings: conv(annualSavingsCZK),
        savingsPct: Math.round((monthlySavingsCZK / amountCZK) * 100),
        switchingEffort: matchedSpec.switchingEffort || 'Low',
        rationale: matchedSpec.rationale,
        hoverDetails: {
          title: `${item.name} → ${matchedSpec.alternativeProvider}`,
          summary: matchedSpec.rationale || `Switching ${item.name} to ${matchedSpec.alternativeProvider} can reduce your recurring cost.`,
          metrics: [
            { label: 'Monthly Savings', value: `${conv(monthlySavingsCZK)} ${currency}/mo` },
            { label: 'Annual Savings', value: `${conv(annualSavingsCZK)} ${currency}/yr` },
            { label: 'Reduction', value: `-${Math.round((monthlySavingsCZK / amountCZK) * 100)}%` },
            { label: 'Switching Effort', value: matchedSpec.switchingEffort || 'Low' }
          ],
          highlights: [],
          highlightsTitle: ''
        }
      });
    }

    alternatives.sort((a, b) => b.annualSavingsCZK - a.annualSavingsCZK);
    return alternatives;
  }

  // =========================================================================
  // RECOMMENDATION REJECTION, USER FEEDBACK & ADAPTIVE LEARNING ENGINE
  // =========================================================================

  const FEEDBACK_REASON_LABELS = Object.freeze({
    completed: 'Completed / Implemented',
    keep_spending_level: 'Intentional spending level (increase category tolerance)',
    category_budget_ok: 'Spending level in this category is intentional',
    prefer_current_provider: 'Prefer current provider / service quality',
    prefer_current_etf: 'Prefer current ETF / investment strategy',
    keep_current_etf: 'Prefer current ETF / investment strategy',
    under_contract: 'Locked in contract / fixed commitment',
    already_optimized: 'Already optimized / handled manually',
    not_applicable: 'Not applicable to my situation',
    not_relevant: 'Not relevant to my financial goals',
    other: 'Other',
    Other: 'Other'
  });

  function _resolveFeedback(rawFeedback) {
    const fb = (rawFeedback && typeof rawFeedback === 'object') ? rawFeedback : {};
    const rejectedIds = Array.isArray(fb.rejectedIds) ? fb.rejectedIds.map(String) : [];
    const completedIds = Array.isArray(fb.completedIds) ? fb.completedIds.map(String) : [];
    const entries = Array.isArray(fb.entries) ? fb.entries.filter(e => e && typeof e === 'object') : [];
    const lp = (fb.learnedPreferences && typeof fb.learnedPreferences === 'object') ? fb.learnedPreferences : {};
    const whitelisted = Array.isArray(lp.whitelistedMerchants) ? lp.whitelistedMerchants.slice() : [];
    const acceptedProv = Array.isArray(lp.acceptedProviders) ? lp.acceptedProviders.slice() : [];
    return {
      rejectedIds,
      completedIds,
      entries,
      learnedPreferences: {
        suppressedCategories: Array.isArray(lp.suppressedCategories) ? lp.suppressedCategories.slice() : [],
        categoryToleranceMultipliers: (lp.categoryToleranceMultipliers && typeof lp.categoryToleranceMultipliers === 'object')
          ? Object.assign({}, lp.categoryToleranceMultipliers)
          : {},
        whitelistedMerchants: whitelisted,
        ignoredMerchants: Array.isArray(lp.ignoredMerchants) ? lp.ignoredMerchants.slice() : whitelisted.slice(),
        preferredTickers: Array.isArray(lp.preferredTickers) ? lp.preferredTickers.slice() : [],
        acceptedProviders: acceptedProv,
        preferredRecurringIds: Array.isArray(lp.preferredRecurringIds) ? lp.preferredRecurringIds.slice() : acceptedProv.slice()
      }
    };
  }

  /**
   * Recompute adaptive learned preferences from feedback entries.
   * @param {Object} fb
   * @returns {Object} Updated feedback object with learnedPreferences and activeRulesSummary
   */
  function recomputeLearnedPreferences(fb) {
    const clean = _resolveFeedback(fb);
    const suppressedCategories = new Set();
    const categoryToleranceMultipliers = Object.create(null);
    const whitelistedMerchants = new Set();
    const preferredTickers = new Set();
    const acceptedProviders = new Set();
    const activeRulesSummary = [];

    for (const entry of clean.entries) {
      const id = String(entry.id || '').trim();
      const status = String(entry.status || (entry.reason === 'completed' ? 'completed' : 'rejected')).trim();
      const tType = String(entry.targetType || '').trim().toLowerCase();
      const tKey = String(entry.targetKey || '').trim();
      const reason = String(entry.reason || 'not_relevant').trim();
      const reasonLabel = FEEDBACK_REASON_LABELS[reason] || reason;
      entry.reasonLabel = reasonLabel;

      if (status === 'completed' || reason === 'completed') {
        activeRulesSummary.push(`Completed Action: ${entry.title || id} (Marked Done)`);
        continue;
      }

      if (entry.category) {
        const cat = String(entry.category).trim();
        suppressedCategories.add(cat);
        categoryToleranceMultipliers[cat] = (reason === 'keep_spending_level' || reason === 'category_budget_ok') ? 1.75 : 1.5;
      }
      if (entry.merchant) {
        whitelistedMerchants.add(String(entry.merchant).trim());
      }
      if (entry.ticker) {
        preferredTickers.add(String(entry.ticker).trim().toUpperCase());
      }
      if (entry.recurringId) {
        acceptedProviders.add(String(entry.recurringId).trim());
      }

      if (tType === 'etf' || tType === 'etf_suggestion' || id.startsWith('sug_switch_') || id.startsWith('etf_switch_')) {
        let sym = (entry.ticker || tKey).toUpperCase();
        if (!sym && (id.startsWith('sug_switch_') || id.startsWith('etf_switch_'))) {
          sym = id.replace(/^(sug_switch_|etf_switch_)/, '').split('_to_')[0].toUpperCase();
        }
        if (sym) {
          preferredTickers.add(sym);
          activeRulesSummary.push(`Learned Investment Preference: Keep ${sym} (${reasonLabel})`);
        }
      } else if (tType === 'recurring_alternative' || id.startsWith('alt_')) {
        const providerKey = entry.recurringId || tKey || id.replace(/^alt_/, '');
        if (providerKey) {
          acceptedProviders.add(providerKey);
          activeRulesSummary.push(`Learned Provider Preference: Keep current setup for ${entry.title || providerKey} (${reasonLabel})`);
        }
      } else if (tType === 'merchant' || id === 'model_3_convenience_delivery' || id === 'rec_food_delivery_capping') {
        const merch = entry.merchant || tKey || 'Food Delivery';
        whitelistedMerchants.add(merch);
        if (entry.category || id === 'rec_food_delivery_capping') {
          const cat = entry.category || 'Food Delivery';
          suppressedCategories.add(cat);
          categoryToleranceMultipliers[cat] = (reason === 'keep_spending_level' || reason === 'category_budget_ok') ? 1.75 : 1.5;
        }
        activeRulesSummary.push(`Learned Merchant Preference: Whitelisted ${merch} convenience spend (${reasonLabel})`);
      } else if (tType === 'spike' || tType === 'category' || id === 'model_6_discretionary_trim' || tKey) {
        const cat = entry.category || tKey;
        if (cat) {
          suppressedCategories.add(cat);
          categoryToleranceMultipliers[cat] = (reason === 'keep_spending_level' || reason === 'category_budget_ok') ? 1.75 : 1.5;
          activeRulesSummary.push(`Learned Category Baseline: Raised tolerance for ${cat} to ${categoryToleranceMultipliers[cat]}x (${reasonLabel})`);
        } else {
          activeRulesSummary.push(`Learned Rule: Suppressed ${entry.title || id} (${reasonLabel})`);
        }
      } else {
        activeRulesSummary.push(`Learned Rule: Suppressed ${entry.title || id} (${reasonLabel})`);
      }
    }

    const merchArr = Array.from(whitelistedMerchants);
    const provArr = Array.from(acceptedProviders);
    clean.learnedPreferences = {
      suppressedCategories: Array.from(suppressedCategories),
      categoryToleranceMultipliers,
      whitelistedMerchants: merchArr,
      ignoredMerchants: merchArr.slice(),
      preferredTickers: Array.from(preferredTickers),
      acceptedProviders: provArr,
      preferredRecurringIds: provArr.slice()
    };
    clean.activeRulesSummary = activeRulesSummary;
    return clean;
  }

  /**
   * Mark an advisor recommendation as Done (completed) and update state.advisorFeedback.
   * @param {Object} state - Application state object
   * @param {Object|string} payloadOrId - `{ id, targetType, targetKey, title, comment, annualSavingsCZK }` or ID string
   * @param {string} [comment] - Optional note when first arg is ID string
   * @returns {Object} Updated advisorFeedback object
   */
  function completeRecommendation(state, payloadOrId, comment = '') {
    const safeState = (state && typeof state === 'object') ? state : {};
    const payload = (typeof payloadOrId === 'string')
      ? { id: payloadOrId, comment }
      : (payloadOrId && typeof payloadOrId === 'object' ? payloadOrId : {});

    const id = String(payload.id || '').trim();
    if (!id) {
      return recomputeLearnedPreferences(safeState.advisorFeedback);
    }

    const fb = _resolveFeedback(safeState.advisorFeedback);
    if (!fb.completedIds.includes(id)) {
      fb.completedIds.push(id);
    }
    fb.rejectedIds = fb.rejectedIds.filter(rid => rid !== id);

    let targetType = payload.targetType || '';
    let targetKey = payload.targetKey || payload.ticker || payload.recurringId || payload.merchant || payload.category || '';
    if (!targetType) {
      if (id.startsWith('sug_switch_') || id.startsWith('etf_switch_')) {
        targetType = 'etf';
        if (!targetKey) targetKey = id.replace(/^(sug_switch_|etf_switch_)/, '').split('_to_')[0].toUpperCase();
      } else if (id.startsWith('alt_')) {
        targetType = 'recurring_alternative';
        if (!targetKey) targetKey = id.replace(/^alt_/, '');
      } else if (id.startsWith('spike_')) {
        targetType = 'spike';
        if (!targetKey) targetKey = id.replace(/^spike_/, '');
      } else if (id.startsWith('merchant_')) {
        targetType = 'merchant';
        if (!targetKey) targetKey = id.replace(/^merchant_/, '');
      } else {
        targetType = 'spending';
      }
    }

    const finalComment = String(payload.comment !== undefined ? payload.comment : (payload.note !== undefined ? payload.note : comment)).trim();

    fb.entries = fb.entries.filter(e => e.id !== id);
    fb.entries.unshift({
      id,
      status: 'completed',
      targetType,
      targetKey,
      title: String(payload.title || id).trim(),
      reason: 'completed',
      reasonLabel: FEEDBACK_REASON_LABELS.completed,
      comment: finalComment,
      note: finalComment,
      annualSavingsCZK: Number(payload.annualSavingsCZK) || 0,
      createdAt: payload.createdAt || new Date().toISOString()
    });

    const updated = recomputeLearnedPreferences(fb);
    safeState.advisorFeedback = updated;
    return updated;
  }

  /**
   * Record user rejection and feedback for any advisor recommendation, updating state.advisorFeedback
   * and learning from the user's feedback for future evaluations.
   * @param {Object} state - Application state object
   * @param {Object|string} payloadOrId - Feedback payload `{ id, targetType, targetKey, title, reason, comment }` or recommendation ID
   * @param {string} [reason] - Optional reason code when first arg is ID string
   * @param {string} [comment] - Optional free-text note when first arg is ID string
   * @returns {Object} Updated advisorFeedback object
   */
  function recordFeedback(state, payloadOrId, reason = 'not_relevant', comment = '') {
    const safeState = (state && typeof state === 'object') ? state : {};
    const payload = (typeof payloadOrId === 'string')
      ? { id: payloadOrId, reason, comment }
      : (payloadOrId && typeof payloadOrId === 'object' ? payloadOrId : {});

    const id = String(payload.id || '').trim();
    if (!id) {
      return recomputeLearnedPreferences(safeState.advisorFeedback);
    }

    const fb = _resolveFeedback(safeState.advisorFeedback);
    if (!fb.rejectedIds.includes(id)) {
      fb.rejectedIds.push(id);
    }
    fb.completedIds = fb.completedIds.filter(cid => cid !== id);

    // Infer targetType and targetKey if not explicitly provided
    let targetType = payload.targetType || '';
    let targetKey = payload.targetKey || payload.ticker || payload.recurringId || payload.merchant || payload.category || '';
    if (!targetType) {
      if (id.startsWith('sug_switch_') || id.startsWith('etf_switch_')) {
        targetType = 'etf';
        if (!targetKey) {
          targetKey = id.replace(/^(sug_switch_|etf_switch_)/, '').split('_to_')[0].toUpperCase();
        }
      } else if (id.startsWith('alt_')) {
        targetType = 'recurring_alternative';
        if (!targetKey) {
          targetKey = id.replace(/^alt_/, '');
        }
      } else if (id.startsWith('spike_')) {
        targetType = 'spike';
        if (!targetKey) targetKey = id.replace(/^spike_/, '');
      } else if (id.startsWith('merchant_')) {
        targetType = 'merchant';
        if (!targetKey) targetKey = id.replace(/^merchant_/, '');
      } else {
        targetType = 'spending';
      }
    }

    const finalReason = String(payload.reason || reason || 'not_relevant').trim();
    const finalComment = String(payload.comment !== undefined ? payload.comment : (payload.note !== undefined ? payload.note : comment)).trim();

    // Replace existing entry for same ID or prepend new entry
    fb.entries = fb.entries.filter(e => e.id !== id);
    fb.entries.unshift({
      id,
      status: 'rejected',
      targetType,
      targetKey,
      category: payload.category || null,
      merchant: payload.merchant || null,
      ticker: payload.ticker || null,
      recurringId: payload.recurringId || null,
      title: String(payload.title || id).trim(),
      reason: finalReason,
      reasonLabel: FEEDBACK_REASON_LABELS[finalReason] || finalReason,
      comment: finalComment,
      note: finalComment,
      createdAt: payload.createdAt || new Date().toISOString()
    });

    const updated = recomputeLearnedPreferences(fb);
    safeState.advisorFeedback = updated;
    return updated;
  }

  /**
   * Restore a previously rejected or completed recommendation by ID and recompute learned preferences.
   * @param {Object} state
   * @param {string} id
   * @returns {Object} Updated advisorFeedback object
   */
  function restoreRecommendation(state, id) {
    const safeState = (state && typeof state === 'object') ? state : {};
    const cleanId = String(id || '').trim();
    const fb = _resolveFeedback(safeState.advisorFeedback);
    fb.rejectedIds = fb.rejectedIds.filter(rid => rid !== cleanId);
    fb.completedIds = fb.completedIds.filter(cid => cid !== cleanId);
    fb.entries = fb.entries.filter(e => e.id !== cleanId);
    const updated = recomputeLearnedPreferences(fb);
    safeState.advisorFeedback = updated;
    return updated;
  }

  /**
   * Clear all advisor feedback and learned preferences.
   * @param {Object} state
   * @returns {Object} Reset advisorFeedback object
   */
  function clearFeedback(state) {
    const safeState = (state && typeof state === 'object') ? state : {};
    const fresh = recomputeLearnedPreferences({ rejectedIds: [], completedIds: [], entries: [] });
    safeState.advisorFeedback = fresh;
    return fresh;
  }

  function evaluate(state, options = {}) {
    const safeState = (state && typeof state === 'object') ? state : {};
    const opts = (options && typeof options === 'object') ? options : {};
    const currency = opts.currency || (safeState.settings && safeState.settings.currency) || 'EUR';
    const rates = opts.rates || safeState.exchangeRates || null;

    const fb = recomputeLearnedPreferences(opts.advisorFeedback || safeState.advisorFeedback);
    const enrichedOpts = Object.assign({}, opts, {
      currency,
      rates,
      advisorFeedback: fb
    });

    const spendingReport = evaluateSpending(safeState, enrichedOpts);

    // Filter spikes, merchantConcentrations, and quantifiedSavings according to learned feedback & completed items
    if (fb.rejectedIds.length > 0 || fb.completedIds.length > 0 || fb.entries.length > 0) {
      const rejectedSet = new Set(fb.rejectedIds);
      const completedSet = new Set(fb.completedIds);
      const suppressedCatsSet = new Set(fb.learnedPreferences.suppressedCategories || []);
      const whitelistedUpper = (fb.learnedPreferences.whitelistedMerchants || []).map(w => String(w).toUpperCase());

      const suppressedCatsUpper = new Set(Array.from(suppressedCatsSet).map(c => String(c).toUpperCase()));
      const foodDeliveryBrands = ['FOOD DELIVERY', 'UBER EATS', 'DOORDASH', 'DELIVEROO', 'GRUBHUB', 'JUST EAT', 'WOLT', 'BOLT FOOD', 'FOODORA'];
      const isFoodDeliveryWhitelisted = suppressedCatsUpper.has('FOOD DELIVERY') ||
        whitelistedUpper.some(w => foodDeliveryBrands.some(brand => w.includes(brand) || brand.includes(w)));

      const preFilterSpikeCount = (spendingReport.spikes || []).length;
      spendingReport.spikes = (spendingReport.spikes || []).filter(sp => {
        const spikeId = `spike_${sp.category}`;
        if (rejectedSet.has(spikeId) || completedSet.has(spikeId)) return false;
        if (suppressedCatsSet.has(sp.category)) {
          const tol = fb.learnedPreferences.categoryToleranceMultipliers[sp.category] || 1.5;
          if ((Number(sp.ratio) || 0) < tol * 1.25) return false;
        }
        return true;
      });

      spendingReport.merchantConcentrations = (spendingReport.merchantConcentrations || []).filter(mc => {
        const merchId = `merchant_${mc.merchant}`;
        if (rejectedSet.has(merchId) || completedSet.has(merchId)) return false;
        if (whitelistedUpper.length > 0) {
          const merchUpper = String(mc.merchant || '').toUpperCase();
          if (whitelistedUpper.some(w => merchUpper.includes(w))) return false;
        }
        return true;
      });

      const spikesChanged = spendingReport.spikes.length !== preFilterSpikeCount;
      spendingReport.quantifiedSavings = (spendingReport.quantifiedSavings || []).map(rec => {
        if (rec.id === 'rec_spike_trimming' && spikesChanged) {
          if (spendingReport.spikes.length === 0) return null;
          const recomputed = _computeSpikeTrimmingSavings(safeState.transactions || [], Object.assign({}, enrichedOpts, { spikes: spendingReport.spikes }));
          if (!recomputed || recomputed.annualSavingsCZK <= 0) return null;
          const annVal = currency === 'CZK' ? recomputed.annualSavingsCZK : _round2(_convertToCurrency(recomputed.annualSavingsCZK, 'CZK', currency, rates));
          const moVal = currency === 'CZK' ? recomputed.monthlySavingsCZK : _round2(_convertToCurrency(recomputed.monthlySavingsCZK, 'CZK', currency, rates));
          const fmtImpact = currency === 'CZK'
            ? `Save ${Math.round(moVal).toLocaleString('en-US').replace(/,/g, ' ')} CZK/mo (${Math.round(annVal).toLocaleString('en-US').replace(/,/g, ' ')} CZK/yr)`
            : `Save ${Math.round(moVal).toLocaleString('en-US')} ${currency}/mo (${Math.round(annVal).toLocaleString('en-US')} ${currency}/yr)`;
          return Object.assign({}, recomputed, {
            benefitType: 'savings',
            currency,
            annualSavings: annVal,
            monthlySavings: moVal,
            impactFormatted: fmtImpact
          });
        }
        return rec;
      }).filter(rec => {
        if (!rec) return false;
        if (rejectedSet.has(rec.id) || completedSet.has(rec.id)) return false;
        if ((rec.id === 'model_3_convenience_delivery' || rec.id === 'rec_food_delivery_capping') && isFoodDeliveryWhitelisted) {
          return false;
        }
        if ((rec.id === 'model_6_discretionary_trim' || rec.id === 'rec_spike_trimming') && rec.targetCategory && suppressedCatsSet.has(rec.targetCategory)) {
          return false;
        }
        return true;
      });

      // Recalculate totals across remaining active savings models (excluding expected ETF return upside)
      const activeSavingsOnly = spendingReport.quantifiedSavings.filter(r => r.benefitType !== 'investment_return' && r.modelType !== 'buffer_surplus');
      const activeReturnUpside = spendingReport.quantifiedSavings.filter(r => r.benefitType === 'investment_return' || r.modelType === 'buffer_surplus');
      const totalMonthlySavingsCZK = _round2(activeSavingsOnly.reduce((sum, r) => sum + (r.monthlySavingsCZK || 0), 0));
      const totalAnnualSavingsCZK = _round2(activeSavingsOnly.reduce((sum, r) => sum + (r.annualSavingsCZK || 0), 0));
      const totalAnnualReturnUpsideCZK = _round2(activeReturnUpside.reduce((sum, r) => sum + (r.annualSavingsCZK || 0), 0));
      spendingReport.savingsOnlyRecs = activeSavingsOnly;
      spendingReport.returnUpsideRecs = activeReturnUpside;
      spendingReport.totalMonthlySavingsCZK = totalMonthlySavingsCZK;
      spendingReport.totalAnnualSavingsCZK = totalAnnualSavingsCZK;
      spendingReport.totalMonthlySavings = currency === 'CZK'
        ? totalMonthlySavingsCZK
        : _round2(_convertToCurrency(totalMonthlySavingsCZK, 'CZK', currency, rates));
      spendingReport.totalAnnualSavings = currency === 'CZK'
        ? totalAnnualSavingsCZK
        : _round2(_convertToCurrency(totalAnnualSavingsCZK, 'CZK', currency, rates));
      spendingReport.totalAnnualReturnUpsideCZK = totalAnnualReturnUpsideCZK;
      spendingReport.totalAnnualReturnUpside = currency === 'CZK'
        ? totalAnnualReturnUpsideCZK
        : _round2(_convertToCurrency(totalAnnualReturnUpsideCZK, 'CZK', currency, rates));
      spendingReport.topSpike = spendingReport.spikes.length > 0 ? spendingReport.spikes[0] : null;
      spendingReport.topMerchantConcentration = spendingReport.merchantConcentrations.length > 0 ? spendingReport.merchantConcentrations[0] : null;
    }

    const txs = Array.isArray(safeState.transactions) ? safeState.transactions : [];
    const assets = safeState.assets || null;
    const recurring = Array.isArray(safeState.recurring) ? safeState.recurring : [];

    const countryCtx = Advisor.detectCountryContext(safeState);
    const investmentAnalysis = analyzeInvestmentTransfers(txs, assets, enrichedOpts);
    const betterETFSuggestions = getBetterETFSuggestions(assets, recurring, Object.assign({}, enrichedOpts, { state: safeState, taxResidence: countryCtx.countryCode }));
    const recurringAlternatives = suggestRecurringAlternatives(recurring, enrichedOpts);

    const totalRecurringAltMonthlySavingsCZK = _round2(recurringAlternatives.reduce((s, a) => s + (a.monthlySavingsCZK || 0), 0));
    const totalRecurringAltAnnualSavingsCZK = _round2(recurringAlternatives.reduce((s, a) => s + (a.annualSavingsCZK || 0), 0));
    const totalRecurringAltMonthlySavings = currency === 'CZK'
      ? totalRecurringAltMonthlySavingsCZK
      : _round2(_convertToCurrency(totalRecurringAltMonthlySavingsCZK, 'CZK', currency, rates));
    const totalRecurringAltAnnualSavings = currency === 'CZK'
      ? totalRecurringAltAnnualSavingsCZK
      : _round2(_convertToCurrency(totalRecurringAltAnnualSavingsCZK, 'CZK', currency, rates));

    return Object.assign({}, spendingReport, {
      investmentAnalysis,
      betterETFSuggestions,
      recurringAlternatives,
      totalRecurringAltMonthlySavingsCZK,
      totalRecurringAltAnnualSavingsCZK,
      totalRecurringAltMonthlySavings,
      totalRecurringAltAnnualSavings,
      feedbackSummary: {
        rejectedCount: fb.rejectedIds.length,
        completedCount: fb.completedIds.length,
        rejectedIds: fb.rejectedIds,
        completedIds: fb.completedIds,
        entries: fb.entries,
        learnedPreferences: fb.learnedPreferences,
        activeRulesSummary: fb.activeRulesSummary || []
      }
    });
  }

  // =========================================================================
  // PORTFOLIO REBALANCING ENGINE (3rd Tab: Investment Advisor)
  // =========================================================================

  const REBALANCE_BUCKETS = {
    global_equity: {
      id: 'global_equity',
      label: 'Global & Broad Equity',
      shortLabel: 'Global Equity',
      color: '#0d9488',
      recommendedVehicle: 'VWCE (0.22% TER) or IWDA (0.20% TER)',
      description: 'Core globally diversified equity ETFs and multi-region equity portfolios.'
    },
    us_equity: {
      id: 'us_equity',
      label: 'US Large-Cap Equity',
      shortLabel: 'US Equity',
      color: '#8b6eff',
      recommendedVehicle: 'VUAA / SXR8 (0.07% TER) or SPYL (0.03% TER)',
      description: 'Dedicated S&P 500 and US large-cap equity exposure.'
    },
    single_stock: {
      id: 'single_stock',
      label: 'Single-Stock / Employer Equity',
      shortLabel: 'Single Stock',
      color: '#f06595',
      recommendedVehicle: 'Cap ≤ 10% · Diversify into VWCE / VUAA',
      description: 'Concentrated single-company stock (e.g. employer RSUs) with high idiosyncratic & career-correlated risk.'
    },
    pension_retirement: {
      id: 'pension_retirement',
      label: 'Pension & Retirement',
      shortLabel: 'Pension',
      color: '#24c1e0',
      recommendedVehicle: 'Tax-Advantaged Retirement / Pension Fund',
      description: 'Long-term retirement funds, pension accounts, and tax-advantaged wrappers.'
    },
    real_estate: {
      id: 'real_estate',
      label: 'Real Estate Equity',
      shortLabel: 'Real Estate',
      color: '#34d399',
      recommendedVehicle: 'Property Net Equity (Market − Mortgage)',
      description: 'Net residential or investment property equity (active in Total Wealth scope).'
    },
    cash_reserve: {
      id: 'cash_reserve',
      label: 'Cash & Liquidity Reserve',
      shortLabel: 'Cash Reserve',
      color: '#d97706',
      recommendedVehicle: 'High-Yield Savings (3.5–4.5% p.a.)',
      description: 'Emergency reserve (3–6 months of fixed expenses) and liquid cash buffer.'
    }
  };

  const REBALANCE_BUCKET_ORDER = [
    'global_equity',
    'us_equity',
    'single_stock',
    'pension_retirement',
    'real_estate',
    'cash_reserve'
  ];

  const REBALANCE_PRESETS = {
    balanced: {
      id: 'balanced',
      name: 'Balanced Growth',
      description: 'Broad global equity core, strict 5% single-stock cap, steady pension allocation, and 10% cash buffer.',
      targets: {
        global_equity: 55,
        us_equity: 15,
        single_stock: 5,
        pension_retirement: 15,
        cash_reserve: 10
      },
      targetsWithRealEstate: {
        global_equity: 40,
        us_equity: 10,
        single_stock: 5,
        pension_retirement: 15,
        real_estate: 20,
        cash_reserve: 10
      }
    },
    aggressive: {
      id: 'aggressive',
      name: 'Aggressive Growth',
      description: 'High equity tilt (85% in financial scope) for maximum long-term compounding with lean cash buffer.',
      targets: {
        global_equity: 65,
        us_equity: 20,
        single_stock: 5,
        pension_retirement: 5,
        cash_reserve: 5
      },
      targetsWithRealEstate: {
        global_equity: 50,
        us_equity: 15,
        single_stock: 5,
        pension_retirement: 10,
        real_estate: 15,
        cash_reserve: 5
      }
    },
    conservative: {
      id: 'conservative',
      name: 'Capital Preservation',
      description: 'Lower volatility with higher retirement & cash reserve allocations and 0% single-stock target.',
      targets: {
        global_equity: 35,
        us_equity: 10,
        single_stock: 0,
        pension_retirement: 30,
        cash_reserve: 25
      },
      targetsWithRealEstate: {
        global_equity: 25,
        us_equity: 5,
        single_stock: 0,
        pension_retirement: 25,
        real_estate: 25,
        cash_reserve: 20
      }
    }
  };

  /**
   * Convert a signed amount between currencies.
   */
  function _convertSignedCurrency(amount, fromCurrency, toCurrency, rates) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num === 0) return 0;
    const sign = num < 0 ? -1 : 1;
    const fromNorm = String(fromCurrency || 'CZK').trim().toUpperCase();
    const toNorm = String(toCurrency || 'CZK').trim().toUpperCase();
    if (fromNorm === toNorm) return num;

    const r = (rates && typeof rates === 'object') ? rates : DEFAULT_EXCHANGE_RATES;
    const converted = _convertToCurrency(Math.abs(num), fromNorm, toNorm, r);
    return sign * converted;
  }

  /**
   * Classify a liquid/nonLiquid asset item into a rebalancing bucket with estimated TER and verdict.
   */
  function _classifyAssetItem(item, categoryType) {
    const id = String(item.id || '').toLowerCase();
    const name = String(item.name || '').toLowerCase();
    const inst = String(item.institution || '').toLowerCase();
    const note = String(item.note || '').toLowerCase();
    const combined = `${id} ${name} ${inst} ${note}`;

    if (item.isRsu || Boolean(item.rsuType) || combined.includes('rsu')) {
      const isUnvested = item.rsuType === 'unvested' || combined.includes('unvested') || categoryType === 'nonLiquid';
      return {
        bucketId: 'single_stock',
        estimatedTER: 0.0,
        liquidity: isUnvested ? 'unvested' : 'liquid',
        verdict: isUnvested
          ? 'Monitor vesting schedule · Plan post-vest diversification'
          : 'High single-stock concentration · Trim into broad ETFs',
        verdictType: isUnvested ? 'info' : 'warning'
      };
    }

    if (combined.includes('savings') || combined.includes('spořic') || combined.includes('cash') || combined.includes('checking') || combined.includes('current account')) {
      return {
        bucketId: 'cash_reserve',
        estimatedTER: 0.0,
        liquidity: 'liquid',
        verdict: 'Keep 3–6 mo emergency buffer · Deploy excess cash',
        verdictType: 'neutral'
      };
    }

    if (combined.includes('pension') || combined.includes('penzij') || combined.includes('retirement') || combined.includes('401k') || combined.includes('ira')) {
      return {
        bucketId: 'pension_retirement',
        estimatedTER: 0.75,
        liquidity: categoryType === 'nonLiquid' ? 'locked' : 'liquid',
        verdict: 'Core long-term pension allocation · Hold',
        verdictType: 'success'
      };
    }

    if (combined.includes('mutual fund') || combined.includes('bank fund') || combined.includes('active fund') || combined.includes('podílový fond') || combined.includes('podielovy fond') || Number(item.ter || item.estimatedTER) >= 1.0) {
      const estTer = Number(item.ter || item.estimatedTER) || 1.50;
      return {
        bucketId: 'global_equity',
        estimatedTER: estTer,
        liquidity: 'liquid',
        verdict: `High active fund fee (~${estTer.toFixed(2)}% TER) · Consider low-cost index ETFs`,
        verdictType: 'warning'
      };
    }

    if (combined.includes('robo') || combined.includes('managed portfolio')) {
      const estTer = Number(item.ter || item.estimatedTER) || 1.00;
      return {
        bucketId: 'global_equity',
        estimatedTER: estTer,
        liquidity: 'liquid',
        verdict: `Managed portfolio fee (~${estTer.toFixed(2)}% p.a.) · Compare against self-managed ETFs`,
        verdictType: 'warning'
      };
    }

    if (combined.includes('broker') || combined.includes('etf')) {
      return {
        bucketId: 'global_equity',
        estimatedTER: Number(item.ter || item.estimatedTER) || 0.22,
        liquidity: 'liquid',
        verdict: 'Review brokerage fees & target allocation alignment',
        verdictType: 'neutral'
      };
    }

    if (combined.includes('s&p') || combined.includes('sp500') || combined.includes('us equity') || combined.includes('nasdaq')) {
      return {
        bucketId: 'us_equity',
        estimatedTER: 0.15,
        liquidity: categoryType === 'nonLiquid' ? 'locked' : 'liquid',
        verdict: 'US equity exposure · Hold / align with target',
        verdictType: 'success'
      };
    }

    return {
      bucketId: 'global_equity',
      estimatedTER: 0.25,
      liquidity: categoryType === 'nonLiquid' ? 'locked' : 'liquid',
      verdict: 'Review alignment with target allocation',
      verdictType: 'neutral'
    };
  }

  /**
   * Classify an IBKR holding into a rebalancing bucket using ETF_KNOWLEDGE_BASE.
   */
  function _classifyIBKRHolding(holding, accountLabel) {
    const rawSym = String(holding.symbol || '').trim().toUpperCase();
    const normSym = normalizeTicker(rawSym) || rawSym;
    const kb = ETF_KNOWLEDGE_BASE[normSym];

    if (kb) {
      let bucketId = 'global_equity';
      if (kb.assetClass === 'equity_us' || kb.category === 'us_large_cap') {
        bucketId = 'us_equity';
      } else if (kb.assetClass === 'pension' || kb.category === 'pension') {
        bucketId = 'pension_retirement';
      }
      const isDistributing = kb.distributionPolicy === 'distributing';
      const hasBetter = Array.isArray(kb.betterAlternatives) && kb.betterAlternatives.length > 0;
      return {
        bucketId,
        estimatedTER: typeof kb.ter === 'number' ? kb.ter : 0.22,
        liquidity: 'liquid',
        verdict: (isDistributing || hasBetter)
          ? `Distributing / higher TER (${kb.ter}%) · Redirect new buys to ${kb.betterAlternatives[0] || 'VWCE'}`
          : `Optimal core UCITS ETF (${kb.ter}% TER · Accumulating)`,
        verdictType: (isDistributing || hasBetter) ? 'warning' : 'success'
      };
    }

    // Unknown stock or ETF
    const nameLower = String(holding.name || '').toLowerCase();
    if (nameLower.includes('s&p') || nameLower.includes('american') || nameLower.includes('usa') || nameLower.includes('nasdaq')) {
      return {
        bucketId: 'us_equity',
        estimatedTER: 0.20,
        liquidity: 'liquid',
        verdict: `${accountLabel} US equity position`,
        verdictType: 'neutral'
      };
    }
    if (nameLower.includes('world') || nameLower.includes('global') || nameLower.includes('all-world') || nameLower.includes('ftse') || nameLower.includes('msci')) {
      return {
        bucketId: 'global_equity',
        estimatedTER: 0.22,
        liquidity: 'liquid',
        verdict: `${accountLabel} global equity position`,
        verdictType: 'success'
      };
    }

    return {
      bucketId: 'single_stock',
      estimatedTER: 0.0,
      liquidity: 'liquid',
      verdict: `Individual equity (${rawSym}) · Monitor single-stock weight`,
      verdictType: 'info'
    };
  }

  /**
   * Compute total investment portfolio rebalancing analysis, drift metrics,
   * immediate trade plan, and tax-free cash-flow DCA routing.
   *
   * @param {Object} state - Full PFD state ({ assets, recurring, settings, exchangeRates })
   * @param {Object} [options] - { scope, preset, customTargets, driftThresholdPct, monthlyContribution, lumpSumInjection, currency, rates }
   * @returns {Object} Comprehensive Portfolio Rebalancing Report
   */
  function analyzePortfolioRebalancing(state, options = {}) {
    const safeState = (state && typeof state === 'object') ? state : {};
    const safeOpts = (options && typeof options === 'object') ? options : {};

    const savedCfg = (safeState.settings && safeState.settings.rebalanceConfig && typeof safeState.settings.rebalanceConfig === 'object')
      ? safeState.settings.rebalanceConfig
      : {};

    const scopeRaw = String(safeOpts.scope || savedCfg.scope || 'financial').toLowerCase();
    const scope = (scopeRaw === 'liquid' || scopeRaw === 'total' || scopeRaw === 'financial') ? scopeRaw : 'financial';
    const includeRealEstate = scope === 'total';
    const includeUnvestedRSU = scope === 'total';
    const includePensionNonLiquid = scope !== 'liquid';

    const presetRaw = String(safeOpts.preset || savedCfg.preset || 'balanced').toLowerCase();
    const preset = (presetRaw === 'balanced' || presetRaw === 'aggressive' || presetRaw === 'conservative' || presetRaw === 'custom')
      ? presetRaw
      : 'balanced';

    const currency = String(safeOpts.currency || (safeState.settings && safeState.settings.currency) || 'CZK').trim().toUpperCase();
    const rates = safeOpts.rates || safeState.exchangeRates || (safeState.settings && safeState.settings.rates) || DEFAULT_EXCHANGE_RATES;
    const driftThresholdPct = (typeof safeOpts.driftThresholdPct === 'number' && safeOpts.driftThresholdPct >= 0)
      ? safeOpts.driftThresholdPct
      : 2.0;

    // Resolve active buckets for this scope
    const activeBucketIds = REBALANCE_BUCKET_ORDER.filter(bId => {
      if (bId === 'real_estate' && !includeRealEstate) return false;
      return true;
    });

    // Resolve target percentages
    const presetObj = REBALANCE_PRESETS[preset === 'custom' ? 'balanced' : preset] || REBALANCE_PRESETS.balanced;
    const baseTargets = includeRealEstate ? presetObj.targetsWithRealEstate : presetObj.targets;
    const customTargets = safeOpts.customTargets || (preset === 'custom' ? savedCfg.customTargets : null);

    const targetsMap = {};
    for (const bId of activeBucketIds) {
      if (customTargets && typeof customTargets[bId] === 'number' && Number.isFinite(customTargets[bId])) {
        targetsMap[bId] = Math.max(0, Math.min(100, _round2(customTargets[bId])));
      } else {
        targetsMap[bId] = typeof baseTargets[bId] === 'number' ? baseTargets[bId] : 0;
      }
    }
    const targetSumPct = _round2(Object.values(targetsMap).reduce((s, v) => s + v, 0));

    // Collect all positions from state.assets
    const assets = (safeState.assets && typeof safeState.assets === 'object') ? safeState.assets : {};
    const positions = [];
    const excludedPositions = [];

    const toCZK = (val, curr) => _convertSignedCurrency(val, curr || 'CZK', 'CZK', rates);
    const fromCZK = (valCZK) => currency === 'CZK' ? valCZK : _convertSignedCurrency(valCZK, 'CZK', currency, rates);

    // 1. Liquid assets
    const liquidList = Array.isArray(assets.liquid) ? assets.liquid : [];
    for (const item of liquidList) {
      if (!item || typeof item !== 'object') continue;
      if (item.isVirtual || (item.id && String(item.id).startsWith('ibkr_'))) continue;
      let valCZK = toCZK(Number(item.value) || 0, item.currency || 'CZK');
      if (item.isRsu && Number(item.shares) > 0 && Number(item.lastPrice) > 0) {
        const pCurr = String(item.priceCurrency || item.holdingCurrency || 'USD').trim().toUpperCase();
        const bCurr = String(item.holdingCurrency || pCurr).trim().toUpperCase();
        const mvNative = Number(item.shares) * Number(item.lastPrice);
        valCZK = toCZK(mvNative, bCurr);
      }
      if (valCZK <= 0) continue;
      const cls = _classifyAssetItem(item, 'liquid');
      positions.push({
        id: item.id || `liquid_${positions.length}`,
        name: String(item.name || 'Liquid Asset'),
        symbol: item.symbol ? String(item.symbol).toUpperCase() : '',
        platform: String(item.institution || 'Liquid'),
        bucketId: cls.bucketId,
        bucketLabel: REBALANCE_BUCKETS[cls.bucketId].label,
        valueCZK: _round2(valCZK),
        value: _round2(fromCZK(valCZK)),
        estimatedTER: cls.estimatedTER,
        liquidity: cls.liquidity,
        verdict: cls.verdict,
        verdictType: cls.verdictType,
        note: String(item.note || '')
      });
    }

    // 2. Brokerage & Custom Investment Portfolio Holdings
    const ibkr = (assets.ibkr && typeof assets.ibkr === 'object') ? assets.ibkr : {};
    const portfolioMeta = (assets.portfolioMeta && typeof assets.portfolioMeta === 'object') ? assets.portfolioMeta : {};
    const ibkrGroups = [
      { key: 'main', label: (portfolioMeta.main && portfolioMeta.main.label) || 'Main Portfolio' },
      { key: 'secondary', label: (portfolioMeta.secondary && portfolioMeta.secondary.label) || 'Secondary Portfolio' }
    ];
    for (const accKey of Object.keys(ibkr)) {
      if (accKey === 'main' || accKey === 'secondary') continue;
      const meta = portfolioMeta[accKey];
      const label = meta
        ? `${meta.portfolioType || 'Portfolio'} ${meta.label || accKey}`.trim()
        : accKey;
      ibkrGroups.push({ key: accKey, label });
    }
    for (const grp of ibkrGroups) {
      const list = Array.isArray(ibkr[grp.key]) ? ibkr[grp.key] : [];
      for (const h of list) {
        if (!h || typeof h !== 'object') continue;
        let mvBase = 0;
        const baseCurr = String(h.currency || 'EUR').trim();
        const priceCurr = String(h.priceCurrency || baseCurr).trim();
        let valCurr = baseCurr;
        if (h.marketValue !== undefined && h.marketValue !== null && Number.isFinite(Number(h.marketValue))) {
          mvBase = Number(h.marketValue);
        } else {
          const shares = Number(h.shares || h.position || 0);
          const price = Number(h.lastPrice || 0);
          mvBase = shares * price;
          valCurr = priceCurr.toUpperCase();
        }
        const valCZK = toCZK(mvBase, valCurr);
        if (valCZK <= 0) continue;
        const cls = _classifyIBKRHolding(h, grp.label);
        const sym = String(h.symbol || '').trim().toUpperCase();
        positions.push({
          id: `ibkr_${grp.key}_${sym}_${positions.length}`,
          name: `${sym}${h.name ? ' — ' + h.name : ''}`,
          symbol: sym,
          platform: grp.label,
          bucketId: cls.bucketId,
          bucketLabel: REBALANCE_BUCKETS[cls.bucketId].label,
          valueCZK: _round2(valCZK),
          value: _round2(fromCZK(valCZK)),
          estimatedTER: cls.estimatedTER,
          liquidity: cls.liquidity,
          verdict: cls.verdict,
          verdictType: cls.verdictType,
          note: `${Number(h.shares || 0).toFixed(2)} shares`
        });
      }
    }

    // 3. Non-Liquid assets (Pension funds, Unvested RSUs, etc.)
    const nonLiquidList = Array.isArray(assets.nonLiquid) ? assets.nonLiquid : [];
    for (const item of nonLiquidList) {
      if (!item || typeof item !== 'object') continue;
      let valCZK = toCZK(Number(item.value) || 0, item.currency || 'CZK');
      if (Number(item.shares) > 0 && Number(item.lastPrice) > 0) {
        const pCurr = String(item.priceCurrency || item.holdingCurrency || item.currency || 'USD').trim().toUpperCase();
        const bCurr = String(item.holdingCurrency || pCurr).trim().toUpperCase();
        const mvNative = Number(item.shares) * Number(item.lastPrice);
        valCZK = toCZK(mvNative, bCurr);
      }
      if (valCZK <= 0) continue;
      const cls = _classifyAssetItem(item, 'nonLiquid');
      const isUnvested = cls.liquidity === 'unvested';

      if (isUnvested && !includeUnvestedRSU) {
        excludedPositions.push({
          id: item.id || 'unvested_rsu',
          name: String(item.name || 'Unvested RSUs'),
          valueCZK: _round2(valCZK),
          value: _round2(fromCZK(valCZK)),
          reason: 'Unvested employer equity (switch to Total Wealth scope to include)'
        });
        continue;
      }

      if (!isUnvested && !includePensionNonLiquid) {
        excludedPositions.push({
          id: item.id || 'non_liquid_pension',
          name: String(item.name || 'Non-Liquid Pension'),
          valueCZK: _round2(valCZK),
          value: _round2(fromCZK(valCZK)),
          reason: 'Locked retirement asset (included in Financial Portfolio & Total Wealth scopes)'
        });
        continue;
      }

      positions.push({
        id: item.id || `nonliquid_${positions.length}`,
        name: String(item.name || 'Non-Liquid Asset'),
        symbol: item.symbol ? String(item.symbol).toUpperCase() : '',
        platform: String(item.institution || 'Non-Liquid'),
        bucketId: cls.bucketId,
        bucketLabel: REBALANCE_BUCKETS[cls.bucketId].label,
        valueCZK: _round2(valCZK),
        value: _round2(fromCZK(valCZK)),
        estimatedTER: cls.estimatedTER,
        liquidity: cls.liquidity,
        verdict: cls.verdict,
        verdictType: cls.verdictType,
        note: String(item.note || '')
      });
    }

    // 4. Real Estate Net Equity (supports negative equity when mortgageLeft > marketValue)
    const realEstateList = Array.isArray(assets.realEstate) ? assets.realEstate : [];
    for (const item of realEstateList) {
      if (!item || typeof item !== 'object') continue;
      const netEquity = (item.marketValue !== undefined && item.mortgageLeft !== undefined)
        ? Number(item.marketValue) - Number(item.mortgageLeft)
        : (Number(item.value) || 0);
      const valCZK = toCZK(netEquity, item.currency || 'EUR');
      if (valCZK === 0) continue;

      if (!includeRealEstate) {
        excludedPositions.push({
          id: item.id || 'real_estate',
          name: String(item.name || 'Real Estate'),
          valueCZK: _round2(valCZK),
          value: _round2(fromCZK(valCZK)),
          reason: 'Illiquid real estate net equity (switch to Total Wealth scope to include)'
        });
        continue;
      }

      positions.push({
        id: item.id || `realestate_${positions.length}`,
        name: String(item.name || 'Real Estate'),
        symbol: '',
        platform: String(item.institution || 'Real Estate'),
        bucketId: 'real_estate',
        bucketLabel: REBALANCE_BUCKETS.real_estate.label,
        valueCZK: _round2(valCZK),
        value: _round2(fromCZK(valCZK)),
        estimatedTER: 0.0,
        liquidity: 'illiquid',
        verdict: 'Illiquid real estate equity · Rebalance via financial assets',
        verdictType: 'neutral',
        note: String(item.note || '')
      });
    }

    // 5. Rental Deposits (always excluded from investment rebalancing, shown in excluded list)
    const depositsList = Array.isArray(assets.deposits) ? assets.deposits : [];
    for (const item of depositsList) {
      if (!item || typeof item !== 'object') continue;
      const valCZK = toCZK(Number(item.value) || 0, item.currency || 'CZK');
      if (valCZK <= 0) continue;
      excludedPositions.push({
        id: item.id || 'deposit',
        name: String(item.name || 'Security Deposit'),
        valueCZK: _round2(valCZK),
        value: _round2(fromCZK(valCZK)),
        reason: 'Non-investable rental security collateral'
      });
    }

    // Total portfolio value in scope
    const totalPortfolioValueCZK = _round2(positions.reduce((s, p) => s + p.valueCZK, 0));
    const totalPortfolioValue = _round2(fromCZK(totalPortfolioValueCZK));

    // Attach portfolio weight % to each position & sort largest first
    for (const p of positions) {
      p.weightPct = totalPortfolioValueCZK > 0
        ? _round2((p.valueCZK / totalPortfolioValueCZK) * 100)
        : 0;
    }
    positions.sort((a, b) => b.valueCZK - a.valueCZK);

    // Aggregate into buckets
    const buckets = activeBucketIds.map(bId => {
      const meta = REBALANCE_BUCKETS[bId];
      const bucketPositions = positions.filter(p => p.bucketId === bId);
      const currentValueCZK = _round2(bucketPositions.reduce((s, p) => s + p.valueCZK, 0));
      const currentValue = _round2(fromCZK(currentValueCZK));
      const currentPct = totalPortfolioValueCZK > 0
        ? _round2((currentValueCZK / totalPortfolioValueCZK) * 100)
        : 0;
      const targetPct = targetsMap[bId] || 0;
      const targetValueCZK = _round2(totalPortfolioValueCZK * (targetPct / 100));
      const targetValue = _round2(fromCZK(targetValueCZK));
      const driftPct = _round2(currentPct - targetPct);
      const deltaAmountCZK = _round2(targetValueCZK - currentValueCZK);
      const deltaAmount = _round2(fromCZK(deltaAmountCZK));

      let status = 'on-target';
      let action = 'HOLD';
      if (driftPct > driftThresholdPct) {
        status = (bId === 'single_stock' && currentPct >= 20) || driftPct >= 15 ? 'critical-overweight' : 'overweight';
        action = 'TRIM';
      } else if (driftPct < -driftThresholdPct) {
        status = driftPct <= -15 ? 'critical-underweight' : 'underweight';
        action = 'BUY';
      }

      return {
        id: bId,
        label: meta.label,
        shortLabel: meta.shortLabel,
        color: meta.color,
        recommendedVehicle: meta.recommendedVehicle,
        description: meta.description,
        currentValue,
        currentValueCZK,
        currentPct,
        targetPct,
        targetValue,
        targetValueCZK,
        driftPct,
        deltaAmount,
        deltaAmountCZK,
        status,
        action,
        positionsCount: bucketPositions.length,
        positions: bucketPositions
      };
    });

    // Portfolio Health & Risk Metrics
    let maxDriftPct = 0;
    let maxDriftBucket = 'None';
    let sumAbsDrift = 0;
    let sumBuyCZK = 0;
    let sumTrimCZK = 0;

    for (const b of buckets) {
      const absDrift = Math.abs(b.driftPct);
      sumAbsDrift += absDrift;
      if (absDrift > maxDriftPct) {
        maxDriftPct = _round2(absDrift);
        maxDriftBucket = b.shortLabel;
      }
      if (b.deltaAmountCZK > 0) sumBuyCZK += b.deltaAmountCZK;
      if (b.deltaAmountCZK < 0) sumTrimCZK += Math.abs(b.deltaAmountCZK);
    }

    const totalTurnoverCZK = _round2(Math.max(sumBuyCZK, sumTrimCZK));
    const totalTurnover = _round2(fromCZK(totalTurnoverCZK));

    const singleStockBucket = buckets.find(b => b.id === 'single_stock');
    const singleStockPct = singleStockBucket ? singleStockBucket.currentPct : 0;
    const singleStockValueCZK = singleStockBucket ? singleStockBucket.currentValueCZK : 0;
    const singleStockValue = singleStockBucket ? singleStockBucket.currentValue : 0;

    // Weighted average TER across non-cash, non-real-estate invested assets
    const investedPositions = positions.filter(p => p.bucketId !== 'cash_reserve' && p.bucketId !== 'real_estate');
    const totalInvestedCZK = investedPositions.reduce((s, p) => s + p.valueCZK, 0);
    const annualFeeCostCZK = _round2(investedPositions.reduce((s, p) => s + p.valueCZK * ((p.estimatedTER || 0) / 100), 0));
    const weightedTER = totalInvestedCZK > 0 ? _round2((annualFeeCostCZK / totalInvestedCZK) * 100) : 0;
    const estimatedAnnualFeeCost = _round2(fromCZK(annualFeeCostCZK));

    // Balance Score (0–100):
    // Drift penalty: half-L1 distance (0..100%) weighted at 1.15x, plus extra concentration penalty if single_stock > 15%
    const halfL1Drift = sumAbsDrift / 2;
    const concentrationPenalty = singleStockPct > 15 ? Math.min(20, (singleStockPct - 15) * 0.5) : 0;
    const rawScore = totalPortfolioValueCZK > 0
      ? Math.max(0, Math.min(100, Math.round(100 - (halfL1Drift * 1.15) - concentrationPenalty)))
      : 100;

    let healthLabel = 'Well Balanced';
    if (singleStockPct >= 25) healthLabel = 'High Concentration Risk';
    else if (rawScore < 55) healthLabel = 'Rebalance Needed';
    else if (rawScore < 80) healthLabel = 'Moderate Drift';

    // Active Monthly Recurring Investments (DCA)
    const recurringList = Array.isArray(safeState.recurring) ? safeState.recurring : [];
    let activeMonthlyDCACZK = 0;
    for (const r of recurringList) {
      if (!r || typeof r !== 'object' || r.active === false) continue;
      if (String(r.group || '').toLowerCase() === 'investment') {
        const amtCZK = toCZK(Number(r.amount) || 0, r.currency || 'CZK');
        const cadence = String(r.cadence || 'monthly').toLowerCase().trim();
        if (cadence === 'annually' || cadence === 'annual' || cadence === 'yearly') activeMonthlyDCACZK += amtCZK / 12;
        else if (cadence === 'bi-annually' || cadence === 'semi-annually' || cadence === 'semiannually') activeMonthlyDCACZK += amtCZK / 6;
        else if (cadence === 'quarterly') activeMonthlyDCACZK += amtCZK / 3;
        else activeMonthlyDCACZK += amtCZK;
      }
    }
    activeMonthlyDCACZK = _round2(activeMonthlyDCACZK);
    const activeMonthlyDCA = _round2(fromCZK(activeMonthlyDCACZK));

    // Cash-Flow (No-Sell) Rebalancing Plan
    const effectiveMonthlyInput = (typeof safeOpts.monthlyContribution === 'number' && Number.isFinite(safeOpts.monthlyContribution) && safeOpts.monthlyContribution >= 0)
      ? safeOpts.monthlyContribution
      : activeMonthlyDCA;
    const effectiveLumpSum = (typeof safeOpts.lumpSumInjection === 'number' && Number.isFinite(safeOpts.lumpSumInjection) && safeOpts.lumpSumInjection >= 0)
      ? safeOpts.lumpSumInjection
      : 0;

    const underweightBuckets = buckets.filter(b => b.deltaAmountCZK > 0 && b.driftPct < -0.5);
    const totalUnderweightDeficitCZK = _round2(underweightBuckets.reduce((s, b) => s + b.deltaAmountCZK, 0));
    const totalUnderweightDeficit = _round2(fromCZK(totalUnderweightDeficitCZK));

    const cashFlowAllocations = underweightBuckets.map(b => {
      const sharePct = totalUnderweightDeficitCZK > 0
        ? _round2((b.deltaAmountCZK / totalUnderweightDeficitCZK) * 100)
        : 0;
      const monthlyAmount = _round2(effectiveMonthlyInput * (sharePct / 100));
      const lumpSumAmount = _round2(effectiveLumpSum * (sharePct / 100));
      return {
        bucketId: b.id,
        label: b.label,
        shortLabel: b.shortLabel,
        color: b.color,
        deficitAmount: b.deltaAmount,
        deficitAmountCZK: b.deltaAmountCZK,
        sharePct,
        monthlyAmount,
        lumpSumAmount,
        recommendedVehicle: b.recommendedVehicle
      };
    }).sort((a, b) => b.sharePct - a.sharePct);

    const remainingDeficitAfterLump = Math.max(0, totalUnderweightDeficit - effectiveLumpSum);
    const estimatedMonthsToBalance = effectiveMonthlyInput > 0
      ? Math.ceil(remainingDeficitAfterLump / effectiveMonthlyInput)
      : null;

    // Concrete Trade Plan (Sell Overweight -> Buy Underweight)
    const isCzechRebal = Advisor.detectCountryContext(safeState).isCzech;
    const tradePlan = [];
    const overweightBuckets = buckets.filter(b => b.action === 'TRIM').sort((a, b) => Math.abs(b.deltaAmountCZK) - Math.abs(a.deltaAmountCZK));
    const buyBuckets = buckets.filter(b => b.action === 'BUY').sort((a, b) => b.deltaAmountCZK - a.deltaAmountCZK);

    for (const b of overweightBuckets) {
      const trimAmt = Math.abs(b.deltaAmount);
      const trimAmtCZK = Math.abs(b.deltaAmountCZK);
      let taxNote = isCzechRebal
        ? 'Check 3-year Czech holding time test (§ 4 odst. 1 písm. w) ZDP) or 100k CZK annual exemption before selling.'
        : 'Check local capital gains holding-period rules and tax brackets before selling appreciated positions.';
      let rationale = `${b.label} is ${b.driftPct > 0 ? '+' : ''}${b.driftPct}% above target (${b.currentPct}% vs ${b.targetPct}%).`;

      if (b.id === 'single_stock') {
        taxNote = 'RSUs are taxed as employment income upon vesting; selling newly vested shares promptly triggers minimal capital gains.';
        rationale = `Single-stock employer concentration at ${b.currentPct}% (${_formatAmount(b.currentValue, currency)}) couples your wealth directly to your employer risk.`;
      } else if (b.id === 'cash_reserve') {
        taxNote = 'Cash redeployment incurs 0% capital gains tax and eliminates inflation / cash drag.';
        rationale = `Cash reserve (${b.currentPct}%) exceeds target (${b.targetPct}%). Deploy surplus above your 3–6 month emergency buffer into underweight ETFs.`;
      } else if (b.id === 'pension_retirement' || b.id === 'real_estate') {
        taxNote = 'Locked / illiquid asset — do not liquidate early; rebalance by directing new cash flows into underweight liquid equity buckets.';
        rationale = `${b.label} is overweight (${b.currentPct}% vs ${b.targetPct}%) due to illiquidity. Rebalance passively via future contributions.`;
      }

      tradePlan.push({
        id: `trade_trim_${b.id}`,
        priority: b.id === 'single_stock' ? 1 : (b.id === 'cash_reserve' ? 2 : 3),
        severity: b.status === 'critical-overweight' ? 'high' : 'medium',
        type: (b.id === 'pension_retirement' || b.id === 'real_estate') ? 'HOLD_OVERWEIGHT' : 'TRIM',
        title: (b.id === 'pension_retirement' || b.id === 'real_estate')
          ? `Freeze New Additions to ${b.shortLabel}`
          : `Trim / Deploy ${b.shortLabel}`,
        bucketId: b.id,
        amount: _round2(trimAmt),
        amountCZK: _round2(trimAmtCZK),
        fromLabel: b.label,
        toLabel: buyBuckets.length > 0 ? buyBuckets[0].recommendedVehicle : 'Underweight Buckets',
        rationale,
        taxNote
      });
    }

    for (const b of buyBuckets) {
      tradePlan.push({
        id: `trade_buy_${b.id}`,
        priority: 4,
        severity: b.status === 'critical-underweight' ? 'high' : 'medium',
        type: 'BUY',
        title: `Allocate to ${b.shortLabel}`,
        bucketId: b.id,
        amount: _round2(b.deltaAmount),
        amountCZK: _round2(b.deltaAmountCZK),
        fromLabel: 'Rebalance Proceeds / Monthly DCA',
        toLabel: b.recommendedVehicle,
        rationale: `${b.label} is ${Math.abs(b.driftPct)}% below target (${b.currentPct}% vs ${b.targetPct}%).`,
        taxNote: isCzechRebal
          ? 'Prefer accumulating Irish-domiciled UCITS ETFs (VWCE / VUAA / SXR8) for 0% Czech dividend tax drag and 3-year time test eligibility.'
          : 'Prefer low-cost accumulating broad index ETFs (e.g. VWCE / VUAA / SXR8) to minimize fee and dividend drag.'
      });
    }

    // Executive Rebalancing Suggestions Playbook
    const suggestions = [];

    const singleStockTargetPct = typeof targetsMap.single_stock === 'number' ? targetsMap.single_stock : 5;
    if (singleStockPct > singleStockTargetPct + driftThresholdPct) {
      const excessCZK = Math.max(0, singleStockValueCZK - (totalPortfolioValueCZK * (singleStockTargetPct / 100)));
      suggestions.push({
        id: 'rebal_single_stock_risk',
        severity: singleStockPct >= 20 ? 'critical' : 'warning',
        category: 'Concentration Risk',
        title: `Diversify Single-Stock Concentration (${singleStockPct}% in Employer Equity)`,
        impactAmount: _round2(fromCZK(excessCZK)),
        impactLabel: `${_formatAmount(fromCZK(excessCZK), currency)} above ${singleStockTargetPct}% cap`,
        description: `Your single-stock exposure is ${singleStockPct}% of your portfolio (${_formatAmount(singleStockValue, currency)}). A staged quarterly sell-down of vested RSUs into VWCE (Global) and VUAA (US S&P 500) dramatically lowers idiosyncratic risk without triggering large capital gains on recently vested tranches.`,
        actionTag: 'Staged Diversification'
      });
    }

    // High-fee / fragmented platform consolidation check
    const highFeePositions = positions.filter(p => (p.estimatedTER || 0) >= 0.90);
    if (highFeePositions.length > 0) {
      const highFeeTotalCZK = highFeePositions.reduce((s, p) => s + p.valueCZK, 0);
      const currentFeeCZK = highFeePositions.reduce((s, p) => s + p.valueCZK * (p.estimatedTER / 100), 0);
      const vwceFeeCZK = highFeeTotalCZK * 0.0022;
      const annualFeeSavingsCZK = Math.max(0, _round2(currentFeeCZK - vwceFeeCZK));
      const names = highFeePositions.map(p => p.name).join(', ');
      suggestions.push({
        id: 'rebal_fee_consolidation',
        severity: 'warning',
        category: 'Fee & Platform Consolidation',
        title: `Consolidate ${highFeePositions.length} High-Fee Platform${highFeePositions.length > 1 ? 's' : ''} into Low-Cost UCITS ETFs`,
        impactAmount: _round2(fromCZK(annualFeeSavingsCZK)),
        impactLabel: `Save ~${_formatAmount(fromCZK(annualFeeSavingsCZK), currency)} / yr in fees`,
        description: isCzechRebal
          ? `${names} total ${_formatAmount(fromCZK(highFeeTotalCZK), currency)} with elevated annual fees (~1.0%–1.8% TER). Consolidating eligible holdings (respecting the 3-year Czech tax test) into low-cost index ETFs (e.g. VWCE, 0.22% TER) simplifies rebalancing and boosts compounding.`
          : `${names} total ${_formatAmount(fromCZK(highFeeTotalCZK), currency)} with elevated annual fees (~1.0%–1.8% TER). Consolidating eligible holdings into low-cost index ETFs (e.g. VWCE, 0.22% TER) simplifies rebalancing and boosts compounding.`,
        actionTag: 'Lower TER'
      });
    }

    // Excess cash drag check
    const cashBucket = buckets.find(b => b.id === 'cash_reserve');
    if (cashBucket && cashBucket.driftPct > driftThresholdPct) {
      const surplusCashCZK = Math.abs(cashBucket.deltaAmountCZK);
      const estExtraReturnCZK = _round2(surplusCashCZK * 0.035); // ~3.5% equity risk premium over savings
      suggestions.push({
        id: 'rebal_cash_drag',
        severity: 'info',
        category: 'Cash Drag Optimization',
        title: `Deploy ${_formatAmount(fromCZK(surplusCashCZK), currency)} Excess Cash Reserve`,
        impactAmount: _round2(fromCZK(estExtraReturnCZK)),
        impactLabel: `~${_formatAmount(fromCZK(estExtraReturnCZK), currency)} / yr expected uplift`,
        description: `Cash reserve stands at ${cashBucket.currentPct}% vs your ${cashBucket.targetPct}% target. Tranche-deploying the surplus over 3–6 months into your most underweight equity buckets reduces inflation drag while keeping your emergency buffer intact.`,
        actionTag: 'Tax-Free Deployment'
      });
    }

    // Underweight core global/US equity check
    const globalBucket = buckets.find(b => b.id === 'global_equity');
    const usBucket = buckets.find(b => b.id === 'us_equity');
    if ((globalBucket && globalBucket.action === 'BUY') || (usBucket && usBucket.action === 'BUY')) {
      const buyNames = [];
      if (globalBucket && globalBucket.action === 'BUY') buyNames.push(`Global Equity (+${_formatAmount(globalBucket.deltaAmount, currency)})`);
      if (usBucket && usBucket.action === 'BUY') buyNames.push(`US Equity (+${_formatAmount(usBucket.deltaAmount, currency)})`);
      suggestions.push({
        id: 'rebal_core_equity_gap',
        severity: 'success',
        category: 'Core Allocation Growth',
        title: `Close Core Equity Underweight via Tax-Free DCA Routing`,
        impactAmount: _round2(effectiveMonthlyInput),
        impactLabel: `Route ${_formatAmount(effectiveMonthlyInput, currency)} / mo to underweight ETFs`,
        description: `Your core index buckets need replenishment: ${buyNames.join(' and ')}. Directing 100% of new monthly contributions to VWCE / VUAA narrows drift automatically without realizing taxable capital gains.`,
        actionTag: 'DCA Routing'
      });
    }

    if (suggestions.length === 0) {
      suggestions.push({
        id: 'rebal_on_target',
        severity: 'success',
        category: 'Portfolio Health',
        title: 'Portfolio Is Well-Aligned With Target Allocation',
        impactAmount: 0,
        impactLabel: `Max drift ${maxDriftPct}% (within ±${driftThresholdPct}% band)`,
        description: 'All asset classes are within your target tolerance band. Continue your regular monthly DCA schedule and re-check quarterly.',
        actionTag: 'On Track'
      });
    }

    return {
      scope,
      preset,
      currency,
      driftThresholdPct,
      includeRealEstate,
      includeUnvestedRSU,
      totalPortfolioValue,
      totalPortfolioValueCZK,
      targetSumPct,
      buckets,
      positions,
      excludedPositions,
      metrics: {
        balanceScore: rawScore,
        healthLabel,
        maxDriftPct,
        maxDriftBucket,
        totalTurnover,
        totalTurnoverCZK,
        singleStockPct,
        singleStockValue,
        singleStockValueCZK,
        weightedTER,
        estimatedAnnualFeeCost,
        estimatedAnnualFeeCostCZK: annualFeeCostCZK,
        activeMonthlyDCA,
        activeMonthlyDCACZK
      },
      tradePlan,
      cashFlowPlan: {
        monthlyContribution: _round2(effectiveMonthlyInput),
        lumpSumInjection: _round2(effectiveLumpSum),
        totalUnderweightDeficit,
        totalUnderweightDeficitCZK,
        estimatedMonthsToBalance,
        allocations: cashFlowAllocations
      },
      suggestions
    };
  }

  /**
   * Master Advisor Object
   */
  const Advisor = {
    ETF_KNOWLEDGE_BASE,
    RECURRING_ALTERNATIVES_CATALOG,
    FEEDBACK_REASON_LABELS,
    REBALANCE_BUCKETS,
    REBALANCE_PRESETS,

    normalizeTicker(ticker) {
      return normalizeTicker(ticker);
    },

    lookupTicker(ticker, options) {
      return lookupTicker(ticker, options);
    },

    // =========================================================================
    // MILESTONE M2: Category Baselines, Spikes, Merchant Concentrations, Savings
    // =========================================================================

    normalizeMerchant(txOrString) {
      return normalizeMerchant(txOrString);
    },

    calculateRollingCategoryBaselines(transactions, options = {}) {
      return calculateRollingCategoryBaselines(transactions, options);
    },

    detectSpendingSpikes(transactions, baselines, options = {}) {
      return detectSpendingSpikes(transactions, baselines, options);
    },

    detectMerchantConcentrations(transactions, options = {}) {
      return detectMerchantConcentrations(transactions, options);
    },

    calculateQuantifiedSavings(state, options = {}) {
      return calculateQuantifiedSavings(state, options);
    },

    evaluateSpending(state, options = {}) {
      return evaluateSpending(state, options);
    },

    // =========================================================================
    // Investment Habits, DCA Cost Basis & ETF Recommendations
    // =========================================================================

    analyzeInvestmentTransfers(transactions, assets, options = {}) {
      return analyzeInvestmentTransfers(transactions, assets, options);
    },

    getBetterETFSuggestions(holdings, recurringInvestments, options = {}) {
      return getBetterETFSuggestions(holdings, recurringInvestments, options);
    },

    // =========================================================================
    // RECURRING ALTERNATIVES & FEEDBACK / LEARNING API
    // =========================================================================

    suggestRecurringAlternatives(recurringItems, options = {}) {
      return suggestRecurringAlternatives(recurringItems, options);
    },

    completeRecommendation(state, payloadOrId, comment) {
      return completeRecommendation(state, payloadOrId, comment);
    },

    markRecommendationDone(state, payloadOrId, comment) {
      return completeRecommendation(state, payloadOrId, comment);
    },

    recordFeedback(state, payloadOrId, reason, comment) {
      return recordFeedback(state, payloadOrId, reason, comment);
    },

    rejectRecommendation(state, payloadOrId, reason, comment) {
      return recordFeedback(state, payloadOrId, reason, comment);
    },

    restoreRecommendation(state, id) {
      return restoreRecommendation(state, id);
    },

    clearFeedback(state) {
      return clearFeedback(state);
    },

    recomputeLearnedPreferences(feedbackObj) {
      return recomputeLearnedPreferences(feedbackObj);
    },

    /**
     * Supported Tax Residence countries metadata.
     */
    TAX_COUNTRIES: [
      { code: 'AF', name: 'Afghanistan', currency: 'AFN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AL', name: 'Albania', currency: 'ALL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'DZ', name: 'Algeria', currency: 'DZD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AD', name: 'Andorra', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AO', name: 'Angola', currency: 'AOA', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AG', name: 'Antigua and Barbuda', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AR', name: 'Argentina', currency: 'ARS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AM', name: 'Armenia', currency: 'AMD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AU', name: 'Australia', currency: 'AUD', regime: 'Superannuation Concessional Caps & 50% 12-Month CGT Discount' },
      { code: 'AT', name: 'Austria', currency: 'EUR', regime: 'KESt (27.5%) & OeKB Meldefonds reporting rules' },
      { code: 'AZ', name: 'Azerbaijan', currency: 'AZN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BS', name: 'Bahamas', currency: 'BSD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BH', name: 'Bahrain', currency: 'BHD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BD', name: 'Bangladesh', currency: 'BDT', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BB', name: 'Barbados', currency: 'BBD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BY', name: 'Belarus', currency: 'BYN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BE', name: 'Belgium', currency: 'EUR', regime: '0% Long-Term Private CGT & Accumulating UCITS ETFs' },
      { code: 'BZ', name: 'Belize', currency: 'BZD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BJ', name: 'Benin', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BT', name: 'Bhutan', currency: 'BTN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BO', name: 'Bolivia', currency: 'BOB', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BA', name: 'Bosnia and Herzegovina', currency: 'BAM', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BW', name: 'Botswana', currency: 'BWP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BR', name: 'Brazil', currency: 'BRL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BN', name: 'Brunei', currency: 'BND', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BG', name: 'Bulgaria', currency: 'BGN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BF', name: 'Burkina Faso', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'BI', name: 'Burundi', currency: 'BIF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CV', name: 'Cabo Verde', currency: 'CVE', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KH', name: 'Cambodia', currency: 'KHR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CM', name: 'Cameroon', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CA', name: 'Canada', currency: 'CAD', regime: 'TFSA / RRSP Tax-Advantaged Accounts & 50% CGT Inclusion' },
      { code: 'CF', name: 'Central African Republic', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TD', name: 'Chad', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CL', name: 'Chile', currency: 'CLP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CN', name: 'China', currency: 'CNY', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CO', name: 'Colombia', currency: 'COP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KM', name: 'Comoros', currency: 'KMF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CG', name: 'Congo', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CD', name: 'Congo (Democratic Republic)', currency: 'CDF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CR', name: 'Costa Rica', currency: 'CRC', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CI', name: 'Cote d\'Ivoire', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'HR', name: 'Croatia', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CU', name: 'Cuba', currency: 'CUP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CY', name: 'Cyprus', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'CZ', name: 'Czech Republic', currency: 'CZK', regime: '3-year CGT time-test & retirement tax relief' },
      { code: 'DK', name: 'Denmark', currency: 'DKK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'DJ', name: 'Djibouti', currency: 'DJF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'DM', name: 'Dominica', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'DO', name: 'Dominican Republic', currency: 'DOP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'EC', name: 'Ecuador', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'EG', name: 'Egypt', currency: 'EGP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SV', name: 'El Salvador', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GQ', name: 'Equatorial Guinea', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ER', name: 'Eritrea', currency: 'ERN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'EE', name: 'Estonia', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SZ', name: 'Eswatini', currency: 'SZL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ET', name: 'Ethiopia', currency: 'ETB', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'FJ', name: 'Fiji', currency: 'FJD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'FI', name: 'Finland', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'FR', name: 'France', currency: 'EUR', regime: 'PEA (5-yr tax advantage) & PER Retirement Deduction' },
      { code: 'GA', name: 'Gabon', currency: 'XAF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GM', name: 'Gambia', currency: 'GMD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GE', name: 'Georgia', currency: 'GEL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'DE', name: 'Germany', currency: 'EUR', regime: 'Sparer-Pauschbetrag & 30% Equity ETF Teilfreistellung' },
      { code: 'GH', name: 'Ghana', currency: 'GHS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GR', name: 'Greece', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GD', name: 'Grenada', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GT', name: 'Guatemala', currency: 'GTQ', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GN', name: 'Guinea', currency: 'GNF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GW', name: 'Guinea-Bissau', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GY', name: 'Guyana', currency: 'GYD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'HT', name: 'Haiti', currency: 'HTG', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'HN', name: 'Honduras', currency: 'HNL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'HU', name: 'Hungary', currency: 'HUF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IS', name: 'Iceland', currency: 'ISK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IN', name: 'India', currency: 'INR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ID', name: 'Indonesia', currency: 'IDR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IR', name: 'Iran', currency: 'IRR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IQ', name: 'Iraq', currency: 'IQD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IE', name: 'Ireland', currency: 'EUR', regime: 'PRSA Pension Relief & ETF Deemed Disposal Avoidance' },
      { code: 'IL', name: 'Israel', currency: 'ILS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'IT', name: 'Italy', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'JM', name: 'Jamaica', currency: 'JMD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'JP', name: 'Japan', currency: 'JPY', regime: 'NISA Tax-Free Investment Allowance & iDeCo Pension' },
      { code: 'JO', name: 'Jordan', currency: 'JOD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KZ', name: 'Kazakhstan', currency: 'KZT', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KE', name: 'Kenya', currency: 'KES', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KI', name: 'Kiribati', currency: 'AUD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KP', name: 'Korea (North)', currency: 'KPW', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KR', name: 'Korea (South)', currency: 'KRW', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KW', name: 'Kuwait', currency: 'KWD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KG', name: 'Kyrgyzstan', currency: 'KGS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LA', name: 'Laos', currency: 'LAK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LV', name: 'Latvia', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LB', name: 'Lebanon', currency: 'LBP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LS', name: 'Lesotho', currency: 'LSL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LR', name: 'Liberia', currency: 'LRD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LY', name: 'Libya', currency: 'LYD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LI', name: 'Liechtenstein', currency: 'CHF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LT', name: 'Lithuania', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LU', name: 'Luxembourg', currency: 'EUR', regime: '6-Month Holding Period CGT Exemption' },
      { code: 'MG', name: 'Madagascar', currency: 'MGA', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MW', name: 'Malawi', currency: 'MWK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MY', name: 'Malaysia', currency: 'MYR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MV', name: 'Maldives', currency: 'MVR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ML', name: 'Mali', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MT', name: 'Malta', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MH', name: 'Marshall Islands', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MR', name: 'Mauritania', currency: 'MRU', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MU', name: 'Mauritius', currency: 'MUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MX', name: 'Mexico', currency: 'MXN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'FM', name: 'Micronesia', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MD', name: 'Moldova', currency: 'MDL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MC', name: 'Monaco', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MN', name: 'Mongolia', currency: 'MNT', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ME', name: 'Montenegro', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MA', name: 'Morocco', currency: 'MAD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MZ', name: 'Mozambique', currency: 'MZN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MM', name: 'Myanmar', currency: 'MMK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NA', name: 'Namibia', currency: 'NAD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NR', name: 'Nauru', currency: 'AUD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NP', name: 'Nepal', currency: 'NPR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NL', name: 'Netherlands', currency: 'EUR', regime: 'Box 3 Wealth Tax Threshold & Pensioenbeleggen' },
      { code: 'NZ', name: 'New Zealand', currency: 'NZD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NI', name: 'Nicaragua', currency: 'NIO', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NE', name: 'Niger', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NG', name: 'Nigeria', currency: 'NGN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'MK', name: 'North Macedonia', currency: 'MKD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'NO', name: 'Norway', currency: 'NOK', regime: 'ASK (Aksjesparekonto) Deferred Capital Gains Account' },
      { code: 'OM', name: 'Oman', currency: 'OMR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PK', name: 'Pakistan', currency: 'PKR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PW', name: 'Palau', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PS', name: 'Palestine', currency: 'ILS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PA', name: 'Panama', currency: 'PAB', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PG', name: 'Papua New Guinea', currency: 'PGK', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PY', name: 'Paraguay', currency: 'PYG', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PE', name: 'Peru', currency: 'PEN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PH', name: 'Philippines', currency: 'PHP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'PL', name: 'Poland', currency: 'PLN', regime: 'IKE / IKZE Tax Wrappers & 19% Belka Tax Deferral' },
      { code: 'PT', name: 'Portugal', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'QA', name: 'Qatar', currency: 'QAR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'RO', name: 'Romania', currency: 'RON', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'RU', name: 'Russia', currency: 'RUB', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'RW', name: 'Rwanda', currency: 'RWF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'KN', name: 'Saint Kitts and Nevis', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'LC', name: 'Saint Lucia', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'VC', name: 'Saint Vincent and the Grenadines', currency: 'XCD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'WS', name: 'Samoa', currency: 'WST', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SM', name: 'San Marino', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ST', name: 'Sao Tome and Principe', currency: 'STN', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SA', name: 'Saudi Arabia', currency: 'SAR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SN', name: 'Senegal', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'RS', name: 'Serbia', currency: 'RSD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SC', name: 'Seychelles', currency: 'SCR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SL', name: 'Sierra Leone', currency: 'SLE', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SG', name: 'Singapore', currency: 'SGD', regime: '0% Capital Gains Tax & SRS Retirement Tax Relief' },
      { code: 'SK', name: 'Slovakia', currency: 'EUR', regime: '1-year regulated market CGT exemption (§ 9 ZDP)' },
      { code: 'SI', name: 'Slovenia', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SB', name: 'Solomon Islands', currency: 'SBD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SO', name: 'Somalia', currency: 'SOS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ZA', name: 'South Africa', currency: 'ZAR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SS', name: 'South Sudan', currency: 'SSP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ES', name: 'Spain', currency: 'EUR', regime: 'Fondos de Inversión (Traspasos) & Savings Brackets' },
      { code: 'LK', name: 'Sri Lanka', currency: 'LKR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SD', name: 'Sudan', currency: 'SDG', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SR', name: 'Suriname', currency: 'SRD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'SE', name: 'Sweden', currency: 'SEK', regime: 'ISK (Investeringssparkonto) Flat-Rate Investment Wrapper' },
      { code: 'CH', name: 'Switzerland', currency: 'CHF', regime: '0% Private CGT, Pillar 3a & DA-1 US WHT Reclaim' },
      { code: 'SY', name: 'Syria', currency: 'SYP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TW', name: 'Taiwan', currency: 'TWD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TJ', name: 'Tajikistan', currency: 'TJS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TZ', name: 'Tanzania', currency: 'TZS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TH', name: 'Thailand', currency: 'THB', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TL', name: 'Timor-Leste', currency: 'USD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TG', name: 'Togo', currency: 'XOF', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TO', name: 'Tonga', currency: 'TOP', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TT', name: 'Trinidad and Tobago', currency: 'TTD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TN', name: 'Tunisia', currency: 'TND', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TR', name: 'Turkey', currency: 'TRY', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TM', name: 'Turkmenistan', currency: 'TMT', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'TV', name: 'Tuvalu', currency: 'AUD', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'UG', name: 'Uganda', currency: 'UGX', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'UA', name: 'Ukraine', currency: 'UAH', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'AE', name: 'United Arab Emirates', currency: 'AED', regime: '0% Personal Income & Capital Gains Tax' },
      { code: 'UK', name: 'United Kingdom', currency: 'GBP', regime: 'Stocks & Shares ISA (£20k) & SIPP Pension Relief' },
      { code: 'US', name: 'United States', currency: 'USD', regime: '401(k)/IRA, Long-Term CGT & Tax-Loss Harvesting' },
      { code: 'UY', name: 'Uruguay', currency: 'UYU', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'UZ', name: 'Uzbekistan', currency: 'UZS', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'VU', name: 'Vanuatu', currency: 'VUV', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'VA', name: 'Vatican City', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'VE', name: 'Venezuela', currency: 'VES', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'VN', name: 'Vietnam', currency: 'VND', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'YE', name: 'Yemen', currency: 'YER', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ZM', name: 'Zambia', currency: 'ZMW', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'ZW', name: 'Zimbabwe', currency: 'ZWL', regime: 'Global low-cost ETF & cash-flow tax deferral' },
      { code: 'GLOBAL', name: 'Other / International', currency: 'EUR', regime: 'Global low-cost ETF & cash-flow tax deferral' }
    ],

    /**
     * Dynamically detect the active country/regional tax context from Tax Residence (authoritative) or currencies.
     * @param {Object} state
     * @returns {{ countryCode: string, countryLabel: string, isCzech: boolean, taxRegimeLabel: string }}
     */
    detectCountryContext(state) {
      const settings = (state && state.settings) || {};
      const rawCode = settings.taxResidence ? String(settings.taxResidence).toUpperCase().trim() : '';
      const explicitCode = rawCode === 'GB' ? 'UK' : rawCode;

      if (explicitCode) {
        const match = this.TAX_COUNTRIES.find(c => c.code === explicitCode);
        if (match) {
          return {
            countryCode: match.code,
            countryLabel: match.name,
            isCzech: match.code === 'CZ',
            taxRegimeLabel: match.regime
          };
        }
        return {
          countryCode: 'GLOBAL',
          countryLabel: 'Other / International',
          isCzech: false,
          taxRegimeLabel: 'Global low-cost ETF & cash-flow tax deferral'
        };
      }

      const activeCurr = String(settings.currency || 'CZK').toUpperCase();
      const mainCurr = String(settings.mainCurrency || activeCurr || 'CZK').toUpperCase();
      const secCurr = String(settings.secondaryCurrency || '').toUpperCase();

      if (activeCurr === 'CZK' || mainCurr === 'CZK' || secCurr === 'CZK') {
        return {
          countryCode: 'CZ',
          countryLabel: 'Czech Republic',
          isCzech: true,
          taxRegimeLabel: '3-year CGT time-test & retirement tax relief'
        };
      }
      if (mainCurr === 'USD') {
        return { countryCode: 'US', countryLabel: 'United States', isCzech: false, taxRegimeLabel: '401(k)/IRA, Long-Term CGT & Tax-Loss Harvesting' };
      }
      if (mainCurr === 'GBP') {
        return { countryCode: 'UK', countryLabel: 'United Kingdom', isCzech: false, taxRegimeLabel: 'Stocks & Shares ISA (£20k) & SIPP Pension Relief' };
      }
      if (mainCurr === 'CHF') {
        return { countryCode: 'CH', countryLabel: 'Switzerland', isCzech: false, taxRegimeLabel: '0% Private CGT, Pillar 3a & DA-1 US WHT Reclaim' };
      }
      if (mainCurr === 'PLN') {
        return { countryCode: 'PL', countryLabel: 'Poland', isCzech: false, taxRegimeLabel: 'IKE / IKZE Tax Wrappers & 19% Belka Tax Deferral' };
      }
      return {
        countryCode: 'GLOBAL',
        countryLabel: 'Other / International',
        isCzech: false,
        taxRegimeLabel: 'Global low-cost ETF & cash-flow tax deferral'
      };
    },

    /**
     * Evaluate country-specific tax optimization opportunities based on selected Tax Residence and user portfolio/budget data.
     * @param {Object} state
     * @param {Object} [options] - { currency, rates, advisorReport }
     * @returns {{ countryCode: string, countryName: string, regime: string, totalEstimatedSavings: number, currency: string, opportunities: Array<Object> }}
     */
    analyzeTaxOptimization(state, options = {}) {
      const ctx = this.detectCountryContext(state);
      const targetCurrency = (options.currency || state?.settings?.currency || 'CZK').toUpperCase();
      const rates = options.rates || state?.exchangeRates || null;
      const conv = (amount, fromCurr) => _round2(_convertToCurrency(amount, fromCurr, targetCurrency, rates));

      const recurring = Array.isArray(state?.recurring) ? state.recurring : [];
      const activeInvMonthlyCZK = recurring
        .filter(r => r && r.active !== false && r.group === 'investment')
        .reduce((s, r) => s + _convertToCurrency(Number(r.amount) || 0, r.currency || 'CZK', 'CZK', rates), 0);
      const annualInvCZK = activeInvMonthlyCZK * 12;

      // Inspect portfolio holdings for distributing funds/ETFs and RSUs
      const ibkrObj = state?.assets?.ibkr || {};
      const allHoldings = [];
      Object.keys(ibkrObj).forEach(k => {
        if (Array.isArray(ibkrObj[k])) allHoldings.push(...ibkrObj[k]);
      });
      const hasDistributingHoldings = allHoldings.some(h => {
        const sym = normalizeTicker(h.symbol || h.ticker || '');
        const kb = sym ? ETF_KNOWLEDGE_BASE[sym] : null;
        return (kb && kb.distributionPolicy === 'distributing') ||
          String(h.distributionPolicy || '').toLowerCase() === 'distributing';
      });
      const rsuAssets = [
        ...(Array.isArray(state?.assets?.liquid) ? state.assets.liquid : []),
        ...(Array.isArray(state?.assets?.nonLiquid) ? state.assets.nonLiquid : [])
      ].filter(a => a && (a.isRsu || Boolean(a.rsuType)));
      const hasRsu = rsuAssets.length > 0;

      const opportunities = [];

      if (ctx.countryCode === 'CZ') {
        opportunities.push({
          id: 'tax_cz_timetest',
          title: '3-Year Capital Gains Time-Test (§ 4 ZDP)',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: '0% CGT after 3 years',
          detail: `Securities held for more than 3 years (or total gross annual sales under 100,000 CZK) are 100% exempt from Czech capital gains tax (15%/23%). Rebalance using new monthly cash flow rather than selling holdings under 3 years old.`
        });

        if (hasDistributingHoldings) {
          opportunities.push({
            id: 'tax_cz_acc_etf',
            title: 'Eliminate 15% Dividend Tax Drag with Accumulating UCITS ETFs',
            badge: 'High Impact',
            badgeType: 'warning',
            estimatedSavings: conv(1800, 'CZK'),
            savingsLabel: '0% annual dividend filing',
            detail: `You hold distributing funds or ETFs whose cash dividends trigger annual Czech tax return reporting (15% tax). Routing new capital into accumulating UCITS ETFs (VWCE, VUAA) compounds dividends tax-free until the 3-year time-test.`
          });
        }

        opportunities.push({
          id: 'tax_cz_dps',
          title: 'State Pension Subsidy (DPS) Optimal Threshold',
          badge: 'Subsidy',
          badgeType: 'primary',
          estimatedSavings: conv(4080, 'CZK'),
          savingsLabel: `Up to ${conv(4080, 'CZK')}/yr state match`,
          detail: `Contributing 1,700 CZK/month to a Czech DPS account maximizes the 20% state subsidy (340 CZK/mo = 4,080 CZK/yr free match). Amounts above 1,700 CZK/mo also count toward the shared 48,000 CZK/yr tax deduction cap.`
        });
      } else if (ctx.countryCode === 'SK') {
        opportunities.push({
          id: 'tax_sk_timetest',
          title: '1-Year Regulated Market Time-Test (§ 9 ods. 1 písm. k) ZDP)',
          badge: 'Tax Shield',
          badgeType: 'success',
          estimatedSavings: 0,
          savingsLabel: '0% CGT after 1 year',
          detail: `In Slovakia, ETFs and stocks traded on regulated exchanges held for more than 1 year are completely exempt from income tax (19%/25%) and health levies (15%). Hold brokerage/UCITS positions > 12 months before any rebalancing sale.`
        });
        opportunities.push({
          id: 'tax_sk_acc_etf',
          title: 'Use Accumulating UCITS ETFs to Avoid Dividend Tax',
          badge: 'High Impact',
          badgeType: 'primary',
          estimatedSavings: conv(120, 'EUR'),
          savingsLabel: '0% dividend tax drag',
          detail: `Distributing funds and stocks trigger 7%–15% dividend tax. Accumulating UCITS ETFs (e.g. VWCE, VUAA) reinvest dividends internally and qualify for 0% tax after 1 year.`
        });
        opportunities.push({
          id: 'tax_sk_dds',
          title: '3rd Pillar (DDS) Annual Tax Deduction',
          badge: 'Deduction',
          badgeType: 'primary',
          estimatedSavings: conv(34.2, 'EUR'),
          savingsLabel: `${conv(34.2, 'EUR')}/yr tax relief`,
          detail: `Contributions to supplementary pension savings (III. pilier / DDS) up to €180/yr reduce your Slovak tax base, especially valuable when combined with employer matching.`
        });
      } else if (ctx.countryCode === 'DE') {
        opportunities.push({
          id: 'tax_de_pauschbetrag',
          title: 'Utilize Full Sparer-Pauschbetrag (€1,000 / €2,000)',
          badge: 'Actionable',
          badgeType: 'warning',
          estimatedSavings: conv(264, 'EUR'),
          savingsLabel: `Up to ${conv(264, 'EUR')}/yr saved`,
          detail: `Allocate your €1,000 single (€2,000 married) Freistellungsauftrag across your brokers to shelter capital gains, dividends, and Vorabpauschale from 26.375% Abgeltungsteuer.`
        });
        opportunities.push({
          id: 'tax_de_teilfreistellung',
          title: '30% Equity ETF Teilfreistellung Advantage',
          badge: 'Tax Shield',
          badgeType: 'success',
          estimatedSavings: conv(350, 'EUR'),
          savingsLabel: '30% tax-free gains',
          detail: `Equity ETFs with >51% stock allocation (e.g. VWCE) receive a 30% statutory tax exemption (effective tax ~18.46% instead of 26.375%), outperforming individual stocks and mixed funds on an after-tax basis.`
        });
        opportunities.push({
          id: 'tax_de_rebal',
          title: 'Cash-Flow Rebalancing to Defer Abgeltungsteuer',
          badge: 'Strategy',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: 'Defer 26.375% CGT',
          detail: `Direct your monthly investment contributions (${conv(activeInvMonthlyCZK, 'CZK')}/mo) to underweight buckets rather than selling appreciated holdings.`
        });
      } else if (ctx.countryCode === 'AT') {
        opportunities.push({
          id: 'tax_at_meldefonds',
          title: 'Stick Strictly to OeKB Meldefonds (Reporting ETFs)',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(400, 'EUR'),
          savingsLabel: 'Avoid lump-sum penalty tax',
          detail: `Ensure all ETFs in your portfolio (e.g. VWCE) are registered Meldefonds on my.oekb.at. Non-reporting funds face punitive annual lump-sum KESt taxation (27.5% on 10% of year-end value or 90% of gains).`
        });
        opportunities.push({
          id: 'tax_at_kest',
          title: 'Automatic Loss Offsetting (Verlustausgleich)',
          badge: 'Strategy',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: 'Offset 27.5% KESt',
          detail: `Use an Austrian tax-simple broker (steuereinfach) or declare realized losses in your E1kv filing to offset 27.5% KESt on gains and distributions within the same calendar year.`
        });
      } else if (ctx.countryCode === 'UK') {
        const annualInvGBP = _convertToCurrency(annualInvCZK, 'CZK', 'GBP', rates);
        const isaEligibleGBP = Math.min(20000, Math.max(annualInvGBP, 10000));
        opportunities.push({
          id: 'tax_uk_isa',
          title: 'Maximize £20,000 Stocks & Shares ISA Allowance',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(Math.round(isaEligibleGBP * 0.025), 'GBP'),
          savingsLabel: '0% CGT & 0% Dividend Tax',
          detail: `Shelter up to £20,000/tax year inside a Stocks & Shares ISA. All capital growth and dividends inside an ISA are permanently free of UK Capital Gains Tax and Dividend Tax.`
        });
        opportunities.push({
          id: 'tax_uk_sipp',
          title: 'SIPP / Workplace Pension Income Tax Relief',
          badge: 'Tax Shield',
          badgeType: 'success',
          estimatedSavings: conv(2400, 'GBP'),
          savingsLabel: '20%–45% tax relief',
          detail: `Contributions to a SIPP or salary-sacrifice workplace pension receive 20% basic-rate relief automatically (and 40%–45% for higher/additional-rate taxpayers) up to the £60,000 annual allowance.`
        });
        opportunities.push({
          id: 'tax_uk_cgt',
          title: 'Use £3,000 Annual CGT Allowance (Bed & ISA)',
          badge: 'Actionable',
          badgeType: 'primary',
          estimatedSavings: conv(600, 'GBP'),
          savingsLabel: `Up to ${conv(600, 'GBP')}/yr CGT saved`,
          detail: `Harvest up to £3,000 of gains each tax year from general investment accounts tax-free and move proceeds into your ISA.`
        });
      } else if (ctx.countryCode === 'US') {
        opportunities.push({
          id: 'tax_us_401k',
          title: 'Maximize 401(k) ($23,500) & IRA / Backdoor Roth ($7,000)',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(5600, 'USD'),
          savingsLabel: `Up to ${conv(5600, 'USD')}/yr tax deferral`,
          detail: `Prioritize pre-tax 401(k) contributions to reduce federal/state marginal tax today, plus Roth IRA / Backdoor Roth for tax-free compounding.`
        });
        opportunities.push({
          id: 'tax_us_ltcg',
          title: 'Hold Taxable Positions > 1 Year for Long-Term CGT Rates',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: '0%/15%/20% vs ordinary rate',
          detail: `Avoid short-term capital gains (taxed at ordinary income brackets) by holding ETFs/stocks > 12 months and rebalancing via new monthly inflows.`
        });
        if (hasRsu) {
          opportunities.push({
            id: 'tax_us_rsu',
            title: 'RSU Vesting Tax & Single-Stock Diversification',
            badge: 'Actionable',
            badgeType: 'warning',
            estimatedSavings: 0,
            savingsLabel: '0% extra CGT on immediate vest sale',
            detail: `RSUs are taxed as ordinary income on vest date (your cost basis resets to fair market value). Selling vested shares immediately incurs ~$0 additional capital gains while reducing single-stock risk.`
          });
        }
      } else if (ctx.countryCode === 'CH') {
        opportunities.push({
          id: 'tax_ch_3a',
          title: 'Maximize Pillar 3a Deduction (CHF 7,258/yr)',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(1800, 'CHF'),
          savingsLabel: `~${conv(1800, 'CHF')}/yr tax saved`,
          detail: `Employees with a 2nd pillar pension fund can deduct up to CHF 7,258/yr via low-cost equity Pillar 3a providers (VIAC, Finpension), saving 20%–30% marginal income tax immediately.`
        });
        opportunities.push({
          id: 'tax_ch_cgt',
          title: '0% Private Capital Gains & DA-1 US WHT Reclaim',
          badge: 'Tax Shield',
          badgeType: 'success',
          estimatedSavings: conv(300, 'CHF'),
          savingsLabel: '0% CGT + 15% US WHT reclaim',
          detail: `Private capital gains are tax-free in Switzerland. Consider US-domiciled ETFs (VT/VOO) where the 15% US dividend withholding tax can be reclaimed via form DA-1.`
        });
      } else if (ctx.countryCode === 'PL') {
        opportunities.push({
          id: 'tax_pl_ike_ikze',
          title: 'Maximize IKE & IKZE Tax-Advantaged Accounts',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(2500, 'PLN'),
          savingsLabel: '0% Belka tax + PIT deduction',
          detail: `Use IKZE for immediate PIT income tax deduction (12%–32%) and IKE to eliminate the 19% Belka capital gains tax on long-term ETF growth.`
        });
        opportunities.push({
          id: 'tax_pl_acc',
          title: 'Defer 19% Belka Tax with Accumulating UCITS ETFs',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: '0% annual dividend tax',
          detail: `Accumulating UCITS ETFs (VWCE/VUAA) automatically reinvest dividends without triggering annual 19% PIT-38 tax reporting.`
        });
      } else if (ctx.countryCode === 'NL') {
        opportunities.push({
          id: 'tax_nl_jaarruimte',
          title: 'Utilize Pensioenbeleggen (Jaarruimte) for Box 1 Relief & Box 3 Exemption',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(1850, 'EUR'),
          savingsLabel: '37%–49.5% Box 1 relief + 0% Box 3',
          detail: `Contributing unused Jaarruimte into a blocked pension investment account deducts from Box 1 income tax AND shields those assets from annual Box 3 wealth tax.`
        });
        opportunities.push({
          id: 'tax_nl_box3',
          title: 'Box 3 Wealth Tax & Tegenbewijsregeling Monitoring',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: '€57,000 tax-free threshold',
          detail: `Track actual portfolio returns vs. deemed Box 3 rates each year so you can invoke the actual-return rebuttal if actual returns are lower than the statutory assumed rate.`
        });
      } else if (ctx.countryCode === 'FR') {
        opportunities.push({
          id: 'tax_fr_pea',
          title: 'Prioritize PEA (Plan d\'Épargne en Actions — €150,000 Cap)',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(640, 'EUR'),
          savingsLabel: '17.2% vs 30% PFU Flat Tax',
          detail: `Open and fund a PEA with PEA-eligible MSCI World ETFs. After 5 years, withdrawals are exempt from 12.8% income tax (saving 12.8% on all gains vs. standard CTO 30% PFU).`
        });
        opportunities.push({
          id: 'tax_fr_per',
          title: 'PER (Plan d\'Épargne Retraite) Marginal Bracket Deduction',
          badge: 'Deduction',
          badgeType: 'primary',
          estimatedSavings: conv(900, 'EUR'),
          savingsLabel: '30%–45% marginal tax relief',
          detail: `If in the 30%+ French income tax bracket, PER contributions deduct directly from taxable income up to 10% of professional earnings.`
        });
      } else if (ctx.countryCode === 'IE') {
        opportunities.push({
          id: 'tax_ie_pension',
          title: 'Maximize PRSA / Occupational Pension Tax Relief',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(4000, 'EUR'),
          savingsLabel: '40% marginal relief + 0% exit tax',
          detail: `Pension contributions receive up to 40% income tax relief and compound completely free of Ireland's 41% ETF exit tax and 8-year deemed disposal.`
        });
        opportunities.push({
          id: 'tax_ie_deemed',
          title: 'Manage 8-Year ETF Deemed Disposal (41%) vs. Investment Trusts (33% CGT)',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: conv(420, 'EUR'),
          savingsLabel: '€1,270/yr CGT exemption on trusts/stocks',
          detail: `Irish residents face 41% exit tax every 8 years on UCITS ETFs, whereas UK investment trusts and direct stocks fall under 33% CGT with an annual €1,270 exemption and loss offsetting.`
        });
      } else if (ctx.countryCode === 'ES') {
        opportunities.push({
          id: 'tax_es_traspasos',
          title: 'Use Spanish Index Mutual Funds (Traspasos) for Tax-Free Rebalancing',
          badge: 'High Impact',
          badgeType: 'warning',
          estimatedSavings: conv(500, 'EUR'),
          savingsLabel: '0% CGT on fund switches',
          detail: `Unlike ETFs, Spanish-registered index mutual funds (Fondos de Inversión) allow rebalancing between funds via traspasos with zero capital gains tax until final withdrawal.`
        });
        opportunities.push({
          id: 'tax_es_pension',
          title: 'Plan de Pensiones Annual Deduction (€1,500/yr)',
          badge: 'Deduction',
          badgeType: 'primary',
          estimatedSavings: conv(450, 'EUR'),
          savingsLabel: `Up to ${conv(450, 'EUR')}/yr saved`,
          detail: `Contribute up to €1,500/yr to a low-cost index pension plan (plus employer contributions up to €8,500/yr) to reduce IRPF marginal tax.`
        });
      } else {
        opportunities.push({
          id: 'tax_global_acc',
          title: 'Use Low-Cost Accumulating Broad Index ETFs',
          badge: 'Tax Shield',
          badgeType: 'primary',
          estimatedSavings: 0,
          savingsLabel: 'Minimize dividend & fee drag',
          detail: `Accumulating UCITS ETFs minimize annual taxable distributions and keep total expense ratios near 0.07%–0.22% p.a.`
        });
        opportunities.push({
          id: 'tax_global_dca',
          title: 'Tax-Free Cash-Flow Rebalancing',
          badge: 'Strategy',
          badgeType: 'success',
          estimatedSavings: 0,
          savingsLabel: 'Defer capital gains',
          detail: `Route your ongoing monthly investments (${conv(activeInvMonthlyCZK, 'CZK')}/mo) toward underweight asset classes rather than triggering taxable sales.`
        });
      }

      const totalEstimatedSavings = _round2(opportunities.reduce((s, o) => s + (Number(o.estimatedSavings) || 0), 0));

      return {
        countryCode: ctx.countryCode,
        countryName: ctx.countryLabel,
        regime: ctx.taxRegimeLabel,
        totalEstimatedSavings,
        currency: targetCurrency,
        opportunities
      };
    },

    evaluate(state, options = {}) {
      return evaluate(state, options);
    },

    analyzePortfolioRebalancing(state, options = {}) {
      return analyzePortfolioRebalancing(state, options);
    },

    evaluatePostUpload(importedTransactions, state, options = {}) {
      const safeState = (state && typeof state === 'object') ? Object.assign({}, state) : {};
      if (Array.isArray(importedTransactions) && importedTransactions.length > 0) {
        const existing = Array.isArray(safeState.transactions) ? safeState.transactions : [];
        const existingIds = new Set(
          existing
            .filter(t => t && typeof t === 'object' && t.id != null)
            .map(t => String(t.id))
        );
        const merged = existing.slice();
        for (const tx of importedTransactions) {
          if (tx && typeof tx === 'object' && tx.id != null) {
            const idStr = String(tx.id);
            if (!existingIds.has(idStr)) {
              merged.push(tx);
              existingIds.add(idStr);
            }
          }
        }
        safeState.transactions = merged;
      }
      return evaluate(safeState, options);
    }
  };

  // Dual-environment Universal Module Definition (UMD)
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Advisor = Advisor;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.PFD = globalThis.PFD || {};
    globalThis.PFD.Advisor = Advisor;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Advisor;
  }

})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
