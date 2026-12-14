# Self-hosting OpenDraft with one container

The root `docker-compose.yml` builds the combined image: the editor, the file
backend and the account server in a single container. One port, one folder of
data, no second hostname.

```bash
./deploy-local.sh        # first run asks for your owner email + password
# open http://localhost:8090
```

The first run writes a `.env` (gitignored) with a generated `JWT_SECRET` and
the owner account you typed. That account is created on first boot only —
afterwards it lives in the database and the `.env` seed values are ignored.

## Where your files are

Everything lives in `./data` next to the compose file — a plain folder, not a
Docker volume:

```
data/
├── backend/
│   ├── projects/users/<account>/<project>/   documents (git-versioned JSON)
│   └── mirrors/<account>/<project>/          one readable .fountain per script
└── collab/
    └── collab.sqlite3                        accounts and sessions
```

- **Grab files directly.** Every save also writes a plain-text Fountain copy
  of the script — `<title> [<id8>].fountain` — which any text editor, `grep`
  or backup tool reads as-is. The `.fountain` files are derived copies: the
  JSON document is the source of truth, and nothing reads the mirrors back.
- **Inside the app** your projects open as usual — there is nothing extra to
  configure; the account you sign in with sees exactly the files under its own
  directory.
- `FOUNTAIN_MIRROR=0` in the container environment turns the copies off.

## Putting it on the internet with a Cloudflare Tunnel

The app is safe to expose: no file API answers without a login, and sign-up is
closed by default (`ALLOW_REGISTRATION=false` in `.env`), so the only account
is yours. AI keys and documents stay behind the login.

1. Create a tunnel at <https://one.dash.cloudflare.com> → Networks → Tunnels,
   or with `cloudflared tunnel create opendraft`.
2. Point one public hostname at the app:

   ```
   scripts.example.com  →  http://localhost:8090
   ```

   (Use the machine's LAN IP instead of `localhost` if cloudflared runs on
   another host. Cloudflare terminates TLS; the tunnel itself is encrypted, so
   plain HTTP on the origin side is correct.)
3. In `.env`, set `APP_URL=https://scripts.example.com` so password-reset
   emails point at the public address, then `./deploy-local.sh restart`.
4. Sign in at `https://scripts.example.com` with the owner account.

What works over the tunnel: editing, saving, importing, exporting, the account
pages — everything. What does not: **live collaboration links** (the real-time
collaboration socket is a separate service inside the container that is not
exposed). If you ever need it, publish a second hostname
(`collab.scripts.example.com → http://localhost:8081`), map `"8081:8081"` in
the compose file, and set the collab server URL in the app's Settings.

## Hardening notes

- **Sign-up is closed by default.** If you do open it
  (`ALLOW_REGISTRATION=true`), anyone who finds the server can make an
  account — their files stay in their own directory, but they cost you storage.
- **Password reset needs SMTP.** Without it, accounts are auto-verified and a
  forgotten password cannot be reset by email. Any transactional provider
  works; see `.env` for the keys.
- **HTTPS at the browser is Cloudflare's job** in this setup — cookies and
  tokens travel inside the encrypted tunnel. Do not publish port 8090
  directly to the internet without TLS; the tunnel (or any TLS-terminating
  reverse proxy) is the supported path.
- Regenerating `JWT_SECRET` signs everyone out but loses nothing else.
  Deleting `./data` loses everything — back it up like any other folder.

## Updating

```bash
git pull
./deploy-local.sh restart   # rebuilds the image in place
```

`down` never touches `./data`; nothing is lost by rebuilding.
