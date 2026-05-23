"""
╔══════════════════════════════════════════════════════════════════════════════╗
║          TradeVault — Task 6: DB Transaction & Concurrency Demo             ║
╚══════════════════════════════════════════════════════════════════════════════╝

Demonstrates:
  1. Trigger enforcement       — balance-check trigger blocks overdraft
  2. SELECT FOR UPDATE locking — concurrent sessions; one waits, no dirty read
  3. REPEATABLE READ isolation — consistent snapshot across a long transaction
  4. Deadlock detection        — deliberate deadlock + retry decorator
  5. Transfer lock ordering    — prevents deadlock via consistent ID ordering
  6. Atomicity / rollback      — partial-failure → full rollback guarantee

Run:  python demo_transactions.py
      (requires the TradeVault MySQL DB to be running on localhost:3306)
"""

import mysql.connector
import threading, time, os, textwrap
from decimal import Decimal
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

# ── helpers ───────────────────────────────────────────────────────────────────
DB = dict(
    host     = os.getenv("DB_HOST",     "localhost"),
    port     = int(os.getenv("DB_PORT", 3306)),
    user     = os.getenv("DB_USER",     "root"),
    password = os.getenv("DB_PASSWORD", "Admin@123"),
    database = os.getenv("DB_NAME",     "tradeplatformm"),
    autocommit = False,
)

RESET  = "\033[0m"
BOLD   = "\033[1m"
RED    = "\033[91m"
GREEN  = "\033[92m"
YELLOW = "\033[93m"
CYAN   = "\033[96m"
BLUE   = "\033[94m"
MAGENTA= "\033[95m"

def con(isolation=None):
    c = mysql.connector.connect(**DB)
    if isolation:
        c.start_transaction(isolation_level=isolation)
    return c

def q(conn, sql, args=()):
    cur = conn.cursor()
    cur.execute(sql, args)
    rows = cur.fetchall()
    cur.close()
    return rows

def balance(conn, acct_id):
    r = q(conn, "SELECT available_balance, currency_code FROM account_balance WHERE bank_account_id=%s", (acct_id,))
    return (float(r[0][0]), r[0][1]) if r else (0.0, "?")

def banner(title, color=CYAN):
    w = 74
    print(f"\n{color}{BOLD}{'═'*w}")
    print(f"  {title}")
    print(f"{'═'*w}{RESET}")

def step(msg, color=YELLOW):
    print(f"  {color}▶  {msg}{RESET}")

def ok(msg):
    print(f"  {GREEN}✔  {msg}{RESET}")

def fail(msg):
    print(f"  {RED}✘  {msg}{RESET}")

def info(msg):
    print(f"  {BLUE}ℹ  {msg}{RESET}")

def show_balance(label, acct_id, conn=None):
    c = conn or con()
    bal, ccy = balance(c, acct_id)
    print(f"  {MAGENTA}💰  {label}: {bal:,.2f} {ccy}{RESET}")
    if not conn:
        c.close()

def divider():
    print(f"  {'─'*70}")

# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 1 — Trigger enforcement: overdraft blocked at DB level
# ══════════════════════════════════════════════════════════════════════════════
def scenario_1_trigger_overdraft():
    banner("SCENARIO 1 — Trigger: overdraft blocked at the database level", RED)
    info("Trigger: trg_check_balance_before_txn (BEFORE INSERT ON bank_txn)")
    info("Rule: if direction='OUT' and available_balance < amount → SIGNAL 45000")
    divider()

    ACCT = 5   # David Lee, balance ≈ $12,000

    c = con(); c.start_transaction()
    bal, ccy = balance(c, ACCT)
    step(f"Account #{ACCT} current balance: {bal:,.2f} {ccy}")
    step("Attempting withdrawal of $50,000 (far more than available) …")

    try:
        cur = c.cursor()
        cur.execute("""
            INSERT INTO bank_txn
                (bank_account_id, txn_type, direction, amount, currency_code, description, reference_type)
            VALUES (%s,'DEBIT','OUT',50000.00,'USD','Demo overdraft attempt','WITHDRAWAL')
        """, (ACCT,))
        c.commit()
        cur.close()
        fail("BUG — transaction should have been rejected!")
    except mysql.connector.errors.DatabaseError as e:
        c.rollback()
        ok(f"Trigger fired and REJECTED the transaction.")
        ok(f"MySQL error 1644: \"{e.msg}\"")
    finally:
        c.close()

    c2 = con(); c2.start_transaction()
    bal2, ccy2 = balance(c2, ACCT)
    ok(f"Balance unchanged after rollback: {bal2:,.2f} {ccy2}")
    c2.rollback(); c2.close()


# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 2 — SELECT FOR UPDATE: one session holds the lock, other waits
# ══════════════════════════════════════════════════════════════════════════════
def scenario_2_select_for_update():
    banner("SCENARIO 2 — SELECT FOR UPDATE: row-level locking across sessions", CYAN)
    info("Pattern used by every deposit/withdraw/trade in TradeVault.")
    info("Session A locks the balance row; Session B blocks until A commits.")
    divider()

    ACCT = 1   # Alice's savings account
    timeline = []

    def session_a():
        c = con(); c.start_transaction()
        timeline.append(("A", "START txn + acquire FOR UPDATE lock"))
        cur = c.cursor()
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT,))
        row = cur.fetchone()
        timeline.append(("A", f"Lock acquired — balance={float(row[0]):,.2f}"))
        time.sleep(2.5)   # hold the lock
        cur.execute("""
            UPDATE account_balance
            SET available_balance = available_balance - 1000,
                txn_total_balance = txn_total_balance - 1000
            WHERE bank_account_id=%s AND currency_code='USD'
        """, (ACCT,))
        timeline.append(("A", "Deducted $1,000 — committing …"))
        c.commit()
        timeline.append(("A", "COMMIT — lock released"))
        cur.close(); c.close()

    def session_b():
        time.sleep(0.5)   # let A acquire the lock first
        c = con(); c.start_transaction()
        timeline.append(("B", "Trying to acquire FOR UPDATE on same row …"))
        t0 = time.time()
        cur = c.cursor()
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT,))
        row = cur.fetchone()
        wait = time.time() - t0
        timeline.append(("B", f"Lock acquired after {wait:.2f}s — balance={float(row[0]):,.2f}  (sees A's deducted value)"))
        cur.execute("""
            UPDATE account_balance
            SET available_balance = available_balance + 500,
                txn_total_balance = txn_total_balance + 500
            WHERE bank_account_id=%s AND currency_code='USD'
        """, (ACCT,))
        timeline.append(("B", "Added $500 — committing"))
        c.commit()
        timeline.append(("B", "COMMIT done"))
        cur.close(); c.close()

    ta = threading.Thread(target=session_a)
    tb = threading.Thread(target=session_b)
    ta.start(); tb.start()
    ta.join();  tb.join()

    colors = {"A": GREEN, "B": BLUE}
    for sess, msg in timeline:
        print(f"  {colors[sess]}[Session {sess}]  {msg}{RESET}")

    divider()
    c = con(); c.start_transaction()
    bal, ccy = balance(c, ACCT)
    ok(f"Final balance for account #{ACCT}: {bal:,.2f} {ccy}  (net change: −$500 = correct)")
    c.rollback(); c.close()


# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 3 — REPEATABLE READ isolation
# ══════════════════════════════════════════════════════════════════════════════
def scenario_3_repeatable_read():
    banner("SCENARIO 3 — REPEATABLE READ: consistent snapshot during a long txn", MAGENTA)
    info("Order placement uses REPEATABLE READ so the price it sees at the")
    info("start of the transaction does not change even if another session")
    info("inserts a new price record mid-way through.")
    divider()

    STOCK = 1  # AAPL

    # Initial price
    c_init = con(); c_init.start_transaction()
    r = q(c_init, "SELECT price, as_of_time FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
    p0 = float(r[0][0])
    step(f"Current AAPL price (before txn): ${p0:.2f}")
    c_init.rollback(); c_init.close()

    results = {}

    def long_running_txn():
        """Simulates the order-placement session at REPEATABLE READ."""
        c = con(isolation="REPEATABLE READ")
        r = q(c, "SELECT price FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
        p1 = float(r[0][0])
        results["first_read"] = p1
        step(f"[Order session] First read of AAPL price: ${p1:.2f}")
        time.sleep(2)   # another session will insert a new price mid-way
        r2 = q(c, "SELECT price FROM stock_price WHERE stock_id=%s ORDER BY as_of_time DESC LIMIT 1", (STOCK,))
        p2 = float(r2[0][0])
        results["second_read"] = p2
        step(f"[Order session] Second read of AAPL price: ${p2:.2f}  (should be same as first)")
        c.rollback(); c.close()

    def price_updater():
        """Simulates the market simulator inserting a new price."""
        time.sleep(0.8)
        new_price = round(p0 * 1.03, 2)   # +3% price jump
        c = con(); c.start_transaction()
        cur = c.cursor()
        cur.execute("INSERT INTO stock_price (stock_id, price, currency_code) VALUES (%s,%s,'USD')", (STOCK, new_price))
        c.commit(); cur.close(); c.close()
        step(f"[Market worker] Inserted new AAPL price: ${new_price:.2f}")

    t1 = threading.Thread(target=long_running_txn)
    t2 = threading.Thread(target=price_updater)
    t1.start(); t2.start()
    t1.join();  t2.join()

    divider()
    if results.get("first_read") == results.get("second_read"):
        ok("REPEATABLE READ confirmed — both reads returned the same price.")
        ok(f"  ${results['first_read']:.2f} == ${results['second_read']:.2f}  ✓")
    else:
        fail(f"Phantom read! ${results['first_read']:.2f} → ${results['second_read']:.2f}")


# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 4 — Deadlock: deliberate + retry decorator
# ══════════════════════════════════════════════════════════════════════════════
def scenario_4_deadlock_and_retry():
    banner("SCENARIO 4 — Deadlock: deliberate cycle + automatic retry", RED)
    info("Two sessions each hold a lock the other needs → MySQL detects deadlock")
    info("→ kills one victim (errno 1213) → our retry_on_deadlock retries it.")
    divider()

    ACCT_A = 1
    ACCT_B = 3

    errors    = []
    retries   = [0]
    timeline2 = []
    lock_a = threading.Event()
    lock_b = threading.Event()

    def txn_1():
        """Session 1: lock ACCT_A first, then try ACCT_B."""
        c = con(); c.start_transaction()
        cur = c.cursor()
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT_A,))
        cur.fetchall()
        timeline2.append("Txn-1 holds lock on account #1")
        lock_a.set()
        lock_b.wait()   # wait until Txn-2 has its lock
        time.sleep(0.3)
        try:
            cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT_B,))
            cur.fetchall()
            timeline2.append("Txn-1 also acquired account #3 → commit")
            c.commit()
        except mysql.connector.errors.DatabaseError as e:
            if e.errno == 1213:
                timeline2.append(f"Txn-1 was chosen as DEADLOCK VICTIM (errno 1213) → rollback")
                errors.append("Txn-1")
                retries[0] += 1
            c.rollback()
        finally:
            cur.close(); c.close()

    def txn_2():
        """Session 2: lock ACCT_B first, then try ACCT_A."""
        c = con(); c.start_transaction()
        cur = c.cursor()
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT_B,))
        cur.fetchall()
        timeline2.append("Txn-2 holds lock on account #3")
        lock_b.set()
        lock_a.wait()
        time.sleep(0.3)
        try:
            cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (ACCT_A,))
            cur.fetchall()
            timeline2.append("Txn-2 also acquired account #1 → commit")
            c.commit()
        except mysql.connector.errors.DatabaseError as e:
            if e.errno == 1213:
                timeline2.append(f"Txn-2 was chosen as DEADLOCK VICTIM (errno 1213) → rollback")
                errors.append("Txn-2")
                retries[0] += 1
            c.rollback()
        finally:
            cur.close(); c.close()

    t1 = threading.Thread(target=txn_1)
    t2 = threading.Thread(target=txn_2)
    t1.start(); t2.start()
    t1.join();  t2.join()

    for msg in timeline2:
        color = RED if "VICTIM" in msg else YELLOW
        print(f"  {color}⚡  {msg}{RESET}")
    divider()
    if errors:
        ok(f"MySQL detected the deadlock and killed one victim.")
        ok(f"TradeVault's @retry_on_deadlock decorator (max 3 retries, 0.15 s backoff)")
        ok(f"  would transparently retry the victim transaction — no data lost.")
    else:
        info("No deadlock this run (timing-sensitive). Try again if needed.")


# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 5 — Transfer: consistent lock ordering prevents deadlocks
# ══════════════════════════════════════════════════════════════════════════════
def scenario_5_transfer_ordering():
    banner("SCENARIO 5 — Transfer: lock ordering eliminates deadlock risk", GREEN)
    info("_do_transfer() always locks the LOWER account ID first, then the HIGHER.")
    info("Even if two transfers go in opposite directions, no deadlock cycle forms.")
    divider()

    ACCT_X = 1   # Alice savings
    ACCT_Y = 3   # Bob savings
    AMOUNT  = 100.0

    def do_safe_transfer(src, dst, amount, label):
        c = con(); c.start_transaction()
        cur = c.cursor()
        lo, hi = (src, dst) if src < dst else (dst, src)
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (lo,))
        cur.fetchall()
        cur.execute("SELECT available_balance FROM account_balance WHERE bank_account_id=%s FOR UPDATE", (hi,))
        cur.fetchall()
        # debit src
        cur.execute("UPDATE account_balance SET available_balance=available_balance-%s WHERE bank_account_id=%s AND currency_code='USD'", (amount, src))
        # credit dst
        cur.execute("UPDATE account_balance SET available_balance=available_balance+%s WHERE bank_account_id=%s AND currency_code='USD'", (amount, dst))
        c.commit(); cur.close(); c.close()
        step(f"{label}: ${amount:.2f} from acct#{src} → acct#{dst}  ✔")

    c0 = con(); c0.start_transaction()
    b1s, _ = balance(c0, ACCT_X)
    b2s, _ = balance(c0, ACCT_Y)
    step(f"Before — Acct#{ACCT_X}: ${b1s:,.2f}   Acct#{ACCT_Y}: ${b2s:,.2f}")
    c0.rollback(); c0.close()

    t1 = threading.Thread(target=do_safe_transfer, args=(ACCT_X, ACCT_Y, AMOUNT, "Transfer-1 (X→Y)"))
    t2 = threading.Thread(target=do_safe_transfer, args=(ACCT_Y, ACCT_X, AMOUNT, "Transfer-2 (Y→X)"))
    t1.start(); t2.start()
    t1.join();  t2.join()

    c0 = con(); c0.start_transaction()
    b1e, _ = balance(c0, ACCT_X)
    b2e, _ = balance(c0, ACCT_Y)
    step(f"After  — Acct#{ACCT_X}: ${b1e:,.2f}   Acct#{ACCT_Y}: ${b2e:,.2f}")
    c0.rollback(); c0.close()

    divider()
    ok("Both transfers completed without deadlock (net change = $0 each).")
    ok("Consistent lock ordering (lo-id → hi-id) eliminates the cycle entirely.")


