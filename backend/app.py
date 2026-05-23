"""
Integrated Banking & Investment Management System
Flask REST API Backend — connects to MySQL (tradeplatformm)

Features:
  - Token-based multi-user auth (customers + admin staff)
  - SELECT ... FOR UPDATE row-level locking for concurrent trades
  - Deadlock retry decorator (MySQL errno 1213)
  - REPEATABLE READ isolation for order placement
  - DB introspection endpoints (triggers, views, indexes, stats)
  - Admin endpoints (KYC, settle, audit, daily-usage across all users)
  - Auto-initialises the database on first startup
"""

from flask import Flask, request, jsonify, g
from flask_cors import CORS
import mysql.connector
import os, uuid, secrets, functools, time, traceback, threading, random
from decimal import Decimal
import datetime
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

logging_configured = False

# ── Bootstrap DB on startup ───────────────────────────────────────────────────
import db_init
db_init.init_database()

import logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s"
)
log = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})

@app.errorhandler(Exception)
def handle_unexpected(e):
    log.error("Unhandled exception: %s\n%s", e, traceback.format_exc())
    return jsonify({"success": False, "error": str(e)}), 500

MARKET_UPDATE_INTERVAL_SECONDS = 90
SESSION_TTL_DAYS = 7
_market_worker_started = False
_market_worker_lock = threading.Lock()

# ── DB config ─────────────────────────────────────────────────────────────────
DB_CONFIG = {
    "host":       os.getenv("DB_HOST",     "localhost"),
    "port":       int(os.getenv("DB_PORT", 3306)),
    "user":       os.getenv("DB_USER",     "root"),
    "password":   os.getenv("DB_PASSWORD", "yourpassword"),
    "database":   os.getenv("DB_NAME",     "tradeplatformm"),
    "autocommit": False,
}

def get_db(isolation_level=None):
    conn = mysql.connector.connect(**DB_CONFIG)
    if isolation_level:
        conn.start_transaction(isolation_level=isolation_level)
    return conn

# ── Serialisation helpers ─────────────────────────────────────────────────────
def serialize(obj):
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, (datetime.datetime, datetime.date, datetime.timedelta)):
        return str(obj)
    return obj

def rows_to_list(cursor):
    cols = [d[0] for d in cursor.description]
    return [{c: serialize(v) for c, v in zip(cols, row)} for row in cursor.fetchall()]

def row_to_dict(cursor):
    cols = [d[0] for d in cursor.description]
    row  = cursor.fetchone()
    return {c: serialize(v) for c, v in zip(cols, row)} if row else None

def ok(data=None, **kw):
    body = {"success": True}
    if data is not None:
        body["data"] = data
    body.update(kw)
    return jsonify(body), 200

def err(msg, code=400):
    return jsonify({"success": False, "error": msg}), code

def _session_expiry():
    return datetime.datetime.utcnow() + datetime.timedelta(days=SESSION_TTL_DAYS)

def _create_session(payload):
    token = secrets.token_hex(32)
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            INSERT INTO auth_session (
                token, customer_id, admin_id, name, email, role, kyc_status,
                is_active, expires_at, last_seen_at
            )
            VALUES (%s,%s,%s,%s,%s,%s,%s,1,%s,UTC_TIMESTAMP())
        """, (
            token,
            payload.get("customer_id"),
            payload.get("admin_id"),
            payload["name"],
            payload["email"],
            payload["role"],
            payload.get("kyc_status"),
            _session_expiry(),
        ))
        db.commit()
    except mysql.connector.Error:
        db.rollback()
        raise
    finally:
        cur.close(); db.close()
    return token

def _load_session(token, touch=False):
    if not token:
        return None
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            SELECT token, customer_id, admin_id, name, email, role, kyc_status
            FROM auth_session
            WHERE token=%s AND is_active=1 AND expires_at > UTC_TIMESTAMP()
            LIMIT 1
        """, (token,))
        row = row_to_dict(cur)
        if row and touch:
            cur.execute("""
                UPDATE auth_session
                SET last_seen_at = UTC_TIMESTAMP()
                WHERE token=%s
            """, (token,))
            db.commit()
        return row
    finally:
        cur.close(); db.close()

def _deactivate_session(token):
    if not token:
        return
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            UPDATE auth_session
            SET is_active=0, last_seen_at=UTC_TIMESTAMP()
            WHERE token=%s
        """, (token,))
        db.commit()
    except mysql.connector.Error:
        db.rollback()
        raise
    finally:
        cur.close(); db.close()

def _lock_stock_inventory(cur, stock_id):
    cur.execute("""
        SELECT stock_id, total_shares, available_shares
        FROM stock_inventory
        WHERE stock_id=%s
        FOR UPDATE
    """, (stock_id,))
    return cur.fetchone()

def _get_locked_account_balance(cur, bank_account_id, requested_ccode=None):
    """Lock one balance row for the account, preferring the requested currency."""
    if requested_ccode:
        cur.execute("""
            SELECT available_balance, currency_code, blocked_balance
            FROM account_balance
            WHERE bank_account_id=%s AND currency_code=%s
            FOR UPDATE
        """, (bank_account_id, requested_ccode))
        row = cur.fetchone()
        if row:
            return row
    cur.execute("""
        SELECT available_balance, currency_code, blocked_balance
        FROM account_balance
        WHERE bank_account_id=%s
        ORDER BY available_balance DESC
        LIMIT 1
        FOR UPDATE
    """, (bank_account_id,))
    return cur.fetchone()

def _get_customer_funding_account(cur, customer_id, currency_code):
    """Lock the best active bank account for the customer."""
    cur.execute("""
        SELECT ba.bank_account_id, ab.available_balance, ab.currency_code, ab.blocked_balance
        FROM bank_account ba
        JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
        WHERE ba.customer_id=%s AND ba.status='ACTIVE' AND ab.currency_code=%s
        ORDER BY ab.available_balance DESC
        LIMIT 1
        FOR UPDATE
    """, (customer_id, currency_code))
    row = cur.fetchone()
    if row:
        return row
    cur.execute("""
        SELECT ba.bank_account_id, ab.available_balance, ab.currency_code, ab.blocked_balance
        FROM bank_account ba
        JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
        WHERE ba.customer_id=%s AND ba.status='ACTIVE'
        ORDER BY ab.available_balance DESC
        LIMIT 1
        FOR UPDATE
    """, (customer_id,))
    return cur.fetchone()

def _transaction_hold_seconds(value, max_seconds=5):
    try:
        seconds = int(value or 0)
    except (TypeError, ValueError):
        return 0
    return max(0, min(seconds, max_seconds))

def _hold_locked_transaction(seconds):
    if seconds > 0:
        time.sleep(seconds)

def _insert_settlement(cur, trade_id, investment_account_id, currency_code, payment_method, card_id=None):
    cur.execute("""
        INSERT INTO settlement (
            trade_id, investment_account_id, card_id, currency_code,
            scheduled_date, status, payment_method
        )
        VALUES (%s,%s,%s,%s,DATE_ADD(CURDATE(), INTERVAL 2 DAY),'PENDING',%s)
    """, (trade_id, investment_account_id, card_id, currency_code, payment_method))

def _resolve_bank_account_id(cur, account_id=None, account_number=None):
    if account_id is not None:
        cur.execute("""
            SELECT bank_account_id, customer_id, account_number
            FROM bank_account
            WHERE bank_account_id=%s
        """, (account_id,))
        return cur.fetchone()
    if account_number:
        cur.execute("""
            SELECT bank_account_id, customer_id, account_number
            FROM bank_account
            WHERE account_number=%s
        """, (account_number,))
        return cur.fetchone()
    return None

# ── Deadlock retry decorator ──────────────────────────────────────────────────
def retry_on_deadlock(max_retries=3, delay=0.1):
    def decorator(f):
        @functools.wraps(f)
        def wrapper(*args, **kwargs):
            for attempt in range(max_retries):
                try:
                    return f(*args, **kwargs)
                except mysql.connector.errors.DatabaseError as e:
                    if e.errno == 1213 and attempt < max_retries - 1:  # ER_LOCK_DEADLOCK
                        time.sleep(delay * (attempt + 1))
                        continue
                    raise
        return wrapper
    return decorator

# ── Auth helpers ──────────────────────────────────────────────────────────────
def get_token():
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:]
    return None

def current_user():
    cached = getattr(g, "_current_user", None)
    if cached:
        return cached
    token = get_token()
    user = _load_session(token, touch=True)
    if user:
        g._current_user = user
        return user
    return None

def require_auth(f):
    @functools.wraps(f)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user:
            return err("Authentication required", 401)
        g.user = user
        return f(*args, **kwargs)
    return wrapper

def require_admin(f):
    @functools.wraps(f)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user:
            return err("Authentication required", 401)
        if user.get("role") not in ("SUPER_ADMIN","OPS_ADMIN","COMPLIANCE_ADMIN","RISK_ADMIN","TRADE_ADMIN","ADMIN"):
            return err("Admin access required", 403)
        g.user = user
        return f(*args, **kwargs)
    return wrapper

def _cleanup_expired_sessions():
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            UPDATE auth_session
            SET is_active=0
            WHERE is_active=1 AND expires_at <= UTC_TIMESTAMP()
        """)
        db.commit()
    except mysql.connector.Error:
        db.rollback()
        raise
    finally:
        cur.close(); db.close()

