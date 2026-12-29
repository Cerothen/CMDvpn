# The gateway for PACKAGE=... bash test/real/run.sh: an ordinary installation of that distribution with the package on it.
ARG BASE=debian:trixie
FROM cmdvpn-real-test AS world
FROM $BASE
ARG KIND=deb
COPY dist/current /tmp/current
COPY test/real/package.sh /tmp/package.sh
COPY --from=world /ci/pki/ca.crt /ci/pki/ca.crt
RUN sh /tmp/package.sh $KIND
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