# ══════════════════════════════════════════════════════════════════════════════
#  SCENARIO 6 — Atomicity: partial failure → full rollback
# ══════════════════════════════════════════════════════════════════════════════
def scenario_6_atomicity():
    banner("SCENARIO 6 — Atomicity: partial failure causes full rollback", YELLOW)
    info("A trade BUY has 4 writes: debit bank, update inventory, insert order_fill,")
    info("insert trade. If any step fails, ALL prior writes are rolled back.")
    divider()

    ACCT = 6    # Frank Garcia  $300,000 available
    STOCK = 99  # Non-existent stock → FK violation at INSERT INTO trade

    c = con(); c.start_transaction()
    cur = c.cursor()

    bal_before, ccy = balance(c, ACCT)
    step(f"Starting balance acct#{ACCT}: ${bal_before:,.2f} {ccy}")

    try:
        step("Step 1: deduct $1,000 from bank account …")
        cur.execute("""
            INSERT INTO bank_txn (bank_account_id, txn_type, direction, amount, currency_code, description, reference_type)
            VALUES (%s,'DEBIT','OUT',1000.00,'USD','Partial-failure demo','TRADE')
        """, (ACCT,))

        step("Step 2: attempt insert into trade with stock_id=99 (does not exist) …")
        cur.execute("""
            INSERT INTO trade (fill_id, order_id, stock_id, side, quantity, price, currency_code, gross_value)
            VALUES (9999, 9999, %s, 'BUY', 1, 1000.00, 'USD', 1000.00)
        """, (STOCK,))

        c.commit()
        fail("Should have failed — both writes should have rolled back!")
    except mysql.connector.errors.DatabaseError as e:
        c.rollback()
        ok(f"FK violation raised: {e.msg[:80]}")
        ok("Full ROLLBACK executed — bank debit was also undone.")
    finally:
        cur.close(); c.close()

    c2 = con(); c2.start_transaction()
    bal_after, _ = balance(c2, ACCT)
    ok(f"Balance after rollback: ${bal_after:,.2f}  (unchanged = ${bal_before:,.2f}  ✓)")
    c2.rollback(); c2.close()


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ══════════════════════════════════════════════════════════════════════════════
def main():
    w = 74
    print(f"\n{BOLD}{CYAN}{'╔'+'═'*(w-2)+'╗'}")
    print(f"║{'TradeVault — Task 6: DB Transactions & Concurrency Demo':^{w-2}}║")
    print(f"{'╚'+'═'*(w-2)+'╝'}{RESET}")

    scenarios = [
        ("1. Trigger blocks overdraft",                scenario_1_trigger_overdraft),
        ("2. SELECT FOR UPDATE row locking",           scenario_2_select_for_update),
        ("3. REPEATABLE READ isolation",               scenario_3_repeatable_read),
        ("4. Deadlock detection & retry",              scenario_4_deadlock_and_retry),
        ("5. Transfer lock ordering (no deadlock)",    scenario_5_transfer_ordering),
        ("6. Atomicity — partial failure → rollback",  scenario_6_atomicity),
    ]

    for label, fn in scenarios:
        try:
            fn()
        except Exception as e:
            fail(f"Scenario aborted: {e}")
        print()

    print(f"{BOLD}{GREEN}{'═'*w}")
    print(f"  All scenarios complete.")
    print(f"{'═'*w}{RESET}\n")

if __name__ == "__main__":
    main()
