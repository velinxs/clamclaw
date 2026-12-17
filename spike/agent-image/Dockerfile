FROM docker.io/library/python:3.13-slim
# build-ca.crt: only needed where builds go through a TLS-intercepting proxy.
COPY build-ca.crt /usr/local/share/ca-certificates/build-ca.crt
RUN update-ca-certificates >/dev/null 2>&1 \
 && sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources \
 && apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends curl coreutils findutils \
 && rm -rf /var/lib/apt/lists/*
