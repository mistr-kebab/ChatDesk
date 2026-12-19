#!/bin/sh
# ChatDesk apt install — TEMPLATE, not deployed yet.
# Do not publish until the repo + signing key are live and approved.
set -eu
BASE="https://kebabdev.de/chatdesk"
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL "$BASE/chatdesk-archive-keyring.gpg" \
  | sudo tee /etc/apt/keyrings/chatdesk.gpg > /dev/null
echo "deb [signed-by=/etc/apt/keyrings/chatdesk.gpg] $BASE stable main" \
  | sudo tee /etc/apt/sources.list.d/chatdesk.list > /dev/null
sudo apt update
sudo apt install -y chatdesk
