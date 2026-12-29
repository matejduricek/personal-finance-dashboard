/**
 * js/seed-data.js - Clean Starter Template (Zero Personal Data)
 * Part of Personal Finance Dashboard (PFD)
 *
 * Provides an empty, privacy-safe initial state so first-time users can
 * immediately import their own bank/broker CSVs, add assets, or restore
 * an existing dashboard JSON backup.
 */

(function(global) {
  'use strict';

  const SEED_DATA = {
    version: 3,
    lastUpdated: new Date().toISOString(),
    exchangeRates: {
      EUR: 25.0,
      USD: 23.0,
      GBP: 29.5,
      GBp: 0.295,
      CZK: 1,
      CZK_EUR: 25.0,
      CZK_USD: 23.0,
      CZK_GBP: 29.5,
      lastUpdated: new Date().toISOString().slice(0, 10),
      source: 'Default Baseline'
    },
    settings: {
      currency: 'EUR',
      mainCurrency: 'EUR',
      secondaryCurrency: 'USD',
      taxResidence: 'GLOBAL',
      theme: 'dark',
      onboardingCompleted: false,
      rates: {
        CZK_EUR: 25.0,
        CZK_USD: 23.0,
        CZK_GBP: 29.5,
        EUR: 25.0,
        USD: 23.0,
        GBP: 29.5,
        GBp: 0.295
      },
      projections: {
        annualReturnRate: 0.07,
        monthlyContributionOverride: null,
        horizonYears: 30,
        accountView: 'total'
      },
      dismissedSuggestionIds: []
    },
    budgetBaseline: {
      takeHomePay: 0,
      emergencyBufferMin: 0,
      emergencyBufferMax: 0
    },
    incomeSources: [],
    recurring: [],
    assets: {
      liquid: [],
      nonLiquid: [],
      deposits: [],
      realEstate: [],
      ibkr: {
        main: []
      },
      portfolioMeta: {
        main: {
          key: 'main',
          label: 'Main Portfolio',
          portfolioType: 'Brokerage'
        }
      }
    },
    ibkrHoldings: {
      main: []
    },
    transactions: [],
    advisorFeedback: {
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
    }
  };

  global.PFD = global.PFD || {};
  global.PFD.SEED = SEED_DATA;
  global.PFD_SEED = SEED_DATA;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SEED_DATA;
  }
})(typeof window !== 'undefined' ? window : globalThis);
