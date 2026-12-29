# Personal Finance Dashboard

A **100% client-side, offline-first, zero-dependency** personal finance, net worth, budgeting, and investment advisor dashboard built with vanilla HTML, CSS, and JavaScript.

All financial data stays strictly in your browser's `localStorage` - no backend, no cloud sync, no third-party trackers, and no build step required.

![Personal Finance Dashboard — Net Worth Overview](docs/screenshots/dashboard-overview.png)
*All screenshots below are rendered using the synthetic sample dataset in `mock-data.json`.*

---

## Features

- **Net Worth & Multi-Currency Asset Ledger**
  - Track Liquid Cash, Non-Liquid Assets (pensions, unvested RSUs), Security Deposits, Real Estate (market value minus remaining mortgage = net equity), and Brokerage Portfolios (Main, Secondary, and custom accounts).
  - Supports multi-currency conversion with optional live ECB/Frankfurter FX rate refresh and manual override.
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

## Screenshots

### Monthly Cashflow, Recurring Budget & Smart Suggestions
![Monthly Cashflow and Recurring Budget](docs/screenshots/budget-cashflow.png)

### Investment Advisor & Portfolio Rebalancing
![Investment Advisor and Portfolio Rebalancing](docs/screenshots/advisor-rebalance.png)

### 10 / 20 / 30-Year Compound Growth Projections
![10, 20, and 30-Year Compound Growth Projections](docs/screenshots/projections.png)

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

## Privacy & Security

- All personal financial data is stored locally in your browser (`localStorage` key `pfd_public_state_v1`) and is never sent to any backend.
- Optional live FX rate or ticker price lookups only request public market rates (e.g., ECB/Frankfurter) without transmitting your portfolio or transaction data.

---

## Disclaimer

This software is provided for **informational and educational purposes only**. Nothing in this dashboard—including portfolio rebalancing suggestions, ETF references, compound growth projections, or country tax notes—constitutes licensed financial, investment, legal, or tax advice. Tax laws and fund details change over time; always verify figures independently and consult a qualified professional before making financial or tax decisions.

---

## License

MIT License — see [LICENSE](LICENSE) for details.
