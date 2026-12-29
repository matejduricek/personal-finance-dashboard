/**
 * js/storage.js - Unified LocalStorage Repository & State Manager
 * Part of Personal Finance Dashboard (PFD)
 *
 * Manages atomic state persistence under key 'pfd_public_state_v1'.
 * Offers:
 * - Automatic seed initialization from PFD.SEED
 * - Reactive state change event dispatching ('pfd:state-changed')
 * - Safe fallback memory store when LocalStorage is disabled or unavailable
 * - CRUD operations: addTransactions, updateTransaction, deleteTransaction, bulkDeleteTransactions
 * - Backup & restore: exportJSON, importJSON, resetToDefaults
 */

(function(global) {
  'use strict';

  const STORAGE_KEY = 'pfd_public_state_v1';

  // Memory fallback when LocalStorage is disabled, full, or in Node.js
  const memoryStore = {};
  let _probedStorageRef = null;
  let _probedStorageOk = false;
  let _memoryFallbackActive = false;

  function getRawStorageRef() {
    try {
      const storage = (typeof window !== 'undefined' && window.localStorage) ||
                      (typeof globalThis !== 'undefined' && globalThis.localStorage) ||
                      (typeof localStorage !== 'undefined' && localStorage);
      if (storage && typeof storage.getItem === 'function') {
        return storage;
      }
    } catch (e) {
      // Storage restricted or unavailable
    }
    return null;
  }

  function getLocalStorage(requireWriteProbe = false) {
    const storage = getRawStorageRef();
    if (!storage) {
      _probedStorageRef = null;
      _probedStorageOk = false;
      return null;
    }
    if (storage === _probedStorageRef) {
      return _probedStorageOk ? storage : null;
    }
    if (!requireWriteProbe) {
      // Never write a probe key during read-only getItem calls (prevents QuotaExceededError wipes)
      return storage;
    }
    try {
      const probe = '__pfd_probe__';
      storage.setItem(probe, '1');
      storage.removeItem(probe);
      _probedStorageRef = storage;
      _probedStorageOk = true;
      return storage;
    } catch (e) {
      // Only mark unavailable if not a quota error on a usable storage
      if (e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014)) {
        return storage;
      }
      _probedStorageRef = storage;
      _probedStorageOk = false;
      return null;
    }
  }

  const safeStorage = {
    getItem(key) {
      if (_memoryFallbackActive && Object.prototype.hasOwnProperty.call(memoryStore, key)) {
        return memoryStore[key];
      }
      const storage = getLocalStorage(false);
      if (storage) {
        try {
          return storage.getItem(key);
        } catch (e) {
          return memoryStore[key] || null;
        }
      }
      return memoryStore[key] || null;
    },
    setItem(key, val) {
      const strVal = String(val);
      const storage = getLocalStorage(true);
      if (storage) {
        try {
          storage.setItem(key, strVal);
          _memoryFallbackActive = false;
          delete memoryStore[key];
          return true;
        } catch (e) {
          // Keep memoryStore authoritative when localStorage quota is exceeded so reads stay consistent
          _memoryFallbackActive = true;
          memoryStore[key] = strVal;
          return false;
        }
      }
      _memoryFallbackActive = true;
      memoryStore[key] = strVal;
      return false;
    },
    removeItem(key) {
      delete memoryStore[key];
      const storage = getLocalStorage(false);
      if (storage) {
        try {
          storage.removeItem(key);
          return;
        } catch (e) {
          // Ignore
        }
      }
    },
    clear() {
      _memoryFallbackActive = false;
      for (const k of Object.keys(memoryStore)) delete memoryStore[k];
      const storage = getLocalStorage(false);
      if (storage) {
        try {
          storage.clear();
          return;
        } catch (e) {
          // Ignore
        }
      }
    }
  };

  // In-memory state cache keyed by exact serialized string to avoid redundant JSON.parse + migrateState
  let _cachedRaw = null;
  let _cachedState = null;
  let _stateRevision = 0;

  const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function sanitizeObjectDeep(val, seen = new WeakSet()) {
    if (!val || typeof val !== 'object') return val;
    if (seen.has(val)) return val;
    seen.add(val);
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        val[i] = sanitizeObjectDeep(val[i], seen);
      }
      return val;
    }
    const clean = {};
    for (const k of Object.keys(val)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      clean[k] = sanitizeObjectDeep(val[k], seen);
    }
    return clean;
  }

  function safeAssignOwn(target, source) {
    if (!target || typeof target !== 'object' || !source || typeof source !== 'object') return target;
    for (const k of Object.keys(source)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      target[k] = source[k];
    }
    return target;
  }

  function parsePositiveRate(val) {
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
    const num = Number(val);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  function extractExtraRates(source) {
    const out = {};
    if (!source || typeof source !== 'object') return out;
    for (const k of Object.keys(source)) {
      if (
        DANGEROUS_KEYS.has(k) ||
        k === 'lastUpdated' ||
        k === 'source' ||
        k === 'CZK' ||
        k === 'CZK_EUR' ||
        k === 'CZK_USD' ||
        k === 'CZK_GBP' ||
        k === 'EUR' ||
        k === 'USD' ||
        k === 'GBP' ||
        k === 'GBp'
      ) {
        continue;
      }
      const num = parsePositiveRate(source[k]);
      if (num !== null) {
        out[k] = num;
      }
    }
    return out;
  }

  function createDefaultLearnedPreferences() {
    return {
      suppressedCategories: [],
      categoryToleranceMultipliers: {},
      whitelistedMerchants: [],
      preferredTickers: [],
      acceptedProviders: []
    };
  }

  function ensureAdvisorFeedbackShape(state) {
    let changed = false;
    if (!state.advisorFeedback || typeof state.advisorFeedback !== 'object' || Array.isArray(state.advisorFeedback)) {
      state.advisorFeedback = {
        rejectedIds: [],
        completedIds: [],
        entries: [],
        learnedPreferences: createDefaultLearnedPreferences()
      };
      return true;
    }
    if (!Array.isArray(state.advisorFeedback.rejectedIds)) {
      state.advisorFeedback.rejectedIds = [];
      changed = true;
    }
    if (!Array.isArray(state.advisorFeedback.completedIds)) {
      state.advisorFeedback.completedIds = [];
      changed = true;
    }
    if (!Array.isArray(state.advisorFeedback.entries)) {
      state.advisorFeedback.entries = [];
      changed = true;
    }
    if (
      !state.advisorFeedback.learnedPreferences ||
      typeof state.advisorFeedback.learnedPreferences !== 'object' ||
      Array.isArray(state.advisorFeedback.learnedPreferences)
    ) {
      state.advisorFeedback.learnedPreferences = createDefaultLearnedPreferences();
      changed = true;
    } else {
      const lp = state.advisorFeedback.learnedPreferences;
      if (!Array.isArray(lp.suppressedCategories)) { lp.suppressedCategories = []; changed = true; }
      if (!lp.categoryToleranceMultipliers || typeof lp.categoryToleranceMultipliers !== 'object' || Array.isArray(lp.categoryToleranceMultipliers)) {
        lp.categoryToleranceMultipliers = {};
        changed = true;
      }
      if (!Array.isArray(lp.whitelistedMerchants)) { lp.whitelistedMerchants = []; changed = true; }
      if (!Array.isArray(lp.preferredTickers)) { lp.preferredTickers = []; changed = true; }
      if (!Array.isArray(lp.acceptedProviders)) { lp.acceptedProviders = []; changed = true; }
    }
    return changed;
  }

  function deepClone(obj) {
    if (obj === undefined || obj === null) return obj;
    return JSON.parse(JSON.stringify(obj));
  }

  const Storage = {
    STORAGE_KEY,
    lastChangeScope: 'all',

    getRevision() {
      return _stateRevision;
    },

    invalidateCache() {
      _cachedRaw = null;
      _cachedState = null;
    },

    /**
     * Get seed template from global namespace or module.
     */
    getSeed() {
      if (typeof window !== 'undefined') {
        if (window.PFD && window.PFD.SEED) return window.PFD.SEED;
        if (window.PFD_SEED) return window.PFD_SEED;
      }
      if (typeof globalThis !== 'undefined') {
        if (globalThis.PFD && globalThis.PFD.SEED) return globalThis.PFD.SEED;
        if (globalThis.PFD_SEED) return globalThis.PFD_SEED;
      }
      return null;
    },

    /**
     * Current schema version
     */
    SCHEMA_VERSION: 3,

    /**
     * Idempotently migrate application state to the current schema version.
     * Preserves user-customized transactions, custom categories, recurring budgets,
     * and custom asset values non-destructively.
     * @param {Object} state - State document to migrate
     * @returns {Object} Migrated state document
     */
    migrateState(state, options = {}) {
      if (!state || typeof state !== 'object') return state;
      if (!state.assets || typeof state.assets !== 'object') return state;

      let mutated = false;
      const initialVersion = Number(state.version) || 1;

      // Ensure state.exchangeRates is initialized (preserving all valid currencies from settings.rates)
      if (!state.exchangeRates || typeof state.exchangeRates !== 'object' || Array.isArray(state.exchangeRates)) {
        const seedRates = (state.settings && state.settings.rates) || {};
        const eur = parsePositiveRate(seedRates.EUR) ?? parsePositiveRate(seedRates.CZK_EUR) ?? 25.0;
        const usd = parsePositiveRate(seedRates.USD) ?? parsePositiveRate(seedRates.CZK_USD) ?? 23.0;
        const gbp = parsePositiveRate(seedRates.GBP) ?? parsePositiveRate(seedRates.CZK_GBP) ?? 29.5;
        state.exchangeRates = Object.assign(extractExtraRates(seedRates), {
          EUR: eur,
          USD: usd,
          GBP: gbp,
          CZK: 1.0,
          CZK_EUR: eur,
          CZK_USD: usd,
          CZK_GBP: gbp,
          lastUpdated: new Date().toISOString().slice(0, 10),
          source: 'Default Baseline'
        });
        mutated = true;
      } else {
        if (Object.prototype.hasOwnProperty.call(state.exchangeRates, 'GBp')) {
          delete state.exchangeRates.GBp;
          mutated = true;
        }
        if (!state.exchangeRates.lastUpdated) {
          state.exchangeRates.lastUpdated = new Date().toISOString().slice(0, 10);
          mutated = true;
        }
        if (!state.exchangeRates.source) {
          state.exchangeRates.source = 'Default Baseline';
          mutated = true;
        }
      }
      if (state.settings && state.settings.rates && Object.prototype.hasOwnProperty.call(state.settings.rates, 'GBp')) {
        delete state.settings.rates.GBp;
        mutated = true;
      }

      // Ensure asset category arrays and brokerage container exist
      if (!Array.isArray(state.assets.liquid)) { state.assets.liquid = []; mutated = true; }
      if (!Array.isArray(state.assets.nonLiquid)) { state.assets.nonLiquid = []; mutated = true; }
      if (!Array.isArray(state.assets.deposits)) { state.assets.deposits = []; mutated = true; }
      if (!Array.isArray(state.assets.realEstate)) { state.assets.realEstate = []; mutated = true; }
      if (!state.assets.ibkr || typeof state.assets.ibkr !== 'object' || Array.isArray(state.assets.ibkr)) {
        if (state.ibkrHoldings && typeof state.ibkrHoldings === 'object' && !Array.isArray(state.ibkrHoldings)) {
          state.assets.ibkr = deepClone(state.ibkrHoldings);
        } else {
          state.assets.ibkr = { main: [] };
        }
        mutated = true;
      }

      // Ensure every brokerage holding has a unique persistent id (fixes legacy JSON imports & duplicate tickers)
      const seenHoldingIds = new Set();
      Object.keys(state.assets.ibkr).forEach(accKey => {
        const list = state.assets.ibkr[accKey];
        if (!Array.isArray(list)) {
          state.assets.ibkr[accKey] = [];
          mutated = true;
          return;
        }
        list.forEach((h, idx) => {
          if (!h || typeof h !== 'object') return;
          const sym = String(h.symbol || 'holding').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'holding';
          const rawId = (typeof h.id === 'string' && h.id.trim()) ? h.id.trim() : '';
          if (!rawId || seenHoldingIds.has(rawId.toLowerCase())) {
            let candidate = `holding_${accKey}_${sym}_${idx}`;
            let suffix = 1;
            while (seenHoldingIds.has(candidate.toLowerCase())) {
              candidate = `holding_${accKey}_${sym}_${idx}_${suffix++}`;
            }
            h.id = candidate;
            mutated = true;
          }
          seenHoldingIds.add(String(h.id).toLowerCase());
          // Migrate legacy GBp/GBX pence holdings cleanly into GBP pounds
          const pCurrRaw = typeof h.priceCurrency === 'string' ? h.priceCurrency.trim() : '';
          const cCurrRaw = typeof h.currency === 'string' ? h.currency.trim() : '';
          if (pCurrRaw === 'GBp' || pCurrRaw.toUpperCase() === 'GBX') {
            if (typeof h.lastPrice === 'number' && Number.isFinite(h.lastPrice)) {
              h.lastPrice = Math.round((h.lastPrice / 100.0) * 10000) / 10000;
            }
            if (typeof h.avgPrice === 'number' && Number.isFinite(h.avgPrice)) {
              h.avgPrice = Math.round((h.avgPrice / 100.0) * 10000) / 10000;
            }
            h.priceCurrency = 'GBP';
            mutated = true;
          }
          if (cCurrRaw === 'GBp' || cCurrRaw.toUpperCase() === 'GBX') {
            h.currency = 'GBP';
            mutated = true;
          }
        });
      });

      // Keep top-level legacy mirror state.ibkrHoldings in sync with state.assets.ibkr
      if (state.ibkrHoldings !== state.assets.ibkr) {
        state.ibkrHoldings = state.assets.ibkr;
      }

      // Ensure general asset rows also have persistent ids for Edit/Delete
      ['liquid', 'nonLiquid', 'deposits', 'realEstate'].forEach(cat => {
        const seenAssetIds = new Set();
        state.assets[cat].forEach((a, idx) => {
          if (!a || typeof a !== 'object') return;
          const rawId = (typeof a.id === 'string' && a.id.trim()) ? a.id.trim() : '';
          if (!rawId || seenAssetIds.has(rawId)) {
            let candidate = `asset_${cat}_${idx}`;
            let suffix = 1;
            while (seenAssetIds.has(candidate)) {
              candidate = `asset_${cat}_${idx}_${suffix++}`;
            }
            a.id = candidate;
            mutated = true;
          }
          seenAssetIds.add(a.id);
        });
      });

      // Prune legacy empty IBKR placeholder accounts from previously saved state
      if (state.assets.portfolioMeta && typeof state.assets.portfolioMeta === 'object') {
        Object.keys(state.assets.portfolioMeta).forEach(k => {
          const meta = state.assets.portfolioMeta[k];
          const list = Array.isArray(state.assets.ibkr?.[k]) ? state.assets.ibkr[k] : [];
          if (meta && String(meta.portfolioType || '').toUpperCase() === 'IBKR' && list.length === 0) {
            if (k === 'main') {
              meta.portfolioType = 'Brokerage';
              meta.label = 'Main Portfolio';
            } else {
              delete state.assets.portfolioMeta[k];
              if (state.assets.ibkr) delete state.assets.ibkr[k];
            }
            mutated = true;
          }
        });
      }

      // Ensure RSU assets have standard holding fields initialized
      ['liquid', 'nonLiquid'].forEach(cat => {
        if (!Array.isArray(state.assets[cat])) return;
        state.assets[cat].forEach(a => {
          if (!a || typeof a !== 'object') return;
          if (a.rsuType === 'vested' || a.rsuType === 'unvested' || a.isRsu) {
            if (!a.isRsu) { a.isRsu = true; mutated = true; }
            const defaultType = a.rsuType === 'unvested' || cat === 'nonLiquid' ? 'unvested' : 'vested';
            if (!a.rsuType) { a.rsuType = defaultType; mutated = true; }
            if (!a.account) { a.account = defaultType; mutated = true; }
            if (a.shares === undefined) { a.shares = 0; mutated = true; }
            if (a.lastPrice === undefined) { a.lastPrice = 0; mutated = true; }
            if (!a.priceCurrency) { a.priceCurrency = 'USD'; mutated = true; }
            if (!a.holdingCurrency) { a.holdingCurrency = 'USD'; mutated = true; }
            if (a.dailyPnL === undefined) { a.dailyPnL = 0; mutated = true; }
            if (a.unrealizedPnL === undefined) { a.unrealizedPnL = 0; mutated = true; }
          }
        });
      });

      // Ensure every recurring item has a cadence field (default 'monthly')
      if (Array.isArray(state.recurring)) {
        for (const item of state.recurring) {
          if (item && !item.cadence) {
            item.cadence = 'monthly';
            mutated = true;
          }
        }
      }

      if (!state.categoryRules || typeof state.categoryRules !== 'object') {
        state.categoryRules = {};
        mutated = true;
      }

      if (!state.accountLabels || typeof state.accountLabels !== 'object' || Array.isArray(state.accountLabels)) {
        state.accountLabels = {};
        mutated = true;
      }

      const parser = (global.PFD && global.PFD.Parser) || null;
      if (parser && parser.learnedRules) {
        safeAssignOwn(parser.learnedRules, state.categoryRules);
      }

      // Learn from previously edited transactions first, then upgrade unedited legacy/Other/false-positive Salary categories
      if (Array.isArray(state.transactions) && parser && typeof parser.categorizeTransaction === 'function') {
        for (const t of state.transactions) {
          if (!t || t.isDeleted) continue;
          if (t.isEdited && t.category) {
            parser.learnCategory(t, t.category, state.categoryRules);
          }
        }
        for (const t of state.transactions) {
          if (!t || t.isDeleted || t.isInternal) continue;
          if (!t.isEdited && (t.category === 'Income' || !t.category || t.category === 'Other' || t.category === 'Salary')) {
            const newCat = parser.categorizeTransaction(t, state.categoryRules);
            if (newCat && newCat !== t.category) {
              t.category = newCat;
              if (newCat === 'Internal Transfer') {
                t.isInternal = true;
              }
              if (newCat === 'Investments' && !t.isInternal) {
                t.isInvestmentTransfer = true;
              }
              mutated = true;
            }
          }
        }
      }

      // Auto-detect internal transfers between recognized own accounts
      if (Array.isArray(state.transactions) && parser && typeof parser.syncOwnAccountInternalTransfers === 'function') {
        const ownSync = parser.syncOwnAccountInternalTransfers(state.transactions, state.accountLabels);
        if (ownSync && ownSync.updatedCount > 0) {
          mutated = true;
        }
      }

      // Auto-sync CSV-derived recurring items (Fixed, Variable, Investments, Subscriptions)
      if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
        if (global.PFD.Recurring.syncFromTransactions(state)) {
          mutated = true;
        }
      }

      // Ensure previouslySelectedTickers is initialized
      if (!Array.isArray(state.previouslySelectedTickers)) {
        state.previouslySelectedTickers = ['VWCE', 'VUAA', 'IWDA'];
        mutated = true;
      }

      // Ensure advisorFeedback is initialized for recommendation completion, rejection & learning
      if (ensureAdvisorFeedbackShape(state)) {
        mutated = true;
      }

      if (initialVersion < 3) {
        state.version = 3;
        mutated = true;
      }

      // Synchronize dynamic balances if Assets module is available
      if (global.PFD && global.PFD.Assets && typeof global.PFD.Assets.syncDynamicBalances === 'function') {
        global.PFD.Assets.syncDynamicBalances(state);
      }

      // Persist migrated state back to storage if modified
      if (mutated && options.persist !== false) {
        try {
          const serialized = JSON.stringify(state);
          safeStorage.setItem(STORAGE_KEY, serialized);
          _cachedRaw = serialized;
          _cachedState = state;
        } catch (e) {
          console.warn('Unable to persist migrated state to safeStorage:', e);
        }
      }

      return state;
    },

    /**
     * Get cached exchange rates and lastUpdated metadata.
     * @param {Object} [stateOverride]
     * @returns {Object} Exchange rates dictionary with lastUpdated and source
     */
    getRates(stateOverride = null) {
      const state = stateOverride || this.loadState();
      const settingsRates = (state && state.settings && state.settings.rates) || {};
      const exchangeRates = (state && state.exchangeRates) || {};
      const base = (state && state.exchangeRates) || settingsRates;
      const extra = Object.assign({}, extractExtraRates(settingsRates), extractExtraRates(exchangeRates));
      const eur = parsePositiveRate(base.EUR) ?? parsePositiveRate(base.CZK_EUR) ?? 25.0;
      const usd = parsePositiveRate(base.USD) ?? parsePositiveRate(base.CZK_USD) ?? 23.0;
      const gbp = parsePositiveRate(base.GBP) ?? parsePositiveRate(base.CZK_GBP) ?? 29.5;
      return Object.assign(extra, {
        EUR: eur,
        USD: usd,
        GBP: gbp,
        CZK: 1.0,
        CZK_EUR: eur,
        CZK_USD: usd,
        CZK_GBP: gbp,
        lastUpdated: base.lastUpdated || new Date().toISOString().slice(0, 10),
        source: base.source || 'Default Baseline'
      });
    },

    getExchangeRates(stateOverride = null) {
      return this.getRates(stateOverride);
    },

    /**
     * Update exchange rates in state and persist to LocalStorage.
     * Preserves all valid currencies and rejects non-positive/non-finite inputs.
     * @param {Object} newRates - `{ EUR, USD, GBP, ..., lastUpdated?, source? }`
     * @param {Object} [stateOverride]
     * @returns {Object} Updated exchange rates object
     */
    updateRates(newRates, stateOverride = null) {
      const state = stateOverride || this.loadState();
      const current = this.getRates(state);
      if (!newRates || typeof newRates !== 'object' || Array.isArray(newRates)) {
        return current;
      }

      const eur = parsePositiveRate(newRates.EUR) ?? parsePositiveRate(newRates.CZK_EUR) ?? current.EUR ?? 25.0;
      const usd = parsePositiveRate(newRates.USD) ?? parsePositiveRate(newRates.CZK_USD) ?? current.USD ?? 23.0;
      const newGbp = parsePositiveRate(newRates.GBP) ?? parsePositiveRate(newRates.CZK_GBP);
      const gbp = newGbp ?? current.GBP ?? 29.5;
      const lastUpdated = (typeof newRates.lastUpdated === 'string' && newRates.lastUpdated) || new Date().toISOString().split('T')[0];
      const source = (typeof newRates.source === 'string' && newRates.source) || current.source || 'Manual / Custom';

      const mergedExtra = Object.assign({}, extractExtraRates(current), extractExtraRates(newRates));
      const updated = Object.assign(mergedExtra, {
        EUR: eur,
        USD: usd,
        GBP: gbp,
        CZK: 1.0,
        CZK_EUR: eur,
        CZK_USD: usd,
        CZK_GBP: gbp,
        lastUpdated,
        source
      });

      state.exchangeRates = updated;
      state.settings = state.settings || {};
      const nextSettingsRates = {};
      safeAssignOwn(nextSettingsRates, state.settings.rates);
      safeAssignOwn(nextSettingsRates, updated);
      state.settings.rates = nextSettingsRates;
      this.saveState(state);
      return updated;
    },

    updateExchangeRates(newRates, stateOverride = null) {
      return this.updateRates(newRates, stateOverride);
    },

    /**
     * Load current state from storage, initializing with seed if empty or invalid.
     * Automatically runs idempotent schema migrations.
     * @returns {Object} Application state
     */
    loadState() {
      const raw = safeStorage.getItem(STORAGE_KEY);
      if (raw) {
        if (raw === _cachedRaw && _cachedState) {
          return _cachedState;
        }
        try {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.transactions) && Array.isArray(parsed.recurring)) {
            _cachedRaw = null;
            const migrated = this.migrateState(parsed);
            if (!_cachedRaw) {
              _cachedRaw = raw;
            }
            _cachedState = migrated;
            return migrated;
          }
        } catch (e) {
          console.warn('Corrupted state in localStorage, resetting to seed defaults:', e);
        }
      }

      // Initialize from Seed
      return this.resetToDefaults();
    },

    /**
     * Save application state to storage and notify subscribers.
     * @param {Object} state - Application state
     * @param {Object} [options] - Optional { scope, skipBalanceSync }
     * @returns {Object} Saved state
     */
    saveState(state, options = {}) {
      if (!state || typeof state !== 'object') {
        throw new Error('Invalid state object provided to saveState');
      }

      if (!state.categoryRules || typeof state.categoryRules !== 'object') {
        state.categoryRules = {};
      }
      if (global.PFD && global.PFD.Parser && global.PFD.Parser.learnedRules) {
        safeAssignOwn(state.categoryRules, global.PFD.Parser.learnedRules);
        safeAssignOwn(global.PFD.Parser.learnedRules, state.categoryRules);
      }

      if (!options.skipBalanceSync && global.PFD && global.PFD.Assets && typeof global.PFD.Assets.syncDynamicBalances === 'function') {
        global.PFD.Assets.syncDynamicBalances(state);
      }

      state.lastUpdated = new Date().toISOString();
      _stateRevision += 1;
      const serialized = JSON.stringify(state);
      safeStorage.setItem(STORAGE_KEY, serialized);
      _cachedRaw = serialized;
      _cachedState = state;
      this.lastChangeScope = options.scope || 'all';

      // Notify window listeners if available
      this.dispatchStateChange(state);
      return state;
    },

    /**
     * Dispatch custom DOM event when state changes.
     * @param {Object} state
     */
    dispatchStateChange(state) {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
          const event = new CustomEvent('pfd:state-changed', { detail: state });
          window.dispatchEvent(event);
        } catch (e) {
          // Ignore event construction issues in testing
        }
      }
    },

    /**
     * Reset state to defaults from PFD.SEED.
     * @returns {Object} Fresh default state
     */
    resetToDefaults() {
      const seed = this.getSeed();
      if (!seed) {
        throw new Error('Seed dataset (PFD.SEED) is not loaded or unavailable.');
      }

      if (global.PFD && global.PFD.Parser && typeof global.PFD.Parser.clearLearnedRules === 'function') {
        global.PFD.Parser.clearLearnedRules();
      }

      const freshState = deepClone(seed);
      freshState.categoryRules = {};
      freshState.previouslySelectedTickers = Array.isArray(freshState.previouslySelectedTickers)
        ? freshState.previouslySelectedTickers
        : ['VWCE', 'VUAA', 'IWDA'];
      ensureAdvisorFeedbackShape(freshState);
      freshState.lastUpdated = new Date().toISOString();
      _stateRevision += 1;
      const serialized = JSON.stringify(freshState);
      safeStorage.setItem(STORAGE_KEY, serialized);
      _cachedRaw = serialized;
      _cachedState = freshState;
      this.lastChangeScope = 'all';
      this.dispatchStateChange(freshState);
      return freshState;
    },

    /**
     * Export application state as JSON string and trigger browser file download.
     * @param {Object} [stateOverride] - Optional live state object to export directly
     * @returns {string} Serialized JSON
     */
    exportJSON(stateOverride = null) {
      const state = (stateOverride && typeof stateOverride === 'object') ? stateOverride : this.loadState();
      const jsonStr = JSON.stringify(state, null, 2);

      // In browser, trigger download
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        try {
          const blob = new Blob([jsonStr], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const date = new Date().toISOString().split('T')[0];
          a.href = url;
          a.download = `pfd-backup-${date}.json`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => {
            try { URL.revokeObjectURL(url); } catch (_) {}
          }, 1000);
        } catch (e) {
          console.warn('Unable to trigger automatic download:', e);
        }
      }

      return jsonStr;
    },

    /**
     * Import state from a JSON string.
     * @param {string} jsonString
     * @returns {Object} Restored state
     */
    importJSON(jsonString) {
      if (!jsonString || typeof jsonString !== 'string') {
        throw new Error('Invalid JSON string provided for import');
      }

      let parsed;
      try {
        parsed = JSON.parse(jsonString);
      } catch (e) {
        throw new Error('Malformed JSON backup: ' + e.message);
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Backup data must be an object');
      }
      if (!Array.isArray(parsed.transactions)) {
        throw new Error('Invalid backup schema: missing transactions array');
      }
      if (!Array.isArray(parsed.recurring)) {
        throw new Error('Invalid backup schema: missing recurring array');
      }
      if (!parsed.assets || typeof parsed.assets !== 'object' || Array.isArray(parsed.assets)) {
        throw new Error('Invalid backup schema: missing assets configuration');
      }

      // Strip prototype pollution keys (__proto__, constructor, prototype) recursively
      parsed = sanitizeObjectDeep(parsed);

      // Automatically migrate imported legacy backups (skip redundant persist before saveState)
      const migrated = this.migrateState(parsed, { persist: false });
      migrated.lastUpdated = new Date().toISOString();
      this.saveState(migrated, { scope: 'all' });
      return migrated;
    },

    /**
     * Add new transactions, skipping existing IDs.
     * @param {Array<Object>} newTxs
     * @returns {{ addedCount: number, totalCount: number }}
     */
    addTransactions(newTxs) {
      if (!Array.isArray(newTxs) || newTxs.length === 0) {
        const current = this.loadState();
        return { addedCount: 0, totalCount: current.transactions.length };
      }

      const state = this.loadState();
      state.categoryRules = state.categoryRules || {};
      state.accountLabels = (state.accountLabels && typeof state.accountLabels === 'object' && !Array.isArray(state.accountLabels))
        ? state.accountLabels
        : {};
      const parser = (global.PFD && global.PFD.Parser) || null;
      const existingIds = new Set(state.transactions.filter(t => t && t.id).map(t => t.id));
      let addedCount = 0;

      for (const tx of newTxs) {
        if (!tx || !tx.id) continue;
        if (!existingIds.has(tx.id)) {
          const accKey = String(tx.account || '').trim();
          const savedAcc = accKey && state.accountLabels[accKey];
          if (savedAcc && typeof savedAcc === 'object' && savedAcc.label && (!tx.accountName || tx.accountName === 'Main Checking' || tx.accountName === 'Savings' || tx.accountName === 'Credit Card')) {
            tx.accountName = savedAcc.label;
            if (savedAcc.accountType) tx.accountType = savedAcc.accountType;
          }
          if (parser && !tx.isInternal && !tx.isEdited) {
            const learned = parser.getLearnedCategory(tx, state.categoryRules);
            if (learned) {
              tx.category = learned;
            } else if (!tx.category || tx.category === 'Income' || tx.category === 'Other') {
              tx.category = parser.categorizeTransaction(tx, state.categoryRules);
            }
            if (tx.category === 'Internal Transfer') {
              tx.isInternal = true;
            }
            if (tx.category === 'Investments' && !tx.isInternal) {
              tx.isInvestmentTransfer = true;
            }
          }
          state.transactions.push(tx);
          existingIds.add(tx.id);
          addedCount++;
          if (tx.category === 'Deposit' && !tx.isInternal) {
            this._syncDepositAssetForTransaction(state, tx);
          }
        }
      }

      if (addedCount > 0) {
        if (parser && typeof parser.syncOwnAccountInternalTransfers === 'function') {
          parser.syncOwnAccountInternalTransfers(state.transactions, state.accountLabels);
        }
        if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
          global.PFD.Recurring.syncFromTransactions(state);
        }
        this.saveState(state);
      }

      return {
        addedCount,
        totalCount: state.transactions.length
      };
    },

    /**
     * Keep state.assets.deposits in sync with a transaction categorized as 'Deposit'.
     * - If category === 'Deposit' and !isInternal: upsert linked deposit asset in state.assets.deposits.
     * - Otherwise: remove any previously linked deposit asset for this transaction.
     * @param {Object} state
     * @param {Object} tx
     * @param {string|null} [depositNameOverride]
     * @returns {{ action: string, asset?: Object }}
     */
    _syncDepositAssetForTransaction(state, tx, depositNameOverride = null) {
      if (!state || !tx || !tx.id) return { action: 'noop' };
      state.assets = state.assets || {};
      state.assets.deposits = Array.isArray(state.assets.deposits) ? state.assets.deposits : [];

      const linkedId = `asset_deposit_tx_${tx.id}`;
      const existingIdx = state.assets.deposits.findIndex(
        a => a && (a.sourceTxId === tx.id || a.id === linkedId)
      );

      if (tx.category === 'Deposit' && !tx.isInternal) {
        const existing = existingIdx >= 0 ? state.assets.deposits[existingIdx] : null;
        const resolvedName =
          (depositNameOverride && String(depositNameOverride).trim()) ||
          (tx.depositAssetName && String(tx.depositAssetName).trim()) ||
          (existing && existing.name) ||
          (tx.merchant && String(tx.merchant).trim()) ||
          (tx.description && String(tx.description).trim()) ||
          `Deposit (${tx.displayDate || tx.date || ''})`;

        const rawCurr = String(tx.currency || (state.settings && state.settings.currency) || 'EUR').trim();
        const isGbpPence = rawCurr === 'GBp';
        const curr = isGbpPence ? 'GBP' : rawCurr.toUpperCase();
        const rawAmt = Number(tx.amount);
        const safeAmt = Number.isFinite(rawAmt) ? Math.abs(rawAmt) : 0;
        const val = Math.round((isGbpPence ? safeAmt / 100.0 : safeAmt) * 100) / 100;
        const institution = String(tx.accountName || tx.account || 'Transaction Deposit').trim();
        const note = String(
          tx.notes || tx.description || `Linked from transaction on ${tx.displayDate || tx.date || ''}`
        ).trim();

        const depositAsset = Object.assign({}, existing || {}, {
          id: existing ? existing.id : linkedId,
          sourceTxId: tx.id,
          name: resolvedName,
          value: val,
          baselineValue: val,
          baselineDate: tx.date || new Date().toISOString().slice(0, 10),
          currency: curr,
          institution,
          note
        });

        tx.depositAssetName = resolvedName;

        if (existingIdx >= 0) {
          state.assets.deposits[existingIdx] = depositAsset;
          return { action: 'updated', asset: depositAsset };
        } else {
          state.assets.deposits.push(depositAsset);
          return { action: 'added', asset: depositAsset };
        }
      } else if (existingIdx >= 0) {
        state.assets.deposits.splice(existingIdx, 1);
        delete tx.depositAssetName;
        return { action: 'removed' };
      }

      if (tx.depositAssetName !== undefined && (tx.category !== 'Deposit' || tx.isInternal)) {
        delete tx.depositAssetName;
      }
      return { action: 'noop' };
    },

    /**
     * Update an existing transaction by ID.
     * @param {string} id
     * @param {Object} updates
     * @returns {Object|null} Updated transaction or null if not found
     */
    updateTransaction(id, updates) {
      if (!id || !updates || typeof updates !== 'object') return null;
      const state = this.loadState();
      const tx = state.transactions.find(t => t && t.id === id);
      if (!tx) return null;

      const prevCategory = tx.category;
      this.lastPropagatedCount = 0;

      // Apply updates without allowing tx.id or prototype keys to be overwritten
      const origId = tx.id;
      for (const k of Object.keys(updates)) {
        if (k === 'id' || DANGEROUS_KEYS.has(k)) continue;
        tx[k] = updates[k];
      }
      tx.id = origId;
      tx.isEdited = true;

      // Handle ticker & stockPrice updates
      if (updates.ticker !== undefined || updates.tickerSymbol !== undefined) {
        let rawTicker = updates.ticker !== undefined ? updates.ticker : updates.tickerSymbol;
        if (typeof rawTicker === 'boolean') rawTicker = null;
        const sym = (rawTicker !== null && rawTicker !== undefined && String(rawTicker).trim())
          ? String(rawTicker).trim().toUpperCase()
          : null;
        tx.ticker = sym;
        tx.tickerSymbol = sym;
        if (sym) {
          state.previouslySelectedTickers = Array.isArray(state.previouslySelectedTickers)
            ? state.previouslySelectedTickers
            : [];
          if (!state.previouslySelectedTickers.includes(sym)) {
            state.previouslySelectedTickers.push(sym);
          }
        }
      }

      if (updates.stockPrice !== undefined) {
        let p = null;
        if (updates.stockPrice !== '' && updates.stockPrice !== null && updates.stockPrice !== undefined) {
          const num = typeof updates.stockPrice === 'string'
            ? Number(updates.stockPrice.trim().replace(',', '.'))
            : Number(updates.stockPrice);
          p = !Number.isFinite(num) || num < 0 ? null : num;
        }
        tx.stockPrice = p;
      }

      // Handle category changes, internal transfer flag, and rule learning for future imports
      // (Sibling recategorization is confirmed interactively by the user via bulkApplyCategoryToTransactions)
      if (updates.category !== undefined || updates.isInternal !== undefined) {
        if (updates.category === 'Internal Transfer' || updates.isInternal === true) {
          tx.isInternal = true;
          tx.category = 'Internal Transfer';
        } else if (updates.category) {
          if (tx.isInternal) {
            tx.isInternal = false;
          }
        }

        const effectiveCategory = tx.isInternal ? 'Internal Transfer' : tx.category;
        const parser = global.PFD && global.PFD.Parser;
        if (effectiveCategory && parser && typeof parser.learnCategory === 'function') {
          state.categoryRules = state.categoryRules || {};
          parser.learnCategory(tx, effectiveCategory, state.categoryRules);
        }
      }

      // Sync linked Deposit asset under state.assets.deposits
      this._syncDepositAssetForTransaction(state, tx, updates.depositAssetName);

      // Re-sync auto-derived recurring budget items after categorization/amount edits
      if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
        global.PFD.Recurring.syncFromTransactions(state);
      }

      this.saveState(state);
      return tx;
    },

    /**
     * Apply a chosen category to an explicit list of user-selected transaction IDs.
     * Used after the user confirms similar transactions in the checkbox dialog.
     * @param {Array<string>} ids
     * @param {string} category
     * @returns {number} Number of transactions updated
     */
    bulkApplyCategoryToTransactions(ids, category) {
      if (!Array.isArray(ids) || ids.length === 0 || !category || typeof category !== 'string') {
        return 0;
      }
      const cleanCat = category.trim();
      if (!cleanCat) return 0;

      const state = this.loadState();
      const idSet = new Set(ids.map(String));
      const targetInternal = cleanCat === 'Internal Transfer';
      const parser = global.PFD && global.PFD.Parser;
      state.categoryRules = state.categoryRules || {};
      let updatedCount = 0;

      for (const t of state.transactions) {
        if (!t || t.isDeleted || !idSet.has(String(t.id))) continue;
        const prevCat = t.category;
        t.category = cleanCat;
        t.isInternal = targetInternal;
        t.isInvestmentTransfer = cleanCat === 'Investments'
          ? true
          : (!targetInternal && parser && typeof parser.isInvestmentTransfer === 'function'
              ? parser.isInvestmentTransfer(t)
              : false);
        t.isEdited = true;
        if (parser && typeof parser.learnCategory === 'function') {
          parser.learnCategory(t, cleanCat, state.categoryRules);
        }
        if (cleanCat === 'Deposit' || prevCat === 'Deposit') {
          this._syncDepositAssetForTransaction(state, t);
        }
        updatedCount++;
      }

      if (updatedCount > 0) {
        if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
          global.PFD.Recurring.syncFromTransactions(state);
        }
        this.saveState(state);
      }

      return updatedCount;
    },

    /**
     * Bulk update multiple transactions in a single atomic save.
     * Supports partial updates (only fields present in `updates` are modified).
     * @param {Array<string>} ids
     * @param {Object} updates - Optional subset of { category, isInternal, merchant, notes }
     * @param {{ propagateSimilar?: boolean }} [options]
     * @returns {{ updatedCount: number, propagatedCount: number }}
     */
    bulkUpdateTransactions(ids, updates, options = {}) {
      this.lastPropagatedCount = 0;
      if (!Array.isArray(ids) || ids.length === 0 || !updates || typeof updates !== 'object') {
        return { updatedCount: 0, propagatedCount: 0 };
      }

      const state = this.loadState();
      const idSet = new Set(ids.map(id => String(id)));
      const parser = (global.PFD && global.PFD.Parser) || null;
      const shouldPropagate = options.propagateSimilar !== false;
      const allowedFields = ['merchant', 'notes', 'category', 'isInternal'];
      const hasCategoryChange = updates.category !== undefined || updates.isInternal !== undefined;

      const touchedSources = [];
      let updatedCount = 0;

      for (const tx of state.transactions) {
        if (!tx || !idSet.has(String(tx.id))) continue;
        const prevCategory = tx.category;

        for (const k of allowedFields) {
          if (updates[k] !== undefined && !DANGEROUS_KEYS.has(k)) {
            tx[k] = updates[k];
          }
        }
        tx.isEdited = true;

        if (hasCategoryChange) {
          if (updates.category === 'Internal Transfer' || updates.isInternal === true) {
            tx.isInternal = true;
            tx.category = 'Internal Transfer';
          } else if (updates.isInternal === false) {
            tx.isInternal = false;
            if (updates.category) {
              tx.category = updates.category;
            } else if (tx.category === 'Internal Transfer') {
              tx.category = (parser && typeof parser.categorizeByDefaultRules === 'function')
                ? parser.categorizeByDefaultRules(tx)
                : 'Other';
            }
          } else if (updates.category) {
            if (tx.isInternal) tx.isInternal = false;
          }

          if (parser) {
            const effectiveCat = tx.isInternal ? 'Internal Transfer' : tx.category;
            tx.isInvestmentTransfer = effectiveCat === 'Investments'
              ? true
              : (!tx.isInternal && typeof parser.isInvestmentTransfer === 'function' && parser.isInvestmentTransfer(tx));

            if (effectiveCat) {
              state.categoryRules = state.categoryRules || {};
              if (typeof parser.learnCategory === 'function') {
                parser.learnCategory(tx, effectiveCat, state.categoryRules);
              }
            }
            touchedSources.push({ tx, prevCategory, effectiveCat });
          }
        }

        if (tx.category === 'Deposit' || prevCategory === 'Deposit') {
          this._syncDepositAssetForTransaction(state, tx);
        }
        updatedCount++;
      }

      const propagatedIds = new Set();
      if (updatedCount > 0 && hasCategoryChange && shouldPropagate && parser && typeof parser.applyCategoryToSimilarTransactions === 'function') {
        for (const { tx, prevCategory, effectiveCat } of touchedSources) {
          if (!effectiveCat) continue;
          const siblings = parser.applyCategoryToSimilarTransactions(tx, effectiveCat, state.transactions, prevCategory);
          for (const other of siblings) {
            if (other && other.id !== undefined && other.id !== null && !idSet.has(String(other.id))) {
              propagatedIds.add(String(other.id));
              if (effectiveCat === 'Deposit' || prevCategory === 'Deposit') {
                this._syncDepositAssetForTransaction(state, other);
              }
            }
          }
        }
      }

      this.lastPropagatedCount = propagatedIds.size;

      if (updatedCount > 0) {
        if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
          try {
            global.PFD.Recurring.syncFromTransactions(state);
          } catch (recErr) {
            console.warn('Recurring sync after bulk update skipped:', recErr);
          }
        }
        this.saveState(state);
      }

      return { updatedCount, propagatedCount: propagatedIds.size };
    },

    /**
     * Get list of previously selected tickers for investment transfers.
     * Aggregates from state.previouslySelectedTickers, transactions, and existing IBKR holdings.
     * @param {Object} [stateOverride]
     * @returns {Array<string>} Unique uppercase tickers
     */
    getPreviouslySelectedTickers(stateOverride = null) {
      const state = stateOverride || this.loadState();
      const set = new Set();

      if (Array.isArray(state?.previouslySelectedTickers)) {
        state.previouslySelectedTickers.forEach(sym => {
          if (typeof sym === 'string' && sym.trim()) {
            set.add(sym.trim().toUpperCase());
          }
        });
      }

      if (Array.isArray(state?.transactions)) {
        state.transactions.forEach(t => {
          if (!t || typeof t !== 'object') return;
          const primary = typeof t.ticker === 'string' ? t.ticker.trim() : '';
          const fallback = typeof t.tickerSymbol === 'string' ? t.tickerSymbol.trim() : '';
          const sym = primary || fallback;
          if (sym) {
            set.add(sym.toUpperCase());
          }
        });
      }

      const ibkrMap = state?.assets?.ibkr || {};
      Object.keys(ibkrMap).forEach(acc => {
        if (Array.isArray(ibkrMap[acc])) {
          ibkrMap[acc].forEach(h => {
            if (h && h.symbol && typeof h.symbol === 'string' && h.symbol.trim()) {
              set.add(h.symbol.trim().toUpperCase());
            }
          });
        }
      });

      if (set.size === 0) {
        ['VWCE', 'VUAA', 'IWDA'].forEach(s => set.add(s));
      }

      return Array.from(set);
    },

    /**
     * Add a ticker to previously selected tickers list.
     * @param {string} ticker
     * @param {Object} [stateOverride]
     * @returns {Array<string>}
     */
    addPreviouslySelectedTicker(ticker, stateOverride = null) {
      if (!ticker || typeof ticker !== 'string') return this.getPreviouslySelectedTickers(stateOverride);
      const sym = ticker.trim().toUpperCase();
      if (!sym) return this.getPreviouslySelectedTickers(stateOverride);

      const state = stateOverride || this.loadState();
      state.previouslySelectedTickers = Array.isArray(state.previouslySelectedTickers)
        ? state.previouslySelectedTickers
        : [];

      if (!state.previouslySelectedTickers.includes(sym)) {
        state.previouslySelectedTickers.push(sym);
        if (!stateOverride) {
          this.saveState(state);
        }
      }
      return this.getPreviouslySelectedTickers(state);
    },

    /**
     * Record investment purchase details (ticker symbol and purchase stock price) for a transaction.
     * @param {string} id - Transaction ID
     * @param {{ ticker?: string, stockPrice?: number }} details
     * @returns {Object|null} Updated transaction
     */
    setTransactionInvestmentDetails(id, details = {}) {
      if (!id) return null;
      const updates = {};
      if (details.ticker !== undefined) updates.ticker = details.ticker;
      if (details.tickerSymbol !== undefined) updates.tickerSymbol = details.tickerSymbol;
      const priceVal = details.stockPrice !== undefined
        ? details.stockPrice
        : (details.price !== undefined ? details.price : details.purchasePrice);
      if (priceVal !== undefined) updates.stockPrice = priceVal;
      return this.updateTransaction(id, updates);
    },

    /**
     * Save or update a recognized account's display name and type, propagate the
     * label to all matching transactions, and re-run own-account internal transfer detection.
     * @param {string} accountKey - Raw account identifier (number/IBAN/name)
     * @param {{ label: string, accountType: 'main'|'savings'|'credit'|'custom', mode?: string }} config
     * @returns {{ updatedTxCount: number, internalDetectedCount: number }}
     */
    upsertRecognizedAccount(accountKey, config = {}) {
      const cleanKey = String(accountKey || '').trim();
      if (!cleanKey) return { updatedTxCount: 0, internalDetectedCount: 0 };

      const state = this.loadState();
      state.accountLabels = (state.accountLabels && typeof state.accountLabels === 'object' && !Array.isArray(state.accountLabels))
        ? state.accountLabels
        : {};

      const validTypes = new Set(['main', 'savings', 'credit', 'custom']);
      const rawType = String(config.accountType || 'main').trim().toLowerCase();
      const accountType = validTypes.has(rawType) ? rawType : 'main';
      const defaultName = accountType === 'savings'
        ? 'Savings'
        : (accountType === 'credit' ? 'Credit Card' : (accountType === 'main' ? 'Checking' : cleanKey));
      const label = String(config.label || '').trim() || defaultName;
      const mode = config.mode || (accountType === 'savings' ? 'saving' : (accountType === 'main' && label.toLowerCase() === 'checking' ? 'checking' : 'custom'));

      state.accountLabels[cleanKey] = { mode, label, accountType };

      let updatedTxCount = 0;
      const keyLower = cleanKey.toLowerCase();
      if (Array.isArray(state.transactions)) {
        for (const t of state.transactions) {
          if (!t || t.isDeleted) continue;
          const tAcc = String(t.account || '').trim();
          const tName = String(t.accountName || '').trim();
          const matchesKey = tAcc
            ? tAcc.toLowerCase() === keyLower
            : tName.toLowerCase() === keyLower;
          if (matchesKey) {
            t.accountName = label;
            t.accountType = accountType === 'custom' ? 'main' : accountType;
            updatedTxCount++;
          }
        }
      }

      let internalDetectedCount = 0;
      const parser = global.PFD && global.PFD.Parser;
      if (parser && typeof parser.syncOwnAccountInternalTransfers === 'function') {
        const res = parser.syncOwnAccountInternalTransfers(state.transactions, state.accountLabels);
        internalDetectedCount = (res && res.updatedCount) || 0;
      }

      if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
        global.PFD.Recurring.syncFromTransactions(state);
      }
      if (global.PFD && global.PFD.Assets && typeof global.PFD.Assets.syncDynamicBalances === 'function') {
        global.PFD.Assets.syncDynamicBalances(state);
      }

      this.saveState(state);
      return { updatedTxCount, internalDetectedCount };
    },

    /**
     * Remove a manually registered account from state.accountLabels.
     * @param {string} accountKey
     * @returns {boolean}
     */
    removeRecognizedAccount(accountKey) {
      const cleanKey = String(accountKey || '').trim();
      if (!cleanKey) return false;
      const state = this.loadState();
      if (!state.accountLabels || !Object.prototype.hasOwnProperty.call(state.accountLabels, cleanKey)) {
        return false;
      }
      delete state.accountLabels[cleanKey];
      this.saveState(state);
      return true;
    },

    /**
     * Delete a single transaction by ID.
     * @param {string} id
     * @returns {boolean} True if deleted
     */
    deleteTransaction(id) {
      if (!id) return false;
      const state = this.loadState();
      const initialLen = state.transactions.length;
      state.transactions = state.transactions.filter(t => t && t.id !== id);

      if (state.transactions.length !== initialLen) {
        if (state.assets && Array.isArray(state.assets.deposits)) {
          const linkedId = `asset_deposit_tx_${id}`;
          state.assets.deposits = state.assets.deposits.filter(
            a => !(a && (a.sourceTxId === id || a.id === linkedId))
          );
        }
        if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
          global.PFD.Recurring.syncFromTransactions(state);
        }
        this.saveState(state);
        return true;
      }
      return false;
    },

    /**
     * Bulk delete transactions by an array of IDs.
     * @param {Array<string>} ids
     * @returns {number} Count of deleted items
     */
    bulkDeleteTransactions(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      const idSet = new Set(ids);
      const state = this.loadState();
      const initialLen = state.transactions.length;

      state.transactions = state.transactions.filter(t => t && !idSet.has(t.id));
      const deletedCount = initialLen - state.transactions.length;

      if (deletedCount > 0) {
        if (state.assets && Array.isArray(state.assets.deposits)) {
          state.assets.deposits = state.assets.deposits.filter(
            a => !(a && (idSet.has(a.sourceTxId) || (typeof a.id === 'string' && a.id.startsWith('asset_deposit_tx_') && idSet.has(a.id.slice('asset_deposit_tx_'.length)))))
          );
        }
        if (global.PFD && global.PFD.Recurring && typeof global.PFD.Recurring.syncFromTransactions === 'function') {
          global.PFD.Recurring.syncFromTransactions(state);
        }
        this.saveState(state);
      }
      return deletedCount;
    },

    /**
     * Retrieve advisor feedback and learned preferences from state.
     * @param {Object} [stateOverride]
     * @returns {Object}
     */
    getAdvisorFeedback(stateOverride = null) {
      const state = stateOverride || this.loadState();
      ensureAdvisorFeedbackShape(state);
      return state.advisorFeedback;
    },

    /**
     * Mark an advisor recommendation as Done (completed) and persist in state.
     * @param {Object|string} payload
     * @param {Object} [stateOverride]
     * @returns {Object} Updated advisorFeedback object
     */
    completeAdvisorRecommendation(payload, stateOverride = null) {
      const state = stateOverride || this.loadState();
      const Advisor = (global.PFD && global.PFD.Advisor) || null;
      if (Advisor && typeof Advisor.completeRecommendation === 'function') {
        const updated = Advisor.completeRecommendation(state, payload);
        this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
        return updated;
      }
      const fb = this.getAdvisorFeedback(state);
      const obj = typeof payload === 'string' ? { id: payload } : (payload || {});
      const id = obj.id ? String(obj.id).trim() : '';
      if (id && !fb.completedIds.includes(id)) {
        fb.completedIds.push(id);
      }
      fb.rejectedIds = fb.rejectedIds.filter(rid => rid !== id);
      if (id) {
        fb.entries = fb.entries.filter(e => e && e.id !== id);
        fb.entries.unshift({
          id,
          status: 'completed',
          targetType: obj.targetType || 'spending',
          targetKey: obj.targetKey || '',
          title: obj.title || id,
          reason: 'completed',
          reasonLabel: 'Completed / Implemented',
          comment: obj.comment || '',
          annualSavingsCZK: Number(obj.annualSavingsCZK) || 0,
          createdAt: new Date().toISOString()
        });
      }
      this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
      return fb;
    },

    /**
     * Record user rejection and feedback on an advisor recommendation and update learned preferences.
     * @param {Object} payload
     * @param {Object} [stateOverride]
     * @returns {Object} Updated advisorFeedback object
     */
    saveAdvisorFeedback(payload, stateOverride = null) {
      const state = stateOverride || this.loadState();
      const Advisor = (global.PFD && global.PFD.Advisor) || null;
      if (Advisor && typeof Advisor.recordFeedback === 'function') {
        const updated = Advisor.recordFeedback(state, payload);
        this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
        return updated;
      }
      const fb = this.getAdvisorFeedback(state);
      const id = payload && payload.id ? String(payload.id).trim() : '';
      if (id && !fb.rejectedIds.includes(id)) {
        fb.rejectedIds.push(id);
      }
      fb.completedIds = fb.completedIds.filter(cid => cid !== id);
      if (id) {
        fb.entries = fb.entries.filter(e => e && e.id !== id);
        fb.entries.unshift({
          id,
          status: 'rejected',
          targetType: payload.targetType || 'spending',
          targetKey: payload.targetKey || '',
          title: payload.title || id,
          reason: payload.reason || 'not_relevant',
          comment: payload.comment || '',
          createdAt: new Date().toISOString()
        });
      }
      this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
      return fb;
    },

    /**
     * Restore a previously rejected or completed advisor recommendation and recompute learned preferences.
     * @param {string} id
     * @param {Object} [stateOverride]
     * @returns {Object} Updated advisorFeedback object
     */
    restoreAdvisorRecommendation(id, stateOverride = null) {
      const state = stateOverride || this.loadState();
      const Advisor = (global.PFD && global.PFD.Advisor) || null;
      if (Advisor && typeof Advisor.restoreRecommendation === 'function') {
        const updated = Advisor.restoreRecommendation(state, id);
        this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
        return updated;
      }
      const fb = this.getAdvisorFeedback(state);
      const cleanId = String(id || '').trim();
      fb.rejectedIds = fb.rejectedIds.filter(rid => rid !== cleanId);
      fb.completedIds = fb.completedIds.filter(cid => cid !== cleanId);
      fb.entries = fb.entries.filter(e => e && e.id !== cleanId);
      this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
      return fb;
    },

    /**
     * Clear all advisor feedback and learned preferences.
     * @param {Object} [stateOverride]
     * @returns {Object} Fresh advisorFeedback object
     */
    clearAdvisorFeedback(stateOverride = null) {
      const state = stateOverride || this.loadState();
      const Advisor = (global.PFD && global.PFD.Advisor) || null;
      if (Advisor && typeof Advisor.clearFeedback === 'function') {
        const updated = Advisor.clearFeedback(state);
        this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
        return updated;
      }
      state.advisorFeedback = {
        rejectedIds: [],
        completedIds: [],
        entries: [],
        learnedPreferences: {
          suppressedCategories: [],
          categoryToleranceMultipliers: {},
          whitelistedMerchants: [],
          preferredTickers: [],
          acceptedProviders: []
        }
      };
      this.saveState(state, { scope: 'advisor', skipBalanceSync: true });
      return state.advisorFeedback;
    }
  };

  // Export for browser and Node.js
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Storage = Storage;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
  }
})(typeof window !== 'undefined' ? window : globalThis);
