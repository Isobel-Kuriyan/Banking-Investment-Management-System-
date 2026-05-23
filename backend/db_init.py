"""
db_init.py — Database bootstrapper for TradeVault
Runs once on application startup.
  • Creates the database and all tables (IF NOT EXISTS — safe to re-run)
  • Seeds reference data (INSERT IGNORE — idempotent)
  • Creates / replaces all 5 views, 11 triggers, settle_now procedure
"""

import mysql.connector
import os, logging, time
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

log = logging.getLogger(__name__)

# ── connection config (without a specific database) ───────────────────────────
def _base_cfg():
    return {
        "host":     os.getenv("DB_HOST",     "localhost"),
        "port":     int(os.getenv("DB_PORT", 3306)),
        "user":     os.getenv("DB_USER",     "root"),
        "password": os.getenv("DB_PASSWORD", "yourpassword"),
        "autocommit": True,
    }

DB_NAME = os.getenv("DB_NAME", "tradeplatformm")

# ══════════════════════════════════════════════════════════════════════════════
#  TABLE DDL  (created in dependency order, FK checks disabled for safety)
# ══════════════════════════════════════════════════════════════════════════════

TABLES = [
("currency", """
CREATE TABLE IF NOT EXISTS currency (
    currency_code VARCHAR(10)  NOT NULL,
    name          VARCHAR(100) NOT NULL,
    symbol        VARCHAR(10)  NOT NULL,
    PRIMARY KEY (currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("stock", """
CREATE TABLE IF NOT EXISTS stock (
    stock_id     INT          NOT NULL AUTO_INCREMENT,
    ticker       VARCHAR(20)  NOT NULL,
    company_name VARCHAR(255) NOT NULL,
    exchange     VARCHAR(100) NULL,
    is_active    TINYINT(1)   NOT NULL DEFAULT 1,
    PRIMARY KEY (stock_id),
    UNIQUE KEY uq_stock_ticker (ticker)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("branch", """
CREATE TABLE IF NOT EXISTS branch (
    branch_id INT          NOT NULL AUTO_INCREMENT,
    fbs       VARCHAR(100) NULL,
    city      VARCHAR(100) NULL,
    PRIMARY KEY (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("admin_role", """
CREATE TABLE IF NOT EXISTS admin_role (
    role_id   INT          NOT NULL AUTO_INCREMENT,
    role_name VARCHAR(100) NOT NULL,
    PRIMARY KEY (role_id),
    UNIQUE KEY uq_role_name (role_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("customer", """
CREATE TABLE IF NOT EXISTS customer (
    customer_id INT          NOT NULL AUTO_INCREMENT,
    name        VARCHAR(255) NOT NULL,
    email       VARCHAR(255) NOT NULL,
    phone       VARCHAR(50)  NULL,
    password_hash VARCHAR(255) NULL,
    kyc_status  ENUM('PENDING','VERIFIED','REJECTED') NOT NULL DEFAULT 'PENDING',
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (customer_id),
    UNIQUE KEY uq_customer_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("customer_identity", """
CREATE TABLE IF NOT EXISTS customer_identity (
    customer_id INT         NOT NULL,
    doc_type    ENUM('AADHAR','PAN','PASSPORT','DRIVING_LICENCE','VOTER_ID') NOT NULL,
    doc_number  VARCHAR(50) NOT NULL,
    verified    TINYINT(1)  NOT NULL DEFAULT 0,
    expiry_date DATE        NULL,
    created_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (customer_id, doc_type),
    UNIQUE KEY uq_doc_number (doc_number),
    CONSTRAINT fk_cust_identity_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("admin", """
CREATE TABLE IF NOT EXISTS admin (
    admin_id            INT          NOT NULL AUTO_INCREMENT,
    event               VARCHAR(255) NULL,
    email               VARCHAR(255) NOT NULL,
    password_hash       VARCHAR(255) NOT NULL,
    status              ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
    role_id             INT          NULL,
    created_by_admin_id INT          NULL,
    PRIMARY KEY (admin_id),
    UNIQUE KEY uq_admin_email (email),
    CONSTRAINT fk_admin_role FOREIGN KEY (role_id) REFERENCES admin_role(role_id),
    CONSTRAINT fk_admin_self FOREIGN KEY (created_by_admin_id) REFERENCES admin(admin_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("auth_session", """
CREATE TABLE IF NOT EXISTS auth_session (
    session_id   INT           NOT NULL AUTO_INCREMENT,
    token        VARCHAR(128)  NOT NULL,
    customer_id  INT           NULL,
    admin_id     INT           NULL,
    name         VARCHAR(255)  NOT NULL,
    email        VARCHAR(255)  NOT NULL,
    role         VARCHAR(100)  NOT NULL,
    kyc_status   VARCHAR(50)   NULL,
    is_active    TINYINT(1)    NOT NULL DEFAULT 1,
    created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at   DATETIME      NOT NULL,
    PRIMARY KEY (session_id),
    UNIQUE KEY uq_auth_session_token (token),
    CONSTRAINT fk_auth_session_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id),
    CONSTRAINT fk_auth_session_admin    FOREIGN KEY (admin_id)    REFERENCES admin(admin_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("investment_account", """
CREATE TABLE IF NOT EXISTS investment_account (
    investment_account_id INT          NOT NULL AUTO_INCREMENT,
    customer_id           INT          NOT NULL,
    broker_number         VARCHAR(100) NULL,
    status                ENUM('ACTIVE','SUSPENDED','CLOSED') NOT NULL DEFAULT 'ACTIVE',
    opened_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (investment_account_id),
    CONSTRAINT fk_inv_acct_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("bank_account", """
CREATE TABLE IF NOT EXISTS bank_account (
    bank_account_id INT          NOT NULL AUTO_INCREMENT,
    customer_id     INT          NOT NULL,
    branch_id       INT          NULL,
    account_number  VARCHAR(100) NOT NULL,
    account_type    ENUM('SAVINGS','CURRENT','MARGIN') NOT NULL,
    status          VARCHAR(50)  NOT NULL DEFAULT 'ACTIVE',
    opened_id       INT          NULL,
    PRIMARY KEY (bank_account_id),
    UNIQUE KEY uq_bank_account_number (account_number),
    CONSTRAINT fk_bank_acct_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id),
    CONSTRAINT fk_bank_acct_branch   FOREIGN KEY (branch_id)   REFERENCES branch(branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("account_balance", """
CREATE TABLE IF NOT EXISTS account_balance (
    bank_account_id   INT           NOT NULL,
    currency_code     VARCHAR(10)   NOT NULL,
    txn_total_balance DECIMAL(18,4) NOT NULL DEFAULT 0,
    available_balance DECIMAL(18,4) NOT NULL DEFAULT 0,
    blocked_balance   DECIMAL(18,4) NOT NULL DEFAULT 0,
    last_updated      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (bank_account_id, currency_code),
    CONSTRAINT chk_available_balance CHECK (available_balance >= 0),
    CONSTRAINT chk_blocked_balance   CHECK (blocked_balance >= 0),
    CONSTRAINT fk_acct_balance_account  FOREIGN KEY (bank_account_id) REFERENCES bank_account(bank_account_id),
    CONSTRAINT fk_acct_balance_currency FOREIGN KEY (currency_code)   REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("bank_txn", """
CREATE TABLE IF NOT EXISTS bank_txn (
    bank_txn_id             INT           NOT NULL AUTO_INCREMENT,
    bank_account_id         INT           NOT NULL,
    txn_type                ENUM('DEBIT','CREDIT','TRANSFER') NOT NULL,
    direction               ENUM('IN','OUT') NOT NULL,
    amount                  DECIMAL(18,4) NOT NULL,
    currency_code           VARCHAR(10)   NOT NULL,
    txn_time                DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    description             TEXT          NULL,
    reference_type          VARCHAR(100)  NULL,
    reference_id            INT           NULL,
    counterparty_account_id INT           NULL,
    PRIMARY KEY (bank_txn_id),
    CONSTRAINT chk_bank_txn_amount      CHECK (amount > 0),
    CONSTRAINT fk_bank_txn_account      FOREIGN KEY (bank_account_id)         REFERENCES bank_account(bank_account_id),
    CONSTRAINT fk_bank_txn_currency     FOREIGN KEY (currency_code)            REFERENCES currency(currency_code),
    CONSTRAINT fk_bank_txn_counterparty FOREIGN KEY (counterparty_account_id)  REFERENCES bank_account(bank_account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("portfolio_holding", """
CREATE TABLE IF NOT EXISTS portfolio_holding (
    holding_id            INT           NOT NULL AUTO_INCREMENT,
    investment_account_id INT           NOT NULL,
    stock_id              INT           NOT NULL,
    quantity              DECIMAL(18,6) NOT NULL DEFAULT 0,
    blocked_quantity      DECIMAL(18,6) NOT NULL DEFAULT 0,
    avg_buy_price         DECIMAL(18,6) NULL,
    last_updated          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (holding_id),
    UNIQUE KEY uq_holding_acct_stock (investment_account_id, stock_id),
    CONSTRAINT chk_holding_quantity         CHECK (quantity >= 0),
    CONSTRAINT chk_holding_blocked_quantity CHECK (blocked_quantity >= 0),
    CONSTRAINT fk_holding_inv_acct FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id),
    CONSTRAINT fk_holding_stock    FOREIGN KEY (stock_id)              REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("stock_price", """
CREATE TABLE IF NOT EXISTS stock_price (
    price_id      INT           NOT NULL AUTO_INCREMENT,
    stock_id      INT           NOT NULL,
    price         DECIMAL(18,6) NOT NULL,
    currency_code VARCHAR(10)   NOT NULL,
    as_of_time    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (price_id),
    CONSTRAINT chk_stock_price         CHECK (price > 0),
    CONSTRAINT fk_stock_price_stock    FOREIGN KEY (stock_id)     REFERENCES stock(stock_id),
    CONSTRAINT fk_stock_price_currency FOREIGN KEY (currency_code) REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("stock_inventory", """
CREATE TABLE IF NOT EXISTS stock_inventory (
    stock_id          INT           NOT NULL,
    total_shares      DECIMAL(18,6) NOT NULL,
    available_shares  DECIMAL(18,6) NOT NULL,
    last_updated      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (stock_id),
    CONSTRAINT chk_stock_inventory_total     CHECK (total_shares >= 0),
    CONSTRAINT chk_stock_inventory_available CHECK (available_shares >= 0),
    CONSTRAINT fk_stock_inventory_stock FOREIGN KEY (stock_id) REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("watchlist", """
CREATE TABLE IF NOT EXISTS watchlist (
    watchlist_id    INT          NOT NULL AUTO_INCREMENT,
    watchlist_bl_id INT          NULL,
    customer_id     INT          NOT NULL,
    company_id_code VARCHAR(100) NULL,
    PRIMARY KEY (watchlist_id),
    CONSTRAINT fk_watchlist_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("watchlist_item", """
CREATE TABLE IF NOT EXISTS watchlist_item (
    item_id      INT NOT NULL AUTO_INCREMENT,
    watchlist_id INT NOT NULL,
    stock_id     INT NOT NULL,
    PRIMARY KEY (item_id),
    UNIQUE KEY uq_watchlist_item (watchlist_id, stock_id),
    CONSTRAINT fk_wl_item_watchlist FOREIGN KEY (watchlist_id) REFERENCES watchlist(watchlist_id),
    CONSTRAINT fk_wl_item_stock     FOREIGN KEY (stock_id)     REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("risk_profile", """
CREATE TABLE IF NOT EXISTS risk_profile (
    risk_profile_id INT           NOT NULL AUTO_INCREMENT,
    customer_id     INT           NOT NULL,
    profile_name    VARCHAR(100)  NULL,
    max_order_value DECIMAL(18,4) NULL,
    created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (risk_profile_id),
    CONSTRAINT fk_risk_profile_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("daily_limit_usage", """
CREATE TABLE IF NOT EXISTS daily_limit_usage (
    usage_id           INT           NOT NULL AUTO_INCREMENT,
    customer_id        INT           NOT NULL,
    usage_date         DATE          NOT NULL,
    trades_count       INT           NOT NULL DEFAULT 0,
    trades_value       DECIMAL(18,4) NOT NULL DEFAULT 0,
    gross_traded_value DECIMAL(18,4) NOT NULL DEFAULT 0,
    risk_level         DECIMAL(5,2)  NULL,
    PRIMARY KEY (usage_id),
    UNIQUE KEY uq_daily_limit (customer_id, usage_date),
    CONSTRAINT chk_daily_trades_count CHECK (trades_count >= 0),
    CONSTRAINT fk_daily_limit_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("admin_role_map", """
CREATE TABLE IF NOT EXISTS admin_role_map (
    map_id      INT         NOT NULL AUTO_INCREMENT,
    admin_id    INT         NOT NULL,
    entity_type VARCHAR(50) NULL,
    entity_id   INT         NULL,
    PRIMARY KEY (map_id),
    CONSTRAINT fk_admin_role_map_admin FOREIGN KEY (admin_id) REFERENCES admin(admin_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("audit_log", """
CREATE TABLE IF NOT EXISTS audit_log (
    audit_id    INT           NOT NULL AUTO_INCREMENT,
    customer_id INT           NULL,
    stock_id    INT           NULL,
    action      VARCHAR(100)  NOT NULL,
    entity_type VARCHAR(100)  NULL,
    entity_id   INT           NULL,
    role_value  VARCHAR(100)  NULL,
    role_nature VARCHAR(100)  NULL,
    new_value   TEXT          NULL,
    max_value   DECIMAL(18,4) NULL,
    source_time DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (audit_id),
    CONSTRAINT fk_audit_log_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id),
    CONSTRAINT fk_audit_log_stock    FOREIGN KEY (stock_id)    REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("price_alert", """
CREATE TABLE IF NOT EXISTS price_alert (
    alert_id      INT           NOT NULL AUTO_INCREMENT,
    customer_id   INT           NOT NULL,
    stock_id      INT           NOT NULL,
    `condition`   ENUM('ABOVE','BELOW') NOT NULL,
    seed_time     DATETIME      NULL,
    trigger_price DECIMAL(18,6) NOT NULL,
    is_active     TINYINT(1)    NOT NULL DEFAULT 1,
    created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (alert_id),
    CONSTRAINT chk_trigger_price       CHECK (trigger_price > 0),
    CONSTRAINT fk_price_alert_customer FOREIGN KEY (customer_id) REFERENCES customer(customer_id),
    CONSTRAINT fk_price_alert_stock    FOREIGN KEY (stock_id)    REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("card", """
CREATE TABLE IF NOT EXISTS card (
    card_id        INT          NOT NULL AUTO_INCREMENT,
    customer_id    INT          NOT NULL,
    card_type      ENUM('DEBIT','CREDIT','PREPAID') NOT NULL,
    currency_code  VARCHAR(10)  NOT NULL,
    description    TEXT         NULL,
    issued_at      DATETIME     NULL,
    issued_by      INT          NULL,
    effective_from DATE         NULL,
    expiry_date    DATE         NULL,
    status         ENUM('ACTIVE','BLOCKED','EXPIRED','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
    PRIMARY KEY (card_id),
    CONSTRAINT chk_card_expiry   CHECK (expiry_date IS NULL OR expiry_date > effective_from),
    CONSTRAINT fk_card_customer  FOREIGN KEY (customer_id)   REFERENCES customer(customer_id),
    CONSTRAINT fk_card_issued_by FOREIGN KEY (issued_by)     REFERENCES admin(admin_id),
    CONSTRAINT fk_card_currency  FOREIGN KEY (currency_code) REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("card_limit", """
CREATE TABLE IF NOT EXISTS card_limit (
    card_limit_id INT           NOT NULL AUTO_INCREMENT,
    card_id       INT           NOT NULL,
    direction     ENUM('IN','OUT') NOT NULL,
    float_amount  DECIMAL(18,4) NOT NULL,
    maximum       DECIMAL(18,4) NOT NULL,
    txn_time      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (card_limit_id),
    CONSTRAINT chk_card_limit_float   CHECK (float_amount >= 0),
    CONSTRAINT chk_card_limit_maximum CHECK (maximum >= 0),
    CONSTRAINT fk_card_limit_card FOREIGN KEY (card_id) REFERENCES card(card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("fx_policy", """
CREATE TABLE IF NOT EXISTS fx_policy (
    fx_policy_id      INT           NOT NULL AUTO_INCREMENT,
    card_id           INT           NOT NULL,
    direction         ENUM('IN','OUT') NOT NULL,
    fx_markup_percent DECIMAL(10,6) NOT NULL DEFAULT 0,
    fx_max_time       DATETIME      NULL,
    class_source      VARCHAR(100)  NULL,
    PRIMARY KEY (fx_policy_id),
    CONSTRAINT chk_fx_markup     CHECK (fx_markup_percent >= 0),
    CONSTRAINT fk_fx_policy_card FOREIGN KEY (card_id) REFERENCES card(card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("orders", """
CREATE TABLE IF NOT EXISTS orders (
    order_id              INT           NOT NULL AUTO_INCREMENT,
    order_ref_id          VARCHAR(100)  NULL,
    investment_account_id INT           NOT NULL,
    stock_id              INT           NOT NULL,
    order_type            ENUM('MARKET','LIMIT','STOP','STOP_LIMIT') NOT NULL,
    quantity              DECIMAL(18,6) NOT NULL,
    limit_price           DECIMAL(18,6) NULL,
    trigger_price         DECIMAL(18,6) NULL,
    side                  ENUM('BUY','SELL') NOT NULL,
    currency_code         VARCHAR(10)   NOT NULL,
    payment_method        ENUM('BANK','CARD') NOT NULL DEFAULT 'BANK',
    card_id               INT           NULL,
    reserved_amount       DECIMAL(18,4) NULL,
    reserved_shares       DECIMAL(18,6) NULL,
    status                ENUM('PENDING','OPEN','PARTIAL','FILLED','CANCELLED','REJECTED') NOT NULL DEFAULT 'PENDING',
    cancelled_at          DATETIME      NULL,
    created_at            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (order_id),
    UNIQUE KEY uq_order_ref_id (order_ref_id),
    CONSTRAINT chk_order_quantity CHECK (quantity > 0),
    CONSTRAINT fk_orders_inv_acct FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id),
    CONSTRAINT fk_orders_stock    FOREIGN KEY (stock_id)              REFERENCES stock(stock_id),
    CONSTRAINT fk_orders_currency FOREIGN KEY (currency_code)         REFERENCES currency(currency_code),
    CONSTRAINT fk_orders_card     FOREIGN KEY (card_id)               REFERENCES card(card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("order_fill", """
CREATE TABLE IF NOT EXISTS order_fill (
    fill_id       INT           NOT NULL AUTO_INCREMENT,
    order_id      INT           NOT NULL,
    filled_qty    DECIMAL(18,6) NOT NULL,
    fill_price    DECIMAL(18,6) NOT NULL,
    currency_code VARCHAR(10)   NOT NULL,
    fill_time     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (fill_id),
    CONSTRAINT chk_fill_qty           CHECK (filled_qty > 0),
    CONSTRAINT chk_fill_price         CHECK (fill_price > 0),
    CONSTRAINT fk_order_fill_order    FOREIGN KEY (order_id)     REFERENCES orders(order_id),
    CONSTRAINT fk_order_fill_currency FOREIGN KEY (currency_code) REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("trade", """
CREATE TABLE IF NOT EXISTS trade (
    trade_id      INT           NOT NULL AUTO_INCREMENT,
    fill_id       INT           NOT NULL,
    order_id      INT           NOT NULL,
    stock_id      INT           NOT NULL,
    side          ENUM('BUY','SELL') NOT NULL,
    quantity      DECIMAL(18,6) NOT NULL,
    price         DECIMAL(18,6) NOT NULL,
    currency_code VARCHAR(10)   NOT NULL,
    gross_value   DECIMAL(18,4) NOT NULL,
    trade_time    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (trade_id),
    CONSTRAINT chk_trade_quantity CHECK (quantity > 0),
    CONSTRAINT chk_trade_price    CHECK (price > 0),
    CONSTRAINT fk_trade_fill      FOREIGN KEY (fill_id)      REFERENCES order_fill(fill_id),
    CONSTRAINT fk_trade_order     FOREIGN KEY (order_id)     REFERENCES orders(order_id),
    CONSTRAINT fk_trade_stock     FOREIGN KEY (stock_id)     REFERENCES stock(stock_id),
    CONSTRAINT fk_trade_currency  FOREIGN KEY (currency_code) REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("trade_charge", """
CREATE TABLE IF NOT EXISTS trade_charge (
    trade_charge_id INT           NOT NULL AUTO_INCREMENT,
    trade_id        INT           NOT NULL,
    fee_rule_id     INT           NULL,
    fee_rule_bl     INT           NULL,
    available_limit DECIMAL(18,4) NULL,
    free_type       VARCHAR(100)  NULL,
    free_lock_bl    DECIMAL(18,4) NULL,
    amount          DECIMAL(18,4) NOT NULL,
    PRIMARY KEY (trade_charge_id),
    CONSTRAINT chk_charge_amount     CHECK (amount >= 0),
    CONSTRAINT fk_trade_charge_trade FOREIGN KEY (trade_id) REFERENCES trade(trade_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("settlement", """
CREATE TABLE IF NOT EXISTS settlement (
    settlement_id         INT          NOT NULL AUTO_INCREMENT,
    payment_id            INT          NULL,
    trade_id              INT          NOT NULL,
    investment_account_id INT          NOT NULL,
    card_id               INT          NULL,
    currency_code         VARCHAR(10)  NOT NULL,
    scheduled_date        DATE         NULL,
    settled_at            DATETIME     NULL,
    status                ENUM('PENDING','SETTLED','FAILED') NOT NULL DEFAULT 'PENDING',
    payment_method        VARCHAR(100) NULL,
    PRIMARY KEY (settlement_id),
    CONSTRAINT fk_settlement_trade    FOREIGN KEY (trade_id)              REFERENCES trade(trade_id),
    CONSTRAINT fk_settlement_inv_acct FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id),
    CONSTRAINT fk_settlement_currency FOREIGN KEY (currency_code)         REFERENCES currency(currency_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("trade_payment", """
CREATE TABLE IF NOT EXISTS trade_payment (
    payment_id     INT          NOT NULL AUTO_INCREMENT,
    order_id       INT          NOT NULL,
    trade_id       INT          NOT NULL,
    buy_trade_id   INT          NULL,
    sell_trade_id  INT          NULL,
    status         ENUM('PENDING','COMPLETED','FAILED') NOT NULL DEFAULT 'PENDING',
    payment_method VARCHAR(100) NULL,
    PRIMARY KEY (payment_id),
    CONSTRAINT fk_trade_payment_order      FOREIGN KEY (order_id)      REFERENCES orders(order_id),
    CONSTRAINT fk_trade_payment_trade      FOREIGN KEY (trade_id)      REFERENCES trade(trade_id),
    CONSTRAINT fk_trade_payment_buy_trade  FOREIGN KEY (buy_trade_id)  REFERENCES trade(trade_id),
    CONSTRAINT fk_trade_payment_sell_trade FOREIGN KEY (sell_trade_id) REFERENCES trade(trade_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("holding_lot", """
CREATE TABLE IF NOT EXISTS holding_lot (
    lot_id                INT  NOT NULL AUTO_INCREMENT,
    settlement_id         INT  NOT NULL,
    investment_account_id INT  NOT NULL,
    stock_id              INT  NOT NULL,
    status                ENUM('OPEN','CLOSED','PARTIAL') NOT NULL DEFAULT 'OPEN',
    PRIMARY KEY (lot_id),
    CONSTRAINT fk_holding_lot_settlement FOREIGN KEY (settlement_id)         REFERENCES settlement(settlement_id),
    CONSTRAINT fk_holding_lot_inv_acct   FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id),
    CONSTRAINT fk_holding_lot_stock      FOREIGN KEY (stock_id)              REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("fee_rule", """
CREATE TABLE IF NOT EXISTS fee_rule (
    fee_rule_id           INT           NOT NULL AUTO_INCREMENT,
    investment_account_id INT           NOT NULL,
    fee_type              VARCHAR(100)  NOT NULL,
    rate                  DECIMAL(10,6) NOT NULL,
    min_fee               DECIMAL(18,4) NULL,
    max_fee               DECIMAL(18,4) NULL,
    effective_from        DATE          NOT NULL,
    effective_to          DATE          NULL,
    is_active             TINYINT(1)    NOT NULL DEFAULT 1,
    PRIMARY KEY (fee_rule_id),
    CONSTRAINT chk_fee_rule_rate    CHECK (rate >= 0),
    CONSTRAINT chk_fee_rule_max_fee CHECK (max_fee IS NULL OR max_fee >= min_fee),
    CONSTRAINT fk_fee_rule_inv_acct FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("corporate_action", """
CREATE TABLE IF NOT EXISTS corporate_action (
    action_id             INT           NOT NULL AUTO_INCREMENT,
    investment_account_id INT           NOT NULL,
    stock_id              INT           NOT NULL,
    action_type           VARCHAR(100)  NOT NULL,
    ex_allot              DECIMAL(18,6) NULL,
    record_date           DATE          NULL,
    pay_date              DATE          NULL,
    dividend_per_share    DECIMAL(18,6) NULL,
    ratio                 DECIMAL(18,6) NULL,
    last_updated          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (action_id),
    CONSTRAINT fk_corp_action_inv_acct FOREIGN KEY (investment_account_id) REFERENCES investment_account(investment_account_id),
    CONSTRAINT fk_corp_action_stock    FOREIGN KEY (stock_id)              REFERENCES stock(stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),

("credit_card_details", """
CREATE TABLE IF NOT EXISTS credit_card_details (
    credit_card_id  INT           NOT NULL AUTO_INCREMENT,
    card_id         INT           NOT NULL,
    trade_id        INT           NOT NULL,
    fee_rule_bl     INT           NULL,
    available_limit DECIMAL(18,4) NOT NULL,
    free_type_bl    DECIMAL(18,4) NULL,
    free_lock_type  VARCHAR(100)  NULL,
    used_amount     DECIMAL(18,4) NOT NULL DEFAULT 0,
    PRIMARY KEY (credit_card_id),
    CONSTRAINT chk_cc_available_limit CHECK (available_limit >= 0),
    CONSTRAINT chk_cc_used_amount     CHECK (used_amount >= 0),
    CONSTRAINT fk_cc_details_card     FOREIGN KEY (card_id)  REFERENCES card(card_id),
    CONSTRAINT fk_cc_details_trade    FOREIGN KEY (trade_id) REFERENCES trade(trade_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"""),
]

INDEXES = [
    "CREATE INDEX IF NOT EXISTS idx_customer_kyc           ON customer(kyc_status)",
    "CREATE INDEX IF NOT EXISTS idx_stock_exchange         ON stock(exchange)",
    "CREATE INDEX IF NOT EXISTS idx_stock_price_stock_time ON stock_price(stock_id, as_of_time)",
    "CREATE INDEX IF NOT EXISTS idx_stock_inventory_avail  ON stock_inventory(available_shares)",
    "CREATE INDEX IF NOT EXISTS idx_auth_session_token     ON auth_session(token, is_active, expires_at)",
    "CREATE INDEX IF NOT EXISTS idx_orders_status          ON orders(status)",
    "CREATE INDEX IF NOT EXISTS idx_orders_created         ON orders(created_at)",
    "CREATE INDEX IF NOT EXISTS idx_trade_time             ON trade(trade_time)",
    "CREATE INDEX IF NOT EXISTS idx_bank_txn_time          ON bank_txn(txn_time)",
    "CREATE INDEX IF NOT EXISTS idx_settlement_status      ON settlement(status)",
    "CREATE INDEX IF NOT EXISTS idx_settlement_scheduled   ON settlement(scheduled_date)",
    "CREATE INDEX IF NOT EXISTS idx_price_alert_stock      ON price_alert(stock_id, is_active)",
]

# ══════════════════════════════════════════════════════════════════════════════
#  VIEWS  (CREATE OR REPLACE — safe to re-run)
# ══════════════════════════════════════════════════════════════════════════════

VIEWS = [
("v_account_summary","""
CREATE OR REPLACE VIEW v_account_summary AS
SELECT
    c.customer_id, c.name, c.email, c.phone, c.kyc_status,
    ba.bank_account_id, ba.account_number, ba.account_type,
    ba.status AS account_status,
    COALESCE(ab.available_balance, 0) AS available_balance,
    COALESCE(ab.blocked_balance,   0) AS blocked_balance,
    COALESCE(ab.txn_total_balance, 0) AS total_balance,
    COALESCE(ab.currency_code, 'USD') AS currency_code,
    br.city AS branch_city
FROM customer c
LEFT JOIN bank_account ba ON c.customer_id = ba.customer_id
LEFT JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
LEFT JOIN branch br ON ba.branch_id = br.branch_id"""),

("v_transaction_history","""
CREATE OR REPLACE VIEW v_transaction_history AS
SELECT
    bt.bank_txn_id, bt.txn_type, bt.direction,
    bt.amount, bt.currency_code,
    bt.txn_time, bt.description, bt.reference_type,
    ba.account_number, ba.account_type,
    c.customer_id, c.name AS customer_name
FROM bank_txn bt
JOIN bank_account ba ON bt.bank_account_id = ba.bank_account_id
JOIN customer c ON ba.customer_id = c.customer_id
ORDER BY bt.txn_time DESC"""),

("v_portfolio","""
CREATE OR REPLACE VIEW v_portfolio AS
SELECT
    c.customer_id, c.name AS customer_name,
    ia.investment_account_id, ia.broker_number,
    s.stock_id, s.ticker, s.company_name, s.exchange,
    ph.quantity, ph.blocked_quantity,
    ph.avg_buy_price,
    ph.last_updated
FROM portfolio_holding ph
JOIN investment_account ia ON ph.investment_account_id = ia.investment_account_id
JOIN customer c ON ia.customer_id = c.customer_id
JOIN stock s ON ph.stock_id = s.stock_id
WHERE ph.quantity > 0"""),

("v_portfolio_valuation","""
CREATE OR REPLACE VIEW v_portfolio_valuation AS
SELECT
    c.customer_id, c.name AS customer_name,
    ia.investment_account_id,
    s.ticker, s.company_name,
    ph.quantity, ph.avg_buy_price,
    sp_latest.price AS current_price,
    ROUND(ph.quantity * ph.avg_buy_price, 4)             AS cost_basis,
    ROUND(ph.quantity * sp_latest.price, 4)              AS market_value,
    ROUND(ph.quantity * (sp_latest.price - ph.avg_buy_price), 4) AS unrealised_pnl,
    ROUND((sp_latest.price - ph.avg_buy_price) / ph.avg_buy_price * 100, 2) AS pnl_pct
FROM portfolio_holding ph
JOIN investment_account ia ON ph.investment_account_id = ia.investment_account_id
JOIN customer c ON ia.customer_id = c.customer_id
JOIN stock s ON ph.stock_id = s.stock_id
JOIN (
    SELECT sp1.stock_id, sp1.price, sp1.currency_code
    FROM stock_price sp1
    WHERE sp1.as_of_time = (
        SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id
    )
) sp_latest ON ph.stock_id = sp_latest.stock_id
WHERE ph.quantity > 0"""),

("v_trade_summary","""
CREATE OR REPLACE VIEW v_trade_summary AS
SELECT
    t.trade_id, t.trade_time, t.side,
    t.quantity, t.price, t.gross_value, t.currency_code,
    s.ticker, s.company_name,
    o.order_type, o.order_ref_id,
    c.customer_id, c.name AS customer_name,
    ia.broker_number,
    se.status AS settlement_status,
    se.settled_at
FROM trade t
JOIN orders o  ON t.order_id = o.order_id
JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
JOIN customer c ON ia.customer_id = c.customer_id
JOIN stock s ON t.stock_id = s.stock_id
LEFT JOIN settlement se ON t.trade_id = se.trade_id
ORDER BY t.trade_time DESC"""),
]

# ══════════════════════════════════════════════════════════════════════════════
#  TRIGGERS  (DROP IF EXISTS + CREATE — all 11 triggers)
# ══════════════════════════════════════════════════════════════════════════════

TRIGGERS = [
("trg_check_order_risk","""
CREATE TRIGGER trg_check_order_risk
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE max_val    DECIMAL(18,4);
    DECLARE v_customer INT;
    DECLARE order_val  DECIMAL(18,4);
    SELECT ia.customer_id INTO v_customer
      FROM investment_account ia
     WHERE ia.investment_account_id = NEW.investment_account_id;
    SELECT rp.max_order_value INTO max_val
      FROM risk_profile rp
     WHERE rp.customer_id = v_customer
     ORDER BY rp.risk_profile_id DESC
     LIMIT 1;
    SET order_val = NEW.quantity * COALESCE(NEW.limit_price, 0);
    IF max_val IS NOT NULL AND order_val > max_val THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Order value exceeds maximum allowed by risk profile';
    END IF;
END"""),

("trg_check_funds_before_order","""
CREATE TRIGGER trg_check_funds_before_order
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_customer   INT;
    DECLARE v_available  DECIMAL(18,4);
    DECLARE v_order_val  DECIMAL(18,4);
    DECLARE v_card_limit DECIMAL(18,4);
    DECLARE v_card_used  DECIMAL(18,4);
    SET v_order_val = NEW.quantity * COALESCE(NEW.limit_price, 0);
    IF NEW.side = 'BUY' AND v_order_val > 0 THEN
        SELECT ia.customer_id INTO v_customer
          FROM investment_account ia
         WHERE ia.investment_account_id = NEW.investment_account_id;
        IF NEW.payment_method = 'BANK' THEN
            SELECT COALESCE(SUM(ab.available_balance),0) INTO v_available
              FROM bank_account ba
              JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
             WHERE ba.customer_id = v_customer
               AND ab.currency_code = NEW.currency_code;
            IF v_available < v_order_val THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'Insufficient bank balance to place this order';
            END IF;
        ELSEIF NEW.payment_method = 'CARD' THEN
            IF NEW.card_id IS NULL THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'card_id must be provided when payment_method is CARD';
            END IF;
            SELECT available_limit, used_amount INTO v_card_limit, v_card_used
              FROM credit_card_details
             WHERE card_id = NEW.card_id
             ORDER BY credit_card_id DESC LIMIT 1;
            IF v_card_limit IS NULL THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'No credit card details found for this card';
            END IF;
            IF (v_card_limit - v_card_used) < v_order_val THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'Insufficient card credit limit to place this order';
            END IF;
        END IF;
    END IF;
END"""),

("trg_check_shares_before_sell","""
CREATE TRIGGER trg_check_shares_before_sell
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_available_qty DECIMAL(18,6);
    IF NEW.side = 'SELL' THEN
        SELECT (quantity - blocked_quantity) INTO v_available_qty
          FROM portfolio_holding
         WHERE investment_account_id = NEW.investment_account_id
           AND stock_id = NEW.stock_id;
        IF v_available_qty IS NULL OR v_available_qty < NEW.quantity THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Insufficient shares available to place sell order';
        END IF;
    END IF;
END"""),

("trg_update_portfolio_after_trade","""
CREATE TRIGGER trg_update_portfolio_after_trade
AFTER INSERT ON trade
FOR EACH ROW
BEGIN
    DECLARE v_inv_acct_id  INT;
    DECLARE v_existing_qty DECIMAL(18,6) DEFAULT 0;
    DECLARE v_existing_avg DECIMAL(18,6) DEFAULT 0;
    DECLARE v_new_avg      DECIMAL(18,6);
    DECLARE v_exists       INT DEFAULT 0;
    SELECT investment_account_id INTO v_inv_acct_id
      FROM orders WHERE order_id = NEW.order_id;
    SELECT COUNT(*) INTO v_exists
      FROM portfolio_holding
     WHERE investment_account_id = v_inv_acct_id AND stock_id = NEW.stock_id;
    IF v_exists > 0 THEN
        SELECT quantity, avg_buy_price INTO v_existing_qty, v_existing_avg
          FROM portfolio_holding
         WHERE investment_account_id = v_inv_acct_id AND stock_id = NEW.stock_id;
    END IF;
    IF NEW.side = 'BUY' THEN
        IF v_exists = 0 THEN
            INSERT INTO portfolio_holding (investment_account_id, stock_id, quantity, avg_buy_price)
            VALUES (v_inv_acct_id, NEW.stock_id, NEW.quantity, NEW.price);
        ELSE
            SET v_new_avg = ((v_existing_qty * v_existing_avg) + (NEW.quantity * NEW.price))
                          / (v_existing_qty + NEW.quantity);
            UPDATE portfolio_holding
               SET quantity = quantity + NEW.quantity, avg_buy_price = v_new_avg, last_updated = NOW()
             WHERE investment_account_id = v_inv_acct_id AND stock_id = NEW.stock_id;
        END IF;
    ELSEIF NEW.side = 'SELL' THEN
        UPDATE portfolio_holding
           SET quantity = quantity - NEW.quantity, last_updated = NOW()
         WHERE investment_account_id = v_inv_acct_id AND stock_id = NEW.stock_id;
    END IF;
END"""),

("trg_update_daily_limit_after_trade","""
CREATE TRIGGER trg_update_daily_limit_after_trade
AFTER INSERT ON trade
FOR EACH ROW
BEGIN
    DECLARE v_customer_id INT;
    SELECT ia.customer_id INTO v_customer_id
      FROM orders o
      JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
     WHERE o.order_id = NEW.order_id;
    INSERT INTO daily_limit_usage (customer_id, usage_date, trades_count, trades_value, gross_traded_value)
    VALUES (v_customer_id, CURDATE(), 1, NEW.gross_value, NEW.gross_value)
    ON DUPLICATE KEY UPDATE
        trades_count       = trades_count + 1,
        trades_value       = trades_value + NEW.gross_value,
        gross_traded_value = gross_traded_value + NEW.gross_value;
END"""),

("trg_update_balance_after_txn","""
CREATE TRIGGER trg_update_balance_after_txn
AFTER INSERT ON bank_txn
FOR EACH ROW
BEGIN
    IF NEW.direction = 'IN' THEN
        UPDATE account_balance
           SET available_balance = available_balance + NEW.amount,
               txn_total_balance = txn_total_balance + NEW.amount,
               last_updated      = NOW()
         WHERE bank_account_id = NEW.bank_account_id AND currency_code = NEW.currency_code;
    ELSEIF NEW.direction = 'OUT' THEN
        UPDATE account_balance
           SET available_balance = available_balance - NEW.amount,
               txn_total_balance = txn_total_balance - NEW.amount,
               last_updated      = NOW()
         WHERE bank_account_id = NEW.bank_account_id AND currency_code = NEW.currency_code;
    END IF;
END"""),

("trg_check_balance_before_txn","""
CREATE TRIGGER trg_check_balance_before_txn
BEFORE INSERT ON bank_txn
FOR EACH ROW
BEGIN
    DECLARE v_available DECIMAL(18,4);
    IF NEW.direction = 'OUT' THEN
        SELECT available_balance INTO v_available
          FROM account_balance
         WHERE bank_account_id = NEW.bank_account_id AND currency_code = NEW.currency_code;
        IF v_available IS NULL OR v_available < NEW.amount THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Insufficient funds for this transaction';
        END IF;
    END IF;
END"""),

("trg_audit_kyc_change","""
CREATE TRIGGER trg_audit_kyc_change
AFTER UPDATE ON customer
FOR EACH ROW
BEGIN
    IF OLD.kyc_status != NEW.kyc_status THEN
        INSERT INTO audit_log (customer_id, action, entity_type, entity_id, new_value, source_time)
        VALUES (NEW.customer_id, 'KYC_STATUS_CHANGE', 'CUSTOMER', NEW.customer_id,
                CONCAT(OLD.kyc_status, ' -> ', NEW.kyc_status), NOW());
    END IF;
END"""),

("trg_check_account_status_before_order","""
CREATE TRIGGER trg_check_account_status_before_order
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_status VARCHAR(50);
    SELECT status INTO v_status
      FROM investment_account
     WHERE investment_account_id = NEW.investment_account_id;
    IF v_status != 'ACTIVE' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Cannot place order on a suspended or closed investment account';
    END IF;
END"""),

("trg_check_stock_active_before_order","""
CREATE TRIGGER trg_check_stock_active_before_order
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_is_active TINYINT(1);
    SELECT is_active INTO v_is_active FROM stock WHERE stock_id = NEW.stock_id;
    IF v_is_active = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Cannot place order on a delisted or inactive stock';
    END IF;
END"""),

("trg_check_kyc_before_order","""
CREATE TRIGGER trg_check_kyc_before_order
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_kyc_status VARCHAR(50);
    SELECT c.kyc_status INTO v_kyc_status
      FROM investment_account ia
      JOIN customer c ON ia.customer_id = c.customer_id
     WHERE ia.investment_account_id = NEW.investment_account_id;
    IF v_kyc_status IS NULL OR v_kyc_status != 'VERIFIED' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Customer KYC is not verified. Cannot place order.';
    END IF;
END"""),
]

# ══════════════════════════════════════════════════════════════════════════════
#  STORED PROCEDURE  settle_now()
# ══════════════════════════════════════════════════════════════════════════════

PROCEDURE_SETTLE_NOW = """
CREATE PROCEDURE settle_now()
BEGIN
    DECLARE v_done          INT DEFAULT 0;
    DECLARE v_settlement_id INT;
    DECLARE v_trade_id      INT;
    DECLARE v_customer_id   INT;
    DECLARE v_ticker        VARCHAR(20);
    DECLARE v_quantity      DECIMAL(18,6);
    DECLARE v_gross_value   DECIMAL(18,4);
    DECLARE cur_settlements CURSOR FOR
        SELECT se.settlement_id, se.trade_id
          FROM settlement se
         WHERE se.status = 'PENDING' AND se.scheduled_date <= CURDATE();
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    OPEN cur_settlements;
    settlement_loop: LOOP
        FETCH cur_settlements INTO v_settlement_id, v_trade_id;
        IF v_done = 1 THEN LEAVE settlement_loop; END IF;
        UPDATE settlement SET status = 'SETTLED', settled_at = NOW()
         WHERE settlement_id = v_settlement_id;
        SELECT t.quantity, t.gross_value, s.ticker, ia.customer_id
          INTO v_quantity, v_gross_value, v_ticker, v_customer_id
          FROM trade t
          JOIN orders o              ON t.order_id              = o.order_id
          JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
          JOIN stock s               ON t.stock_id              = s.stock_id
         WHERE t.trade_id = v_trade_id;
        INSERT INTO audit_log (customer_id, action, entity_type, entity_id, new_value, source_time)
        VALUES (v_customer_id, 'TRADE_SETTLED', 'SETTLEMENT', v_settlement_id,
                CONCAT('Trade ', v_trade_id, ' | ', v_ticker,
                       ' | qty=', v_quantity, ' | value=', v_gross_value, ' | SETTLED'), NOW());
    END LOOP;
    CLOSE cur_settlements;
END"""

# ══════════════════════════════════════════════════════════════════════════════
#  SEED DATA  (INSERT IGNORE — idempotent)
# ══════════════════════════════════════════════════════════════════════════════

SEED_SQLS = [
# currencies
"INSERT IGNORE INTO currency VALUES ('USD','US Dollar','$'),('EUR','Euro','€'),('GBP','British Pound','£'),('INR','Indian Rupee','₹'),('JPY','Japanese Yen','¥'),('CAD','Canadian Dollar','C$'),('AUD','Australian Dollar','A$'),('SGD','Singapore Dollar','S$')",
# stocks
"""INSERT IGNORE INTO stock (ticker,company_name,exchange,is_active) VALUES
('AAPL','Apple Inc.','NASDAQ',1),('MSFT','Microsoft Corporation','NASDAQ',1),
('GOOGL','Alphabet Inc.','NASDAQ',1),('AMZN','Amazon.com Inc.','NASDAQ',1),
('TSLA','Tesla Inc.','NASDAQ',1),('JPM','JPMorgan Chase & Co.','NYSE',1),
('GS','Goldman Sachs Group Inc.','NYSE',1),('V','Visa Inc.','NYSE',1),
('NVDA','NVIDIA Corporation','NASDAQ',1),('META','Meta Platforms Inc.','NASDAQ',1),
('NFLX','Netflix Inc.','NASDAQ',1),('BABA','Alibaba Group Holding Ltd.','NYSE',1),
('BRK','Berkshire Hathaway Inc.','NYSE',1),('DIS','The Walt Disney Company','NYSE',1),
('BA','The Boeing Company','NYSE',0)""",
# branches
"""INSERT IGNORE INTO branch (fbs,city) VALUES
('FBS-WEST-01','San Francisco'),('FBS-WEST-02','Seattle'),('FBS-WEST-03','Mountain View'),
('FBS-EAST-01','New York'),('FBS-EAST-02','Boston'),('FBS-EAST-03','New York'),
('FBS-EAST-04','Chicago'),('FBS-SOUTH-01','Dallas'),('FBS-WEST-04','San Jose'),
('FBS-EAST-05','Miami')""",
# admin roles
"INSERT IGNORE INTO admin_role (role_name) VALUES ('SUPER_ADMIN'),('OPS_ADMIN'),('COMPLIANCE_ADMIN'),('RISK_ADMIN'),('TRADE_ADMIN')",
# customers — password_hash = SHA2('pass123',256) for all
"""INSERT IGNORE INTO customer (customer_id,name,email,phone,password_hash,kyc_status,created_at) VALUES
(1,'Alice Johnson','alice@example.com','+1-555-0101',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 2 YEAR)),
(2,'Bob Smith','bob@example.com','+1-555-0102',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 18 MONTH)),
(3,'Carol Williams','carol@example.com','+1-555-0103',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 1 YEAR)),
(4,'David Lee','david@example.com','+1-555-0104',SHA2('pass123',256),'PENDING',DATE_SUB(NOW(),INTERVAL 6 MONTH)),
(5,'Eva Brown','eva@example.com','+1-555-0105',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 8 MONTH)),
(6,'Frank Garcia','frank@example.com','+44-7700-001',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 14 MONTH)),
(7,'Grace Martinez','grace@example.com','+44-7700-002',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 3 YEAR)),
(8,'Henry Wilson','henry@example.com','+91-9800-001',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 2 YEAR)),
(9,'Irene Taylor','irene@example.com','+91-9800-002',SHA2('pass123',256),'REJECTED',DATE_SUB(NOW(),INTERVAL 3 MONTH)),
(10,'James Anderson','james@example.com','+1-555-0110',SHA2('pass123',256),'VERIFIED',DATE_SUB(NOW(),INTERVAL 5 YEAR))""",
# admins
"""INSERT IGNORE INTO admin (admin_id,event,email,password_hash,status,role_id) VALUES
(1,'SYSTEM_INIT','superadmin@platform.com',SHA2('superpass!1',256),'ACTIVE',1),
(2,'ONBOARDING','ops1@platform.com',SHA2('opspass!2',256),'ACTIVE',2),
(3,'KYC_REVIEW','compliance@platform.com',SHA2('comppass!3',256),'ACTIVE',3),
(4,'RISK_CONTROL','risk@platform.com',SHA2('riskpass!4',256),'ACTIVE',4),
(5,'TRADE_OPS','tradeops@platform.com',SHA2('tradepass!5',256),'ACTIVE',5)""",
# investment accounts
"""INSERT IGNORE INTO investment_account (investment_account_id,customer_id,broker_number,status,opened_at) VALUES
(1,1,'BRK-00001','ACTIVE',DATE_SUB(NOW(),INTERVAL 2 YEAR)),
(2,2,'BRK-00002','ACTIVE',DATE_SUB(NOW(),INTERVAL 18 MONTH)),
(3,3,'BRK-00003','ACTIVE',DATE_SUB(NOW(),INTERVAL 1 YEAR)),
(4,4,'BRK-00004','SUSPENDED',DATE_SUB(NOW(),INTERVAL 5 MONTH)),
(5,5,'BRK-00005','ACTIVE',DATE_SUB(NOW(),INTERVAL 8 MONTH)),
(6,6,'BRK-00006','ACTIVE',DATE_SUB(NOW(),INTERVAL 14 MONTH)),
(7,7,'BRK-00007','ACTIVE',DATE_SUB(NOW(),INTERVAL 3 YEAR)),
(8,8,'BRK-00008','ACTIVE',DATE_SUB(NOW(),INTERVAL 2 YEAR)),
(9,10,'BRK-00010','ACTIVE',DATE_SUB(NOW(),INTERVAL 5 YEAR))""",
# bank accounts
"""INSERT IGNORE INTO bank_account (bank_account_id,customer_id,branch_id,account_number,account_type,status) VALUES
(1,1,1,'ACC-1001','SAVINGS','ACTIVE'),(2,1,1,'ACC-1002','MARGIN','ACTIVE'),
(3,2,2,'ACC-2001','SAVINGS','ACTIVE'),(4,3,3,'ACC-3001','CURRENT','ACTIVE'),
(5,4,4,'ACC-4001','SAVINGS','ACTIVE'),(6,5,5,'ACC-5001','SAVINGS','ACTIVE'),
(7,6,6,'ACC-6001','SAVINGS','ACTIVE'),(8,7,7,'ACC-7001','MARGIN','ACTIVE'),
(9,8,8,'ACC-8001','CURRENT','ACTIVE'),(10,10,10,'ACC-0001','SAVINGS','ACTIVE')""",
# account balances
"""INSERT IGNORE INTO account_balance (bank_account_id,currency_code,txn_total_balance,available_balance,blocked_balance) VALUES
(1,'USD',250000,230000,20000),(2,'USD',50000,45000,5000),(3,'USD',180000,175000,5000),
(4,'EUR',75000,70000,5000),(5,'USD',12000,12000,0),(6,'USD',320000,300000,20000),
(7,'GBP',95000,90000,5000),(8,'USD',150000,140000,10000),(9,'INR',500000,500000,0),
(10,'USD',800000,750000,50000)""",
# stock prices
"""INSERT IGNORE INTO stock_price (stock_id,price,currency_code,as_of_time) VALUES
(1,182.50,'USD',DATE_SUB(NOW(),INTERVAL 1 DAY)),(1,184.20,'USD',NOW()),
(2,415.30,'USD',DATE_SUB(NOW(),INTERVAL 1 DAY)),(2,418.00,'USD',NOW()),
(3,151.20,'USD',DATE_SUB(NOW(),INTERVAL 1 DAY)),(3,153.40,'USD',NOW()),
(4,189.50,'USD',DATE_SUB(NOW(),INTERVAL 1 DAY)),(4,192.00,'USD',NOW()),
(5,202.10,'USD',DATE_SUB(NOW(),INTERVAL 1 DAY)),(5,198.70,'USD',NOW()),
(6,205.60,'USD',NOW()),(7,488.90,'USD',NOW()),(8,273.40,'USD',NOW()),
(9,875.00,'USD',NOW()),(10,510.25,'USD',NOW()),(11,630.00,'USD',NOW()),
(12,77.40,'USD',NOW()),(13,389.00,'USD',NOW()),(14,95.20,'USD',NOW())""",
# fixed market inventory
"""INSERT IGNORE INTO stock_inventory (stock_id,total_shares,available_shares) VALUES
(1,5000,4750),(2,4000,3980),(3,3500,3470),(4,3200,3190),(5,3600,3585),
(6,4200,4160),(7,2800,2788),(8,3000,2975),(9,4500,4400),(10,2600,2592),
(11,3100,3078),(12,3400,3400),(13,3900,3900),(14,2400,2400),(15,2000,2000)""",
# portfolio holdings
"""INSERT IGNORE INTO portfolio_holding (investment_account_id,stock_id,quantity,blocked_quantity,avg_buy_price) VALUES
(1,1,50,0,160),(1,2,20,0,380),(1,9,100,5,420),
(2,3,30,0,135),(2,5,15,0,185),(3,4,10,0,170),(3,8,25,5,255),
(5,10,8,0,480),(6,1,80,0,155),(6,6,40,0,190),
(7,7,12,2,450),(8,11,22,0,580),(9,1,120,0,145)""",
# risk profiles
"""INSERT IGNORE INTO risk_profile (customer_id,profile_name,max_order_value) VALUES
(1,'AGGRESSIVE',500000),(2,'MODERATE',200000),(3,'CONSERVATIVE',50000),
(5,'MODERATE',100000),(6,'AGGRESSIVE',750000),(7,'MODERATE',250000),
(8,'CONSERVATIVE',80000),(10,'AGGRESSIVE',1000000)""",
# watchlists
"""INSERT IGNORE INTO watchlist (watchlist_id,customer_id,company_id_code) VALUES
(1,1,'GROUP-A'),(2,2,'GROUP-B'),(3,3,'GROUP-C'),(4,5,'GROUP-D'),(5,10,'GROUP-E')""",
"""INSERT IGNORE INTO watchlist_item (watchlist_id,stock_id) VALUES
(1,3),(1,4),(1,5),(1,10),(2,1),(2,9),(2,11),(3,2),(3,6),(3,7),
(4,8),(4,12),(5,1),(5,2),(5,9),(5,13)""",
# cards
"""INSERT IGNORE INTO card (card_id,customer_id,card_type,currency_code,description,issued_at,issued_by,effective_from,expiry_date,status) VALUES
(1,1,'DEBIT','USD','Primary USD debit card',DATE_SUB(NOW(),INTERVAL 2 YEAR),2,'2022-01-01','2027-01-01','ACTIVE'),
(2,2,'CREDIT','USD','Premium credit card',DATE_SUB(NOW(),INTERVAL 18 MONTH),2,'2022-07-01','2027-07-01','ACTIVE'),
(3,3,'DEBIT','EUR','EUR debit card',DATE_SUB(NOW(),INTERVAL 1 YEAR),2,'2023-01-01','2028-01-01','ACTIVE'),
(4,5,'PREPAID','USD','Trading prepaid card',DATE_SUB(NOW(),INTERVAL 8 MONTH),2,'2023-05-01','2026-05-01','ACTIVE'),
(5,6,'CREDIT','USD','Platinum credit card',DATE_SUB(NOW(),INTERVAL 14 MONTH),2,'2022-11-01','2027-11-01','ACTIVE'),
(6,7,'DEBIT','GBP','GBP debit card',DATE_SUB(NOW(),INTERVAL 3 YEAR),2,'2021-01-01','2026-01-01','ACTIVE'),
(7,8,'DEBIT','INR','INR debit card',DATE_SUB(NOW(),INTERVAL 2 YEAR),2,'2022-01-01','2027-01-01','ACTIVE'),
(8,10,'CREDIT','USD','Black card',DATE_SUB(NOW(),INTERVAL 5 YEAR),2,'2019-01-01','2026-01-01','ACTIVE')""",
# price alerts
"""INSERT IGNORE INTO price_alert (customer_id,stock_id,`condition`,trigger_price,is_active) VALUES
(1,1,'ABOVE',200.00,1),(1,9,'ABOVE',900.00,1),(2,5,'BELOW',180.00,1),
(3,4,'ABOVE',210.00,1),(5,10,'BELOW',490.00,1),(6,1,'ABOVE',195.00,0),
(10,2,'ABOVE',450.00,1),(10,9,'ABOVE',950.00,1)""",
# daily limit usage
"""INSERT IGNORE INTO daily_limit_usage (customer_id,usage_date,trades_count,trades_value,gross_traded_value,risk_level) VALUES
(1,CURDATE(),5,45000,46500,2.50),(2,CURDATE(),3,18000,18500,1.80),
(3,CURDATE(),1,5000,5100,0.90),(5,CURDATE(),2,10000,10200,1.20),
(6,CURDATE(),10,95000,100000,4.00),(7,CURDATE(),4,22000,22800,2.00),
(10,CURDATE(),12,250000,258000,5.50)""",
# audit log seed
"""INSERT IGNORE INTO audit_log (audit_id,customer_id,stock_id,action,entity_type,entity_id,role_value,new_value,source_time) VALUES
(1,1,NULL,'KYC_VERIFIED','CUSTOMER',1,'COMPLIANCE','VERIFIED',DATE_SUB(NOW(),INTERVAL 2 YEAR)),
(2,9,NULL,'KYC_REJECTED','CUSTOMER',9,'COMPLIANCE','REJECTED',DATE_SUB(NOW(),INTERVAL 3 MONTH)),
(3,1,1,'PORTFOLIO_BUY','PORTFOLIO_HOLDING',1,'TRADE_OPS','50 shares',DATE_SUB(NOW(),INTERVAL 1 YEAR)),
(4,6,6,'PORTFOLIO_BUY','PORTFOLIO_HOLDING',11,'TRADE_OPS','40 shares',DATE_SUB(NOW(),INTERVAL 6 MONTH)),
(5,4,NULL,'ACCOUNT_SUSPENDED','INVESTMENT_ACCOUNT',4,'RISK_ADMIN','SUSPENDED',DATE_SUB(NOW(),INTERVAL 4 MONTH))""",
]


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN INIT FUNCTION
# ══════════════════════════════════════════════════════════════════════════════

def init_database():
    """
    Idempotent database bootstrapper.
    Safe to call every time the app starts.
    """
    log.info("=== TradeVault DB Init starting ===")

    # 1. Create database -------------------------------------------------------
    cfg = _base_cfg()
    conn = mysql.connector.connect(**cfg)
    cur  = conn.cursor()
    cur.execute(f"CREATE DATABASE IF NOT EXISTS `{DB_NAME}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
    conn.commit()
    cur.close(); conn.close()
    log.info(f"  ✓ Database '{DB_NAME}' ready")

    # 2. Connect to the target database ----------------------------------------
    cfg2 = {**cfg, "database": DB_NAME}
    conn = mysql.connector.connect(**cfg2)
    cur  = conn.cursor()

    cur.execute("SET FOREIGN_KEY_CHECKS = 0")

    # 3. Create tables ---------------------------------------------------------
    for name, ddl in TABLES:
        cur.execute(ddl)
        log.info(f"  ✓ Table '{name}' checked/created")

    # 4. Create indexes (silently ignore if already exist) --------------------
    for idx_sql in INDEXES:
        try:
            cur.execute(idx_sql)
        except Exception:
            pass

    # 4b. Column migrations — add columns that may be missing on existing DBs --
    COLUMN_MIGRATIONS = [
        # stock: add extra columns used by app
        "ALTER TABLE stock ADD COLUMN IF NOT EXISTS sector     VARCHAR(100)   NULL",
        "ALTER TABLE stock ADD COLUMN IF NOT EXISTS market_cap DECIMAL(18,4)  NULL",
        "ALTER TABLE stock ADD COLUMN IF NOT EXISTS lot_size   INT            NOT NULL DEFAULT 1",
        # customer: extra profile columns
        "ALTER TABLE customer ADD COLUMN IF NOT EXISTS date_of_birth DATE NULL",
        "ALTER TABLE customer ADD COLUMN IF NOT EXISTS address       TEXT NULL",
        # investment_account: friendly ref id
        "ALTER TABLE investment_account ADD COLUMN IF NOT EXISTS account_ref  VARCHAR(100) NULL",
        "ALTER TABLE investment_account ADD COLUMN IF NOT EXISTS risk_profile VARCHAR(100) NOT NULL DEFAULT 'MODERATE'",
        # admin: human-readable name
        "ALTER TABLE admin ADD COLUMN IF NOT EXISTS name VARCHAR(255) NULL",
        # watchlist: optional label
        "ALTER TABLE watchlist ADD COLUMN IF NOT EXISTS name VARCHAR(255) NULL DEFAULT 'My Watchlist'",
    ]
    for stmt in COLUMN_MIGRATIONS:
        try:
            cur.execute(stmt)
        except Exception as e:
            log.debug(f"  Migration skip: {e}")
    conn.commit()
    log.info("  ✓ Column migrations applied")

    # 5. Seed data (INSERT IGNORE = safe no-op if already populated) ----------
    for sql in SEED_SQLS:
        try:
            cur.execute(sql)
        except Exception as e:
            log.warning(f"  Seed skip: {e}")

    conn.commit()
    log.info("  ✓ Seed data loaded")

    # 6. Views -----------------------------------------------------------------
    for name, vdef in VIEWS:
        try:
            cur.execute(vdef)
            log.info(f"  ✓ View '{name}' created/replaced")
        except Exception as e:
            log.warning(f"  View '{name}' warning: {e}")

    # 7. Triggers (drop + recreate) -------------------------------------------
    for name, tdef in TRIGGERS:
        try:
            cur.execute(f"DROP TRIGGER IF EXISTS `{name}`")
            cur.execute(tdef)
            log.info(f"  ✓ Trigger '{name}' installed")
        except Exception as e:
            log.warning(f"  Trigger '{name}' warning: {e}")

    # 8. Stored procedure settle_now ------------------------------------------
    try:
        cur.execute("DROP PROCEDURE IF EXISTS settle_now")
        cur.execute(PROCEDURE_SETTLE_NOW)
        log.info("  ✓ Procedure 'settle_now' installed")
    except Exception as e:
        log.warning(f"  Procedure warning: {e}")

    cur.execute("SET FOREIGN_KEY_CHECKS = 1")
    conn.commit()
    cur.close(); conn.close()
    log.info("=== DB Init complete ===")
