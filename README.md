# Plinkroom

A Frutiger Aero chat room. Desktop app (Windows + Linux) plus a tiny server.

Folders: `server/` (chat server), `client/` (the app), `.github/workflows/build.yml` (builds the installers for you), `render.yaml` (server hosting config).

## Setup (about 20 minutes, one time)

### 1. Put the project on GitHub
1. Make a free account at github.com and create a new **public** repository called `plinkroom` (empty, no README).
2. On your PC, unzip this project. In the repo page click **uploading an existing file** and drag in **everything inside the unzipped folder** (keep the folder structure; make sure the `.github` folder goes up too: if your file explorer hides it, turn on "show hidden items").
3. Click **Commit changes**.

### 2. Host the server on Render (works from a phone)
1. Make a free account at render.com and sign in with GitHub.
2. **New > Blueprint**, pick your `plinkroom` repo, approve. It reads `render.yaml` and sets up the server.
3. When it says **Live**, copy the address at the top, like `https://plinkroom-server-abcd.onrender.com`.
4. Note: free servers fall asleep after ~15 minutes of nobody using them; the first sign-in after a nap can take about a minute.

### 3. Point the app at your server
In your GitHub repo open `client/config.json`, click the pencil, and replace the address with yours but starting with **wss://**:
`{ "serverUrl": "wss://plinkroom-server-abcd.onrender.com" }`
Commit. (You can also change it later from the sign-in screen under "Server address".)

### 4. Build the installers
1. In the repo go to **Actions > Build installers > Run workflow**. Wait ~5 minutes.
2. Open the finished run and download the two files under **Artifacts**: the Windows one has the `.exe` installer, the Linux one has the `.AppImage`.
   (To get them on a proper Releases page instead, create a release with a tag like `v1.0.0`; the workflow then attaches the files automatically.)

### 5. Install and chat
- Windows: run the `.exe`. (SmartScreen may say "unknown publisher" since the app isn't paid-signed: More info > Run anyway.)
- Linux (your friend): `chmod +x Plinkroom-*.AppImage` then run it.
- Sign in, pick a Look (Aqua, Glacier, Eco, Dorfic, Galaxy) from the top bar, and chat.

## Run it locally instead
Server: `cd server && npm install && npm start`. Client: `cd client && npm install && npm start` and use `ws://localhost:8080` as the server address.

## Notes
- One shared room. Nothing is saved: the server keeps the last 50 messages in memory only.
- No passwords yet: anyone with the app and server address can sign in as any free name.
