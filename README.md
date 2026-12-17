# Delhi fog disruption forecaster

[![CI](https://github.com/gautamhardik/fogcast/actions/workflows/ci.yml/badge.svg)](https://github.com/gautamhardik/fogcast/actions/workflows/ci.yml)

Forecasts low-visibility (fog) hours at Delhi IGI airport (VIDP) up to 48 hours ahead, and helps
travellers plan around them.

> Work in progress. Architecture, model card and deployment instructions will be added here.

## Repository layout

| Path | Contents |
| --- | --- |
| `ml/` | Python package `fogcast`: data loading, feature/label pipeline, baselines, evaluation |
| `ml/scripts/` | Reproducible data download, dataset build and evaluation commands |
| `ml/reports/` | Evaluation outputs committed for review |
| `backend/` | Lambda handlers: scheduled forecast job, read API, trip agent; tests with mocked AWS |
| `infra/` | SAM template for the service and the one-time bootstrap stack |

## Deployment (AWS, ap-south-1)

All infrastructure is code. Deploys run from GitHub Actions with OIDC, so no AWS keys are stored.

1. Once per account, from an admin session, deploy the bootstrap stack (deploy role, CloudFormation
   execution role, artifact bucket, image repositories):

   ```bash
   aws cloudformation deploy --region ap-south-1 --stack-name fogcast-bootstrap \
     --template-file infra/bootstrap.yaml --capabilities CAPABILITY_NAMED_IAM
   ```

2. Store its outputs as repository variables: `AWS_DEPLOY_ROLE_ARN`, `CFN_EXECUTION_ROLE_ARN`,
   `DEPLOY_ARTIFACTS_BUCKET`, `FORECAST_IMAGE_REPO`, `AGENT_IMAGE_REPO` (optional:
   `ALLOWED_ORIGIN`).
3. Every push to `main` that passes CI deploys the `fogcast-dev` stack (`.github/workflows/deploy.yml`).
4. Publish a model that passed its release gate (rollback = publish the previous version):

   ```bash
   cd ml && uv run python scripts/publish_model.py ../data/models/<version> <ArtifactBucketName> \
     /fogcast/dev/model-version
   ```

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /forecast` | public | Latest 48 h fog-risk forecast with age and a stale flag |
| `GET /observations` | public | Observed visibility, last 48 h |
| `GET /health` | public | 200 when a forecast is fresher than 90 min, else 503 |
| `POST /agent` | Cognito JWT | Trip agent (20 questions per user per day) |

## Data sources

- METAR/SPECI reports for VIDP: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml?network=IN__ASOS)
- Hourly ERA5 reanalysis: [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) (CC BY 4.0)

Raw and processed data are not committed; the scripts in `ml/scripts/` recreate them.
