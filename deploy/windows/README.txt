PROVIDENCE server for Windows
=============================

1. Unzip this folder anywhere on the server PC.
2. Double-click install.cmd and allow the administrator prompt.
3. Note the address and access token it prints, and enter them in the desktop app
   (Settings -> Server) on every PC that should share the data.

Run install.cmd again to update to a newer version (the data stays).
uninstall.cmd removes the service but keeps the data in C:\ProgramData\Providence.

Daily backups: C:\ProgramData\Providence\backups (one per weekday).
Log:           C:\ProgramData\Providence\server.log
New token:     "C:\Program Files\Providence Server\providence-server.exe" token --new --data C:\ProgramData\Providence
               (as administrator, then restart the service and update the desktop apps)
