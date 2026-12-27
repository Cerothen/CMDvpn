# The real Docker image, plus trust in the made-up internet's certificates.
FROM cmdvpn-docker-test
COPY --from=cmdvpn-real-test /ci/pki/ca.crt /usr/local/share/ca-certificates/ci.crt
RUN update-ca-certificates >/dev/null
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/ci.crt
