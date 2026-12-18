"""Isolated local PostgreSQL cluster. Never accepts an external connection URL."""
import os
import secrets
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
DATA = LOCAL / "pgdata"
PASSWORD = LOCAL / "pg.pass"
PORT = 55476
BIN = Path(os.environ.get("CASHMERE_PG_BIN",
                         LOCAL / "pg/node_modules/@embedded-postgres/windows-x64/native/bin"))
if not BIN.exists() and not os.environ.get("CASHMERE_PG_BIN"):
    # Optional private path to an already installed PostgreSQL 17 toolchain.
    config = LOCAL / "pg-bin.txt"
    if config.is_file():
        BIN = Path(config.read_text(encoding="utf-8-sig").strip())


def run(name, *args, check=True):
    exe = BIN / (name + (".exe" if os.name == "nt" else ""))
    return subprocess.run([exe, *args], cwd=ROOT, check=check,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def main(stop):
    LOCAL.mkdir(exist_ok=True)
    ctl = ("pg_ctl", "-D", DATA, "-w", "-t", "45")
    if stop:
        run(*ctl, "stop", "-m", "fast")
        return
    if not (DATA / "PG_VERSION").exists():
        if not PASSWORD.exists():
            PASSWORD.write_text(secrets.token_hex(32) + "\n", encoding="ascii")
        run("initdb", "-D", DATA, "--no-locale", "-E", "UTF8", "-U", "linen",
            "--pwfile=" + str(PASSWORD), "-A", "scram-sha-256")
    if run(*ctl, "status", check=False).returncode:
        run(*ctl, "-l", LOCAL / "postgres.log", "-o",
            f"-h 127.0.0.1 -p {PORT} -c jit=off -c timezone=UTC", "start")
    import psycopg
    with psycopg.connect(host="127.0.0.1", port=PORT, dbname="postgres", user="linen",
                         password=PASSWORD.read_text().strip(), autocommit=True) as conn:
        if Path(conn.execute("SHOW data_directory").fetchone()[0]).resolve() != DATA:
            raise RuntimeError("数据库目录不符")
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname='cashmere_demo'").fetchone():
            conn.execute("CREATE DATABASE cashmere_demo")


if __name__ == "__main__":
    main("--stop" in sys.argv)
