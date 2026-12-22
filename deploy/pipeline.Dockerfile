# syntax=docker/dockerfile:1
# Data pipeline image: fetch (needs internet) and transform (runs with NO network) use the same image.
ARG PY_IMAGE=python:3.12-slim
FROM ${PY_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HOME=/tmp XDG_CACHE_HOME=/tmp
WORKDIR /app
# Hash-pinned install: pip refuses any file whose SHA-256 is not in requirements.txt.
# Behind a TLS-inspecting corporate proxy, pass your company CA certificate as an OPTIONAL build secret
# (it is mounted only for this step; it is not stored in the image and TLS verification stays on):
#   docker build --secret id=corp_ca,src=/path/to/corp-ca.pem -f deploy/pipeline.Dockerfile -t trialwatch-pipeline:local .
COPY requirements.txt .
RUN --mount=type=secret,id=corp_ca,required=false \
    if [ -f /run/secrets/corp_ca ]; then export PIP_CERT=/run/secrets/corp_ca; fi; \
    pip install --require-hashes --no-deps -r requirements.txt
COPY scripts/ scripts/
COPY sql/ sql/
RUN useradd --system --uid 10001 --no-create-home app && mkdir -p /data/raw /out && chown -R app /data /out
USER 10001:10001
# `python -I` (isolated mode): ignores PYTHON* env vars and the current directory when importing.
ENTRYPOINT ["python", "-I"]
CMD ["scripts/transform_data.py", "--help"]
