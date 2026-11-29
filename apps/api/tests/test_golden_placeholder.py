"""Golden scenario parity placeholder test (M0; full runner in M2 T-033)."""

from pathlib import Path

import pytest


@pytest.mark.golden
def test_golden_scenarios_directory_exists() -> None:
    """Verify the shared scenarios directory is wired."""
    scenarios_dir = Path(__file__).resolve().parents[3] / "data" / "scenarios"
    assert scenarios_dir.is_dir()
