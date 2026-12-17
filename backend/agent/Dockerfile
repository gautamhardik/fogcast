# Trip agent image. Build context is the repository root (see infra/template.yaml).
FROM public.ecr.aws/lambda/python:3.13

# Only the locked agent + serving dependencies (no ML stack).
COPY ml/pyproject.toml ml/uv.lock /tmp/build/
RUN pip install --no-cache-dir "uv==0.11.19" \
 && cd /tmp/build \
 && uv export --frozen --only-group agent --only-group serve --no-hashes --no-emit-project \
      -o requirements.txt \
 && pip install --no-cache-dir -r requirements.txt \
 && pip uninstall -y uv \
 && rm -rf /tmp/build

COPY backend/agent/app.py backend/agent/logic.py backend/agent/trip_agent.py ${LAMBDA_TASK_ROOT}/

CMD ["app.handler"]
