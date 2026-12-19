#!/bin/sh
# Build a static apt repo tree from ChatDesk .deb files.
# Prep only: this script never uploads anything.
set -eu
OUT="${OUT:-chatdesk-apt}"
[ "$#" -ge 1 ] || { echo "usage: $0 <deb> [deb...]" >&2; exit 1; }
mkdir -p "$OUT/pool/main/c/chatdesk" \
  "$OUT/dists/stable/main/binary-amd64" \
  "$OUT/dists/stable/main/binary-arm64"
for deb in "$@"; do cp "$deb" "$OUT/pool/main/c/chatdesk/"; done
for arch in amd64 arm64; do
  (cd "$OUT" && dpkg-scanpackages --arch "$arch" pool/main > "dists/stable/main/binary-$arch/Packages")
  gzip -9kf "$OUT/dists/stable/main/binary-$arch/Packages"
done
(cd "$OUT/dists/stable" && apt-ftparchive \
  -o APT::FTPArchive::Release::Origin=ChatDesk \
  -o APT::FTPArchive::Release::Label=ChatDesk \
  -o APT::FTPArchive::Release::Suite=stable \
  -o APT::FTPArchive::Release::Codename=stable \
  -o APT::FTPArchive::Release::Architectures="amd64 arm64" \
  -o APT::FTPArchive::Release::Components=main \
  release . > Release)
if [ -n "${GPG_KEY_ID:-}" ]; then
  gpg --batch --yes --default-key "$GPG_KEY_ID" \
    --clearsign -o "$OUT/dists/stable/InRelease" "$OUT/dists/stable/Release"
  gpg --export "$GPG_KEY_ID" > "$OUT/chatdesk-archive-keyring.gpg"
else
  echo "GPG_KEY_ID not set: Release left unsigned (apt will refuse it)." >&2
fi
echo "apt repo tree ready in $OUT (not uploaded)"