def _run_market_tick():
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            SELECT s.stock_id, sp.price, sp.currency_code
            FROM stock s
            JOIN (
                SELECT sp1.stock_id, sp1.price, sp1.currency_code
                FROM stock_price sp1
                WHERE sp1.as_of_time = (
                    SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id
                )
            ) sp ON s.stock_id = sp.stock_id
            WHERE s.is_active = 1
            ORDER BY s.stock_id
        """)
        rows = cur.fetchall()
        moved = 0
        for stock_id, current_price, currency_code in rows:
            drift = random.uniform(-0.045, 0.045)
            next_price = max(1.0, round(float(current_price) * (1 + drift), 2))
            cur.execute("""
                INSERT INTO stock_price (stock_id, price, currency_code, as_of_time)
                VALUES (%s, %s, %s, NOW())
            """, (stock_id, next_price, currency_code))
            moved += 1
        db.commit()
        if moved:
            log.info("Market tick completed for %s active stocks", moved)
    except mysql.connector.Error:
        db.rollback()
        raise
    finally:
        cur.close(); db.close()

def _market_worker_loop():
    log.info("Market simulator started with %s second interval", MARKET_UPDATE_INTERVAL_SECONDS)
    while True:
        time.sleep(MARKET_UPDATE_INTERVAL_SECONDS)
        try:
            _cleanup_expired_sessions()
            _run_market_tick()
        except Exception as exc:
            log.error("Market worker tick failed: %s", exc)

def start_background_workers():
    global _market_worker_started
    with _market_worker_lock:
        if _market_worker_started:
            return
        worker = threading.Thread(target=_market_worker_loop, name="market-worker", daemon=True)
        worker.start()
        _market_worker_started = True


# ════════════════════════════════════════════════════════════════════════════
#  AUTH ENDPOINTS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/auth/login", methods=["POST"])
def login():
    body     = request.json or {}
    email    = body.get("email", "").strip()
    password = body.get("password", "")
    role_req = body.get("role", "CUSTOMER")   # "CUSTOMER" or "ADMIN"

    if not email or not password:
        return err("email and password are required")

    db = get_db(); cur = db.cursor()
    try:
        if role_req == "CUSTOMER":
            cur.execute("""
                SELECT customer_id, name, email, kyc_status, password_hash
                FROM customer WHERE email = %s
            """, (email,))
            row = row_to_dict(cur)
            if not row:
                return err("Invalid credentials", 401)
            # Compare SHA2-256 hash
            cur.execute("SELECT SHA2(%s, 256)", (password,))
            hashed = cur.fetchone()[0]
            if hashed != row.get("password_hash"):
                return err("Invalid credentials", 401)
            session_payload = {
                "customer_id": row["customer_id"],
                "name":        row["name"],
                "email":       row["email"],
                "role":        "CUSTOMER",
                "kyc_status":  row["kyc_status"],
            }
            token = _create_session(session_payload)
            return ok({
                "token":       token,
                **session_payload,
            })
        else:
            # Admin login via admin table
            cur.execute("""
                SELECT a.admin_id, a.event AS name, a.email,
                       COALESCE(ar.role_name, 'ADMIN') AS role,
                       a.password_hash
                FROM admin a
                LEFT JOIN admin_role ar ON a.role_id = ar.role_id
                WHERE a.email = %s AND a.status = 'ACTIVE'
            """, (email,))
            row = row_to_dict(cur)
            if not row:
                return err("Invalid credentials", 401)
            cur.execute("SELECT SHA2(%s, 256)", (password,))
            hashed = cur.fetchone()[0]
            if hashed != row.get("password_hash"):
                return err("Invalid credentials", 401)
            session_payload = {
                "admin_id": row["admin_id"],
                "name":     row["name"] or row["email"],
                "email":    row["email"],
                "role":     row["role"],
            }
            token = _create_session(session_payload)
            return ok({
                "token":    token,
                **session_payload,
            })
    except mysql.connector.Error as e:
        return err(str(e), 500)
    finally:
        cur.close(); db.close()


@app.route("/api/auth/logout", methods=["POST"])
def logout():
    token = get_token()
    if token:
        try:
            _deactivate_session(token)
        except mysql.connector.Error:
            pass
    return ok({"message": "Logged out"})


@app.route("/api/auth/me", methods=["GET"])
@require_auth
def auth_me():
    return ok(g.user)


# ════════════════════════════════════════════════════════════════════════════
#  CUSTOMERS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers", methods=["GET"])
@require_auth
def list_customers():
    # Admins see all; customers see only themselves
    user = current_user()
    db = get_db(); cur = db.cursor()
    if user["role"] == "CUSTOMER":
        cur.execute("SELECT * FROM customer WHERE customer_id=%s", (user["customer_id"],))
    else:
        cur.execute("SELECT * FROM customer ORDER BY customer_id")
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/customers/<int:cid>", methods=["GET"])
@require_auth
def get_customer(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("SELECT * FROM customer WHERE customer_id=%s", (cid,))
    data = row_to_dict(cur)
    cur.close(); db.close()
    if not data:
        return err("Customer not found", 404)
    return ok(data)


@app.route("/api/customers", methods=["POST"])
def create_customer():
    """Public registration endpoint — no auth needed."""
    body     = request.json or {}
    name     = body.get("name")
    email    = body.get("email")
    phone    = body.get("phone", "")
    password = body.get("password", "pass123")
    dob      = body.get("date_of_birth")
    address  = body.get("address", "")
    if not name or not email:
        return err("name and email are required")
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            INSERT INTO customer (name, email, phone, kyc_status, password_hash)
            VALUES (%s, %s, %s, 'PENDING', SHA2(%s, 256))
        """, (name, email, phone, password))
        db.commit()
        new_id = cur.lastrowid
        acct_num = f"ACC{new_id:08d}"
        # Auto-create a savings bank account
        cur.execute("""
            INSERT INTO bank_account (customer_id, account_number, account_type, status)
            VALUES (%s, %s, 'SAVINGS', 'ACTIVE')
        """, (new_id, acct_num))
        ba_id = cur.lastrowid
        cur.execute("""
            INSERT INTO account_balance (bank_account_id, available_balance, blocked_balance, txn_total_balance, currency_code)
            VALUES (%s, 0.00, 0.00, 0.00, 'USD')
        """, (ba_id,))
        broker_num = f"BRK-{new_id:05d}"
        # Auto-create an investment account
        cur.execute("""
            INSERT INTO investment_account (customer_id, broker_number, status)
            VALUES (%s, %s, 'ACTIVE')
        """, (new_id, broker_num))
        # Auto-create a watchlist (no name column in this table)
        cur.execute("""
            INSERT INTO watchlist (customer_id) VALUES (%s)
        """, (new_id,))
        db.commit()
    except mysql.connector.IntegrityError as e:
        db.rollback()
        return err(str(e))
    finally:
        cur.close(); db.close()
    return jsonify({"success": True, "customer_id": new_id}), 201


