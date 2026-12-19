# ChatDesk apt repository (prep — not deployed yet)

Goal: `apt upgrade` auto-updates like KebabClient, instead of manual
`.deb` downloads. Nothing here is live; deploying needs the
maintainer's explicit approval (new subdomain/path on kebabdev.de,
signing key, and a published install command).

## Planned layout (static files, any web server)

```
chatdesk-apt/
  pool/main/c/chatdesk/chatdesk_<version>_amd64.deb
  pool/main/c/chatdesk/chatdesk_<version>_arm64.deb
  dists/stable/main/binary-amd64/Packages(.gz)
  dists/stable/main/binary-arm64/Packages(.gz)
  dists/stable/Release
  dists/stable/InRelease        (signed)
  chatdesk-archive-keyring.gpg  (public key)
  install.sh
```

## Publish a release (maintainer machine)

```sh
# GPG_KEY_ID must be a dedicated apt signing key (not a personal key).
GPG_KEY_ID=<key-id> ./packaging/apt/publish-apt.sh dist/chatdesk_*.deb
# then rsync chatdesk-apt/ to the web server (manual, approved step)
```

## User install (once deployed)

```sh
curl -fsSL https://kebabdev.de/chatdesk/install.sh | sh
```

The install script adds the signed repo + keyring and installs
`chatdesk`. Until then, use the GitHub release `.deb` / AppImage.
In-app update notices already check GitHub releases.
