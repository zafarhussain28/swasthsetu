"""Migration, schema constraint, and concurrent sync_seq tests (T-010)."""

import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.db import SessionLocal, engine

API_ROOT = Path(__file__).resolve().parents[1]


def test_alembic_upgrade_downgrade_upgrade() -> None:
    """Verify migrations cleanly upgrade to head, downgrade to base, and upgrade back."""
    alembic_bin = Path(sys.executable).with_name("alembic")
    for cmd in (
        [str(alembic_bin), "upgrade", "head"],
        [str(alembic_bin), "downgrade", "base"],
        [str(alembic_bin), "upgrade", "head"],
    ):
        res = subprocess.run(cmd, cwd=API_ROOT, capture_output=True, text=True, check=False)
        assert res.returncode == 0, f"{cmd} failed:\n{res.stdout}\n{res.stderr}"


def test_users_contact_check_constraint() -> None:
    """users table must enforce CHECK (email IS NOT NULL OR phone IS NOT NULL)."""
    with SessionLocal() as db:
        with pytest.raises(IntegrityError):
            db.execute(
                text(
                    "INSERT INTO users (role, name, email, phone) "
                    "VALUES ('patient', 'No Contact', NULL, NULL)"
                )
            )
            db.commit()
        db.rollback()


def test_vitals_impossible_checks_and_loose_rr() -> None:
    """vitals allows nullable fields and RR up to 200, while blocking impossible values."""
    with SessionLocal() as db:
        worker_id = db.execute(
            text(
                "INSERT INTO users (role, name, phone, status) "
                "VALUES ('worker', 'Test Worker', :phone, 'approved') RETURNING id"
            ),
            {"phone": f"+9199{uuid.uuid4().int % 100000000:08d}"},
        ).scalar_one()
        village_id = db.execute(
            text(
                "INSERT INTO villages (name, block, district, lat, lng) "
                "VALUES ('TestV', 'BlockA', 'DistA', 17.0, 78.0) RETURNING id"
            )
        ).scalar_one()
        patient_id = db.execute(
            text(
                "INSERT INTO patients "
                "(short_code, name, sex, age_days, village_id, assigned_worker_id) "
                "VALUES (:sc, 'Baby Test', 'F', 10, :vid, :wid) RETURNING id"
            ),
            {"sc": f"P-{uuid.uuid4().hex[:8]}", "vid": village_id, "wid": worker_id},
        ).scalar_one()
        ep_id = db.execute(
            text(
                "INSERT INTO care_episodes (patient_id, pathway, opened_by) "
                "VALUES (:pid, 'neonate', :wid) RETURNING id"
            ),
            {"pid": patient_id, "wid": worker_id},
        ).scalar_one()

        # Valid loose neonate RR=78 and nullable unmeasured fields succeed
        db.execute(
            text(
                "INSERT INTO vitals (episode_id, resp_rate, entered_by) " "VALUES (:eid, 78, :wid)"
            ),
            {"eid": ep_id, "wid": worker_id},
        )
        db.commit()

        # Impossible RR=205 must fail DB CHECK
        with pytest.raises(IntegrityError):
            db.execute(
                text(
                    "INSERT INTO vitals (episode_id, resp_rate, entered_by) "
                    "VALUES (:eid, 205, :wid)"
                ),
                {"eid": ep_id, "wid": worker_id},
            )
            db.commit()
        db.rollback()

        # dbp >= sbp must fail DB CHECK
        with pytest.raises(IntegrityError):
            db.execute(
                text(
                    "INSERT INTO vitals (episode_id, sbp, dbp, entered_by) "
                    "VALUES (:eid, 100, 100, :wid)"
                ),
                {"eid": ep_id, "wid": worker_id},
            )
            db.commit()
        db.rollback()


def test_episode_events_sync_seq_serialized_by_advisory_lock() -> None:
    """Two concurrent transactions inserting episode_events must commit in sync_seq order."""
    with SessionLocal() as setup_db:
        worker_id = setup_db.execute(
            text(
                "INSERT INTO users (role, name, phone, status) "
                "VALUES ('worker', 'Sync Worker', :phone, 'approved') RETURNING id"
            ),
            {"phone": f"+9198{uuid.uuid4().int % 100000000:08d}"},
        ).scalar_one()
        village_id = setup_db.execute(
            text(
                "INSERT INTO villages (name, block, district, lat, lng) "
                "VALUES ('SyncV', 'BlockS', 'DistS', 17.1, 78.1) RETURNING id"
            )
        ).scalar_one()
        patient_id = setup_db.execute(
            text(
                "INSERT INTO patients "
                "(short_code, name, sex, age_years, village_id, assigned_worker_id) "
                "VALUES (:sc, 'Sync Patient', 'F', 40, :vid, :wid) RETURNING id"
            ),
            {"sc": f"S-{uuid.uuid4().hex[:8]}", "vid": village_id, "wid": worker_id},
        ).scalar_one()
        ep_id = setup_db.execute(
            text(
                "INSERT INTO care_episodes (patient_id, pathway, opened_by) "
                "VALUES (:pid, 'adult', :wid) RETURNING id"
            ),
            {"pid": patient_id, "wid": worker_id},
        ).scalar_one()
        setup_db.commit()

    ev1_id = uuid.uuid4()
    ev2_id = uuid.uuid4()
    commit_order: list[str] = []
    seq_results: dict[str, int] = {}
    tx1_inserted = threading.Event()

    def tx1() -> None:
        with engine.begin() as conn:
            seq = conn.execute(
                text(
                    "INSERT INTO episode_events "
                    "(episode_id, type, actor_id, client_event_id, sync_seq) "
                    "VALUES (:eid, 'test_ev_1', :aid, :cid, 0) RETURNING sync_seq"
                ),
                {"eid": ep_id, "aid": worker_id, "cid": ev1_id},
            ).scalar_one()
            seq_results["tx1"] = seq
            tx1_inserted.set()
            # Hold transaction open while tx2 attempts insert; tx2 must block until tx1 commits.
            time.sleep(0.35)
            commit_order.append("tx1")

    def tx2() -> None:
        tx1_inserted.wait(timeout=5)
        with engine.begin() as conn:
            seq = conn.execute(
                text(
                    "INSERT INTO episode_events "
                    "(episode_id, type, actor_id, client_event_id, sync_seq) "
                    "VALUES (:eid, 'test_ev_2', :aid, :cid, 0) RETURNING sync_seq"
                ),
                {"eid": ep_id, "aid": worker_id, "cid": ev2_id},
            ).scalar_one()
            seq_results["tx2"] = seq
            commit_order.append("tx2")

    t1 = threading.Thread(target=tx1)
    t2 = threading.Thread(target=tx2)
    t1.start()
    t2.start()
    t1.join(timeout=10)
    t2.join(timeout=10)

    assert commit_order == ["tx1", "tx2"]
    assert seq_results["tx2"] == seq_results["tx1"] + 1
