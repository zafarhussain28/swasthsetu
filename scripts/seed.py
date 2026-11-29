"""Seed script skeleton for synthetic SwasthSetu demo data (T-006)."""

import argparse
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1] / "apps" / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from app.db import check_db_health  # noqa: E402


def main() -> int:
    """Run synthetic seed or demo reset."""
    parser = argparse.ArgumentParser(description="SwasthSetu synthetic demo seed utility")
    parser.add_argument(
        "--reset-demo",
        action="store_true",
        help="Reset and re-seed demo tables (implemented incrementally in M1-M7)",
    )
    args = parser.parse_args()

    if not check_db_health():
        print("[seed] PostgreSQL is unreachable. Start Docker Postgres first.", file=sys.stderr)
        return 1

    if args.reset_demo:
        print("[seed] Reset-demo skeleton connected to PostgreSQL (no domain tables yet in M0).")
    else:
        print("[seed] Seed skeleton connected to PostgreSQL.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
