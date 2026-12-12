# Operating the clinic server

The admin PC is the only machine that stores the database. Dentist and reception PCs open the same desk and point Account → Clinic server at this machine, for example `http://192.168.1.100:5000`.

## Start and stop

```powershell
npm run server
```

The first start creates a SQLite file at `backend/data/clinic.sqlite` and applies `database/schema.sql`. The API listens on `0.0.0.0:5000` and prints the admin PC's LAN addresses. The database file stays on this computer. Clients never open it.

Closing the Electron window does not stop the API. Stop the server process to stop the API.

Set `SQLITE_PATH` to store the database file somewhere else. Set `SEED_SAMPLE=false` to skip the sample patients. Copy `backend/.env.example` to `backend/.env` when you want those overrides.

## Accounts and sessions

Passwords are hashed with bcrypt. A session lasts 12 hours from sign-in and is not extended by activity. Changing a password, or deactivating an account, ends that account's sessions. There must always be one active admin, and you cannot deactivate the account you are using.

## Roles

- Admin maintains the clinic profile, dentist directory, staff logins, catalog, audit log and backups, and can edit every patient field.
- Reception registers patients, edits contact details, books and cancels appointments, bills, takes payments, refunds, voids unpaid invoices, manages stock and runs reports. Reception can read the chart and treatments, and can view and print a prescription. Reception does not write, edit, or delete a prescription.
- A dentist edits clinical fields, the dental chart and treatments. A dentist writes prescriptions and can edit only the most recent prescription recorded under their name for that patient. Admin and reception can view and print a prescription. A dentist login must be linked to a directory profile. A dentist sees only patients they have treated, prescribed for, or who have an appointment with them. Admin and reception see every patient. Dentists do not register patients, change the appointment book, or see billing, inventory, collected amounts, outstanding balances or financial reports.

Patients are archived. The file, chart, invoices and prescriptions stay in the database.

Appointments that are not Cancelled or No-show cannot overlap for the same dentist. Booking records one or more treatments the patient wants instead of a free-text reason. Cancellation asks for confirmation and then releases the time.

A new invoice is filled from the patient's appointment for the current day. Discount is the only amount entered on that form, and the receptionist chooses the payment method. The invoice has no tax. It is saved as paid because the payment is taken before it is generated. The invoice stays on the patient file. Invoice lines keep the description and price from the moment they are saved. Discount cannot exceed the subtotal. Reception can edit only the most recent invoice for a patient. An admin can edit any invoice that is not void. A paid invoice is voided only after the net paid amount is zero, or it is corrected with a refund. Only an admin can delete an invoice, and only while it is unpaid. An edited total cannot fall below the amount already paid. Stock never goes negative. Treatment does not deduct stock by itself; reception records a stock-out. When a delivery arrives and some stock is still on the shelf, the old expiry stays listed until that quantity is used, and the new delivery keeps its own expiry. The dashboard lists stock that has expired and stock that expires within the next month. Inventory is where an expired batch is removed, and an older delivery is marked as old stock.

## Backups

Successful backups are JSON files in `backups/`, named `backup-YYYYMMDD-HHMMSS-xxxxxx-manual.json` (or `automatic` or `safety`). The server writes one automatic backup on startup and another each hour while it is running if none has succeeded that day. Restore asks for confirmation, writes a safety copy first, then replaces the live records.

## Clinic network

The demo uses HTTP on the private LAN. Keep port 5000 reachable only from clinic computers. Do not publish it to the internet. A matching client version is required; the desk shows a warning when it is older than the server's minimum.

## Windows startup task

`scripts/install-startup-task.ps1` registers a logon task named DentalClinicPOS so the API starts with the admin PC. Review the script and run it yourself from PowerShell if you want that task. It is not registered by `npm run setup`.
