# Demo peer: a human-operated claw with only the clamclaw mail CLI and server.
# clamclaw itself is bind-mounted read-only at /opt/clamclaw by demo/v2/setup.sh.
FROM node:24-bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends curl ca-certificates >/dev/null \
 && rm -rf /var/lib/apt/lists/* \
 && printf '#!/bin/sh\nexec node /opt/clamclaw/dist/cli.js "$@"\n' > /usr/local/bin/clamclaw \
 && chmod +x /usr/local/bin/clamclaw
