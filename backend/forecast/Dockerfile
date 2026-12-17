# Forecast job image. Build context is the repository root (see infra/template.yaml).
FROM public.ecr.aws/lambda/python:3.13

# LightGBM links against the OpenMP runtime, which the Lambda base image does not include.
RUN dnf install -y libgomp && dnf clean all

# Locked runtime + serving dependencies only (no training or dev tools).
COPY ml/pyproject.toml ml/uv.lock /tmp/build/
RUN pip install --no-cache-dir "uv==0.11.19" \
 && cd /tmp/build \
 && uv export --frozen --no-dev --no-default-groups --group serve --no-hashes --no-emit-project \
      -o requirements.txt \
 && pip install --no-cache-dir -r requirements.txt \
 && pip uninstall -y uv \
 && rm -rf /tmp/build

COPY ml/src/fogcast ${LAMBDA_TASK_ROOT}/fogcast
COPY backend/forecast/app.py ${LAMBDA_TASK_ROOT}/

CMD ["app.handler"]
