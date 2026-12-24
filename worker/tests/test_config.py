from pathlib import Path

import pytest

from mobsim_worker.config import ConfigError, load_config, secret_problem

STRONG = "Zx9!kQ2#vB7@mN4$pL6%tR8^yW3&cF5*"


def test_loads_valid_config(tmp_path: Path) -> None:
    (tmp_path / "db_worker_password").write_text(STRONG + "\n")
    cfg = load_config({"MOBSIMLAB_DB_HOST": "postgres", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)})
    assert cfg.db_password == STRONG
    assert cfg.db_host == "postgres"


def test_refuses_missing_secret_and_host(tmp_path: Path) -> None:
    with pytest.raises(ConfigError) as e:
        load_config({"MOBSIMLAB_SECRETS_DIR": str(tmp_path)})
    assert "MOBSIMLAB_DB_HOST" in str(e.value)
    assert "db_password is missing" in str(e.value)


def test_falls_back_to_the_one_db_password(tmp_path: Path) -> None:
    (tmp_path / "db_password").write_text(STRONG + "\n")
    cfg = load_config({"MOBSIMLAB_DB_HOST": "postgres", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)})
    assert cfg.db_password == STRONG


def test_own_role_password_wins_over_db_password(tmp_path: Path) -> None:
    (tmp_path / "db_password").write_text("Qw8@eR5#tY2$uI9%oP4^aS7&dF1*gH6(")
    (tmp_path / "db_worker_password").write_text(STRONG)
    cfg = load_config({"MOBSIMLAB_DB_HOST": "postgres", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)})
    assert cfg.db_password == STRONG


@pytest.mark.parametrize("value", ["short", "changeme-changeme-changeme", "a" * 40])
def test_rejects_weak_secrets(value: str) -> None:
    assert secret_problem("x", value) is not None


def test_reads_port_and_name(tmp_path: Path) -> None:
    (tmp_path / "db_worker_password").write_text(STRONG)
    env = {"MOBSIMLAB_DB_HOST": "db", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)}
    cfg = load_config({**env, "MOBSIMLAB_DB_PORT": "6543", "MOBSIMLAB_DB_NAME": "other"})
    assert (cfg.db_port, cfg.db_name) == (6543, "other")
    assert load_config(env).db_port == 5432
    with pytest.raises(ConfigError) as e:
        load_config({**env, "MOBSIMLAB_DB_PORT": "nope"})
    assert "MOBSIMLAB_DB_PORT" in str(e.value)


def test_reads_the_number_of_worker_processes(tmp_path: Path) -> None:
    (tmp_path / "db_worker_password").write_text(STRONG)
    env = {"MOBSIMLAB_DB_HOST": "db", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)}
    assert load_config(env).sim_workers == 1
    assert load_config({**env, "MOBSIMLAB_SIM_WORKERS": "4"}).sim_workers == 4
    for bad in ("0", "many", "65"):
        with pytest.raises(ConfigError, match="MOBSIMLAB_SIM_WORKERS"):
            load_config({**env, "MOBSIMLAB_SIM_WORKERS": bad})


def test_reads_how_much_the_worker_lowers_its_priority(tmp_path: Path) -> None:
    (tmp_path / "db_worker_password").write_text(STRONG)
    env = {"MOBSIMLAB_DB_HOST": "db", "MOBSIMLAB_SECRETS_DIR": str(tmp_path)}
    assert load_config(env).sim_nice == 10
    assert load_config({**env, "MOBSIMLAB_SIM_NICE": "0"}).sim_nice == 0
    for bad in ("-1", "20", "low"):
        with pytest.raises(ConfigError, match="MOBSIMLAB_SIM_NICE"):
            load_config({**env, "MOBSIMLAB_SIM_NICE": bad})
