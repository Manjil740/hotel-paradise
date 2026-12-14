# Hotel Paradise

Hotel Paradise includes a guest website and a staff reservation workspace at `/admin-page-confirmation.html`. Staff can review room stays, dining requests, and spa appointments submitted through the guest website.

## Run locally on Windows

Install Python 3.10 or newer. Use the section matching the terminal shown in your prompt.

### Windows Command Prompt (`C:\>`)

```bat
py -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
set /p HOTEL_ADMIN_PASSWORD=Choose a staff password: 
for /f "delims=" %K in ('".venv\Scripts\python.exe" -c "import secrets; print(secrets.token_hex(32))"') do set HOTEL_SECRET_KEY=%K
.venv\Scripts\python.exe app.py
```

The password is visible while you type it in Command Prompt. The two `set` values apply only to this open terminal. Keep this window running, then open the links below.

### PowerShell (`PS C:\>`)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:HOTEL_ADMIN_PASSWORD = Read-Host 'Choose a staff password'
$env:HOTEL_SECRET_KEY = (& .\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))")
.\.venv\Scripts\python.exe app.py
```

Open the guest site to submit a request. Open the staff workspace and sign in with the password you chose. You can also reach it from **Staff access** in the guest-site footer.

- [Guest website](http://127.0.0.1:5000/)
- [Reservation confirmations](http://127.0.0.1:5000/admin-page-confirmation.html)

Both pages run through Flask. Keep the terminal window open while using them. If you restart in a new terminal, set the two environment variables again before you start Flask. Generating a new session key signs out any existing staff sessions.

## Run locally on macOS or Linux

Use Bash for these commands.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
read -rs -p 'Choose a strong staff password: ' HOTEL_ADMIN_PASSWORD
printf '\n'
export HOTEL_ADMIN_PASSWORD
export HOTEL_SECRET_KEY="$(.venv/bin/python -c 'import secrets; print(secrets.token_hex(32))')"
.venv/bin/python app.py
```

## Review reservations

1. Search for a guest, email address, or reference. Filter by service, status, or service date, and sort by when a request arrived or when service is scheduled.
2. Open **Review** to see the guest contact details, dates, party size, and any available estimates or special requests.
3. Pick a status and optionally enter an internal note. **Save changes** records the decision in the activity history. You can reopen a declined or cancelled request for review.
4. Use **Export CSV** to download every reservation that matches the current filters. Internal notes and guest special requests stay in the workspace. When importing the CSV into a spreadsheet, set the **Reference** column to text to preserve long numeric references from older bookings.

The status is recorded in the database. Staff contact guests separately. The demo has no live inventory, automatic guest email, or payment processing.

## Data and configuration

- SQLite creates `instance/reservations.sqlite3` automatically. On first database use it imports existing reservations and newsletter signups from `data.json`. It leaves the source file intact. New submissions and staff decisions are written to SQLite.
- Set `HOTEL_DATABASE` before startup to use a different database file. Keep the database and legacy JSON private because they contain guest contact details.
- The admin workspace needs both `HOTEL_ADMIN_PASSWORD` and `HOTEL_SECRET_KEY`. For an HTTPS deployment, set `HOTEL_SECURE_COOKIE=1` and use a stable session key across restarts.
- Update room names, rates, capacities, amenities, and photos in `catalog.py`. The guest catalog, reservation form, and validation all use this file.
- The admin template lives in `templates/admin-page-confirmation.html`, with sidebar, queue, sign-in, and detail sections in `templates/admin/`. Guest booking and service sections are in `templates/guest/`.

New room imagery comes from Unsplash. [Lagoon Bungalow photo by R.W](https://unsplash.com/photos/wooden-pier-leading-to-overwater-bungalows-at-sunset-wRs01D51Zl4), [Coastal Family Suite photo by Sang Ho](https://unsplash.com/photos/twin-beds-in-a-bright-room-with-a-sea-view-uXYHodDhiG4), and [Palm Pool Villa photo by Marc Wieland](https://unsplash.com/photos/tropical-villa-with-a-private-pool-and-outdoor-seating-DcRVVXSs_5w).
