"""Synthetic demo seed & reset script (T-006 / S1)."""

import argparse
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1] / "apps" / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from app.db import SessionLocal, check_db_health  # noqa: E402
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data  # noqa: E402


def main() -> int:
    """Run synthetic seed or demo reset and print demo credentials."""
    parser = argparse.ArgumentParser(description="SwasthSetu synthetic demo seed utility")
    parser.add_argument(
        "--reset-demo",
        action="store_true",
        help="Truncate demo tables and re-seed clean synthetic demo data",
    )
    args = parser.parse_args()

    if not check_db_health():
        print("[seed] PostgreSQL is unreachable. Start Docker Postgres first.", file=sys.stderr)
        return 1

    with SessionLocal() as db:
        ids = seed_demo_data(db, reset=args.reset_demo)

    mode = "Reset & seeded" if args.reset_demo else "Seeded"
    print(f"[seed] {mode} SwasthSetu demo data (prototype / synthetic only):")
    for role, (email, pwd, name) in DEMO_ACCOUNTS.items():
        print(f"  - {role:7s} | {email} | {pwd} | ({name})")
    print(f"[seed] PHC={ids['phc_id']} Village={ids['village_id']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
