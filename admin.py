import csv
import io
import json
import secrets
import sqlite3
from datetime import date, datetime, timezone
from functools import wraps
from hmac import compare_digest

from flask import Blueprint, Response, current_app, jsonify, redirect, render_template, request, session, url_for

from reservations import RESERVATION_FIELDS, MigrationError, get_db


admin = Blueprint("admin", __name__)
STATUSES = {
    "request_received": "Pending review",
    "confirmed": "Confirmed",
    "declined": "Declined",
    "cancelled": "Cancelled",
}
TRANSITIONS = {
    "request_received": ("confirmed", "declined", "cancelled"),
    "confirmed": ("cancelled",),
    "declined": ("request_received",),
    "cancelled": ("request_received",),
}
KINDS = {"room": "Room stay", "dining": "Dining", "spa": "Spa"}
SORTS = {
    "newest": "created_at DESC, id DESC",
    "oldest": "created_at ASC, id ASC",
    "service": "service_date ASC, id ASC",
}
PAGE_SIZE = 10


def error(message, status):
    return jsonify(ok=False, error=message), status


def credentials_configured():
    return bool(current_app.secret_key and current_app.config["ADMIN_PASSWORD"])


def signed_in():
    return credentials_configured() and session.get("staff") is True


def matches(value, expected):
    return isinstance(value, str) and compare_digest(value.encode("utf-8"), expected.encode("utf-8"))


def valid_csrf(value):
    token = session.get("csrf")
    return bool(token and matches(value, token))


def staff_api(view):
    @wraps(view)
    def guarded(*args, **kwargs):
        if not signed_in():
            return error("Sign in to access the reservation workspace.", 401)
        if request.method == "PATCH" and not valid_csrf(request.headers.get("X-CSRF-Token")):
            return error("Refresh this page before saving changes.", 403)
        return view(*args, **kwargs)

    return guarded


@admin.after_request
def private_response(response):
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    return response


@admin.errorhandler(sqlite3.Error)
@admin.errorhandler(OSError)
@admin.errorhandler(MigrationError)
def storage_error(exception):
    current_app.logger.error("Reservation storage is unavailable", exc_info=exception)
    return error("Reservation storage is temporarily unavailable. Try again shortly.", 503)


@admin.route("/admin-page-confirmation.html", methods=["GET", "POST"])
def confirmation():
    configured = credentials_configured()
    message = None
    response_status = 200 if configured else 503

    if request.method == "POST" and configured and not signed_in():
        if not valid_csrf(request.form.get("csrf")):
            message, response_status = "This sign-in form expired. Enter your password again.", 403
        elif matches(request.form.get("password"), current_app.config["ADMIN_PASSWORD"]):
            session.clear()
            session.permanent = True
            session.update(staff=True, csrf=secrets.token_urlsafe(32))
            return redirect(url_for("admin.confirmation"), code=303)
        else:
            message, response_status = "That password didn’t match. Try again.", 401

    if configured and "csrf" not in session:
        session["csrf"] = secrets.token_urlsafe(32)

    return render_template(
        "admin-page-confirmation.html",
        authenticated=signed_in(), configured=configured, login_error=message,
        csrf=session.get("csrf", ""), statuses=STATUSES, kinds=KINDS,
    ), response_status


@admin.post("/admin/sign-out")
def sign_out():
    if not valid_csrf(request.form.get("csrf")):
        return error("Refresh this page before signing out.", 403)
    session.clear()
    return redirect(url_for("admin.confirmation"), code=303)


def filters(args):
    clauses = []
    params = []
    status = args.get("status", "")
    kind = args.get("kind", "")
    sort = args.get("sort", "newest")
    if status and status not in (*STATUSES, "closed"):
        raise ValueError("Choose a valid status.")
    if kind and kind not in KINDS:
        raise ValueError("Choose a valid service.")
    if sort not in SORTS:
        raise ValueError("Choose a valid sort order.")
    if status == "closed":
        clauses.append("status IN ('declined', 'cancelled')")
    elif status:
        clauses.append("status = ?")
        params.append(status)
    if kind:
        clauses.append("kind = ?")
        params.append(kind)

    start, end = args.get("from", ""), args.get("to", "")
    for value, condition in ((start, "service_date >= ?"), (end, "service_date <= ?")):
        if not value:
            continue
        try:
            normalized = date.fromisoformat(value).isoformat()
        except ValueError:
            normalized = None
        if normalized != value:
            raise ValueError("Enter a valid service date.")
        clauses.append(condition)
        params.append(value)
    if start and end and start > end:
        raise ValueError("The end date must be on or after the start date.")

    search = args.get("q", "").strip().lstrip("#").casefold()
    if len(search) > 254:
        raise ValueError("Search terms must be 254 characters or fewer.")
    if search:
        clauses.append("(instr(casefold(name), ?) OR instr(casefold(email), ?) OR instr(casefold(id), ?))")
        params.extend([search] * 3)

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where, params, SORTS[sort]


