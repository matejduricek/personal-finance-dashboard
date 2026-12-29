/**
 * js/app.js - Main Application Controller for Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - Initializes state on DOMContentLoaded via PFD.Storage.loadState()
 * - Coordinates primary navigation tabs (Main Dashboard, Advisor & Data Import tabs)
 * - Exposes window.PFD.state and keeps state synchronized across UI mutations
 * - Provides global currency switching (Main <-> Secondary) and Net Worth metric updates
 * - Controls the Secondary Tab Transaction Manager:
 *   - Real-time full-text search across merchant, description, notes, category, account, amount
 *   - Column sorting (date, account, merchant, category, amount)
 *   - Account, Category, and Internal Transfer filtering
 *   - Instant pagination (25, 50, 100, 250, All)
 *   - Multi-select row selection and bulk delete
 *   - Modal dialog for editing transaction fields
 *   - Single transaction deletion
 *   - Drag & drop and file input CSV import with deduplication and feedback notifications
 *   - State backup JSON export/import and factory defaults reset
 */

(function(global) {
  'use strict';

  // Ensure window.PFD namespace exists
  global.PFD = global.PFD || {};

  // Current dashboard version (keep in sync with GitHub release tag) & repository for update checks
  const APP_VERSION = 'v0.1.2-beta';
  const GITHUB_REPO = 'matejduricek/personal-finance-dashboard';
  const VERSION_CACHE_KEY = 'pfd_version_check_cache';
  const VERSION_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
  global.PFD.APP_VERSION = APP_VERSION;
  global.PFD.GITHUB_REPO = GITHUB_REPO;

  /**
   * Compare two SemVer strings (including pre-release tags like v0.1.0-beta.7 vs v0.1.0-beta.10 vs v0.1.0).
   * Returns 1 if a > b, -1 if a < b, 0 if equal.
   */
  function compareVersions(a, b) {
    const parse = (raw) => {
      const clean = String(raw || '').trim().replace(/^v/i, '');
      const [corePart, prePart = ''] = clean.split('-', 2);
      const core = corePart.split('.').map(n => parseInt(n, 10) || 0);
      while (core.length < 3) core.push(0);
      const pre = prePart ? prePart.split('.').map(seg => (/^\d+$/.test(seg) ? parseInt(seg, 10) : seg.toLowerCase())) : [];
      return { core, pre };
    };
    const va = parse(a);
    const vb = parse(b);
    for (let i = 0; i < 3; i++) {
      if (va.core[i] !== vb.core[i]) return va.core[i] > vb.core[i] ? 1 : -1;
    }
    // Stable release (no pre-release) is newer than a pre-release of the same core version
    if (va.pre.length === 0 && vb.pre.length === 0) return 0;
    if (va.pre.length === 0) return 1;
    if (vb.pre.length === 0) return -1;
    const len = Math.max(va.pre.length, vb.pre.length);
    for (let i = 0; i < len; i++) {
      if (va.pre[i] === undefined) return -1;
      if (vb.pre[i] === undefined) return 1;
      const sa = va.pre[i];
      const sb = vb.pre[i];
      if (sa === sb) continue;
      if (typeof sa === 'number' && typeof sb === 'number') return sa > sb ? 1 : -1;
      return String(sa).localeCompare(String(sb)) > 0 ? 1 : -1;
    }
    return 0;
  }
  global.PFD.compareVersions = compareVersions;

  const DEFAULT_CATEGORIES = [
    'Deposit',
    'Dining & Cafes',
    'Food Delivery',
    'Groceries',
    'Health & Wellness',
    'Housing',
    'Interest',
    'Internal Transfer',
    'Investments',
    'Other',
    'Salary',
    'Shopping',
    'Subscriptions',
    'Taxes & Bank Fees',
    'Transfers',
    'Transport & Mobility'
  ];

  // Helper to escape HTML characters
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Helpers to safely escape CSS identifiers and double-quoted attribute selector values
  function escapeCssIdent(str) {
    const s = String(str === null || str === undefined ? '' : str);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(s);
    }
    return s.replace(/([^\w-])/g, '\\$1');
  }

  function escapeCssAttr(str) {
    const s = String(str === null || str === undefined ? '' : str);
    return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\A ').replace(/\r/g, '\\D ').replace(/\f/g, '\\C ');
  }

  // Application controller singleton
  const App = {
    state: null,

    // Transaction table view state
    txView: {
      searchQuery: '',
      accountFilter: 'all',
      categoryFilter: 'all',
      internalFilter: 'all',
      sortColumn: 'date',
      sortDirection: 'desc', // newest first
      currentPage: 1,
      pageSize: 50,
      selectedIds: new Set()
    },

    // Pending confirmation dialog callback and focus restore triggers
    pendingConfirm: null,
    editModalTriggerEl: null,
    editModalTxId: null,
    confirmDialogTriggerEl: null,

    // Recurring management state
    recView: {
      groupFilter: 'all', // 'all' | 'fixed' | 'investment' | 'subscription'
      sortColumn: null,   // 'active' | 'name' | 'group' | 'paidFrom' | 'amount'
      sortDirection: 'desc'
    },
    recModalTriggerEl: null,

    // Asset ledger view state
    assetView: {
      activeTab: 'all', // 'all' | 'liquid' | 'ibkr' | 'nonLiquid' | 'deposits'
      ibkrFilter: 'all', // 'all' | 'main' | 'secondary'
      rsuFilter: 'all', // 'all' | 'vested' | 'unvested'
      sortColumn: null, // 'name' | 'category' | 'institution' | 'originalValue' | 'valueInTargetCurrency' | 'pct'
      sortDirection: 'desc',
      ibkrSortColumn: null, // 'symbol' | 'name' | 'account' | 'shares' | 'lastPrice' | 'costBasis' | 'marketValue' | 'unrealizedPnL'
      ibkrSortDirection: 'desc'
    },
    assetModalTriggerEl: null,
    frwModalTriggerEl: null,

    // Projections view state
    projView: {
      scenario: 'total', // 'total' | 'main' | 'secondary'
      returnRate: 0.07,
      contributionOverride: null
    },

    /**
     * Entrypoint initialized on DOMContentLoaded
     */
    init() {
      if (this._initialized) return;
      this._initialized = true;
      this._activeTab = 'main';
      this._renderedMain = false;
      this._renderedTx = false;
      this._renderedAdvisor = false;
      this._dirtyMain = false;
      this._dirtyTx = false;
      this._dirtyAdvisor = false;
      this._rebalanceMode = 'trades';
      this._rebalanceCustomMonthly = null;
      this._rebalanceLumpSum = 0;
      this._lastVisiblePageTxs = null;

      // 1. Load application state from LocalStorage repository
      this.state = global.PFD.Storage ? global.PFD.Storage.loadState() : null;
      global.PFD.state = this.state;

      // Ensure settings & family contributions exist
      if (this.state && !this.state.settings) {
        this.state.settings = { currency: 'EUR', mainCurrency: 'EUR', secondaryCurrency: 'USD', taxResidence: 'GLOBAL', theme: 'dark' };
      } else if (this.state && this.state.settings) {
        if (!this.state.settings.theme) this.state.settings.theme = 'dark';
        if (!this.state.settings.mainCurrency) this.state.settings.mainCurrency = 'EUR';
        if (!this.state.settings.secondaryCurrency) this.state.settings.secondaryCurrency = this.state.settings.mainCurrency === 'USD' ? 'EUR' : 'USD';
        if (!this.state.settings.currency) this.state.settings.currency = this.state.settings.mainCurrency;
        if (!this.state.settings.taxResidence) this.state.settings.taxResidence = 'GLOBAL';
      }
      if (this.state && !Array.isArray(this.state.familyContributions)) {
        this.state.familyContributions = [];
      }

      // 2. Set up DOM references and event handlers
      this.populateCurrencySelects();
      this.bindNavigation();
      this.bindThemeSwitcher();
      this.bindCurrencySwitcher();
      this.bindCurrencyWizard();
      this.bindTaxResidenceSelector();
      this.bindFxModal();
      this.bindDashboardControls();
      this.bindFamilyContributionControls();
      this.bindAssetControls();
      this.bindAssetModals();
      this.bindProjectionsControls();
      this.bindRecurringControls();
      this.bindRecurringModal();
      this.bindAiRecurringBreakdownModal();
      this.bindCSVImport();
      this.bindCsvAccountWizardModal();
      this.bindRecognizedAccounts();
      this.bindTableControls();
      this.bindEditModal();
      this.bindSimilarTxConfirmModal();
      this.bindBulkEditModal();
      this.bindInvestmentTickerModal();
      this.bindConfirmDialog();
      this.bindAdvisorControls();
      this.bindInvestmentAdvisorTab();
      this.initCollapsibleSections();
      this.bindModalAccessibility();
      this.bindBackupReset();

      // 3. Listen for external state changes (scope-aware to avoid redundant full rebuilds)
      if (typeof window !== 'undefined') {
        window.addEventListener('pfd:state-changed', (e) => {
          if (e.detail) {
            this.state = e.detail;
            global.PFD.state = this.state;
            const scope = (global.PFD.Storage && global.PFD.Storage.lastChangeScope) || 'all';
            if (scope === 'theme') {
              this.applyTheme(this.state?.settings?.theme || 'dark');
              return;
            }
            if (scope === 'rebalance') {
              return;
            }
            // Invalidate cached advisor report on any data/settings mutation
            this.advisorReport = null;
            if (scope === 'advisor') {
              if (this._activeTab === 'advisor') {
                this.renderAdvisorCard();
              } else {
                this._dirtyAdvisor = true;
              }
              return;
            }
            this.applyTheme(this.state?.settings?.theme || 'dark');
            const navBadge = document.getElementById('nav-tx-count');
            if (navBadge && Array.isArray(this.state?.transactions)) {
              navBadge.textContent = this.state.transactions.length.toLocaleString();
            }
            if (this._activeTab === 'main') {
              this.renderDashboardMetrics();
              this._renderedMain = true;
              this._dirtyMain = false;
              this._dirtyTx = true;
              this._dirtyAdvisor = true;
            } else if (this._activeTab === 'advisor') {
              this.renderInvestmentAdvisorTab();
              this._renderedAdvisor = true;
              this._dirtyAdvisor = false;
              this._dirtyMain = true;
              this._dirtyTx = true;
            } else {
              this.renderTable();
              this._renderedTx = true;
              this._dirtyTx = false;
              this._dirtyMain = true;
              this._dirtyAdvisor = true;
            }
          }
        });

        window.addEventListener('hashchange', () => {
          this.handleHashRoute();
        });
      }

      // 4. Initial UI render (single pass for active tab via handleHashRoute)
      this.applyTheme(this.state?.settings?.theme || 'dark');
      this.populateCategoryDropdowns();
      this.renderCurrencyPills();
      const navBadge = document.getElementById('nav-tx-count');
      if (navBadge && Array.isArray(this.state?.transactions)) {
        navBadge.textContent = this.state.transactions.length.toLocaleString();
      }
      this.handleHashRoute();

      // 5. Check daily FX rates, portfolio valuations, and GitHub release version (non-blocking, guarded for offline)
      this.checkDailyRates(false);
      this.checkDailyPortfolioValuations(false);
      this.initVersionChecker();

      // 6. First-Run Setup Wizard (auto-opens on fresh empty state; re-openable from header)
      this.initFirstRunWizard();
    },

    /**
     * Render current dashboard version under the logo and check GitHub for newer releases/tags.
     */
    initVersionChecker() {
      const versionEl = document.getElementById('app-version-label');
      if (versionEl) {
        versionEl.textContent = APP_VERSION;
        versionEl.title = `Current version ${APP_VERSION} — Click to check GitHub for updates`;
        versionEl.addEventListener('click', () => {
          this.checkForUpdates(true);
        });
      }
      this.checkForUpdates(false);
    },

    /**
     * Query GitHub Releases (including pre-releases) and fall back to Tags to see if a newer version exists.
     * Results are cached in localStorage for 6 hours unless forceRefresh is true.
     * @param {boolean} [forceRefresh=false]
     */
    async checkForUpdates(forceRefresh = false) {
      const versionEl = document.getElementById('app-version-label');
      const badgeEl = document.getElementById('app-update-badge');
      const defaultReleasesUrl = `https://github.com/${GITHUB_REPO}/releases`;

      const applyResult = (latestTag, releaseUrl, showToastOnManual = false) => {
        if (!latestTag) return;
        const hasUpdate = compareVersions(latestTag, APP_VERSION) > 0;
        if (badgeEl) {
          if (hasUpdate) {
            badgeEl.textContent = `Update Available (${latestTag})`;
            badgeEl.href = releaseUrl || `${defaultReleasesUrl}/tag/${encodeURIComponent(latestTag)}`;
            badgeEl.title = `New version ${latestTag} is available on GitHub (current: ${APP_VERSION})`;
            badgeEl.classList.remove('hidden');
          } else {
            badgeEl.classList.add('hidden');
          }
        }
        if (versionEl) {
          versionEl.title = hasUpdate
            ? `Current version ${APP_VERSION} · Latest on GitHub: ${latestTag} — Click to re-check`
            : `Up to date (${APP_VERSION}) — Click to re-check GitHub`;
        }
        if (showToastOnManual) {
          if (hasUpdate) {
            this.showToast(`Update available on GitHub: ${latestTag} (you are on ${APP_VERSION}).`, 'info', 6000);
          } else {
            this.showToast(`You are on the latest version (${APP_VERSION}).`, 'success', 3500);
          }
        }
      };

      // Use cached check when within TTL unless user manually clicked to refresh
      if (!forceRefresh) {
        try {
          const rawCache = localStorage.getItem(VERSION_CACHE_KEY);
          if (rawCache) {
            const cached = JSON.parse(rawCache);
            if (cached && cached.latestTag && (Date.now() - Number(cached.checkedAt || 0)) < VERSION_CACHE_TTL_MS) {
              applyResult(cached.latestTag, cached.releaseUrl, false);
              return;
            }
          }
        } catch (_) {}
      }

      if (typeof fetch !== 'function') return;

      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timerId = controller ? setTimeout(() => controller.abort(), 5000) : null;
        const fetchOpts = {
          headers: { Accept: 'application/vnd.github+json' },
          cache: 'no-store',
          signal: controller ? controller.signal : undefined
        };

        let latestTag = null;
        let releaseUrl = defaultReleasesUrl;
        const releaseUrlByTag = Object.create(null);

        // 1. Check Releases (includes pre-releases like v0.1.0-beta.X)
        const relResp = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`, fetchOpts);
        if (relResp && relResp.ok) {
          const releases = await relResp.json();
          if (Array.isArray(releases)) {
            const published = releases.filter(r => r && !r.draft && r.tag_name);
            for (const rel of published) {
              const url = rel.html_url || `${defaultReleasesUrl}/tag/${encodeURIComponent(rel.tag_name)}`;
              releaseUrlByTag[rel.tag_name] = url;
              if (!latestTag || compareVersions(rel.tag_name, latestTag) > 0) {
                latestTag = rel.tag_name;
                releaseUrl = url;
              }
            }
          }
        }

        // 2. Also check Git Tags (handles newly pushed tags before a Release is created, or >10 beta tags)
        const tagResp = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/tags?per_page=30`, fetchOpts);
        if (tagResp && tagResp.ok) {
          const tags = await tagResp.json();
          if (Array.isArray(tags)) {
            for (const t of tags) {
              if (t && t.name && (!latestTag || compareVersions(t.name, latestTag) > 0)) {
                latestTag = t.name;
                releaseUrl = releaseUrlByTag[t.name] || `${defaultReleasesUrl}/tag/${encodeURIComponent(t.name)}`;
              }
            }
          }
        }

        if (timerId) clearTimeout(timerId);

        if (latestTag) {
          try {
            localStorage.setItem(VERSION_CACHE_KEY, JSON.stringify({
              latestTag,
              releaseUrl,
              checkedAt: Date.now()
            }));
          } catch (_) {}
          applyResult(latestTag, releaseUrl, forceRefresh);
        } else if (forceRefresh) {
          this.showToast(`Current version: ${APP_VERSION}. Could not find published releases on GitHub.`, 'info', 4000);
        }
      } catch (_) {
        // Offline or GitHub API unreachable: fail silently unless user manually clicked
        if (forceRefresh) {
          this.showToast(`Unable to reach GitHub right now (current version: ${APP_VERSION}).`, 'warning', 4000);
        }
      }
    },

    /**
     * Bind and optionally auto-open the First-Run Setup Wizard on a fresh empty dashboard
     */
    initFirstRunWizard() {
      const modal = document.getElementById('modal-first-run-wizard');
      if (!modal) return;

      const btnOpen = document.getElementById('btn-open-first-run-wizard');
      const btnClose = document.getElementById('btn-close-frw-modal');
      const btnSkip = document.getElementById('btn-frw-skip');
      const btnBack = document.getElementById('btn-frw-back');
      const btnNext = document.getElementById('btn-frw-next');
      const btnFinish = document.getElementById('btn-frw-finish');
      const selMainCurr = document.getElementById('frw-main-currency');
      const selTheme = document.getElementById('frw-theme');

      this._frwStep = 1;

      const syncCurrLabels = () => {
        const c = (selMainCurr && selMainCurr.value) || 'EUR';
        modal.querySelectorAll('.frw-curr-label').forEach(el => {
          el.textContent = c;
        });
      };

      if (selMainCurr) {
        selMainCurr.addEventListener('change', syncCurrLabels);
      }
      if (selTheme) {
        selTheme.addEventListener('change', () => {
          this.applyTheme(selTheme.value || 'dark');
        });
      }
      if (btnOpen) {
        btnOpen.addEventListener('click', () => this.openFirstRunWizard(btnOpen));
      }
      if (btnClose) {
        btnClose.addEventListener('click', () => this.closeFirstRunWizard(true));
      }
      if (btnSkip) {
        btnSkip.addEventListener('click', () => this.closeFirstRunWizard(true));
      }
      modal.addEventListener('click', (e) => {
        if (e.target === modal) this.closeFirstRunWizard(true);
      });
      if (btnBack) {
        btnBack.addEventListener('click', () => this.setFirstRunStep(Math.max(1, (this._frwStep || 1) - 1)));
      }
      if (btnNext) {
        btnNext.addEventListener('click', () => this.setFirstRunStep(Math.min(4, (this._frwStep || 1) + 1)));
      }
      if (btnFinish) {
        btnFinish.addEventListener('click', () => this.completeFirstRunWizard());
      }

      // Step 2: CSV Upload drop zone & file picker inside wizard
      const frwDropZone = document.getElementById('frw-csv-drop-zone');
      const frwFileInput = document.getElementById('frw-csv-file-input');
      if (frwDropZone && frwFileInput) {
        frwDropZone.addEventListener('click', () => frwFileInput.click());
        frwDropZone.addEventListener('dragover', (e) => {
          e.preventDefault();
          frwDropZone.style.borderColor = 'var(--md-sys-color-primary)';
        });
        frwDropZone.addEventListener('dragleave', () => {
          frwDropZone.style.borderColor = 'var(--border-color)';
        });
        frwDropZone.addEventListener('drop', (e) => {
          e.preventDefault();
          frwDropZone.style.borderColor = 'var(--border-color)';
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            this.handleWizardCSVFiles(e.dataTransfer.files);
          }
        });
        frwFileInput.addEventListener('change', (e) => {
          if (e.target.files && e.target.files.length > 0) {
            this.handleWizardCSVFiles(e.target.files);
            e.target.value = '';
          }
        });
      }

      // Auto-open on first run if onboarding not completed and dashboard has no user data yet
      const st = this.state || {};
      const hasData =
        (Array.isArray(st.transactions) && st.transactions.length > 0) ||
        (Array.isArray(st.recurring) && st.recurring.length > 0) ||
        (Array.isArray(st.assets?.liquid) && st.assets.liquid.length > 0) ||
        (Array.isArray(st.assets?.nonLiquid) && st.assets.nonLiquid.length > 0) ||
        (Array.isArray(st.assets?.realEstate) && st.assets.realEstate.length > 0);

      if (!hasData && !st.settings?.onboardingCompleted) {
        this.openFirstRunWizard();
      }
    },

    openFirstRunWizard(triggerEl = null) {
      const modal = document.getElementById('modal-first-run-wizard');
      if (!modal) return;
      this.frwModalTriggerEl = triggerEl || document.activeElement;
      const st = this.state || {};
      const selMain = document.getElementById('frw-main-currency');
      const selSec = document.getElementById('frw-sec-currency');
      const selTax = document.getElementById('frw-tax-residence');
      const selTheme = document.getElementById('frw-theme');

      if (selMain) selMain.value = st.settings?.mainCurrency || st.settings?.currency || 'EUR';
      if (selSec) selSec.value = st.settings?.secondaryCurrency || (selMain?.value === 'USD' ? 'EUR' : 'USD');
      const initialTax = st.settings?.taxResidence || 'GLOBAL';
      if (selTax) selTax.value = initialTax;
      this.syncCountryCombobox('frw-tax-residence', 'frw-tax-residence-search', initialTax);
      if (selTheme) selTheme.value = st.settings?.theme || 'dark';

      // Clear previous numeric inputs when re-opening wizard to prevent duplicate entries
      ['frw-income', 'frw-housing', 'frw-investing', 'frw-savings', 'frw-investments'].forEach(id => {
        const input = document.getElementById(id);
        if (input) input.value = '';
      });

      const curr = (selMain && selMain.value) || 'EUR';
      modal.querySelectorAll('.frw-curr-label').forEach(el => { el.textContent = curr; });

      const statusEl = document.getElementById('frw-csv-status');
      if (statusEl) {
        statusEl.textContent = '';
        statusEl.classList.add('hidden');
      }

      this.setFirstRunStep(1);
      modal.classList.remove('hidden');
      if (selMain && typeof selMain.focus === 'function') {
        try { selMain.focus(); } catch (_) {}
      }
    },

    async handleWizardCSVFiles(fileList) {
      const files = Array.from(fileList || []);
      if (files.length === 0 || !global.PFD.Parser) return;
      const Parser = global.PFD.Parser;
      const Assets = global.PFD.Assets;
      const statusEl = document.getElementById('frw-csv-status');

      let totalHoldingsUpserted = 0;
      const fileNames = [];
      const pendingTxs = [];
      const pendingExisting = Array.isArray(this.state?.transactions) ? this.state.transactions.slice() : [];
      let totalDuplicates = 0;
      let totalInternal = 0;

      for (const file of files) {
        try {
          const text = await file.text();
          fileNames.push(file.name);
          const csvType = typeof Parser.detectCSVType === 'function' ? Parser.detectCSVType(text, file.name) : 'bank';

          if (csvType === 'portfolio' && typeof Parser.parsePortfolioCSV === 'function' && Assets && typeof Assets.upsertPortfolioHoldings === 'function') {
            const parsed = Parser.parsePortfolioCSV(text, file.name);
            const holdings = Array.isArray(parsed) ? parsed : (parsed?.holdings || []);
            if (holdings.length > 0) {
              const res = Assets.upsertPortfolioHoldings(holdings, this.state);
              totalHoldingsUpserted += (res.addedCount || 0) + (res.updatedCount || 0);
            }
          } else if (typeof Parser.parseCSV === 'function') {
            const parsed = Parser.parseCSV(text, file.name, pendingExisting, this.state?.categoryRules);
            const txs = Array.isArray(parsed) ? parsed : (parsed?.transactions || []);
            if (parsed && !Array.isArray(parsed)) {
              totalDuplicates += parsed.duplicatesCount || 0;
              totalInternal += parsed.internalCount || 0;
            }
            if (txs.length > 0) {
              txs.forEach(t => {
                pendingTxs.push(t);
                pendingExisting.push(t);
              });
            }
          }
        } catch (err) {
          // Non-blocking error containment
        }
      }

      const detectedAccounts = (pendingTxs.length > 0 && typeof Parser.extractIdentifiableAccounts === 'function')
        ? Parser.extractIdentifiableAccounts(pendingTxs, this.state?.accountLabels)
        : [];

      if (detectedAccounts.length > 1) {
        this.openCsvAccountWizard({
          accounts: detectedAccounts,
          transactions: pendingTxs,
          fileNames,
          totalDuplicates,
          totalInternal,
          totalHoldingsUpserted,
          source: 'wizard'
        });
        return;
      }

      this.commitParsedCSVBatch({
        transactions: pendingTxs,
        fileNames,
        totalDuplicates,
        totalInternal,
        totalHoldingsUpserted,
        source: 'wizard',
        statusEl
      });
    },

    setFirstRunStep(step) {
      const modal = document.getElementById('modal-first-run-wizard');
      if (!modal) return;
      this._frwStep = step;

      [1, 2, 3, 4].forEach(n => {
        const pane = document.getElementById(`frw-step-${n}`);
        if (pane) pane.classList.toggle('hidden', n !== step);
        const pill = modal.querySelector(`[data-frw-pill="${n}"]`);
        if (pill) {
          if (n === step) {
            pill.style.background = 'var(--md-sys-color-primary-container)';
            pill.style.color = 'var(--md-sys-color-on-primary-container)';
            pill.style.borderColor = 'var(--md-sys-color-primary)';
          } else if (n < step) {
            pill.style.background = 'rgba(16,185,129,0.14)';
            pill.style.color = '#10b981';
            pill.style.borderColor = 'rgba(16,185,129,0.35)';
          } else {
            pill.style.background = 'var(--bg-surface-elevated)';
            pill.style.color = 'var(--text-muted)';
            pill.style.borderColor = 'var(--border-color)';
          }
        }
      });

      const btnBack = document.getElementById('btn-frw-back');
      const btnNext = document.getElementById('btn-frw-next');
      const btnFinish = document.getElementById('btn-frw-finish');
      if (btnBack) btnBack.classList.toggle('hidden', step <= 1);
      if (btnNext) btnNext.classList.toggle('hidden', step >= 4);
      if (btnFinish) btnFinish.classList.toggle('hidden', step < 4);
    },

    closeFirstRunWizard(markCompleted = true) {
      const modal = document.getElementById('modal-first-run-wizard');
      if (modal) modal.classList.add('hidden');
      // Revert any unsaved live theme preview back to persisted settings.theme
      this.applyTheme(this.state?.settings?.theme || 'dark');
      if (markCompleted && this.state) {
        this.state.settings = this.state.settings || {};
        this.state.settings.onboardingCompleted = true;
        if (global.PFD.Storage) {
          global.PFD.Storage.saveState(this.state);
        }
      }
      const trigger = this.frwModalTriggerEl;
      this.frwModalTriggerEl = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        try { trigger.focus(); } catch (_) {}
      }
    },

    completeFirstRunWizard() {
      if (!this.state) return;
      this.state.settings = this.state.settings || {};
      this.state.budgetBaseline = this.state.budgetBaseline || {};
      this.state.recurring = Array.isArray(this.state.recurring) ? this.state.recurring : [];
      this.state.assets = this.state.assets || { liquid: [], nonLiquid: [], deposits: [], realEstate: [], ibkr: { main: [] } };
      this.state.assets.liquid = Array.isArray(this.state.assets.liquid) ? this.state.assets.liquid : [];

      const mainCurr = document.getElementById('frw-main-currency')?.value || 'EUR';
      const secCurr = document.getElementById('frw-sec-currency')?.value || (mainCurr === 'USD' ? 'EUR' : 'USD');
      const taxRes = document.getElementById('frw-tax-residence')?.value || 'GLOBAL';
      const theme = document.getElementById('frw-theme')?.value || 'dark';

      this.state.settings.currency = mainCurr;
      this.state.settings.mainCurrency = mainCurr;
      this.state.settings.secondaryCurrency = secCurr;
      this.state.settings.taxResidence = taxRes;
      this.state.settings.theme = theme;
      this.state.settings.onboardingCompleted = true;

      const Models = global.PFD.Models;
      const rates = this.state.exchangeRates || null;
      const toCzk = (val) => (mainCurr !== 'CZK' && Models && typeof Models.convertCurrency === 'function')
        ? Models.convertCurrency(val, mainCurr, 'CZK', rates)
        : val;

      const income = Math.max(0, Number(document.getElementById('frw-income')?.value) || 0);
      const housing = Math.max(0, Number(document.getElementById('frw-housing')?.value) || 0);
      const investing = Math.max(0, Number(document.getElementById('frw-investing')?.value) || 0);
      const savings = Math.max(0, Number(document.getElementById('frw-savings')?.value) || 0);
      const investments = Math.max(0, Number(document.getElementById('frw-investments')?.value) || 0);

      if (income > 0) {
        this.state.budgetBaseline.takeHomePay = Math.round(toCzk(income) * 100) / 100;
      }
      if (housing > 0) {
        this.state.recurring.push({
          id: `rec_wizard_housing_${Date.now()}`,
          name: 'Housing (Rent / Mortgage)',
          group: 'fixed',
          amount: housing,
          currency: mainCurr,
          paidFrom: 'main',
          active: true,
          cadence: 'monthly',
          notes: 'Added via Setup Wizard'
        });
      }
      if (investing > 0) {
        this.state.recurring.push({
          id: `rec_wizard_investing_${Date.now() + 1}`,
          name: 'Monthly Investing',
          group: 'investment',
          amount: investing,
          currency: mainCurr,
          paidFrom: 'main',
          active: true,
          cadence: 'monthly',
          notes: 'Added via Setup Wizard'
        });
      }
      if (savings > 0) {
        this.state.assets.liquid.push({
          id: `asset_wizard_savings_${Date.now()}`,
          name: 'Cash & Savings',
          category: 'liquid',
          value: savings,
          currency: mainCurr,
          institution: 'Bank',
          note: 'Added via Setup Wizard'
        });
      }
      if (investments > 0) {
        this.state.assets.liquid.push({
          id: `asset_wizard_investments_${Date.now() + 1}`,
          name: 'Investment Portfolio',
          category: 'liquid',
          value: investments,
          currency: mainCurr,
          institution: 'Brokerage',
          note: 'Added via Setup Wizard'
        });
      }

      const taxSel = document.getElementById('tax-residence-select');
      if (taxSel) taxSel.value = taxRes;
      this.syncCountryCombobox('tax-residence-select', 'tax-residence-search', taxRes);
      this.applyTheme(theme);
      this.renderCurrencyPills();
      this.renderFxIndicator();

      const modal = document.getElementById('modal-first-run-wizard');
      if (modal) modal.classList.add('hidden');

      if (global.PFD.Storage) {
        global.PFD.Storage.saveState(this.state);
      } else {
        this.renderDashboardMetrics();
      }
      this.showToast('Dashboard configured! You can edit any value or import CSVs anytime.', 'success', 3500);
    },

    /**
     * Check and update daily valuations across ALL investment portfolio holdings (brokerage, custom portfolios, RSU Vested & Unvested)
     */
    async checkDailyPortfolioValuations(force = false, options = {}) {
      if (!this.state || !global.PFD.Assets) return null;
      const fn = typeof global.PFD.Assets.refreshDailyPortfolioValuations === 'function'
        ? global.PFD.Assets.refreshDailyPortfolioValuations.bind(global.PFD.Assets)
        : (typeof global.PFD.Assets.refreshDailyRsuValuations === 'function'
          ? global.PFD.Assets.refreshDailyRsuValuations.bind(global.PFD.Assets)
          : null);
      if (!fn) return null;
      const res = await fn(this.state, Object.assign({ force }, options));
      if (res && res.updated) {
        this.renderFxIndicator();
        this.renderDashboardMetrics();
        if (force) {
          const cnt = res.updatedCount || (res.updatedAssets ? res.updatedAssets.length : 0);
          this.showToast(`Daily valuation updated across ${cnt} portfolio holding${cnt === 1 ? '' : 's'} (${res.date})`, 'success', 2600);
        }
      }
      return res;
    },

    /**
     * Backward-compatible alias for checkDailyPortfolioValuations
     */
    async checkDailyRsuValuations(force = false, options = {}) {
      return this.checkDailyPortfolioValuations(force, options);
    },

    /**
     * Check and optionally fetch daily exchange rates
     */
    async checkDailyRates(force = false) {
      if (!this.state || !global.PFD.Models) return null;
      const todayIso = new Date().toISOString().slice(0, 10);
      const currentRates = this.state.exchangeRates || {};

      if (!force && currentRates.lastUpdated === todayIso) {
        this.renderFxIndicator();
        return currentRates;
      }

      const freshRes = await global.PFD.Models.fetchDailyRates({ force, currentRates });
      const ratesPayload = (freshRes && freshRes.rates && typeof freshRes.rates === 'object') ? freshRes.rates : freshRes;
      if (ratesPayload && global.PFD.Storage) {
        global.PFD.Storage.updateRates(ratesPayload, this.state);
        this.renderFxIndicator();
        this.renderDashboardMetrics();
        this.renderTable();
        if (force) {
          this.showToast(`Exchange rates updated (${ratesPayload.lastUpdated || todayIso})`, 'success', 2500);
        }
        return this.state.exchangeRates;
      }
      this.renderFxIndicator();
      return currentRates;
    },

    renderFxIndicator() {
      const summaryEl = document.getElementById('fx-rates-summary');
      const dotEl = document.getElementById('fx-status-dot');
      if (!summaryEl || !this.state) return;

      const Models = global.PFD.Models;
      const rates = Models ? Models.getRates(this.state.exchangeRates) : (this.state.exchangeRates || { EUR: 25.0, USD: 23.0, GBP: 29.5 });
      const mainCurr = (this.state?.settings?.mainCurrency || this.state?.settings?.currency || 'EUR').toUpperCase();
      const secCurr = (this.state?.settings?.secondaryCurrency || (mainCurr === 'USD' ? 'EUR' : 'USD')).toUpperCase();

      if (mainCurr === secCurr) {
        summaryEl.textContent = mainCurr;
      } else {
        const pairRate = Models && typeof Models.convertCurrency === 'function'
          ? Models.convertCurrency(1, mainCurr, secCurr, rates)
          : ((Number(rates[mainCurr]) || 1) / (Number(rates[secCurr]) || 1));
        const formatted = pairRate >= 10 ? pairRate.toFixed(2) : pairRate.toFixed(4);
        summaryEl.textContent = `1 ${mainCurr} = ${formatted} ${secCurr}`;
      }

      if (dotEl) {
        const src = String(this.state?.exchangeRates?.source || '').toLowerCase();
        const isLive = src.includes('frankfurter') || src.includes('ecb') || src === 'manual';
        dotEl.style.background = isLive ? '#10b981' : '#38bdf8';
      }
    },

    bindFxModal() {
      const modal = document.getElementById('modal-fx');
      const btnClose = document.getElementById('btn-close-fx-modal');
      const btnCancel = document.getElementById('btn-cancel-fx-modal');
      const btnRefresh = document.getElementById('btn-refresh-fx');
      const btnReset = document.getElementById('btn-reset-fx');
      const form = document.getElementById('form-fx');

      if (btnClose) btnClose.addEventListener('click', () => this.closeFxModal());
      if (btnCancel) btnCancel.addEventListener('click', () => this.closeFxModal());
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeFxModal();
        });
      }

      if (btnRefresh) {
        btnRefresh.addEventListener('click', async () => {
          const updated = await this.checkDailyRates(true);
          if (updated) {
            this.populateFxModalInputs();
          } else {
            this.showToast('Using cached/offline exchange rates', 'info', 2500);
          }
        });
      }

      if (btnReset) {
        btnReset.addEventListener('click', () => {
          if (global.PFD.Models && global.PFD.Storage) {
            const def = global.PFD.Models.DEFAULT_EXCHANGE_RATES;
            global.PFD.Storage.updateRates({
              EUR: def.EUR,
              USD: def.USD,
              GBP: def.GBP,
              lastUpdated: new Date().toISOString().slice(0, 10),
              source: 'seed-default'
            }, this.state);
            this.populateFxModalInputs();
            this.renderDashboardMetrics();
            this.renderTable();
            this.showToast('Reset exchange rates to defaults', 'info', 2000);
          }
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const eur = parseFloat(document.getElementById('fx-input-eur').value);
          const usd = parseFloat(document.getElementById('fx-input-usd').value);
          const gbp = parseFloat(document.getElementById('fx-input-gbp').value);
          if (!(eur > 0 && usd > 0 && gbp > 0)) {
            this.showToast('Please enter positive exchange rates', 'danger', 2500);
            return;
          }
          if (global.PFD.Storage) {
            const todayIso = new Date().toISOString().slice(0, 10);
            global.PFD.Storage.updateRates({
              EUR: Number(eur.toFixed(4)),
              USD: Number(usd.toFixed(4)),
              GBP: Number(gbp.toFixed(4)),
              lastUpdated: todayIso,
              source: 'manual'
            }, this.state);
            this.closeFxModal();
            this.renderDashboardMetrics();
            this.renderTable();
            this.showToast('Saved custom exchange rates', 'success', 2000);
          }
        });
      }
    },

    populateFxModalInputs() {
      const rates = (global.PFD.Models && typeof global.PFD.Models.getRates === 'function')
        ? global.PFD.Models.getRates(this.state?.exchangeRates)
        : (this.state?.exchangeRates || { EUR: 25.0, USD: 23.0, GBP: 29.5 });
      const eurInput = document.getElementById('fx-input-eur');
      const usdInput = document.getElementById('fx-input-usd');
      const gbpInput = document.getElementById('fx-input-gbp');
      const lastUpdEl = document.getElementById('fx-last-updated');

      if (eurInput) eurInput.value = Number(rates.EUR || 25.0).toFixed(4);
      if (usdInput) usdInput.value = Number(rates.USD || 23.0).toFixed(4);
      if (gbpInput) gbpInput.value = Number(rates.GBP || 29.5).toFixed(4);
      if (lastUpdEl) {
        lastUpdEl.textContent = `Last updated: ${rates.lastUpdated || new Date().toISOString().slice(0, 10)} (${rates.source || 'default'})`;
      }
    },

    openFxModal(triggerEl = null) {
      this.fxModalTriggerEl = triggerEl || document.activeElement;
      this.populateFxModalInputs();
      const modal = document.getElementById('modal-fx');
      if (modal) modal.classList.remove('hidden');
      const eurInput = document.getElementById('fx-input-eur');
      if (eurInput) eurInput.focus();
    },

    closeFxModal() {
      const modal = document.getElementById('modal-fx');
      if (modal) modal.classList.add('hidden');
      if (this.fxModalTriggerEl && typeof this.fxModalTriggerEl.focus === 'function') {
        try { this.fxModalTriggerEl.focus(); } catch (_) {}
      }
      this.fxModalTriggerEl = null;
    },

    /**
     * Primary Navigation Tabs (Main active by default; Data Import & Investment Advisor secondary)
     */
    bindNavigation() {
      const btnMain = document.getElementById('btn-tab-main');
      const btnTx = document.getElementById('btn-tab-transactions');
      const btnAdv = document.getElementById('btn-tab-advisor');

      if (btnMain) {
        btnMain.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab('main');
        });
      }

      if (btnTx) {
        btnTx.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab('transactions');
        });
      }

      if (btnAdv) {
        btnAdv.addEventListener('click', (e) => {
          e.preventDefault();
          this.switchTab('advisor');
        });
      }
    },

    switchTab(tabName) {
      const btnMain = document.getElementById('btn-tab-main');
      const btnTx = document.getElementById('btn-tab-transactions');
      const btnAdv = document.getElementById('btn-tab-advisor');
      const viewMain = document.getElementById('view-main');
      const viewTx = document.getElementById('view-transactions');
      const viewAdv = document.getElementById('view-advisor');

      const setTabState = (btn, view, isActive) => {
        if (btn) {
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
        if (view) {
          view.classList.toggle('hidden', !isActive);
          view.style.display = isActive ? 'block' : 'none';
        }
      };

      if (tabName === 'transactions') {
        this._activeTab = 'transactions';
        setTabState(btnMain, viewMain, false);
        setTabState(btnTx, viewTx, true);
        setTabState(btnAdv, viewAdv, false);
        if (window.location.hash !== '#transactions') {
          history.replaceState(null, '', '#transactions');
        }
        if (!this._renderedTx || this._dirtyTx) {
          this.renderTable();
          this._renderedTx = true;
          this._dirtyTx = false;
        }
      } else if (tabName === 'advisor') {
        this._activeTab = 'advisor';
        setTabState(btnMain, viewMain, false);
        setTabState(btnTx, viewTx, false);
        setTabState(btnAdv, viewAdv, true);
        if (window.location.hash !== '#advisor') {
          history.replaceState(null, '', '#advisor');
        }
        if (!this._renderedAdvisor || this._dirtyAdvisor) {
          this.renderInvestmentAdvisorTab();
          this._renderedAdvisor = true;
          this._dirtyAdvisor = false;
        }
      } else {
        this._activeTab = 'main';
        setTabState(btnMain, viewMain, true);
        setTabState(btnTx, viewTx, false);
        setTabState(btnAdv, viewAdv, false);
        if (window.location.hash === '#transactions' || window.location.hash === '#advisor') {
          history.replaceState(null, '', '#main');
        }
        if (!this._renderedMain || this._dirtyMain) {
          this.renderDashboardMetrics();
          this._renderedMain = true;
          this._dirtyMain = false;
        }
      }
    },

    handleHashRoute() {
      if (window.location.hash === '#transactions') {
        this.switchTab('transactions');
      } else if (window.location.hash === '#advisor') {
        this.switchTab('advisor');
      } else {
        this.switchTab('main');
      }
    },

    /**
     * Theme Switcher (Dark <-> Light UI)
     */
    bindThemeSwitcher() {
      const btnToggle = document.getElementById('btn-theme-toggle');
      if (btnToggle) {
        btnToggle.addEventListener('click', () => {
          this.toggleTheme();
        });
      }
    },

    toggleTheme() {
      const currentTheme = this.state?.settings?.theme || 'dark';
      const nextTheme = currentTheme === 'light' ? 'dark' : 'light';
      this.setTheme(nextTheme);
    },

    setTheme(theme) {
      const normalized = theme === 'light' ? 'light' : 'dark';
      if (this.state) {
        if (!this.state.settings) this.state.settings = {};
        this.state.settings.theme = normalized;
        if (global.PFD.Storage) {
          global.PFD.Storage.saveState(this.state, { scope: 'theme', skipBalanceSync: true });
        }
        global.PFD.state = this.state;
      }
      this.applyTheme(normalized);
      this.showToast(`Switched UI theme to ${normalized === 'light' ? 'Light' : 'Dark'} mode`, 'info', 2000);
    },

    applyTheme(theme) {
      const normalized = theme === 'light' ? 'light' : 'dark';
      if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-theme', normalized);
        if (document.body) {
          document.body.setAttribute('data-theme', normalized);
          document.body.classList.toggle('theme-light', normalized === 'light');
        }
      }
      this.renderThemePills(normalized);
    },

    renderThemePills(themeOverride) {
      const activeTheme = themeOverride || this.state?.settings?.theme || 'dark';
      const darkPill = document.getElementById('theme-dark');
      const lightPill = document.getElementById('theme-light');
      const btnToggle = document.getElementById('btn-theme-toggle');

      if (darkPill && lightPill) {
        if (activeTheme === 'light') {
          lightPill.classList.add('active');
          darkPill.classList.remove('active');
        } else {
          darkPill.classList.add('active');
          lightPill.classList.remove('active');
        }
      }
      if (btnToggle) {
        btnToggle.setAttribute('aria-checked', activeTheme === 'light' ? 'true' : 'false');
      }
    },

    /**
     * Currency Switcher (Main <-> Secondary)
     */
    bindCurrencySwitcher() {
      const btnToggle = document.getElementById('btn-currency-toggle');
      if (btnToggle) {
        btnToggle.addEventListener('click', () => {
          const mainCurr = this.state?.settings?.mainCurrency || 'EUR';
          const secCurr = this.state?.settings?.secondaryCurrency || (mainCurr === 'USD' ? 'EUR' : 'USD');
          const currentCurr = this.state?.settings?.currency || mainCurr;
          const nextCurr = currentCurr === mainCurr ? secCurr : mainCurr;
          this.setCurrency(nextCurr);
        });
      }
    },

    setCurrency(curr) {
      if (!this.state) return;
      if (!this.state.settings) this.state.settings = {};
      const prevCurr = this.state.settings.currency || this.state.settings.mainCurrency || 'EUR';
      this.state.settings.currency = curr;
      this.advisorReport = null;
      this._rebalanceCustomMonthly = null;

      if (prevCurr !== curr) {
        const Models = global.PFD.Models;
        const rates = this.state.exchangeRates || null;
        if (this.projView && typeof this.projView.contributionOverride === 'number' && Number.isFinite(this.projView.contributionOverride)) {
          if (Models && typeof Models.convertCurrency === 'function') {
            this.projView.contributionOverride = Math.round(Models.convertCurrency(this.projView.contributionOverride, prevCurr, curr, rates) * 100) / 100;
          } else {
            this.projView.contributionOverride = null;
          }
        }
        if (typeof this._rebalanceLumpSum === 'number' && this._rebalanceLumpSum > 0) {
          if (Models && typeof Models.convertCurrency === 'function') {
            this._rebalanceLumpSum = Math.round(Models.convertCurrency(this._rebalanceLumpSum, prevCurr, curr, rates));
          } else {
            this._rebalanceLumpSum = 0;
          }
        }
      }

      this.renderCurrencyPills();

      if (global.PFD.Storage) {
        // Storage.saveState dispatches pfd:state-changed which re-renders the active tab and marks hidden tabs dirty
        global.PFD.Storage.saveState(this.state);
      } else {
        global.PFD.state = this.state;
        if (this._activeTab === 'main') this.renderDashboardMetrics();
        else if (this._activeTab === 'advisor') this.renderInvestmentAdvisorTab();
        else this.renderTable();
      }
      global.PFD.state = this.state;
      this.showToast(`Switched active currency to ${curr}`, 'info', 2000);
    },

    renderCurrencyPills() {
      const mainCurr = this.state?.settings?.mainCurrency || 'EUR';
      const secCurr = this.state?.settings?.secondaryCurrency || (mainCurr === 'USD' ? 'EUR' : 'USD');
      const activeCurr = this.state?.settings?.currency || mainCurr;
      const mainPill = document.getElementById('currency-czk');
      const secPill = document.getElementById('currency-eur');

      if (mainPill && secPill) {
        mainPill.textContent = mainCurr;
        secPill.textContent = secCurr;
        if (activeCurr === secCurr && secCurr !== mainCurr) {
          mainPill.classList.remove('active');
          secPill.classList.add('active');
        } else {
          mainPill.classList.add('active');
          secPill.classList.remove('active');
        }
      }
    },

    /**
     * Reusable full-text searchable country combobox (all ISO countries)
     */
    getTaxCountriesList() {
      const list = global.PFD?.Advisor?.TAX_COUNTRIES;
      if (Array.isArray(list) && list.length > 0) return list;
      return [{ code: 'GLOBAL', name: 'Other / International', currency: 'EUR', regime: '' }];
    },

    formatCountryLabel(code) {
      const norm = String(code || 'GLOBAL').toUpperCase().trim();
      const target = norm === 'GB' ? 'UK' : norm;
      const found = this.getTaxCountriesList().find(c => c.code === target);
      if (!found) return target;
      return found.code === 'GLOBAL' ? found.name : `${found.name} (${found.code})`;
    },

    syncCountryCombobox(hiddenId, inputId, code) {
      const hiddenEl = document.getElementById(hiddenId);
      const inputEl = document.getElementById(inputId);
      const norm = String(code || 'GLOBAL').toUpperCase().trim();
      if (hiddenEl) hiddenEl.value = norm;
      if (inputEl) inputEl.value = this.formatCountryLabel(norm);
    },

    initCountryCombobox({ inputId, hiddenId, menuId, initialCode, onSelect }) {
      const inputEl = document.getElementById(inputId);
      const hiddenEl = document.getElementById(hiddenId);
      const menuEl = document.getElementById(menuId);
      if (!inputEl || !hiddenEl || !menuEl || inputEl._boundCountryCombobox) return;
      inputEl._boundCountryCombobox = true;

      const normalizeStr = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      let highlightedIdx = 0;
      let currentMatches = [];

      this.syncCountryCombobox(hiddenId, inputId, initialCode);

      const filterCountries = (query) => {
        const q = normalizeStr(query);
        const all = this.getTaxCountriesList();
        if (!q) return all;
        const scored = [];
        for (let i = 0; i < all.length; i++) {
          const c = all[i];
          const nameNorm = normalizeStr(c.name);
          const codeNorm = normalizeStr(c.code);
          const currNorm = normalizeStr(c.currency);
          let score = 0;
          if (codeNorm === q) score = 100;
          else if (nameNorm === q) score = 95;
          else if (nameNorm.startsWith(q)) score = 80;
          else if (nameNorm.split(/[\s()-]+/).some(w => w.startsWith(q))) score = 65;
          else if (nameNorm.includes(q)) score = 50;
          else if (codeNorm.startsWith(q)) score = 45;
          else if (currNorm === q) score = 30;
          if (score > 0) scored.push({ c, score });
        }
        scored.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));
        return scored.map(x => x.c);
      };

      const renderMenu = (query) => {
        currentMatches = filterCountries(query);
        highlightedIdx = 0;
        const activeCode = String(hiddenEl.value || 'GLOBAL').toUpperCase();
        if (currentMatches.length === 0) {
          menuEl.innerHTML = '<div class="country-combobox-empty">No matching country found</div>';
        } else {
          menuEl.innerHTML = currentMatches.map((c, idx) => {
            const isSel = c.code === activeCode;
            const cls = `country-combobox-option${isSel ? ' selected' : ''}${idx === highlightedIdx ? ' highlighted' : ''}`;
            const codeBadge = c.code === 'GLOBAL' ? '' : `<span class="country-combobox-code">${escapeHtml(c.code)}</span>`;
            return `<div class="${cls}" role="option" data-country-code="${escapeHtml(c.code)}" data-idx="${idx}"><span>${escapeHtml(c.name)}</span>${codeBadge}</div>`;
          }).join('');
        }
        menuEl.classList.remove('hidden');
        inputEl.setAttribute('aria-expanded', 'true');
      };

      const closeMenu = (restoreLabel = true) => {
        menuEl.classList.add('hidden');
        inputEl.setAttribute('aria-expanded', 'false');
        if (restoreLabel) {
          inputEl.value = this.formatCountryLabel(hiddenEl.value);
        }
      };

      const selectCountry = (code) => {
        this.syncCountryCombobox(hiddenId, inputId, code);
        closeMenu(false);
        if (typeof onSelect === 'function') onSelect(code);
      };

      const updateHighlight = () => {
        const opts = menuEl.querySelectorAll('.country-combobox-option');
        opts.forEach((el, idx) => {
          const isH = idx === highlightedIdx;
          el.classList.toggle('highlighted', isH);
          if (isH && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest' });
          }
        });
      };

      inputEl.addEventListener('focus', () => {
        inputEl.select();
        renderMenu('');
      });

      inputEl.addEventListener('input', () => {
        renderMenu(inputEl.value);
      });

      inputEl.addEventListener('keydown', (e) => {
        if (menuEl.classList.contains('hidden')) {
          if (e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault();
            renderMenu('');
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (currentMatches.length > 0) {
            highlightedIdx = (highlightedIdx + 1) % currentMatches.length;
            updateHighlight();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (currentMatches.length > 0) {
            highlightedIdx = (highlightedIdx - 1 + currentMatches.length) % currentMatches.length;
            updateHighlight();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (currentMatches[highlightedIdx]) {
            selectCountry(currentMatches[highlightedIdx].code);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu(true);
          inputEl.blur();
        }
      });

      menuEl.addEventListener('mousedown', (e) => {
        const opt = e.target.closest('.country-combobox-option');
        if (!opt) return;
        e.preventDefault();
        const code = opt.getAttribute('data-country-code');
        if (code) selectCountry(code);
      });

      inputEl.addEventListener('blur', () => {
        setTimeout(() => closeMenu(true), 120);
      });
    },

    /**
     * Bind Tax Residence searchable country selectors (header + setup wizard)
     */
    bindTaxResidenceSelector() {
      const initialCode = this.state?.settings?.taxResidence || 'GLOBAL';
      this.initCountryCombobox({
        inputId: 'tax-residence-search',
        hiddenId: 'tax-residence-select',
        menuId: 'tax-residence-menu',
        initialCode,
        onSelect: (code) => this.setTaxResidence(code)
      });
      this.initCountryCombobox({
        inputId: 'frw-tax-residence-search',
        hiddenId: 'frw-tax-residence',
        menuId: 'frw-tax-residence-menu',
        initialCode
      });
    },

    setTaxResidence(countryCode) {
      if (!this.state) return;
      if (!this.state.settings) this.state.settings = {};
      const code = String(countryCode || 'GLOBAL').toUpperCase().trim();
      this.state.settings.taxResidence = code;
      this.advisorReport = null;

      this.syncCountryCombobox('tax-residence-select', 'tax-residence-search', code);
      this.syncCountryCombobox('frw-tax-residence', 'frw-tax-residence-search', code);

      if (global.PFD.Storage) {
        // Storage.saveState dispatches pfd:state-changed which updates the active tab and marks hidden tabs dirty
        global.PFD.Storage.saveState(this.state);
      } else if (this._activeTab === 'advisor') {
        this.renderInvestmentAdvisorTab();
      } else {
        this._dirtyAdvisor = true;
      }
      global.PFD.state = this.state;

      const ctx = (global.PFD.Advisor && typeof global.PFD.Advisor.detectCountryContext === 'function')
        ? global.PFD.Advisor.detectCountryContext(this.state)
        : { countryLabel: code };

      this.showToast(`Tax Residence set to ${ctx.countryLabel}. Tax Optimization updated.`, 'info', 2500);
    },

    /**
     * Render the Country-Aware Tax Optimization section inside the Advisor tab
     */
    renderTaxOptimizationSection(advisorReport = null) {
      const grid = document.getElementById('tax-opt-opportunities-grid');
      const countryBadge = document.getElementById('tax-opt-country-badge');
      const savingsBadge = document.getElementById('tax-opt-savings-badge');
      const subtitleEl = document.getElementById('tax-opt-subtitle');
      if (!grid || !global.PFD.Advisor || typeof global.PFD.Advisor.analyzeTaxOptimization !== 'function') return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state?.exchangeRates || null;
      const Models = global.PFD.Models;
      const fmt = (v) => Models ? Models.formatCurrency(v, activeCurr) : `${Math.round(v)} ${activeCurr}`;

      const analysis = global.PFD.Advisor.analyzeTaxOptimization(this.state, {
        currency: activeCurr,
        rates,
        advisorReport: advisorReport || this.advisorReport
      });

      if (countryBadge) countryBadge.textContent = `Tax Residence: ${analysis.countryName}`;
      if (subtitleEl) subtitleEl.textContent = `${analysis.regime} — evaluated against your current portfolio and monthly investment contributions.`;
      if (savingsBadge) {
        savingsBadge.textContent = analysis.totalEstimatedSavings > 0
          ? `Est. Tax Benefit: up to ${fmt(analysis.totalEstimatedSavings)} / yr`
          : `${analysis.opportunities.length} Tax Rules Active`;
      }

      grid.innerHTML = (analysis.opportunities || []).map(opt => {
        const badgeClass = opt.badgeType === 'success'
          ? 'tax-opt-badge-success'
          : (opt.badgeType === 'warning' ? 'tax-opt-badge-warning' : 'tax-opt-badge-primary');
        const benefitText = opt.estimatedSavings > 0
          ? `+${fmt(opt.estimatedSavings)} / yr`
          : (opt.savingsLabel || '');
        return `
          <div class="tax-opt-card" data-tax-opt-id="${escapeHtml(opt.id)}">
            <div class="tax-opt-card-header">
              <span class="tax-opt-badge ${badgeClass}">${escapeHtml(opt.badge || 'Insight')}</span>
              ${benefitText ? `<span class="tax-opt-benefit tabular-nums">${escapeHtml(benefitText)}</span>` : ''}
            </div>
            <h3 class="tax-opt-title">${escapeHtml(opt.title)}</h3>
            <p class="tax-opt-detail">${escapeHtml(opt.detail)}</p>
          </div>
        `;
      }).join('');
    },

    /**
     * Determine the majority currency across imported monthly transactions.
     * @returns {{ code: string|null, count: number, total: number, pct: number }}
     */
    getMajorityImportCurrency() {
      const txs = Array.isArray(this.state?.transactions) ? this.state.transactions : [];
      const counts = {};
      let total = 0;
      for (const t of txs) {
        if (!t || t.isDeleted) continue;
        const c = String(t.currency || this.state?.settings?.mainCurrency || 'EUR').trim().toUpperCase();
        counts[c] = (counts[c] || 0) + 1;
        total++;
      }
      if (total === 0) return { code: null, count: 0, total: 0, pct: 0 };
      let bestCode = null;
      let bestCount = 0;
      Object.keys(counts).forEach(code => {
        if (counts[code] > bestCount) {
          bestCode = code;
          bestCount = counts[code];
        }
      });
      return {
        code: bestCode,
        count: bestCount,
        total,
        pct: total > 0 ? (bestCount / total) * 100 : 0
      };
    },

    /**
     * Bind Main & Secondary Currency Selection Wizard
     */
    bindCurrencyWizard() {
      const btnOpen = document.getElementById('btn-currency-wizard');
      const modal = document.getElementById('modal-currency-wizard');
      const btnClose = document.getElementById('btn-close-currency-wizard');
      const btnCancel = document.getElementById('btn-cancel-currency-wizard');
      const btnApply = document.getElementById('btn-apply-currency-wizard');
      const btnSwap = document.getElementById('btn-cw-swap');
      const btnRefresh = document.getElementById('btn-cw-refresh-rates');
      const searchInput = document.getElementById('cw-search-input');
      const grid = document.getElementById('cw-currency-grid');
      const btnWarnBack = document.getElementById('btn-cw-warning-back');
      const btnWarnConfirm = document.getElementById('btn-cw-warning-confirm');

      if (btnOpen) {
        btnOpen.addEventListener('click', () => this.openCurrencyWizard(btnOpen));
      }
      if (btnClose) btnClose.addEventListener('click', () => this.closeCurrencyWizard());
      if (btnCancel) btnCancel.addEventListener('click', () => this.closeCurrencyWizard());
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeCurrencyWizard();
        });
      }

      if (btnSwap) {
        btnSwap.addEventListener('click', () => {
          const tmp = this._cwDraftMain;
          this._cwDraftMain = this._cwDraftSecondary;
          this._cwDraftSecondary = tmp;
          this.renderCurrencyWizardGrid(searchInput ? searchInput.value : '');
        });
      }

      if (btnRefresh) {
        btnRefresh.addEventListener('click', async () => {
          await this.checkDailyRates(true);
          this.renderCurrencyWizardGrid(searchInput ? searchInput.value : '');
        });
      }

      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.renderCurrencyWizardGrid(searchInput.value);
        });
      }

      if (grid) {
        grid.addEventListener('change', (e) => {
          const input = e.target;
          if (!input || !input.dataset || !input.dataset.cwCode) return;
          const code = input.dataset.cwCode;
          const role = input.dataset.cwRole;
          if (role === 'main') {
            if (code === this._cwDraftSecondary) {
              this._cwDraftSecondary = this._cwDraftMain;
            }
            this._cwDraftMain = code;
          } else if (role === 'secondary') {
            if (code === this._cwDraftMain) {
              this._cwDraftMain = this._cwDraftSecondary;
            }
            this._cwDraftSecondary = code;
          }
          this.renderCurrencyWizardGrid(searchInput ? searchInput.value : '');
        });
      }

      if (btnApply) {
        btnApply.addEventListener('click', () => {
          const mainC = this._cwDraftMain || 'EUR';
          const secC = this._cwDraftSecondary || (mainC === 'USD' ? 'EUR' : 'USD');
          const majority = this.getMajorityImportCurrency();

          if (majority.code && mainC !== majority.code && secC !== majority.code) {
            const stepSelect = document.getElementById('currency-wizard-step-select');
            const stepWarn = document.getElementById('currency-wizard-step-warning');
            const footSelect = document.getElementById('cw-footer-select');
            const footWarn = document.getElementById('cw-footer-warning');
            const warnText = document.getElementById('cw-warning-text');

            if (warnText) {
              warnText.textContent = `Neither your selected Main currency (${mainC}) nor Secondary currency (${secC}) matches the majority of your monthly imported transactions (${majority.code} — ${majority.count.toLocaleString()} of ${majority.total.toLocaleString()} transactions, ${majority.pct.toFixed(1)}%).`;
            }
            if (stepSelect) stepSelect.classList.add('hidden');
            if (footSelect) footSelect.classList.add('hidden');
            if (stepWarn) stepWarn.classList.remove('hidden');
            if (footWarn) footWarn.classList.remove('hidden');
            return;
          }

          this.commitCurrencyWizardSelection(mainC, secC);
        });
      }

      if (btnWarnBack) {
        btnWarnBack.addEventListener('click', () => {
          document.getElementById('currency-wizard-step-warning')?.classList.add('hidden');
          document.getElementById('cw-footer-warning')?.classList.add('hidden');
          document.getElementById('currency-wizard-step-select')?.classList.remove('hidden');
          document.getElementById('cw-footer-select')?.classList.remove('hidden');
        });
      }

      if (btnWarnConfirm) {
        btnWarnConfirm.addEventListener('click', () => {
          const mainC = this._cwDraftMain || 'EUR';
          const secC = this._cwDraftSecondary || (mainC === 'USD' ? 'EUR' : 'USD');
          this.commitCurrencyWizardSelection(mainC, secC);
        });
      }
    },

    openCurrencyWizard(triggerEl = null) {
      this._cwTriggerEl = triggerEl || document.activeElement;
      this._cwDraftMain = this.state?.settings?.mainCurrency || 'EUR';
      this._cwDraftSecondary = this.state?.settings?.secondaryCurrency || (this._cwDraftMain === 'USD' ? 'EUR' : 'USD');

      document.getElementById('currency-wizard-step-warning')?.classList.add('hidden');
      document.getElementById('cw-footer-warning')?.classList.add('hidden');
      document.getElementById('currency-wizard-step-select')?.classList.remove('hidden');
      document.getElementById('cw-footer-select')?.classList.remove('hidden');

      const searchInput = document.getElementById('cw-search-input');
      if (searchInput) searchInput.value = '';
      this.renderCurrencyWizardGrid('');

      const modal = document.getElementById('modal-currency-wizard');
      if (modal) modal.classList.remove('hidden');
      if (searchInput) setTimeout(() => searchInput.focus(), 40);
    },

    closeCurrencyWizard() {
      const modal = document.getElementById('modal-currency-wizard');
      if (modal) modal.classList.add('hidden');
      if (this._cwTriggerEl && typeof this._cwTriggerEl.focus === 'function') {
        try { this._cwTriggerEl.focus(); } catch (_) {}
      }
      this._cwTriggerEl = null;
    },

    ensureCurrencyOption(selectEl, code) {
      if (!selectEl || !code) return;
      const val = String(code).trim();
      if (!val) return;
      const exists = Array.from(selectEl.options).some(opt => opt.value === val);
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        selectEl.appendChild(opt);
      }
    },

    populateCurrencySelects() {
      const Models = global.PFD && global.PFD.Models;
      const list = (Models && Array.isArray(Models.MAJOR_CURRENCIES)) ? Models.MAJOR_CURRENCIES : [
        { code: 'EUR', name: 'Euro' },
        { code: 'USD', name: 'US Dollar' },
        { code: 'GBP', name: 'British Pound' },
        { code: 'CZK', name: 'Czech Koruna' }
      ];

      const fillSelect = (id, { withNames = false, defaultVal = null } = {}) => {
        const el = document.getElementById(id);
        if (!el) return;
        const prevVal = el.value || defaultVal;
        el.innerHTML = '';
        list.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.code;
          opt.textContent = withNames ? `${c.code} — ${c.name}` : c.code;
          el.appendChild(opt);
        });
        if (prevVal) {
          this.ensureCurrencyOption(el, prevVal);
          el.value = prevVal;
        }
      };

      fillSelect('rec-currency', { defaultVal: 'EUR' });
      fillSelect('asset-rsu-price-currency', { defaultVal: 'USD' });
      fillSelect('frw-main-currency', { withNames: true, defaultVal: 'EUR' });
      fillSelect('frw-sec-currency', { withNames: true, defaultVal: 'USD' });
    },

    renderCurrencyWizardGrid(query = '') {
      const grid = document.getElementById('cw-currency-grid');
      const prevMain = document.getElementById('cw-preview-main');
      const prevSec = document.getElementById('cw-preview-secondary');
      const fxUpdatedEl = document.getElementById('cw-fx-updated');
      if (!grid) return;

      const draftMain = this._cwDraftMain || 'EUR';
      const draftSec = this._cwDraftSecondary || (draftMain === 'USD' ? 'EUR' : 'USD');
      if (prevMain) prevMain.textContent = draftMain;
      if (prevSec) prevSec.textContent = draftSec;
      if (fxUpdatedEl) {
        const dt = this.state?.exchangeRates?.lastUpdated || 'Default';
        fxUpdatedEl.textContent = `Daily rates: ${dt}`;
      }

      const Models = global.PFD.Models;
      const list = (Models && Array.isArray(Models.MAJOR_CURRENCIES)) ? Models.MAJOR_CURRENCIES : [
        { code: 'EUR', name: 'Euro', symbol: '€' },
        { code: 'USD', name: 'US Dollar', symbol: '$' },
        { code: 'GBP', name: 'British Pound', symbol: '£' },
        { code: 'CZK', name: 'Czech Koruna', symbol: 'Kč' }
      ];
      const rates = Models ? Models.getRates(this.state?.exchangeRates) : {};
      const q = String(query || '').trim().toLowerCase();

      const filtered = q
        ? list.filter(c => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
        : list;

      if (filtered.length === 0) {
        grid.innerHTML = `<div class="text-muted text-center" style="grid-column: 1 / -1; padding: 1.5rem;">No matching currencies found.</div>`;
        return;
      }

      grid.innerHTML = filtered.map(c => {
        const isMain = c.code === this._cwDraftMain;
        const isSec = c.code === this._cwDraftSecondary;
        const rateVal = (Models && typeof Models.convertCurrency === 'function')
          ? Models.convertCurrency(1, c.code, draftMain, rates)
          : ((Number(rates[c.code] || 1)) / (Number(rates[draftMain] || 1)));
        const rateStr = c.code === draftMain
          ? `Base (1.00 ${draftMain})`
          : `1 ${c.code} = ${rateVal >= 1 ? rateVal.toFixed(2) : rateVal.toFixed(4)} ${draftMain}`;
        return `
          <div class="cw-currency-card${isMain ? ' is-main' : ''}${isSec ? ' is-secondary' : ''}">
            <div class="cw-card-top">
              <div class="cw-code-wrap">
                <span class="cw-code">${escapeHtml(c.code)}</span>
                <span class="cw-symbol">${escapeHtml(c.symbol)}</span>
              </div>
              <span class="cw-rate tabular-nums">${escapeHtml(rateStr)}</span>
            </div>
            <div class="cw-name">${escapeHtml(c.name)}</div>
            <div class="cw-checks">
              <label class="cw-check-pill${isMain ? ' checked-main' : ''}">
                <input type="checkbox" data-cw-code="${escapeHtml(c.code)}" data-cw-role="main" ${isMain ? 'checked' : ''}>
                <span>Main</span>
              </label>
              <label class="cw-check-pill${isSec ? ' checked-secondary' : ''}">
                <input type="checkbox" data-cw-code="${escapeHtml(c.code)}" data-cw-role="secondary" ${isSec ? 'checked' : ''}>
                <span>Secondary</span>
              </label>
            </div>
          </div>
        `;
      }).join('');
    },

    commitCurrencyWizardSelection(mainCurr, secCurr) {
      if (!this.state) return;
      if (!this.state.settings) this.state.settings = {};
      const prevCurr = this.state.settings.currency || this.state.settings.mainCurrency || 'EUR';
      this.state.settings.mainCurrency = mainCurr;
      this.state.settings.secondaryCurrency = secCurr;
      this.state.settings.currency = mainCurr;
      this.advisorReport = null;
      this._rebalanceCustomMonthly = null;

      if (prevCurr !== mainCurr) {
        const Models = global.PFD.Models;
        const rates = this.state.exchangeRates || null;
        if (this.projView && typeof this.projView.contributionOverride === 'number' && Number.isFinite(this.projView.contributionOverride)) {
          if (Models && typeof Models.convertCurrency === 'function') {
            this.projView.contributionOverride = Math.round(Models.convertCurrency(this.projView.contributionOverride, prevCurr, mainCurr, rates) * 100) / 100;
          } else {
            this.projView.contributionOverride = null;
          }
        }
        if (typeof this._rebalanceLumpSum === 'number' && this._rebalanceLumpSum > 0) {
          if (Models && typeof Models.convertCurrency === 'function') {
            this._rebalanceLumpSum = Math.round(Models.convertCurrency(this._rebalanceLumpSum, prevCurr, mainCurr, rates));
          } else {
            this._rebalanceLumpSum = 0;
          }
        }
      }

      this.closeCurrencyWizard();
      this.renderCurrencyPills();
      this.renderFxIndicator();

      if (global.PFD.Storage) {
        // Storage.saveState dispatches pfd:state-changed which re-renders the active tab and marks hidden tabs dirty
        global.PFD.Storage.saveState(this.state);
      } else {
        this.renderDashboardMetrics();
        this.renderTable();
        if (this._activeTab === 'advisor') {
          this.renderInvestmentAdvisorTab();
        } else {
          this._dirtyAdvisor = true;
        }
      }
      global.PFD.state = this.state;
      this.checkDailyRates(false);
      this.showToast(`Currencies updated: Main ${mainCurr}, Secondary ${secCurr}. Dashboard recalculated.`, 'success', 3200);
    },

    /**
     * Family Member Contributions CRUD & Dynamic Tiles
     */
    bindFamilyContributionControls() {
      const btnAdd = document.getElementById('btn-add-family-contrib');
      const modal = document.getElementById('modal-family-contrib');
      const btnClose = document.getElementById('btn-close-family-modal');
      const btnCancel = document.getElementById('btn-cancel-family-modal');
      const form = document.getElementById('form-family-contrib');
      const statsGrid = document.getElementById('budget-stats-grid');

      if (btnAdd) {
        btnAdd.addEventListener('click', () => this.openFamilyContribModal(null, btnAdd));
      }
      if (btnClose) btnClose.addEventListener('click', () => this.closeFamilyContribModal());
      if (btnCancel) btnCancel.addEventListener('click', () => this.closeFamilyContribModal());
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeFamilyContribModal();
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const id = (document.getElementById('family-contrib-id')?.value || '').trim();
          const name = (document.getElementById('family-contrib-name')?.value || '').trim();
          const rawAmount = parseFloat(document.getElementById('family-contrib-amount')?.value);
          const active = !!document.getElementById('family-contrib-active')?.checked;

          if (!name) {
            this.showToast('Please enter a family member name.', 'warning', 2500);
            return;
          }
          if (isNaN(rawAmount) || rawAmount < 0) {
            this.showToast('Please enter a valid non-negative contribution amount.', 'warning', 2500);
            return;
          }

          const activeCurr = this.state?.settings?.currency || 'EUR';
          const rates = this.state?.exchangeRates;
          let amountCzk = rawAmount;
          if (activeCurr !== 'CZK' && global.PFD.Models && typeof global.PFD.Models.convertCurrency === 'function') {
            amountCzk = global.PFD.Models.convertCurrency(rawAmount, activeCurr, 'CZK', rates);
          }
          amountCzk = Math.round(amountCzk * 100) / 100;

          if (global.PFD.Recurring) {
            if (id) {
              global.PFD.Recurring.updateFamilyContribution(id, { name, amount: amountCzk, active }, this.state);
              this.showToast(`Updated ${name}'s contribution`, 'success', 2200);
            } else {
              global.PFD.Recurring.addFamilyContribution({ name, amount: amountCzk, active }, this.state);
              this.showToast(`Added ${name}'s contribution`, 'success', 2200);
            }
          }

          this.closeFamilyContribModal();
          this.renderDashboardMetrics();
        });
      }

      if (statsGrid) {
        statsGrid.addEventListener('change', (e) => {
          const toggle = e.target.closest('.family-contrib-toggle');
          if (!toggle) return;
          const id = toggle.dataset.familyId;
          if (id && global.PFD.Recurring) {
            const item = global.PFD.Recurring.updateFamilyContribution(id, { active: !!toggle.checked }, this.state);
            this.renderDashboardMetrics();
            if (item) {
              this.showToast(
                item.active ? `Included ${item.name}'s contribution in cashflow` : `Excluded ${item.name}'s contribution`,
                'info',
                2000
              );
            }
          }
        });

        statsGrid.addEventListener('click', (e) => {
          const btnEdit = e.target.closest('.btn-edit-family-contrib');
          if (btnEdit) {
            const id = btnEdit.dataset.familyId;
            this.openFamilyContribModal(id, btnEdit);
            return;
          }

          const btnDel = e.target.closest('.btn-delete-family-contrib');
          if (btnDel) {
            const id = btnDel.dataset.familyId;
            const list = this.state?.familyContributions || [];
            const item = list.find(c => c && c.id === id);
            const label = item ? item.name : 'this family member';
            this.showConfirmDialog(
              'Delete Family Member Contribution',
              `Are you sure you want to remove "${label}" from monthly cashflow?`,
              () => {
                if (global.PFD.Recurring) {
                  global.PFD.Recurring.deleteFamilyContribution(id, this.state);
                  this.renderDashboardMetrics();
                  this.showToast(`Removed ${label}'s contribution`, 'info', 2200);
                }
              },
              btnDel
            );
          }
        });
      }
    },

    openFamilyContribModal(contribId = null, triggerEl = null) {
      this._familyModalTriggerEl = triggerEl || document.activeElement;
      const modal = document.getElementById('modal-family-contrib');
      const titleEl = document.getElementById('modal-family-contrib-title');
      const idInput = document.getElementById('family-contrib-id');
      const nameInput = document.getElementById('family-contrib-name');
      const amtInput = document.getElementById('family-contrib-amount');
      const activeInput = document.getElementById('family-contrib-active');
      const currLabel = document.getElementById('family-contrib-curr-label');

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state?.exchangeRates;
      if (currLabel) currLabel.textContent = activeCurr;

      const list = this.state?.familyContributions || [];
      const existing = contribId ? list.find(c => c && c.id === contribId) : null;

      if (existing) {
        if (titleEl) titleEl.textContent = 'Edit Family Member Contribution';
        if (idInput) idInput.value = existing.id;
        if (nameInput) nameInput.value = existing.name || '';
        let displayVal = Number(existing.amount) || 0;
        if (activeCurr !== 'CZK' && global.PFD.Models && typeof global.PFD.Models.convertCurrency === 'function') {
          displayVal = Math.round(global.PFD.Models.convertCurrency(displayVal, 'CZK', activeCurr, rates) * 100) / 100;
        }
        if (amtInput) amtInput.value = String(displayVal);
        if (activeInput) activeInput.checked = existing.active !== false;
      } else {
        if (titleEl) titleEl.textContent = 'Add Family Member Contribution';
        if (idInput) idInput.value = '';
        if (nameInput) nameInput.value = '';
        if (amtInput) amtInput.value = '';
        if (activeInput) activeInput.checked = true;
      }

      if (modal) modal.classList.remove('hidden');
      if (nameInput) setTimeout(() => nameInput.focus(), 40);
    },

    closeFamilyContribModal() {
      const modal = document.getElementById('modal-family-contrib');
      if (modal) modal.classList.add('hidden');
      if (this._familyModalTriggerEl && typeof this._familyModalTriggerEl.focus === 'function') {
        try { this._familyModalTriggerEl.focus(); } catch (_) {}
      }
      this._familyModalTriggerEl = null;
    },

    renderFamilyContributionTiles(activeCurr = 'EUR', rates = null) {
      const statsGrid = document.getElementById('budget-stats-grid');
      const salaryTile = document.getElementById('tile-salary');
      if (!statsGrid || !salaryTile) return;

      statsGrid.querySelectorAll('.family-contrib-tile').forEach(el => el.remove());

      const list = Array.isArray(this.state?.familyContributions) ? this.state.familyContributions : [];
      if (list.length === 0) return;

      const Models = global.PFD.Models;
      let anchor = salaryTile;

      list.forEach(item => {
        if (!item) return;
        const isActive = item.active !== false;
        let displayAmt = Number(item.amount) || 0;
        if (activeCurr !== 'CZK' && Models && typeof Models.convertCurrency === 'function') {
          displayAmt = Models.convertCurrency(displayAmt, 'CZK', activeCurr, rates);
        }
        const formatted = Models ? Models.formatCurrency(displayAmt, activeCurr) : `${Math.round(displayAmt)} ${activeCurr}`;

        const tile = document.createElement('div');
        tile.className = 'stat-box family-contrib-tile';
        tile.dataset.familyId = item.id;
        tile.innerHTML = `
          <div class="family-tile-header">
            <span class="stat-label">${escapeHtml(item.name)}</span>
            <div class="family-tile-actions">
              <label class="family-tile-toggle-label" title="Include or exclude in monthly cashflow">
                <input type="checkbox" class="family-contrib-toggle" data-family-id="${escapeHtml(item.id)}" ${isActive ? 'checked' : ''}>
                <span>${isActive ? 'On' : 'Off'}</span>
              </label>
              <button type="button" class="btn btn-xs btn-secondary btn-edit-family-contrib" data-family-id="${escapeHtml(item.id)}" title="Edit contribution">Edit</button>
              <button type="button" class="btn btn-xs btn-ghost text-danger btn-delete-family-contrib" data-family-id="${escapeHtml(item.id)}" title="Delete contribution">&times;</button>
            </div>
          </div>
          <span class="stat-val tabular-nums" style="opacity: ${isActive ? '1' : '0.55'};">${escapeHtml(formatted)}</span>
          <span class="stat-sub">${isActive ? 'Active family contribution (included in cashflow)' : 'Inactive (excluded from cashflow)'}</span>
        `;
        anchor.insertAdjacentElement('afterend', tile);
        anchor = tile;
      });
    },

    /**
     * Dashboard Controls (placeholder hook kept for backward compatibility)
     */
    bindDashboardControls() {
      // Dynamic income tiles are managed via renderMonthlyBudgetOverview()
    },

    /**
     * Render Dashboard Overview Metrics
     */
    renderDashboardMetrics() {
      if (!this.state) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const Models = global.PFD.Models;
      const Recurring = global.PFD.Recurring;

      this.renderFxIndicator();

      // Update active currency label spans across dashboard
      document.querySelectorAll('.active-curr-label').forEach(el => {
        el.textContent = activeCurr;
      });

      // 1. Render Net Worth Card, Donut Allocation Chart & Asset Ledger
      this.renderNetWorthCard();

      // 2. Calculate Budget & Discretionary Budget numbers via PFD.Recurring
      if (Recurring && typeof Recurring.calculateBudget === 'function' && Models) {
        const budget = Recurring.calculateBudget(this.state, false, activeCurr, rates);

        const takeHomeLabelEl = document.getElementById('stat-takehome-label');
        if (takeHomeLabelEl) {
          takeHomeLabelEl.textContent = 'Salary';
        }
        const takeHomeEl = document.getElementById('stat-takehome-val');
        if (takeHomeEl) {
          takeHomeEl.textContent = Models.formatCurrency(budget.salary, activeCurr);
        }
        const takeHomeSubEl = document.getElementById('stat-takehome-sub');
        if (takeHomeSubEl) {
          takeHomeSubEl.textContent = budget.salaryMonthsCount > 0
            ? `Avg Monthly Salary (${budget.salaryMonthsCount} mos rolling)`
            : 'Avg Monthly Salary (6 mos rolling)';
        }
        const salaryTipEl = document.getElementById('tooltip-salary-csv');
        if (salaryTipEl) {
          const mos = budget.salaryMonthsCount || 0;
          const txs = budget.salaryTxCount || 0;
          salaryTipEl.innerHTML = `
            <div class="ai-csv-tooltip-title">AI Advisor &middot; Computed from CSV</div>
            <div class="ai-csv-tooltip-body">Rolling ${mos > 0 ? mos : 6}-month average of incoming non-internal transactions categorized as <strong>Salary</strong> (${txs} CSV credit${txs === 1 ? '' : 's'} analyzed).</div>
          `;
        }

        // Render dynamic Family Member Contribution tiles right after Salary
        this.renderFamilyContributionTiles(activeCurr, rates);

        const fixedEl = document.getElementById('stat-fixed-val');
        if (fixedEl) {
          fixedEl.textContent = Models.formatCurrency(budget.fixedTotal, activeCurr);
        }
        const fixedSubEl = document.getElementById('stat-fixed-sub');
        if (fixedSubEl) {
          const fixedPct = budget.takeHome > 0 ? ((budget.fixedTotal / budget.takeHome) * 100).toFixed(1) : '0.0';
          fixedSubEl.textContent = `Housing, utilities & fixed obligations (${fixedPct}%)`;
        }

        const variableEl = document.getElementById('stat-variable-val');
        if (variableEl) {
          variableEl.textContent = Models.formatCurrency(budget.variableTotal || 0, activeCurr);
        }
        const variableSubEl = document.getElementById('stat-variable-sub');
        if (variableSubEl) {
          const varPct = budget.takeHome > 0 ? (((budget.variableTotal || 0) / budget.takeHome) * 100).toFixed(1) : '0.0';
          variableSubEl.textContent = `Groceries, housing, transport (${varPct}%)`;
        }

        const investEl = document.getElementById('stat-invest-val');
        if (investEl) {
          investEl.textContent = Models.formatCurrency(budget.investmentsTotal, activeCurr);
        }
        const investSubEl = document.getElementById('stat-invest-sub');
        if (investSubEl) {
          const invPct = budget.takeHome > 0 ? ((budget.investmentsTotal / budget.takeHome) * 100).toFixed(1) : '0.0';
          const activeInvNames = (this.state.recurring || [])
            .filter(r => r && r.group === 'investment' && r.active !== false && r.name)
            .map(r => r.name.trim())
            .filter(Boolean)
            .slice(0, 4);
          const invLabel = activeInvNames.length > 0 ? activeInvNames.join(', ') : 'Recurring investments';
          investSubEl.textContent = `${invLabel} (${invPct}%)`;
        }

        const subsEl = document.getElementById('stat-subs-val');
        if (subsEl) {
          subsEl.textContent = Models.formatCurrency(budget.subsTotal, activeCurr);
        }
        const subsSubEl = document.getElementById('stat-subs-sub');
        if (subsSubEl) {
          const subsPct = budget.takeHome > 0 ? ((budget.subsTotal / budget.takeHome) * 100).toFixed(1) : '0.0';
          const activeCount = (this.state.recurring || []).filter(r => r.group === 'subscription' && r.active !== false).length;
          const totalSubs = (this.state.recurring || []).filter(r => r.group === 'subscription').length;
          subsSubEl.textContent = `${activeCount} active of ${totalSubs} services (${subsPct}%)`;
        }

        const guiltFreeBeforeEl = document.getElementById('stat-guiltfree-before-val');
        if (guiltFreeBeforeEl) {
          guiltFreeBeforeEl.textContent = Models.formatCurrency(budget.discretionaryBudget, activeCurr);
        }

        const guiltFreeEl = document.getElementById('stat-guiltfree-val');
        if (guiltFreeEl) {
          guiltFreeEl.textContent = Models.formatCurrency(budget.discretionaryAfterSubs, activeCurr);
        }

        const guiltFreeSubEl = document.getElementById('stat-guiltfree-sub');
        if (guiltFreeSubEl) {
          const activeFam = budget.activeFamilyCount || 0;
          guiltFreeSubEl.textContent = activeFam > 0
            ? `Includes ${activeFam} family contribution${activeFam === 1 ? '' : 's'}`
            : 'Salary only (no family contributions)';
        }
      }

      // 3. Render Smart Suggestions & Recurring Table
      this.renderSmartSuggestions();
      this.renderRecurringTable();

      // 4. Render Spending Habits & Financial Health Rating
      this.renderHabitsCard();

      // 5. Defer hidden Advisor tab sections (#card-projections, #card-advisor) until Advisor tab is active
      if (this._activeTab === 'advisor') {
        this.renderProjectionsCard();
        this.renderAdvisorCard();
      } else {
        this._dirtyAdvisor = true;
      }
      const advModal = document.getElementById('modal-advisor-insights');
      if (advModal && !advModal.classList.contains('hidden')) {
        this.renderAdvisorModal();
      }

      // 7. Update transaction & investment advisor badges in tabs
      const navCount = document.getElementById('nav-tx-count');
      if (navCount && this.state.transactions) {
        navCount.textContent = this.state.transactions.length.toLocaleString('en-US');
      }
      const navAdvBadge = document.getElementById('nav-advisor-badge');
      if (navAdvBadge && global.PFD && global.PFD.Advisor && typeof global.PFD.Advisor.analyzePortfolioRebalancing === 'function') {
        const cfg = this.getRebalanceConfig();
        const quickRep = global.PFD.Advisor.analyzePortfolioRebalancing(this.state, {
          scope: cfg.scope,
          preset: cfg.preset,
          customTargets: cfg.preset === 'custom' ? cfg.customTargets : null,
          currency: activeCurr,
          rates
        });
        navAdvBadge.textContent = quickRep.metrics.maxDriftPct > 2
          ? `${quickRep.metrics.maxDriftPct.toFixed(0)}% drift`
          : 'Balanced';
      }
    },

    /**
     * Render Net Worth Card (Metrics, Donut Chart, and Asset Tables)
     */
    renderNetWorthCard() {
      if (!this.state) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const Models = global.PFD.Models;
      if (!Models || typeof Models.computeNetWorth !== 'function') return;

      const nw = Models.computeNetWorth(this.state.assets, this.state.ibkrHoldings, activeCurr, rates);

      const nwTotalEl = document.getElementById('net-worth-total');
      if (nwTotalEl) {
        nwTotalEl.textContent = Models.formatCurrency(nw.total, activeCurr);
      }

      const liquidEl = document.getElementById('stat-liquid-val');
      if (liquidEl) {
        liquidEl.textContent = Models.formatCurrency(nw.liquid, activeCurr);
      }

      const nonLiquidEl = document.getElementById('stat-nonliquid-val');
      if (nonLiquidEl) {
        nonLiquidEl.textContent = Models.formatCurrency(nw.nonLiquid, activeCurr);
      }

      const ibkrEl = document.getElementById('stat-ibkr-val');
      if (ibkrEl) {
        const ibkrTotal = (nw.ibkrMain || 0) + (nw.ibkrSecondary || 0) + (nw.ibkrCustom || 0);
        ibkrEl.textContent = Models.formatCurrency(ibkrTotal, activeCurr);
      }

      const depositsEl = document.getElementById('stat-deposits-val');
      if (depositsEl) {
        depositsEl.textContent = Models.formatCurrency(nw.deposits, activeCurr);
      }

      // Dynamic sub-labels with percentage breakdown derived from state
      const liquidSub = document.getElementById('stat-liquid-sub');
      if (liquidSub) {
        const liquidItems = Array.isArray(this.state?.assets?.liquid) ? this.state.assets.liquid : [];
        const liquidNames = liquidItems.map(a => a && a.name).filter(Boolean).slice(0, 4);
        const liquidDesc = liquidNames.length > 0 ? liquidNames.join(', ') : 'Cash, Savings & Liquid Accounts';
        liquidSub.textContent = `${nw.percentages.liquid.toFixed(1)}% (${liquidDesc})`;
      }
      const nonLiquidSub = document.getElementById('stat-nonliquid-sub');
      if (nonLiquidSub) {
        const nonLiquidItems = Array.isArray(this.state?.assets?.nonLiquid) ? this.state.assets.nonLiquid : [];
        const nonLiquidNames = nonLiquidItems.map(a => a && a.name).filter(Boolean).slice(0, 4);
        const nonLiquidDesc = nonLiquidNames.length > 0 ? nonLiquidNames.join(', ') : 'Locked & Long-Term Assets';
        nonLiquidSub.textContent = `${nw.percentages.nonLiquid.toFixed(1)}% (${nonLiquidDesc})`;
      }
      const ibkrSub = document.getElementById('stat-ibkr-sub');
      if (ibkrSub) {
        const ibkrPct = ((nw.percentages.ibkrMain || 0) + (nw.percentages.ibkrSecondary || 0) + (nw.percentages.ibkrCustom || 0)).toFixed(1);
        const ibkrObj = this.state?.assets?.ibkr || {};
        const tickers = [...new Set(
          Object.values(ibkrObj)
            .filter(Array.isArray)
            .flat()
            .map(h => h && h.symbol ? String(h.symbol).toUpperCase() : '')
            .filter(Boolean)
        )].slice(0, 5);
        const ibkrDesc = tickers.length > 0 ? tickers.join(', ') : 'Brokerage Holdings';
        ibkrSub.textContent = `${ibkrPct}% (${ibkrDesc})`;
      }
      const depositsSub = document.getElementById('stat-deposits-sub');
      if (depositsSub) {
        const depositItems = Array.isArray(this.state?.assets?.deposits) ? this.state.assets.deposits : [];
        const depLabel = depositItems.length === 1
          ? (depositItems[0].name || 'Security Deposits')
          : (depositItems.length > 1 ? `${depositItems.length} deposits` : 'No deposits');
        depositsSub.textContent = `${nw.percentages.deposits.toFixed(1)}% (${depLabel})`;
      }

      // Render Donut Chart
      if (global.PFD.Charts && typeof global.PFD.Charts.renderNetWorthDonut === 'function') {
        global.PFD.Charts.renderNetWorthDonut('#chart-networth-donut', nw, {
          currency: activeCurr
        });
      }

      // Render Tables (reuse precomputed Net Worth to avoid duplicate calculation)
      this.renderAssetTables(nw);
    },

    /**
     * Render Asset Ledger Table & Portfolio Holdings Table
     */
    renderAssetTables(precomputedNw = null) {
      if (!this.state) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const Models = global.PFD.Models;
      const Assets = global.PFD.Assets;
      if (!Models || !Assets) return;

      const assetsData = Assets.getAssets(this.state, activeCurr, rates);
      const ibkrData = Assets.getIbkrHoldings(this.state, activeCurr, rates);
      const rsuData = typeof Assets.getRsuHoldings === 'function'
        ? Assets.getRsuHoldings(this.state, activeCurr, rates)
        : { vested: [], unvested: [], all: [], totals: { vested: { marketValue: 0 }, unvested: { marketValue: 0 }, combined: { marketValue: 0 } } };
      const nw = precomputedNw || Models.computeNetWorth(this.state.assets, this.state.ibkrHoldings, activeCurr, rates);

      // Update tab badges
      const totalCount = assetsData.all.length + ibkrData.all.length;
      const badgeAll = document.getElementById('badge-asset-all-count');
      if (badgeAll) badgeAll.textContent = String(totalCount);

      const badgeLiquid = document.getElementById('badge-asset-liquid-sum');
      if (badgeLiquid) badgeLiquid.textContent = Models.formatCurrency(nw.liquid, activeCurr);

      const badgeIbkr = document.getElementById('badge-asset-ibkr-sum');
      if (badgeIbkr) {
        const combinedPortfoliosVal = (ibkrData.totals.combined.marketValue || 0) + (rsuData.totals.combined.marketValue || 0);
        badgeIbkr.textContent = Models.formatCurrency(combinedPortfoliosVal, activeCurr);
      }

      const badgeNonLiquid = document.getElementById('badge-asset-nonliquid-sum');
      if (badgeNonLiquid) badgeNonLiquid.textContent = Models.formatCurrency(assetsData.totals.nonLiquid, activeCurr);

      const badgeDeposits = document.getElementById('badge-asset-deposits-sum');
      if (badgeDeposits) badgeDeposits.textContent = Models.formatCurrency(assetsData.totals.deposits, activeCurr);

      // Update Real Estate Tab Badge
      const badgeRealEstate = document.getElementById('badge-asset-realestate-sum');
      if (badgeRealEstate) {
        badgeRealEstate.textContent = Models.formatCurrency(nw.realEstate || assetsData.totals.realEstate || 0, activeCurr);
      }

      // Tab filtering
      const activeTab = this.assetView.activeTab || 'all';
      const assetWrapper = document.getElementById('asset-table-wrapper');
      const ibkrWrapper = document.getElementById('ibkr-table-wrapper');

      let filteredAssets = [];
      if (activeTab === 'all') {
        filteredAssets = assetsData.all;
        if (assetWrapper) assetWrapper.style.display = 'block';
        if (ibkrWrapper) ibkrWrapper.style.display = 'block';
      } else if (activeTab === 'liquid') {
        filteredAssets = assetsData.liquid;
        if (assetWrapper) assetWrapper.style.display = 'block';
        if (ibkrWrapper) ibkrWrapper.style.display = 'block';
      } else if (activeTab === 'ibkr') {
        filteredAssets = [];
        if (assetWrapper) assetWrapper.style.display = 'none';
        if (ibkrWrapper) ibkrWrapper.style.display = 'block';
      } else if (activeTab === 'nonLiquid') {
        filteredAssets = assetsData.nonLiquid;
        if (assetWrapper) assetWrapper.style.display = 'block';
        if (ibkrWrapper) ibkrWrapper.style.display = 'block';
      } else if (activeTab === 'deposits') {
        filteredAssets = assetsData.deposits;
        if (assetWrapper) assetWrapper.style.display = 'block';
        if (ibkrWrapper) ibkrWrapper.style.display = 'none';
      } else if (activeTab === 'realEstate') {
        filteredAssets = assetsData.realEstate || [];
        if (assetWrapper) assetWrapper.style.display = 'block';
        if (ibkrWrapper) ibkrWrapper.style.display = 'none';
      }

      // Render General Asset Table
      const assetTbody = document.getElementById('asset-tbody');
      if (assetTbody && activeTab !== 'ibkr') {
        const sortedAssets = this.getSortedAssets(filteredAssets, nw.total);
        if (sortedAssets.length === 0) {
          assetTbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem 1rem;">No assets found in this category.</td></tr>`;
        } else {
          let rows = '';
          const catLabels = { liquid: 'Liquid', nonLiquid: 'Non-Liquid', deposits: 'Deposit', realEstate: 'Real Estate' };
          const catBadges = { liquid: 'badge-paid-savings', nonLiquid: 'badge-paid-main', deposits: 'badge-paid-credit', realEstate: 'badge-paid-realestate' };

          sortedAssets.forEach(a => {
            const pct = nw.total > 0 ? ((a.valueInTargetCurrency / nw.total) * 100).toFixed(1) : '0.0';
            const catLabel = catLabels[a.category] || a.category;
            const catBadge = catBadges[a.category] || 'badge-paid-main';

            // Virtual Brokerage & Custom Portfolio Rows
            if (a.isVirtual || a.isVirtualIbkr) {
              let ibkrBadge = '';
              if (a.account === 'secondary') {
                ibkrBadge = `<span class="badge" style="background-color: var(--purple-bg); color: var(--purple); border: 1px solid color-mix(in srgb, var(--purple) 32%, transparent); font-size: 0.68rem; margin-left: 0.4rem;">Secondary</span>`;
              } else if (a.account === 'main') {
                ibkrBadge = `<span class="badge" style="background-color: var(--primary-bg); color: var(--primary); border: 1px solid color-mix(in srgb, var(--primary) 32%, transparent); font-size: 0.68rem; margin-left: 0.4rem;">Main</span>`;
              } else {
                const customLabel = a.accountLabel || a.account || 'Portfolio';
                ibkrBadge = `<span class="badge" style="background-color: var(--purple-bg); color: var(--purple); border: 1px solid color-mix(in srgb, var(--purple) 32%, transparent); font-size: 0.68rem; margin-left: 0.4rem;">${escapeHtml(customLabel)}</span>`;
              }

              rows += `
                <tr data-asset-id="${escapeHtml(a.id)}" class="row-virtual-ibkr" style="background: rgba(56,189,248,0.03);">
                  <td>
                    <div style="display: flex; align-items: center;">
                      <span style="font-weight: 600; color: var(--text-primary);">${escapeHtml(a.name)}</span>
                      ${ibkrBadge}
                      <span class="badge" style="margin-left: 0.35rem; font-size: 0.65rem; background: var(--success-bg); color: var(--success); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);" title="Auto-synchronized from Portfolio Holdings">Synced</span>
                    </div>
                    ${a.note ? `<div class="text-muted" style="font-size: 0.75rem;">${escapeHtml(a.note)}</div>` : ''}
                  </td>
                  <td><span class="badge ${catBadge}">${escapeHtml(catLabel)}</span></td>
                  <td>${escapeHtml(a.institution || 'Brokerage')}</td>
                  <td class="tabular-nums" style="text-align: right;">${escapeHtml(Models.formatCurrency(a.originalValue, a.currency))}</td>
                  <td class="tabular-nums" style="text-align: right; font-weight: 700; color: var(--text-primary);">${escapeHtml(Models.formatCurrency(a.valueInTargetCurrency, activeCurr))}</td>
                  <td class="tabular-nums" style="text-align: right; color: var(--text-secondary);">${pct}%</td>
                  <td class="th-actions">
                    <div class="row-actions">
                      <button type="button" class="btn btn-xs btn-ghost btn-view-ibkr" data-ibkr-acc="${escapeHtml(a.account || 'all')}" title="Manage and view portfolio holdings">
                        View Holdings &rarr;
                      </button>
                    </div>
                  </td>
                </tr>
              `;
              return;
            }

            // Real Estate Row with Market Value, Mortgage & Net Equity Details
            if (a.category === 'realEstate') {
              let reDetails = '';
              const mvStr = Models.formatCurrency(a.marketValue !== undefined ? a.marketValue : a.originalValue, a.currency);
              const mlStr = Models.formatCurrency(a.mortgageLeft !== undefined ? a.mortgageLeft : 0, a.currency);
              reDetails = `Market: ${mvStr} · Mortgage: ${mlStr}`;
              const mYears = Number(a.mortgageYears);
              if (a.mortgageYears !== null && a.mortgageYears !== undefined && a.mortgageYears !== '' && Number.isFinite(mYears) && mYears > 0) {
                reDetails += ` · ${mYears}y left`;
              }
              const mInterest = Number(a.mortgageInterest);
              if (a.mortgageInterest !== null && a.mortgageInterest !== undefined && a.mortgageInterest !== '' && Number.isFinite(mInterest) && mInterest > 0) {
                reDetails += ` · ${mInterest}% p.a.`;
              }

              rows += `
                <tr data-asset-id="${escapeHtml(a.id)}">
                  <td>
                    <div style="font-weight: 600; color: var(--text-primary);">${escapeHtml(a.name)}</div>
                    <div class="text-muted" style="font-size: 0.75rem;">${a.note ? `${escapeHtml(a.note)} · ` : ''}${escapeHtml(reDetails)}</div>
                  </td>
                  <td><span class="badge ${catBadge}" style="background-color: var(--success-bg); color: var(--success); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);">${escapeHtml(catLabel)}</span></td>
                  <td>${escapeHtml(a.institution || '—')}</td>
                  <td class="tabular-nums" style="text-align: right;" title="Net Equity in native currency">${escapeHtml(Models.formatCurrency(a.originalValue, a.currency))}</td>
                  <td class="tabular-nums" style="text-align: right; font-weight: 700; color: var(--text-primary);" title="Net Equity contribution to Net Worth">${escapeHtml(Models.formatCurrency(a.valueInTargetCurrency, activeCurr))}</td>
                  <td class="tabular-nums" style="text-align: right; color: var(--text-secondary);">${pct}%</td>
                  <td class="th-actions">
                    <div class="row-actions">
                      <button type="button" class="btn btn-xs btn-ghost btn-edit-asset" data-asset-id="${escapeHtml(a.id)}" title="Edit Asset">Edit</button>
                      <button type="button" class="btn btn-xs btn-ghost text-danger btn-delete-asset" data-asset-id="${escapeHtml(a.id)}" title="Delete Asset">Delete</button>
                    </div>
                  </td>
                </tr>
              `;
              return;
            }

            const rsuHoldingBadge = a.isRsu
              ? `<span class="badge" style="margin-left: 0.4rem; font-size: 0.68rem; font-family: monospace; background: var(--primary-bg); color: var(--primary); border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);">${escapeHtml(a.symbol || 'RSU')}${Number(a.shares) > 0 ? ` · ${Number(a.shares).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} sh @ ${Number(a.lastPrice || 0).toFixed(2)} ${escapeHtml(a.priceCurrency || 'USD')}` : ''}</span>`
              : '';
            const rsuDailyMeta = a.isRsu && Number(a.shares) > 0
              ? ` · Daily Sync: ${escapeHtml(a.lastPriceUpdated || 'Live')}`
              : '';

            rows += `
              <tr data-asset-id="${escapeHtml(a.id)}">
                <td>
                  <div style="display: flex; align-items: center; flex-wrap: wrap;">
                    <span style="font-weight: 600; color: var(--text-primary);">${escapeHtml(a.name)}</span>
                    ${rsuHoldingBadge}
                  </div>
                  ${(a.note || rsuDailyMeta) ? `<div class="text-muted" style="font-size: 0.75rem;">${escapeHtml(a.note || '')}${rsuDailyMeta}</div>` : ''}
                </td>
                <td><span class="badge ${catBadge}">${escapeHtml(catLabel)}</span></td>
                <td>${escapeHtml(a.institution || '—')}</td>
                <td class="tabular-nums" style="text-align: right;">${escapeHtml(Models.formatCurrency(a.originalValue, a.currency))}</td>
                <td class="tabular-nums" style="text-align: right; font-weight: 700; color: var(--text-primary);">${escapeHtml(Models.formatCurrency(a.valueInTargetCurrency, activeCurr))}</td>
                <td class="tabular-nums" style="text-align: right; color: var(--text-secondary);">${pct}%</td>
                <td class="th-actions">
                  <div class="row-actions">
                    <button type="button" class="btn btn-xs btn-ghost btn-edit-asset" data-asset-id="${escapeHtml(a.id)}" title="Edit Asset">Edit</button>
                    <button type="button" class="btn btn-xs btn-ghost text-danger btn-delete-asset" data-asset-id="${escapeHtml(a.id)}" title="Delete Asset">Delete</button>
                  </div>
                </td>
              </tr>
            `;
          });
          assetTbody.innerHTML = rows;
        }
        this.updateAssetSortIndicators();
      }

      // Render Unified Investment Portfolios Detailed Holdings Table (Brokerage, Custom Portfolios, RSU-Vested & RSU-Unvested)
      const ibkrTbody = document.getElementById('ibkr-tbody');
      if (ibkrTbody && (activeTab === 'all' || activeTab === 'liquid' || activeTab === 'ibkr' || activeTab === 'nonLiquid')) {
        const allPortfolioHoldings = [...ibkrData.all, ...rsuData.all];

        // Update unified daily valuation sync badge
        const syncBadgeEl = document.getElementById('portfolio-daily-update-badge');
        if (syncBadgeEl) {
          const syncDate = this.state?.assets?.lastPortfolioSync ||
            (allPortfolioHoldings.find(h => h.lastPriceUpdated)?.lastPriceUpdated) ||
            new Date().toISOString().slice(0, 10);
          syncBadgeEl.textContent = `Daily sync: ${syncDate} (${allPortfolioHoldings.length} holdings)`;
        }

        // Dynamically render filter buttons ONLY for portfolios that actually have holdings
        const filterContainer = document.getElementById('ibkr-account-filters');
        if (filterContainer && ibkrData.accounts) {
          const accKeys = Object.keys(ibkrData.accounts).filter(k => (ibkrData.accounts[k] || []).length > 0);
          const validFilterKeys = [...accKeys];
          if (rsuData.vested.length > 0) validFilterKeys.push('rsu_vested');
          if (rsuData.unvested.length > 0) validFilterKeys.push('rsu_unvested');
          if (this.assetView.ibkrFilter !== 'all' && !validFilterKeys.includes(this.assetView.ibkrFilter)) {
            this.assetView.ibkrFilter = 'all';
          }
          const currentFilter = this.assetView.ibkrFilter || 'all';
          let filterBtnsHtml = `<button type="button" class="btn btn-xs btn-ghost${currentFilter === 'all' ? ' active' : ''}" id="filter-ibkr-all" data-ibkr-acc="all">All (${allPortfolioHoldings.length})</button>`;
          accKeys.forEach(accKey => {
            const list = ibkrData.accounts[accKey] || [];
            const meta = (ibkrData.accountMeta && ibkrData.accountMeta[accKey]) || { label: accKey, portfolioType: 'Portfolio' };
            const shortLabel = meta.portfolioType && meta.label && meta.portfolioType !== meta.label
              ? `${meta.portfolioType} · ${meta.label}`
              : (meta.label || accKey);
            const btnId = accKey === 'main' ? 'filter-ibkr-main' : `filter-ibkr-${accKey}`;
            filterBtnsHtml += `<button type="button" class="btn btn-xs btn-ghost${currentFilter === accKey ? ' active' : ''}" id="${escapeHtml(btnId)}" data-ibkr-acc="${escapeHtml(accKey)}">${escapeHtml(shortLabel)} (${list.length})</button>`;
          });
          if (rsuData.vested.length > 0) {
            filterBtnsHtml += `<button type="button" class="btn btn-xs btn-ghost${currentFilter === 'rsu_vested' ? ' active' : ''}" id="filter-ibkr-rsu-vested" data-ibkr-acc="rsu_vested">Equity · Vested (${rsuData.vested.length})</button>`;
          }
          if (rsuData.unvested.length > 0) {
            filterBtnsHtml += `<button type="button" class="btn btn-xs btn-ghost${currentFilter === 'rsu_unvested' ? ' active' : ''}" id="filter-ibkr-rsu-unvested" data-ibkr-acc="rsu_unvested">Equity · Unvested (${rsuData.unvested.length})</button>`;
          }
          filterContainer.innerHTML = filterBtnsHtml;
        }

        const ibkrFilter = this.assetView.ibkrFilter || 'all';
        let holdings = [];
        if (ibkrFilter === 'all') {
          holdings = activeTab === 'nonLiquid' ? rsuData.unvested : allPortfolioHoldings;
        } else if (ibkrFilter === 'rsu_vested') {
          holdings = rsuData.vested;
        } else if (ibkrFilter === 'rsu_unvested') {
          holdings = rsuData.unvested;
        } else if (ibkrData.accounts && ibkrData.accounts[ibkrFilter]) {
          holdings = ibkrData.accounts[ibkrFilter];
        } else if (ibkrFilter === 'main') {
          holdings = ibkrData.main;
        } else if (ibkrFilter === 'secondary') {
          holdings = ibkrData.secondary || [];
        } else {
          holdings = allPortfolioHoldings;
        }

        const sortedHoldings = this.getSortedIbkrHoldings(holdings);

        if (sortedHoldings.length === 0) {
          ibkrTbody.innerHTML = `<tr><td colspan="9" class="text-center text-muted" style="padding: 2rem 1rem;">No investment portfolio holdings found.</td></tr>`;
        } else {
          let rows = '';
          sortedHoldings.forEach(h => {
            const isPos = h.unrealizedPnL >= 0;
            const pnlClass = isPos ? 'tx-positive' : 'tx-negative';
            const pnlSign = isPos ? '+' : '';
            let accPill = '';
            if (h.isRsu) {
              accPill = h.rsuType === 'unvested' || h.account === 'unvested'
                ? `<span class="badge" style="background-color: var(--warning-bg); color: var(--warning); border: 1px solid color-mix(in srgb, var(--warning) 32%, transparent);">Equity · Unvested</span>`
                : `<span class="badge" style="background-color: var(--success-bg); color: var(--success); border: 1px solid color-mix(in srgb, var(--success) 32%, transparent);">Equity · Vested</span>`;
            } else {
              const pLabel = h.portfolioType && h.accountLabel && h.portfolioType !== h.accountLabel
                ? `${h.portfolioType} · ${h.accountLabel}`
                : (h.accountLabel || h.portfolioType || h.account || 'Portfolio');
              accPill = `<span class="badge" style="background-color: var(--primary-bg); color: var(--primary); border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);">${escapeHtml(pLabel)}</span>`;
              if (h.isUnvested) {
                accPill += ` <span class="badge" style="background-color: var(--warning-bg); color: var(--warning); border: 1px solid color-mix(in srgb, var(--warning) 32%, transparent); font-size: 0.7rem;" title="Counted under Non-Liquid Assets">Unvested · Non-Liquid</span>`;
              }
            }

            const deleteLabel = h.isRsu ? 'Reset' : 'Delete';
            const deleteTitle = h.isRsu ? 'Reset RSU Shares' : 'Delete Holding';
            const nameSub = h.isRsu && h.assetName
              ? `<div class="text-muted" style="font-size: 0.72rem;">${escapeHtml(h.assetName)}${h.shares > 0 ? ` · Synced ${escapeHtml(h.lastPriceUpdated || '')}` : ''}</div>`
              : '';

            rows += `
              <tr data-holding-id="${escapeHtml(h.id)}"${h.isRsu ? ` data-rsu-account="${escapeHtml(h.account)}"` : ''}>
                <td><strong style="color: var(--primary); font-family: monospace;">${escapeHtml(h.symbol)}</strong></td>
                <td>
                  <div>${escapeHtml(h.name)}</div>
                  ${nameSub}
                </td>
                <td>${accPill}</td>
                <td class="tabular-nums" style="text-align: right;">${h.shares.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
                <td class="tabular-nums" style="text-align: right;">${h.lastPrice.toFixed(2)} ${escapeHtml(h.priceCurrency)}</td>
                <td class="tabular-nums" style="text-align: right;">${escapeHtml(Models.formatCurrency(h.costBasis, activeCurr))}</td>
                <td class="tabular-nums" style="text-align: right; font-weight: 700; color: var(--text-primary);">${escapeHtml(Models.formatCurrency(h.marketValue, activeCurr))}</td>
                <td class="tabular-nums ${pnlClass}" style="text-align: right; font-weight: 600;">
                  ${pnlSign}${escapeHtml(Models.formatCurrency(h.unrealizedPnL, activeCurr))} (${pnlSign}${h.pnlPercent.toFixed(2)}%)
                </td>
                <td class="th-actions">
                  <div class="row-actions">
                    <button type="button" class="btn btn-xs btn-ghost btn-edit-holding" data-holding-id="${escapeHtml(h.id)}" title="Edit Holding">Edit</button>
                    <button type="button" class="btn btn-xs btn-ghost text-danger btn-delete-holding" data-holding-id="${escapeHtml(h.id)}" title="${deleteTitle}">${deleteLabel}</button>
                  </div>
                </td>
              </tr>
            `;
          });
          ibkrTbody.innerHTML = rows;
        }
        this.updateIbkrSortIndicators();
      }
    },

    /**
     * Sort General Asset rows by selected column and data type (alphabetical vs numerical value)
     */
    getSortedAssets(assetsList, nwTotal = 0) {
      if (!Array.isArray(assetsList)) return [];
      const col = this.assetView.sortColumn;
      if (!col) return assetsList;

      const dir = this.assetView.sortDirection === 'asc' ? 1 : -1;
      const catLabels = { liquid: 'Liquid', nonLiquid: 'Non-Liquid', deposits: 'Deposit', realEstate: 'Real Estate' };

      return assetsList.slice().sort((a, b) => {
        if (col === 'name') {
          const valA = String(a.name || '');
          const valB = String(b.name || '');
          return valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
        }
        if (col === 'category') {
          const valA = String(catLabels[a.category] || a.category || '');
          const valB = String(catLabels[b.category] || b.category || '');
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'institution') {
          const valA = String(a.institution || ((a.isVirtual || a.isVirtualIbkr) ? 'Brokerage' : ''));
          const valB = String(b.institution || ((b.isVirtual || b.isVirtualIbkr) ? 'Brokerage' : ''));
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'originalValue') {
          const numA = Number(a.originalValue) || 0;
          const numB = Number(b.originalValue) || 0;
          if (numA !== numB) return (numA - numB) * dir;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'valueInTargetCurrency' || col === 'pct') {
          const numA = Number(a.valueInTargetCurrency) || 0;
          const numB = Number(b.valueInTargetCurrency) || 0;
          if (numA !== numB) return (numA - numB) * dir;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        return 0;
      });
    },

    updateAssetSortIndicators() {
      const cols = ['name', 'category', 'institution', 'originalValue', 'valueInTargetCurrency', 'pct'];
      cols.forEach(col => {
        const icon = document.getElementById(`asset-sort-icon-${col}`);
        const th = document.querySelector(`#asset-table th[data-asset-sort="${col}"]`);
        if (icon && th) {
          if (this.assetView.sortColumn === col) {
            th.classList.toggle('sorted-asc', this.assetView.sortDirection === 'asc');
            th.classList.toggle('sorted-desc', this.assetView.sortDirection === 'desc');
            icon.textContent = this.assetView.sortDirection === 'asc' ? '▲' : '▼';
          } else {
            th.classList.remove('sorted-asc', 'sorted-desc');
            icon.textContent = '';
          }
        }
      });
    },

    /**
     * Sort Portfolio Holding rows by selected column and data type (alphabetical vs numerical value)
     */
    getSortedIbkrHoldings(holdingsList) {
      if (!Array.isArray(holdingsList)) return [];
      const col = this.assetView.ibkrSortColumn;
      if (!col) return holdingsList;

      const dir = this.assetView.ibkrSortDirection === 'asc' ? 1 : -1;

      return holdingsList.slice().sort((a, b) => {
        if (col === 'symbol') {
          const cmp = String(a.symbol || '').localeCompare(String(b.symbol || ''), undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.account || '').localeCompare(String(b.account || ''), undefined, { sensitivity: 'base' }) * dir;
        }
        if (col === 'name') {
          const cmp = String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.account || '').localeCompare(String(b.account || ''), undefined, { sensitivity: 'base' }) * dir;
        }
        if (col === 'account') {
          const accA = a.account === 'secondary' ? 'Secondary' : 'Main';
          const accB = b.account === 'secondary' ? 'Secondary' : 'Main';
          const cmp = accA.localeCompare(accB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.symbol || '').localeCompare(String(b.symbol || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'shares' || col === 'lastPrice' || col === 'costBasis' || col === 'marketValue' || col === 'unrealizedPnL') {
          const numA = Number(a[col]) || 0;
          const numB = Number(b[col]) || 0;
          if (numA !== numB) return (numA - numB) * dir;
          return String(a.symbol || '').localeCompare(String(b.symbol || ''), undefined, { sensitivity: 'base' });
        }
        return 0;
      });
    },

    updateIbkrSortIndicators() {
      const cols = ['symbol', 'name', 'account', 'shares', 'lastPrice', 'costBasis', 'marketValue', 'unrealizedPnL'];
      cols.forEach(col => {
        const icon = document.getElementById(`ibkr-sort-icon-${col}`);
        const th = document.querySelector(`#ibkr-table th[data-ibkr-sort="${col}"]`);
        if (icon && th) {
          if (this.assetView.ibkrSortColumn === col) {
            th.classList.toggle('sorted-asc', this.assetView.ibkrSortDirection === 'asc');
            th.classList.toggle('sorted-desc', this.assetView.ibkrSortDirection === 'desc');
            icon.textContent = this.assetView.ibkrSortDirection === 'asc' ? '▲' : '▼';
          } else {
            th.classList.remove('sorted-asc', 'sorted-desc');
            icon.textContent = '';
          }
        }
      });
    },

    /**
     * Switch view directly to the Portfolio Holdings tab with optional account filter.
     * @param {string} account - 'all' | 'main' | 'secondary'
     */
    switchToIbkrTab(account = 'all') {
      const assetTabs = document.querySelectorAll('.asset-tab-btn');
      assetTabs.forEach(b => b.classList.remove('active'));
      const ibkrTab = document.getElementById('tab-asset-ibkr');
      if (ibkrTab) ibkrTab.classList.add('active');
      this.assetView.activeTab = 'ibkr';

      const ibkrFilters = document.querySelectorAll('[data-ibkr-acc]');
      ibkrFilters.forEach(b => {
        b.classList.remove('active');
        if (b.dataset.ibkrAcc === account) b.classList.add('active');
      });
      this.assetView.ibkrFilter = account;

      this.renderAssetTables();

      const ibkrWrapper = document.getElementById('ibkr-table-wrapper');
      if (ibkrWrapper) {
        ibkrWrapper.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },

    /**
     * Bind Asset Ledger Controls & Table Row Actions
     */
    bindAssetControls() {
      // 1. Asset tab buttons
      const assetTabs = document.querySelectorAll('.asset-tab-btn');
      assetTabs.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          assetTabs.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.assetView.activeTab = btn.dataset.assetTab || 'all';
          this.renderAssetTables();
        });
      });

      // 2. Investment portfolio account filter buttons (event delegation for dynamic custom accounts)
      const ibkrFilterContainer = document.getElementById('ibkr-account-filters');
      if (ibkrFilterContainer) {
        ibkrFilterContainer.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-ibkr-acc]');
          if (!btn) return;
          e.preventDefault();
          ibkrFilterContainer.querySelectorAll('[data-ibkr-acc]').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.assetView.ibkrFilter = btn.dataset.ibkrAcc || 'all';
          this.renderAssetTables();
        });
      }

      // 2a. Unified Daily Valuation Refresh button (applies across all investment portfolio holdings)
      const btnRefreshPortfolioDaily = document.getElementById('btn-refresh-portfolio-daily');
      if (btnRefreshPortfolioDaily) {
        btnRefreshPortfolioDaily.addEventListener('click', async () => {
          await this.checkDailyPortfolioValuations(true);
        });
      }

      // 2b. Sortable Column Headers for General Asset Table (#asset-table)
      const assetSortHeaders = document.querySelectorAll('#asset-table th.th-sortable[data-asset-sort]');
      const alphaAssetCols = new Set(['name', 'category', 'institution']);
      assetSortHeaders.forEach(th => {
        th.addEventListener('click', () => {
          const col = th.getAttribute('data-asset-sort');
          if (!col) return;
          if (this.assetView.sortColumn === col) {
            this.assetView.sortDirection = this.assetView.sortDirection === 'asc' ? 'desc' : 'asc';
          } else {
            this.assetView.sortColumn = col;
            this.assetView.sortDirection = alphaAssetCols.has(col) ? 'asc' : 'desc';
          }
          this.renderAssetTables();
        });
      });

      // 2c. Sortable Column Headers for Portfolio Holdings Table (#ibkr-table)
      const ibkrSortHeaders = document.querySelectorAll('#ibkr-table th.th-sortable[data-ibkr-sort]');
      const alphaIbkrCols = new Set(['symbol', 'name', 'account']);
      ibkrSortHeaders.forEach(th => {
        th.addEventListener('click', () => {
          const col = th.getAttribute('data-ibkr-sort');
          if (!col) return;
          if (this.assetView.ibkrSortColumn === col) {
            this.assetView.ibkrSortDirection = this.assetView.ibkrSortDirection === 'asc' ? 'desc' : 'asc';
          } else {
            this.assetView.ibkrSortColumn = col;
            this.assetView.ibkrSortDirection = alphaIbkrCols.has(col) ? 'asc' : 'desc';
          }
          this.renderAssetTables();
        });
      });

      // 3. Add Asset button
      const btnAddAsset = document.getElementById('btn-add-asset');
      if (btnAddAsset) {
        btnAddAsset.addEventListener('click', () => {
          this.openAssetModal(null, btnAddAsset);
        });
      }

      // 4. Asset table row actions (Edit / Delete / View Portfolio) via event delegation
      const assetTbody = document.getElementById('asset-tbody');
      if (assetTbody) {
        assetTbody.addEventListener('click', (e) => {
          const btnViewIbkr = e.target.closest('.btn-view-ibkr');
          if (btnViewIbkr) {
            const acc = btnViewIbkr.dataset.ibkrAcc || 'all';
            this.switchToIbkrTab(acc);
            return;
          }

          const btnEdit = e.target.closest('.btn-edit-asset');
          const btnDel = e.target.closest('.btn-delete-asset');

          if (btnEdit) {
            const assetId = btnEdit.dataset.assetId;
            this.openAssetModal(assetId, btnEdit);
          } else if (btnDel) {
            const assetId = btnDel.dataset.assetId;
            const assetObj = global.PFD.Assets ? global.PFD.Assets.getAssetById(assetId, this.state) : null;
            const name = assetObj?.asset?.name || 'this asset';
            this.showConfirmDialog('Delete Asset', `Are you sure you want to delete "${name}"?`, () => {
              if (global.PFD.Assets) {
                global.PFD.Assets.deleteAsset(assetId, this.state);
                this.renderDashboardMetrics();
                this.showToast(`Deleted asset "${name}"`, 'info', 2000);
              }
            }, btnDel);
          }
        });
      }

      // 5. Portfolio holdings table row actions (Edit / Delete) via event delegation
      const ibkrTbody = document.getElementById('ibkr-tbody');
      if (ibkrTbody) {
        ibkrTbody.addEventListener('click', (e) => {
          const btnEdit = e.target.closest('.btn-edit-holding');
          const btnDel = e.target.closest('.btn-delete-holding');

          if (btnEdit) {
            const holdingId = btnEdit.dataset.holdingId;
            this.openAssetModalForHolding(holdingId, btnEdit);
          } else if (btnDel) {
            const holdingId = btnDel.dataset.holdingId;
            const holdingObj = global.PFD.Assets ? global.PFD.Assets.getHoldingById(holdingId, this.state) : null;
            const sym = holdingObj?.holding?.symbol || 'this holding';
            const isRsu = !!holdingObj?.isRsu;
            const dlgTitle = isRsu ? 'Reset RSU Holding Shares' : 'Delete Portfolio Holding';
            const dlgMsg = isRsu
              ? `Reset "${sym}" RSU share count to 0 (restoring baseline valuation)?`
              : `Are you sure you want to delete holding "${sym}"?`;
            this.showConfirmDialog(dlgTitle, dlgMsg, () => {
              if (global.PFD.Assets) {
                const ok = global.PFD.Assets.deleteHolding(holdingId, this.state);
                this.renderDashboardMetrics();
                if (ok) {
                  this.showToast(isRsu ? `Reset RSU holding "${sym}" shares` : `Deleted holding "${sym}"`, 'info', 2000);
                } else {
                  this.showToast(`Could not delete holding "${sym}"`, 'warning', 2500);
                }
              }
            }, btnDel);
          }
        });
      }
    },

    /**
     * Populate Portfolio Type & Account dropdowns inside the unified Add Asset modal.
     */
    populateAssetCurrencySelect(selectId, otherInputId, preferredCurr = null) {
      const sel = document.getElementById(selectId);
      const otherInput = document.getElementById(otherInputId);
      if (!sel) return;

      const mainCurr = (this.state?.settings?.mainCurrency || this.state?.settings?.currency || 'EUR').trim();
      const secCurr = (this.state?.settings?.secondaryCurrency || '').trim();
      const pref = preferredCurr ? String(preferredCurr).trim() : mainCurr;

      const opts = [];
      [mainCurr, secCurr, pref].forEach(c => {
        if (c && !opts.includes(c)) opts.push(c);
      });

      let html = opts.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      html += `<option value="__other__">+ Add another currency...</option>`;
      sel.innerHTML = html;
      sel.value = opts.includes(pref) ? pref : (opts[0] || 'EUR');

      if (otherInput) {
        otherInput.classList.add('hidden');
        otherInput.required = false;
        otherInput.value = '';
      }

      if (!sel._boundOtherCurrency) {
        sel._boundOtherCurrency = true;
        sel.addEventListener('change', () => {
          if (!otherInput) return;
          const isOther = sel.value === '__other__';
          otherInput.classList.toggle('hidden', !isOther);
          otherInput.required = isOther;
          if (isOther) otherInput.focus();
          else otherInput.value = '';
        });
      }
    },

    resolveAssetCurrencyValue(selectId, otherInputId, fallback = 'EUR') {
      const sel = document.getElementById(selectId);
      const otherInput = document.getElementById(otherInputId);
      const safeFallback = /^[A-Z]{3}$/.test(String(fallback || '').toUpperCase()) ? String(fallback).toUpperCase() : 'EUR';
      if (!sel) return safeFallback;
      if (sel.value === '__other__') {
        const raw = (otherInput?.value || '').trim();
        if (!raw) return safeFallback;
        const upper = raw.toUpperCase();
        return /^[A-Z]{3}$/.test(upper) ? upper : safeFallback;
      }
      const val = String(sel.value || '').trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(val)) return val;
      return safeFallback;
    },

    populateAssetHoldingDropdowns(selectedPortfolioType = 'Brokerage', selectedAccountKey = 'main') {
      const pTypeSelect = document.getElementById('asset-holding-portfolio-type');
      const newPTypeInput = document.getElementById('asset-holding-new-portfolio');
      const accSelect = document.getElementById('asset-holding-account');
      const newAccInput = document.getElementById('asset-holding-new-account');
      if (!pTypeSelect || !accSelect) return;

      const Assets = global.PFD.Assets;
      const types = (Assets && typeof Assets.getPortfolioTypes === 'function')
        ? Assets.getPortfolioTypes(this.state)
        : ['Brokerage'];

      let typeOpts = '';
      types.forEach(t => {
        typeOpts += `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`;
      });
      typeOpts += `<option value="__new__">+ Add new portfolio...</option>`;
      pTypeSelect.innerHTML = typeOpts;

      if (selectedPortfolioType === '__new__') {
        pTypeSelect.value = '__new__';
      } else if (types.includes(selectedPortfolioType)) {
        pTypeSelect.value = selectedPortfolioType;
      } else {
        pTypeSelect.value = types[0] || 'Brokerage';
      }

      if (newPTypeInput) {
        const isNewType = pTypeSelect.value === '__new__';
        newPTypeInput.classList.toggle('hidden', !isNewType);
        newPTypeInput.required = isNewType && document.getElementById('asset-category')?.value === 'investmentHolding';
        if (!isNewType) newPTypeInput.value = '';
      }

      this.populateAssetHoldingAccounts(pTypeSelect.value, selectedAccountKey);
    },

    populateAssetHoldingAccounts(portfolioType, selectedAccountKey = null) {
      const accSelect = document.getElementById('asset-holding-account');
      const newAccInput = document.getElementById('asset-holding-new-account');
      if (!accSelect) return;

      const Assets = global.PFD.Assets;
      let accOpts = '';
      let validValues = [];

      if (portfolioType === 'RSU_VESTED') {
        accOpts += `<option value="rsu_vested">RSU - Vested (Liquid)</option>`;
        validValues = ['rsu_vested'];
      } else if (portfolioType === 'RSU_UNVESTED') {
        accOpts += `<option value="rsu_unvested">RSU - Unvested (Non-Liquid)</option>`;
        validValues = ['rsu_unvested'];
      } else if (portfolioType === '__new__') {
        accOpts += `<option value="__new__">+ Add new account...</option>`;
        validValues = ['__new__'];
      } else {
        const accounts = (Assets && typeof Assets.getPortfolioAccounts === 'function')
          ? Assets.getPortfolioAccounts(this.state, portfolioType)
          : [{ key: 'main', label: 'Main Account' }, { key: 'secondary', label: 'Secondary Portfolio' }];
        accounts.forEach(a => {
          accOpts += `<option value="${escapeHtml(a.key)}">${escapeHtml(a.label)}</option>`;
          validValues.push(a.key);
        });
        accOpts += `<option value="__new__">+ Add new account...</option>`;
        validValues.push('__new__');
      }

      accSelect.innerHTML = accOpts;

      if (selectedAccountKey && validValues.includes(selectedAccountKey)) {
        accSelect.value = selectedAccountKey;
      } else if (validValues.length > 0) {
        accSelect.value = validValues[0];
      }

      if (newAccInput) {
        const isNewAcc = accSelect.value === '__new__';
        newAccInput.classList.toggle('hidden', !isNewAcc);
        newAccInput.required = isNewAcc && document.getElementById('asset-category')?.value === 'investmentHolding';
        if (!isNewAcc) newAccInput.value = '';
      }
    },

    openAssetModalForHolding(holdingId, triggerEl = null) {
      this.assetModalTriggerEl = triggerEl;
      const modal = document.getElementById('modal-asset');
      const titleEl = document.getElementById('modal-asset-title');
      const idInput = document.getElementById('asset-id');
      const holdEditIdInput = document.getElementById('asset-holding-edit-id');
      const catInput = document.getElementById('asset-category');
      const symInput = document.getElementById('asset-holding-symbol');
      const nameInput = document.getElementById('asset-holding-name');
      const sharesInput = document.getElementById('asset-holding-shares');
      const priceInput = document.getElementById('asset-holding-last-price');
      const pCurrInput = document.getElementById('asset-holding-price-currency');
      const cbInput = document.getElementById('asset-holding-cost-basis');
      const unvestedInput = document.getElementById('asset-holding-unvested');

      if (!modal || !catInput) return;

      const found = global.PFD.Assets ? global.PFD.Assets.getHoldingById(holdingId, this.state) : null;
      if (!found || !found.holding) {
        this.openAssetModal(null, triggerEl);
        return;
      }

      const h = found.holding;
      if (titleEl) titleEl.textContent = found.isRsu ? 'Edit RSU Holding' : 'Edit Investment Holding';
      if (idInput) idInput.value = '';
      if (holdEditIdInput) holdEditIdInput.value = h.id || holdingId;
      catInput.value = 'investmentHolding';

      const pType = found.isRsu
        ? (found.accountKey === 'rsu_unvested' ? 'RSU_UNVESTED' : 'RSU_VESTED')
        : (found.portfolioType || h.portfolioType || 'Brokerage');
      const accKey = found.accountKey || 'main';
      this.populateAssetHoldingDropdowns(pType, accKey);

      if (symInput) symInput.value = h.symbol || '';
      if (nameInput) nameInput.value = h.name || '';
      if (sharesInput) sharesInput.value = h.shares !== undefined ? h.shares : '';
      if (priceInput) priceInput.value = h.lastPrice !== undefined ? h.lastPrice : '';
      this.populateAssetCurrencySelect('asset-holding-price-currency', 'asset-holding-price-currency-other', h.priceCurrency || (found.isRsu ? 'USD' : (this.state?.settings?.mainCurrency || 'EUR')));
      if (cbInput) {
        cbInput.value = h.costBasisNative !== undefined && h.shares > 0
          ? Math.round(h.costBasisNative * 100) / 100
          : (h.costBasis !== undefined && !found.isRsu ? h.costBasis : '');
      }
      if (unvestedInput) {
        unvestedInput.checked = Boolean(h.isUnvested || (found.isRsu && found.accountKey === 'rsu_unvested'));
      }

      this.updateAssetModalCategoryView('investmentHolding');
      modal.classList.remove('hidden');
      if (symInput) symInput.focus();
    },

    openAssetModal(assetId = null, triggerEl = null) {
      this.assetModalTriggerEl = triggerEl;
      const modal = document.getElementById('modal-asset');
      const titleEl = document.getElementById('modal-asset-title');
      const idInput = document.getElementById('asset-id');
      const holdEditIdInput = document.getElementById('asset-holding-edit-id');
      const nameInput = document.getElementById('asset-name');
      const catInput = document.getElementById('asset-category');
      const valInput = document.getElementById('asset-value');
      const currInput = document.getElementById('asset-currency');
      const instInput = document.getElementById('asset-institution');
      const noteInput = document.getElementById('asset-note');

      // Real Estate Inputs
      const mvInput = document.getElementById('asset-market-value');
      const mlInput = document.getElementById('asset-mortgage-left');
      const myInput = document.getElementById('asset-mortgage-years');
      const miInput = document.getElementById('asset-mortgage-interest');

      // RSU Holding Inputs
      const rsuSymInput = document.getElementById('asset-rsu-symbol');
      const rsuSharesInput = document.getElementById('asset-rsu-shares');
      const rsuPriceInput = document.getElementById('asset-rsu-last-price');
      const rsuCurrInput = document.getElementById('asset-rsu-price-currency');
      const rsuCbInput = document.getElementById('asset-rsu-cost-basis');

      // Investment Portfolio Holding Inputs
      const holdSymInput = document.getElementById('asset-holding-symbol');
      const holdNameInput = document.getElementById('asset-holding-name');
      const holdSharesInput = document.getElementById('asset-holding-shares');
      const holdPriceInput = document.getElementById('asset-holding-last-price');
      const holdPCurrInput = document.getElementById('asset-holding-price-currency');
      const holdCbInput = document.getElementById('asset-holding-cost-basis');

      if (!modal || !nameInput) return;

      // Guard: Redirect virtual portfolio rows to the Portfolio Holdings tab
      if (assetId && String(assetId).startsWith('ibkr_') && String(assetId).endsWith('_display')) {
        const rawTarget = String(assetId).replace(/^ibkr_/, '').replace(/_display$/, '') || 'all';
        const targetAcc = rawTarget === 'unvested' ? 'all' : rawTarget;
        this.switchToIbkrTab(targetAcc);
        return;
      }

      if (holdEditIdInput) holdEditIdInput.value = '';

      if (assetId) {
        const found = global.PFD.Assets ? global.PFD.Assets.getAssetById(assetId, this.state) : null;
        if (found && found.asset) {
          const a = found.asset;
          if (titleEl) titleEl.textContent = 'Edit Asset';
          idInput.value = a.id;
          nameInput.value = a.name || '';
          catInput.value = found.category || 'liquid';
          valInput.value = a.value !== undefined ? a.value : '';
          this.populateAssetCurrencySelect('asset-currency', 'asset-currency-other', a.currency || this.state?.settings?.mainCurrency || 'EUR');
          instInput.value = a.institution || '';
          noteInput.value = a.note || '';

          if (mvInput) mvInput.value = a.marketValue !== undefined ? a.marketValue : (a.value || '');
          if (mlInput) mlInput.value = a.mortgageLeft !== undefined ? a.mortgageLeft : '0';
          if (myInput) myInput.value = a.mortgageYears !== null && a.mortgageYears !== undefined ? a.mortgageYears : '';
          if (miInput) miInput.value = a.mortgageInterest !== null && a.mortgageInterest !== undefined ? a.mortgageInterest : '';

          if (rsuSymInput) rsuSymInput.value = a.symbol || '';
          if (rsuSharesInput) rsuSharesInput.value = a.shares !== undefined && a.shares !== null ? a.shares : 0;
          if (rsuPriceInput) rsuPriceInput.value = a.lastPrice !== undefined && a.lastPrice !== null ? a.lastPrice : '';
          if (rsuCurrInput) rsuCurrInput.value = a.priceCurrency || 'USD';
          if (rsuCbInput) rsuCbInput.value = a.costBasis !== undefined && a.costBasis !== null ? a.costBasis : '';
        }
      } else {
        if (titleEl) titleEl.textContent = 'Add Asset';
        idInput.value = '';
        nameInput.value = '';
        if (this.assetView.activeTab === 'ibkr') {
          catInput.value = 'investmentHolding';
        } else if (this.assetView.activeTab !== 'all' && ['liquid', 'nonLiquid', 'deposits', 'realEstate'].includes(this.assetView.activeTab)) {
          catInput.value = this.assetView.activeTab;
        } else {
          catInput.value = 'liquid';
        }
        valInput.value = '';
        const defaultMainCurr = this.state?.settings?.mainCurrency || this.state?.settings?.currency || 'EUR';
        this.populateAssetCurrencySelect('asset-currency', 'asset-currency-other', defaultMainCurr);
        this.populateAssetCurrencySelect('asset-holding-price-currency', 'asset-holding-price-currency-other', defaultMainCurr);
        instInput.value = '';
        noteInput.value = '';
        if (mvInput) mvInput.value = '';
        if (mlInput) mlInput.value = '';
        if (myInput) myInput.value = '';
        if (miInput) miInput.value = '';
        if (rsuSymInput) rsuSymInput.value = '';
        if (rsuSharesInput) rsuSharesInput.value = '';
        if (rsuPriceInput) rsuPriceInput.value = '';
        if (rsuCurrInput) rsuCurrInput.value = defaultMainCurr;
        if (rsuCbInput) rsuCbInput.value = '';

        // Reset investment holding inputs
        if (holdSymInput) holdSymInput.value = '';
        if (holdNameInput) holdNameInput.value = '';
        const holdUnvestedCb = document.getElementById('asset-holding-unvested');
        if (holdUnvestedCb) holdUnvestedCb.checked = false;
        if (holdSharesInput) holdSharesInput.value = '';
        if (holdPriceInput) holdPriceInput.value = '';
        if (holdCbInput) holdCbInput.value = '';
        const defaultAcc = this.assetView.ibkrFilter && this.assetView.ibkrFilter !== 'all' ? this.assetView.ibkrFilter : 'main';
        const defaultMeta = this.state?.assets?.portfolioMeta?.[defaultAcc];
        this.populateAssetHoldingDropdowns(defaultMeta?.portfolioType || 'Brokerage', defaultAcc);
      }

      this.updateAssetModalCategoryView(catInput.value);
      modal.classList.remove('hidden');
      catInput.focus();
    },

    /**
     * Dynamic show/hide and validation toggle for Standard Asset, Real Estate, RSU, and Investment Portfolio Holding views.
     * @param {string} category
     */
    updateAssetModalCategoryView(category) {
      const stdGroup = document.getElementById('group-standard-asset-fields');
      const holdGroup = document.getElementById('group-investment-holding-fields');
      const reGroup = document.getElementById('group-realestate-fields');
      const rsuGroup = document.getElementById('group-rsu-fields');
      const valGroup = document.getElementById('group-asset-value');
      const nameGroup = document.getElementById('group-asset-name');
      const valInput = document.getElementById('asset-value');
      const mvInput = document.getElementById('asset-market-value');
      const mlInput = document.getElementById('asset-mortgage-left');
      const eqCalc = document.getElementById('asset-equity-calc-val');
      const currInput = document.getElementById('asset-currency');
      const idInput = document.getElementById('asset-id');
      const nameInput = document.getElementById('asset-name');
      const saveBtn = document.getElementById('btn-save-asset');

      const holdSymInput = document.getElementById('asset-holding-symbol');
      const holdNameInput = document.getElementById('asset-holding-name');
      const holdSharesInput = document.getElementById('asset-holding-shares');
      const holdPriceInput = document.getElementById('asset-holding-last-price');
      const newPTypeInput = document.getElementById('asset-holding-new-portfolio');
      const newAccInput = document.getElementById('asset-holding-new-account');
      const pTypeSelect = document.getElementById('asset-holding-portfolio-type');
      const accSelect = document.getElementById('asset-holding-account');

      const isHolding = category === 'investmentHolding';
      const isRealEstate = category === 'realEstate';
      const assetId = idInput ? idInput.value : '';
      const assetName = (nameInput ? nameInput.value : '').toLowerCase();
      const isRsu = !isRealEstate && !isHolding && (
        /\brsu\b|vested stock|unvested stock/i.test(assetName)
      );

      if (stdGroup) stdGroup.classList.toggle('hidden', isHolding);
      if (holdGroup) holdGroup.classList.toggle('hidden', !isHolding);
      if (reGroup) reGroup.classList.toggle('hidden', !isRealEstate);
      if (rsuGroup) {
        if (isRsu) {
          rsuGroup.classList.remove('hidden');
          this.updateAssetRsuPreview();
        } else {
          rsuGroup.classList.add('hidden');
        }
      }
      if (valGroup) valGroup.classList.toggle('hidden', isRealEstate || isHolding);
      if (nameGroup) {
        nameGroup.classList.toggle('col-6', !isRealEstate);
        nameGroup.classList.toggle('col-12', isRealEstate);
      }

      // Toggle required attributes cleanly so browser validation matches active category
      if (nameInput) nameInput.required = !isHolding;
      if (valInput) {
        valInput.required = !isRealEstate && !isHolding;
        valInput.disabled = isRealEstate || isHolding;
      }
      if (mvInput) mvInput.required = isRealEstate;
      if (mlInput) mlInput.required = isRealEstate;

      const assetCurrOther = document.getElementById('asset-currency-other');
      if (assetCurrOther && currInput) {
        const needStdOther = !isHolding && currInput.value === '__other__';
        assetCurrOther.classList.toggle('hidden', !needStdOther);
        assetCurrOther.required = needStdOther;
      }

      const holdCurrSel = document.getElementById('asset-holding-price-currency');
      const holdCurrOther = document.getElementById('asset-holding-price-currency-other');
      if (holdCurrOther && holdCurrSel) {
        const needHoldOther = isHolding && holdCurrSel.value === '__other__';
        holdCurrOther.classList.toggle('hidden', !needHoldOther);
        holdCurrOther.required = needHoldOther;
      }

      if (holdSymInput) holdSymInput.required = isHolding;
      if (holdNameInput) holdNameInput.required = isHolding;
      if (holdSharesInput) holdSharesInput.required = isHolding;
      if (holdPriceInput) holdPriceInput.required = isHolding;
      if (newPTypeInput && pTypeSelect) {
        const needNewType = isHolding && pTypeSelect.value === '__new__';
        newPTypeInput.classList.toggle('hidden', !needNewType);
        newPTypeInput.required = needNewType;
      }
      if (newAccInput && accSelect) {
        const needNewAcc = isHolding && accSelect.value === '__new__';
        newAccInput.classList.toggle('hidden', !needNewAcc);
        newAccInput.required = needNewAcc;
      }

      if (saveBtn) {
        saveBtn.textContent = isHolding ? 'Save Holding' : 'Save Asset';
      }

      // Recalculate Real Estate preview (reflecting negative equity if mortgage > market value)
      if (isRealEstate && mvInput && mlInput && eqCalc) {
        const mv = parseFloat(mvInput.value) || 0;
        const ml = parseFloat(mlInput.value) || 0;
        const eq = mv - ml;
        const curr = this.resolveAssetCurrencyValue('asset-currency', 'asset-currency-other', this.state?.settings?.currency || 'EUR');
        const Models = global.PFD.Models;
        eqCalc.textContent = Models ? Models.formatCurrency(eq, curr) : `${eq.toFixed(2)} ${curr}`;
        eqCalc.style.color = eq < 0 ? 'var(--danger, #f87171)' : '#10b981';
      }
    },

    updateAssetRsuPreview() {
      const sharesInput = document.getElementById('asset-rsu-shares');
      const priceInput = document.getElementById('asset-rsu-last-price');
      const pCurrInput = document.getElementById('asset-rsu-price-currency');
      const valInput = document.getElementById('asset-value');
      const previewEl = document.getElementById('asset-rsu-calc-val');
      if (!sharesInput || !priceInput || !previewEl) return;

      const shares = Math.max(0, parseFloat(sharesInput.value) || 0);
      const lastPrice = Math.max(0, parseFloat(priceInput.value) || 0);
      const priceCurr = (pCurrInput ? pCurrInput.value : 'USD').toUpperCase();
      const holdingCurr = priceCurr;
      const assetCurr = this.resolveAssetCurrencyValue('asset-currency', 'asset-currency-other', this.state?.settings?.currency || 'EUR');
      const Models = global.PFD.Models;
      const rates = this.state?.exchangeRates;

      if (shares > 0) {
        const mvNative = shares * lastPrice;
        const valTarget = Models ? Models.convertCurrency(mvNative, holdingCurr, assetCurr, rates) : mvNative;
        if (valInput) valInput.value = (Math.round(valTarget * 100) / 100).toFixed(2);
        const nativeFormatted = Models ? Models.formatCurrency(mvNative, holdingCurr) : `${mvNative.toFixed(2)} ${holdingCurr}`;
        const targetFormatted = Models ? Models.formatCurrency(valTarget, assetCurr) : `${valTarget.toFixed(2)} ${assetCurr}`;
        previewEl.textContent = holdingCurr === assetCurr ? targetFormatted : `${nativeFormatted} (${targetFormatted})`;
      } else {
        previewEl.textContent = '0 shares (using baseline valuation)';
      }
    },

    closeAssetModal() {
      const modal = document.getElementById('modal-asset');
      if (modal) modal.classList.add('hidden');
      if (this.assetModalTriggerEl) {
        this.assetModalTriggerEl.focus();
        this.assetModalTriggerEl = null;
      }
    },

    bindAssetModals() {
      // Asset modal cancel, close & backdrop click
      const assetModal = document.getElementById('modal-asset');
      const btnCloseAsset = document.getElementById('btn-close-asset-modal');
      const btnCancelAsset = document.getElementById('btn-cancel-asset-modal');
      if (btnCloseAsset) btnCloseAsset.addEventListener('click', () => this.closeAssetModal());
      if (btnCancelAsset) btnCancelAsset.addEventListener('click', () => this.closeAssetModal());
      if (assetModal) {
        assetModal.addEventListener('click', (e) => {
          if (e.target === assetModal) this.closeAssetModal();
        });
      }

      // Real Estate & RSU dynamic category change & live calculation
      const catInput = document.getElementById('asset-category');
      const nameInput = document.getElementById('asset-name');
      if (catInput) {
        catInput.addEventListener('change', () => {
          this.updateAssetModalCategoryView(catInput.value);
        });
      }
      if (nameInput) {
        nameInput.addEventListener('input', () => {
          if (catInput) this.updateAssetModalCategoryView(catInput.value);
        });
      }

      const mvInput = document.getElementById('asset-market-value');
      const mlInput = document.getElementById('asset-mortgage-left');
      const currInput = document.getElementById('asset-currency');
      const currOtherInput = document.getElementById('asset-currency-other');
      const updateCalc = () => {
        if (catInput && catInput.value === 'realEstate') {
          this.updateAssetModalCategoryView('realEstate');
        }
        this.updateAssetRsuPreview();
      };
      if (mvInput) mvInput.addEventListener('input', updateCalc);
      if (mlInput) mlInput.addEventListener('input', updateCalc);
      if (currInput) currInput.addEventListener('change', updateCalc);
      if (currOtherInput) currOtherInput.addEventListener('input', updateCalc);

      // RSU live calculation in Asset Modal
      const rsuSharesInput = document.getElementById('asset-rsu-shares');
      const rsuPriceInput = document.getElementById('asset-rsu-last-price');
      const rsuCurrInput = document.getElementById('asset-rsu-price-currency');
      if (rsuSharesInput) rsuSharesInput.addEventListener('input', () => this.updateAssetRsuPreview());
      if (rsuPriceInput) rsuPriceInput.addEventListener('input', () => this.updateAssetRsuPreview());
      if (rsuCurrInput) rsuCurrInput.addEventListener('change', () => this.updateAssetRsuPreview());

      // Investment Holding portfolio type & account dropdown dynamic handlers inside #modal-asset
      const assetHoldPType = document.getElementById('asset-holding-portfolio-type');
      const assetHoldNewPType = document.getElementById('asset-holding-new-portfolio');
      const assetHoldAcc = document.getElementById('asset-holding-account');
      const assetHoldNewAcc = document.getElementById('asset-holding-new-account');

      if (assetHoldPType) {
        assetHoldPType.addEventListener('change', () => {
          const val = assetHoldPType.value;
          const isNew = val === '__new__';
          if (assetHoldNewPType) {
            assetHoldNewPType.classList.toggle('hidden', !isNew);
            assetHoldNewPType.required = isNew;
            if (isNew) assetHoldNewPType.focus();
          }
          this.populateAssetHoldingAccounts(val, isNew ? '__new__' : null);
          if (val === 'RSU_VESTED' || val === 'RSU_UNVESTED') {
            const pCurrEl = document.getElementById('asset-holding-price-currency');
            if (pCurrEl) pCurrEl.value = 'USD';
          }
        });
      }

      if (assetHoldAcc) {
        assetHoldAcc.addEventListener('change', () => {
          const isNew = assetHoldAcc.value === '__new__';
          if (assetHoldNewAcc) {
            assetHoldNewAcc.classList.toggle('hidden', !isNew);
            assetHoldNewAcc.required = isNew;
            if (isNew) assetHoldNewAcc.focus();
          }
        });
      }

      // Asset modal submit (handles both Standard Assets & Investment Portfolio Holdings)
      const formAsset = document.getElementById('form-asset');
      if (formAsset) {
        formAsset.addEventListener('submit', (e) => {
          e.preventDefault();
          const category = document.getElementById('asset-category').value;

          // Branch A: Investment Portfolio Holding flow
          if (category === 'investmentHolding') {
            const holdEditId = (document.getElementById('asset-holding-edit-id')?.value || '').trim();
            const pTypeRaw = document.getElementById('asset-holding-portfolio-type')?.value || 'Brokerage';
            const newPType = (document.getElementById('asset-holding-new-portfolio')?.value || '').trim();
            const accRaw = document.getElementById('asset-holding-account')?.value || 'main';
            const newAcc = (document.getElementById('asset-holding-new-account')?.value || '').trim();

            const portfolioType = pTypeRaw === '__new__' ? (newPType || 'Custom Portfolio') : pTypeRaw;
            let accountKey = accRaw;
            let accountLabel = accRaw;

            if (portfolioType === 'RSU_VESTED' || portfolioType === 'RSU_UNVESTED') {
              accountKey = portfolioType === 'RSU_UNVESTED' ? 'rsu_unvested' : 'rsu_vested';
              accountLabel = accountKey === 'rsu_unvested' ? 'RSU - Unvested' : 'RSU - Vested';
            } else if (accRaw === '__new__' || pTypeRaw === '__new__') {
              accountLabel = newAcc || 'Main Account';
              if (global.PFD.Assets && typeof global.PFD.Assets.registerPortfolioAccount === 'function') {
                accountKey = global.PFD.Assets.registerPortfolioAccount(portfolioType, accountLabel, this.state);
              }
            } else {
              const meta = this.state?.assets?.portfolioMeta?.[accountKey];
              accountLabel = meta ? meta.label : (accountKey === 'secondary' ? 'Secondary Portfolio' : (accountKey === 'main' ? 'Main Account' : accountKey));
            }

            const defaultMainCurr = this.state?.settings?.mainCurrency || this.state?.settings?.currency || 'EUR';
            const priceCurrSel = document.getElementById('asset-holding-price-currency');
            const priceCurrOther = document.getElementById('asset-holding-price-currency-other');
            if (priceCurrSel && priceCurrSel.value === '__other__') {
              const rawC = (priceCurrOther?.value || '').trim();
              if (!/^[A-Za-z]{3}$/.test(rawC)) {
                this.showToast('Please enter a valid 3-letter currency code (e.g. EUR, USD, GBP).', 'warning', 2500);
                return;
              }
            }
            const priceCurr = this.resolveAssetCurrencyValue('asset-holding-price-currency', 'asset-holding-price-currency-other', defaultMainCurr);
            const baseCurr = priceCurr;
            const symbolVal = (document.getElementById('asset-holding-symbol')?.value || '').toUpperCase().trim();
            const sharesRaw = parseFloat(document.getElementById('asset-holding-shares')?.value);
            const lastPriceRaw = parseFloat(document.getElementById('asset-holding-last-price')?.value);
            const cbRaw = document.getElementById('asset-holding-cost-basis')?.value;
            const cbParsed = (cbRaw !== '' && cbRaw !== undefined) ? parseFloat(cbRaw) : undefined;

            if (!symbolVal) {
              this.showToast('Please enter a ticker symbol.', 'warning', 2500);
              return;
            }
            if (!Number.isFinite(sharesRaw) || sharesRaw < 0 || !Number.isFinite(lastPriceRaw) || lastPriceRaw < 0) {
              this.showToast('Shares and price must be valid non-negative numbers.', 'warning', 2500);
              return;
            }
            if (cbParsed !== undefined && (!Number.isFinite(cbParsed) || cbParsed < 0)) {
              this.showToast('Cost basis must be a valid non-negative number.', 'warning', 2500);
              return;
            }

            const isUnvestedHolding = Boolean(document.getElementById('asset-holding-unvested')?.checked);
            if (portfolioType === 'RSU_VESTED' && isUnvestedHolding) {
              accountKey = 'rsu_unvested';
              accountLabel = 'RSU - Unvested';
            } else if (portfolioType === 'RSU_UNVESTED' && !isUnvestedHolding) {
              accountKey = 'rsu_vested';
              accountLabel = 'RSU - Vested';
            }

            const holdingData = {
              account: accountKey,
              accountLabel,
              portfolioType,
              symbol: symbolVal,
              name: (document.getElementById('asset-holding-name')?.value || '').trim(),
              shares: sharesRaw,
              lastPrice: lastPriceRaw,
              priceCurrency: priceCurr,
              currency: baseCurr,
              costBasis: cbParsed,
              isUnvested: isUnvestedHolding
            };

            if (global.PFD.Assets) {
              if (holdEditId) {
                global.PFD.Assets.updateHolding(holdEditId, holdingData, this.state);
                this.showToast(`Updated holding "${holdingData.symbol}" (${portfolioType} · ${accountLabel})`, 'success', 2500);
              } else {
                global.PFD.Assets.addHolding(holdingData, this.state);
                this.showToast(`Added holding "${holdingData.symbol}" to ${portfolioType} · ${accountLabel}`, 'success', 2500);
              }
              if (holdingData.shares > 0) {
                this.checkDailyPortfolioValuations(true);
              }
            }

            this.closeAssetModal();
            this.renderDashboardMetrics();
            return;
          }

          // Branch B: Standard Asset (Liquid, Non-Liquid, Deposits, Real Estate)
          const id = document.getElementById('asset-id').value.trim();
          const defaultMainCurr = this.state?.settings?.mainCurrency || this.state?.settings?.currency || 'EUR';
          const stdCurrSel = document.getElementById('asset-currency');
          const stdCurrOther = document.getElementById('asset-currency-other');
          if (stdCurrSel && stdCurrSel.value === '__other__') {
            const rawC = (stdCurrOther?.value || '').trim();
            if (!/^[A-Za-z]{3}$/.test(rawC)) {
              this.showToast('Please enter a valid 3-letter currency code (e.g. EUR, USD, GBP).', 'warning', 2500);
              return;
            }
          }
          const currency = this.resolveAssetCurrencyValue('asset-currency', 'asset-currency-other', defaultMainCurr);

          const assetNameVal = document.getElementById('asset-name').value.trim();
          if (!assetNameVal) {
            this.showToast('Please enter an asset name.', 'warning', 2500);
            return;
          }

          let value = parseFloat(document.getElementById('asset-value').value);
          let marketValue = undefined;
          let mortgageLeft = undefined;
          let mortgageYears = null;
          let mortgageInterest = null;

          if (category === 'realEstate') {
            marketValue = parseFloat(document.getElementById('asset-market-value').value);
            mortgageLeft = parseFloat(document.getElementById('asset-mortgage-left').value);
            if (!Number.isFinite(marketValue) || marketValue < 0 || !Number.isFinite(mortgageLeft) || mortgageLeft < 0) {
              this.showToast('Market value and remaining mortgage must be valid non-negative numbers.', 'warning', 2500);
              return;
            }
            const yearsRaw = document.getElementById('asset-mortgage-years').value.trim();
            mortgageYears = yearsRaw !== '' && !isNaN(Number(yearsRaw)) ? Number(yearsRaw) : null;
            const interestRaw = document.getElementById('asset-mortgage-interest').value.trim();
            mortgageInterest = interestRaw !== '' && !isNaN(Number(interestRaw)) ? Number(interestRaw) : null;
            if ((mortgageYears !== null && (!Number.isFinite(mortgageYears) || mortgageYears < 0)) ||
                (mortgageInterest !== null && (!Number.isFinite(mortgageInterest) || mortgageInterest < 0))) {
              this.showToast('Mortgage years and interest rate must be non-negative numbers.', 'warning', 2500);
              return;
            }
            // Net Equity is the effective value (reflecting negative equity when mortgage > market value)
            value = marketValue - mortgageLeft;
          } else {
            if (!Number.isFinite(value) || value < 0) {
              this.showToast('Please enter a valid non-negative asset value.', 'warning', 2500);
              return;
            }
          }

          const data = {
            name: assetNameVal,
            category,
            value,
            currency,
            institution: document.getElementById('asset-institution').value.trim(),
            note: document.getElementById('asset-note').value.trim()
          };

          const rsuGroup = document.getElementById('group-rsu-fields');
          if (rsuGroup && !rsuGroup.classList.contains('hidden')) {
            const rsuSym = document.getElementById('asset-rsu-symbol')?.value.trim();
            const rsuShares = parseFloat(document.getElementById('asset-rsu-shares')?.value) || 0;
            const rsuPrice = parseFloat(document.getElementById('asset-rsu-last-price')?.value) || 0;
            const rsuPCurr = document.getElementById('asset-rsu-price-currency')?.value || 'USD';
            const rsuCbRaw = document.getElementById('asset-rsu-cost-basis')?.value.trim();
            const rsuCb = rsuCbRaw !== '' && rsuCbRaw !== undefined ? parseFloat(rsuCbRaw) : null;
            if (!Number.isFinite(rsuShares) || rsuShares < 0 || !Number.isFinite(rsuPrice) || rsuPrice < 0 || (rsuCb !== null && (!Number.isFinite(rsuCb) || rsuCb < 0))) {
              this.showToast('RSU shares, price, and cost basis must be non-negative numbers.', 'warning', 2500);
              return;
            }
            data.isRsu = true;
            data.symbol = (rsuSym || 'RSU').toUpperCase();
            data.shares = rsuShares;
            data.lastPrice = rsuPrice;
            data.priceCurrency = rsuPCurr;
            data.costBasis = rsuCb;
          }

          if (category === 'realEstate') {
            data.marketValue = marketValue;
            data.mortgageLeft = mortgageLeft;
            data.mortgageYears = mortgageYears;
            data.mortgageInterest = mortgageInterest;
          }

          if (global.PFD.Assets) {
            if (id) {
              global.PFD.Assets.updateAsset(id, data, this.state);
              this.showToast(`Updated asset "${data.name}"`, 'success', 2000);
            } else {
              global.PFD.Assets.addAsset(data, this.state);
              this.showToast(`Added new asset "${data.name}"`, 'success', 2000);
            }
            if (data.isRsu && data.shares > 0) {
              this.checkDailyRsuValuations(true);
            }
          }

          this.closeAssetModal();
          this.renderDashboardMetrics();
        });
      }
    },

    /**
     * Bind 10/20/30-Year Projections Controls & Sliders
     */
    bindProjectionsControls() {
      // 1. Scenario selector buttons
      const scenarioBtns = document.querySelectorAll('[data-proj-scenario]');
      scenarioBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          scenarioBtns.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.projView.scenario = btn.dataset.projScenario || 'total';
          this.projView.contributionOverride = null; // reset to scenario default
          this.renderProjectionsCard(true);
        });
      });

      // 2. Return rate slider
      const returnSlider = document.getElementById('slider-return-rate');
      if (returnSlider) {
        returnSlider.addEventListener('input', (e) => {
          this.projView.returnRate = parseFloat(e.target.value) / 100.0;
          this.renderProjectionsCard(false);
        });
      }

      // 3. Monthly contribution direct input
      const contribInput = document.getElementById('input-contribution');
      if (contribInput) {
        contribInput.addEventListener('input', (e) => {
          const raw = String(e.target.value || '').trim();
          if (raw === '') {
            this.projView.contributionOverride = 0;
          } else {
            const parsed = parseFloat(raw);
            if (!isNaN(parsed) && Number.isFinite(parsed)) {
              this.projView.contributionOverride = Math.max(0, parsed);
            }
          }
          this.renderProjectionsCard(false);
        });
      }

      // 4. Reset projections button
      const btnReset = document.getElementById('btn-reset-projections');
      if (btnReset) {
        btnReset.addEventListener('click', (e) => {
          e.preventDefault();
          this.projView.returnRate = 0.07;
          this.projView.contributionOverride = null;
          this.renderProjectionsCard(true);
          this.showToast('Reset projections to scenario defaults', 'info', 1500);
        });
      }
    },

    /**
     * Render Projections Card (Sliders, Milestones, and Area Chart)
     */
    renderProjectionsCard(updateSliderElements = true) {
      if (!this.state) return;
      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const Projections = global.PFD.Projections;
      const Charts = global.PFD.Charts;
      if (!Projections) return;

      const scenario = this.projView.scenario || 'total';
      const rate = this.projView.returnRate !== undefined ? this.projView.returnRate : 0.07;
      // Single pass: getMilestonesData computes scenario config + milestones in one computeNetWorth call
      const milestones = Projections.getMilestonesData(
        this.state,
        scenario,
        rate,
        this.projView.contributionOverride,
        activeCurr,
        rates
      );
      const defaults = milestones.config || Projections.getScenarioDefaults(this.state, scenario, activeCurr, rates);
      const pmt = milestones.PMT;

      // Update scenario description
      const descEl = document.getElementById('proj-scenario-desc');
      if (descEl) {
        descEl.textContent = defaults.description;
      }

      // Update scenario buttons active state
      document.querySelectorAll('[data-proj-scenario]').forEach(btn => {
        if (btn.dataset.projScenario === scenario) btn.classList.add('active');
        else btn.classList.remove('active');
      });

      // Update return rate display and slider
      const rateValEl = document.getElementById('proj-val-rate');
      if (rateValEl) rateValEl.textContent = `${(rate * 100).toFixed(1)}%`;

      const returnSlider = document.getElementById('slider-return-rate');
      if (returnSlider && updateSliderElements) {
        returnSlider.value = (rate * 100).toFixed(1);
      }

      // Update contribution direct input, currency suffix, and formatted readout
      const contribInput = document.getElementById('input-contribution');
      if (contribInput && updateSliderElements) {
        const roundedPmt = Math.round(pmt * 100) / 100;
        contribInput.value = String(roundedPmt);
      }

      const pmtSuffixEl = document.getElementById('proj-pmt-curr-suffix');
      if (pmtSuffixEl) {
        pmtSuffixEl.textContent = `${activeCurr} / mo`;
      }

      const pmtValEl = document.getElementById('proj-val-pmt');
      if (pmtValEl) {
        const formattedPmt = Math.round(pmt).toLocaleString('en-US').replace(/,/g, ' ');
        pmtValEl.textContent = `${formattedPmt} ${activeCurr} / mo`;
      }

      // Milestones already computed in single pass above

      const formatCompactAmt = (val) => {
        const abs = Math.abs(val);
        if (abs >= 1e12) return `${(val / 1e12).toFixed(2)}T`;
        if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
        return `${(val / 1e6).toFixed(2)}M`;
      };
      const formatM = (val) => {
        const abs = Math.abs(val);
        if (abs >= 1e12) return `~${(val / 1e12).toFixed(2)} T ${activeCurr}`;
        if (abs >= 1e9) return `~${(val / 1e9).toFixed(2)} B ${activeCurr}`;
        return `~${(val / 1e6).toFixed(2)} M ${activeCurr}`;
      };
      const formatSub = (m) => {
        const c = formatCompactAmt(m.totalContributions);
        const i = formatCompactAmt(m.interestEarned);
        return `Contrib: ${c} | Interest: +${i}`;
      };

      const stat10y = document.getElementById('proj-stat-10y');
      const sub10y = document.getElementById('proj-sub-10y');
      if (stat10y) stat10y.textContent = formatM(milestones.y10.futureValue);
      if (sub10y) sub10y.textContent = formatSub(milestones.y10);

      const stat20y = document.getElementById('proj-stat-20y');
      const sub20y = document.getElementById('proj-sub-20y');
      if (stat20y) stat20y.textContent = formatM(milestones.y20.futureValue);
      if (sub20y) sub20y.textContent = formatSub(milestones.y20);

      const stat30y = document.getElementById('proj-stat-30y');
      const sub30y = document.getElementById('proj-sub-30y');
      if (stat30y) stat30y.textContent = formatM(milestones.y30.futureValue);
      if (sub30y) sub30y.textContent = formatSub(milestones.y30);

      // Extra stat box (Secondary 30y portfolio)
      const statExtra = document.getElementById('proj-stat-extra');
      const subExtra = document.getElementById('proj-sub-extra');
      const labelExtra = document.getElementById('proj-label-extra');
      if (statExtra && subExtra) {
        if (scenario === 'secondary') {
          if (labelExtra) labelExtra.textContent = 'Secondary (30y)';
          statExtra.textContent = formatM(milestones.y30.futureValue);
          subExtra.textContent = formatSub(milestones.y30);
        } else {
          if (labelExtra) labelExtra.textContent = 'Secondary (30y)';
          const sec30 = milestones.secondary30 || milestones.y30;
          const secDefaults = (typeof Projections.getScenarioDefaults === 'function')
            ? Projections.getScenarioDefaults(this.state, 'secondary', activeCurr, rates)
            : { defaultPMT: 0 };
          const secMonthlyPmt = Number(secDefaults?.defaultPMT) || 0;
          statExtra.textContent = formatM(sec30.futureValue);
          subExtra.textContent = `Secondary portfolio (${Math.round(secMonthlyPmt).toLocaleString('en-US').replace(/,/g, ' ')} ${activeCurr}/mo)`;
        }
      }

      // Compute 31-point trajectory and render Area Chart
      const trajectory = Projections.computeTrajectory(defaults.P0, pmt, rate, 30);
      if (Charts && typeof Charts.renderAreaChart === 'function') {
        Charts.renderAreaChart('#chart-projections-area', trajectory, {
          currency: activeCurr,
          horizonYears: 30
        });
      }
    },

    /**
     * Bind Recurring Expense Controls & Smart Suggestion Actions
     */
    bindRecurringControls() {
      // 1. Group filter buttons (All, Fixed, Investment, Subscription)
      const groupTabs = document.querySelectorAll('.rec-tab-btn');
      groupTabs.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          groupTabs.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.recView.groupFilter = btn.dataset.recGroup || 'all';
          this.renderRecurringTable();
        });
      });

      // 1b. Sortable Column Headers for Recurring Budget Table (#recurring-table)
      const recSortHeaders = document.querySelectorAll('#recurring-table th.th-sortable[data-rec-sort]');
      const alphaRecCols = new Set(['name', 'group', 'paidFrom']);
      recSortHeaders.forEach(th => {
        th.addEventListener('click', () => {
          const col = th.getAttribute('data-rec-sort');
          if (!col) return;
          if (this.recView.sortColumn === col) {
            this.recView.sortDirection = this.recView.sortDirection === 'asc' ? 'desc' : 'asc';
          } else {
            this.recView.sortColumn = col;
            this.recView.sortDirection = alphaRecCols.has(col) ? 'asc' : 'desc';
          }
          this.renderRecurringTable();
        });
      });

      // 2. Add Recurring Item button
      const btnAddRec = document.getElementById('btn-add-recurring');
      if (btnAddRec) {
        btnAddRec.addEventListener('click', () => {
          this.openRecurringModal(null, btnAddRec);
        });
      }

      // 3. Smart Suggestion Actions (Accept, Edit, Dismiss) via delegation
      const sugContainer = document.getElementById('suggestions-container');
      if (sugContainer) {
        sugContainer.addEventListener('click', (e) => {
          const btnAccept = e.target.closest('.btn-accept-sug');
          const btnEdit = e.target.closest('.btn-edit-sug');
          const btnDismiss = e.target.closest('.btn-dismiss-sug');

          if (btnAccept) {
            const sugId = btnAccept.dataset.sugId;
            if (global.PFD.Recurring) {
              global.PFD.Recurring.acceptSuggestion(sugId, this.state);
              this.renderDashboardMetrics();
              this.showToast('Smart suggestion accepted and applied to recurring budget', 'success', 3000);
            }
            return;
          }

          if (btnEdit) {
            const sugId = btnEdit.dataset.sugId;
            if (global.PFD.Recurring) {
              const sugs = global.PFD.Recurring.generateSuggestions(this.state.transactions || [], this.state);
              const targetSug = sugs.find(s => s.id === sugId);
              if (targetSug) {
                this.openRecurringModalFromSuggestion(targetSug, btnEdit);
              }
            }
            return;
          }

          if (btnDismiss) {
            const sugId = btnDismiss.dataset.sugId;
            if (global.PFD.Recurring) {
              global.PFD.Recurring.dismissSuggestion(sugId, this.state);
              this.renderDashboardMetrics();
              this.showToast('Suggestion dismissed', 'info', 2000);
            }
            return;
          }
        });
      }

      // 4. Recurring Items Table actions (Active toggle, Edit, Delete) via delegation
      const recTbody = document.getElementById('recurring-tbody');
      if (recTbody) {
        recTbody.addEventListener('change', (e) => {
          if (e.target.classList.contains('rec-active-toggle')) {
            const itemId = e.target.dataset.recId;
            if (global.PFD.Recurring) {
              const newActive = global.PFD.Recurring.toggleRecurringActive(itemId, this.state);
              this.renderDashboardMetrics();
              this.showToast(newActive ? 'Recurring item activated' : 'Recurring item paused', 'info', 2000);
            }
          }
        });

        recTbody.addEventListener('click', (e) => {
          const btnAi = e.target.closest('.btn-ai-rec-breakdown');
          const btnEdit = e.target.closest('.btn-edit-rec');
          const btnDelete = e.target.closest('.btn-delete-rec');

          if (btnAi) {
            const itemId = btnAi.dataset.recId;
            if (itemId) {
              this.openAiRecurringBreakdownModal(itemId, btnAi);
            }
            return;
          }

          if (btnEdit) {
            const itemId = btnEdit.dataset.recId;
            const item = (this.state.recurring || []).find(r => r.id === itemId);
            if (item) {
              this.openRecurringModal(item, btnEdit);
            }
            return;
          }

          if (btnDelete) {
            const itemId = btnDelete.dataset.recId;
            const item = (this.state.recurring || []).find(r => r.id === itemId);
            const itemName = item ? item.name : 'this item';

            this.showConfirmDialog(
              'Delete Recurring Item',
              `Are you sure you want to delete "${itemName}" from recurring budget?`,
              () => {
                if (global.PFD.Recurring) {
                  global.PFD.Recurring.deleteRecurringItem(itemId, this.state);
                  this.renderDashboardMetrics();
                  this.showToast(`Deleted "${itemName}"`, 'info', 2500);
                }
              },
              btnDelete
            );
          }
        });
      }
    },

    /**
     * Bind Recurring Item Modal Form & Controls
     */
    bindRecurringModal() {
      const modal = document.getElementById('modal-recurring');
      const form = document.getElementById('form-recurring');
      const btnClose = document.getElementById('btn-close-rec-modal');
      const btnCancel = document.getElementById('btn-cancel-rec-modal');
      const recCurrSelect = document.getElementById('rec-currency');
      const recCadenceSelect = document.getElementById('rec-cadence');
      const recAmountInput = document.getElementById('rec-amount');

      if (recCurrSelect) {
        recCurrSelect.addEventListener('change', () => this.updateRecurringAmountCadenceUI());
      }
      if (recCadenceSelect) {
        recCadenceSelect.addEventListener('change', () => this.updateRecurringAmountCadenceUI());
      }
      if (recAmountInput) {
        recAmountInput.addEventListener('input', () => this.updateRecurringAmountCadenceUI());
      }

      const close = () => this.closeRecurringModal();

      if (btnClose) btnClose.addEventListener('click', close);
      if (btnCancel) btnCancel.addEventListener('click', close);
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) close();
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const id = document.getElementById('rec-id').value;
          const name = document.getElementById('rec-name').value.trim();
          const group = document.getElementById('rec-group').value;
          const amount = parseFloat(document.getElementById('rec-amount').value);
          const paidFrom = document.getElementById('rec-paid-from').value;
          const currency = document.getElementById('rec-currency').value;
          const cadenceEl = document.getElementById('rec-cadence');
          const cadence = cadenceEl ? cadenceEl.value : 'monthly';
          const active = document.getElementById('rec-active').checked;
          const notes = document.getElementById('rec-notes').value.trim();

          if (!name) {
            this.showToast('Please enter an item name', 'error', 3000);
            return;
          }
          if (!Number.isFinite(amount) || amount < 0) {
            this.showToast('Please enter a valid non-negative amount.', 'warning', 2500);
            return;
          }

          const pendingSugId = form.dataset.pendingSugId;
          const aiMeta = pendingSugId
            ? {
                aiCsvDerived: true,
                aiCsvAction: id ? 'adjusted' : 'added',
                aiCsvExplanation: notes || 'Adjusted automatically from Smart Suggestion CSV analysis.'
              }
            : {};

          if (id) {
            // Update existing item
            if (global.PFD.Recurring) {
              global.PFD.Recurring.updateRecurringItem(id, Object.assign({ name, group, amount, paidFrom, currency, cadence, active, notes }, aiMeta), this.state);
              this.showToast(`Updated "${name}"`, 'success', 2500);
            }
          } else {
            // Add new item
            if (global.PFD.Recurring) {
              global.PFD.Recurring.addRecurringItem(Object.assign({ name, group, amount, paidFrom, currency, cadence, active, notes }, aiMeta), this.state);
              this.showToast(`Added "${name}" to ${group}`, 'success', 2500);
            }
          }

          // If modal had an associated suggestion being customized, dismiss it
          if (pendingSugId && global.PFD.Recurring) {
            global.PFD.Recurring.dismissSuggestion(pendingSugId, this.state);
            delete form.dataset.pendingSugId;
          }

          this.closeRecurringModal();
          this.renderDashboardMetrics();
          if (id) {
            const newEditBtn = document.querySelector(`#row-${escapeCssIdent(id)} .btn-edit-rec`);
            if (newEditBtn) newEditBtn.focus();
          }
        });
      }
    },

    openRecurringModal(item, triggerEl = null) {
      if (typeof item === 'string') {
        item = (this.state?.recurring || []).find(r => r.id === item) || null;
      }
      this.recModalTriggerEl = triggerEl || document.activeElement;
      const modal = document.getElementById('modal-recurring');
      const titleEl = document.getElementById('modal-recurring-title');
      const form = document.getElementById('form-recurring');
      if (form) delete form.dataset.pendingSugId;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const currLabel = document.getElementById('rec-curr-label');
      const itemCurr = (item && item.currency) ? item.currency : activeCurr;
      if (currLabel) currLabel.textContent = itemCurr;

      const cadenceEl = document.getElementById('rec-cadence');

      if (item) {
        if (titleEl) titleEl.textContent = 'Edit Recurring Item';
        document.getElementById('rec-id').value = item.id || '';
        document.getElementById('rec-name').value = item.name || '';
        document.getElementById('rec-group').value = item.group || 'subscription';
        document.getElementById('rec-amount').value = item.amount !== undefined ? item.amount : '';
        document.getElementById('rec-paid-from').value = item.paidFrom || 'credit';
        this.ensureCurrencyOption(document.getElementById('rec-currency'), itemCurr);
        document.getElementById('rec-currency').value = itemCurr;
        if (cadenceEl) cadenceEl.value = item.cadence || 'monthly';
        document.getElementById('rec-active').checked = item.active !== false;
        document.getElementById('rec-notes').value = item.notes || '';
      } else {
        if (titleEl) titleEl.textContent = 'Add Recurring Item';
        document.getElementById('rec-id').value = '';
        document.getElementById('rec-name').value = '';
        document.getElementById('rec-group').value = this.recView.groupFilter !== 'all' ? this.recView.groupFilter : 'subscription';
        document.getElementById('rec-amount').value = '';
        document.getElementById('rec-paid-from').value = 'credit';
        this.ensureCurrencyOption(document.getElementById('rec-currency'), activeCurr);
        document.getElementById('rec-currency').value = activeCurr;
        if (cadenceEl) cadenceEl.value = 'monthly';
        document.getElementById('rec-active').checked = true;
        document.getElementById('rec-notes').value = '';
      }

      this.updateRecurringAmountCadenceUI();

      if (modal) modal.classList.remove('hidden');
      const nameInput = document.getElementById('rec-name');
      if (nameInput) setTimeout(() => nameInput.focus(), 50);
    },

    /**
     * Update recurring modal amount label (Monthly / Quarterly / Bi-Annual / Annual)
     * and live monthly-equivalent preview based on selected Renewal Cadence & Currency.
     */
    updateRecurringAmountCadenceUI() {
      const cadenceEl = document.getElementById('rec-cadence');
      const currEl = document.getElementById('rec-currency');
      const amountEl = document.getElementById('rec-amount');
      const typeLabelEl = document.getElementById('rec-amount-type-label');
      const currLabelEl = document.getElementById('rec-curr-label');
      const previewEl = document.getElementById('rec-monthly-preview');

      const cadence = cadenceEl ? cadenceEl.value : 'monthly';
      const currency = currEl ? (currEl.value || 'EUR') : 'EUR';
      const amount = amountEl ? parseFloat(amountEl.value) : NaN;

      const labelByCadence = {
        'monthly': 'Monthly Amount',
        'quarterly': 'Quarterly Amount',
        'bi-annually': 'Bi-Annual Amount',
        'annually': 'Annual Amount'
      };
      const divisor = (global.PFD.Recurring && typeof global.PFD.Recurring.getCadenceDivisor === 'function')
        ? global.PFD.Recurring.getCadenceDivisor(cadence)
        : (cadence === 'annually' ? 12 : (cadence === 'bi-annually' ? 6 : (cadence === 'quarterly' ? 3 : 1)));

      if (typeLabelEl) typeLabelEl.textContent = labelByCadence[cadence] || 'Monthly Amount';
      if (currLabelEl) currLabelEl.textContent = currency;

      if (previewEl) {
        if (divisor > 1) {
          if (Number.isFinite(amount) && amount > 0) {
            const monthlyEquiv = amount / divisor;
            const formatted = (global.PFD.Models && typeof global.PFD.Models.formatCurrency === 'function')
              ? global.PFD.Models.formatCurrency(monthlyEquiv, currency)
              : `${monthlyEquiv.toFixed(2)} ${currency}`;
            previewEl.textContent = `≈ ${formatted} / month (÷ ${divisor} from ${cadence} cadence)`;
          } else {
            previewEl.textContent = `Monthly budget impact will be calculated as amount ÷ ${divisor}.`;
          }
          previewEl.classList.remove('hidden');
        } else {
          previewEl.textContent = '';
          previewEl.classList.add('hidden');
        }
      }
    },

    openRecurringModalFromSuggestion(sug, triggerEl = null) {
      this.recModalTriggerEl = triggerEl || document.activeElement;
      const modal = document.getElementById('modal-recurring');
      const titleEl = document.getElementById('modal-recurring-title');
      const form = document.getElementById('form-recurring');
      if (form) form.dataset.pendingSugId = sug.id;

      if (titleEl) titleEl.textContent = `Customize Suggestion: ${sug.title}`;

      let existingItem = null;
      if (sug.targetItemId) {
        existingItem = (this.state.recurring || []).find(r => r.id === sug.targetItemId);
      }

      const cadenceEl = document.getElementById('rec-cadence');

      document.getElementById('rec-id').value = existingItem ? existingItem.id : '';
      document.getElementById('rec-name').value = existingItem ? existingItem.name : (sug.merchant || sug.title);
      document.getElementById('rec-group').value = existingItem ? existingItem.group : (sug.group || 'subscription');
      document.getElementById('rec-amount').value = sug.suggestedAmount;
      document.getElementById('rec-paid-from').value = existingItem ? existingItem.paidFrom : (sug.paidFrom || 'credit');
      const sugCurr = sug.currency || this.state?.settings?.currency || 'EUR';
      const currLabel = document.getElementById('rec-curr-label');
      if (currLabel) currLabel.textContent = sugCurr;
      this.ensureCurrencyOption(document.getElementById('rec-currency'), sugCurr);
      document.getElementById('rec-currency').value = sugCurr;
      if (cadenceEl) cadenceEl.value = existingItem?.cadence || 'monthly';
      document.getElementById('rec-active').checked = true;
      document.getElementById('rec-notes').value = sug.reason || '';

      this.updateRecurringAmountCadenceUI();

      if (modal) modal.classList.remove('hidden');
      const amountInput = document.getElementById('rec-amount');
      if (amountInput) setTimeout(() => amountInput.focus(), 50);
    },

    closeRecurringModal() {
      const modal = document.getElementById('modal-recurring');
      if (modal) modal.classList.add('hidden');

      const trigger = this.recModalTriggerEl;
      this.recModalTriggerEl = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        try { trigger.focus(); } catch (_) {}
      }
    },

    /**
     * Bind the AI Recurring Calculation Breakdown & Recalculate modal
     */
    bindAiRecurringBreakdownModal() {
      const modal = document.getElementById('modal-ai-rec-breakdown');
      const form = document.getElementById('form-ai-rec-breakdown');
      const closeBtn = document.getElementById('btn-close-ai-rec-breakdown');
      const cancelBtn = document.getElementById('btn-cancel-ai-rec-breakdown');
      const selectAllCb = document.getElementById('ai-rec-select-all');
      const listEl = document.getElementById('ai-rec-tx-list');

      const updateLivePreview = () => {
        const ctxData = this._aiRecBreakdownContext;
        if (!ctxData || !listEl) return;
        const checkboxes = Array.from(listEl.querySelectorAll('input.ai-rec-tx-cb'));
        const checkedIds = new Set(checkboxes.filter(cb => cb.checked).map(cb => cb.value));
        const total = checkboxes.length;
        const checkedCount = checkedIds.size;

        if (selectAllCb) {
          selectAllCb.checked = total > 0 && checkedCount === total;
          selectAllCb.indeterminate = checkedCount > 0 && checkedCount < total;
        }

        const includedTxs = ctxData.entries
          .filter(e => checkedIds.has(String(e.tx.id)))
          .map(e => e.tx);

        const Recurring = global.PFD.Recurring;
        const Models = global.PFD.Models;
        const activeCurr = this.state?.settings?.currency || 'EUR';
        const rates = this.state?.exchangeRates || { EUR: 25.0, USD: 23.0, GBP: 29.5 };
        const calc = (Recurring && typeof Recurring.computeAmountFromTransactions === 'function')
          ? Recurring.computeAmountFromTransactions(ctxData.item, includedTxs, this.state)
          : { amount: 0, monthlyAmount: 0, monthsCount: 0, currency: ctxData.currency };

        const fmtInActive = (val, fromCurr) => {
          if (!Models || typeof Models.formatCurrency !== 'function') return `${val.toFixed(2)} ${activeCurr}`;
          const conv = fromCurr === activeCurr ? val : Models.convertCurrency(val, fromCurr, activeCurr, rates);
          return Models.formatCurrency(conv, activeCurr);
        };

        const liveAmtEl = document.getElementById('ai-rec-live-amount');
        const liveMoEl = document.getElementById('ai-rec-live-monthly');
        const countEl = document.getElementById('ai-rec-selected-count');

        const cadenceSuffix = {
          'monthly': '/mo',
          'quarterly': '/qtr',
          'bi-annually': '/6mo',
          'annually': '/yr'
        }[ctxData.cadence || 'monthly'] || '/mo';

        if (liveAmtEl) {
          liveAmtEl.textContent = `${fmtInActive(calc.amount, calc.currency)}${cadenceSuffix}`;
        }
        if (liveMoEl) {
          liveMoEl.textContent = ctxData.cadence && ctxData.cadence !== 'monthly'
            ? `Monthly budget impact: ${fmtInActive(calc.monthlyAmount, calc.currency)}/mo`
            : `Across ${calc.monthsCount} active month${calc.monthsCount === 1 ? '' : 's'}`;
        }
        if (countEl) {
          countEl.textContent = `${checkedCount} of ${total} transaction${total === 1 ? '' : 's'} included`;
        }
      };

      this._updateAiRecBreakdownPreview = updateLivePreview;

      if (closeBtn) closeBtn.addEventListener('click', () => this.closeAiRecurringBreakdownModal());
      if (cancelBtn) cancelBtn.addEventListener('click', () => this.closeAiRecurringBreakdownModal());
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeAiRecurringBreakdownModal();
        });
      }

      if (selectAllCb) {
        selectAllCb.addEventListener('change', () => {
          const cbs = listEl ? Array.from(listEl.querySelectorAll('input.ai-rec-tx-cb')) : [];
          cbs.forEach(cb => { cb.checked = selectAllCb.checked; });
          updateLivePreview();
        });
      }

      if (listEl) {
        listEl.addEventListener('change', (e) => {
          if (e.target && e.target.classList.contains('ai-rec-tx-cb')) {
            updateLivePreview();
          }
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const ctxData = this._aiRecBreakdownContext;
          if (!ctxData || !listEl || !global.PFD.Recurring) {
            this.closeAiRecurringBreakdownModal();
            return;
          }

          const excludedIds = Array.from(listEl.querySelectorAll('input.ai-rec-tx-cb:not(:checked)')).map(cb => cb.value);
          const res = global.PFD.Recurring.recalculateFromSelectedTransactions(ctxData.item.id, excludedIds, this.state);
          if (global.PFD.Storage) {
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;
          }
          this.advisorReport = null;

          this.closeAiRecurringBreakdownModal();
          if (res) {
            this.showToast(
              `Recalculated "${res.item.name}" from ${res.includedCount} of ${res.totalCount} transaction${res.totalCount === 1 ? '' : 's'}.`,
              'success',
              4000
            );
          }
          this.renderDashboardMetrics();
        });
      }
    },

    openAiRecurringBreakdownModal(itemId, triggerEl = null) {
      const modal = document.getElementById('modal-ai-rec-breakdown');
      const titleEl = document.getElementById('ai-rec-breakdown-title');
      const subtitleEl = document.getElementById('ai-rec-breakdown-subtitle');
      const methodEl = document.getElementById('ai-rec-method-note');
      const listEl = document.getElementById('ai-rec-tx-list');
      const saveBtn = document.getElementById('btn-save-ai-rec-breakdown');

      if (!modal || !listEl || !global.PFD.Recurring || typeof global.PFD.Recurring.getContributingTransactions !== 'function') {
        return;
      }

      const breakdown = global.PFD.Recurring.getContributingTransactions(itemId, this.state);
      if (!breakdown) return;

      this._aiRecBreakdownTriggerEl = triggerEl || document.activeElement;
      this._aiRecBreakdownContext = breakdown;

      if (titleEl) {
        titleEl.textContent = `AI Calculation Breakdown — ${breakdown.item.name}`;
      }
      if (subtitleEl) {
        subtitleEl.textContent = 'Uncheck any transaction below to exclude it from this recurring calculation and recalculate the budget amount.';
      }
      if (methodEl) {
        methodEl.textContent = breakdown.methodLabel || '';
      }

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state?.exchangeRates || { EUR: 25.0, USD: 23.0, GBP: 29.5 };
      const Models = global.PFD.Models;

      if (breakdown.entries.length === 0) {
        listEl.innerHTML = `<div class="text-muted" style="padding: 1.25rem; text-align: center; font-size: 0.84rem;">No matching CSV transactions found for this recurring item.</div>`;
        if (saveBtn) saveBtn.disabled = true;
      } else {
        if (saveBtn) saveBtn.disabled = false;
        listEl.innerHTML = breakdown.entries.map(({ tx, included }) => {
          const txCurr = String(tx.currency || 'CZK').trim().toUpperCase();
          const absAmt = Math.abs(Number(tx.amount) || 0);
          const dispAmt = (Models && typeof Models.convertCurrency === 'function' && txCurr !== activeCurr)
            ? Models.convertCurrency(absAmt, txCurr, activeCurr, rates)
            : absAmt;
          const formatted = (Models && typeof Models.formatCurrency === 'function')
            ? Models.formatCurrency(dispAmt, activeCurr)
            : `${absAmt.toFixed(2)} ${txCurr}`;
          const nativeSub = txCurr !== activeCurr
            ? ` (${absAmt.toFixed(2)} ${txCurr})`
            : '';
          const accLabel = tx.accountName || tx.account || 'Account';
          const payee = tx.merchant || tx.counterpartyName || tx.description || '—';
          const desc = [tx.description, tx.notes].filter(Boolean).join(' · ');

          return `
            <label style="display: flex; align-items: flex-start; gap: 0.65rem; padding: 0.65rem 0.8rem; border-radius: 8px; background: var(--bg-surface-elevated); border: 1px solid var(--border-color); cursor: pointer;">
              <input type="checkbox" class="ai-rec-tx-cb" value="${escapeHtml(tx.id)}" ${included ? 'checked' : ''} style="margin-top: 0.2rem; flex-shrink: 0;">
              <div style="flex: 1; min-width: 0;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
                  <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                    <span style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary);">${escapeHtml(payee)}</span>
                    <span class="badge-mini" style="font-size: 0.7rem; padding: 0.08rem 0.4rem; border-radius: 6px; background: var(--bg-surface); border: 1px solid var(--border-color); color: var(--text-secondary);">${escapeHtml(accLabel)}</span>
                    <span class="text-muted" style="font-size: 0.75rem;">${escapeHtml(tx.displayDate || tx.date || '')}</span>
                  </div>
                  <span class="tabular-nums tx-negative" style="font-weight: 700; font-size: 0.85rem; white-space: nowrap;">-${escapeHtml(formatted)}${nativeSub ? `<span class="text-muted" style="font-weight: 400; font-size: 0.72rem;">${escapeHtml(nativeSub)}</span>` : ''}</span>
                </div>
                ${desc ? `<div class="text-muted" style="font-size: 0.76rem; margin-top: 0.15rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>` : ''}
              </div>
            </label>
          `;
        }).join('');
      }

      if (typeof this._updateAiRecBreakdownPreview === 'function') {
        this._updateAiRecBreakdownPreview();
      }

      modal.classList.remove('hidden');
      if (saveBtn && !saveBtn.disabled && typeof saveBtn.focus === 'function') {
        try { saveBtn.focus(); } catch (_) {}
      }
    },

    closeAiRecurringBreakdownModal() {
      const modal = document.getElementById('modal-ai-rec-breakdown');
      if (modal) modal.classList.add('hidden');
      this._aiRecBreakdownContext = null;
      const trigger = this._aiRecBreakdownTriggerEl;
      this._aiRecBreakdownTriggerEl = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        try { trigger.focus(); } catch (_) {}
      }
    },

    /**
     * Render Smart Suggestions Panel
     */
    renderSmartSuggestions() {
      const container = document.getElementById('suggestions-container');
      const countBadge = document.getElementById('suggestions-count-badge');
      const emptyState = document.getElementById('suggestions-empty-state');
      if (!container) return;

      const Recurring = global.PFD.Recurring;
      const Models = global.PFD.Models;
      if (!Recurring || typeof Recurring.generateSuggestions !== 'function') return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const suggestions = Recurring.generateSuggestions(this.state.transactions || [], this.state);

      if (countBadge) {
        countBadge.textContent = String(suggestions.length);
        countBadge.style.display = suggestions.length > 0 ? 'inline-block' : 'none';
      }

      if (suggestions.length === 0) {
        container.innerHTML = '';
        if (emptyState) emptyState.classList.remove('hidden');
        return;
      }

      if (emptyState) emptyState.classList.add('hidden');

      const formatVal = (val, fromCurr = 'CZK') => {
        const srcCurr = fromCurr || 'CZK';
        if (!Models) return `${val} ${activeCurr}`;
        const converted = srcCurr === activeCurr
          ? val
          : Models.convertCurrency(val, srcCurr, activeCurr, rates);
        return Models.formatCurrency(converted, activeCurr);
      };

      const html = suggestions.map(s => {
        const badgeClass = s.badgeType === 'purple' ? 'sug-badge-purple' : (s.badgeType === 'warning' ? 'sug-badge-warning' : 'sug-badge-primary');
        const sugCurr = s.currency || 'CZK';
        const diffSign = s.difference > 0 ? '+' : '';
        const diffFormatted = `${diffSign}${formatVal(Math.abs(s.difference), sugCurr)}`;

        let amountsHtml = '';
        if (s.currentAmount > 0) {
          amountsHtml = `
            <div class="sug-amounts-row">
              <span class="amount-current">${escapeHtml(formatVal(s.currentAmount, sugCurr))}</span>
              <span class="amount-arrow">&rarr;</span>
              <span class="amount-suggested">${escapeHtml(formatVal(s.suggestedAmount, sugCurr))}/mo</span>
            </div>
          `;
        } else {
          amountsHtml = `
            <div class="sug-amounts-row">
              <span class="amount-suggested">${escapeHtml(formatVal(s.suggestedAmount, sugCurr))}/month</span>
            </div>
          `;
        }

        return `
          <div class="suggestion-card type-${escapeHtml(s.type)}" id="card-${escapeHtml(s.id)}" data-sug-id="${escapeHtml(s.id)}">
            <div class="sug-badge-row">
              <span class="sug-badge ${badgeClass}">${escapeHtml(s.badge)}</span>
              <span class="sug-diff ${s.difference > 0 ? 'positive' : ''}">${escapeHtml(diffFormatted)}</span>
            </div>
            <div class="sug-title">${escapeHtml(s.title)}</div>
            <div class="sug-reason">${escapeHtml(s.reason)}</div>
            ${amountsHtml}
            <div class="sug-actions">
              <button type="button" class="btn btn-sm btn-primary btn-accept-sug" data-sug-id="${escapeHtml(s.id)}" title="Accept and update recurring budget">
                Accept
              </button>
              <button type="button" class="btn btn-sm btn-secondary btn-edit-sug" data-sug-id="${escapeHtml(s.id)}" title="Customize suggestion before accepting">
                Edit
              </button>
              <button type="button" class="btn btn-sm btn-ghost btn-dismiss-sug" data-sug-id="${escapeHtml(s.id)}" title="Dismiss suggestion">
                Dismiss
              </button>
            </div>
          </div>
        `;
      }).join('');

      container.innerHTML = html;
    },

    /**
     * Render Recurring Expenses Management Table
     */
    renderRecurringTable() {
      const tbody = document.getElementById('recurring-tbody');
      if (!tbody) return;

      const items = this.state.recurring || [];
      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };
      const Models = global.PFD.Models;
      const Recurring = global.PFD.Recurring;

      const toActiveCurr = (item) => {
        const monthlyAmt = (Recurring && typeof Recurring.getMonthlyAmount === 'function')
          ? Recurring.getMonthlyAmount(item)
          : Number(item?.amount || 0);
        const itemCurr = String(item?.currency || 'CZK').trim().toUpperCase();
        if (!Models || itemCurr === activeCurr) return monthlyAmt;
        return Models.convertCurrency(monthlyAmt, itemCurr, activeCurr, rates);
      };

      const toActiveBilledCurr = (item) => {
        const rawAmt = Number(item?.amount || 0);
        const itemCurr = String(item?.currency || 'CZK').trim().toUpperCase();
        if (!Models || itemCurr === activeCurr) return rawAmt;
        return Models.convertCurrency(rawAmt, itemCurr, activeCurr, rates);
      };

      const formatActive = (val) => {
        if (!Models) return `${val} ${activeCurr}`;
        return Models.formatCurrency(val, activeCurr);
      };

      // 1. Calculate and update group summary badges (properly converting each item from its own currency)
      const fixedItems = items.filter(r => r.group === 'fixed');
      const fixedActiveSum = fixedItems.filter(r => r.active !== false).reduce((s, r) => s + toActiveCurr(r), 0);

      const variableItems = items.filter(r => r.group === 'variable');
      const variableActiveSum = variableItems.filter(r => r.active !== false).reduce((s, r) => s + toActiveCurr(r), 0);

      const investItems = items.filter(r => r.group === 'investment');
      const investActiveSum = investItems.filter(r => r.active !== false).reduce((s, r) => s + toActiveCurr(r), 0);

      const subsItems = items.filter(r => r.group === 'subscription');
      const subsActiveSum = subsItems.filter(r => r.active !== false).reduce((s, r) => s + toActiveCurr(r), 0);

      const allCountBadge = document.getElementById('badge-rec-all-count');
      if (allCountBadge) allCountBadge.textContent = String(items.length);

      const fixedSumBadge = document.getElementById('badge-rec-fixed-sum');
      if (fixedSumBadge) fixedSumBadge.textContent = `${formatActive(fixedActiveSum)}`;

      const varSumBadge = document.getElementById('badge-rec-variable-sum');
      if (varSumBadge) varSumBadge.textContent = `${formatActive(variableActiveSum)}`;

      const investSumBadge = document.getElementById('badge-rec-invest-sum');
      if (investSumBadge) investSumBadge.textContent = `${formatActive(investActiveSum)}`;

      const subsSumBadge = document.getElementById('badge-rec-subs-sum');
      if (subsSumBadge) subsSumBadge.textContent = `${formatActive(subsActiveSum)}`;

      // 2. Filter items according to current tab
      const filter = this.recView.groupFilter || 'all';
      let filtered = items;
      if (filter !== 'all') {
        filtered = items.filter(r => r.group === filter);
      }

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 2.5rem 1rem;">No recurring items found in this group.</td></tr>`;
        this.updateRecurringSortIndicators();
        return;
      }

      const sorted = this.getSortedRecurringItems(filtered);

      const cadenceLabels = {
        'monthly': 'Monthly',
        'quarterly': 'Quarterly',
        'bi-annually': 'Bi-Annually',
        'annually': 'Annually'
      };

      const html = sorted.map(item => {
        const isPaused = item.active === false;

        let paidBadge = '<span class="badge-paid-from badge-paid-credit">Credit Card</span>';
        if (item.paidFrom === 'main') {
          paidBadge = '<span class="badge-paid-from badge-paid-main">Main Checking</span>';
        } else if (item.paidFrom === 'savings') {
          paidBadge = '<span class="badge-paid-from badge-paid-savings">Savings</span>';
        }

        let groupBadge = '<span class="badge-category">Subscription</span>';
        if (item.group === 'fixed') {
          groupBadge = '<span class="badge-category" style="color: var(--text-primary); border-color: var(--border-color);">Fixed</span>';
        } else if (item.group === 'variable') {
          groupBadge = '<span class="badge-category" style="background-color: var(--warning-bg); color: var(--warning); border-color: color-mix(in srgb, var(--warning) 35%, transparent);">Variable</span>';
        } else if (item.group === 'investment') {
          groupBadge = '<span class="badge-category" style="background-color: var(--primary-bg); color: var(--primary); border-color: color-mix(in srgb, var(--primary) 35%, transparent);">Investment</span>';
        }

        const cadenceKey = item.cadence || 'monthly';
        const cadenceLabel = cadenceLabels[cadenceKey] || 'Monthly';
        const cadenceBadge = `<span class="badge badge-cadence" style="font-size: 0.68rem; padding: 0.1rem 0.4rem; margin-left: 0.35rem; background: rgba(148, 163, 184, 0.12); color: var(--text-secondary); border: 1px solid rgba(148, 163, 184, 0.25);">${escapeHtml(cadenceLabel)}</span>`;

        let statusBadge = '';
        if (item.group === 'subscription' && Recurring && typeof Recurring.evaluateSubscriptionStatus === 'function') {
          const evalStatus = Recurring.evaluateSubscriptionStatus(item, this.state.transactions || []);
          const lastDateStr = evalStatus.latestChargeDate || evalStatus.lastChargeDate;
          const safeLastDate = escapeHtml(lastDateStr || '');
          if (evalStatus.status === 'cancelled') {
            statusBadge = `<span class="badge badge-cancelled" style="font-size: 0.68rem; padding: 0.1rem 0.45rem; margin-left: 0.35rem; background: var(--success-bg); color: var(--success); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);" title="${ lastDateStr ? 'Last billed ' + safeLastDate : 'No charges in last renewal cycle' }">Successfully Cancelled</span>`;
          } else if (evalStatus.status === 'paused_leak' || evalStatus.status === 'unused_leak' || evalStatus.isLeak) {
            statusBadge = `<span class="badge badge-leak" style="font-size: 0.68rem; padding: 0.1rem 0.45rem; margin-left: 0.35rem; background: var(--warning-bg); color: var(--warning); border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);" title="Charged in last renewal cycle (${safeLastDate})">Active Charge Leak</span>`;
          }
        }

        let aiCsvBadge = '';
        if (Recurring && typeof Recurring.getCsvAnalysisMeta === 'function') {
          const csvMeta = Recurring.getCsvAnalysisMeta(item, this.state.transactions || []);
          if (csvMeta && csvMeta.isAuto) {
            aiCsvBadge = `
              <button type="button" class="ai-csv-badge-trigger btn-ai-rec-breakdown" data-rec-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(csvMeta.title)} — Click to inspect transactions and recalculate">
                <span class="ai-csv-badge-text" aria-hidden="true">AI</span>
                <div class="ai-csv-tooltip" role="tooltip">
                  <div class="ai-csv-tooltip-title">${escapeHtml(csvMeta.title)}</div>
                  <div class="ai-csv-tooltip-body">${escapeHtml(csvMeta.detail)}<br><strong style="color: var(--primary);">Click to inspect transactions &amp; recalculate</strong></div>
                </div>
              </button>
            `;
          }
        }

        const formattedAmount = formatActive(toActiveCurr(item));
        const cadenceDivisor = (Recurring && typeof Recurring.getCadenceDivisor === 'function')
          ? Recurring.getCadenceDivisor(cadenceKey)
          : 1;
        const cadencePeriodSuffix = {
          'quarterly': '/qtr',
          'bi-annually': '/6mo',
          'annually': '/yr'
        }[cadenceKey] || '';
        const billedSubHtml = cadenceDivisor > 1
          ? `<div class="text-muted" style="font-size: 0.72rem; font-weight: 500;">${escapeHtml(formatActive(toActiveBilledCurr(item)))}${cadencePeriodSuffix}</div>`
          : '';

        return `
          <tr class="${isPaused ? 'rec-item-paused' : ''}" id="row-${escapeHtml(item.id)}" data-cadence="${escapeHtml(cadenceKey)}">
            <td style="text-align: center; vertical-align: middle;">
              <label class="switch" title="${isPaused ? 'Click to activate' : 'Click to pause'}">
                <input type="checkbox" class="rec-active-toggle" data-rec-id="${escapeHtml(item.id)}" ${!isPaused ? 'checked' : ''}>
                <span class="switch-slider"></span>
              </label>
            </td>
            <td>
              <div style="display: flex; align-items: center; flex-wrap: wrap;">
                <span class="item-name" style="font-weight: 600; color: var(--text-primary);">${escapeHtml(item.name)}</span>
                ${cadenceBadge}
                ${aiCsvBadge}
                ${statusBadge}
              </div>
              ${item.notes ? `<div class="text-muted" style="font-size: 0.75rem;">${escapeHtml(item.notes)}</div>` : ''}
            </td>
            <td>${groupBadge}</td>
            <td>${paidBadge}</td>
            <td class="th-amount tabular-nums" style="font-weight: 700;">
              <div>${escapeHtml(formattedAmount)}<span class="text-muted" style="font-size: 0.72rem; font-weight: 500;">/mo</span></div>
              ${billedSubHtml}
            </td>
            <td class="th-actions">
              <div style="display: flex; gap: 0.35rem; justify-content: flex-end;">
                <button type="button" class="btn btn-sm btn-ghost btn-edit-rec" data-rec-id="${escapeHtml(item.id)}" title="Edit recurring item">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                </button>
                <button type="button" class="btn btn-sm btn-ghost text-danger btn-delete-rec" data-rec-id="${escapeHtml(item.id)}" title="Delete recurring item">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      tbody.innerHTML = html;
      this.updateRecurringSortIndicators();
    },

    /**
     * Sort Recurring Budget items by selected column and data type (alphabetical vs numerical/status)
     */
    getSortedRecurringItems(itemsList) {
      if (!Array.isArray(itemsList)) return [];
      const Models = global.PFD && global.PFD.Models;
      const rates = this.state?.exchangeRates;
      const amountInCzk = (item) => {
        const Recurring = global.PFD && global.PFD.Recurring;
        const monthly = (Recurring && typeof Recurring.getMonthlyAmount === 'function')
          ? Recurring.getMonthlyAmount(item)
          : (Number(item?.amount) || 0);
        const curr = String(item?.currency || 'CZK').trim().toUpperCase();
        if (curr !== 'CZK' && Models && typeof Models.convertCurrency === 'function') {
          return Models.convertCurrency(monthly, curr, 'CZK', rates);
        }
        return monthly;
      };
      const col = this.recView.sortColumn;
      if (!col) {
        // Default sort: active first, then highest normalized amount
        return itemsList.slice().sort((a, b) => {
          const aActive = a.active !== false ? 1 : 0;
          const bActive = b.active !== false ? 1 : 0;
          if (aActive !== bActive) return bActive - aActive;
          return amountInCzk(b) - amountInCzk(a);
        });
      }

      const dir = this.recView.sortDirection === 'asc' ? 1 : -1;
      const groupLabels = { fixed: 'Fixed', variable: 'Variable', investment: 'Investment', subscription: 'Subscription' };
      const paidLabels = { main: 'Main Checking', savings: 'Savings', credit: 'Credit Card' };

      return itemsList.slice().sort((a, b) => {
        if (col === 'active') {
          const aActive = a.active !== false ? 1 : 0;
          const bActive = b.active !== false ? 1 : 0;
          if (aActive !== bActive) return (aActive - bActive) * dir;
          return amountInCzk(b) - amountInCzk(a);
        }
        if (col === 'name') {
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) * dir;
        }
        if (col === 'group') {
          const valA = String(groupLabels[a.group] || a.group || 'Subscription');
          const valB = String(groupLabels[b.group] || b.group || 'Subscription');
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'paidFrom') {
          const valA = String(paidLabels[a.paidFrom] || a.paidFrom || 'Credit Card');
          const valB = String(paidLabels[b.paidFrom] || b.paidFrom || 'Credit Card');
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        if (col === 'amount') {
          const numA = amountInCzk(a);
          const numB = amountInCzk(b);
          if (numA !== numB) return (numA - numB) * dir;
          return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
        }
        return 0;
      });
    },

    updateRecurringSortIndicators() {
      const cols = ['active', 'name', 'group', 'paidFrom', 'amount'];
      cols.forEach(col => {
        const icon = document.getElementById(`rec-sort-icon-${col}`);
        const th = document.querySelector(`#recurring-table th[data-rec-sort="${col}"]`);
        if (icon && th) {
          if (this.recView.sortColumn === col) {
            th.classList.toggle('sorted-asc', this.recView.sortDirection === 'asc');
            th.classList.toggle('sorted-desc', this.recView.sortDirection === 'desc');
            icon.textContent = this.recView.sortDirection === 'asc' ? '▲' : '▼';
          } else {
            th.classList.remove('sorted-asc', 'sorted-desc');
            icon.textContent = '';
          }
        }
      });
    },

    /**
     * CSV File Import (Drag & Drop + File Picker)
     */
    bindCSVImport() {
      const dropZone = document.getElementById('csv-drop-zone');
      const fileInput = document.getElementById('csv-file-input');

      if (!dropZone || !fileInput) return;

      // Click dropzone to open file dialog
      dropZone.addEventListener('click', (e) => {
        if (e.target !== fileInput) {
          fileInput.click();
        }
      });

      // Drag & drop visual indicators
      ['dragenter', 'dragover'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropZone.classList.add('dragover');
        });
      });

      ['dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropZone.classList.remove('dragover');
        });
      });

      // Drop handler
      dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        if (dt && dt.files && dt.files.length > 0) {
          this.handleCSVFiles(dt.files);
        }
      });

      // File input change handler
      fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.handleCSVFiles(e.target.files);
          fileInput.value = ''; // Reset so same file can be re-selected
        }
      });
    },

    async handleCSVFiles(fileList) {
      if (!global.PFD.Parser || !global.PFD.Storage) {
        this.showToast('Parser or Storage module is unavailable.', 'danger');
        return;
      }

      const files = Array.from(fileList || []);
      const validFiles = [];
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith('.csv')) {
          this.showToast(`Skipped "${file.name}": Only .csv files are supported.`, 'warning');
          continue;
        }
        validFiles.push(file);
      }
      if (validFiles.length === 0) return;

      const Parser = global.PFD.Parser;
      const pendingExisting = Array.isArray(this.state?.transactions) ? this.state.transactions.slice() : [];
      const pendingTxs = [];
      const txFileNames = [];
      let totalDuplicates = 0;
      let totalInternal = 0;

      for (const file of validFiles) {
        try {
          const csvText = await file.text();

          // Auto-recognize Investment Portfolio CSV vs Bank/Credit Card Transactions CSV
          const csvType = (typeof Parser.detectCSVType === 'function')
            ? Parser.detectCSVType(csvText, file.name)
            : 'transactions';

          if (csvType === 'portfolio' && typeof Parser.parsePortfolioCSV === 'function') {
            const parsed = Parser.parsePortfolioCSV(csvText, file.name);
            if (parsed.holdings && parsed.holdings.length > 0 && global.PFD.Assets && typeof global.PFD.Assets.upsertPortfolioHoldings === 'function') {
              const upsertRes = global.PFD.Assets.upsertPortfolioHoldings(parsed.holdings, this.state);
              this.state = global.PFD.Storage.loadState();
              global.PFD.state = this.state;
              const pNames = upsertRes.portfolioTypes.join(', ') || parsed.portfolioType;
              this.showToast(
                `Auto-recognized Investment Portfolio CSV "${file.name}": imported ${parsed.holdings.length} holding(s) (${upsertRes.addedCount} added, ${upsertRes.updatedCount} updated) into ${pNames}.`,
                'success',
                6000
              );
              this._dirtyMain = true;
              this._dirtyAdvisor = true;
              this.renderDashboardMetrics();
              if (this._activeTab === 'advisor') {
                this.renderInvestmentAdvisorTab();
              }
            } else {
              this.showToast(
                `Recognized "${file.name}" as an investment portfolio file, but found 0 valid holding rows.`,
                'warning',
                5000
              );
            }
            continue;
          }

          const result = Parser.parseCSV(csvText, file.name, pendingExisting, this.state.categoryRules);
          txFileNames.push(file.name);
          totalDuplicates += result.duplicatesCount || 0;
          totalInternal += result.internalCount || 0;
          if (Array.isArray(result.transactions) && result.transactions.length > 0) {
            result.transactions.forEach(t => {
              pendingTxs.push(t);
              pendingExisting.push(t);
            });
          }
        } catch (err) {
          console.error('CSV Parsing Error:', err);
          this.showToast(`Error parsing "${file.name}": ${err.message}`, 'danger', 6000);
        }
      }

      if (txFileNames.length === 0) return;

      const detectedAccounts = (pendingTxs.length > 0 && typeof Parser.extractIdentifiableAccounts === 'function')
        ? Parser.extractIdentifiableAccounts(pendingTxs, this.state?.accountLabels)
        : [];

      // If more than one identifiable account is found, ask user how to label them
      if (detectedAccounts.length > 1) {
        this.openCsvAccountWizard({
          accounts: detectedAccounts,
          transactions: pendingTxs,
          fileNames: txFileNames,
          totalDuplicates,
          totalInternal,
          source: 'main'
        });
        return;
      }

      this.commitParsedCSVBatch({
        transactions: pendingTxs,
        fileNames: txFileNames,
        totalDuplicates,
        totalInternal,
        source: 'main'
      });
    },

    /**
     * Bind the Multi-Account CSV Labeling Confirmation Wizard modal
     */
    bindCsvAccountWizardModal() {
      const modal = document.getElementById('modal-csv-account-wizard');
      const form = document.getElementById('form-csv-account-wizard');
      const closeBtn = document.getElementById('btn-close-csv-account-wizard');
      const cancelBtn = document.getElementById('btn-cancel-csv-account-wizard');
      const listEl = document.getElementById('csv-account-wizard-list');

      if (closeBtn) closeBtn.addEventListener('click', () => this.closeCsvAccountWizard(true));
      if (cancelBtn) cancelBtn.addEventListener('click', () => this.closeCsvAccountWizard(true));
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeCsvAccountWizard(true);
        });
      }

      if (listEl) {
        listEl.addEventListener('change', (e) => {
          const radio = e.target.closest('input[type="radio"].csv-acc-mode-radio');
          if (!radio) return;
          const card = radio.closest('.csv-acc-card');
          if (!card) return;
          const customWrap = card.querySelector('.csv-acc-custom-wrap');
          const customInput = card.querySelector('.csv-acc-custom-input');
          if (customWrap) {
            if (radio.value === 'custom') {
              customWrap.classList.remove('hidden');
              if (customInput) {
                customInput.required = true;
                customInput.focus();
                try { customInput.select(); } catch (_) {}
              }
            } else {
              customWrap.classList.add('hidden');
              if (customInput) customInput.required = false;
            }
          }
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const pending = this._pendingCsvAccountImport;
          if (!pending) {
            this.closeCsvAccountWizard(false);
            return;
          }

          const assignments = {};
          const cards = listEl ? Array.from(listEl.querySelectorAll('.csv-acc-card')) : [];
          for (const card of cards) {
            const accKey = card.getAttribute('data-account-key') || '';
            const checked = card.querySelector('input[type="radio"].csv-acc-mode-radio:checked');
            const mode = checked ? checked.value : 'checking';
            const customInput = card.querySelector('.csv-acc-custom-input');
            let label = mode === 'saving' ? 'Savings' : 'Checking';

            if (mode === 'custom') {
              label = customInput ? customInput.value.trim() : '';
              if (!label) {
                if (customInput) {
                  customInput.focus();
                  customInput.style.borderColor = 'var(--danger, #f87171)';
                }
                this.showToast('Please enter a custom label for every custom-labeled account.', 'warning', 4000);
                return;
              }
              if (customInput) customInput.style.borderColor = '';
            }

            assignments[accKey] = { mode, label };
          }

          const Parser = global.PFD.Parser;
          let extraInternal = 0;
          let savedNormalizedLabels = {};
          if (Parser && typeof Parser.applyAccountLabels === 'function') {
            const knownOwnKeys = Object.keys(this.state?.accountLabels || {});
            const applyRes = Parser.applyAccountLabels(pending.transactions, assignments, knownOwnKeys);
            extraInternal = applyRes.internalDetectedCount || 0;
            savedNormalizedLabels = applyRes.normalizedLabels || {};
          }

          // Persist chosen labels for future CSV imports
          if (this.state) {
            this.state.accountLabels = Object.assign({}, this.state.accountLabels || {}, savedNormalizedLabels);
            if (global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
              global.PFD.Storage.saveState(this.state);
            }
          }

          this.closeCsvAccountWizard(false);
          this.commitParsedCSVBatch({
            transactions: pending.transactions,
            fileNames: pending.fileNames,
            totalDuplicates: pending.totalDuplicates,
            totalInternal: (pending.totalInternal || 0) + extraInternal,
            totalHoldingsUpserted: pending.totalHoldingsUpserted || 0,
            source: pending.source,
            statusEl: pending.source === 'wizard' ? document.getElementById('frw-csv-status') : null
          });
        });
      }
    },

    /**
     * Open the CSV Multi-Account Labeling Confirmation Wizard modal
     */
    openCsvAccountWizard(pendingBatch) {
      const modal = document.getElementById('modal-csv-account-wizard');
      const summaryEl = document.getElementById('csv-acc-wizard-summary');
      const listEl = document.getElementById('csv-account-wizard-list');
      if (!modal || !listEl || !pendingBatch) return;

      this._pendingCsvAccountImport = pendingBatch;
      const accounts = pendingBatch.accounts || [];
      const totalTx = (pendingBatch.transactions || []).length;
      const filesLabel = (pendingBatch.fileNames || []).join(', ');

      if (summaryEl) {
        summaryEl.innerHTML = `Detected <strong>${accounts.length} accounts</strong> across <strong>${totalTx} new transaction${totalTx === 1 ? '' : 's'}</strong>${filesLabel ? ` from <code>${escapeHtml(filesLabel)}</code>` : ''}.`;
      }

      listEl.innerHTML = accounts.map((acc, idx) => {
        const radioName = `csv_acc_mode_${idx}`;
        const mode = acc.suggestedMode || 'checking';
        const customPrefill = mode === 'custom'
          ? (acc.suggestedLabel || '')
          : (acc.rawAccountName && acc.rawAccountName !== 'Main Checking' && acc.rawAccountName !== 'Savings' ? acc.rawAccountName : '');
        const currBadges = (acc.currencies || []).map(c => `<span class="badge-mini" style="font-size: 0.7rem; padding: 0.1rem 0.45rem; border-radius: 999px; background: var(--bg-surface); border: 1px solid var(--border-color);">${escapeHtml(c)}</span>`).join(' ');
        const samplesText = (acc.sampleMerchants || []).slice(0, 2).join(' · ');

        return `
          <div class="csv-acc-card" data-account-key="${escapeHtml(acc.accountKey)}" style="padding: 0.9rem 1rem; border-radius: 10px; background: var(--bg-surface-elevated); border: 1px solid var(--border-color);">
            <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.65rem;">
              <div>
                <div style="font-weight: 700; font-size: 0.92rem; color: var(--text-primary); word-break: break-all;">
                  ${escapeHtml(acc.accountKey)}
                </div>
                <div class="text-muted" style="font-size: 0.76rem; margin-top: 0.15rem;">
                  ${acc.txCount} transaction${acc.txCount === 1 ? '' : 's'}${acc.dateRange ? ` &middot; ${escapeHtml(acc.dateRange)}` : ''}
                  ${samplesText ? `<br><span>Sample: ${escapeHtml(samplesText)}</span>` : ''}
                </div>
              </div>
              <div style="display: flex; gap: 0.35rem; align-items: center;">
                ${currBadges}
              </div>
            </div>

            <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center;">
              <label style="display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.4rem 0.7rem; border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-color); cursor: pointer; font-size: 0.82rem; font-weight: 500;">
                <input type="radio" class="csv-acc-mode-radio" name="${radioName}" value="checking" ${mode === 'checking' ? 'checked' : ''}>
                <span>Checking</span>
              </label>
              <label style="display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.4rem 0.7rem; border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-color); cursor: pointer; font-size: 0.82rem; font-weight: 500;">
                <input type="radio" class="csv-acc-mode-radio" name="${radioName}" value="saving" ${mode === 'saving' ? 'checked' : ''}>
                <span>Saving</span>
              </label>
              <label style="display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.4rem 0.7rem; border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-color); cursor: pointer; font-size: 0.82rem; font-weight: 500;">
                <input type="radio" class="csv-acc-mode-radio" name="${radioName}" value="custom" ${mode === 'custom' ? 'checked' : ''}>
                <span>Custom Label</span>
              </label>
            </div>

            <div class="csv-acc-custom-wrap ${mode === 'custom' ? '' : 'hidden'}" style="margin-top: 0.6rem;">
              <input type="text" class="form-input csv-acc-custom-input" placeholder="e.g. Joint Account, Credit Card, Revolut EUR..." value="${escapeHtml(customPrefill)}" maxlength="48" ${mode === 'custom' ? 'required' : ''} style="width: 100%;">
            </div>
          </div>
        `;
      }).join('');

      modal.classList.remove('hidden');
      const confirmBtn = document.getElementById('btn-confirm-csv-account-wizard');
      if (confirmBtn && typeof confirmBtn.focus === 'function') {
        try { confirmBtn.focus(); } catch (_) {}
      }
    },

    closeCsvAccountWizard(cancelled = false) {
      const modal = document.getElementById('modal-csv-account-wizard');
      if (modal) modal.classList.add('hidden');
      const pending = this._pendingCsvAccountImport;
      this._pendingCsvAccountImport = null;
      if (cancelled && pending && pending.source === 'main') {
        this.showToast('CSV import cancelled. No transactions were added.', 'info', 3500);
      }
    },

    /**
     * Commit a parsed (and optionally account-labeled) CSV batch into Storage and refresh UI
     */
    commitParsedCSVBatch({ transactions = [], fileNames = [], totalDuplicates = 0, totalInternal = 0, totalHoldingsUpserted = 0, source = 'main', statusEl = null }) {
      const Storage = global.PFD.Storage;
      const filesLabel = fileNames.join(', ');
      let addedCount = 0;

      if (transactions.length > 0) {
        if (Storage && typeof Storage.addTransactions === 'function') {
          const res = Storage.addTransactions(transactions);
          addedCount = res.addedCount || 0;
          this.state = Storage.loadState();
          global.PFD.state = this.state;
        } else if (this.state) {
          this.state.transactions = (this.state.transactions || []).concat(transactions);
          addedCount = transactions.length;
        }
      }

      if (source === 'wizard') {
        if (statusEl) {
          const parts = [];
          if (addedCount > 0) parts.push(`${addedCount} transaction${addedCount === 1 ? '' : 's'}`);
          if (totalHoldingsUpserted > 0) parts.push(`${totalHoldingsUpserted} portfolio holding${totalHoldingsUpserted === 1 ? '' : 's'}`);
          if (parts.length > 0) {
            statusEl.style.background = 'rgba(16,185,129,0.12)';
            statusEl.style.borderColor = 'rgba(16,185,129,0.35)';
            statusEl.style.color = '#10b981';
            statusEl.textContent = `Imported ${parts.join(' & ')} from ${filesLabel}.`;
          } else {
            statusEl.style.background = 'rgba(245,158,11,0.12)';
            statusEl.style.borderColor = 'rgba(245,158,11,0.35)';
            statusEl.style.color = '#f59e0b';
            statusEl.textContent = `No new rows imported from ${filesLabel}. Check CSV headers or continue to add data manually.`;
          }
          statusEl.classList.remove('hidden');
        }
        this.populateCategoryDropdowns();
        this.renderDashboardMetrics();
        this.renderTable();
        return;
      }

      if (addedCount > 0) {
        this.showToast(
          `Imported ${addedCount} new transaction(s) from "${filesLabel}" (${totalDuplicates} duplicates skipped, ${totalInternal} internal transfers).`,
          'success',
          5000
        );

        // Advisor post-upload evaluation and modal popup
        if (global.PFD.Advisor && typeof global.PFD.Advisor.evaluatePostUpload === 'function') {
          try {
            const activeCurr = this.state?.settings?.currency || 'EUR';
            const report = global.PFD.Advisor.evaluatePostUpload(transactions, this.state, {
              currency: activeCurr,
              rates: this.state?.exchangeRates
            });
            this.advisorReport = report;
            this.renderAdvisorCard(report);
            this.renderAdvisorModal(report);
            setTimeout(() => {
              this.openAdvisorModal();
            }, 350);
          } catch (advErr) {
            // Non-blocking error containment: 0 uncaught errors
          }
        }

        // Detect transfers to investment accounts (brokerage, pension, retirement accounts)
        const detectedInv = transactions.filter(t =>
          (global.PFD.Assets && typeof global.PFD.Assets.isInvestmentTransfer === 'function')
            ? global.PFD.Assets.isInvestmentTransfer(t)
            : (t.category === 'Investments' || t.isInvestmentTransfer)
        );
        if (detectedInv.length > 0) {
          const targetTx = detectedInv[0];
          const accName = global.PFD.Assets?.getInvestmentAccountName(targetTx) || 'Investment Account';
          setTimeout(() => {
            this.showToast(
              `Detected ${detectedInv.length} transfer(s) to ${accName}. Providing option to add ticker & stock price.`,
              'info',
              8000
            );
          }, 400);
        }
      } else {
        this.showToast(
          `Re-uploaded "${filesLabel}": 100% of ${totalDuplicates} rows detected as duplicates (0 added).`,
          'info',
          5000
        );
      }

      // After processing batch, refresh UI
      this.populateCategoryDropdowns();
      this.renderDashboardMetrics();
      this.renderTable();
    },

    /**
     * Bind Recognized Accounts section controls (inline edit name/type, add & remove account)
     */
    bindRecognizedAccounts() {
      const listEl = document.getElementById('recognized-accounts-list');
      const toggleAddBtn = document.getElementById('btn-toggle-add-account');
      const cancelAddBtn = document.getElementById('btn-cancel-add-account');
      const addForm = document.getElementById('form-add-recognized-account');

      const hideAddForm = () => {
        if (addForm) {
          addForm.classList.add('hidden');
          addForm.reset();
        }
      };

      if (toggleAddBtn && addForm) {
        toggleAddBtn.addEventListener('click', () => {
          const isHidden = addForm.classList.contains('hidden');
          if (isHidden) {
            addForm.classList.remove('hidden');
            const keyInput = document.getElementById('new-rec-acc-key');
            if (keyInput) keyInput.focus();
          } else {
            hideAddForm();
          }
        });
      }

      if (cancelAddBtn) {
        cancelAddBtn.addEventListener('click', hideAddForm);
      }

      if (addForm) {
        addForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const keyVal = document.getElementById('new-rec-acc-key')?.value?.trim() || '';
          const nameVal = document.getElementById('new-rec-acc-name')?.value?.trim() || '';
          const typeVal = document.getElementById('new-rec-acc-type')?.value || 'main';
          if (!keyVal) {
            this.showToast('Please enter an account number, IBAN, or identifier.', 'warning');
            return;
          }
          if (global.PFD.Storage && typeof global.PFD.Storage.upsertRecognizedAccount === 'function') {
            const res = global.PFD.Storage.upsertRecognizedAccount(keyVal, {
              label: nameVal || keyVal,
              accountType: typeVal
            });
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;
            this.advisorReport = null;
            hideAddForm();
            const intMsg = res.internalDetectedCount > 0
              ? ` (${res.internalDetectedCount} internal transfer${res.internalDetectedCount === 1 ? '' : 's'} auto-detected)`
              : '';
            this.showToast(`Added recognized account "${nameVal || keyVal}"${intMsg}.`, 'success', 4500);
            this.populateCategoryDropdowns();
            this.renderDashboardMetrics();
            this.renderTable();
          }
        });
      }

      if (listEl) {
        listEl.addEventListener('click', (e) => {
          const saveBtn = e.target.closest('.btn-save-rec-acc');
          if (saveBtn) {
            const row = saveBtn.closest('.recognized-account-row');
            if (!row) return;
            const accKey = row.getAttribute('data-account-key') || '';
            const nameInput = row.querySelector('.rec-acc-name-input');
            const typeSelect = row.querySelector('.rec-acc-type-select');
            const newName = nameInput ? nameInput.value.trim() : '';
            const newType = typeSelect ? typeSelect.value : 'main';

            if (!newName) {
              if (nameInput) nameInput.focus();
              this.showToast('Account display name cannot be empty.', 'warning');
              return;
            }

            if (global.PFD.Storage && typeof global.PFD.Storage.upsertRecognizedAccount === 'function') {
              const res = global.PFD.Storage.upsertRecognizedAccount(accKey, {
                label: newName,
                accountType: newType
              });
              this.state = global.PFD.Storage.loadState();
              global.PFD.state = this.state;
              this.advisorReport = null;
              const intMsg = res.internalDetectedCount > 0
                ? ` · ${res.internalDetectedCount} internal transfer${res.internalDetectedCount === 1 ? '' : 's'} detected`
                : '';
              this.showToast(`Saved account "${newName}" (${res.updatedTxCount} tx updated${intMsg}).`, 'success', 4500);
              this.populateCategoryDropdowns();
              this.renderDashboardMetrics();
              this.renderTable();
            }
            return;
          }

          const delBtn = e.target.closest('.btn-remove-rec-acc');
          if (delBtn) {
            const row = delBtn.closest('.recognized-account-row');
            const accKey = row ? row.getAttribute('data-account-key') : '';
            if (accKey && global.PFD.Storage && typeof global.PFD.Storage.removeRecognizedAccount === 'function') {
              global.PFD.Storage.removeRecognizedAccount(accKey);
              this.state = global.PFD.Storage.loadState();
              global.PFD.state = this.state;
              this.showToast(`Removed account "${accKey}".`, 'info', 3000);
              this.populateAccountFilterDropdown();
              this.renderRecognizedAccounts();
            }
          }
        });

        listEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && e.target && e.target.classList.contains('rec-acc-name-input')) {
            e.preventDefault();
            const row = e.target.closest('.recognized-account-row');
            const saveBtn = row ? row.querySelector('.btn-save-rec-acc') : null;
            if (saveBtn) saveBtn.click();
          }
        });
      }
    },

    /**
     * Render Recognized Accounts card from imported transactions and saved accountLabels
     */
    renderRecognizedAccounts() {
      const listEl = document.getElementById('recognized-accounts-list');
      const countEl = document.getElementById('recognized-accounts-count');
      if (!listEl) return;

      const txs = Array.isArray(this.state?.transactions) ? this.state.transactions.filter(t => t && !t.isDeleted) : [];
      const savedLabels = (this.state && this.state.accountLabels && typeof this.state.accountLabels === 'object')
        ? this.state.accountLabels
        : {};
      const Parser = global.PFD && global.PFD.Parser;

      const fromTxs = (Parser && typeof Parser.extractIdentifiableAccounts === 'function')
        ? Parser.extractIdentifiableAccounts(txs, savedLabels)
        : [];

      const byKey = new Map();
      for (const acc of fromTxs) {
        const saved = savedLabels[acc.accountKey];
        const resolvedType = (saved && saved.accountType)
          ? saved.accountType
          : (acc.detectedType === 'savings' ? 'savings' : (acc.detectedType === 'credit' ? 'credit' : 'main'));
        const resolvedName = (saved && saved.label)
          ? saved.label
          : (acc.rawAccountName || acc.suggestedLabel || acc.accountKey);
        byKey.set(acc.accountKey, {
          accountKey: acc.accountKey,
          label: resolvedName,
          accountType: resolvedType,
          txCount: acc.txCount,
          currencies: acc.currencies || [],
          dateRange: acc.dateRange || ''
        });
      }

      // Include any manually registered accounts from state.accountLabels that have 0 transactions so far
      for (const [key, cfg] of Object.entries(savedLabels)) {
        if (!key || byKey.has(key)) continue;
        byKey.set(key, {
          accountKey: key,
          label: (cfg && cfg.label) ? cfg.label : key,
          accountType: (cfg && cfg.accountType) ? cfg.accountType : 'main',
          txCount: 0,
          currencies: [],
          dateRange: ''
        });
      }

      const accounts = Array.from(byKey.values()).sort((a, b) => b.txCount - a.txCount || a.accountKey.localeCompare(b.accountKey));

      if (countEl) {
        countEl.textContent = String(accounts.length);
      }

      if (accounts.length === 0) {
        listEl.innerHTML = `<div class="text-muted" style="font-size: 0.82rem; padding: 0.5rem 0;">No accounts recognized yet. Import a bank or credit card CSV above, or click <strong>+ Add Account</strong>.</div>`;
        return;
      }

      listEl.innerHTML = accounts.map((acc) => {
        const currStr = acc.currencies.length > 0 ? ` · ${acc.currencies.join(', ')}` : '';
        const metaText = acc.txCount > 0
          ? `${acc.txCount} transaction${acc.txCount === 1 ? '' : 's'}${currStr}${acc.dateRange ? ` · ${acc.dateRange}` : ''}`
          : 'Registered manually (0 transactions yet)';
        const removeBtn = acc.txCount === 0
          ? `<button type="button" class="btn btn-sm btn-ghost text-danger btn-remove-rec-acc" title="Remove registered account">&times;</button>`
          : '';

        return `
          <div class="recognized-account-row" data-account-key="${escapeHtml(acc.accountKey)}">
            <div>
              <div class="recognized-account-id">${escapeHtml(acc.accountKey)}</div>
              <div class="recognized-account-meta">${escapeHtml(metaText)}</div>
            </div>
            <div>
              <input type="text" class="form-input rec-acc-name-input" value="${escapeHtml(acc.label)}" placeholder="Account name" maxlength="48" aria-label="Display name for ${escapeHtml(acc.accountKey)}" style="width: 100%;">
            </div>
            <div>
              <select class="form-select rec-acc-type-select" aria-label="Account type for ${escapeHtml(acc.accountKey)}" style="width: 100%;">
                <option value="main" ${acc.accountType === 'main' ? 'selected' : ''}>Checking</option>
                <option value="savings" ${acc.accountType === 'savings' ? 'selected' : ''}>Savings</option>
                <option value="credit" ${acc.accountType === 'credit' ? 'selected' : ''}>Credit Card</option>
                <option value="custom" ${acc.accountType === 'custom' ? 'selected' : ''}>Custom</option>
              </select>
            </div>
            <div style="display: flex; align-items: center; gap: 0.35rem; justify-content: flex-end;">
              <button type="button" class="btn btn-sm btn-primary btn-save-rec-acc">Save</button>
              ${removeBtn}
            </div>
          </div>
        `;
      }).join('');
    },

    /**
     * Populate Category Dropdown Options
     */
    populateCategoryDropdowns() {
      const filterCat = document.getElementById('filter-category');
      const editCat = document.getElementById('edit-tx-category');
      const bulkCat = document.getElementById('bulk-edit-category');

      // Aggregate all categories from seed/transactions + defaults
      const catSet = new Set(DEFAULT_CATEGORIES);
      if (this.state && Array.isArray(this.state.transactions)) {
        this.state.transactions.forEach(t => {
          if (t.category && typeof t.category === 'string') {
            catSet.add(t.category);
          }
        });
      }

      const sortedCategories = Array.from(catSet).sort((a, b) => a.localeCompare(b));

      if (filterCat) {
        const currentVal = filterCat.value || 'all';
        let optionsHtml = '<option value="all">All Categories</option>';
        sortedCategories.forEach(cat => {
          const selected = cat === currentVal ? 'selected' : '';
          optionsHtml += `<option value="${escapeHtml(cat)}" ${selected}>${escapeHtml(cat)}</option>`;
        });
        filterCat.innerHTML = optionsHtml;
      }

      if (editCat) {
        let editOptionsHtml = '';
        sortedCategories.forEach(cat => {
          editOptionsHtml += `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`;
        });
        editCat.innerHTML = editOptionsHtml;
      }

      if (bulkCat) {
        const curBulkVal = bulkCat.value || '__unchanged__';
        let bulkOptionsHtml = '<option value="__unchanged__">— Keep existing categories —</option>';
        sortedCategories.forEach(cat => {
          const selected = cat === curBulkVal ? 'selected' : '';
          bulkOptionsHtml += `<option value="${escapeHtml(cat)}" ${selected}>${escapeHtml(cat)}</option>`;
        });
        bulkCat.innerHTML = bulkOptionsHtml;
      }

      this.populateAccountFilterDropdown();
    },

    /**
     * Dynamically populate the Transactions Account filter with built-in types + any custom account labels
     */
    populateAccountFilterDropdown() {
      const filterAccount = document.getElementById('filter-account');
      if (!filterAccount) return;

      const currentVal = filterAccount.value || 'all';
      const standardNames = new Set(['main checking', 'checking', 'savings', 'savings account', 'credit card']);
      const customNames = new Set();

      if (this.state && Array.isArray(this.state.transactions)) {
        this.state.transactions.forEach(t => {
          const name = String(t?.accountName || '').trim();
          if (name && !standardNames.has(name.toLowerCase())) {
            customNames.add(name);
          }
        });
      }

      let html = `
        <option value="all" ${currentVal === 'all' ? 'selected' : ''}>All Accounts</option>
        <option value="main" ${currentVal === 'main' ? 'selected' : ''}>Checking</option>
        <option value="savings" ${currentVal === 'savings' ? 'selected' : ''}>Savings</option>
        <option value="credit" ${currentVal === 'credit' ? 'selected' : ''}>Credit Card</option>
      `;

      Array.from(customNames).sort((a, b) => a.localeCompare(b)).forEach(label => {
        const val = `label:${label}`;
        const selected = currentVal === val ? 'selected' : '';
        html += `<option value="${escapeHtml(val)}" ${selected}>${escapeHtml(label)}</option>`;
      });

      filterAccount.innerHTML = html;
    },

    /**
     * Bind Table Filtering, Search, Sorting, Pagination, and Selection
     */
    bindTableControls() {
      // 1. Real-time Search Input
      const searchInput = document.getElementById('tx-search');
      const clearSearchBtn = document.getElementById('btn-clear-search');
      const resetSearchEmpty = document.getElementById('btn-reset-search-empty');

      if (searchInput) {
        let searchDebounceTimer = null;
        searchInput.addEventListener('input', (e) => {
          this.txView.searchQuery = e.target.value.trim();
          if (clearSearchBtn) {
            clearSearchBtn.classList.toggle('hidden', this.txView.searchQuery.length === 0);
          }
          this.txView.currentPage = 1;
          if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
          if (e && e.isTrusted) {
            searchDebounceTimer = setTimeout(() => {
              searchDebounceTimer = null;
              this.renderTable();
            }, 150);
          } else {
            this.renderTable();
          }
        });
      }

      if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', () => {
          if (searchInput) searchInput.value = '';
          this.txView.searchQuery = '';
          clearSearchBtn.classList.add('hidden');
          this.txView.currentPage = 1;
          this.renderTable();
          if (searchInput) searchInput.focus();
        });
      }

      if (resetSearchEmpty) {
        resetSearchEmpty.addEventListener('click', () => {
          this.resetFilters();
        });
      }

      // 2. Dropdown Filters
      const filterAccount = document.getElementById('filter-account');
      if (filterAccount) {
        filterAccount.addEventListener('change', (e) => {
          this.txView.accountFilter = e.target.value;
          this.txView.currentPage = 1;
          this.renderTable();
        });
      }

      const filterCat = document.getElementById('filter-category');
      if (filterCat) {
        filterCat.addEventListener('change', (e) => {
          this.txView.categoryFilter = e.target.value;
          this.txView.currentPage = 1;
          this.renderTable();
        });
      }

      const filterInternal = document.getElementById('filter-internal');
      if (filterInternal) {
        filterInternal.addEventListener('change', (e) => {
          this.txView.internalFilter = e.target.value;
          this.txView.currentPage = 1;
          this.renderTable();
        });
      }

      const btnClearFilters = document.getElementById('btn-clear-filters');
      if (btnClearFilters) {
        btnClearFilters.addEventListener('click', () => {
          this.resetFilters();
        });
      }

      // 3. Sortable Column Headers
      const tableHeaders = document.querySelectorAll('#tx-table th.th-sortable');
      tableHeaders.forEach(th => {
        th.addEventListener('click', () => {
          const col = th.getAttribute('data-sort');
          if (this.txView.sortColumn === col) {
            this.txView.sortDirection = this.txView.sortDirection === 'asc' ? 'desc' : 'asc';
          } else {
            this.txView.sortColumn = col;
            this.txView.sortDirection = col === 'date' || col === 'amount' ? 'desc' : 'asc';
          }
          this.renderTable();
        });
      });

      // 4. Pagination Page Size
      const selectPageSize = document.getElementById('select-page-size');
      if (selectPageSize) {
        selectPageSize.addEventListener('change', (e) => {
          this.txView.pageSize = e.target.value === 'all' ? 'all' : parseInt(e.target.value, 10);
          this.txView.currentPage = 1;
          this.renderTable();
        });
      }

      // 5. Pager Navigation Buttons
      const btnFirst = document.getElementById('btn-first-page');
      const btnPrev = document.getElementById('btn-prev-page');
      const btnNext = document.getElementById('btn-next-page');
      const btnLast = document.getElementById('btn-last-page');

      if (btnFirst) btnFirst.addEventListener('click', () => { this.txView.currentPage = 1; this.renderTable(); });
      if (btnPrev) btnPrev.addEventListener('click', () => { this.txView.currentPage = Math.max(1, this.txView.currentPage - 1); this.renderTable(); });
      if (btnNext) btnNext.addEventListener('click', () => { this.txView.currentPage++; this.renderTable(); });
      if (btnLast) btnLast.addEventListener('click', () => { this.txView.currentPage = this.getLastPageIndex(); this.renderTable(); });

      // 6. Header Select All Checkbox
      const selectAllCb = document.getElementById('select-all-tx');
      if (selectAllCb) {
        selectAllCb.addEventListener('change', (e) => {
          const visibleRows = this.getVisiblePageTransactions();
          if (e.target.checked) {
            visibleRows.forEach(tx => this.txView.selectedIds.add(String(tx.id)));
          } else {
            visibleRows.forEach(tx => this.txView.selectedIds.delete(String(tx.id)));
          }
          this.updateSelectionUI();
          this.renderVisibleCheckboxes();
        });
      }

      // 7a. Bulk Edit Button
      const btnBulkEdit = document.getElementById('btn-bulk-edit');
      if (btnBulkEdit) {
        btnBulkEdit.addEventListener('click', () => {
          if (this.txView.selectedIds.size === 0) return;
          this.openBulkEditModal(btnBulkEdit);
        });
      }

      // 7b. Bulk Delete Button
      const btnBulkDelete = document.getElementById('btn-bulk-delete');
      if (btnBulkDelete) {
        btnBulkDelete.addEventListener('click', () => {
          const count = this.txView.selectedIds.size;
          if (count === 0) return;

          this.showConfirmDialog(
            'Confirm Bulk Delete',
            `Are you sure you want to permanently delete all ${count} selected transaction(s)? Dashboard figures will be updated immediately.`,
            () => {
              if (global.PFD.Storage) {
                const idsToDelete = Array.from(this.txView.selectedIds);
                global.PFD.Storage.bulkDeleteTransactions(idsToDelete);
                this.state = global.PFD.Storage.loadState();
                global.PFD.state = this.state;
                this.txView.selectedIds.clear();

                this.showToast(`Bulk deleted ${count} transaction(s).`, 'success');
                this.renderDashboardMetrics();
                this.renderTable();
              }
            },
            btnBulkDelete
          );
        });
      }

      // 8. Row Action Event Delegation (Edit, Delete, Checkbox)
      const tableBody = document.getElementById('tx-table-body');
      if (tableBody) {
        tableBody.addEventListener('click', (e) => {
          // Investment Ticker button
          const invBtn = e.target.closest('.btn-open-inv-ticker');
          if (invBtn) {
            const id = invBtn.getAttribute('data-id');
            this.openInvestmentTickerModal(id, invBtn);
            return;
          }

          // Edit button
          const editBtn = e.target.closest('.btn-edit-tx');
          if (editBtn) {
            const id = editBtn.getAttribute('data-id');
            this.openEditModal(id, editBtn);
            return;
          }

          // Delete button
          const deleteBtn = e.target.closest('.btn-delete-tx');
          if (deleteBtn) {
            const id = deleteBtn.getAttribute('data-id');
            this.handleSingleDelete(id, deleteBtn);
            return;
          }
        });

        tableBody.addEventListener('change', (e) => {
          const cb = e.target.closest('.tx-select-cb');
          if (cb) {
            const id = cb.getAttribute('data-id');
            if (cb.checked) {
              this.txView.selectedIds.add(id);
            } else {
              this.txView.selectedIds.delete(id);
            }
            const tr = cb.closest('tr');
            if (tr) tr.classList.toggle('row-selected', cb.checked);
            this.updateSelectionUI();
          }
        });
      }
    },

    resetFilters() {
      const searchInput = document.getElementById('tx-search');
      const clearSearchBtn = document.getElementById('btn-clear-search');
      const filterAccount = document.getElementById('filter-account');
      const filterCat = document.getElementById('filter-category');
      const filterInternal = document.getElementById('filter-internal');

      if (searchInput) searchInput.value = '';
      if (clearSearchBtn) clearSearchBtn.classList.add('hidden');
      if (filterAccount) filterAccount.value = 'all';
      if (filterCat) filterCat.value = 'all';
      if (filterInternal) filterInternal.value = 'all';

      this.txView.searchQuery = '';
      this.txView.accountFilter = 'all';
      this.txView.categoryFilter = 'all';
      this.txView.internalFilter = 'all';
      this.txView.currentPage = 1;
      this.renderTable();
    },

    /**
     * Compute filtered transaction list
     */
    getFilteredTransactions() {
      if (!this.state || !Array.isArray(this.state.transactions)) return [];

      let list = this.state.transactions;

      // 1. Account Filter
      if (this.txView.accountFilter !== 'all') {
        const rawFilter = this.txView.accountFilter;
        if (rawFilter.startsWith('label:')) {
          const targetLabel = rawFilter.slice(6).toLowerCase();
          list = list.filter(t => String(t.accountName || '').trim().toLowerCase() === targetLabel);
        } else {
          const filterAcc = rawFilter.toLowerCase();
          list = list.filter(t => {
            const name = (t.accountName || '').toLowerCase();
            const num = (t.account || '').toLowerCase();
            const type = (t.accountType || '').toLowerCase();
            if (filterAcc === 'main') {
              return type === 'main' || name.includes('checking') || name.includes('main');
            }
            if (filterAcc === 'savings') {
              return type === 'savings' || name.includes('saving');
            }
            if (filterAcc === 'credit') {
              return type === 'credit' || name.includes('credit');
            }
            return name.includes(filterAcc) || num.includes(filterAcc) || type === filterAcc;
          });
        }
      }

      // 2. Category Filter
      if (this.txView.categoryFilter !== 'all') {
        list = list.filter(t => t.category === this.txView.categoryFilter);
      }

      // 3. Internal Transfer Filter
      if (this.txView.internalFilter === 'exclude_internal') {
        list = list.filter(t => !t.isInternal);
      } else if (this.txView.internalFilter === 'only_internal') {
        list = list.filter(t => !!t.isInternal);
      }

      // 4. Real-time Full-text Search
      if (this.txView.searchQuery) {
        const q = this.txView.searchQuery.toLowerCase();
        list = list.filter(t => {
          const merchant = (t.merchant || '').toLowerCase();
          const desc = (t.description || '').toLowerCase();
          const notes = (t.notes || '').toLowerCase();
          const cat = (t.category || '').toLowerCase();
          const accName = (t.accountName || '').toLowerCase();
          const accNum = (t.account || '').toLowerCase();
          const amountStr = String(t.amount || '');
          const dateStr = (t.displayDate || t.date || '').toLowerCase();

          return merchant.includes(q) ||
                 desc.includes(q) ||
                 notes.includes(q) ||
                 cat.includes(q) ||
                 accName.includes(q) ||
                 accNum.includes(q) ||
                 amountStr.includes(q) ||
                 dateStr.includes(q);
        });
      }

      return list;
    },

    /**
     * Compute sorted transaction list
     */
    getSortedFilteredTransactions() {
      const list = this.getFilteredTransactions();
      const col = this.txView.sortColumn;
      const dir = this.txView.sortDirection === 'asc' ? 1 : -1;

      return list.slice().sort((a, b) => {
        if (col === 'date') {
          const valA = a.date || '';
          const valB = b.date || '';
          return valA.localeCompare(valB) * dir;
        }

        if (col === 'direction') {
          const flowVal = (t) => (Number(t.amount) > 0 ? 1 : (Number(t.amount) < 0 ? -1 : 0));
          const diff = (flowVal(a) - flowVal(b)) * dir;
          if (diff !== 0) return diff;
          return String(b.date || '').localeCompare(String(a.date || ''));
        }

        if (col === 'amount') {
          const Models = global.PFD && global.PFD.Models;
          const rates = this.state?.exchangeRates;
          const rawA = typeof a.amount === 'number' ? a.amount : 0;
          const rawB = typeof b.amount === 'number' ? b.amount : 0;
          const numA = (Models && typeof Models.convertCurrency === 'function')
            ? Models.convertCurrency(rawA, a.currency || 'CZK', 'CZK', rates)
            : rawA;
          const numB = (Models && typeof Models.convertCurrency === 'function')
            ? Models.convertCurrency(rawB, b.currency || 'CZK', 'CZK', rates)
            : rawB;
          return (numA - numB) * dir;
        }

        if (col === 'accountName') {
          const valA = String(a.accountName || a.account || '');
          const valB = String(b.accountName || b.account || '');
          return valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
        }

        if (col === 'merchant') {
          const valA = String(a.merchant || a.counterpartyName || a.counterpartyAccount || '');
          const valB = String(b.merchant || b.counterpartyName || b.counterpartyAccount || '');
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.description || '').localeCompare(String(b.description || ''), undefined, { sensitivity: 'base' }) * dir;
        }

        if (col === 'description') {
          const valA = String(a.description || '');
          const valB = String(b.description || '');
          const cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
          if (cmp !== 0) return cmp;
          return String(a.merchant || '').localeCompare(String(b.merchant || ''), undefined, { sensitivity: 'base' }) * dir;
        }

        if (col === 'category') {
          const valA = String(a.isInternal ? 'Internal Transfer' : (a.category || 'Other'));
          const valB = String(b.isInternal ? 'Internal Transfer' : (b.category || 'Other'));
          return valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
        }

        const valA = String(a[col] || '');
        const valB = String(b[col] || '');
        return valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
      });
    },

    getLastPageIndex() {
      const total = this.getFilteredTransactions().length;
      if (this.txView.pageSize === 'all') return 1;
      return Math.max(1, Math.ceil(total / this.txView.pageSize));
    },

    getVisiblePageTransactions() {
      const sorted = this.getSortedFilteredTransactions();
      if (this.txView.pageSize === 'all') return sorted;

      const pageSize = this.txView.pageSize;
      const startIndex = (this.txView.currentPage - 1) * pageSize;
      return sorted.slice(startIndex, startIndex + pageSize);
    },

    /**
     * Render the Transaction Table
     */
    renderTable() {
      const tbody = document.getElementById('tx-table-body');
      const emptyState = document.getElementById('tx-empty-state');
      const table = document.getElementById('tx-table');

      if (!tbody) return;

      this.renderRecognizedAccounts();

      const sortedList = this.getSortedFilteredTransactions();
      const totalCount = sortedList.length;

      // Ensure currentPage is valid
      const maxPages = this.txView.pageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalCount / this.txView.pageSize));
      if (this.txView.currentPage > maxPages) {
        this.txView.currentPage = maxPages;
      }
      if (this.txView.currentPage < 1) {
        this.txView.currentPage = 1;
      }

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const Models = global.PFD.Models;

      let visiblePageItems = [];
      if (totalCount === 0) {
        tbody.innerHTML = '';
        if (emptyState) emptyState.classList.remove('hidden');
        if (table) table.classList.add('hidden');
      } else {
        if (emptyState) emptyState.classList.add('hidden');
        if (table) table.classList.remove('hidden');

        const pageSize = this.txView.pageSize === 'all' ? totalCount : this.txView.pageSize;
        const startIndex = (this.txView.currentPage - 1) * pageSize;
        const pageItems = sortedList.slice(startIndex, startIndex + pageSize);
        visiblePageItems = pageItems;

        let rowsHtml = '';
        pageItems.forEach(tx => {
          const isSelected = this.txView.selectedIds.has(String(tx.id));
          const isPos = tx.amount > 0;
          const isZero = tx.amount === 0;
          const amountClass = isPos ? 'tx-positive' : (isZero ? 'tx-zero' : 'tx-negative');

          let formattedAmount;
          const txCurr = tx.currency || 'CZK';
          if (Models && typeof Models.formatCurrency === 'function') {
            const convertedAmount = txCurr === activeCurr
              ? tx.amount
              : Models.convertCurrency(tx.amount, txCurr, activeCurr, this.state?.exchangeRates);
            formattedAmount = Models.formatCurrency(convertedAmount, activeCurr);
            if (isPos && !formattedAmount.startsWith('+')) {
              formattedAmount = '+' + formattedAmount;
            }
          } else {
            formattedAmount = `${tx.amount.toFixed(2)} ${txCurr}`;
          }

          let accountClass = 'account-main';
          if (tx.accountType === 'savings' || (tx.accountName || '').toLowerCase().includes('saving')) accountClass = 'account-savings';
          else if (tx.accountType === 'credit' || (tx.accountName || '').toLowerCase().includes('credit')) accountClass = 'account-card';

          const categoryPill = tx.isInternal
            ? `<span class="badge-internal" title="Excluded from external living expenses and income">Internal Transfer</span>`
            : (tx.category === 'Deposit'
              ? `<span class="badge-category badge-category-deposit" title="Linked to Deposits under Assets">Deposit</span>`
              : `<span class="badge-category">${escapeHtml(tx.category || 'Other')}</span>`);

          const notesTag = tx.notes
            ? `<span class="tx-note-tag" title="${escapeHtml(tx.notes)}"> 📝 ${escapeHtml(tx.notes)}</span>`
            : '';

          const isInv = (global.PFD.Assets && typeof global.PFD.Assets.isInvestmentTransfer === 'function')
            ? global.PFD.Assets.isInvestmentTransfer(tx)
            : (tx.category === 'Investments' || tx.isInvestmentTransfer);

          let invTag = '';
          let invActionBtn = '';
          if (isInv) {
            const accName = global.PFD.Assets?.getInvestmentAccountName(tx) || 'Investment';
            if (tx.ticker) {
              const parsedPrice = (tx.stockPrice !== undefined && tx.stockPrice !== null && tx.stockPrice !== '') ? Number(tx.stockPrice) : NaN;
              const priceText = Number.isFinite(parsedPrice) ? ` @ ${parsedPrice}` : '';
              const safePriceText = escapeHtml(priceText);
              invTag = ` <button type="button" class="btn-investment-badge btn-open-inv-ticker" data-id="${escapeHtml(tx.id)}" title="Investment purchase (${escapeHtml(accName)}): ${escapeHtml(tx.ticker)}${safePriceText} — Click to edit">📈 ${escapeHtml(tx.ticker)}${safePriceText}</button>`;
              invActionBtn = `<button type="button" class="btn btn-sm btn-outline-primary btn-open-inv-ticker" data-id="${escapeHtml(tx.id)}" title="Edit Ticker &amp; Stock Price">Ticker</button>`;
            } else {
              invTag = ` <button type="button" class="btn-add-ticker btn-open-inv-ticker" data-id="${escapeHtml(tx.id)}" title="Transfer to ${escapeHtml(accName)} detected — Click to add ticker symbol and purchase price">➕ Add Ticker</button>`;
              invActionBtn = `<button type="button" class="btn btn-sm btn-outline-primary btn-open-inv-ticker" data-id="${escapeHtml(tx.id)}" title="Add Ticker &amp; Stock Price">+ Ticker</button>`;
            }
          }

          const merchantDisplay = tx.merchant || tx.counterpartyName || tx.counterpartyAccount || '—';
          const destAccHtml = (tx.counterpartyAccount && String(tx.counterpartyAccount).trim() !== String(merchantDisplay).trim())
            ? `<div class="tx-dest-acc text-muted" style="font-size: 0.72rem; margin-top: 0.1rem;" title="Destination account: ${escapeHtml(tx.counterpartyAccount)}">${escapeHtml(tx.counterpartyAccount)}</div>`
            : '';

          let flowIconHtml;
          if (isPos) {
            const flowTitle = tx.isInternal ? 'Internal Transfer (In)' : 'Payment In';
            const flowClass = tx.isInternal ? 'tx-flow-internal' : 'tx-flow-in';
            flowIconHtml = `<span class="tx-flow-icon ${flowClass}" title="${flowTitle}" aria-label="${flowTitle}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="17" y1="7" x2="7" y2="17"></line><polyline points="17 17 7 17 7 7"></polyline></svg></span>`;
          } else if (!isZero) {
            const flowTitle = tx.isInternal ? 'Internal Transfer (Out)' : 'Payment Out';
            const flowClass = tx.isInternal ? 'tx-flow-internal' : 'tx-flow-out';
            flowIconHtml = `<span class="tx-flow-icon ${flowClass}" title="${flowTitle}" aria-label="${flowTitle}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg></span>`;
          } else {
            flowIconHtml = `<span class="tx-flow-icon tx-flow-zero" title="Zero amount" aria-label="Zero amount"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg></span>`;
          }

          rowsHtml += `
            <tr data-id="${escapeHtml(tx.id)}" class="${isSelected ? 'row-selected' : ''}">
              <td class="td-cb">
                <input type="checkbox" class="tx-select-cb" data-id="${escapeHtml(tx.id)}" ${isSelected ? 'checked' : ''} aria-label="Select transaction">
              </td>
              <td class="tx-date tabular-nums">${escapeHtml(tx.displayDate || tx.date)}</td>
              <td class="td-flow">${flowIconHtml}</td>
              <td><span class="badge-account ${accountClass}">${escapeHtml(tx.accountName || tx.account)}</span></td>
              <td class="td-merchant">
                <div class="tx-merchant" title="${escapeHtml(merchantDisplay)}">${escapeHtml(merchantDisplay)}</div>
                ${destAccHtml}
              </td>
              <td class="td-desc">
                <div class="tx-desc" title="${escapeHtml(tx.description || '')}">${escapeHtml(tx.description || '—')}${notesTag}${invTag}</div>
              </td>
              <td>${categoryPill}</td>
              <td class="td-amount ${amountClass} tabular-nums">${escapeHtml(formattedAmount)}</td>
              <td class="td-actions">
                ${invActionBtn}
                <button type="button" class="btn btn-sm btn-outline btn-edit-tx" data-id="${escapeHtml(tx.id)}" title="Edit transaction">Edit</button>
                <button type="button" class="btn btn-sm btn-outline-danger btn-delete-tx" data-id="${escapeHtml(tx.id)}" title="Delete transaction">Delete</button>
              </td>
            </tr>
          `;
        });

        tbody.innerHTML = rowsHtml;
      }

      this._lastVisiblePageTxs = visiblePageItems;

      // Update Pagination & Selection Indicators
      this.updatePaginationUI(totalCount);
      this.updateSortIndicators();
      this.updateSelectionUI(visiblePageItems);
    },

    updatePaginationUI(totalCount) {
      const summaryEl = document.getElementById('tx-count-summary');
      const pageInfoEl = document.getElementById('page-info');
      const btnFirst = document.getElementById('btn-first-page');
      const btnPrev = document.getElementById('btn-prev-page');
      const btnNext = document.getElementById('btn-next-page');
      const btnLast = document.getElementById('btn-last-page');

      const maxPages = this.txView.pageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalCount / this.txView.pageSize));
      const pageSize = this.txView.pageSize === 'all' ? totalCount : this.txView.pageSize;
      const start = totalCount === 0 ? 0 : (this.txView.currentPage - 1) * pageSize + 1;
      const end = totalCount === 0 ? 0 : Math.min(totalCount, this.txView.currentPage * pageSize);

      if (summaryEl) {
        summaryEl.textContent = `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${totalCount.toLocaleString()}`;
      }

      if (pageInfoEl) {
        pageInfoEl.textContent = `Page ${this.txView.currentPage} of ${maxPages}`;
      }

      if (btnFirst) btnFirst.disabled = this.txView.currentPage <= 1;
      if (btnPrev) btnPrev.disabled = this.txView.currentPage <= 1;
      if (btnNext) btnNext.disabled = this.txView.currentPage >= maxPages;
      if (btnLast) btnLast.disabled = this.txView.currentPage >= maxPages;
    },

    updateSortIndicators() {
      const cols = ['date', 'direction', 'accountName', 'merchant', 'description', 'category', 'amount'];
      cols.forEach(col => {
        const icon = document.getElementById(`sort-icon-${col}`);
        const th = document.querySelector(`#tx-table th[data-sort="${col}"]`);
        if (icon && th) {
          if (this.txView.sortColumn === col) {
            th.classList.toggle('sorted-asc', this.txView.sortDirection === 'asc');
            th.classList.toggle('sorted-desc', this.txView.sortDirection === 'desc');
            icon.textContent = this.txView.sortDirection === 'asc' ? '▲' : '▼';
          } else {
            th.classList.remove('sorted-asc', 'sorted-desc');
            icon.textContent = '';
          }
        }
      });
    },

    updateSelectionUI(visibleOverride = null) {
      const selectAllCb = document.getElementById('select-all-tx');
      const btnBulkEdit = document.getElementById('btn-bulk-edit');
      const btnBulkDelete = document.getElementById('btn-bulk-delete');
      const selectedEditCountBadge = document.getElementById('selected-edit-count');
      const selectedCountBadge = document.getElementById('selected-count');
      const selectionSummary = document.getElementById('selection-summary');

      const visible = Array.isArray(visibleOverride)
        ? visibleOverride
        : (Array.isArray(this._lastVisiblePageTxs) ? this._lastVisiblePageTxs : this.getVisiblePageTransactions());
      const selectedCount = this.txView.selectedIds.size;

      if (selectedEditCountBadge) {
        selectedEditCountBadge.textContent = String(selectedCount);
      }

      if (selectedCountBadge) {
        selectedCountBadge.textContent = String(selectedCount);
      }

      if (btnBulkEdit) {
        btnBulkEdit.disabled = selectedCount === 0;
      }

      if (btnBulkDelete) {
        btnBulkDelete.disabled = selectedCount === 0;
      }

      if (selectionSummary) {
        selectionSummary.textContent = selectedCount > 0
          ? `${selectedCount} transaction(s) selected`
          : 'No transactions selected';
      }

      if (selectAllCb) {
        if (visible.length === 0) {
          selectAllCb.checked = false;
          selectAllCb.indeterminate = false;
        } else {
          const visibleSelectedCount = visible.filter(tx => this.txView.selectedIds.has(String(tx.id))).length;
          if (visibleSelectedCount === visible.length) {
            selectAllCb.checked = true;
            selectAllCb.indeterminate = false;
          } else if (visibleSelectedCount > 0) {
            selectAllCb.checked = false;
            selectAllCb.indeterminate = true;
          } else {
            selectAllCb.checked = false;
            selectAllCb.indeterminate = false;
          }
        }
      }
    },

    renderVisibleCheckboxes() {
      const checkboxes = document.querySelectorAll('#tx-table-body .tx-select-cb');
      checkboxes.forEach(cb => {
        const id = cb.getAttribute('data-id');
        const isSelected = this.txView.selectedIds.has(id);
        cb.checked = isSelected;
        const tr = cb.closest('tr');
        if (tr) tr.classList.toggle('row-selected', isSelected);
      });
    },

    /**
     * Edit Transaction Modal
     */
    bindEditModal() {
      const modal = document.getElementById('edit-tx-modal');
      const form = document.getElementById('edit-tx-form');
      const btnClose = document.getElementById('btn-close-modal');
      const btnCancel = document.getElementById('btn-cancel-modal');
      const catSelect = document.getElementById('edit-tx-category');

      const closeModal = () => this.closeEditModal();

      if (btnClose) btnClose.addEventListener('click', closeModal);
      if (btnCancel) btnCancel.addEventListener('click', closeModal);

      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeModal();
        });
      }

      const syncEditDepositSection = () => {
        const depSection = document.getElementById('edit-tx-deposit-section');
        const depNameInput = document.getElementById('edit-tx-deposit-name');
        const internalCb = document.getElementById('edit-tx-is-internal');
        if (!depSection || !catSelect) return;

        const isDeposit = catSelect.value === 'Deposit' && !(internalCb && internalCb.checked);
        if (isDeposit) {
          depSection.classList.remove('hidden');
          if (depNameInput && !depNameInput.value.trim()) {
            const merchantVal = document.getElementById('edit-tx-merchant')?.value?.trim() || '';
            const descVal = document.getElementById('edit-tx-description')?.value?.trim() || '';
            depNameInput.value = merchantVal || descVal;
          }
        } else {
          depSection.classList.add('hidden');
        }
      };

      const internalCheckbox = document.getElementById('edit-tx-is-internal');
      if (internalCheckbox) {
        internalCheckbox.addEventListener('change', syncEditDepositSection);
      }

      if (catSelect) {
        catSelect.addEventListener('change', () => {
          syncEditDepositSection();
          const invSection = document.getElementById('edit-tx-investment-section');
          if (invSection) {
            const id = document.getElementById('edit-tx-id').value;
            const currentTx = this.state?.transactions?.find(t => t.id === id);
            const isAutoInv = currentTx && (global.PFD.Assets?.isInvestmentTransfer?.(currentTx));
            if (catSelect.value === 'Investments' || isAutoInv) {
              invSection.classList.remove('hidden');
              const invBadge = document.getElementById('edit-tx-investment-badge');
              if (invBadge) {
                const accName = currentTx ? global.PFD.Assets?.getInvestmentAccountName(currentTx) : 'Investments';
                invBadge.textContent = catSelect.value === 'Investments' ? 'Investment Category Selected' : `${accName} Detected`;
              }
              const tickerInput = document.getElementById('edit-tx-ticker');
              const priceInput = document.getElementById('edit-tx-stock-price');
              const datalist = document.getElementById('edit-tx-ticker-datalist');
              const chipsContainer = document.getElementById('edit-tx-ticker-chips');
              this.renderTickerSuggestions(datalist, chipsContainer, tickerInput, priceInput, tickerInput ? tickerInput.value : '');
            } else {
              invSection.classList.add('hidden');
            }
          }
        });
      }

      const editTickerInput = document.getElementById('edit-tx-ticker');
      if (editTickerInput) {
        editTickerInput.addEventListener('input', () => {
          const val = editTickerInput.value.trim().toUpperCase();
          const chips = document.querySelectorAll('#edit-tx-ticker-chips .ticker-chip');
          chips.forEach(c => {
            if (c.getAttribute('data-ticker') === val) {
              c.classList.add('active');
            } else {
              c.classList.remove('active');
            }
          });
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const id = document.getElementById('edit-tx-id').value;
          const merchant = document.getElementById('edit-tx-merchant').value.trim();
          const description = document.getElementById('edit-tx-description').value.trim();
          const category = document.getElementById('edit-tx-category').value;
          const amountRaw = document.getElementById('edit-tx-amount').value;
          const isInternal = document.getElementById('edit-tx-is-internal').checked;
          const notes = document.getElementById('edit-tx-notes').value.trim();

          const amount = parseFloat(amountRaw);
          if (isNaN(amount)) {
            this.showToast('Please enter a valid numeric amount.', 'danger');
            return;
          }

          if (global.PFD.Storage) {
            const effectiveCategory = isInternal ? 'Internal Transfer' : category;
            const depNameInput = document.getElementById('edit-tx-deposit-name');
            const updates = {
              merchant,
              description,
              category: effectiveCategory,
              amount,
              isInternal,
              notes
            };

            if (effectiveCategory === 'Deposit' && depNameInput) {
              updates.depositAssetName = depNameInput.value.trim();
            }

            const invSection = document.getElementById('edit-tx-investment-section');
            if (invSection && !invSection.classList.contains('hidden')) {
              const tickerInput = document.getElementById('edit-tx-ticker');
              const priceInput = document.getElementById('edit-tx-stock-price');
              const tVal = tickerInput ? tickerInput.value.trim().toUpperCase() : '';
              updates.ticker = tVal || null;
              updates.tickerSymbol = tVal || null;

              if (priceInput && priceInput.value.trim()) {
                const parsedP = parseFloat(priceInput.value.trim().replace(',', '.'));
                updates.stockPrice = (!isNaN(parsedP) && parsedP >= 0) ? parsedP : null;
              } else {
                updates.stockPrice = null;
              }
            } else {
              const existingTx = this.state?.transactions?.find(t => t.id === id);
              if (existingTx && (existingTx.ticker || existingTx.stockPrice)) {
                updates.ticker = null;
                updates.tickerSymbol = null;
                updates.stockPrice = null;
              }
            }

            const existingBeforeEdit = this.state?.transactions?.find(t => t && t.id === id);
            const prevCategory = existingBeforeEdit ? existingBeforeEdit.category : null;

            const updatedTx = global.PFD.Storage.updateTransaction(id, updates);
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;
            this.advisorReport = null;

            closeModal();
            const toastMsg = effectiveCategory === 'Deposit'
              ? `Updated "${merchant || id}" and synced Deposits under Assets.`
              : `Updated "${merchant || id}" to ${effectiveCategory}.`;
            this.showToast(toastMsg, 'success');
            this.populateCategoryDropdowns();
            this.renderDashboardMetrics();
            this.renderTable();

            // Find similar transactions by source account, payment & description, and ask user to confirm with checkboxes
            const Parser = global.PFD.Parser;
            const liveTx = (this.state && Array.isArray(this.state.transactions))
              ? (this.state.transactions.find(t => t && t.id === id) || updatedTx)
              : updatedTx;
            const candidates = (liveTx && Parser && typeof Parser.findSimilarTransactions === 'function')
              ? Parser.findSimilarTransactions(liveTx, effectiveCategory, this.state?.transactions || [], prevCategory)
              : [];

            if (candidates.length > 0) {
              this.openSimilarTxConfirmModal({
                sourceTx: liveTx,
                targetCategory: effectiveCategory,
                candidates,
                triggerTxId: id
              });
            } else {
              // After renderTable(), ensure focus is restored to the edited row's button if trigger was re-rendered
              const newBtn = document.querySelector(`.btn-edit-tx[data-id="${escapeCssAttr(id)}"]`);
              if (newBtn && typeof newBtn.focus === 'function') {
                try { newBtn.focus(); } catch (_) {}
              }
            }
          }
        });
      }
    },

    /**
     * Bind the Similar Transactions Recategorization Confirmation Modal
     */
    bindSimilarTxConfirmModal() {
      const modal = document.getElementById('modal-similar-tx-confirm');
      const form = document.getElementById('form-similar-tx-confirm');
      const closeBtn = document.getElementById('btn-close-similar-tx');
      const skipBtn = document.getElementById('btn-skip-similar-tx');
      const selectAllCb = document.getElementById('similar-tx-select-all');
      const listEl = document.getElementById('similar-tx-list');
      const summaryEl = document.getElementById('similar-tx-selected-summary');
      const applyBtn = document.getElementById('btn-apply-similar-tx');

      const syncSelectionUI = () => {
        const checkboxes = listEl ? Array.from(listEl.querySelectorAll('input.similar-tx-cb')) : [];
        const total = checkboxes.length;
        const checkedCount = checkboxes.filter(cb => cb.checked).length;

        if (selectAllCb) {
          selectAllCb.checked = total > 0 && checkedCount === total;
          selectAllCb.indeterminate = checkedCount > 0 && checkedCount < total;
        }
        if (summaryEl) {
          summaryEl.textContent = `${checkedCount} of ${total} selected`;
        }
        if (applyBtn) {
          applyBtn.disabled = checkedCount === 0;
          applyBtn.textContent = checkedCount > 0
            ? `Apply to Selected (${checkedCount})`
            : 'Apply to Selected';
        }
      };

      this._syncSimilarTxSelectionUI = syncSelectionUI;

      if (closeBtn) closeBtn.addEventListener('click', () => this.closeSimilarTxConfirmModal());
      if (skipBtn) skipBtn.addEventListener('click', () => this.closeSimilarTxConfirmModal());
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeSimilarTxConfirmModal();
        });
      }

      if (selectAllCb) {
        selectAllCb.addEventListener('change', () => {
          const checkboxes = listEl ? Array.from(listEl.querySelectorAll('input.similar-tx-cb')) : [];
          checkboxes.forEach(cb => { cb.checked = selectAllCb.checked; });
          syncSelectionUI();
        });
      }

      if (listEl) {
        listEl.addEventListener('change', (e) => {
          if (e.target && e.target.classList.contains('similar-tx-cb')) {
            syncSelectionUI();
          }
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const pending = this._pendingSimilarTxConfirm;
          if (!pending) {
            this.closeSimilarTxConfirmModal();
            return;
          }

          const selectedIds = listEl
            ? Array.from(listEl.querySelectorAll('input.similar-tx-cb:checked')).map(cb => cb.value)
            : [];

          if (selectedIds.length === 0) {
            this.closeSimilarTxConfirmModal();
            return;
          }

          const updatedCount = (global.PFD.Storage && typeof global.PFD.Storage.bulkApplyCategoryToTransactions === 'function')
            ? global.PFD.Storage.bulkApplyCategoryToTransactions(selectedIds, pending.targetCategory)
            : 0;

          this.state = global.PFD.Storage.loadState();
          global.PFD.state = this.state;
          this.advisorReport = null;

          this.closeSimilarTxConfirmModal();
          if (updatedCount > 0) {
            this.showToast(
              `Recategorized ${updatedCount} similar transaction${updatedCount === 1 ? '' : 's'} to ${pending.targetCategory}.`,
              'success',
              4500
            );
          }
          this.populateCategoryDropdowns();
          this.renderDashboardMetrics();
          this.renderTable();
        });
      }
    },

    openSimilarTxConfirmModal(payload) {
      const modal = document.getElementById('modal-similar-tx-confirm');
      const subtitleEl = document.getElementById('similar-tx-modal-subtitle');
      const listEl = document.getElementById('similar-tx-list');
      if (!modal || !listEl || !payload || !Array.isArray(payload.candidates) || payload.candidates.length === 0) {
        return;
      }

      this._pendingSimilarTxConfirm = payload;
      const { targetCategory, candidates } = payload;
      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state?.exchangeRates || { EUR: 25.0, USD: 23.0, GBP: 29.5 };
      const Models = global.PFD.Models;

      if (subtitleEl) {
        subtitleEl.innerHTML = `Found <strong>${candidates.length}</strong> similar transaction${candidates.length === 1 ? '' : 's'} based on merchant/destination account, source account, payment, and description. Select which ones to recategorize to <strong>${escapeHtml(targetCategory)}</strong>.`;
      }

      listEl.innerHTML = candidates.map((item) => {
        const tx = item.tx;
        const txCurr = tx.currency || 'CZK';
        const displayAmt = (Models && typeof Models.convertCurrency === 'function' && txCurr !== activeCurr)
          ? Models.convertCurrency(tx.amount, txCurr, activeCurr, rates)
          : tx.amount;
        const formattedAmt = (Models && typeof Models.formatCurrency === 'function')
          ? Models.formatCurrency(displayAmt, activeCurr)
          : `${tx.amount} ${txCurr}`;
        const amountClass = Number(tx.amount) > 0 ? 'tx-positive' : 'tx-negative';
        const accLabel = tx.accountName || tx.account || 'Account';
        const payee = tx.merchant || tx.counterpartyName || tx.counterpartyAccount || '—';
        const destAccText = (tx.counterpartyAccount && String(tx.counterpartyAccount).trim() !== String(payee).trim())
          ? ` (${tx.counterpartyAccount})`
          : '';
        const desc = [tx.description, tx.notes].filter(Boolean).join(' · ');
        const topReasons = new Set(['Destination account', 'Same merchant', 'Similar merchant']);
        const reasonBadges = (item.reasons || []).map(r => {
          const isTop = topReasons.has(r);
          const pillStyle = isTop
            ? 'background: rgba(16, 185, 129, 0.14); color: var(--success, #10b981); border: 1px solid rgba(16, 185, 129, 0.32); font-weight: 600;'
            : 'background: rgba(56, 189, 248, 0.12); color: var(--primary, #38bdf8); border: 1px solid rgba(56, 189, 248, 0.25);';
          return `<span style="display: inline-block; font-size: 0.7rem; padding: 0.1rem 0.45rem; border-radius: 999px; ${pillStyle}">${escapeHtml(r)}</span>`;
        }).join(' ');
        const editedBadge = item.wasManuallyEdited
          ? `<span style="display: inline-block; font-size: 0.7rem; padding: 0.1rem 0.45rem; border-radius: 999px; background: rgba(245, 158, 11, 0.14); color: var(--warning, #f59e0b); border: 1px solid rgba(245, 158, 11, 0.3);">Previously edited</span>`
          : '';

        return `
          <label style="display: flex; align-items: flex-start; gap: 0.7rem; padding: 0.7rem 0.85rem; border-radius: 9px; background: var(--bg-surface-elevated); border: 1px solid var(--border-color); cursor: pointer;">
            <input type="checkbox" class="similar-tx-cb" value="${escapeHtml(tx.id)}" ${item.defaultChecked ? 'checked' : ''} style="margin-top: 0.22rem; flex-shrink: 0;">
            <div style="flex: 1; min-width: 0;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap; min-width: 0;">
                  <span style="font-weight: 600; font-size: 0.86rem; color: var(--text-primary);">${escapeHtml(payee)}${destAccText ? `<span class="text-muted" style="font-weight: 400; font-size: 0.76rem;">${escapeHtml(destAccText)}</span>` : ''}</span>
                  <span class="badge-mini" style="font-size: 0.72rem; padding: 0.1rem 0.45rem; border-radius: 6px; background: var(--bg-surface); border: 1px solid var(--border-color); color: var(--text-secondary);">${escapeHtml(accLabel)}</span>
                  <span class="text-muted" style="font-size: 0.76rem;">${escapeHtml(tx.displayDate || tx.date || '')}</span>
                </div>
                <span class="tabular-nums ${amountClass}" style="font-weight: 700; font-size: 0.86rem; white-space: nowrap;">${escapeHtml(formattedAmt)}</span>
              </div>
              ${desc ? `<div class="text-muted" style="font-size: 0.78rem; margin-top: 0.2rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>` : ''}
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.35rem;">
                <div style="display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                  ${reasonBadges}
                  ${editedBadge}
                </div>
                <span class="text-muted" style="font-size: 0.74rem; white-space: nowrap;">
                  ${escapeHtml(tx.category || 'Other')} &rarr; <strong style="color: var(--text-primary);">${escapeHtml(targetCategory)}</strong>
                </span>
              </div>
            </div>
          </label>
        `;
      }).join('');

      if (typeof this._syncSimilarTxSelectionUI === 'function') {
        this._syncSimilarTxSelectionUI();
      }

      modal.classList.remove('hidden');
      const applyBtn = document.getElementById('btn-apply-similar-tx');
      if (applyBtn && typeof applyBtn.focus === 'function') {
        try { applyBtn.focus(); } catch (_) {}
      }
    },

    closeSimilarTxConfirmModal() {
      const modal = document.getElementById('modal-similar-tx-confirm');
      if (modal) modal.classList.add('hidden');
      const triggerId = this._pendingSimilarTxConfirm ? this._pendingSimilarTxConfirm.triggerTxId : null;
      this._pendingSimilarTxConfirm = null;
      if (triggerId) {
        const newBtn = document.querySelector(`.btn-edit-tx[data-id="${escapeCssAttr(triggerId)}"]`);
        if (newBtn && typeof newBtn.focus === 'function') {
          try { newBtn.focus(); } catch (_) {}
        }
      }
    },

    /**
     * Bulk Edit Transactions Modal
     */
    bindBulkEditModal() {
      const modal = document.getElementById('bulk-edit-tx-modal');
      const form = document.getElementById('bulk-edit-tx-form');
      const btnClose = document.getElementById('btn-close-bulk-edit');
      const btnCancel = document.getElementById('btn-cancel-bulk-edit');
      const btnSave = document.getElementById('btn-save-bulk-edit');
      const catSelect = document.getElementById('bulk-edit-category');
      const internalSelect = document.getElementById('bulk-edit-internal');
      const errorEl = document.getElementById('bulk-edit-error');

      const closeModal = () => this.closeBulkEditModal();
      const clearError = () => {
        if (errorEl) {
          errorEl.textContent = '';
          errorEl.classList.add('hidden');
        }
      };

      if (btnClose) btnClose.addEventListener('click', closeModal);
      if (btnCancel) btnCancel.addEventListener('click', closeModal);

      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeModal();
        });
      }

      // Keep Category and Transfer Type dropdowns consistent
      if (catSelect && internalSelect) {
        catSelect.addEventListener('change', () => {
          clearError();
          if (catSelect.value === 'Internal Transfer') {
            internalSelect.value = 'internal';
          } else if (catSelect.value !== '__unchanged__' && internalSelect.value === 'internal') {
            internalSelect.value = 'external';
          }
        });
        internalSelect.addEventListener('change', () => {
          clearError();
          if (internalSelect.value === 'internal') {
            catSelect.value = 'Internal Transfer';
          } else if (internalSelect.value === 'external' && catSelect.value === 'Internal Transfer') {
            catSelect.value = '__unchanged__';
          }
        });
      }

      const applyBulkEdit = () => {
        clearError();
        const ids = Array.from(this.txView.selectedIds || []).map(id => String(id));
        if (ids.length === 0) {
          closeModal();
          return;
        }

        const catVal = document.getElementById('bulk-edit-category')?.value || '__unchanged__';
        const internalVal = document.getElementById('bulk-edit-internal')?.value || '__unchanged__';
        const merchantVal = document.getElementById('bulk-edit-merchant')?.value?.trim() || '';
        const notesVal = document.getElementById('bulk-edit-notes')?.value?.trim() || '';
        const propagateSimilar = document.getElementById('bulk-edit-propagate')?.checked !== false;

        const updates = {};
        if (catVal !== '__unchanged__') updates.category = catVal;
        if (internalVal === 'internal') updates.isInternal = true;
        else if (internalVal === 'external') updates.isInternal = false;
        if (merchantVal) updates.merchant = merchantVal;
        if (notesVal) updates.notes = notesVal;

        if (Object.keys(updates).length === 0) {
          const msg = 'Choose at least one field (Category, Transfer Type, Merchant, or Notes) to update.';
          if (errorEl) {
            errorEl.textContent = msg;
            errorEl.classList.remove('hidden');
          }
          this.showToast(msg, 'warning');
          return;
        }

        const Storage = global.PFD && global.PFD.Storage;
        if (!Storage) {
          this.showToast('Storage module unavailable — please refresh the page.', 'danger');
          return;
        }

        try {
          let updatedCount = 0;
          let propagatedCount = 0;

          if (typeof Storage.bulkUpdateTransactions === 'function') {
            const res = Storage.bulkUpdateTransactions(ids, updates, { propagateSimilar });
            updatedCount = res?.updatedCount || 0;
            propagatedCount = res?.propagatedCount || 0;
          } else if (typeof Storage.updateTransaction === 'function') {
            // Fallback in case js/storage.js was served from an older browser cache
            for (const id of ids) {
              const updated = Storage.updateTransaction(id, updates);
              if (updated) {
                updatedCount++;
                propagatedCount += Storage.lastPropagatedCount || 0;
              }
            }
          }

          this.state = Storage.loadState();
          global.PFD.state = this.state;
          this.advisorReport = null;
          this.txView.selectedIds.clear();

          closeModal();
          const simSuffix = propagatedCount > 0
            ? ` (+${propagatedCount} similar updated)`
            : '';
          this.showToast(`Bulk updated ${updatedCount} transaction(s)${simSuffix}.`, 'success');
          this.populateCategoryDropdowns();
          this.renderDashboardMetrics();
          this.renderTable();
        } catch (err) {
          console.error('Bulk edit failed:', err);
          const errMsg = `Bulk edit failed: ${err && err.message ? err.message : 'Unexpected error'}`;
          if (errorEl) {
            errorEl.textContent = errMsg;
            errorEl.classList.remove('hidden');
          }
          this.showToast(errMsg, 'danger');
        }
      };

      if (btnSave) {
        btnSave.addEventListener('click', (e) => {
          e.preventDefault();
          applyBulkEdit();
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          applyBulkEdit();
        });
      }
    },

    openBulkEditModal(triggerEl = null) {
      const count = this.txView.selectedIds ? this.txView.selectedIds.size : 0;
      if (count === 0) return;

      this.bulkEditModalTriggerEl = triggerEl || document.activeElement;
      this.populateCategoryDropdowns();

      const subtitle = document.getElementById('bulk-edit-subtitle');
      const saveBtn = document.getElementById('btn-save-bulk-edit');
      const catSelect = document.getElementById('bulk-edit-category');
      const internalSelect = document.getElementById('bulk-edit-internal');
      const merchantInput = document.getElementById('bulk-edit-merchant');
      const notesInput = document.getElementById('bulk-edit-notes');
      const propCb = document.getElementById('bulk-edit-propagate');
      const errorEl = document.getElementById('bulk-edit-error');

      if (subtitle) {
        subtitle.textContent = `Updating ${count} selected transaction${count === 1 ? '' : 's'}. Leave fields unchanged to keep existing values.`;
      }
      if (saveBtn) {
        saveBtn.textContent = `Apply to ${count} Transaction${count === 1 ? '' : 's'}`;
      }
      if (catSelect) catSelect.value = '__unchanged__';
      if (internalSelect) internalSelect.value = '__unchanged__';
      if (merchantInput) merchantInput.value = '';
      if (notesInput) notesInput.value = '';
      if (propCb) propCb.checked = true;
      if (errorEl) {
        errorEl.textContent = '';
        errorEl.classList.add('hidden');
      }

      const modal = document.getElementById('bulk-edit-tx-modal');
      if (modal) modal.classList.remove('hidden');
      if (catSelect && typeof catSelect.focus === 'function') {
        catSelect.focus();
      }
    },

    closeBulkEditModal() {
      const modal = document.getElementById('bulk-edit-tx-modal');
      if (modal) modal.classList.add('hidden');
      const trigger = this.bulkEditModalTriggerEl;
      this.bulkEditModalTriggerEl = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        try { trigger.focus(); } catch (_) {}
      }
    },

    openEditModal(id, triggerEl = null) {
      if (!this.state || !Array.isArray(this.state.transactions)) return;
      const tx = this.state.transactions.find(t => t.id === id);
      if (!tx) return;

      this.editModalTriggerEl = triggerEl || document.activeElement;
      this.editModalTxId = id;

      const modal = document.getElementById('edit-tx-modal');
      const idInput = document.getElementById('edit-tx-id');
      const dateInput = document.getElementById('edit-tx-date');
      const accountInput = document.getElementById('edit-tx-account');
      const merchantInput = document.getElementById('edit-tx-merchant');
      const descInput = document.getElementById('edit-tx-description');
      const catSelect = document.getElementById('edit-tx-category');
      const amountInput = document.getElementById('edit-tx-amount');
      const internalCb = document.getElementById('edit-tx-is-internal');
      const notesInput = document.getElementById('edit-tx-notes');
      const currLabel = document.getElementById('edit-tx-curr-label');

      if (idInput) idInput.value = tx.id;
      if (dateInput) dateInput.value = tx.displayDate || tx.date;
      if (accountInput) accountInput.value = `${tx.accountName || tx.account} (${tx.account})`;
      if (merchantInput) merchantInput.value = tx.merchant || '';
      if (descInput) descInput.value = tx.description || '';
      if (catSelect) catSelect.value = tx.category || 'Other';
      if (amountInput) amountInput.value = String(tx.amount);
      if (internalCb) internalCb.checked = !!tx.isInternal;
      if (notesInput) notesInput.value = tx.notes || '';
      if (currLabel) currLabel.textContent = tx.currency || this.state?.settings?.currency || 'EUR';

      // Investment Transfer Purchase Details
      const invSection = document.getElementById('edit-tx-investment-section');
      const invBadge = document.getElementById('edit-tx-investment-badge');
      const tickerInput = document.getElementById('edit-tx-ticker');
      const priceInput = document.getElementById('edit-tx-stock-price');
      const datalist = document.getElementById('edit-tx-ticker-datalist');
      const chipsContainer = document.getElementById('edit-tx-ticker-chips');

      const isInv = (global.PFD.Assets && typeof global.PFD.Assets.isInvestmentTransfer === 'function')
        ? global.PFD.Assets.isInvestmentTransfer(tx)
        : (tx.category === 'Investments' || tx.isInvestmentTransfer);

      if (invSection) {
        if (isInv || tx.category === 'Investments') {
          invSection.classList.remove('hidden');
          const accName = global.PFD.Assets?.getInvestmentAccountName(tx) || 'Investment Transfer';
          if (invBadge) invBadge.textContent = `${accName} Detected`;
          if (tickerInput) tickerInput.value = tx.ticker || '';
          if (priceInput) priceInput.value = (tx.stockPrice !== undefined && tx.stockPrice !== null) ? tx.stockPrice : '';
          this.renderTickerSuggestions(datalist, chipsContainer, tickerInput, priceInput, tx.ticker || '');
        } else {
          invSection.classList.add('hidden');
          if (tickerInput) tickerInput.value = '';
          if (priceInput) priceInput.value = '';
        }
      }

      // Deposit Asset Link Details
      const depSection = document.getElementById('edit-tx-deposit-section');
      const depNameInput = document.getElementById('edit-tx-deposit-name');
      const linkedDeposit = Array.isArray(this.state?.assets?.deposits)
        ? this.state.assets.deposits.find(a => a && (a.sourceTxId === tx.id || a.id === `asset_deposit_tx_${tx.id}`))
        : null;
      if (depSection) {
        if (tx.category === 'Deposit' && !tx.isInternal) {
          depSection.classList.remove('hidden');
          if (depNameInput) {
            depNameInput.value = (linkedDeposit && linkedDeposit.name) || tx.depositAssetName || tx.merchant || '';
          }
        } else {
          depSection.classList.add('hidden');
          if (depNameInput) depNameInput.value = '';
        }
      }

      if (modal) modal.classList.remove('hidden');
      if (merchantInput) merchantInput.focus();
    },

    closeEditModal() {
      const modal = document.getElementById('edit-tx-modal');
      if (modal) modal.classList.add('hidden');

      const trigger = this.editModalTriggerEl;
      const txId = this.editModalTxId;
      this.editModalTriggerEl = null;
      this.editModalTxId = null;

      if (trigger && typeof trigger.focus === 'function') {
        if (document.contains(trigger)) {
          try { trigger.focus(); } catch (_) {}
        } else if (txId) {
          const newBtn = document.querySelector(`.btn-edit-tx[data-id="${escapeCssAttr(txId)}"]`);
          if (newBtn && typeof newBtn.focus === 'function') {
            try { newBtn.focus(); } catch (_) {}
          }
        }
      }
    },

    /**
     * Investment Transfer Ticker & Stock Price Modal
     */
    bindInvestmentTickerModal() {
      const modal = document.getElementById('modal-investment-ticker');
      const form = document.getElementById('form-investment-ticker');
      const btnClose = document.getElementById('btn-close-inv-modal');
      const btnCancel = document.getElementById('btn-cancel-inv-modal');
      const btnClear = document.getElementById('btn-clear-inv-ticker');

      const closeModal = () => this.closeInvestmentTickerModal();

      if (btnClose) btnClose.addEventListener('click', closeModal);
      if (btnCancel) btnCancel.addEventListener('click', closeModal);

      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeModal();
        });
      }

      if (btnClear) {
        btnClear.addEventListener('click', () => {
          const id = document.getElementById('inv-tx-id').value;
          if (id && global.PFD.Storage) {
            global.PFD.Storage.updateTransaction(id, { ticker: null, stockPrice: null });
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;
            closeModal();
            this.showToast('Removed ticker details from investment transfer.', 'info');
            this.renderTable();
            this.renderDashboardMetrics();

            // Restore focus
            const newBtn = document.querySelector(`.btn-open-inv-ticker[data-id="${escapeCssAttr(id)}"]`);
            if (newBtn && typeof newBtn.focus === 'function') {
              try { newBtn.focus(); } catch (_) {}
            }
          }
        });
      }

      const modalTickerInput = document.getElementById('inv-ticker-input');
      if (modalTickerInput) {
        modalTickerInput.addEventListener('input', () => {
          const val = modalTickerInput.value.trim().toUpperCase();
          const chips = document.querySelectorAll('#inv-modal-ticker-chips .ticker-chip');
          chips.forEach(c => {
            if (c.getAttribute('data-ticker') === val) {
              c.classList.add('active');
            } else {
              c.classList.remove('active');
            }
          });
        });
      }

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const id = document.getElementById('inv-tx-id').value;
          const ticker = document.getElementById('inv-ticker-input').value.trim().toUpperCase();
          const priceRaw = document.getElementById('inv-stock-price-input').value;
          const price = parseFloat(priceRaw.replace(',', '.'));

          if (!ticker) {
            this.showToast('Please enter a valid ticker symbol.', 'warning');
            return;
          }
          if (isNaN(price) || price < 0) {
            this.showToast('Please enter a valid numeric stock price.', 'warning');
            return;
          }

          if (global.PFD.Storage) {
            global.PFD.Storage.updateTransaction(id, { ticker, stockPrice: price });
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;

            closeModal();
            this.showToast(`Saved investment purchase: ${ticker} @ ${price}`, 'success');
            this.renderTable();
            this.renderDashboardMetrics();

            // Restore focus
            const newBtn = document.querySelector(`.btn-open-inv-ticker[data-id="${escapeCssAttr(id)}"]`);
            if (newBtn && typeof newBtn.focus === 'function') {
              try { newBtn.focus(); } catch (_) {}
            }
          }
        });
      }
    },

    openInvestmentTickerModal(id, triggerEl = null) {
      if (!this.state || !Array.isArray(this.state.transactions)) return;
      const tx = this.state.transactions.find(t => t.id === id);
      if (!tx) return;

      this.invModalTriggerEl = triggerEl || document.activeElement;
      this.invModalTxId = id;

      const modal = document.getElementById('modal-investment-ticker');
      const idInput = document.getElementById('inv-tx-id');
      const accNameEl = document.getElementById('inv-tx-account-name');
      const dateEl = document.getElementById('inv-tx-date');
      const merchantEl = document.getElementById('inv-tx-merchant');
      const amountEl = document.getElementById('inv-tx-amount');
      const tickerInput = document.getElementById('inv-ticker-input');
      const priceInput = document.getElementById('inv-stock-price-input');
      const datalist = document.getElementById('inv-ticker-datalist');
      const chipsContainer = document.getElementById('inv-modal-ticker-chips');
      const clearBtn = document.getElementById('btn-clear-inv-ticker');

      const accName = global.PFD.Assets?.getInvestmentAccountName(tx) || 'Investment Transfer';
      if (idInput) idInput.value = tx.id;
      if (accNameEl) accNameEl.textContent = accName;
      if (dateEl) dateEl.textContent = tx.displayDate || tx.date;
      if (merchantEl) merchantEl.textContent = tx.merchant || tx.description || 'Investment Transfer';

      const Models = global.PFD.Models;
      const activeCurr = this.state?.settings?.currency || 'EUR';
      if (amountEl) {
        const txCurr = tx.currency || 'CZK';
        const displayAmount = (Models && typeof Models.convertCurrency === 'function' && txCurr !== activeCurr)
          ? Models.convertCurrency(tx.amount, txCurr, activeCurr, this.state?.exchangeRates)
          : tx.amount;
        amountEl.textContent = Models && typeof Models.formatCurrency === 'function'
          ? Models.formatCurrency(displayAmount, activeCurr)
          : `${tx.amount} ${txCurr}`;
      }

      if (tickerInput) tickerInput.value = tx.ticker || '';
      if (priceInput) priceInput.value = (tx.stockPrice !== undefined && tx.stockPrice !== null) ? tx.stockPrice : '';

      if (clearBtn) {
        if (tx.ticker) {
          clearBtn.classList.remove('hidden');
        } else {
          clearBtn.classList.add('hidden');
        }
      }

      // Populate previously selected tickers datalist and interactive chips
      this.renderTickerSuggestions(datalist, chipsContainer, tickerInput, priceInput, tx.ticker || '');

      if (modal) modal.classList.remove('hidden');
      if (tickerInput) {
        tickerInput.focus();
        if (tickerInput.value) tickerInput.select();
      }
    },

    closeInvestmentTickerModal() {
      const modal = document.getElementById('modal-investment-ticker');
      if (modal) modal.classList.add('hidden');

      const trigger = this.invModalTriggerEl;
      const txId = this.invModalTxId;
      this.invModalTriggerEl = null;
      this.invModalTxId = null;

      if (trigger && typeof trigger.focus === 'function') {
        if (document.contains(trigger)) {
          try { trigger.focus(); } catch (_) {}
        } else if (txId) {
          const newBtn = document.querySelector(`.btn-open-inv-ticker[data-id="${escapeCssAttr(txId)}"]`);
          if (newBtn && typeof newBtn.focus === 'function') {
            try { newBtn.focus(); } catch (_) {}
          }
        }
      }
    },

    /**
     * Render previously selected tickers suggestions into datalist and clickable pills.
     */
    renderTickerSuggestions(datalistEl, chipsContainerEl, inputEl, priceInputEl, currentTicker = '') {
      const tickers = (global.PFD.Storage && typeof global.PFD.Storage.getPreviouslySelectedTickers === 'function')
        ? global.PFD.Storage.getPreviouslySelectedTickers(this.state)
        : ['VWCE', 'VUAA', 'IWDA'];

      if (datalistEl) {
        datalistEl.innerHTML = tickers.map(t => `<option value="${escapeHtml(t)}">`).join('');
      }

      if (chipsContainerEl) {
        if (tickers.length === 0) {
          chipsContainerEl.innerHTML = '<span class="text-muted" style="font-size: 0.75rem;">No previous tickers</span>';
        } else {
          chipsContainerEl.innerHTML = tickers.map(t => {
            const isCur = currentTicker && currentTicker.toUpperCase() === t.toUpperCase();
            return `<button type="button" class="ticker-chip ${isCur ? 'active' : ''}" data-ticker="${escapeHtml(t)}" title="Select ${escapeHtml(t)}">${escapeHtml(t)}</button>`;
          }).join('');

          const chips = chipsContainerEl.querySelectorAll('.ticker-chip');
          chips.forEach(chip => {
            chip.addEventListener('click', (e) => {
              e.preventDefault();
              const selected = chip.getAttribute('data-ticker');
              if (inputEl) {
                inputEl.value = selected;
                inputEl.dispatchEvent(new Event('input', { bubbles: true }));
              }
              chips.forEach(c => c.classList.remove('active'));
              chip.classList.add('active');
              if (priceInputEl) {
                priceInputEl.focus();
                try { if (priceInputEl.value) priceInputEl.select(); } catch (_) {}
              }
            });
          });
        }
      }
    },

    /**
     * Single Transaction Deletion
     */
    handleSingleDelete(id, triggerEl = null) {
      if (!this.state) return;
      const tx = this.state.transactions.find(t => t.id === id);
      const name = tx ? (tx.merchant || tx.description || id) : id;

      this.showConfirmDialog(
        'Confirm Deletion',
        `Are you sure you want to delete transaction "${name}"?`,
        () => {
          if (global.PFD.Storage) {
            global.PFD.Storage.deleteTransaction(id);
            this.state = global.PFD.Storage.loadState();
            global.PFD.state = this.state;
            this.txView.selectedIds.delete(id);

            this.showToast('Transaction deleted.', 'success');
            this.renderDashboardMetrics();
            this.renderTable();
          }
        },
        triggerEl
      );
    },

    /**
     * Reusable Confirmation Dialog
     */
    bindConfirmDialog() {
      const modal = document.getElementById('confirm-dialog');
      const btnCancel = document.getElementById('btn-confirm-cancel');
      const btnClose = document.getElementById('btn-close-confirm');
      const btnOk = document.getElementById('btn-confirm-ok');

      const closeDialog = () => this.closeConfirmDialog();

      if (btnCancel) btnCancel.addEventListener('click', closeDialog);
      if (btnClose) btnClose.addEventListener('click', closeDialog);
      if (btnOk) {
        btnOk.addEventListener('click', () => {
          if (typeof this.pendingConfirm === 'function') {
            const cb = this.pendingConfirm;
            closeDialog();
            cb();
          } else {
            closeDialog();
          }
        });
      }

      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) closeDialog();
        });
      }
    },

    confirmDialog(message, onConfirm, triggerEl = null) {
      this.showConfirmDialog('Confirm Action', message, onConfirm, triggerEl);
    },

    showConfirmDialog(title, message, onConfirm, triggerEl = null) {
      this.confirmDialogTriggerEl = triggerEl || document.activeElement;

      const modal = document.getElementById('confirm-dialog');
      const titleEl = document.getElementById('confirm-dialog-title');
      const msgEl = document.getElementById('confirm-dialog-message');

      if (titleEl) titleEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      this.pendingConfirm = onConfirm;

      if (modal) modal.classList.remove('hidden');

      // Set initial focus to cancel button (safe default action)
      const cancelBtn = document.getElementById('btn-confirm-cancel');
      if (cancelBtn && typeof cancelBtn.focus === 'function') {
        cancelBtn.focus();
      }
    },

    closeConfirmDialog() {
      const modal = document.getElementById('confirm-dialog');
      if (modal) modal.classList.add('hidden');
      this.pendingConfirm = null;

      const trigger = this.confirmDialogTriggerEl;
      this.confirmDialogTriggerEl = null;

      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        try {
          trigger.focus();
        } catch (_) {}
      }
    },

    /**
     * Render Spending Habits & Financial Health Card
     */
    renderHabitsCard() {
      if (!this.state || !global.PFD.Habits) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      const rates = this.state.exchangeRates || { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };

      const report = global.PFD.Habits.evaluateHealth(
        this.state.transactions || [],
        this.state,
        null,
        { currency: activeCurr, rates }
      );

      const badgeEl = document.getElementById('habits-status-badge');
      if (badgeEl) {
        badgeEl.textContent = report.gradeLabel;
      }

      const gradeEl = document.getElementById('habits-grade-val');
      if (gradeEl) {
        gradeEl.textContent = `Grade ${report.letterGrade}`;
        gradeEl.style.color = report.gradeColor || 'var(--success)';
      }

      const scoreEl = document.getElementById('habits-score-val');
      if (scoreEl) {
        scoreEl.textContent = `(${report.overallScore} / 100)`;
      }

      const subEl = document.getElementById('habits-score-subtitle');
      if (subEl) {
        const txLen = (this.state.transactions || []).length.toLocaleString('en-US');
        subEl.textContent = `Evaluated across ${txLen} transactions (in ${activeCurr}).`;
      }

      // 4 Pillar Sub-Scores
      const { savingsRate, bufferAdequacy, budgetDiscipline, discretionaryLeakage } = report.subScores;

      const invValEl = document.getElementById('habit-pillar-inv-val');
      const invSubEl = document.getElementById('habit-pillar-inv-sub');
      if (invValEl && savingsRate) {
        invValEl.textContent = `${savingsRate.score} / ${savingsRate.maxScore} pts (${savingsRate.percentage}%)`;
      }
      if (invSubEl && savingsRate) {
        invSubEl.textContent = savingsRate.detail;
      }

      const bufValEl = document.getElementById('habit-pillar-buf-val');
      const bufSubEl = document.getElementById('habit-pillar-buf-sub');
      if (bufValEl && bufferAdequacy) {
        bufValEl.textContent = `${bufferAdequacy.score} / ${bufferAdequacy.maxScore} pts (${bufferAdequacy.monthsCovered} mos)`;
      }
      if (bufSubEl && bufferAdequacy) {
        bufSubEl.textContent = bufferAdequacy.detail;
      }

      const discValEl = document.getElementById('habit-pillar-disc-val');
      const discSubEl = document.getElementById('habit-pillar-disc-sub');
      if (discValEl && budgetDiscipline) {
        discValEl.textContent = `${budgetDiscipline.score} / ${budgetDiscipline.maxScore} pts (${budgetDiscipline.status})`;
      }
      if (discSubEl && budgetDiscipline) {
        discSubEl.textContent = budgetDiscipline.detail;
      }

      const leakValEl = document.getElementById('habit-pillar-leak-val');
      const leakSubEl = document.getElementById('habit-pillar-leak-sub');
      if (leakValEl && discretionaryLeakage) {
        leakValEl.textContent = `${discretionaryLeakage.score} / ${discretionaryLeakage.maxScore} pts (${discretionaryLeakage.status})`;
      }
      if (leakSubEl && discretionaryLeakage) {
        leakSubEl.textContent = discretionaryLeakage.detail;
      }

      // Category Breakdown List
      const catListEl = document.getElementById('habits-category-list');
      if (catListEl && Array.isArray(report.categoryBreakdown)) {
        catListEl.innerHTML = report.categoryBreakdown.map(cat => `
          <div class="habit-category-item" style="display: flex; align-items: center; justify-content: space-between; padding: 0.6rem 0.75rem; background: var(--bg-surface); border-radius: 0.5rem; border: 1px solid var(--border-color);">
            <div>
              <div style="font-weight: 600; font-size: 0.86rem; color: var(--text-primary);">${escapeHtml(cat.name)}</div>
              <div class="text-muted" style="font-size: 0.76rem;">${escapeHtml(cat.note)}</div>
            </div>
            <div class="tabular-nums" style="font-weight: 700; font-size: 0.9rem; color: var(--text-primary); white-space: nowrap; margin-left: 0.75rem;">
              ${escapeHtml(cat.formattedMonthly)} <span class="text-muted" style="font-size: 0.75rem; font-weight: 400;">/ mo</span>
            </div>
          </div>
        `).join('');
      }

      // Quantified Improvement Recommendations List
      const recListEl = document.getElementById('habits-recommendations-list');
      if (recListEl && Array.isArray(report.recommendations)) {
        recListEl.innerHTML = report.recommendations.map(rec => {
          const badgeColor = rec.priority === 'high'
            ? 'background: var(--danger-bg); color: var(--danger); border: 1px solid rgba(248, 113, 113, 0.3);'
            : (rec.priority === 'opportunity'
                ? 'background: var(--success-bg); color: var(--success); border: 1px solid rgba(52, 211, 153, 0.3);'
                : 'background: var(--primary-bg); color: var(--primary); border: 1px solid rgba(56, 189, 248, 0.3);');

          return `
            <div class="habit-rec-card" data-rec-id="${escapeHtml(rec.id)}" style="padding: 0.75rem 0.85rem; background: var(--bg-surface); border-radius: 0.5rem; border: 1px solid var(--border-color);">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.35rem;">
                <span class="habit-rec-title" style="font-weight: 700; font-size: 0.86rem; color: var(--text-primary);">${escapeHtml(rec.title)}</span>
                <span class="badge tabular-nums" style="font-size: 0.73rem; padding: 0.15rem 0.5rem; border-radius: 999px; ${badgeColor}">
                  ${escapeHtml(rec.impactFormatted)}
                </span>
              </div>
              <p class="text-muted" style="font-size: 0.79rem; line-height: 1.45; margin: 0;">
                ${escapeHtml(rec.description)}
              </p>
            </div>
          `;
        }).join('');
      }
    },

    /**
     * Refresh all views from latest persisted Storage state
     */
    refreshAll() {
      if (global.PFD.Storage) {
        this.state = global.PFD.Storage.loadState();
        global.PFD.state = this.state;
      }
      this.applyTheme(this.state?.settings?.theme || 'dark');
      this.populateCategoryDropdowns();
      this.renderCurrencyPills();
      this.renderDashboardMetrics();
      this.renderTable();
    },

    /**
     * Modal Keyboard & Focus Trap Accessibility
     */
    bindModalAccessibility() {
      const getFocusable = (container) => {
        if (!container) return [];
        const selector = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href]:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const elements = Array.from(container.querySelectorAll(selector));
        return elements.filter(el => {
          if (!el || el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
          if (el.classList && el.classList.contains('hidden')) return false;
          if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
          if (typeof el.closest === 'function' && el.closest('.hidden')) return false;
          let p = el.parentElement;
          while (p && p !== container) {
            if ((p.classList && p.classList.contains('hidden')) || (p.style && (p.style.display === 'none' || p.style.visibility === 'hidden'))) {
              return false;
            }
            p = p.parentElement;
          }
          return true;
        });
      };

      const isModalOpen = (modal) => {
        return modal && !modal.classList.contains('hidden');
      };

      const getActiveModalEntry = () => {
        const modalEntries = [
          { id: 'modal-ai-rec-breakdown', close: () => this.closeAiRecurringBreakdownModal() },
          { id: 'modal-similar-tx-confirm', close: () => this.closeSimilarTxConfirmModal() },
          { id: 'modal-csv-account-wizard', close: () => this.closeCsvAccountWizard(true) },
          { id: 'confirm-dialog', close: () => this.closeConfirmDialog() },
          { id: 'edit-tx-modal', close: () => this.closeEditModal() },
          { id: 'bulk-edit-tx-modal', close: () => this.closeBulkEditModal() },
          { id: 'modal-recurring', close: () => this.closeRecurringModal() },
          { id: 'modal-asset', close: () => this.closeAssetModal() },
          { id: 'modal-fx', close: () => this.closeFxModal() },
          { id: 'modal-investment-ticker', close: () => this.closeInvestmentTickerModal() },
          { id: 'modal-advisor-insights', close: () => this.closeAdvisorModal() },
          { id: 'modal-family-contrib', close: () => this.closeFamilyContribModal() },
          { id: 'modal-currency-wizard', close: () => this.closeCurrencyWizard() },
          { id: 'modal-first-run-wizard', close: () => this.closeFirstRunWizard(true) }
        ];
        for (let i = 0; i < modalEntries.length; i++) {
          const el = document.getElementById(modalEntries[i].id);
          if (isModalOpen(el)) {
            return { el, close: modalEntries[i].close };
          }
        }
        return null;
      };

      // 1. Keyboard event listener for Escape key and Tab focus trapping
      window.addEventListener('keydown', (e) => {
        const activeEntry = getActiveModalEntry();
        if (!activeEntry) return;
        const activeModal = activeEntry.el;

        // Escape Key Handling: immediately closes the active modal
        if (e.key === 'Escape' || e.key === 'Esc') {
          e.preventDefault();
          e.stopPropagation();
          activeEntry.close();
          return;
        }

        // Focus Trapping: Tab / Shift+Tab cycling within active modal
        if (e.key === 'Tab') {
          const focusable = getFocusable(activeModal);
          if (focusable.length === 0) {
            e.preventDefault();
            return;
          }

          const first = focusable[0];
          const last = focusable[focusable.length - 1];

          if (e.shiftKey) {
            // Shift + Tab: wrapping from first to last
            if (document.activeElement === first || !activeModal.contains(document.activeElement)) {
              e.preventDefault();
              last.focus();
            }
          } else {
            // Tab: wrapping from last to first
            if (document.activeElement === last || !activeModal.contains(document.activeElement)) {
              e.preventDefault();
              first.focus();
            }
          }
        }
      });

      // 2. Focus redirection: ensure focus never escapes to background controls
      document.addEventListener('focusin', (e) => {
        const activeEntry = getActiveModalEntry();
        if (!activeEntry) return;
        const activeModal = activeEntry.el;

        if (!activeModal.contains(e.target)) {
          const focusable = getFocusable(activeModal);
          if (focusable.length > 0) {
            focusable[0].focus();
          }
        }
      });
    },

    /**
     * Backup & Reset Actions
     */
    bindBackupReset() {
      const btnExport = document.getElementById('btn-export-json');
      const btnImport = document.getElementById('btn-import-json');
      const importInput = document.getElementById('import-file-input');
      const btnReset = document.getElementById('btn-reset-defaults');

      const syncUiAfterFullStateReplace = () => {
        this.advisorReport = null;
        this.projView.contributionOverride = null;
        this.projView.returnRate = 0.07;
        this._rebalanceCustomMonthly = null;
        this._rebalanceLumpSum = 0;

        const taxCode = this.state?.settings?.taxResidence || 'GLOBAL';
        this.syncCountryCombobox('tax-residence-select', 'tax-residence-search', taxCode);
        this.syncCountryCombobox('frw-tax-residence', 'frw-tax-residence-search', taxCode);
        this.applyTheme(this.state?.settings?.theme || 'dark');
        this.populateCategoryDropdowns();
        this.renderCurrencyPills();
        this.renderFxIndicator();
        this.renderDashboardMetrics();
        this.renderTable();
        if (this._activeTab === 'advisor') {
          this.renderInvestmentAdvisorTab();
        } else {
          this._dirtyAdvisor = true;
        }
      };

      if (btnExport) {
        btnExport.addEventListener('click', () => {
          if (global.PFD.Storage) {
            global.PFD.Storage.exportJSON(this.state);
            this.showToast('Application state exported as JSON backup.', 'success');
          }
        });
      }

      if (btnImport && importInput) {
        btnImport.addEventListener('click', () => {
          importInput.click();
        });

        importInput.addEventListener('change', (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;

          const reader = new FileReader();
          reader.onload = (event) => {
            try {
              if (global.PFD.Storage) {
                global.PFD.Storage.importJSON(event.target.result);
                this.state = global.PFD.Storage.loadState();
                global.PFD.state = this.state;
                this.showToast('Application state restored successfully from backup.', 'success');
                syncUiAfterFullStateReplace();
              }
            } catch (err) {
              this.showToast(`Import failed: ${err.message}`, 'danger');
            }
          };
          reader.readAsText(file);
          importInput.value = '';
        });
      }

      if (btnReset) {
        btnReset.addEventListener('click', () => {
          this.showConfirmDialog(
            'Reset to Defaults',
            'Are you sure you want to restore factory default settings and reset all data?',
            () => {
              if (global.PFD.Storage) {
                global.PFD.Storage.resetToDefaults();
                this.state = global.PFD.Storage.loadState();
                global.PFD.state = this.state;
                this.txView.selectedIds.clear();
                this.resetFilters();
                this.showToast('Factory state restored.', 'success');
                syncUiAfterFullStateReplace();
              }
            },
            btnReset
          );
        });
      }
    },

    /**
     * Non-blocking Toast Notification Helper
     */
    showToast(message, type = 'info', durationMs = 4000) {
      const container = document.getElementById('toast-container');
      if (!container) return;

      const toast = document.createElement('div');
      toast.className = `toast toast-${type}`;

      const msgSpan = document.createElement('span');
      msgSpan.className = 'toast-message';
      msgSpan.textContent = message;

      const closeBtn = document.createElement('button');
      closeBtn.className = 'toast-close';
      closeBtn.innerHTML = '&times;';
      closeBtn.setAttribute('aria-label', 'Dismiss notification');
      closeBtn.addEventListener('click', () => {
        toast.remove();
      });

      toast.appendChild(msgSpan);
      toast.appendChild(closeBtn);
      container.appendChild(toast);

      setTimeout(() => {
        if (toast.parentNode) {
          toast.remove();
        }
      }, durationMs);
    },

    /**
     * Escape HTML helper method on App
     */
    escapeHTML(str) {
      return escapeHtml(str);
    },

    /**
     * Retrieve or compute unified advisor report
     */
    getAdvisorReport(forceReevaluate = false) {
      const activeCurr = this.state?.settings?.currency || 'EUR';
      if (!forceReevaluate && this.advisorReport && this.advisorReport.currency === activeCurr) {
        return this.advisorReport;
      }
      if (global.PFD.Advisor && typeof global.PFD.Advisor.evaluate === 'function') {
        try {
          this.advisorReport = global.PFD.Advisor.evaluate(this.state, {
            currency: activeCurr,
            rates: this.state?.exchangeRates
          });
          return this.advisorReport;
        } catch (err) {
          // Non-blocking error containment: 0 uncaught errors
        }
      }
      return null;
    },

    /**
     * Render Persistent Advisor Card (#card-advisor)
     */
    renderAdvisorCard(report = null) {
      const card = document.getElementById('card-advisor');
      if (!card) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      let data = report;
      if (!data || data.currency !== activeCurr) {
        data = this.getAdvisorReport(false);
      }
      if (!data) return;

      const Models = global.PFD.Models;
      const fmt = (val, opts) => Models ? Models.formatCurrency(val, activeCurr, opts) : `${val} ${activeCurr}`;
      const modalCountryCtx = (global.PFD.Advisor && typeof global.PFD.Advisor.detectCountryContext === 'function')
        ? global.PFD.Advisor.detectCountryContext(this.state)
        : { countryCode: 'GLOBAL', countryLabel: 'International', isCzech: false, taxRegimeLabel: 'Tax-aware ETF optimization' };
      const countryCtx = (global.PFD.Advisor && typeof global.PFD.Advisor.detectCountryContext === 'function')
        ? global.PFD.Advisor.detectCountryContext(this.state)
        : { countryCode: 'GLOBAL', countryLabel: 'International', isCzech: false, taxRegimeLabel: 'Tax-aware ETF optimization' };

      // Keep advisor & rebalancing subtitles country-neutral
      const advisorSubEl = document.getElementById('advisor-card-subtitle');
      if (advisorSubEl) {
        advisorSubEl.textContent = 'Automated intelligence: spending anomaly detection, cash drag deployment & tax-aware ETF portfolio optimization';
      }
      const rebalSubEl = document.getElementById('rebalance-card-subtitle');
      if (rebalSubEl) {
        rebalSubEl.textContent = 'Target allocation modeling, drift detection, concentration risk alerts & tax-aware rebalancing playbook';
      }

      const rawRecs = Array.isArray(data.quantifiedSavings) ? data.quantifiedSavings : [];
      const effectiveRecs = rawRecs;

      // Keep actual Cost / Fee / Tax Savings strictly mutually exclusive from Expected Investment Return Upside
      const savingsRecs = effectiveRecs.filter(r => r.benefitType !== 'investment_return' && r.modelType !== 'buffer_surplus');
      const returnUpsideRecs = effectiveRecs.filter(r => r.benefitType === 'investment_return' || r.modelType === 'buffer_surplus');

      // 1. Total Identified Annual & Monthly Savings (strictly cost, fee & tax savings — excludes expected ETF returns)
      const totalAnn = savingsRecs.reduce((sum, r) => sum + (Number(r.annualSavings) || 0), 0);
      const totalMo = totalAnn / 12;
      const totalReturnUpside = returnUpsideRecs.reduce((sum, r) => sum + (Number(r.annualSavings) || 0), 0);
      const annStr = `+${fmt(totalAnn)} / yr`;
      const moStr = `+${fmt(totalMo)} / mo cost, fee & tax savings`;

      const elAnn = document.getElementById('advisor-total-annual-savings');
      if (elAnn) elAnn.textContent = annStr;
      const elCardAnn = document.getElementById('advisor-card-annual-val');
      if (elCardAnn) elCardAnn.textContent = fmt(totalAnn);

      const elMo = document.getElementById('advisor-total-monthly-savings');
      if (elMo) elMo.textContent = moStr;
      const elCardMo = document.getElementById('advisor-card-monthly-val');
      if (elCardMo) elCardMo.textContent = fmt(totalMo);

      // Populate dynamic hover breakdown tooltip for Total Identified Annual Savings
      const tooltipEl = document.getElementById('advisor-savings-breakdown-tooltip');
      if (tooltipEl) {
        const itemsHtml = savingsRecs.length > 0
          ? savingsRecs.map(r => `<div class="ast-row"><span class="ast-name">${escapeHtml(r.title)}</span><strong class="ast-val tabular-nums">+${escapeHtml(fmt(r.annualSavings || 0))}/yr</strong></div>`).join('')
          : '<div class="ast-empty">No active cost, fee, or tax savings models remaining.</div>';
        const returnNote = totalReturnUpside > 0
          ? ` Excludes projected ETF return upside (+${escapeHtml(fmt(totalReturnUpside))}/yr), which is tracked separately as Investment Return rather than Savings.`
          : '';
        tooltipEl.innerHTML = `
          <div class="ast-heading">Cost, Fee &amp; Tax Savings (${savingsRecs.length} active model${savingsRecs.length === 1 ? '' : 's'})</div>
          <div class="ast-list">${itemsHtml}</div>
          <div class="ast-footnote">Mark items Done or Reject in <strong>Prioritized Action Items</strong> to update this total.${returnNote} Recurring Provider Alternatives are tracked separately to avoid double-counting.</div>
        `;
      }

      // 2. Top Savings Action (strictly from actual savings, not projected ETF return)
      const topRec = savingsRecs.length > 0 ? savingsRecs[0] : null;
      const topTitle = topRec ? topRec.title : 'Financial habits are well-optimized';
      const topAnnual = topRec ? `+${fmt(topRec.annualSavings)} / yr` : 'No critical leaks detected';
      const topDesc = topRec ? (topRec.description || topRec.impactFormatted || '') : 'Spending patterns within normal parameters.';

      const elTopTitle = document.getElementById('advisor-top-action-title');
      if (elTopTitle) {
        elTopTitle.textContent = topTitle;
        elTopTitle.title = topTitle;
      }
      const elCardTopTitle = document.getElementById('advisor-card-top-action-title');
      if (elCardTopTitle) elCardTopTitle.textContent = topTitle;

      const elTopSub = document.getElementById('advisor-top-action-sub');
      if (elTopSub) elTopSub.textContent = topAnnual;
      const elCardTopDesc = document.getElementById('advisor-card-top-action-desc');
      if (elCardTopDesc) elCardTopDesc.textContent = topDesc;

      // 3. Investment Consistency Score
      const invSummary = data.investmentAnalysis?.summary || data.investmentAnalysis;
      const score = (invSummary && invSummary.consistencyScore !== undefined) ? invSummary.consistencyScore : null;
      const rating = (invSummary && invSummary.consistencyRating) ? invSummary.consistencyRating : 'moderate';
      const ratingLabel = rating.charAt(0).toUpperCase() + rating.slice(1).replace(/_/g, ' ');

      const elScore = document.getElementById('advisor-consistency-score');
      if (elScore) elScore.textContent = score !== null ? `${score} / 100` : '—';
      const elCardScore = document.getElementById('advisor-card-consistency-val');
      if (elCardScore) elCardScore.textContent = score !== null ? `${score} / 100` : '—';

      const elBadge = document.getElementById('advisor-consistency-badge');
      if (elBadge) {
        elBadge.textContent = ratingLabel;
        elBadge.className = (score >= 80) ? 'badge-mini text-success' : (score >= 50 ? 'badge-mini text-warning' : 'badge-mini text-danger');
      }

      const elConstSub = document.getElementById('advisor-consistency-sub');
      if (elConstSub) {
        const tranchesCount = data.investmentAnalysis?.tranches ? data.investmentAnalysis.tranches.length : (invSummary?.totalTransfersCount || 0);
        const activeMos = invSummary?.activeMonthsCount || 0;
        const spanMos = invSummary?.spanMonthsCount || activeMos;
        elConstSub.textContent = spanMos > 0
          ? `DCA discipline: ${ratingLabel} (${activeMos}/${spanMos} mos · ${tranchesCount} transfers)`
          : `DCA discipline: ${ratingLabel} (${tranchesCount} investment transfers)`;
      }
      const elCardConstSub = document.getElementById('advisor-card-consistency-sub');
      if (elCardConstSub) elCardConstSub.textContent = `DCA Discipline: ${ratingLabel}`;

      // 4. Retirement tile stays hidden unless explicitly enabled for custom wrappers
      const retTile = document.getElementById('advisor-tile-retirement');
      if (retTile) retTile.classList.add('hidden');

      const buildHoverPopover = (details, fallback = {}) => {
        const src = (details && typeof details === 'object') ? details : fallback;
        const title = src.title || fallback.title || 'Details';
        const summary = src.summary || fallback.summary || '';
        const metrics = Array.isArray(src.metrics) && src.metrics.length > 0
          ? src.metrics
          : (Array.isArray(fallback.metrics) ? fallback.metrics : []);
        const highlights = Array.isArray(src.highlights) && src.highlights.length > 0
          ? src.highlights
          : (Array.isArray(fallback.highlights) ? fallback.highlights : []);
        const highlightsTitle = src.highlightsTitle || fallback.highlightsTitle || '';

        const metricsHtml = metrics.length > 0
          ? `<div class="advisor-hover-metrics">${metrics.slice(0, 4).map(m => `
              <div class="advisor-hover-metric">
                <span class="advisor-hover-metric-label">${escapeHtml(m.label)}</span>
                <span class="advisor-hover-metric-val tabular-nums">${escapeHtml(m.value)}</span>
              </div>
            `).join('')}</div>`
          : '';
        const listHtml = highlights.length > 0
          ? `${highlightsTitle ? `<div class="advisor-hover-list-title">${escapeHtml(highlightsTitle)}</div>` : ''}
             <ul class="advisor-hover-list">${highlights.slice(0, 4).map(h => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
          : '';

        return `
          <div class="advisor-hover-popover" role="tooltip">
            <div class="advisor-hover-title">${escapeHtml(title)}</div>
            ${summary ? `<p class="advisor-hover-summary">${escapeHtml(summary)}</p>` : ''}
            ${metricsHtml}
            ${listHtml}
          </div>
        `;
      };

      // 5. Left Column: Spending Radar & Anomalies list
      const radarContainer = document.getElementById('advisor-card-radar-content');
      const anomalyCountEl = document.getElementById('advisor-card-anomaly-count');
      const radarItems = [];
      let totalAlerts = 0;

      if (Array.isArray(data.spikes) && data.spikes.length > 0) {
        totalAlerts += data.spikes.length;
        data.spikes.slice(0, 2).forEach(spike => {
          const excessStr = fmt(spike.excessAmount);
          const ratioStr = spike.ratio ? `${Number(spike.ratio).toFixed(1)}x baseline` : 'Above baseline';
          const spikeTopTxs = Array.isArray(spike.topTransactions)
            ? spike.topTransactions.map(t => `${t.date || ''} · ${t.merchant || 'Transaction'}: ${fmt(Math.abs(Number(t.amount) || 0))}`)
            : [];
          const spikeHover = buildHoverPopover(spike.hoverDetails, {
            title: `${spike.category || 'Category'} Spending Spike${spike.month ? ` (${spike.month})` : ''}`,
            summary: spike.message || `${spike.category} exceeded its rolling historical baseline by +${excessStr} (${ratioStr}).`,
            metrics: [
              { label: spike.isProjectedSpike ? 'Projected Spend' : 'Actual Spend', value: fmt(spike.isProjectedSpike ? spike.projectedSpend : spike.currentSpend) },
              { label: 'Rolling Baseline', value: fmt(spike.baselineMean) },
              { label: 'Excess', value: `+${excessStr}` },
              { label: 'Transactions', value: `${spike.txCount || 0}${spike.month ? ` in ${spike.month}` : ''}` }
            ],
            highlights: spikeTopTxs,
            highlightsTitle: spikeTopTxs.length > 0 ? 'Top Contributing Transactions' : ''
          });
          radarItems.push(`
            <div class="advisor-radar-row" tabindex="0">
              <div class="advisor-radar-info">
                <span class="advisor-tag ${spike.severity === 'critical' ? 'tag-danger' : 'tag-warning'}">Spike</span>
                <strong class="advisor-radar-target">${escapeHtml(spike.category)}: +${escapeHtml(excessStr)} excess</strong>
                <span class="advisor-hover-hint" aria-hidden="true">i</span>
              </div>
              <span class="advisor-radar-meta text-muted">${escapeHtml(ratioStr)}</span>
              ${spikeHover}
            </div>
          `);
        });
      }

      if (Array.isArray(data.merchantConcentrations) && data.merchantConcentrations.length > 0) {
        totalAlerts += data.merchantConcentrations.length;
        data.merchantConcentrations.slice(0, 2).forEach(mc => {
          const shareStr = mc.sharePercentage ? `${Number(mc.sharePercentage).toFixed(0)}%` : '';
          const tagClass = mc.severity === 'critical' ? 'tag-danger' : 'tag-warning';
          const mcHover = buildHoverPopover(mc.hoverDetails, {
            title: `${mc.merchant || 'Merchant'} · ${mc.category || 'Category'} Concentration`,
            summary: mc.warning || `${mc.merchant} accounts for ${shareStr} of your ${mc.category} spend (${fmt(mc.totalSpend)}).`,
            metrics: [
              { label: 'Merchant Spend', value: fmt(mc.totalSpend) },
              { label: 'Category Total', value: fmt(mc.categoryTotalSpend) },
              { label: 'Category Share', value: shareStr || 'High' },
              { label: 'Orders (Avg)', value: `${mc.txCount || 0} (${fmt(mc.avgTransactionAmount)})` }
            ],
            highlights: mc.actionableRecommendation ? [mc.actionableRecommendation] : [],
            highlightsTitle: mc.actionableRecommendation ? 'Recommended Action' : ''
          });
          radarItems.push(`
            <div class="advisor-radar-row" tabindex="0">
              <div class="advisor-radar-info">
                <span class="advisor-tag ${tagClass}">${escapeHtml(mc.merchant)}</span>
                <strong class="advisor-radar-target">${escapeHtml(mc.category)} ${escapeHtml(shareStr)} concentration</strong>
                <span class="advisor-hover-hint" aria-hidden="true">i</span>
              </div>
              <span class="advisor-radar-meta text-muted">${escapeHtml(fmt(mc.totalSpend))}</span>
              ${mcHover}
            </div>
          `);
        });
      }

      if (anomalyCountEl) {
        anomalyCountEl.textContent = totalAlerts > 0 ? `${totalAlerts} alert${totalAlerts === 1 ? '' : 's'}` : '0 alerts';
      }
      if (radarContainer) {
        radarContainer.innerHTML = radarItems.length > 0
          ? radarItems.join('')
          : '<div class="advisor-empty-state"><span>✔</span> <span>No spending anomalies or concentration leaks detected.</span></div>';
      }

      // 6. Right Column: Top 3 Prioritized Action Items
      const actionsContainer = document.getElementById('advisor-card-actions-list');
      const actionsCountEl = document.getElementById('advisor-card-actions-count');
      const actionItems = [];
      const recs = effectiveRecs;

      if (recs.length > 0) {
        recs.slice(0, 3).forEach(rec => {
          const isReturn = rec.benefitType === 'investment_return' || rec.modelType === 'buffer_surplus';
          const p = (rec.priority || 'medium').toLowerCase();
          const pillClass = isReturn
            ? 'pill-opportunity'
            : (p === 'urgent' ? 'pill-urgent' : (p === 'high' ? 'pill-high' : (p === 'opportunity' ? 'pill-opportunity' : 'pill-medium')));
          const pillLabel = isReturn ? 'Est. Return' : (rec.priority || 'Action');
          const benefitClass = isReturn ? 'text-primary' : 'text-success';
          const benefitSuffix = isReturn ? '/ yr est. return' : '/ yr saved';
          const recId = rec.id || '';
          const targetCat = rec.targetCategory || '';
          const impactLabel = isReturn ? 'Est. Return' : 'Est. Savings';
          const recSteps = Array.isArray(rec.actionSteps) ? rec.actionSteps.filter(Boolean) : [];
          const recHover = buildHoverPopover(rec.hoverDetails, {
            title: rec.title || 'Prioritized Action Item',
            summary: rec.description || rec.impactFormatted || `Potential impact: +${fmt(rec.annualSavings)} ${benefitSuffix}.`,
            metrics: [
              { label: `Monthly ${impactLabel}`, value: `${fmt(rec.monthlySavings || ((rec.annualSavings || 0) / 12))}/mo` },
              { label: `Annual ${impactLabel}`, value: `${fmt(rec.annualSavings)}/yr` },
              { label: 'Category', value: rec.category || targetCat || 'Optimization' },
              { label: 'Priority', value: String(pillLabel).toUpperCase() }
            ],
            highlights: recSteps,
            highlightsTitle: recSteps.length > 0 ? 'Action Steps' : ''
          });
          actionItems.push(`
            <div class="advisor-action-item" data-rec-card-id="${escapeHtml(recId)}" tabindex="0">
              <div class="advisor-action-main">
                <span class="advisor-priority-pill ${pillClass}">${escapeHtml(pillLabel)}</span>
                <span class="advisor-action-title">${escapeHtml(rec.title)}</span>
                <span class="advisor-hover-hint" aria-hidden="true">i</span>
              </div>
              <div style="display: flex; align-items: center; gap: 0.45rem;">
                <span class="advisor-action-benefit ${benefitClass} tabular-nums">+${escapeHtml(fmt(rec.annualSavings))} ${benefitSuffix}</span>
                <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(recId)}" data-target-type="spending" data-target-key="${escapeHtml(targetCat)}" data-rec-title="${escapeHtml(rec.title)}" data-annual-savings="${Number(rec.annualSavingsCZK) || 0}" title="Mark suggestion as Done">
                  &#10003; Done
                </button>
                <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(recId)}" data-target-type="spending" data-target-key="${escapeHtml(targetCat)}" data-rec-title="${escapeHtml(rec.title)}" title="Reject &amp; give feedback so the agent learns">
                  Reject
                </button>
              </div>
              ${recHover}
              ${this.buildAdvisorFeedbackDrawerHtml(recId, 'spending', targetCat, rec.title)}
            </div>
          `);
        });
      }

      if (actionsCountEl) {
        actionsCountEl.textContent = recs.length > 0 ? `Top ${Math.min(3, recs.length)} of ${recs.length}` : '0 actions';
      }
      if (actionsContainer) {
        actionsContainer.innerHTML = actionItems.length > 0
          ? actionItems.join('')
          : '<div class="advisor-empty-state"><span>✔</span> <span>All budget categories and investments are fully optimized.</span></div>';
      }

      // 7. Recurring Purchase & Provider Alternatives preview in #card-advisor
      const altListEl = document.getElementById('advisor-card-alternatives-list');
      const altCountEl = document.getElementById('advisor-card-alternatives-count');
      const learnedBadgeEl = document.getElementById('advisor-card-learned-badge');
      const alts = Array.isArray(data.recurringAlternatives) ? data.recurringAlternatives : [];

      if (altCountEl) {
        const altTotalAnn = data.totalRecurringAltAnnualSavings || 0;
        altCountEl.textContent = alts.length > 0 ? `${alts.length} available (+${fmt(altTotalAnn)}/yr)` : '0 alternatives';
      }

      const rejectedCount = (data.feedbackSummary && data.feedbackSummary.rejectedCount) || 0;
      const completedCount = (data.feedbackSummary && data.feedbackSummary.completedCount) || 0;
      const totalMemoryCount = rejectedCount + completedCount;
      if (learnedBadgeEl) {
        if (totalMemoryCount > 0) {
          const parts = [];
          if (completedCount > 0) parts.push(`${completedCount} done`);
          if (rejectedCount > 0) parts.push(`${rejectedCount} learned preference${rejectedCount === 1 ? '' : 's'}`);
          learnedBadgeEl.textContent = parts.join(' • ');
          learnedBadgeEl.classList.remove('hidden');
        } else {
          learnedBadgeEl.classList.add('hidden');
        }
      }

      if (altListEl) {
        if (alts.length > 0) {
          altListEl.innerHTML = alts.slice(0, 4).map(alt => {
            const altHover = buildHoverPopover(alt.hoverDetails, {
              title: `${alt.itemName} → ${alt.alternativeProvider}`,
              summary: alt.rationale || `Switch ${alt.itemName} to ${alt.alternativeProvider} to save ~${Number(alt.savingsPct) || 0}% (+${fmt(alt.annualSavings)}/yr).`,
              metrics: [
                { label: 'Monthly Savings', value: `${fmt(alt.monthlySavings || ((alt.annualSavings || 0) / 12))}/mo` },
                { label: 'Annual Savings', value: `${fmt(alt.annualSavings)}/yr` },
                { label: 'Reduction', value: `-${Number(alt.savingsPct) || 0}%` },
                { label: 'Switching Effort', value: alt.switchingEffort || 'Low' }
              ],
              highlights: [],
              highlightsTitle: ''
            });
            return `
            <div class="advisor-action-item" data-rec-card-id="${escapeHtml(alt.id)}" tabindex="0" style="flex-wrap: wrap;">
              <div class="advisor-action-main" style="flex: 1; min-width: 220px;">
                <span class="advisor-priority-pill pill-opportunity">${escapeHtml(alt.categoryTag || 'Alternative')}</span>
                <span class="advisor-action-title">
                  <strong>${escapeHtml(alt.itemName)}:</strong> Switch to ${escapeHtml(alt.alternativeProvider)}
                </span>
                <span class="advisor-hover-hint" aria-hidden="true">i</span>
              </div>
              <div style="display: flex; align-items: center; gap: 0.45rem;">
                <span class="advisor-action-benefit text-success tabular-nums">+${escapeHtml(fmt(alt.annualSavings))} / yr (-${Number(alt.savingsPct) || 0}%)</span>
                <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(alt.id)}" data-target-type="recurring_alternative" data-target-key="${escapeHtml(alt.recurringId)}" data-rec-title="${escapeHtml(alt.itemName)} (${escapeHtml(alt.alternativeProvider)})" data-annual-savings="${Number(alt.annualSavingsCZK) || 0}" title="Mark alternative switch as Done">
                  &#10003; Done
                </button>
                <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(alt.id)}" data-target-type="recurring_alternative" data-target-key="${escapeHtml(alt.recurringId)}" data-rec-title="${escapeHtml(alt.itemName)}" title="Reject alternative &amp; teach agent">
                  Reject
                </button>
              </div>
              ${altHover}
              ${this.buildAdvisorFeedbackDrawerHtml(alt.id, 'recurring_alternative', alt.recurringId, `${alt.itemName} (${alt.alternativeProvider})`)}
            </div>
          `;
          }).join('');
        } else {
          altListEl.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>All recurring providers are either optimal or confirmed via your feedback preferences.</span></div>';
        }
      }

      // Update card status badge
      const statusBadge = document.getElementById('advisor-card-status-badge');
      if (statusBadge) {
        statusBadge.textContent = 'Live Analysis Ready';
      }
    },

    /**
     * Build inline Reject & Feedback drawer HTML for any recommendation card
     */
    buildAdvisorFeedbackDrawerHtml(recId, targetType, targetKey, title) {
      let defaultReason = 'not_relevant';
      if (targetType === 'etf') defaultReason = 'prefer_current_etf';
      else if (targetType === 'recurring_alternative') defaultReason = 'prefer_current_provider';
      else if (targetType === 'spending' || targetType === 'spike') defaultReason = 'keep_spending_level';

      return `
        <div class="advisor-feedback-drawer hidden" data-drawer-for="${escapeHtml(recId)}" style="width: 100%; margin-top: 0.5rem; padding: 0.6rem; background: var(--bg-surface-elevated); border: 1px solid var(--border-color); border-radius: 0.4rem;">
          <div style="font-size: 0.76rem; font-weight: 600; color: var(--text-primary); margin-bottom: 0.35rem;">
            Why are you rejecting this recommendation? (Agent will learn from your feedback)
          </div>
          <div style="display: flex; gap: 0.45rem; flex-wrap: wrap; align-items: center;">
            <select class="form-select advisor-feedback-reason" style="font-size: 0.76rem; padding: 0.25rem 0.45rem; flex: 1; min-width: 190px;" aria-label="Feedback reason">
              <option value="keep_spending_level" ${defaultReason === 'keep_spending_level' ? 'selected' : ''}>Intentional spending level (raise category tolerance)</option>
              <option value="prefer_current_provider" ${defaultReason === 'prefer_current_provider' ? 'selected' : ''}>Prefer current provider / service quality</option>
              <option value="prefer_current_etf" ${defaultReason === 'prefer_current_etf' ? 'selected' : ''}>Prefer current ETF / investment strategy</option>
              <option value="under_contract">Locked in contract / fixed commitment</option>
              <option value="already_optimized">Already optimized / handled manually</option>
              <option value="not_relevant" ${defaultReason === 'not_relevant' ? 'selected' : ''}>Not relevant to my financial goals</option>
              <option value="other" ${defaultReason === 'other' ? 'selected' : ''}>Other</option>
            </select>
            <input type="text" class="form-input advisor-feedback-comment" placeholder="Optional note (e.g. under 1-yr contract)..." style="font-size: 0.76rem; padding: 0.25rem 0.5rem; flex: 1; min-width: 170px;" aria-label="Optional feedback note">
            <button type="button" class="btn btn-xs btn-primary btn-advisor-feedback-submit" data-reject-id="${escapeHtml(recId)}" data-target-type="${escapeHtml(targetType)}" data-target-key="${escapeHtml(targetKey || '')}" data-rec-title="${escapeHtml(title || recId)}">
              Submit &amp; Teach Agent
            </button>
            <button type="button" class="btn btn-xs btn-secondary btn-advisor-feedback-cancel" data-reject-id="${escapeHtml(recId)}">
              Cancel
            </button>
          </div>
        </div>
      `;
    },

    /**
     * Render Post-Upload & On-Demand Advisor Modal (#modal-advisor-insights)
     */
    renderAdvisorModal(report = null) {
      const modal = document.getElementById('modal-advisor-insights');
      if (!modal) return;

      const activeCurr = this.state?.settings?.currency || 'EUR';
      let data = report;
      if (!data || data.currency !== activeCurr) {
        data = this.getAdvisorReport(false);
      }
      if (!data) return;

      const Models = global.PFD.Models;
      const fmt = (val, opts) => Models ? Models.formatCurrency(val, activeCurr, opts) : `${val} ${activeCurr}`;
      const modalCountryCtx = (global.PFD.Advisor && typeof global.PFD.Advisor.detectCountryContext === 'function')
        ? global.PFD.Advisor.detectCountryContext(this.state)
        : { countryCode: 'GLOBAL', countryLabel: 'International', isCzech: false, taxRegimeLabel: 'Tax-aware ETF optimization' };

      // Header Badges
      const currBadge = document.getElementById('advisor-modal-currency-badge');
      if (currBadge) currBadge.textContent = activeCurr;

      const periodBadge = document.getElementById('advisor-modal-period-badge');
      const evalDateEl = document.getElementById('advisor-modal-eval-date');
      let periodText = 'All Historical Data';
      if (data.targetMonth) {
        const parts = data.targetMonth.split('-');
        if (parts.length === 2) {
          const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
          const mIdx = parseInt(parts[1], 10) - 1;
          periodText = `${monthNames[mIdx] || parts[1]} ${parts[0]}`;
        } else {
          periodText = data.targetMonth;
        }
      }
      if (periodBadge) periodBadge.textContent = periodText;
      if (evalDateEl) evalDateEl.textContent = periodText;

      // Total Identified Savings Header Pill
      const totalAnn = data.totalAnnualSavings || 0;
      const totalStr = `+${fmt(totalAnn)} / yr`;
      const elTotalVal = document.getElementById('advisor-modal-total-savings-val');
      if (elTotalVal) elTotalVal.textContent = totalStr;
      const elTotalAlt = document.getElementById('advisor-modal-total-savings');
      if (elTotalAlt) elTotalAlt.textContent = totalStr;

      // ==========================================
      // SECTION A: Spending Diagnostics
      // ==========================================
      const spikesContainer = document.getElementById('advisor-modal-spikes-container');
      const spikesListAlt = document.getElementById('advisor-modal-spikes-list');
      if (spikesContainer) {
        if (Array.isArray(data.spikes) && data.spikes.length > 0) {
          spikesContainer.innerHTML = data.spikes.map(spike => {
            const excessStr = fmt(spike.excessAmount);
            const currentStr = fmt(spike.currentSpend);
            const baseStr = fmt(spike.baselineMean);
            const ratioStr = spike.ratio ? `${Number(spike.ratio).toFixed(2)}x` : 'Elevated';
            const sev = (spike.severity || 'warning').toLowerCase();
            const tagClass = sev === 'critical' ? 'tag-danger' : 'tag-warning';
            const spikeId = `spike_${spike.category}`;
            return `
              <div class="advisor-spike-card" data-rec-card-id="${escapeHtml(spikeId)}">
                <div class="advisor-spike-header">
                  <div style="display: flex; align-items: center; gap: 0.45rem;">
                    <span class="advisor-tag ${tagClass}">${escapeHtml(spike.severity || 'Spike')}</span>
                    <span class="advisor-spike-cat">${escapeHtml(spike.category)}</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 0.4rem;">
                    <span class="advisor-spike-excess tabular-nums">+${escapeHtml(excessStr)}</span>
                    <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(spikeId)}" data-target-type="spike" data-target-key="${escapeHtml(spike.category)}" data-rec-title="Category Spike: ${escapeHtml(spike.category)}" title="Mark as Done / Addressed">
                      &#10003; Done
                    </button>
                    <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(spikeId)}" data-target-type="spike" data-target-key="${escapeHtml(spike.category)}" data-rec-title="Category Spike: ${escapeHtml(spike.category)}">
                      Reject
                    </button>
                  </div>
                </div>
                <div class="advisor-spike-body">
                  ${escapeHtml(spike.message || `Outflow is ${ratioStr} rolling baseline (${currentStr} vs baseline ${baseStr}).`)}
                </div>
                ${this.buildAdvisorFeedbackDrawerHtml(spikeId, 'spike', spike.category, `Category Spike: ${spike.category}`)}
              </div>
            `;
          }).join('');
        } else {
          spikesContainer.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>No category spending spikes detected vs rolling 3–6 month historical baselines.</span></div>';
        }
      }

      const merchantsContainer = document.getElementById('advisor-modal-merchants-container');
      if (merchantsContainer) {
        if (Array.isArray(data.merchantConcentrations) && data.merchantConcentrations.length > 0) {
          merchantsContainer.innerHTML = data.merchantConcentrations.map(mc => {
            const totalStr = fmt(mc.totalSpend);
            const shareStr = mc.sharePercentage ? `${Number(mc.sharePercentage).toFixed(1)}%` : '';
            const sev = (mc.severity || 'warning').toLowerCase();
            const tagClass = sev === 'critical' ? 'tag-danger' : 'tag-warning';
            const merchId = `merchant_${mc.merchant}`;
            return `
              <div class="advisor-merchant-card" data-rec-card-id="${escapeHtml(merchId)}">
                <div class="advisor-merchant-header">
                  <div style="display: flex; align-items: center; gap: 0.45rem;">
                    <span class="advisor-tag ${tagClass}">${escapeHtml(mc.merchant)}</span>
                    <span class="advisor-merchant-name">${escapeHtml(mc.category)}</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 0.4rem;">
                    <span class="advisor-merchant-share tabular-nums">${escapeHtml(shareStr)} (${escapeHtml(totalStr)})</span>
                    <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(merchId)}" data-target-type="merchant" data-target-key="${escapeHtml(mc.merchant)}" data-rec-title="Merchant Concentration: ${escapeHtml(mc.merchant)}" title="Mark as Done / Addressed">
                      &#10003; Done
                    </button>
                    <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(merchId)}" data-target-type="merchant" data-target-key="${escapeHtml(mc.merchant)}" data-rec-title="Merchant Concentration: ${escapeHtml(mc.merchant)}">
                      Reject
                    </button>
                  </div>
                </div>
                <div class="advisor-merchant-body">
                  ${escapeHtml(mc.warning || mc.actionableRecommendation || 'High concentration in this merchant represents potential convenience markup leaks.')}
                </div>
                ${this.buildAdvisorFeedbackDrawerHtml(merchId, 'merchant', mc.merchant, `Merchant Concentration: ${mc.merchant}`)}
              </div>
            `;
          }).join('');
        } else {
          merchantsContainer.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>No excessive merchant concentration or convenience overhead detected.</span></div>';
        }
      }

      // ==========================================
      // SECTION B: Quantified Savings Opportunities
      // ==========================================
      const savingsContainer = document.getElementById('advisor-modal-savings-container');
      if (savingsContainer) {
        if (Array.isArray(data.quantifiedSavings) && data.quantifiedSavings.length > 0) {
          savingsContainer.innerHTML = data.quantifiedSavings.map(rec => {
            const p = (rec.priority || 'medium').toLowerCase();
            const cardClass = p === 'urgent' ? 'rec-urgent' : (p === 'high' ? 'rec-high' : (p === 'opportunity' ? 'rec-opportunity' : 'rec-medium'));
            const pillClass = p === 'urgent' ? 'pill-urgent' : (p === 'high' ? 'pill-high' : (p === 'opportunity' ? 'pill-opportunity' : 'pill-medium'));
            const annStr = `+${fmt(rec.annualSavings)} / yr`;
            const moStr = rec.monthlySavings ? `+${fmt(rec.monthlySavings)} / mo` : '';
            const benefitStr = moStr ? `${annStr} (${moStr})` : annStr;
            const recId = rec.id || '';
            const targetCat = rec.targetCategory || '';

            let stepsHtml = '';
            if (Array.isArray(rec.actionableSteps) && rec.actionableSteps.length > 0) {
              stepsHtml = `
                <ul class="advisor-steps-list">
                  ${rec.actionableSteps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}
                </ul>
              `;
            }

            return `
              <div class="advisor-rec-card ${cardClass}" data-rec-card-id="${escapeHtml(recId)}">
                <div class="advisor-rec-header">
                  <div class="advisor-rec-title-wrap">
                    <span class="advisor-priority-pill ${pillClass}">${escapeHtml(rec.priority || 'Action')}</span>
                    <span class="advisor-rec-title">${escapeHtml(rec.title)}</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <span class="advisor-rec-benefit tabular-nums">${escapeHtml(benefitStr)}</span>
                    <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(recId)}" data-target-type="spending" data-target-key="${escapeHtml(targetCat)}" data-rec-title="${escapeHtml(rec.title)}" data-annual-savings="${Number(rec.annualSavingsCZK) || 0}" title="Mark suggestion as Done">
                      &#10003; Done
                    </button>
                    <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(recId)}" data-target-type="spending" data-target-key="${escapeHtml(targetCat)}" data-rec-title="${escapeHtml(rec.title)}">
                      Reject &amp; Feedback
                    </button>
                  </div>
                </div>
                <div class="advisor-rec-desc">${escapeHtml(rec.description || '')}</div>
                ${stepsHtml}
                ${this.buildAdvisorFeedbackDrawerHtml(recId, 'spending', targetCat, rec.title)}
              </div>
            `;
          }).join('');
        } else {
          savingsContainer.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>All savings optimization models evaluated: current finances are operating at peak efficiency.</span></div>';
        }
      }

      // ==========================================
      // SECTION C: Investment & ETF Recommendations
      // ==========================================
      const retPanelWrapper = document.getElementById('advisor-modal-retirement-panel');
      const secCHeading = document.getElementById('heading-advisor-sec-c');
      const secCDesc = document.getElementById('desc-advisor-sec-c');
      if (retPanelWrapper) retPanelWrapper.classList.add('hidden');
      if (secCHeading) {
        secCHeading.textContent = 'Investment Habits & ETF Optimization';
      }
      if (secCDesc) {
        secCDesc.textContent = 'Tax-advantaged retirement rules, fee drag reduction & low-cost ETF alternatives';
      }

      // 2. ETF Recommendations Panel
      const etfContent = document.getElementById('advisor-etf-content');
      if (etfContent) {
        if (Array.isArray(data.betterETFSuggestions) && data.betterETFSuggestions.length > 0) {
          etfContent.innerHTML = data.betterETFSuggestions.map(etf => {
            const curSym = etf.currentInstrument ? etf.currentInstrument.symbol : 'Suboptimal';
            const recSym = etf.recommendedInstrument ? etf.recommendedInstrument.symbol : 'VWCE';
            const curTer = etf.currentInstrument ? `${etf.currentInstrument.ter}%` : '';
            const recTer = etf.recommendedInstrument ? `${etf.recommendedInstrument.ter}%` : '';
            const savings = etf.savings || {};
            const annSavings = Number(savings.totalAnnualSavingsCZK ?? savings.annualSavingsCZK ?? 0) || 0;
            const annFmt = activeCurr === 'CZK' ? fmt(annSavings) : fmt(Models ? Models.convertCurrency(annSavings, 'CZK', activeCurr, this.state?.exchangeRates) : annSavings);
            const proj = etf.projections || {};
            const d10y = Number(proj.wealthDifference10yCZK ?? (proj.tenYearDelta ? proj.tenYearDelta.wealthDifferenceCZK : 0) ?? 0) || 0;
            const d20y = Number(proj.wealthDifference20yCZK ?? (proj.twentyYearDelta ? proj.twentyYearDelta.wealthDifferenceCZK : 0) ?? 0) || 0;
            const d10yFmt = activeCurr === 'CZK' ? fmt(d10y) : fmt(Models ? Models.convertCurrency(d10y, 'CZK', activeCurr, this.state?.exchangeRates) : d10y);
            const d20yFmt = activeCurr === 'CZK' ? fmt(d20y) : fmt(Models ? Models.convertCurrency(d20y, 'CZK', activeCurr, this.state?.exchangeRates) : d20y);

            const strat = etf.transitionStrategy || {};
            const stratTitle = strat.name || strat.phase || 'Freeze & Redirect';
            const defaultGuidance = modalCountryCtx.isCzech
              ? 'Hold existing shares to fulfill the 3-year holding test under § 4 odst. 1 písm. w) ZDP for tax-free exit, and route future DCA purchases into a low-cost UCITS ETF.'
              : 'Consider holding existing shares to avoid triggering unnecessary capital gains tax, and route future DCA purchases into a low-cost accumulating index ETF.';
            const stratGuidance = strat.guidance || strat.action || defaultGuidance;
            const etfId = etf.id || `sug_switch_${String(curSym).toLowerCase()}_to_${String(recSym).toLowerCase()}`;

            return `
              <div class="advisor-etf-compare-card" data-rec-card-id="${escapeHtml(etfId)}">
                <div class="advisor-etf-compare-header">
                  <div class="advisor-etf-pair">
                    <span class="current-symbol">${escapeHtml(curSym)} (${escapeHtml(curTer)})</span>
                    <span style="color: var(--text-muted);">&rarr;</span>
                    <span class="rec-symbol">${escapeHtml(recSym)} (${escapeHtml(recTer)})</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 0.45rem;">
                    <strong class="text-success tabular-nums">+${escapeHtml(annFmt)} / yr</strong>
                    <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(etfId)}" data-target-type="etf" data-target-key="${escapeHtml(curSym)}" data-rec-title="Switch ${escapeHtml(curSym)} to ${escapeHtml(recSym)}" data-annual-savings="${Number(annSavings) || 0}" title="Mark ETF transition as Done">
                      &#10003; Done
                    </button>
                    <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(etfId)}" data-target-type="etf" data-target-key="${escapeHtml(curSym)}" data-rec-title="Switch ${escapeHtml(curSym)} to ${escapeHtml(recSym)}">
                      Reject
                    </button>
                  </div>
                </div>
                <div class="text-secondary" style="font-size: 0.77rem; line-height: 1.4;">
                  Long-term compounding advantage: <strong>+${escapeHtml(d10yFmt)}</strong> at 10y &bull; <strong>+${escapeHtml(d20yFmt)}</strong> at 20y.
                </div>
                <div style="font-size: 0.75rem; color: var(--text-muted); border-top: 1px dashed var(--border-color); padding-top: 0.35rem;">
                  <strong class="text-primary">${escapeHtml(stratTitle)}:</strong> ${escapeHtml(stratGuidance)}
                </div>
                ${this.buildAdvisorFeedbackDrawerHtml(etfId, 'etf', curSym, `Switch ${curSym} to ${recSym}`)}
              </div>
            `;
          }).join('');
        } else {
          etfContent.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>All portfolio holdings are low-cost, accumulating UCITS ETFs with optimal tax efficiency.</span></div>';
        }
      }

      // ==========================================
      // SECTION D: Recurring Item Purchase & Provider Alternatives
      // ==========================================
      const altContainer = document.getElementById('advisor-modal-alternatives-container');
      const altSavingsValEl = document.getElementById('advisor-modal-alt-savings-val');
      const alts = Array.isArray(data.recurringAlternatives) ? data.recurringAlternatives : [];
      if (altSavingsValEl) {
        const altTotalAnn = data.totalRecurringAltAnnualSavings || 0;
        altSavingsValEl.textContent = `+${fmt(altTotalAnn)} / yr`;
      }
      if (altContainer) {
        if (alts.length > 0) {
          altContainer.innerHTML = alts.map(alt => {
            const curMoStr = fmt(alt.currentMonthly);
            const altMoStr = fmt(alt.alternativeMonthly);
            const saveMoStr = fmt(alt.monthlySavings);
            const saveAnnStr = fmt(alt.annualSavings);
            return `
              <div class="advisor-rec-card rec-opportunity" data-rec-card-id="${escapeHtml(alt.id)}">
                <div class="advisor-rec-header">
                  <div class="advisor-rec-title-wrap">
                    <span class="advisor-priority-pill pill-opportunity">${escapeHtml(alt.categoryTag || 'Alternative')}</span>
                    <span class="advisor-rec-title">${escapeHtml(alt.itemName)} &rarr; ${escapeHtml(alt.alternativeProvider)}</span>
                  </div>
                  <div style="display: flex; align-items: center; gap: 0.5rem;">
                    <span class="advisor-rec-benefit tabular-nums">+${escapeHtml(saveAnnStr)} / yr (+${escapeHtml(saveMoStr)} / mo)</span>
                    <button type="button" class="btn btn-xs btn-primary btn-advisor-done" data-done-id="${escapeHtml(alt.id)}" data-target-type="recurring_alternative" data-target-key="${escapeHtml(alt.recurringId)}" data-rec-title="${escapeHtml(alt.itemName)} (${escapeHtml(alt.alternativeProvider)})" data-annual-savings="${Number(alt.annualSavingsCZK) || 0}" title="Mark alternative switch as Done">
                      &#10003; Done
                    </button>
                    <button type="button" class="btn btn-xs btn-secondary btn-advisor-reject-toggle" data-reject-id="${escapeHtml(alt.id)}" data-target-type="recurring_alternative" data-target-key="${escapeHtml(alt.recurringId)}" data-rec-title="${escapeHtml(alt.itemName)} (${escapeHtml(alt.alternativeProvider)})">
                      Reject &amp; Feedback
                    </button>
                  </div>
                </div>
                <div class="advisor-rec-desc" style="margin-bottom: 0.35rem;">
                  <strong>Current:</strong> ${escapeHtml(alt.currentProvider)} (${escapeHtml(curMoStr)}/mo) &bull;
                  <strong>Alternative:</strong> ${escapeHtml(alt.alternativeProvider)} (${escapeHtml(altMoStr)}/mo, <strong>-${Number(alt.savingsPct) || 0}%</strong>) &bull;
                  <strong>Effort:</strong> ${escapeHtml(alt.switchingEffort)}
                </div>
                <div class="advisor-rec-desc text-muted">${escapeHtml(alt.rationale)}</div>
                ${this.buildAdvisorFeedbackDrawerHtml(alt.id, 'recurring_alternative', alt.recurringId, `${alt.itemName} (${alt.alternativeProvider})`)}
              </div>
            `;
          }).join('');
        } else {
          altContainer.innerHTML = '<div class="advisor-empty-state"><span>✔</span> <span>All recurring items are either optimal or confirmed via your feedback preferences.</span></div>';
        }
      }

      // ==========================================
      // SECTION E: Agent Learning & Feedback Memory (Completed & Rejected)
      // ==========================================
      const fbContainer = document.getElementById('advisor-modal-feedback-container');
      const clearFbBtn = document.getElementById('btn-advisor-clear-feedback');
      const fbSummary = data.feedbackSummary || { rejectedCount: 0, completedCount: 0, entries: [], activeRulesSummary: [] };

      if (clearFbBtn) {
        if ((fbSummary.rejectedCount || 0) + (fbSummary.completedCount || 0) > 0) {
          clearFbBtn.classList.remove('hidden');
        } else {
          clearFbBtn.classList.add('hidden');
        }
      }

      if (fbContainer) {
        if (fbSummary.entries && fbSummary.entries.length > 0) {
          const rulesListHtml = (fbSummary.activeRulesSummary || []).map(rule => `<li>${escapeHtml(rule)}</li>`).join('');
          const entriesHtml = fbSummary.entries.map(entry => {
            const isCompleted = entry.status === 'completed' || entry.reason === 'completed';
            const reasonLabels = (global.PFD.Advisor && global.PFD.Advisor.FEEDBACK_REASON_LABELS) || {};
            const reasonText = reasonLabels[entry.reason] || entry.reason;
            const statusPill = isCompleted
              ? '<span class="advisor-priority-pill pill-opportunity" style="margin-right: 0.35rem;">&#10003; Done</span>'
              : '<span class="advisor-priority-pill pill-medium" style="margin-right: 0.35rem;">Rejected</span>';
            return `
              <div class="advisor-action-item" style="justify-content: space-between; gap: 0.6rem;">
                <div>
                  ${statusPill}<strong style="font-size: 0.82rem;">${escapeHtml(entry.title || entry.id)}</strong>
                  <div class="text-muted" style="font-size: 0.75rem;">
                    ${isCompleted ? 'Status: <em>Completed / Implemented</em>' : `Reason: <em>${escapeHtml(reasonText)}</em>`}${entry.comment ? ` &mdash; "${escapeHtml(entry.comment)}"` : ''}
                  </div>
                </div>
                <button type="button" class="btn btn-xs btn-secondary btn-advisor-restore" data-restore-id="${escapeHtml(entry.id)}">
                  Undo / Restore
                </button>
              </div>
            `;
          }).join('');

          fbContainer.innerHTML = `
            <div class="advisor-box" style="margin-bottom: 0.5rem;">
              <div style="font-size: 0.8rem; font-weight: 600; color: var(--primary); margin-bottom: 0.35rem;">
                Active Learned Rules &amp; Completed Actions (${fbSummary.entries.length}):
              </div>
              <ul class="advisor-steps-list" style="margin-bottom: 0.6rem;">
                ${rulesListHtml}
              </ul>
              <div style="display: flex; flex-direction: column; gap: 0.4rem;">
                ${entriesHtml}
              </div>
            </div>
          `;
        } else {
          fbContainer.innerHTML = '<div class="advisor-empty-state"><span>🧠</span> <span>No completed or rejected recommendations yet. Click "&#10003; Done" or "Reject &amp; Feedback" on any recommendation above to update your progress and teach the agent.</span></div>';
        }
      }
    },

    /**
     * Re-evaluate Advisor Analysis interactively
     */
    reevaluateAdvisor() {
      const btn = document.getElementById('btn-advisor-reevaluate');
      const modalBtn = document.getElementById('btn-advisor-modal-reevaluate');
      const originalText = btn ? btn.innerHTML : '';

      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-inline"></span> Evaluating...';
      }
      if (modalBtn) {
        modalBtn.disabled = true;
      }

      try {
        const report = this.getAdvisorReport(true);
        this.renderAdvisorCard(report);
        this.renderAdvisorModal(report);
        this.showToast('Advisor re-evaluated financial health & investment metrics.', 'success', 2500);
      } catch (err) {
        this.showToast('Failed to re-evaluate advisor metrics.', 'danger', 3000);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = originalText;
        }
        if (modalBtn) {
          modalBtn.disabled = false;
        }
      }
    },

    /**
     * Open Post-Upload & On-Demand Advisor Modal (#modal-advisor-insights)
     */
    openAdvisorModal(triggerEl = null) {
      this.advisorModalTriggerEl = triggerEl || document.activeElement;
      const modal = document.getElementById('modal-advisor-insights');
      if (!modal) return;

      const report = this.getAdvisorReport(false);
      this.renderAdvisorModal(report);

      modal.classList.remove('hidden');
      const closeBtn = document.getElementById('btn-close-advisor-insights');
      if (closeBtn) {
        closeBtn.focus();
      }
    },

    /**
     * Close Advisor Modal
     */
    closeAdvisorModal() {
      const modal = document.getElementById('modal-advisor-insights');
      if (modal) {
        modal.classList.add('hidden');
      }

      const trigger = this.advisorModalTriggerEl;
      this.advisorModalTriggerEl = null;
      if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
        trigger.focus();
      }
    },

    /**
     * Wire Advisor Event Listeners
     */
    bindAdvisorControls() {
      // Re-evaluate button in card
      const reevalBtn = document.getElementById('btn-advisor-reevaluate');
      if (reevalBtn) {
        reevalBtn.addEventListener('click', () => {
          this.reevaluateAdvisor();
        });
      }

      // Re-evaluate button in modal
      const modalReevalBtn = document.getElementById('btn-advisor-modal-reevaluate');
      if (modalReevalBtn) {
        modalReevalBtn.addEventListener('click', () => {
          this.reevaluateAdvisor();
        });
      }

      // Open modal buttons
      ['btn-advisor-open-modal', 'btn-open-advisor-insights'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) {
          btn.addEventListener('click', (e) => {
            this.openAdvisorModal(e.currentTarget);
          });
        }
      });

      // Close modal buttons
      ['btn-close-advisor-insights', 'btn-advisor-modal-close'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) {
          btn.addEventListener('click', () => {
            this.closeAdvisorModal();
          });
        }
      });

      // Modal backdrop click
      const modal = document.getElementById('modal-advisor-insights');
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            this.closeAdvisorModal();
          }
        });
      }

      // Footer action: Review Budget
      const applyBudgetBtn = document.getElementById('btn-advisor-apply-budget');
      if (applyBudgetBtn) {
        applyBudgetBtn.addEventListener('click', () => {
          this.closeAdvisorModal();
          this.switchTab('main');
          const target = document.getElementById('card-recurring-budget');
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: 'smooth' });
          }
        });
      }

      // Footer action: View Transactions
      const viewDetailsBtn = document.getElementById('btn-advisor-view-details');
      if (viewDetailsBtn) {
        viewDetailsBtn.addEventListener('click', () => {
          this.closeAdvisorModal();
          this.switchTab('transactions');
        });
      }

      // Reset all learned feedback button in modal Section E
      const clearFbBtn = document.getElementById('btn-advisor-clear-feedback');
      if (clearFbBtn) {
        clearFbBtn.addEventListener('click', () => {
          if (global.PFD.Storage && typeof global.PFD.Storage.clearAdvisorFeedback === 'function') {
            global.PFD.Storage.clearAdvisorFeedback(this.state);
          } else if (global.PFD.Advisor && typeof global.PFD.Advisor.clearFeedback === 'function') {
            global.PFD.Advisor.clearFeedback(this.state);
          }
          const report = this.getAdvisorReport(true);
          this.renderAdvisorCard(report);
          this.renderAdvisorModal(report);
          this.showToast('Reset all learned advisor preferences and restored recommendations.', 'info', 2500);
        });
      }

      // Delegated listener for Done, Reject toggle, Submit feedback, Cancel feedback, and Undo/Restore across Card & Modal
      const handleAdvisorDelegatedClick = (e) => {
        const doneBtn = e.target.closest('.btn-advisor-done');
        if (doneBtn) {
          const doneId = doneBtn.getAttribute('data-done-id');
          const targetType = doneBtn.getAttribute('data-target-type') || 'spending';
          const targetKey = doneBtn.getAttribute('data-target-key') || '';
          const title = doneBtn.getAttribute('data-rec-title') || doneId;
          const annualSavingsCZK = Number(doneBtn.getAttribute('data-annual-savings')) || 0;
          if (doneId) {
            const payload = { id: doneId, targetType, targetKey, title, annualSavingsCZK };
            if (global.PFD.Storage && typeof global.PFD.Storage.completeAdvisorRecommendation === 'function') {
              global.PFD.Storage.completeAdvisorRecommendation(payload, this.state);
            } else if (global.PFD.Advisor && typeof global.PFD.Advisor.completeRecommendation === 'function') {
              global.PFD.Advisor.completeRecommendation(this.state, payload);
            }
            const report = this.getAdvisorReport(true);
            this.renderAdvisorCard(report);
            this.renderAdvisorModal(report);
            this.showToast(`Marked "${title}" as Done!`, 'success', 2600);
          }
          return;
        }

        const rejectToggleBtn = e.target.closest('.btn-advisor-reject-toggle');
        if (rejectToggleBtn) {
          const recId = rejectToggleBtn.getAttribute('data-reject-id');
          const parentCard = rejectToggleBtn.closest('[data-rec-card-id]');
          const drawer = parentCard ? parentCard.querySelector(`.advisor-feedback-drawer[data-drawer-for="${escapeCssAttr(recId)}"]`) : null;
          if (drawer) {
            drawer.classList.toggle('hidden');
          }
          return;
        }

        const cancelBtn = e.target.closest('.btn-advisor-feedback-cancel');
        if (cancelBtn) {
          const drawer = cancelBtn.closest('.advisor-feedback-drawer');
          if (drawer) {
            drawer.classList.add('hidden');
          }
          return;
        }

        const submitBtn = e.target.closest('.btn-advisor-feedback-submit');
        if (submitBtn) {
          const recId = submitBtn.getAttribute('data-reject-id');
          const targetType = submitBtn.getAttribute('data-target-type') || 'spending';
          const targetKey = submitBtn.getAttribute('data-target-key') || '';
          const title = submitBtn.getAttribute('data-rec-title') || recId;
          const drawer = submitBtn.closest('.advisor-feedback-drawer');
          const reasonSelect = drawer ? drawer.querySelector('.advisor-feedback-reason') : null;
          const commentInput = drawer ? drawer.querySelector('.advisor-feedback-comment') : null;
          const reason = reasonSelect ? reasonSelect.value : 'not_relevant';
          const comment = commentInput ? commentInput.value.trim() : '';

          const payload = { id: recId, targetType, targetKey, title, reason, comment };
          if (global.PFD.Storage && typeof global.PFD.Storage.saveAdvisorFeedback === 'function') {
            global.PFD.Storage.saveAdvisorFeedback(payload, this.state);
          } else if (global.PFD.Advisor && typeof global.PFD.Advisor.recordFeedback === 'function') {
            global.PFD.Advisor.recordFeedback(this.state, payload);
          }

          const report = this.getAdvisorReport(true);
          this.renderAdvisorCard(report);
          this.renderAdvisorModal(report);
          this.showToast(`Agent learned preference for "${title}". Recommendation updated.`, 'success', 2800);
          return;
        }

        const restoreBtn = e.target.closest('.btn-advisor-restore');
        if (restoreBtn) {
          const restoreId = restoreBtn.getAttribute('data-restore-id');
          if (restoreId) {
            if (global.PFD.Storage && typeof global.PFD.Storage.restoreAdvisorRecommendation === 'function') {
              global.PFD.Storage.restoreAdvisorRecommendation(restoreId, this.state);
            } else if (global.PFD.Advisor && typeof global.PFD.Advisor.restoreRecommendation === 'function') {
              global.PFD.Advisor.restoreRecommendation(this.state, restoreId);
            }
            const report = this.getAdvisorReport(true);
            this.renderAdvisorCard(report);
            this.renderAdvisorModal(report);
            this.showToast('Restored recommendation and updated agent memory.', 'info', 2500);
          }
        }
      };

      const handleAdvisorReasonChange = (e) => {
        const selectEl = e.target.closest('.advisor-feedback-reason');
        if (!selectEl) return;
        const drawer = selectEl.closest('.advisor-feedback-drawer');
        const commentInput = drawer ? drawer.querySelector('.advisor-feedback-comment') : null;
        if (commentInput) {
          if (selectEl.value === 'other') {
            commentInput.placeholder = 'Please specify your reason...';
            commentInput.focus();
          } else {
            commentInput.placeholder = 'Optional note (e.g. under 1-yr contract)...';
          }
        }
      };

      const advCard = document.getElementById('card-advisor');
      if (advCard) {
        advCard.addEventListener('click', handleAdvisorDelegatedClick);
        advCard.addEventListener('change', handleAdvisorReasonChange);
      }
      if (modal) {
        modal.addEventListener('click', handleAdvisorDelegatedClick);
        modal.addEventListener('change', handleAdvisorReasonChange);
      }
    },

    // =========================================================================
    // 3RD TAB: INVESTMENT ADVISOR & PORTFOLIO REBALANCING
    // =========================================================================

    getRebalanceConfig() {
      const saved = (this.state && this.state.settings && this.state.settings.rebalanceConfig) || {};
      return {
        scope: saved.scope || 'financial',
        preset: saved.preset || 'balanced',
        customTargets: saved.customTargets ? Object.assign({}, saved.customTargets) : null
      };
    },

    saveRebalanceConfig(cfg, opts = {}) {
      if (!this.state) return;
      if (!this.state.settings) this.state.settings = {};
      this.state.settings.rebalanceConfig = Object.assign({}, this.getRebalanceConfig(), cfg);
      global.PFD.state = this.state;
      const doPersist = () => {
        if (global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
          global.PFD.Storage.saveState(this.state, { scope: 'rebalance' });
        }
      };
      if (opts && opts.debouncePersist) {
        if (this._rebalSaveTimer) clearTimeout(this._rebalSaveTimer);
        this._rebalSaveTimer = setTimeout(() => {
          this._rebalSaveTimer = null;
          doPersist();
        }, 250);
      } else {
        if (this._rebalSaveTimer) {
          clearTimeout(this._rebalSaveTimer);
          this._rebalSaveTimer = null;
        }
        doPersist();
      }
    },

    bindInvestmentAdvisorTab() {
      const viewAdv = document.getElementById('view-advisor');
      if (!viewAdv || this._boundInvestmentAdvisorTab) return;
      this._boundInvestmentAdvisorTab = true;

      // Scope buttons
      viewAdv.querySelectorAll('[data-rebal-scope]').forEach(btn => {
        btn.addEventListener('click', () => {
          const scope = btn.getAttribute('data-rebal-scope');
          const cfg = this.getRebalanceConfig();
          // If switching scope while on custom preset, reset customTargets to match new bucket list
          const nextCfg = { scope };
          if (cfg.preset === 'custom') {
            nextCfg.preset = 'balanced';
            nextCfg.customTargets = null;
          }
          this.saveRebalanceConfig(nextCfg);
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true });
        });
      });

      // Risk profile preset buttons
      viewAdv.querySelectorAll('[data-rebal-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
          const preset = btn.getAttribute('data-rebal-preset');
          if (preset === 'custom') {
            const currentReport = this._lastRebalanceReport;
            const customTargets = {};
            if (currentReport && Array.isArray(currentReport.buckets)) {
              currentReport.buckets.forEach(b => { customTargets[b.id] = b.targetPct; });
            }
            this.saveRebalanceConfig({ preset: 'custom', customTargets });
          } else {
            this.saveRebalanceConfig({ preset, customTargets: null });
          }
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true });
        });
      });

      // Execution mode toggle (Immediate Trades vs Cash-Flow DCA)
      viewAdv.querySelectorAll('[data-rebal-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-rebal-mode');
          this._rebalanceMode = mode === 'cashflow' ? 'cashflow' : 'trades';
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true });
        });
      });

      // Reset targets button
      const btnReset = document.getElementById('btn-rebalance-reset');
      if (btnReset) {
        btnReset.addEventListener('click', () => {
          this.saveRebalanceConfig({ preset: 'balanced', customTargets: null });
          this._rebalanceCustomMonthly = null;
          this._rebalanceLumpSum = 0;
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true });
          this.showToast('Reset target allocation to Balanced Growth preset', 'info', 2200);
        });
      }

      // Normalize to 100% button
      const btnNormalize = document.getElementById('btn-rebal-normalize');
      if (btnNormalize) {
        btnNormalize.addEventListener('click', () => {
          const report = this._lastRebalanceReport;
          if (!report || !Array.isArray(report.buckets) || report.buckets.length === 0) return;
          const sum = report.buckets.reduce((s, b) => s + (Number(b.targetPct) || 0), 0);
          const customTargets = {};
          if (sum <= 0) {
            const equal = Math.floor(100 / report.buckets.length);
            let rem = 100 - equal * report.buckets.length;
            report.buckets.forEach((b, i) => {
              customTargets[b.id] = equal + (i === 0 ? rem : 0);
            });
          } else {
            let running = 0;
            report.buckets.forEach((b, i) => {
              if (i === report.buckets.length - 1) {
                customTargets[b.id] = Math.max(0, Math.round((100 - running) * 10) / 10);
              } else {
                const scaled = Math.round(((b.targetPct / sum) * 100));
                customTargets[b.id] = scaled;
                running += scaled;
              }
            });
          }
          this.saveRebalanceConfig({ preset: 'custom', customTargets });
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true });
          this.showToast('Normalized target weights to 100%', 'success', 2000);
        });
      }

      // Delegated target slider & number input listeners
      const slidersContainer = document.getElementById('advisor-target-sliders');
      if (slidersContainer) {
        const handleTargetInput = (e) => {
          const targetEl = e.target;
          if (!targetEl || (!targetEl.classList.contains('rebal-slider-input') && !targetEl.classList.contains('rebal-pct-input'))) {
            return;
          }
          const bucketId = targetEl.getAttribute('data-bucket-id');
          if (!bucketId) return;
          const val = Math.max(0, Math.min(100, Number(targetEl.value) || 0));

          const report = this._lastRebalanceReport;
          const customTargets = {};
          if (report && Array.isArray(report.buckets)) {
            report.buckets.forEach(b => { customTargets[b.id] = b.targetPct; });
          }
          customTargets[bucketId] = val;

          // Keep sibling slider/number input in sync immediately
          const row = targetEl.closest('.rebal-slider-row');
          if (row) {
            const slider = row.querySelector('.rebal-slider-input');
            const numInput = row.querySelector('.rebal-pct-input');
            if (slider && slider !== targetEl) slider.value = val;
            if (numInput && numInput !== targetEl) numInput.value = val;
          }

          this.saveRebalanceConfig({ preset: 'custom', customTargets }, { debouncePersist: true });
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true, preserveFocusBucket: bucketId, preserveFocusType: targetEl.classList.contains('rebal-pct-input') ? 'number' : 'range' });
        };

        slidersContainer.addEventListener('input', handleTargetInput);
      }

      // Cash-Flow DCA inputs
      const inputMonthly = document.getElementById('input-rebal-monthly');
      const inputLumpSum = document.getElementById('input-rebal-lumpsum');
      if (inputMonthly) {
        inputMonthly.addEventListener('input', () => {
          const v = Math.max(0, Number(inputMonthly.value) || 0);
          this._rebalanceCustomMonthly = v;
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true, skipCashflowInputSync: true });
        });
      }
      if (inputLumpSum) {
        inputLumpSum.addEventListener('input', () => {
          const v = Math.max(0, Number(inputLumpSum.value) || 0);
          this._rebalanceLumpSum = v;
          this.renderInvestmentAdvisorTab({ rebalanceOnly: true, skipCashflowInputSync: true });
        });
      }
    },

    /**
     * Initialize collapsible arrow toggle buttons on all .dash-card sections across all tabs.
     */
    initCollapsibleSections() {
      const STORAGE_KEY = 'pfd_public_collapsed_sections_v1';
      let collapsedIds = new Set();
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) collapsedIds = new Set(parsed);
        }
      } catch (_) {}

      const saveCollapsed = () => {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(collapsedIds)));
        } catch (_) {}
      };

      const cards = document.querySelectorAll('.dash-card');
      cards.forEach((card, idx) => {
        const header = card.querySelector(':scope > .dash-card-header');
        if (!header || header.querySelector('.btn-collapse-section')) return;

        const cardId = card.id || `dash-card-${idx}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-collapse-section';
        btn.setAttribute('aria-label', 'Toggle section visibility');
        btn.setAttribute('title', 'Collapse / Expand section');
        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

        const titleGroup = header.querySelector(':scope > .card-title-group');
        if (titleGroup) {
          titleGroup.insertBefore(btn, titleGroup.firstChild);
        } else {
          header.insertBefore(btn, header.firstChild);
        }

        const isCollapsed = collapsedIds.has(cardId);
        card.classList.toggle('is-collapsed', isCollapsed);
        btn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');

        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const nowCollapsed = card.classList.toggle('is-collapsed');
          btn.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
          if (nowCollapsed) collapsedIds.add(cardId);
          else collapsedIds.delete(cardId);
          saveCollapsed();
        });
      });
    },

    renderInvestmentAdvisorTab(renderOpts = {}) {
      // Keep the merged AI Financial & Investment Advisor summary card, Tax Optimization, and Projections in sync
      // Skip rebuilding these heavy sections when only rebalancing controls changed (e.g., slider drag)
      if (!renderOpts.rebalanceOnly) {
        if (typeof this.renderAdvisorCard === 'function') {
          this.renderAdvisorCard();
        }
        if (typeof this.renderTaxOptimizationSection === 'function') {
          this.renderTaxOptimizationSection();
        }
        if (typeof this.renderProjectionsCard === 'function') {
          this.renderProjectionsCard();
        }
      }

      const Advisor = global.PFD && global.PFD.Advisor;
      const Models = global.PFD && global.PFD.Models;
      const Charts = global.PFD && global.PFD.Charts;
      if (!Advisor || typeof Advisor.analyzePortfolioRebalancing !== 'function') return;

      const activeCurr = (this.state && this.state.settings && this.state.settings.currency) || 'EUR';
      const rates = (this.state && (this.state.exchangeRates || (this.state.settings && this.state.settings.rates))) || null;
      const cfg = this.getRebalanceConfig();

      const fmtMoney = (val) => {
        if (Models && typeof Models.formatCurrency === 'function') {
          return Models.formatCurrency(val, activeCurr);
        }
        return `${Math.round(Number(val) || 0).toLocaleString('en-US').replace(/,/g, ' ')} ${activeCurr}`;
      };

      const analysisOpts = {
        scope: cfg.scope,
        preset: cfg.preset,
        customTargets: cfg.preset === 'custom' ? cfg.customTargets : null,
        currency: activeCurr,
        rates,
        lumpSumInjection: this._rebalanceLumpSum || 0
      };
      if (typeof this._rebalanceCustomMonthly === 'number' && Number.isFinite(this._rebalanceCustomMonthly)) {
        analysisOpts.monthlyContribution = this._rebalanceCustomMonthly;
      }

      const report = Advisor.analyzePortfolioRebalancing(this.state, analysisOpts);
      this._lastRebalanceReport = report;

      // Update active currency labels inside #view-advisor
      const viewAdv = document.getElementById('view-advisor');
      if (viewAdv) {
        viewAdv.querySelectorAll('.active-curr-label').forEach(el => {
          el.textContent = activeCurr;
        });

        // Update Scope pill active states
        viewAdv.querySelectorAll('[data-rebal-scope]').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-rebal-scope') === report.scope);
        });

        // Update Preset pill active states
        viewAdv.querySelectorAll('[data-rebal-preset]').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-rebal-preset') === report.preset);
        });

        // Update Execution Mode pills & panels
        const isCashflow = this._rebalanceMode === 'cashflow';
        viewAdv.querySelectorAll('[data-rebal-mode]').forEach(btn => {
          btn.classList.toggle('active', btn.getAttribute('data-rebal-mode') === this._rebalanceMode);
        });
        const panelTrades = document.getElementById('rebalance-panel-trades');
        const panelCashflow = document.getElementById('rebalance-panel-cashflow');
        if (panelTrades) panelTrades.classList.toggle('hidden', isCashflow);
        if (panelCashflow) panelCashflow.classList.toggle('hidden', !isCashflow);
      }

      // Update Nav Tab Badge
      const navBadge = document.getElementById('nav-advisor-badge');
      if (navBadge) {
        navBadge.textContent = report.metrics.maxDriftPct > 2
          ? `${report.metrics.maxDriftPct.toFixed(0)}% drift`
          : 'Balanced';
      }

      // Update Health Badge
      const healthBadge = document.getElementById('rebalance-health-badge');
      if (healthBadge) {
        healthBadge.textContent = report.metrics.healthLabel;
        if (report.metrics.singleStockPct >= 25 || report.metrics.balanceScore < 55) {
          healthBadge.style.color = '#f87171';
          healthBadge.style.borderColor = 'rgba(248, 113, 113, 0.45)';
        } else if (report.metrics.balanceScore < 80) {
          healthBadge.style.color = '#fbbf24';
          healthBadge.style.borderColor = 'rgba(251, 191, 36, 0.45)';
        } else {
          healthBadge.style.color = '#34d399';
          healthBadge.style.borderColor = 'rgba(52, 211, 153, 0.45)';
        }
      }

      // Update Preset Description
      const presetDescEl = document.getElementById('rebal-preset-desc');
      if (presetDescEl) {
        const pMeta = Advisor.REBALANCE_PRESETS && Advisor.REBALANCE_PRESETS[report.preset];
        presetDescEl.textContent = pMeta
          ? pMeta.description
          : 'Custom target allocation active. Adjust sliders below or click Normalize to 100%.';
      }

      // 1. KPI Hero Cards
      const elTotal = document.getElementById('rebal-kpi-total');
      const elTotalSub = document.getElementById('rebal-kpi-total-sub');
      const elScore = document.getElementById('rebal-kpi-score');
      const elScoreSub = document.getElementById('rebal-kpi-score-sub');
      const elDrift = document.getElementById('rebal-kpi-drift');
      const elDriftSub = document.getElementById('rebal-kpi-drift-sub');
      const elConc = document.getElementById('rebal-kpi-concentration');
      const elTerSub = document.getElementById('rebal-kpi-ter-sub');

      if (elTotal) elTotal.textContent = fmtMoney(report.totalPortfolioValue);
      if (elTotalSub) {
        const scopeLabel = report.scope === 'liquid' ? 'Liquid Investments & Cash' : (report.scope === 'total' ? 'Total Wealth incl. Real Estate & Unvested' : 'Liquid + Long-Term Pension');
        elTotalSub.textContent = `${report.positions.length} positions · ${scopeLabel}`;
      }
      if (elScore) elScore.textContent = `${report.metrics.balanceScore} / 100`;
      if (elScoreSub) elScoreSub.textContent = `${report.metrics.healthLabel} · Turnover: ${fmtMoney(report.metrics.totalTurnover)}`;
      if (elDrift) elDrift.textContent = `${report.metrics.maxDriftPct.toFixed(1)}%`;
      if (elDriftSub) elDriftSub.textContent = `Largest drift in ${report.metrics.maxDriftBucket}`;
      if (elConc) elConc.textContent = `${report.metrics.singleStockPct.toFixed(1)}% Single Stock`;
      if (elTerSub) elTerSub.textContent = `Weighted TER: ${report.metrics.weightedTER.toFixed(2)}% (~${fmtMoney(report.metrics.estimatedAnnualFeeCost)}/yr)`;

      // 2. Target Sum Badge & Normalize Button
      const sumBadge = document.getElementById('rebal-target-sum-badge');
      const btnNorm = document.getElementById('btn-rebal-normalize');
      const isSum100 = Math.abs(report.targetSumPct - 100) < 0.05;
      if (sumBadge) {
        sumBadge.textContent = `Target Total: ${report.targetSumPct.toFixed(0)}%`;
        sumBadge.style.color = isSum100 ? '#34d399' : '#f87171';
        sumBadge.style.borderColor = isSum100 ? 'rgba(52, 211, 153, 0.4)' : 'rgba(248, 113, 113, 0.5)';
      }
      if (btnNorm) {
        btnNorm.classList.toggle('hidden', isSum100);
      }

      // 3. Render SVG Comparison Chart
      const chartContainer = document.getElementById('chart-advisor-rebalance');
      if (chartContainer && Charts && typeof Charts.renderRebalanceComparisonChart === 'function') {
        Charts.renderRebalanceComparisonChart(chartContainer, report.buckets);
      }

      // 4. Render Target Allocation Sliders (avoid destroying active slider focus while dragging)
      const slidersContainer = document.getElementById('advisor-target-sliders');
      if (slidersContainer) {
        if (renderOpts.preserveFocusBucket) {
          // Update only the current/drift readout labels without replacing focused input DOM nodes
          report.buckets.forEach(b => {
            const driftSpan = slidersContainer.querySelector(`[data-slider-drift="${escapeCssAttr(b.id)}"]`);
            if (driftSpan) {
              const sign = b.driftPct > 0 ? '+' : '';
              driftSpan.textContent = `Now ${b.currentPct.toFixed(1)}% (${sign}${b.driftPct.toFixed(1)}%)`;
            }
          });
        } else {
          slidersContainer.innerHTML = report.buckets.map(b => {
            const sign = b.driftPct > 0 ? '+' : '';
            const driftClass = Math.abs(b.driftPct) <= report.driftThresholdPct ? 'text-success' : (b.driftPct > 0 ? 'text-danger' : 'text-primary');
            return `
              <div class="rebal-slider-row">
                <div class="rebal-slider-top">
                  <span class="rebal-slider-label">
                    <span class="rebal-dot" style="background: ${escapeHtml(b.color)};"></span>
                    ${escapeHtml(b.shortLabel)}
                  </span>
                  <div class="rebal-slider-values">
                    <span class="${driftClass} tabular-nums" data-slider-drift="${escapeHtml(b.id)}">Now ${b.currentPct.toFixed(1)}% (${sign}${b.driftPct.toFixed(1)}%)</span>
                    <input type="number" class="rebal-pct-input tabular-nums" data-bucket-id="${escapeHtml(b.id)}" min="0" max="100" step="1" value="${Math.round(b.targetPct)}" aria-label="${escapeHtml(b.label)} target percentage">
                    <span class="text-muted">%</span>
                  </div>
                </div>
                <input type="range" class="rebal-slider-input" data-bucket-id="${escapeHtml(b.id)}" min="0" max="100" step="1" value="${Math.round(b.targetPct)}" aria-label="${escapeHtml(b.label)} target slider">
              </div>
            `;
          }).join('');
        }
      }

      // 5. Render Executive Rebalancing Suggestions Playbook
      const playbookGrid = document.getElementById('rebalance-playbook-grid');
      if (playbookGrid) {
        playbookGrid.innerHTML = report.suggestions.map(s => {
          const sevClass = `severity-${s.severity || 'info'}`;
          const impactClass = s.severity === 'critical' ? 'text-danger' : (s.severity === 'warning' ? 'text-warning' : 'text-success');
          return `
            <div class="rebal-playbook-card ${sevClass}">
              <div class="rebal-playbook-meta">
                <span class="text-muted">${escapeHtml(s.category)}</span>
                <span class="badge-mini">${escapeHtml(s.actionTag)}</span>
              </div>
              <h3 class="rebal-playbook-title">${escapeHtml(s.title)}</h3>
              <div class="rebal-playbook-impact ${impactClass} tabular-nums">${escapeHtml(s.impactLabel)}</div>
              <p class="rebal-playbook-desc">${escapeHtml(s.description)}</p>
            </div>
          `;
        }).join('');
      }

      // 6. Render Mode A: Drift & Rebalance Table + Trade Steps
      const driftTbody = document.getElementById('rebalance-drift-tbody');
      if (driftTbody) {
        driftTbody.innerHTML = report.buckets.map(b => {
          const driftSign = b.driftPct > 0 ? '+' : '';
          const deltaSign = b.deltaAmount > 0 ? '+' : '';
          const badgeClass = b.action === 'BUY' ? 'rebal-action-buy' : (b.action === 'TRIM' ? 'rebal-action-trim' : 'rebal-action-hold');
          const driftTextClass = Math.abs(b.driftPct) <= report.driftThresholdPct ? 'text-success' : (b.driftPct > 0 ? 'text-danger' : 'text-primary');
          return `
            <tr>
              <td>
                <div style="display:flex;align-items:center;gap:0.5rem;">
                  <span class="rebal-dot" style="background:${escapeHtml(b.color)};"></span>
                  <div>
                    <div style="font-weight:600;color:var(--text-primary);">${escapeHtml(b.label)}</div>
                    <div class="text-muted" style="font-size:0.74rem;">${b.positionsCount} position${b.positionsCount === 1 ? '' : 's'}</div>
                  </div>
                </div>
              </td>
              <td class="tabular-nums" style="text-align:right;font-weight:600;">${escapeHtml(fmtMoney(b.currentValue))}</td>
              <td class="tabular-nums" style="text-align:right;">${b.currentPct.toFixed(1)}%</td>
              <td class="tabular-nums" style="text-align:right;font-weight:600;">${b.targetPct.toFixed(0)}%</td>
              <td class="tabular-nums ${driftTextClass}" style="text-align:right;font-weight:700;">${driftSign}${b.driftPct.toFixed(1)}%</td>
              <td><span class="rebal-action-badge ${badgeClass}">${escapeHtml(b.action)}</span></td>
              <td class="tabular-nums ${b.deltaAmount > 0 ? 'text-success' : (b.deltaAmount < 0 ? 'text-danger' : 'text-muted')}" style="text-align:right;font-weight:700;">
                ${b.action === 'HOLD' ? 'Within band' : `${deltaSign}${escapeHtml(fmtMoney(b.deltaAmount))}`}
              </td>
              <td style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(b.recommendedVehicle)}</td>
            </tr>
          `;
        }).join('');
      }

      const tradeStepsEl = document.getElementById('rebalance-trade-steps');
      if (tradeStepsEl) {
        if (report.tradePlan.length === 0) {
          tradeStepsEl.innerHTML = `<div class="rebal-trade-card"><div class="rebal-trade-title text-success">No Immediate Trades Required</div><p class="rebal-trade-rationale">Every asset class is within the &plusmn;${report.driftThresholdPct}% tolerance band.</p></div>`;
        } else {
          tradeStepsEl.innerHTML = report.tradePlan.map(t => {
            const isBuy = t.type === 'BUY';
            const badgeClass = isBuy ? 'rebal-action-buy' : (t.type === 'TRIM' ? 'rebal-action-trim' : 'rebal-action-hold');
            const amtClass = isBuy ? 'text-success' : (t.type === 'TRIM' ? 'text-danger' : 'text-warning');
            return `
              <div class="rebal-trade-card">
                <div class="rebal-trade-header">
                  <span class="rebal-trade-title">${escapeHtml(t.title)}</span>
                  <span class="rebal-action-badge ${badgeClass}">${escapeHtml(t.type.replace('_', ' '))}</span>
                </div>
                <div class="rebal-trade-amount ${amtClass} tabular-nums" style="margin-bottom:0.3rem;">
                  ${isBuy ? '+' : '-'}${escapeHtml(fmtMoney(t.amount))} &rarr; <span style="font-weight:500;color:var(--text-secondary);">${escapeHtml(t.toLabel)}</span>
                </div>
                <p class="rebal-trade-rationale">${escapeHtml(t.rationale)}</p>
                <p class="rebal-trade-tax"><strong>Tax &amp; Execution Note:</strong> ${escapeHtml(t.taxNote)}</p>
              </div>
            `;
          }).join('');
        }
      }

      // 7. Render Mode B: Tax-Free Cash-Flow DCA Routing
      const inputMonthly = document.getElementById('input-rebal-monthly');
      const inputLumpSum = document.getElementById('input-rebal-lumpsum');
      if (!renderOpts.skipCashflowInputSync) {
        if (inputMonthly) inputMonthly.value = Math.round(report.cashFlowPlan.monthlyContribution);
        if (inputLumpSum) inputLumpSum.value = Math.round(report.cashFlowPlan.lumpSumInjection);
      }

      const etaEl = document.getElementById('rebal-cashflow-eta');
      const deficitSubEl = document.getElementById('rebal-cashflow-deficit-sub');
      if (etaEl) {
        if (report.cashFlowPlan.totalUnderweightDeficit <= 0) {
          etaEl.textContent = '0 months (On Target)';
        } else if (report.cashFlowPlan.estimatedMonthsToBalance === null) {
          etaEl.textContent = 'Enter monthly flow';
        } else if (report.cashFlowPlan.estimatedMonthsToBalance === 0) {
          etaEl.textContent = 'Immediate (via lump sum)';
        } else {
          const yrs = (report.cashFlowPlan.estimatedMonthsToBalance / 12).toFixed(1);
          etaEl.textContent = `~${report.cashFlowPlan.estimatedMonthsToBalance} mo (${yrs} yrs)`;
        }
      }
      if (deficitSubEl) {
        deficitSubEl.textContent = `Total underweight gap: ${fmtMoney(report.cashFlowPlan.totalUnderweightDeficit)} (Active DCA: ${fmtMoney(report.metrics.activeMonthlyDCA)}/mo)`;
      }

      const cfTbody = document.getElementById('rebalance-cashflow-tbody');
      if (cfTbody) {
        if (report.cashFlowPlan.allocations.length === 0) {
          cfTbody.innerHTML = `<tr><td colspan="6" class="text-muted" style="text-align:center;padding:1.25rem;">No underweight asset classes detected. Continue regular target-weight DCA.</td></tr>`;
        } else {
          cfTbody.innerHTML = report.cashFlowPlan.allocations.map(a => `
            <tr>
              <td>
                <span class="rebal-dot" style="background:${escapeHtml(a.color)};margin-right:0.45rem;"></span>
                <strong>${escapeHtml(a.label)}</strong>
              </td>
              <td class="tabular-nums text-primary" style="text-align:right;font-weight:600;">+${escapeHtml(fmtMoney(a.deficitAmount))}</td>
              <td class="tabular-nums" style="text-align:right;font-weight:700;">${a.sharePct.toFixed(1)}%</td>
              <td class="tabular-nums text-success" style="text-align:right;font-weight:700;">${escapeHtml(fmtMoney(a.monthlyAmount))} / mo</td>
              <td class="tabular-nums" style="text-align:right;">${escapeHtml(fmtMoney(a.lumpSumAmount))}</td>
              <td style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(a.recommendedVehicle)}</td>
            </tr>
          `).join('');
        }
      }

      // 8. Render Underlying Holdings Mapping Table & Excluded Footnote
      const posCountEl = document.getElementById('rebal-positions-count');
      if (posCountEl) posCountEl.textContent = `${report.positions.length} position${report.positions.length === 1 ? '' : 's'}`;

      const posTbody = document.getElementById('rebalance-positions-tbody');
      if (posTbody) {
        if (report.positions.length === 0) {
          posTbody.innerHTML = `<tr><td colspan="7" class="text-muted" style="text-align:center;padding:1.25rem;">No positions found in this portfolio scope.</td></tr>`;
        } else {
          posTbody.innerHTML = report.positions.map(p => {
            const bMeta = Advisor.REBALANCE_BUCKETS && Advisor.REBALANCE_BUCKETS[p.bucketId];
            const dotColor = bMeta ? bMeta.color : '#0d9488';
            const vClass = `rebal-verdict-${p.verdictType || 'neutral'}`;
            return `
              <tr>
                <td>
                  <div style="font-weight:600;color:var(--text-primary);">${escapeHtml(p.name)}</div>
                  ${p.note ? `<div class="text-muted" style="font-size:0.73rem;">${escapeHtml(p.note)}</div>` : ''}
                </td>
                <td>${escapeHtml(p.platform)}</td>
                <td>
                  <span class="rebal-dot" style="background:${escapeHtml(dotColor)};margin-right:0.4rem;"></span>
                  ${escapeHtml(p.bucketLabel)}
                </td>
                <td class="tabular-nums" style="text-align:right;font-weight:600;">${escapeHtml(fmtMoney(p.value))}</td>
                <td class="tabular-nums" style="text-align:right;font-weight:600;">${p.weightPct.toFixed(1)}%</td>
                <td class="tabular-nums" style="text-align:right;">${(p.estimatedTER || 0).toFixed(2)}%</td>
                <td><span class="rebal-verdict-pill ${vClass}">${escapeHtml(p.verdict)}</span></td>
              </tr>
            `;
          }).join('');
        }
      }

      const excludedBox = document.getElementById('rebalance-excluded-box');
      if (excludedBox) {
        if (report.excludedPositions.length === 0) {
          excludedBox.classList.add('hidden');
        } else {
          excludedBox.classList.remove('hidden');
          const itemsHtml = report.excludedPositions.map(ex =>
            `<li><strong>${escapeHtml(ex.name)}</strong> (${escapeHtml(fmtMoney(ex.value))}): ${escapeHtml(ex.reason)}</li>`
          ).join('');
          excludedBox.innerHTML = `
            <div style="font-weight:700;margin-bottom:0.35rem;color:var(--text-primary);">Excluded from Current Scope (${report.excludedPositions.length}):</div>
            <ul style="margin:0;padding-left:1.25rem;display:flex;flex-direction:column;gap:0.2rem;">${itemsHtml}</ul>
          `;
        }
      }
    },

    setupEventListeners() {
      this.bindAdvisorControls();
      this.bindInvestmentAdvisorTab();
    }
  };

  // Export to namespace
  global.PFD.App = App;

  // Initialize on DOMContentLoaded
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => App.init());
    } else {
      App.init();
    }
  }

})(typeof window !== 'undefined' ? window : globalThis);