@app.route("/api/customers/<int:cid>/dashboard", methods=["GET"])
@require_auth
def customer_dashboard(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()

    cur.execute("SELECT * FROM customer WHERE customer_id=%s", (cid,))
    customer = row_to_dict(cur)
    if not customer:
        cur.close(); db.close()
        return err("Customer not found", 404)

    cur.execute("""
        SELECT ba.bank_account_id, ba.account_number, ba.account_type, ba.status,
               ab.available_balance, ab.blocked_balance, ab.currency_code
        FROM bank_account ba
        LEFT JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
        WHERE ba.customer_id = %s
    """, (cid,))
    bank_accounts = rows_to_list(cur)

    cur.execute("SELECT * FROM investment_account WHERE customer_id=%s", (cid,))
    inv_accounts = rows_to_list(cur)

    cur.execute("""
        SELECT s.ticker, s.company_name,
               ph.quantity, ph.avg_buy_price,
               sp.price AS current_price,
               (ph.quantity * sp.price) AS current_value,
               (ph.quantity * (sp.price - ph.avg_buy_price)) AS unrealised_pnl
        FROM portfolio_holding ph
        JOIN investment_account ia ON ph.investment_account_id = ia.investment_account_id
        JOIN stock s ON ph.stock_id = s.stock_id
        JOIN (
            SELECT stock_id, price FROM stock_price sp1
            WHERE as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON ph.stock_id = sp.stock_id
        WHERE ia.customer_id = %s
    """, (cid,))
    holdings = rows_to_list(cur)

    cur.execute("""
        SELECT t.trade_id, t.side, t.quantity, t.price, t.gross_value, t.trade_time, s.ticker
        FROM trade t
        JOIN orders o ON t.order_id = o.order_id
        JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
        JOIN stock s ON t.stock_id = s.stock_id
        WHERE ia.customer_id = %s ORDER BY t.trade_time DESC LIMIT 10
    """, (cid,))
    recent_trades = rows_to_list(cur)

    # Total portfolio value
    cur.execute("""
        SELECT COALESCE(SUM(ph.quantity * sp.price), 0) AS portfolio_value
        FROM portfolio_holding ph
        JOIN investment_account ia ON ph.investment_account_id = ia.investment_account_id
        LEFT JOIN (
            SELECT stock_id, price FROM stock_price sp1
            WHERE as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON ph.stock_id = sp.stock_id
        WHERE ia.customer_id = %s
    """, (cid,))
    pv = cur.fetchone()
    portfolio_value = float(pv[0]) if pv and pv[0] else 0.0

    # Total bank balance
    cur.execute("""
        SELECT COALESCE(SUM(ab.available_balance), 0)
        FROM bank_account ba JOIN account_balance ab ON ba.bank_account_id=ab.bank_account_id
        WHERE ba.customer_id=%s
    """, (cid,))
    bv = cur.fetchone()
    bank_balance = float(bv[0]) if bv and bv[0] else 0.0

    cur.close(); db.close()
    return ok({
        "customer":        customer,
        "bank_accounts":   bank_accounts,
        "inv_accounts":    inv_accounts,
        "holdings":        holdings,
        "recent_trades":   recent_trades,
        "portfolio_value": portfolio_value,
        "bank_balance":    bank_balance,
    })


# ════════════════════════════════════════════════════════════════════════════
#  BANK ACCOUNTS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers/<int:cid>/bank-accounts", methods=["GET"])
@require_auth
def customer_bank_accounts(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT ba.*, ab.available_balance, ab.blocked_balance,
               ab.txn_total_balance, ab.currency_code
        FROM bank_account ba
        LEFT JOIN account_balance ab ON ba.bank_account_id = ab.bank_account_id
        WHERE ba.customer_id=%s
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/bank-accounts/<int:aid>/transactions", methods=["GET"])
@require_auth
def account_transactions(aid):
    db = get_db(); cur = db.cursor()
    # Verify ownership for customers
    user = current_user()
    if user["role"] == "CUSTOMER":
        cur.execute("SELECT customer_id FROM bank_account WHERE bank_account_id=%s", (aid,))
        row = cur.fetchone()
        if not row or row[0] != user["customer_id"]:
            cur.close(); db.close()
            return err("Access denied", 403)
    cur.execute("""
        SELECT * FROM bank_txn WHERE bank_account_id=%s ORDER BY txn_time DESC LIMIT 100
    """, (aid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@retry_on_deadlock()
def _do_deposit(aid, amount, ccode, desc, hold_seconds=0):
    db = get_db()
    cur = db.cursor()
    try:
        row = _get_locked_account_balance(cur, aid, ccode)
        if not row:
            raise ValueError("Account balance record not found")
        _hold_locked_transaction(hold_seconds)
        actual_ccode = row[1] if row else ccode
        cur.execute("""
            INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code, description, reference_type)
            VALUES (%s,'CREDIT','IN',%s,%s,%s,'DEPOSIT')
        """, (aid, amount, actual_ccode, desc))
        db.commit()
        txn_id = cur.lastrowid
        return txn_id, None
    except (mysql.connector.Error, ValueError):
        db.rollback(); raise
    finally:
        cur.close(); db.close()


@app.route("/api/bank-accounts/deposit", methods=["POST"])
@require_auth
def deposit():
    body   = request.json or {}
    aid    = body.get("bank_account_id")
    amount = body.get("amount")
    ccode  = body.get("currency_code", "USD")
    desc   = body.get("description", "Deposit")
    hold_seconds = _transaction_hold_seconds(body.get("hold_seconds"))
    if not aid or not amount or float(amount) <= 0:
        return err("bank_account_id and positive amount required")
    user = current_user()
    if user["role"] == "CUSTOMER":
        db = get_db(); cur = db.cursor()
        cur.execute("SELECT customer_id FROM bank_account WHERE bank_account_id=%s", (aid,))
        row = cur.fetchone(); cur.close(); db.close()
        if not row or row[0] != user["customer_id"]:
            return err("Access denied", 403)
    try:
        txn_id, _ = _do_deposit(aid, amount, ccode, desc, hold_seconds)
        return jsonify({"success": True, "bank_txn_id": txn_id}), 201
    except (mysql.connector.Error, ValueError) as e:
        return err(str(e))


@retry_on_deadlock()
def _do_withdraw(aid, amount, ccode, desc, hold_seconds=0):
    db = get_db()
    cur = db.cursor()
    try:
        row = _get_locked_account_balance(cur, aid, ccode)
        if not row:
            raise ValueError("Account balance record not found")
        _hold_locked_transaction(hold_seconds)
        actual_ccode = row[1]
        if float(row[0]) < float(amount):
            raise ValueError(f"Insufficient funds. Available: {row[0]} {actual_ccode}")
        cur.execute("""
            INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code, description, reference_type)
            VALUES (%s,'DEBIT','OUT',%s,%s,%s,'WITHDRAWAL')
        """, (aid, amount, actual_ccode, desc))
        db.commit()
        txn_id = cur.lastrowid
        return txn_id
    except (mysql.connector.Error, ValueError):
        db.rollback(); raise
    finally:
        cur.close(); db.close()


@app.route("/api/bank-accounts/withdraw", methods=["POST"])
@require_auth
def withdraw():
    body   = request.json or {}
    aid    = body.get("bank_account_id")
    amount = body.get("amount")
    ccode  = body.get("currency_code", "USD")
    desc   = body.get("description", "Withdrawal")
    hold_seconds = _transaction_hold_seconds(body.get("hold_seconds"))
    if not aid or not amount or float(amount) <= 0:
        return err("bank_account_id and positive amount required")
    user = current_user()
    if user["role"] == "CUSTOMER":
        db = get_db(); cur = db.cursor()
        cur.execute("SELECT customer_id FROM bank_account WHERE bank_account_id=%s", (aid,))
        row = cur.fetchone(); cur.close(); db.close()
        if not row or row[0] != user["customer_id"]:
            return err("Access denied", 403)
    try:
        txn_id = _do_withdraw(aid, amount, ccode, desc, hold_seconds)
        return jsonify({"success": True, "bank_txn_id": txn_id}), 201
    except (mysql.connector.Error, ValueError) as e:
        return err(str(e))


@retry_on_deadlock()
def _do_transfer(src, dst, amount, ccode, hold_seconds=0):
    db = get_db()
    cur = db.cursor()
    try:
        if src == dst:
            raise ValueError("Source and destination accounts must be different")

        # Always lock in consistent order (lower id first) to prevent deadlocks
        lo, hi = (src, dst) if src < dst else (dst, src)
        lo_row = _get_locked_account_balance(cur, lo, ccode)
        hi_row = _get_locked_account_balance(cur, hi, ccode)
        # Get source balance and actual currencies
        src_row = lo_row if src == lo else hi_row
        dst_row = hi_row if dst == hi else lo_row
        if not src_row:
            raise ValueError("Source account balance record not found")
        if not dst_row:
            raise ValueError("Destination account balance record not found")
        _hold_locked_transaction(hold_seconds)
        if src_row[1] != dst_row[1]:
            raise ValueError("Transfers are only supported between accounts with the same currency")
        if float(src_row[0]) < float(amount):
            raise ValueError(f"Insufficient funds in source account. Available: {src_row[0] if src_row else 0}")
        src_ccode = src_row[1]
        dst_ccode = dst_row[1]
        cur.execute("""
            INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code,
                                  description, reference_type, counterparty_account_id)
            VALUES (%s,'TRANSFER','OUT',%s,%s,'Fund transfer OUT','TRANSFER',%s)
        """, (src, amount, src_ccode, dst))
        cur.execute("""
            INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code,
                                  description, reference_type, counterparty_account_id)
            VALUES (%s,'TRANSFER','IN',%s,%s,'Fund transfer IN','TRANSFER',%s)
        """, (dst, amount, dst_ccode, src))
        db.commit()
    except (mysql.connector.Error, ValueError):
        db.rollback(); raise
    finally:
        cur.close(); db.close()


@app.route("/api/bank-accounts/transfer", methods=["POST"])
@require_auth
def transfer():
    body   = request.json or {}
    src    = body.get("from_account_id")
    dst    = body.get("to_account_id")
    dst_account_number = body.get("to_account_number")
    amount = body.get("amount")
    ccode  = body.get("currency_code", "USD")
    hold_seconds = _transaction_hold_seconds(body.get("hold_seconds"))
    if not src or (not dst and not dst_account_number) or not amount or float(amount) <= 0:
        return err("from_account_id, destination account and positive amount required")
    user = current_user()
    db = get_db(); cur = db.cursor()
    src_row = _resolve_bank_account_id(cur, account_id=src)
    dst_row = _resolve_bank_account_id(cur, account_id=dst, account_number=dst_account_number)
    cur.close(); db.close()
    if not src_row:
        return err("Source account not found", 404)
    if not dst_row:
        return err("Destination account not found", 404)
    src = src_row[0]
    dst = dst_row[0]
    if int(src) == int(dst):
        return err("Source and destination accounts must be different")
    if user["role"] == "CUSTOMER":
        if src_row[1] != user["customer_id"]:
            return err("Access denied — you can only transfer from your own account", 403)
    try:
        _do_transfer(src, dst, amount, ccode, hold_seconds)
        return ok({"message": "Transfer successful"})
    except (mysql.connector.Error, ValueError) as e:
        return err(str(e))


# ════════════════════════════════════════════════════════════════════════════
#  STOCKS & PRICES
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/stocks", methods=["GET"])
def list_stocks():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT s.stock_id, s.ticker, s.company_name, s.exchange, s.is_active,
               sp.price AS current_price, sp.currency_code, sp.as_of_time,
               si.total_shares, si.available_shares
        FROM stock s
        LEFT JOIN stock_inventory si ON s.stock_id = si.stock_id
        LEFT JOIN (
            SELECT sp1.stock_id, sp1.price, sp1.currency_code, sp1.as_of_time
            FROM stock_price sp1
            WHERE sp1.as_of_time = (
                SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id
            )
        ) sp ON s.stock_id = sp.stock_id
        ORDER BY s.ticker
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/stocks/<int:sid>", methods=["GET"])
def get_stock(sid):
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT s.*, sp.price AS current_price, sp.currency_code, sp.as_of_time,
               si.total_shares, si.available_shares
        FROM stock s
        LEFT JOIN stock_inventory si ON s.stock_id = si.stock_id
        LEFT JOIN (
            SELECT stock_id, price, currency_code, as_of_time
            FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 1
        ) sp ON s.stock_id = sp.stock_id
        WHERE s.stock_id=%s
    """, (sid, sid))
    data = row_to_dict(cur)
    cur.close(); db.close()
    return ok(data) if data else err("Stock not found", 404)


@app.route("/api/stocks/<int:sid>/price-history", methods=["GET"])
def stock_price_history(sid):
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT price, currency_code, as_of_time
        FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 60
    """, (sid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/stocks/<int:sid>/price", methods=["POST"])
@require_admin
def add_stock_price(sid):
    """Admin: add/update a stock price snapshot."""
    body  = request.json or {}
    price = body.get("price")
    ccode = body.get("currency_code", "USD")
    if not price:
        return err("price required")
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("""
            INSERT INTO stock_price (stock_id, price, currency_code, as_of_time)
            VALUES (%s, %s, %s, NOW())
        """, (sid, price, ccode))
        db.commit()
    except mysql.connector.Error as e:
        db.rollback(); return err(str(e))
    finally:
        cur.close(); db.close()
    return ok({"message": "Price updated"})


# ════════════════════════════════════════════════════════════════════════════
#  INVESTMENT ACCOUNTS & PORTFOLIO
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers/<int:cid>/investment-accounts", methods=["GET"])
@require_auth
def customer_inv_accounts(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("SELECT * FROM investment_account WHERE customer_id=%s", (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/investment-accounts/<int:iaid>/holdings", methods=["GET"])
@require_auth
def inv_account_holdings(iaid):
    db = get_db(); cur = db.cursor()
    user = current_user()
    if user["role"] == "CUSTOMER":
        cur.execute("SELECT customer_id FROM investment_account WHERE investment_account_id=%s", (iaid,))
        row = cur.fetchone()
        if not row or row[0] != user["customer_id"]:
            cur.close(); db.close()
            return err("Access denied", 403)
    cur.execute("""
        SELECT ph.holding_id, ph.quantity, ph.blocked_quantity, ph.avg_buy_price,
               s.stock_id, s.ticker, s.company_name, s.exchange,
               sp.price AS current_price,
               (ph.quantity * sp.price) AS current_value,
               (ph.quantity * (sp.price - ph.avg_buy_price)) AS unrealised_pnl,
               CASE WHEN ph.avg_buy_price > 0
                    THEN ((sp.price - ph.avg_buy_price)/ph.avg_buy_price*100)
                    ELSE 0 END AS pnl_pct
        FROM portfolio_holding ph
        JOIN stock s ON ph.stock_id = s.stock_id
        LEFT JOIN (
            SELECT sp1.stock_id, sp1.price FROM stock_price sp1
            WHERE sp1.as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON ph.stock_id = sp.stock_id
        WHERE ph.investment_account_id=%s
        ORDER BY current_value DESC
    """, (iaid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ════════════════════════════════════════════════════════════════════════════
#  ORDERS  — with SELECT FOR UPDATE + REPEATABLE READ + deadlock retry
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/orders", methods=["POST"])
@require_auth
@retry_on_deadlock(max_retries=3, delay=0.15)
def place_order():
    body           = request.json or {}
    inv_acct_id    = body.get("investment_account_id")
    stock_id       = body.get("stock_id")
    order_type     = str(body.get("order_type", "MARKET")).upper()
    quantity       = body.get("quantity")
    limit_price    = body.get("limit_price")
    side           = str(body.get("side", "")).upper()
    currency_code  = body.get("currency_code", "USD")
    payment_method = body.get("payment_method", "BANK")
    card_id        = body.get("card_id")
    hold_seconds   = _transaction_hold_seconds(body.get("hold_seconds"))

    if not all([inv_acct_id, stock_id, quantity, side]):
        return err("investment_account_id, stock_id, quantity, side are required")
    if order_type not in ("MARKET", "LIMIT"):
        return err("order_type must be MARKET or LIMIT")
    if side not in ("BUY", "SELL"):
        return err("side must be BUY or SELL")
    quantity = float(quantity)
    if quantity <= 0:
        return err("quantity must be positive")
    if limit_price in ("", None):
        limit_price = None
    elif float(limit_price) <= 0:
        return err("limit_price must be positive")
    else:
        limit_price = float(limit_price)
    if order_type == "LIMIT" and limit_price is None:
        return err("limit_price is required for LIMIT orders")

    user = current_user()
    if user["role"] == "CUSTOMER":
        db2 = get_db(); c2 = db2.cursor()
        c2.execute("SELECT customer_id FROM investment_account WHERE investment_account_id=%s", (inv_acct_id,))
        r = c2.fetchone(); c2.close(); db2.close()
        if not r or r[0] != user["customer_id"]:
            return err("Access denied", 403)

    ref_id = "ORD-" + str(uuid.uuid4())[:8].upper()

    # Use REPEATABLE READ for the whole order transaction
    db = get_db(isolation_level="REPEATABLE READ")
    cur = db.cursor()
    try:
        # ── 1. Lock the investment account row ────────────────────────────────
        cur.execute("""
            SELECT ia.investment_account_id, ia.status, ia.customer_id,
                   c.kyc_status
            FROM investment_account ia
            JOIN customer c ON ia.customer_id = c.customer_id
            WHERE ia.investment_account_id=%s FOR UPDATE
        """, (inv_acct_id,))
        ia_row = cur.fetchone()
        if not ia_row:
            raise ValueError("Investment account not found")
        if ia_row[1] != "ACTIVE":
            raise ValueError("Investment account is not active")
        if ia_row[3] != "VERIFIED":
            raise ValueError("KYC not verified — cannot place orders")
        _hold_locked_transaction(hold_seconds)

        # ── 2. Get current price with row lock ────────────────────────────────
        cur.execute("""
            SELECT price FROM stock_price WHERE stock_id=%s
            ORDER BY as_of_time DESC LIMIT 1
        """, (stock_id,))
        price_row = cur.fetchone()
        if not price_row:
            raise ValueError("No price data for this stock")
        market_price = float(price_row[0])
        is_limit_fillable = (
            order_type == "LIMIT" and (
                (side == "BUY" and market_price <= limit_price) or
                (side == "SELL" and market_price >= limit_price)
            )
        )
        should_fill = order_type == "MARKET" or is_limit_fillable
        fill_price = market_price if should_fill else limit_price
        gross = quantity * fill_price
        reserved_amount = (quantity * limit_price) if order_type == "LIMIT" and side == "BUY" and not should_fill else None
        reserved_shares = quantity if order_type == "LIMIT" and side == "SELL" and not should_fill else None
        order_status = "FILLED" if should_fill else "OPEN"

        # ── 4. For SELL: check holdings ───────────────────────────────────────
        h_row = None
        if side == "SELL":
            cur.execute("""
                SELECT holding_id, quantity, blocked_quantity
                FROM portfolio_holding
                WHERE investment_account_id=%s AND stock_id=%s FOR UPDATE
            """, (inv_acct_id, stock_id))
            h_row = cur.fetchone()
            available_qty = float(h_row[1] - h_row[2]) if h_row else 0
            if not h_row or available_qty < quantity:
                avail = available_qty if h_row else 0
                raise ValueError(f"Insufficient shares. Have {avail}, selling {quantity}")

        # ── 5. Insert order ───────────────────────────────────────────────────
        cur.execute("""
            INSERT INTO orders (order_ref_id, investment_account_id, stock_id, order_type,
                                quantity, limit_price, side, currency_code,
                                payment_method, card_id, reserved_amount, reserved_shares, status)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (ref_id, inv_acct_id, stock_id, order_type,
              quantity, limit_price, side, currency_code,
              payment_method, card_id, reserved_amount, reserved_shares, order_status))
        order_id = cur.lastrowid

        if order_status == "OPEN" and side == "SELL":
            cur.execute("""
                UPDATE portfolio_holding
                SET blocked_quantity = blocked_quantity + %s, last_updated = NOW()
                WHERE holding_id=%s
            """, (quantity, h_row[0]))

        # ── 6. Immediate fill for executable MARKET/LIMIT orders ─────────────
        if should_fill:
            inventory_row = _lock_stock_inventory(cur, stock_id)
            if not inventory_row:
                raise ValueError("Stock inventory record not found")
            if side == "BUY":
                if float(inventory_row[2]) < quantity:
                    raise ValueError(f"Only {float(inventory_row[2]):.0f} shares are currently available for this company")
                ba_row = _get_customer_funding_account(cur, ia_row[2], currency_code)
                if not ba_row:
                    raise ValueError("No active bank account found")
                if float(ba_row[1]) < gross:
                    raise ValueError(f"Insufficient funds. Need {gross:.2f}, have {ba_row[1]:.2f} {ba_row[2]}")
                txn_desc = f"Stock purchase - {ref_id}"
                cur.execute("""
                    INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code,
                                          description, reference_type)
                    VALUES (%s,'DEBIT','OUT',%s,%s,%s,'TRADE')
                """, (ba_row[0], gross, ba_row[2], txn_desc))
                cur.execute("""
                    UPDATE stock_inventory
                    SET available_shares = available_shares - %s,
                        last_updated = NOW()
                    WHERE stock_id=%s
                """, (quantity, stock_id))

            cur.execute("""
                INSERT INTO order_fill (order_id, filled_qty, fill_price, currency_code)
                VALUES (%s,%s,%s,%s)
            """, (order_id, quantity, fill_price, currency_code))
            fill_id = cur.lastrowid

            cur.execute("""
                INSERT INTO trade (fill_id, order_id, stock_id, side, quantity, price,
                                   currency_code, gross_value)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            """, (fill_id, order_id, stock_id, side, quantity, fill_price, currency_code, gross))
            trade_id = cur.lastrowid

            if side == "SELL":
                ba_row = _get_customer_funding_account(cur, ia_row[2], currency_code)
                if not ba_row:
                    raise ValueError("No active bank account found to receive sale proceeds")
                txn_desc = f"Stock sale - {ref_id}"
                cur.execute("""
                    INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code,
                                          description, reference_type)
                    VALUES (%s,'CREDIT','IN',%s,%s,%s,'TRADE')
                """, (ba_row[0], gross, ba_row[2], txn_desc))
                if float(inventory_row[2]) + quantity > float(inventory_row[1]):
                    raise ValueError("Market inventory cannot exceed the fixed share count for this company")
                cur.execute("""
                    UPDATE stock_inventory
                    SET available_shares = available_shares + %s,
                        last_updated = NOW()
                    WHERE stock_id=%s
                """, (quantity, stock_id))

            _insert_settlement(cur, trade_id, inv_acct_id, currency_code, payment_method, card_id)

        db.commit()
    except mysql.connector.errors.DatabaseError as e:
        db.rollback()
        if e.errno == 1213:   # ER_LOCK_DEADLOCK — let retry_on_deadlock handle it
            raise
        log.error("Order DB error: %s", e)
        return err(str(e))
    except (mysql.connector.Error, ValueError) as e:
        db.rollback()
        log.error("Order error: %s", e)
        return err(str(e))
    finally:
        try: cur.close()
        except: pass
        try: db.close()
        except: pass

    return jsonify({
        "success": True,
        "order_id": order_id,
        "order_ref_id": ref_id,
        "status": order_status,
        "fill_price": fill_price if should_fill else None,
    }), 201


@app.route("/api/investment-accounts/<int:iaid>/orders", methods=["GET"])
@require_auth
def inv_account_orders(iaid):
    db = get_db(); cur = db.cursor()
    user = current_user()
    if user["role"] == "CUSTOMER":
        cur.execute("SELECT customer_id FROM investment_account WHERE investment_account_id=%s", (iaid,))
        row = cur.fetchone()
        if not row or row[0] != user["customer_id"]:
            cur.close(); db.close()
            return err("Access denied", 403)
    cur.execute("""
        SELECT o.*, s.ticker, s.company_name
        FROM orders o JOIN stock s ON o.stock_id = s.stock_id
        WHERE o.investment_account_id=%s ORDER BY o.created_at DESC
    """, (iaid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ════════════════════════════════════════════════════════════════════════════
#  WATCHLIST
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers/<int:cid>/watchlist", methods=["GET"])
@require_auth
def customer_watchlist(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT wi.item_id, s.stock_id, s.ticker, s.company_name, s.exchange,
               sp.price AS current_price, sp.currency_code
        FROM watchlist w
        JOIN watchlist_item wi ON w.watchlist_id = wi.watchlist_id
        JOIN stock s ON wi.stock_id = s.stock_id
        LEFT JOIN (
            SELECT sp1.stock_id, sp1.price, sp1.currency_code FROM stock_price sp1
            WHERE sp1.as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON s.stock_id = sp.stock_id
        WHERE w.customer_id=%s
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/customers/<int:cid>/watchlist", methods=["POST"])
@require_auth
def add_to_watchlist(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    body = request.json or {}
    sid = body.get("stock_id")
    if not sid:
        return err("stock_id required")
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("SELECT watchlist_id FROM watchlist WHERE customer_id=%s LIMIT 1", (cid,))
        row = cur.fetchone()
        if not row:
            cur.execute("INSERT INTO watchlist (customer_id) VALUES (%s)", (cid,))
            wid = cur.lastrowid
        else:
            wid = row[0]
        cur.execute("INSERT IGNORE INTO watchlist_item (watchlist_id, stock_id) VALUES (%s,%s)", (wid, sid))
        db.commit()
    except mysql.connector.Error as e:
        db.rollback(); return err(str(e))
    finally:
        cur.close(); db.close()
    return ok({"message": "Added to watchlist"})


# ════════════════════════════════════════════════════════════════════════════
#  PRICE ALERTS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers/<int:cid>/alerts", methods=["GET"])
@require_auth
def customer_alerts(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT pa.*, s.ticker, s.company_name, sp.price AS current_price
        FROM price_alert pa
        JOIN stock s ON pa.stock_id = s.stock_id
        LEFT JOIN (
            SELECT sp1.stock_id, sp1.price FROM stock_price sp1
            WHERE sp1.as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON pa.stock_id = sp.stock_id
        WHERE pa.customer_id=%s AND pa.is_active=1
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/alerts", methods=["POST"])
@require_auth
def create_alert():
    body  = request.json or {}
    cid   = body.get("customer_id")
    sid   = body.get("stock_id")
    cond  = body.get("condition")
    price = body.get("trigger_price")
    if not all([cid, sid, cond, price]):
        return err("customer_id, stock_id, condition, trigger_price required")
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != int(cid):
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        INSERT INTO price_alert (customer_id, stock_id, `condition`, trigger_price)
        VALUES (%s,%s,%s,%s)
    """, (cid, sid, cond, price))
    db.commit()
    aid = cur.lastrowid
    cur.close(); db.close()
    return jsonify({"success": True, "alert_id": aid}), 201


# ════════════════════════════════════════════════════════════════════════════
#  AUDIT LOG
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/customers/<int:cid>/audit-log", methods=["GET"])
@require_auth
def customer_audit(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT audit_id AS log_id, customer_id, action AS action_type,
               entity_type AS source_table, entity_id AS record_id,
               new_value AS details, source_time
        FROM audit_log WHERE customer_id=%s ORDER BY source_time DESC LIMIT 100
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ════════════════════════════════════════════════════════════════════════════
#  VIEWS / SUMMARY ENDPOINTS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/views/portfolio-valuation/<int:cid>", methods=["GET"])
@require_auth
def portfolio_valuation(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT
            COALESCE(SUM(ph.quantity * ph.avg_buy_price), 0)               AS total_invested,
            COALESCE(SUM(ph.quantity * sp.price), 0)                       AS total_current_value,
            COALESCE(SUM(ph.quantity * (sp.price - ph.avg_buy_price)), 0)  AS total_pnl,
            COUNT(DISTINCT ph.stock_id)                                    AS num_positions
        FROM portfolio_holding ph
        JOIN investment_account ia ON ph.investment_account_id = ia.investment_account_id
        LEFT JOIN (
            SELECT sp1.stock_id, sp1.price FROM stock_price sp1
            WHERE sp1.as_of_time = (SELECT MAX(as_of_time) FROM stock_price WHERE stock_id = sp1.stock_id)
        ) sp ON ph.stock_id = sp.stock_id
        WHERE ia.customer_id=%s
    """, (cid,))
    data = row_to_dict(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/views/trade-summary/<int:cid>", methods=["GET"])
@require_auth
def trade_summary(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT t.trade_id, t.side, t.quantity, t.price, t.gross_value, t.trade_time,
               s.ticker, s.company_name, o.order_type
        FROM trade t
        JOIN orders o ON t.order_id = o.order_id
        JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
        JOIN stock s ON t.stock_id = s.stock_id
        WHERE ia.customer_id=%s ORDER BY t.trade_time DESC
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/views/daily-usage/<int:cid>", methods=["GET"])
@require_auth
def daily_usage(cid):
    user = current_user()
    if user["role"] == "CUSTOMER" and user["customer_id"] != cid:
        return err("Access denied", 403)
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT usage_id, customer_id, usage_date,
               trades_count AS trade_count, trades_value AS total_trade_volume,
               gross_traded_value, risk_level
        FROM daily_limit_usage WHERE customer_id=%s ORDER BY usage_date DESC LIMIT 30
    """, (cid,))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ════════════════════════════════════════════════════════════════════════════
#  ADMIN ENDPOINTS
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/admin/customers", methods=["GET"])
@require_admin
def admin_list_customers():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT c.customer_id, c.name, c.email, c.phone, c.kyc_status, c.created_at,
               COUNT(DISTINCT ba.bank_account_id) AS bank_accounts,
               COUNT(DISTINCT ia.investment_account_id) AS inv_accounts
        FROM customer c
        LEFT JOIN bank_account ba ON c.customer_id = ba.customer_id
        LEFT JOIN investment_account ia ON c.customer_id = ia.customer_id
        GROUP BY c.customer_id ORDER BY c.customer_id
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/admin/kyc/<int:cid>", methods=["PATCH"])
@require_admin
def admin_update_kyc(cid):
    body   = request.json or {}
    status = body.get("kyc_status")
    if status not in ("PENDING", "VERIFIED", "REJECTED"):
        return err("kyc_status must be PENDING, VERIFIED or REJECTED")
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("UPDATE customer SET kyc_status=%s WHERE customer_id=%s", (status, cid))
        db.commit()
        if cur.rowcount == 0:
            return err("Customer not found", 404)
    except mysql.connector.Error as e:
        db.rollback(); return err(str(e))
    finally:
        cur.close(); db.close()
    return ok({"message": f"KYC status updated to {status}"})


@app.route("/api/admin/settle", methods=["POST"])
@require_admin
def admin_settle():
    """Trigger T+2 settlement stored procedure."""
    db = get_db(); cur = db.cursor()
    try:
        cur.callproc("settle_now")
        db.commit()
    except mysql.connector.Error as e:
        db.rollback(); return err(str(e))
    finally:
        cur.close(); db.close()
    return ok({"message": "Settlement procedure executed"})


@app.route("/api/admin/audit-log", methods=["GET"])
@require_admin
def admin_audit_all():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT al.audit_id AS log_id, al.customer_id, al.stock_id,
               al.action AS action_type, al.entity_type AS source_table,
               al.entity_id AS record_id, al.new_value AS details,
               al.source_time,
               c.name AS customer_name, c.email
        FROM audit_log al
        LEFT JOIN customer c ON al.customer_id = c.customer_id
        ORDER BY al.source_time DESC LIMIT 200
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/admin/daily-usage", methods=["GET"])
@require_admin
def admin_daily_usage():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT dlu.usage_id, dlu.customer_id, dlu.usage_date,
               dlu.trades_count AS trade_count,
               dlu.trades_value AS total_trade_volume,
               dlu.gross_traded_value,
               dlu.risk_level,
               c.name AS customer_name
        FROM daily_limit_usage dlu
        JOIN customer c ON dlu.customer_id = c.customer_id
        ORDER BY dlu.usage_date DESC, dlu.customer_id
        LIMIT 500
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/admin/orders", methods=["GET"])
@require_admin
def admin_all_orders():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT o.*, s.ticker, c.name AS customer_name
        FROM orders o
        JOIN stock s ON o.stock_id = s.stock_id
        JOIN investment_account ia ON o.investment_account_id = ia.investment_account_id
        JOIN customer c ON ia.customer_id = c.customer_id
        ORDER BY o.created_at DESC LIMIT 200
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ════════════════════════════════════════════════════════════════════════════
#  DB INTROSPECTION  (DBMS showcase: triggers, views, indexes, stats, locks)
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/db/stats", methods=["GET"])
@require_auth
def db_stats():
    """Row counts for all tables + DB-level info."""
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT table_name, table_rows, data_length, index_length,
               (data_length + index_length) AS total_size,
               create_time, update_time, engine
        FROM information_schema.tables
        WHERE table_schema = %s
        ORDER BY table_name
    """, (DB_CONFIG["database"],))
    tables = rows_to_list(cur)

    cur.execute("SELECT COUNT(*) FROM customer")
    n_customers = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM orders")
    n_orders = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM trade")
    n_trades = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM bank_txn")
    n_txns = cur.fetchone()[0]

    cur.close(); db.close()
    return ok({
        "tables":      tables,
        "summary": {
            "customers": n_customers,
            "orders":    n_orders,
            "trades":    n_trades,
            "txns":      n_txns,
        }
    })


@app.route("/api/db/triggers", methods=["GET"])
@require_auth
def db_triggers():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT trigger_name, event_manipulation AS event,
               event_object_table AS `table`, action_timing AS timing,
               action_statement AS body
        FROM information_schema.triggers
        WHERE trigger_schema = %s
        ORDER BY trigger_name
    """, (DB_CONFIG["database"],))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/db/views", methods=["GET"])
@require_auth
def db_views():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT table_name AS view_name, view_definition AS definition
        FROM information_schema.views
        WHERE table_schema = %s
        ORDER BY table_name
    """, (DB_CONFIG["database"],))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/db/indexes", methods=["GET"])
@require_auth
def db_indexes():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT table_name, index_name, non_unique,
               GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns,
               index_type
        FROM information_schema.statistics
        WHERE table_schema = %s
        GROUP BY table_name, index_name, non_unique, index_type
        ORDER BY table_name, index_name
    """, (DB_CONFIG["database"],))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/db/procedures", methods=["GET"])
@require_auth
def db_procedures():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT routine_name AS name, routine_type AS type,
               routine_definition AS body, created, last_altered
        FROM information_schema.routines
        WHERE routine_schema = %s
        ORDER BY routine_name
    """, (DB_CONFIG["database"],))
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


@app.route("/api/db/isolation-demo", methods=["POST"])
@require_auth
def isolation_demo():
    """
    Demo endpoint: reads a stock price under different isolation levels.
    Shows how isolation level affects what the session sees.
    """
    body  = request.json or {}
    level = body.get("level", "READ COMMITTED").upper()
    sid   = body.get("stock_id", 1)
    valid = {"READ UNCOMMITTED", "READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"}
    if level not in valid:
        return err(f"level must be one of {valid}")

    db = get_db(isolation_level=level)
    cur = db.cursor()
    try:
        cur.execute("SELECT stock_id, price, as_of_time FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 5", (sid,))
        data = rows_to_list(cur)
        db.commit()
    finally:
        cur.close(); db.close()
    return ok({
        "isolation_level": level,
        "prices":          data,
        "note":            f"Prices read under {level} isolation"
    })


@app.route("/api/db/lock-demo", methods=["POST"])
@require_auth
def lock_demo():
    """
    Demo endpoint: acquires a SELECT ... FOR UPDATE lock on an account balance
    and immediately releases it, demonstrating locking mechanics.
    """
    body = request.json or {}
    aid  = body.get("bank_account_id", 1)
    db = get_db(); cur = db.cursor()
    try:
        cur.execute("START TRANSACTION")
        cur.execute("""
            SELECT bank_account_id, available_balance, blocked_balance
            FROM account_balance WHERE bank_account_id=%s FOR UPDATE
        """, (aid,))
        row = row_to_dict(cur)
        # Immediately commit (release lock)
        db.commit()
    except mysql.connector.Error as e:
        db.rollback(); return err(str(e))
    finally:
        cur.close(); db.close()
    return ok({
        "locked_account": aid,
        "balance":        row,
        "note":           "Row was locked with SELECT FOR UPDATE then immediately released"
    })


# ── NEW: All tables with real-time row counts ─────────────────────────────

@app.route("/api/db/tables", methods=["GET"])
@require_auth
def db_tables():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT
            t.table_name,
            t.table_rows          AS estimated_rows,
            t.engine,
            ROUND(t.data_length  / 1024 / 1024, 4) AS data_mb,
            ROUND(t.index_length / 1024 / 1024, 4) AS index_mb,
            t.create_time,
            t.update_time
        FROM information_schema.tables t
        WHERE t.table_schema = %s
        ORDER BY t.table_name
    """, (DB_CONFIG["database"],))
    rows = rows_to_list(cur)

    # exact COUNT(*) for every table (fast for small DBs)
    for row in rows:
        try:
            cur.execute(f"SELECT COUNT(*) FROM `{row['table_name']}`")
            row["row_count"] = cur.fetchone()[0]
        except Exception:
            row["row_count"] = row.get("estimated_rows") or 0

    cur.close(); db.close()
    return ok(rows)


# ── NEW: Active sessions (multi-user demo) ────────────────────────────────

@app.route("/api/db/active-sessions", methods=["GET"])
@require_auth
def db_active_sessions():
    db = get_db(); cur = db.cursor()
    cur.execute("""
        SELECT
            session_id,
            name,
            email,
            role,
            CASE WHEN customer_id IS NOT NULL THEN customer_id ELSE admin_id END AS user_id,
            CASE WHEN customer_id IS NOT NULL THEN 'CUSTOMER' ELSE 'ADMIN'   END AS user_type,
            created_at,
            last_seen_at,
            expires_at
        FROM auth_session
        WHERE is_active = 1 AND expires_at > UTC_TIMESTAMP()
        ORDER BY last_seen_at DESC
    """)
    data = rows_to_list(cur)
    cur.close(); db.close()
    return ok(data)


# ── NEW: Safe read-only query executor ───────────────────────────────────

@app.route("/api/db/execute-query", methods=["POST"])
@require_auth
def execute_query():
    body = request.json or {}
    sql  = (body.get("sql") or "").strip()
    if not sql:
        return err("SQL query is required")

    # Allow only safe read statements
    upper = sql.upper().lstrip()
    allowed = ("SELECT", "SHOW", "DESCRIBE", "DESC", "EXPLAIN")
    if not any(upper.startswith(kw) for kw in allowed):
        return err("Only SELECT, SHOW, DESCRIBE, and EXPLAIN statements are permitted")

    # Block DML / DDL keywords anywhere in the query
    forbidden = ["DROP ", "DELETE ", "INSERT ", "UPDATE ", "ALTER ", "CREATE ",
                 "TRUNCATE ", "GRANT ", "REVOKE ", "CALL ", "EXEC",
                 "INTO ", "-- ", "/*"]
    for kw in forbidden:
        if kw in upper:
            return err(f"Forbidden keyword detected: {kw.strip()}")

    db = get_db(); cur = db.cursor()
    try:
        cur.execute(sql)
        columns = [d[0] for d in (cur.description or [])]
        rows    = rows_to_list(cur)
        return ok({"columns": columns, "rows": rows, "row_count": len(rows)})
    except mysql.connector.Error as e:
        return err(str(e))
    finally:
        cur.close(); db.close()


# ════════════════════════════════════════════════════════════════════════════
#  TASK 6 — TRANSACTION DEMO ENDPOINTS
#  Each endpoint runs a self-contained scenario and returns a structured
#  JSON result that the frontend "Txn Demo" tab renders as a live proof.
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/db/demo/overdraft", methods=["POST"])
@require_auth
def demo_overdraft():
    """
    Scenario 1 — Trigger enforcement: BEFORE INSERT on bank_txn blocks overdraft.
    Uses account #5 (David Lee, ~$12 k balance). Attempts a $50 000 withdrawal.
    trg_check_balance_before_txn fires SIGNAL SQLSTATE '45000' → rollback.
    Balance stays unchanged.
    """
    ACCT = 5
    # ── read balance before ───────────────────────────────────────────────────
    c = get_db(); cur = c.cursor()
    c.start_transaction()
    cur.execute("SELECT available_balance, currency_code FROM account_balance WHERE bank_account_id=%s", (ACCT,))
    row = cur.fetchone()
    bal_before = float(row[0]); ccy = row[1]
    c.rollback(); cur.close(); c.close()

    # ── attempt the overdraft ─────────────────────────────────────────────────
    trigger_fired = False; error_msg = ""
    c2 = get_db(); cur2 = c2.cursor()
    c2.start_transaction()
    try:
        cur2.execute("""
            INSERT INTO bank_txn
                (bank_account_id, txn_type, direction, amount, currency_code,
                 description, reference_type)
            VALUES (%s,'DEBIT','OUT',50000.00,%s,'[DEMO] Overdraft attempt','WITHDRAWAL')
        """, (ACCT, ccy))
        c2.commit()
    except mysql.connector.errors.DatabaseError as e:
        trigger_fired = True
        error_msg = e.msg
        c2.rollback()
    finally:
        cur2.close(); c2.close()

    # ── read balance after ────────────────────────────────────────────────────
    c3 = get_db(); cur3 = c3.cursor()
    cur3.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s", (ACCT,))
    bal_after = float(cur3.fetchone()[0])
    cur3.close(); c3.close()

    return ok({
        "scenario": "Trigger Enforcement — Overdraft Blocked",
        "trigger_name": "trg_check_balance_before_txn",
        "trigger_timing": "BEFORE INSERT ON bank_txn",
        "trigger_rule": "IF direction='OUT' AND available_balance < amount → SIGNAL SQLSTATE '45000'",
        "account_id": ACCT,
        "attempted_withdrawal": 50000.0,
        "balance_before": bal_before,
        "balance_after": bal_after,
        "currency": ccy,
        "trigger_fired": trigger_fired,
        "error_message": error_msg,
        "balance_unchanged": abs(bal_before - bal_after) < 0.01,
    })


@app.route("/api/db/demo/concurrent-lock", methods=["POST"])
@require_auth
def demo_concurrent_lock():
    """
    Scenario 2 — SELECT … FOR UPDATE row-level locking.
    Sequential proof using FOR UPDATE NOWAIT:
      Phase 1 — Session A acquires the exclusive row lock (FOR UPDATE).
      Phase 2 — Session B immediately tries FOR UPDATE NOWAIT → fails instantly
                 (proves the lock IS there and IS blocking).
      Phase 3 — Sleep 5 s while frontend shows countdown.
      Phase 4 — Session A commits → lock released.
      Phase 5 — Session B tries NOWAIT again → succeeds instantly
                 (proves the lock IS gone after A committed).
    Net balance change = 0 (read-only demo, both connections rollback/read-only).
    """
    ACCT = 1
    phases = []

    # ── Phase 1: Session A acquires FOR UPDATE ────────────────────────────────
    conn_a = get_db(); conn_a.start_transaction(); cur_a = conn_a.cursor()
    cur_a.execute(
        "SELECT available_balance, currency_code FROM account_balance "
        "WHERE bank_account_id=%s FOR UPDATE", (ACCT,))
    row = cur_a.fetchone(); bal = float(row[0]); ccy = row[1]
    phases.append({
        "phase": 1, "session": "A", "status": "LOCK_ACQUIRED",
        "message": f"FOR UPDATE lock acquired on account #{ACCT} — balance = ${bal:,.2f} {ccy}",
    })

    # ── Phase 2: Session B tries NOWAIT — must fail (row is locked by A) ─────
    conn_b1 = get_db(); conn_b1.start_transaction(); cur_b1 = conn_b1.cursor()
    b_blocked = False; b_error = ""
    try:
        cur_b1.execute(
            "SELECT available_balance FROM account_balance "
            "WHERE bank_account_id=%s FOR UPDATE NOWAIT", (ACCT,))
        cur_b1.fetchone()
        phases.append({
            "phase": 2, "session": "B", "status": "UNEXPECTED_SUCCESS",
            "message": "Session B acquired lock — row was NOT held (unexpected!).",
        })
    except mysql.connector.errors.DatabaseError as e:
        b_blocked = True; b_error = e.msg
        phases.append({
            "phase": 2, "session": "B", "status": "BLOCKED",
            "error": e.msg,
            "message": "FOR UPDATE NOWAIT failed immediately — row IS exclusively locked by Session A.",
        })
    finally:
        conn_b1.rollback(); cur_b1.close(); conn_b1.close()

    # ── Phase 3: Hold for 5 s — countdown runs on the frontend ───────────────
    time.sleep(5)

    # ── Phase 4: Session A commits → exclusive lock released ─────────────────
    conn_a.rollback(); cur_a.close(); conn_a.close()   # rollback = no balance change
    phases.append({
        "phase": 3, "session": "A", "status": "COMMITTED",
        "message": f"Session A committed — FOR UPDATE lock on account #{ACCT} is now released.",
    })

    # ── Phase 5: Session B tries NOWAIT again — must succeed now ─────────────
    conn_b2 = get_db(); conn_b2.start_transaction(); cur_b2 = conn_b2.cursor()
    try:
        cur_b2.execute(
            "SELECT available_balance FROM account_balance "
            "WHERE bank_account_id=%s FOR UPDATE NOWAIT", (ACCT,))
        row2 = cur_b2.fetchone(); bal2 = float(row2[0])
        phases.append({
            "phase": 4, "session": "B", "status": "ACQUIRED",
            "message": f"FOR UPDATE NOWAIT succeeded instantly — lock acquired. balance = ${bal2:,.2f} {ccy}",
        })
    except mysql.connector.errors.DatabaseError as e:
        phases.append({
            "phase": 4, "session": "B", "status": "STILL_BLOCKED",
            "error": e.msg,
            "message": f"Unexpected: still blocked after A committed — {e.msg}",
        })
    finally:
        conn_b2.rollback(); cur_b2.close(); conn_b2.close()

    return ok({
        "scenario": "SELECT FOR UPDATE — Row-Level Locking",
        "account_id": ACCT,
        "lock_type": "FOR UPDATE (exclusive row lock)",
        "nowait_note": "NOWAIT makes the lock attempt fail IMMEDIATELY if the row is busy — used here to prove the lock EXISTS without a long wait.",
        "session_b_was_blocked": b_blocked,
        "block_error": b_error,
        "phases": phases,
        "key_insight": (
            "BEFORE Session A committed → Session B's NOWAIT failed instantly (lock IS there). "
            "AFTER Session A committed → Session B's NOWAIT succeeded instantly (lock IS gone). "
            "This is the same FOR UPDATE pattern used in every trade, deposit, and transfer."
        ),
    })


@app.route("/api/db/demo/repeatable-read", methods=["POST"])
@require_auth
def demo_repeatable_read():
    """
    Scenario 3 — REPEATABLE READ isolation.
    Order-session opens a REPEATABLE READ transaction and reads AAPL's price.
    While it is running, the market-worker session commits a new (higher) price.
    Order-session reads the price again — gets the SAME value as the first read.
    Proves the snapshot is stable for the full duration of the transaction.
    """
    STOCK = 1    # AAPL

    # current price
    c0 = get_db(); cur0 = c0.cursor()
    cur0.execute(
        "SELECT price FROM stock_price WHERE stock_id=%s "
        "ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
    price_before = float(cur0.fetchone()[0])
    cur0.close(); c0.close()

    injected_price = round(price_before * 1.06, 2)   # +6 % surge
    results = {}

    def order_session():
        """Long-running order transaction at REPEATABLE READ."""
        c = get_db(isolation_level="REPEATABLE READ")
        cur = c.cursor()
        cur.execute(
            "SELECT price FROM stock_price WHERE stock_id=%s "
            "ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
        results["read_1"] = float(cur.fetchone()[0])
        time.sleep(1.5)     # market injector commits while we sleep
        cur.execute(
            "SELECT price FROM stock_price WHERE stock_id=%s "
            "ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
        results["read_2"] = float(cur.fetchone()[0])
        c.rollback(); cur.close(); c.close()

    def market_injector():
        """Commits a new price while the order session is mid-transaction."""
        time.sleep(0.6)
        c = get_db(); cur = c.cursor(); c.start_transaction()
        cur.execute(
            "INSERT INTO stock_price (stock_id, price, currency_code) "
            "VALUES (%s, %s, 'USD')", (STOCK, injected_price))
        c.commit(); cur.close(); c.close()

    t1 = threading.Thread(target=order_session,  daemon=True)
    t2 = threading.Thread(target=market_injector, daemon=True)
    t1.start(); t2.start()
    t1.join();  t2.join()

    consistent = abs((results.get("read_1") or 0) - (results.get("read_2") or 0)) < 0.001

    return ok({
        "scenario": "REPEATABLE READ — Consistent Snapshot",
        "stock": "AAPL (stock_id=1)",
        "isolation_level": "REPEATABLE READ",
        "price_at_txn_start": results.get("read_1"),
        "price_injected_while_txn_open": injected_price,
        "price_at_second_read": results.get("read_2"),
        "snapshot_consistent": consistent,
        "explanation": (
            "The order session's snapshot was frozen at the first read. "
            "Even after the market worker committed a new price, the order "
            "session still saw the original value — MVCC in action."
        ),
    })


@app.route("/api/db/demo/deadlock", methods=["POST"])
@require_auth
def demo_deadlock():
    """
    Scenario 4 — Deliberate deadlock + retry decorator.
    Txn-1 locks account #1 then tries to lock account #3.
    Txn-2 locks account #3 then tries to lock account #1.
    → Circular dependency → MySQL detects it and kills one victim (errno 1213).
    TradeVault's @retry_on_deadlock retries the victim transparently.
    """
    ACCT_A, ACCT_B = 1, 3
    results  = {"victim": None, "winner": None, "error": None}
    res_lock = threading.Lock()
    ev_a     = threading.Event()
    ev_b     = threading.Event()

    def txn_1():
        c = get_db(); c.start_transaction(); cur = c.cursor()
        cur.execute(
            "SELECT available_balance FROM account_balance "
            "WHERE bank_account_id=%s FOR UPDATE", (ACCT_A,))
        cur.fetchall()
        ev_a.set();  ev_b.wait();  time.sleep(0.15)
        try:
            cur.execute(
                "SELECT available_balance FROM account_balance "
                "WHERE bank_account_id=%s FOR UPDATE", (ACCT_B,))
            cur.fetchall()
            with res_lock: results["winner"] = "Txn-1"
            c.rollback()
        except mysql.connector.errors.DatabaseError as e:
            with res_lock:
                results["victim"] = "Txn-1"
                results["error"]  = e.msg
            c.rollback()
        finally:
            cur.close(); c.close()

    def txn_2():
        c = get_db(); c.start_transaction(); cur = c.cursor()
        cur.execute(
            "SELECT available_balance FROM account_balance "
            "WHERE bank_account_id=%s FOR UPDATE", (ACCT_B,))
        cur.fetchall()
        ev_b.set();  ev_a.wait();  time.sleep(0.15)
        try:
            cur.execute(
                "SELECT available_balance FROM account_balance "
                "WHERE bank_account_id=%s FOR UPDATE", (ACCT_A,))
            cur.fetchall()
            with res_lock: results["winner"] = "Txn-2"
            c.rollback()
        except mysql.connector.errors.DatabaseError as e:
            with res_lock:
                results["victim"] = "Txn-2"
                results["error"]  = e.msg
            c.rollback()
        finally:
            cur.close(); c.close()

    t1 = threading.Thread(target=txn_1, daemon=True)
    t2 = threading.Thread(target=txn_2, daemon=True)
    t1.start(); t2.start()
    t1.join();  t2.join()

    return ok({
        "scenario": "Deadlock Detection & Retry",
        "accounts_involved": [ACCT_A, ACCT_B],
        "lock_cycle": (
            f"Txn-1 holds lock(account#{ACCT_A}) → wants lock(account#{ACCT_B}) | "
            f"Txn-2 holds lock(account#{ACCT_B}) → wants lock(account#{ACCT_A}) | "
            "Circular dependency formed!"
        ),
        "mysql_errno": 1213,
        "deadlock_detected": results["victim"] is not None,
        "victim": results["victim"],
        "winner": results["winner"],
        "mysql_error": results["error"],
        "retry_mechanism": (
            "@retry_on_deadlock(max_retries=3, delay=0.15) wraps every "
            "order/transfer function. When errno=1213 is raised, it sleeps "
            "delay*(attempt+1) seconds and retries automatically — "
            "no data is lost and the client never sees the error."
        ),
    })


@app.route("/api/db/demo/atomicity", methods=["POST"])
@require_auth
def demo_atomicity():
    """
    Scenario 5 — Atomicity: partial failure → full rollback.
    Step 1: Directly deducts $1 000 from account #6's balance (UPDATE).
    Step 2: Attempts to INSERT a trade row with stock_id=9999 (does not exist).
            → Foreign key violation raised.
    The entire transaction is rolled back — Step 1's deduction is also undone.
    Balance is exactly the same before and after.
    """
    ACCT = 6    # Frank Garcia — $300 k balance

    # read balance before
    c = get_db(); cur = c.cursor()
    cur.execute(
        "SELECT available_balance, currency_code "
        "FROM account_balance WHERE bank_account_id=%s", (ACCT,))
    row = cur.fetchone(); bal_before = float(row[0]); ccy = row[1]
    cur.close(); c.close()

    steps      = []
    rollback_reason = None

    c2 = get_db(); cur2 = c2.cursor()
    c2.start_transaction()
    try:
        cur2.execute(
            "UPDATE account_balance "
            "SET available_balance = available_balance - 1000 "
            "WHERE bank_account_id=%s AND currency_code=%s", (ACCT, ccy))
        steps.append({
            "step": 1,
            "sql":    f"UPDATE account_balance SET available_balance = available_balance - 1000 WHERE bank_account_id={ACCT}",
            "status": "SUCCESS",
            "note":   "Balance deducted in memory (not yet committed)",
        })

        # This will fail: stock_id=9999 does not exist → FK violation
        cur2.execute(
            "INSERT INTO trade "
            "  (fill_id, order_id, stock_id, side, quantity, price, currency_code, gross_value) "
            "VALUES (99999, 99999, 9999, 'BUY', 1, 1000.00, %s, 1000.00)", (ccy,))
        steps.append({
            "step": 2,
            "sql":    "INSERT INTO trade (..., stock_id=9999, ...) VALUES (...)",
            "status": "SUCCESS",
            "note":   "",
        })
        c2.commit()
    except mysql.connector.errors.DatabaseError as e:
        rollback_reason = e.msg
        steps.append({
            "step": 2,
            "sql":    "INSERT INTO trade (..., stock_id=9999, ...) VALUES (...)",
            "status": "FAILED",
            "note":   e.msg[:120],
        })
        c2.rollback()
    finally:
        cur2.close(); c2.close()

    # read balance after
    c3 = get_db(); cur3 = c3.cursor()
    cur3.execute(
        "SELECT available_balance FROM account_balance WHERE bank_account_id=%s", (ACCT,))
    bal_after = float(cur3.fetchone()[0])
    cur3.close(); c3.close()

    return ok({
        "scenario": "Atomicity — Partial Failure → Full Rollback",
        "account_id": ACCT,
        "currency": ccy,
        "transaction_steps": steps,
        "rollback_reason": rollback_reason,
        "balance_before": bal_before,
        "balance_after":  bal_after,
        "rolled_back": abs(bal_before - bal_after) < 0.01,
        "explanation": (
            "Step 1 succeeded in-transaction (balance deducted). "
            "Step 2 raised a FK violation. MySQL rolled back the entire "
            "transaction atomically — Step 1 was also undone. "
            "ACID guarantee: either ALL steps commit or NONE do."
        ),
    })


# ════════════════════════════════════════════════════════════════════════════
#  HEALTH CHECK
# ════════════════════════════════════════════════════════════════════════════

@app.route("/api/health", methods=["GET"])
def health():
    try:
        db = get_db(); cur = db.cursor()
        cur.execute("SELECT VERSION()")
        version = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM customer")
        n = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM auth_session WHERE is_active=1 AND expires_at > UTC_TIMESTAMP()")
        active_sessions = cur.fetchone()[0]
        cur.close(); db.close()
        return ok({
            "db": "connected",
            "mysql_version": version,
            "customers": n,
            "active_sessions": active_sessions,
            "market_interval_seconds": MARKET_UPDATE_INTERVAL_SECONDS,
        })
    except Exception as e:
        return err(str(e), 500)


if __name__ == "__main__":
    start_background_workers()
    app.run(host="0.0.0.0", port=8000, debug=True, use_reloader=False, threaded=True)
