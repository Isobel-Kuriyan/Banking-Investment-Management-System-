#!/usr/bin/env bash
# TradeVault — start both backend and frontend in one terminal
# Usage:  bash start.sh
# Prereqs: Python 3.9+, Node 18+, MySQL 8 running

set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

# Kill anything already on these ports
lsof -ti:8000 | xargs kill -9 2>/dev/null || true
lsof -ti:5173 | xargs kill -9 2>/dev/null || true

# ── Backend ───────────────────────────────────────────────────────────────────
echo "🔧  Setting up Python backend..."
cd "$SCRIPT_DIR/backend"

# Install python deps
if [ ! -d venv ]; then
  python3 -m venv venv
fi
source venv/bin/activate
pip install -r requirements.txt -q

echo "🚀  Starting Flask API on http://localhost:8000 ..."
python3 app.py &
BACKEND_PID=$!
sleep 2

# ── Frontend ──────────────────────────────────────────────────────────────────
echo "📦  Setting up React frontend..."
cd "$SCRIPT_DIR/frontend"

if [ ! -d node_modules ]; then
  echo "Installing npm packages..."
  npm install
fi

echo "🚀  Starting Vite dev server on http://localhost:5173 ..."
npm run dev &
FRONTEND_PID=$!

echo ""
echo "✅  TradeVault is running!"
echo "   Frontend: http://localhost:5173"
echo "   Backend:  http://localhost:8000"
echo "   Health:   http://localhost:8000/api/health"
echo ""
echo "Demo logins:"
echo "   Customer: alice@example.com / pass123"
echo "   Admin:    superadmin@platform.com / superpass!1"
echo ""
echo "Press Ctrl+C to stop both servers."
echo ""

# Wait for either process to exit
wait $BACKEND_PID $FRONTEND_PID