def serialize(row, detail=False):
    result = {field: row[field] for field in RESERVATION_FIELDS}
    result.update(json.loads(row["details"]))
    result["service_date"] = row["service_date"]
    if detail:
        result.update(
            note=row["admin_note"], version=row["version"],
            transitions=TRANSITIONS[row["status"]],
        )
    else:
        result.pop("requests", None)
    return result


@admin.get("/api/admin/reservations")
@staff_api
def reservation_list():
    try:
        where, params, order = filters(request.args)
        page = max(1, int(request.args.get("page", 1)))
    except ValueError as exception:
        return error(str(exception), 400)

    with get_db() as db:
        db.execute("BEGIN")
        counts = dict.fromkeys(STATUSES, 0)
        counts.update(dict(db.execute("SELECT status, COUNT(*) FROM reservations GROUP BY status").fetchall()))
        total = db.execute(f"SELECT COUNT(*) FROM reservations {where}", params).fetchone()[0]
        pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
        page = min(page, pages)
        rows = db.execute(
            f"SELECT * FROM reservations {where} ORDER BY {order} LIMIT ? OFFSET ?",
            (*params, PAGE_SIZE, (page - 1) * PAGE_SIZE),
        ).fetchall()

    return jsonify(
        reservations=[serialize(row) for row in rows], counts=counts,
        total=total, page=page, pages=pages, page_size=PAGE_SIZE,
    )


@admin.route("/api/admin/reservations/<reservation_id>", methods=["GET", "PATCH"])
@staff_api
def reservation_detail(reservation_id):
    db = get_db()
    with db:
        db.execute("BEGIN IMMEDIATE" if request.method == "PATCH" else "BEGIN")
        row = db.execute("SELECT * FROM reservations WHERE id = ?", (reservation_id,)).fetchone()
        if row is None:
            return error("This reservation could not be found.", 404)

        if request.method == "PATCH":
            payload = request.get_json(silent=True)
            if not isinstance(payload, dict) or type(payload.get("version")) is not int:
                return error("Send the current reservation version with your changes.", 400)
            if payload["version"] != row["version"]:
                return error("This reservation changed. Reload its details and try again.", 409)

            status = payload.get("status", row["status"])
            note = payload.get("note", row["admin_note"])
            if status not in (row["status"], *TRANSITIONS[row["status"]]):
                return error("This reservation cannot move to that status.", 400)
            if not isinstance(note, str) or len(note) > 2000:
                return error("Staff notes must be 2,000 characters or fewer.", 400)

            note = note.strip()
            note_changed = note != row["admin_note"]
            if status != row["status"] or note_changed:
                db.execute(
                    "UPDATE reservations SET status = ?, admin_note = ?, version = version + 1 WHERE id = ?",
                    (status, note, reservation_id),
                )
                db.execute(
                    """INSERT INTO reservation_activity
                    (reservation_id, created_at, previous_status, new_status, note_changed)
                    VALUES (?, ?, ?, ?, ?)""",
                    (reservation_id, datetime.now(timezone.utc).isoformat(), row["status"], status, note_changed),
                )
                row = db.execute("SELECT * FROM reservations WHERE id = ?", (reservation_id,)).fetchone()

        activity = db.execute(
            """SELECT created_at, previous_status, new_status, note_changed FROM reservation_activity
            WHERE reservation_id = ? ORDER BY id DESC""",
            (reservation_id,),
        )
        return jsonify(reservation=serialize(row, detail=True), activity=[dict(item) for item in activity])


def csv_text(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


@admin.get("/api/admin/reservations/export.csv")
@staff_api
def export_reservations():
    try:
        where, params, order = filters(request.args)
    except ValueError as exception:
        return error(str(exception), 400)

    rows = get_db().execute(f"SELECT * FROM reservations {where} ORDER BY {order}", params)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(("Reference", "Service", "Booking", "Guest", "Email", "Service date", "Check-out",
                     "Time", "Party size", "Estimated total (USD)", "Status", "Received (UTC)"))
    for row in rows:
        item = serialize(row)
        booking = item.get("room_name") or item.get("treatment_name") or item.get("seating")
        values = (item["id"], KINDS[item["kind"]], booking, item["name"], item["email"], item["service_date"],
                  item.get("checkout"), item.get("time"), item.get("guests"), item.get("estimated_total"),
                  STATUSES[item["status"]], item["created_at"])
        writer.writerow(map(csv_text, values))

    return Response(
        "\ufeff" + output.getvalue(), content_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="paradise-reservations-{date.today()}.csv"'},
    )
