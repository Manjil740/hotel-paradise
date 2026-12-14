import os
import re
import secrets
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, jsonify, render_template, request

from admin import admin
from catalog import ROOMS
from reservations import MigrationError, close_db, get_db, insert_reservation

BASE_DIR = Path(__file__).resolve().parent

app = Flask(__name__)
app.config.update(
    DATABASE=os.environ.get("HOTEL_DATABASE") or Path(app.instance_path) / "reservations.sqlite3",
    LEGACY_DATA_FILE=BASE_DIR / "data.json",
    ADMIN_PASSWORD=os.environ.get("HOTEL_ADMIN_PASSWORD"),
    SECRET_KEY=os.environ.get("HOTEL_SECRET_KEY"),
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("HOTEL_SECURE_COOKIE") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
    SESSION_REFRESH_EACH_REQUEST=False,
    MAX_CONTENT_LENGTH=32 * 1024,
)
app.teardown_appcontext(close_db)
app.register_blueprint(admin)

TREATMENTS = {
    "ritual": {"name": "Island Restoration", "price": 180},
    "massage": {"name": "Ocean Stone Massage", "price": 140},
    "facial": {"name": "Botanical Radiance Facial", "price": 120},
}
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def required_text(payload, name, maximum=100):
    value = payload.get(name)
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value if value and len(value) <= maximum else None


def valid_email(value):
    return isinstance(value, str) and len(value) <= 254 and EMAIL_RE.fullmatch(value.strip())


def valid_date(value):
    try:
        parsed = date.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed.isoformat() == value and parsed >= date.today() else None


def valid_time(value, booking_date):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{2}:[0-9]{2}", value):
        return False
    try:
        parsed = datetime.strptime(value, "%H:%M").time()
    except (TypeError, ValueError):
        return False
    if booking_date == date.today():
        return parsed > datetime.now().time().replace(second=0, microsecond=0)
    return True


def json_error(message, status):
    return jsonify({"ok": False, "error": message}), status


@app.route("/")
def home():
    return render_template(
        "index.html", rooms=ROOMS,
        room_categories=tuple(dict.fromkeys(room["category"] for room in ROOMS.values())),
        largest_party=max(room["capacity"] for room in ROOMS.values()),
    )


@app.errorhandler(413)
def payload_too_large(error):
    if request.path.startswith("/api/"):
        return json_error("The request is too large.", 413)
    return error


@app.post("/api/reservations")
def create_reservation():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return json_error("Send reservation details as JSON.", 400)

    kind = payload.get("kind")
    name = required_text(payload, "name")
    email = payload.get("email", "")
    if not name or len(name) < 2:
        return json_error("Enter a name between 2 and 100 characters.", 400)
    if not valid_email(email):
        return json_error("Enter a valid email address.", 400)

    reservation = {
        "id": secrets.token_hex(8).upper(),
        "kind": kind,
        "name": name,
        "email": email.strip().lower(),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "status": "request_received",
    }

    if kind == "room":
        room_key = payload.get("room")
        room = ROOMS.get(room_key) if isinstance(room_key, str) else None
        checkin = valid_date(payload.get("checkin"))
        checkout = valid_date(payload.get("checkout"))
        guests = payload.get("guests")
        if not room:
            return json_error("Choose a valid room.", 400)
        if not checkin or not checkout or checkout <= checkin:
            return json_error("Choose valid check-in and check-out dates.", 400)
        if type(guests) is not int or not 1 <= guests <= room["capacity"]:
            return json_error(f"This room accommodates 1 to {room['capacity']} guests.", 400)
        nights = (checkout - checkin).days
        reservation.update({
            "room": room_key,
            "room_name": room["name"],
            "checkin": checkin.isoformat(),
            "checkout": checkout.isoformat(),
            "guests": guests,
            "nights": nights,
            "estimated_total": nights * room["rate"],
        })
    elif kind == "dining":
        booking_date = valid_date(payload.get("date"))
        time = payload.get("time")
        guests = payload.get("guests")
        seating = payload.get("seating")
        requests_note = payload.get("requests", "")
        if not booking_date or not valid_time(time, booking_date):
            return json_error("Choose a valid future dining date and time.", 400)
        if type(guests) is not int or not 1 <= guests <= 8:
            return json_error("Dining parties can include 1 to 8 guests.", 400)
        if seating not in ("Outdoor", "Indoor", "Bar"):
            return json_error("Choose a valid seating preference.", 400)
        if not isinstance(requests_note, str) or len(requests_note) > 1000:
            return json_error("Requests must be 1,000 characters or fewer.", 400)
        reservation.update({
            "date": booking_date.isoformat(),
            "time": time,
            "guests": guests,
            "seating": seating,
            "requests": requests_note.strip(),
        })
    elif kind == "spa":
        treatment_key = payload.get("treatment")
        treatment = TREATMENTS.get(treatment_key) if isinstance(treatment_key, str) else None
        booking_date = valid_date(payload.get("date"))
        time = payload.get("time")
        guests = payload.get("guests")
        if not treatment:
            return json_error("Choose a valid spa treatment.", 400)
        if not booking_date or not valid_time(time, booking_date):
            return json_error("Choose a valid future spa date and time.", 400)
        if type(guests) is not int or not 1 <= guests <= 2:
            return json_error("Spa appointments can include 1 or 2 guests.", 400)
        reservation.update({
            "treatment": treatment_key,
            "treatment_name": treatment["name"],
            "date": booking_date.isoformat(),
            "time": time,
            "guests": guests,
            "estimated_total": treatment["price"] * guests,
        })
    else:
        return json_error("Choose room, dining, or spa for your reservation.", 400)

    try:
        with get_db() as db:
            insert_reservation(db, reservation)
    except (sqlite3.Error, OSError, ValueError, MigrationError):
        app.logger.exception("Could not save reservation")
        return json_error("The request could not be saved. Please try again.", 500)

    return jsonify({
        "ok": True,
        "message": "Your request was received. The team will follow up to confirm availability.",
        "reservation": reservation,
    }), 201


@app.post("/api/newsletter")
def subscribe_newsletter():
    payload = request.get_json(silent=True)
    email = payload.get("email") if isinstance(payload, dict) else None
    if not valid_email(email):
        return json_error("Enter a valid email address.", 400)

    normalized_email = email.strip().lower()
    try:
        with get_db() as db:
            result = db.execute(
                """INSERT INTO subscribers (email, created_at) VALUES (?, ?)
                ON CONFLICT(email) DO NOTHING""",
                (normalized_email, datetime.now(timezone.utc).isoformat()),
            )
            already_subscribed = result.rowcount == 0
    except (sqlite3.Error, OSError, ValueError, MigrationError):
        app.logger.exception("Could not save newsletter signup")
        return json_error("Signup could not be saved. Please try again.", 500)

    return jsonify({
        "ok": True,
        "message": "Thank you for joining the list.",
        "already_subscribed": already_subscribed,
    }), 200


@app.get("/api/health")
def health():
    return jsonify({"ok": True})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
