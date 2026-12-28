#!/bin/sh
# Connect the Razorpay test key (once), write and check the policies, then start.
set -eu

if [ "${SWYTCH_MODE:-mock}" = "live" ]; then
  if [ -n "${RAZORPAY_KEY_ID:-}" ] && [ -n "${RAZORPAY_KEY_SECRET:-}" ]; then
    case "$RAZORPAY_KEY_ID" in
      rzp_test_*) ;;
      *) echo "RAZORPAY_KEY_ID is not a test key (rzp_test_...). Bahi refuses live keys." >&2; exit 1 ;;
    esac
    # Stored encrypted in $HOME/.swytchcode on the volume. Reconnecting replaces it, so a rotated key works.
    # For the first shop and the visitor demo. Every other shop connects its own in Settings.
    for shop in owner guest; do
      printf '%s\n%s\n' "$RAZORPAY_KEY_ID" "$RAZORPAY_KEY_SECRET" | swy auth connect razorpay --library payment_links --tenant "$shop"
    done
  fi
  if [ -n "${TWILIO_ACCOUNT_SID:-}" ] && [ -n "${TWILIO_AUTH_TOKEN:-}" ]; then
    printf '%s\n%s\n' "$TWILIO_ACCOUNT_SID" "$TWILIO_AUTH_TOKEN" | swy auth connect twilio --library whatsapp --tenant owner
  fi
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ]; then
    printf '%s\n' "$TELEGRAM_BOT_TOKEN" | swy auth connect telegram --library bot --tenant owner
  fi
  # The attack lab tries to message a stranger. Swytchcode only checks its rules for a connected account, so the
  # visitor shop gets one with a key that is not real: even without the rule, nothing could be sent.
  if [ "${LIVE_GUEST:-0}" = "1" ]; then
    printf 'AC00000000000000000000000000000000\nnot-a-real-key\n' | swy auth connect twilio --library whatsapp --tenant guest
  fi
  # Swytchcode stops every call while policies.json is invalid, so do not start with a bad file.
  npm run --silent policies:sync
  npm run --silent shop -- refresh
fi
# The app never needs the secret itself.
unset RAZORPAY_KEY_SECRET
exec "$@"
