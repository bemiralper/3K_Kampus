#!/usr/bin/env bash
set -euo pipefail

# Cron starts jobs with a minimal environment. Bash quotes exported values so
# the existing cron template can source them without interpreting their contents.
install -d -m 0700 /etc/lms
umask 077
export -p > /etc/lms/env

# The web container applies migrations. Wait for its HTTP listener first.
until curl --silent --output /dev/null --max-time 3 http://backend:8000/; do
  sleep 2
done

umask 022
exec "$@"
