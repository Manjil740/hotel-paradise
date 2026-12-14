import json
import sqlite3
from pathlib import Path

from flask import current_app, g


SCHEMA = (
    """CREATE TABLE reservations (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('room', 'dining', 'spa')),
        name TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL,
        service_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('request_received', 'confirmed', 'declined', 'cancelled')),
        details TEXT NOT NULL,
        admin_note TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 0
    )""",
    "CREATE INDEX reservations_received ON reservations (created_at, id)",
    "CREATE INDEX reservations_status ON reservations (status, created_at, id)",
    "CREATE INDEX reservations_kind ON reservations (kind, created_at, id)",
    "CREATE INDEX reservations_service ON reservations (service_date, id)",
    """CREATE TABLE reservation_activity (
        id INTEGER PRIMARY KEY,
        reservation_id TEXT NOT NULL REFERENCES reservations(id),
        created_at TEXT NOT NULL,
        previous_status TEXT NOT NULL,
        new_status TEXT NOT NULL,
        note_changed INTEGER NOT NULL
    )""",
    "CREATE INDEX reservation_activity_history ON reservation_activity (reservation_id, id)",
    """CREATE TABLE subscribers (
        email TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL
    )""",
)
RESERVATION_FIELDS = ("id", "kind", "name", "email", "created_at", "status")


class MigrationError(Exception):
    """The legacy file could not be imported into a new database."""


def insert_reservation(db, reservation):
    service_date = reservation["checkin" if reservation["kind"] == "room" else "date"]
    details = {key: value for key, value in reservation.items() if key not in RESERVATION_FIELDS}
    values = tuple(reservation[field] for field in RESERVATION_FIELDS)
    db.execute(
        """INSERT INTO reservations (id, kind, name, email, created_at, status, service_date, details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (*values, service_date, json.dumps(details, ensure_ascii=False)),
    )


def initialize_database(db):
    if db.execute("PRAGMA user_version").fetchone()[0] >= 1:
        return

    with db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("PRAGMA user_version").fetchone()[0] >= 1:
            return

        for statement in SCHEMA:
            db.execute(statement)

        legacy = Path(current_app.config["LEGACY_DATA_FILE"])
        if legacy.exists():
            try:
                with legacy.open(encoding="utf-8-sig") as data_file:
                    data = json.load(data_file)
                if not isinstance(data, dict):
                    raise ValueError("The legacy file must contain a JSON object.")
                for reservation in data.get("reservations", []):
                    insert_reservation(db, reservation)
                for subscriber in data.get("subscribers", []):
                    db.execute(
                        "INSERT INTO subscribers (email, created_at) VALUES (?, ?) ON CONFLICT(email) DO NOTHING",
                        (subscriber["email"], subscriber["created_at"]),
                    )
            except (OSError, ValueError, TypeError, KeyError, AttributeError, sqlite3.IntegrityError) as exc:
                raise MigrationError("Could not import the legacy reservation file.") from exc

        db.execute("PRAGMA user_version = 1")


def get_db():
    if "db" not in g:
        database = Path(current_app.config["DATABASE"])
        database.parent.mkdir(parents=True, exist_ok=True)
        g.db = sqlite3.connect(database, timeout=8)
        g.db.row_factory = sqlite3.Row
        g.db.create_function("casefold", 1, str.casefold, deterministic=True)
        g.db.execute("PRAGMA foreign_keys = ON")
        initialize_database(g.db)
    return g.db


def close_db(_error=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()
