# Personal Finance Dashboard

A **100% client-side, offline-first, zero-dependency** personal finance, net worth, budgeting, and investment advisor dashboard built with vanilla HTML, CSS, and JavaScript.

All financial data stays strictly in your browser's `localStorage` - no backend, no cloud sync, no third-party trackers, and no build step required.

---

## Features

- **Net Worth & Multi-Currency Asset Ledger**
  - Track Liquid Cash, Non-Liquid Assets (pensions, unvested RSUs), Security Deposits, Real Estate (market value minus remaining mortgage = net equity), and Brokerage Portfolios (Main, Secondary, and custom accounts).
  - Supports multi-currency conversion (`EUR`, `USD`, `CZK`, `GBP`, `GBp` pence reconciliation, `CHF`, `PLN`, and more) with optional live ECB/Frankfurter FX rate refresh and manual override.
- **Monthly Budget & Recurring Expense Tracker**
  - Categorizes Fixed, Variable, Investment, and Subscription commitments with configurable billing cadences (`monthly`, `quarterly`, `bi-annually`, `annually`).
  - Smart Suggestions engine detects paused "zombie" subscriptions still charging your card and unbudgeted recurring services.
- **Transaction Ledger & CSV Importer**
  - Drag-and-drop CSV import for bank statements (supports both standard international comma-delimited CSVs and Czech bank semicolon-delimited exports) and brokerage portfolio CSVs.
  - Automatic deduplication, internal transfer detection, and rule-based + learned auto-categorization.
- **Spending Habits & Financial Health Score**
  - Evaluates savings rate, emergency buffer coverage, and discretionary spending breakdown with a 0–100 financial health score.
- **Investment Advisor, Tax Optimization & Portfolio Rebalancing**
  - Offline ETF Knowledge Base (UCITS ETFs, TER comparison, tax treatment) with zero console errors when offline.
  - Rolling 3–6 month category baselines, spending spike alerts, merchant concentration analysis, and quantified savings models.
  - Interactive Portfolio Rebalancing across `Financial`, `Liquid Only`, and `Total Wealth` scopes with risk presets, custom target sliders, and tax-free Cash-Flow DCA routing.
  - 10 / 20 / 30-year compound growth projections with interactive SVG Area and Donut charts.
- **Dark & Light Themes** + full JSON Backup / Export / Import.

---

## Quick Start

1. **Open the dashboard**
   Simply open `index.html` directly in any modern browser (Chrome, Firefox, Safari, Edge).

2. **Start fresh or try with sample data**
   - By default, the dashboard starts completely empty (`js/seed-data.js`) and opens a quick setup wizard so you can configure currencies, upload a bank/brokerage CSV, or enter starting balances.
   - To try out the dashboard with synthetic data right away, click **Import JSON** in the header and load `mock-data.json`.

---

## Project Structure

```text
.
├── index.html                    # Main single-page application markup
├── css/
│   └── styles.css                # Dark & Light theme design system
├── js/
│   ├── seed-data.js              # Clean blank-slate starter state (zero personal data)
│   ├── models.js                 # Currency conversion, FX rates, Net Worth math
│   ├── parser.js                 # Bank & portfolio CSV parser, deduplication, auto-categorizer
│   ├── storage.js                # LocalStorage persistence, backup/restore, state events
│   ├── assets.js                 # Asset ledger, brokerage holdings, RSU valuation
│   ├── recurring.js              # Monthly budget, cadence evaluator, smart suggestions
│   ├── habits.js                 # Financial health scoring & spending analysis
│   ├── projections.js            # 10/20/30-year compound growth engine
│   ├── charts.js                 # Zero-dependency inline SVG Donut, Area & Rebalance charts
│   ├── advisor.js                # ETF KB, spending anomalies, tax optimizer & rebalancing engine
│   └── app.js                    # UI controller, modals, routing, and DOM bindings
├── mock-data.json                # Single synthetic sample dataset for testing the dashboard
└── .github/
    ├── workflows/ci.yml          # Automated syntax, JSON, and privacy guard workflow
    └── ISSUE_TEMPLATE/           # Bug report & feature request templates
```

---

## Verification

Requires **Node.js 20+** (zero `npm install` needed):

```bash
for f in js/*.js; do node --check "$f"; done
node -e "JSON.parse(require('fs').readFileSync('mock-data.json', 'utf8'))"
```

---

## Privacy & Security

- All data is stored locally in your browser (`localStorage` key `pfd_public_state_v1`).

---

## License

MIT License — see [LICENSE](LICENSE) for details.
