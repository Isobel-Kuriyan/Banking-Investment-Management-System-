# TradeVault — Integrated Banking & Investment Management System
### DBMS Project G-108

A full-stack web application built on top of the `tradeplatformm` MySQL database.  
**Frontend:** React 18 · **Backend:** Python Flask · **DB:** MySQL 8.0+

---

## Project Structure

```
DBMS/
├── backend/
│   ├── app.py              # Flask REST API (all endpoints)
│   ├── requirements.txt    # Python dependencies
│   └── .env.example        # Environment variable template
└── frontend/
    ├── package.json
    ├── public/index.html
    └── src/
        ├── App.jsx          # Root component + routing
        ├── api.js           # All API calls (fetch wrappers)
        ├── theme.js         # Design tokens (colors, card, btn)
        ├── index.jsx
        ├── components/
        │   ├── Navbar.jsx
        │   ├── StatCard.jsx
        │   ├── Badge.jsx
        │   ├── Table.jsx
        │   ├── Modal.jsx
        │   └── InputField.jsx
        └── pages/
            ├── Home.jsx       # Landing page (8.Finance-style)
            ├── Dashboard.jsx  # Customer overview
            ├── Banking.jsx    # Accounts, deposit, withdraw, transfer
            ├── Stocks.jsx     # Market prices
            ├── Trading.jsx    # Place buy/sell orders
            ├── Portfolio.jsx  # Holdings, P&L, charts
            └── Watchlist.jsx  # Watchlist & price alerts
```

---

## Setup Instructions

### 1. Database
Run the provided SQL files against MySQL 8.0+:
```sql
-- In order:
-- 1. schema.sql   (CREATE DATABASE, tables, indexes)
-- 2. seed.sql     (INSERT sample data)
-- 3. triggers.sql (triggers, events, procedures)
```

### 2. Backend (Python Flask)

```bash
cd backend

# Copy and edit environment variables
cp .env.example .env # copy .env.example as .env
# cp->copy 

# Edit .env: set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME

# Install dependencies
pip install -r requirements.txt

# Run
python app.py
# → API running at http://localhost:5000
```

### 3. Frontend (React)

```bash
cd frontend

# Install dependencies
npm install

# Start dev server
npm start
# → App running at http://localhost:3000
```

Open **http://localhost:3000** in your browser.

---

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | DB connection check |
| GET | `/api/customers` | List all customers |
| GET | `/api/customers/:id` | Get customer |
| POST | `/api/customers` | Create customer |
| GET | `/api/customers/:id/dashboard` | Full dashboard data |
| GET | `/api/customers/:id/bank-accounts` | Bank accounts + balances |
| GET | `/api/bank-accounts/:id/transactions` | Transaction history |
| POST | `/api/bank-accounts/deposit` | Deposit funds |
| POST | `/api/bank-accounts/withdraw` | Withdraw funds |
| POST | `/api/bank-accounts/transfer` | Transfer between accounts |
| GET | `/api/stocks` | All stocks with latest prices |
| GET | `/api/stocks/:id` | Single stock |
| GET | `/api/customers/:id/investment-accounts` | Investment accounts |
| GET | `/api/investment-accounts/:id/holdings` | Portfolio holdings + P&L |
| GET | `/api/investment-accounts/:id/orders` | Order history |
| POST | `/api/orders` | Place order (triggers DB validation) |
| GET | `/api/customers/:id/watchlist` | Watchlist stocks |
| GET | `/api/customers/:id/alerts` | Active price alerts |
| POST | `/api/alerts` | Create price alert |
| GET | `/api/views/portfolio-valuation/:id` | Total portfolio P&L |
| GET | `/api/views/trade-summary/:id` | All trades |
| GET | `/api/views/daily-usage/:id` | Daily trading limits |
| GET | `/api/customers/:id/audit-log` | Audit trail |

---

## Features

- **Banking:** Deposit, withdraw, transfer between accounts. Overdraft blocked by DB trigger.
- **Trading:** Market and limit orders. DB triggers enforce KYC, balance, share ownership, risk limits, and account status.
- **Portfolio:** Holdings with avg buy price, current value, and unrealised P&L. Pie + bar charts.
- **Watchlist:** Customer stock watchlists with price alerts (ABOVE/BELOW conditions).
- **Dashboard:** Complete customer snapshot — balances, portfolio value, P&L, recent trades.
- **Audit Trail:** Every KYC change is auto-logged via DB trigger.

---

## DB Triggers Active

1. `trg_check_order_risk` — blocks orders exceeding risk profile limit
2. `trg_check_funds_before_order` — verifies bank/card funds before BUY
3. `trg_check_shares_before_sell` — verifies share ownership before SELL
4. `trg_update_portfolio_after_trade` — updates holdings after each trade
5. `trg_update_daily_limit_after_trade` — updates daily usage counters
6. `trg_update_balance_after_txn` — syncs account balance on every bank txn
7. `trg_check_balance_before_txn` — blocks overdrafts
8. `trg_audit_kyc_change` — auto-logs KYC status changes
9. `trg_check_account_status_before_order` — blocks orders on suspended accounts
10. `trg_check_stock_active_before_order` — blocks orders on delisted stocks
11. `trg_check_kyc_before_order` — blocks orders if KYC not verified
