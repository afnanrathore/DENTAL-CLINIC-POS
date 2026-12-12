# Dental Clinic POS

Offline Windows clinic desk. Every computer runs the desktop client. The admin computer runs the API and the clinic database. Clients never open the SQLite file themselves.

## Run the demo

From this folder, after Node.js is installed:

```powershell
npm run setup
npm test
npm run demo
```

`npm test` checks the role, billing, stock, session and backup rules against a separate database. `npm run demo` starts the clinic server on http://127.0.0.1:5000 and the desk on http://127.0.0.1:5173.

Demo accounts, created only when the user list is empty:

| Role | Username | Password |
| --- | --- | --- |
| Admin | admin | Admin@12345 |
| Dentist | a.khan | Dentist@12345 |
| Reception | reception | Reception@12345 |

Sample patients, today's appointments, one partial invoice and stock alerts are loaded with that first start. Dr. Omar Siddiqui is in the dentist directory and has no login.

To compile the desk without opening it: `npm run build`. To build the Windows program: `npm run exe`. The file is `frontend/release/Dental-Clinic-POS.exe`. Open it after the clinic server is running; the server address inside the program stays `http://127.0.0.1:5000` on this computer.

The API keeps running after the desktop window is closed. See `documentation/OPERATIONS.md` for the LAN address, backups and the Windows startup task.
