# syntax=docker/dockerfile:1
# Minimal image for OpenClaw agent tools in an OpenShell sandbox.
# Meets the @openclaw/openshell-sandbox image contract: /bin/sh, sleep,
# python3, GNU stat/readlink/find, mkdir, mv, rm, rmdir.
FROM docker.io/library/python:3.13-slim
# Optional build-only CA for TLS-intercepting proxies (never stored in the image):
#   docker build --secret id=extra_ca,src=/path/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then install -m 0644 /run/secrets/extra_ca /tmp/extra-ca.pem; \
      printf 'Acquire::https::CaInfo "/tmp/extra-ca.pem";\n' > /etc/apt/apt.conf.d/99extra-ca; fi \
 && sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources \
 && apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends curl coreutils findutils \
 && rm -rf /var/lib/apt/lists/* /etc/apt/apt.conf.d/99extra-ca /tmp/extra-ca.pem
