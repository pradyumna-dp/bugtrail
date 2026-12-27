#!/usr/bin/env bash
# Says what is wrong with the signing key and its password, because Gradle has one message for everything.
# Reads SIGNING_KEY and SIGNING_PASSWORD, and never prints them.
set -euo pipefail

fail() {
  echo "::error::$1 See docs/releasing.md."
  exit 1
}

[ -n "${SIGNING_KEY:-}" ] || fail "The secret SIGNING_IN_MEMORY_KEY is missing."
[ -n "${SIGNING_PASSWORD:-}" ] || fail "The secret SIGNING_IN_MEMORY_KEY_PASSWORD is missing."
# Easy to add while copying, and invisible on GitHub.
case "$SIGNING_PASSWORD" in
  [[:space:]]* | *[[:space:]]) fail "SIGNING_IN_MEMORY_KEY_PASSWORD starts or ends with a space or a line break." ;;
esac
case "$SIGNING_KEY" in
  *"BEGIN PGP PUBLIC KEY"*) fail "SIGNING_IN_MEMORY_KEY holds the public key. It has to be the private one." ;;
  "-----BEGIN PGP PRIVATE KEY BLOCK-----"*) ;;
  *) fail "SIGNING_IN_MEMORY_KEY has to start with -----BEGIN PGP PRIVATE KEY BLOCK-----." ;;
esac
case "$SIGNING_KEY" in
  *"-----END PGP PRIVATE KEY BLOCK-----"*) ;;
  *) fail "SIGNING_IN_MEMORY_KEY is cut off: its last line is missing." ;;
esac
[ "$(wc -l <<<"$SIGNING_KEY")" -gt 5 ] || fail "SIGNING_IN_MEMORY_KEY has lost its line breaks."

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
trap 'gpgconf --kill all; rm -rf "$GNUPGHOME"' EXIT
gpg --batch --quiet --import <<<"$SIGNING_KEY" >/dev/null 2>&1 ||
  fail "SIGNING_IN_MEMORY_KEY is damaged or incomplete."
echo test >"$GNUPGHOME/test"
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --detach-sign "$GNUPGHOME/test" \
  3<<<"$SIGNING_PASSWORD" >/dev/null 2>&1 ||
  fail "SIGNING_IN_MEMORY_KEY_PASSWORD does not fit the key, or the key has expired."
echo "The signing key and its password work."
