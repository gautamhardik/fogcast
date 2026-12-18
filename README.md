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
| `frontend/` | Web app (React, TypeScript, Tailwind, three.js): timeline, trip check, assistant, replay |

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
   `ALLOWED_ORIGIN`, one extra CORS origin; default `http://localhost:5173`).
3. Every push to `main` that passes CI deploys the `fogcast-dev` stack, then builds the web app
   against the stack's outputs and publishes it to Amplify Hosting (`.github/workflows/deploy.yml`).
   The site URL is the stack output `WebUrl`; the API accepts browser calls only from that site
   and the extra origin.
   Optional "Continue with Google": create an OAuth client (Web application) in Google Cloud with
   the redirect URI `https://<AuthDomain>/oauth2/idpresponse` (stack output `AuthDomain`), then
   set the repository variable `GOOGLE_CLIENT_ID` and the secret `GOOGLE_CLIENT_SECRET`. The next
   deploy adds Google to the user pool and shows the button.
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
| `POST /agent/guest` | public | Trip agent for visitors without an account (see limits below) |

Guarding the Bedrock spend, since the guest route is open to anyone:

- Daily quotas, counted atomically in DynamoDB: 5 questions per guest visitor (keyed by an HMAC of
  the network address under a random key replaced every day, never the address itself), 400
  for all guests together, 20 per signed-in user and
  1,000 for all signed-in users together (accounts are free to create).
- Route throttles: `/agent/guest` 1 request per 2 s (burst 2), `/agent` 1/s (burst 3), other
  routes 10/s. A question that fails on the server side is not counted against any quota.
- Accounts come from Google sign-in only. Email sign-up is off by default (stack parameter
  `EmailSignUp`), because an open sign-up form lets anyone make the service send verification
  emails to addresses they do not own.
- Each question is bounded: 1,000 characters, 10 history turns, capped tool calls and output tokens.
- A long answer that used no forecast tool is treated as off-topic and replaced with a short
  refusal, so the assistant cannot be turned into a general chatbot.
- Alarms on hourly Bedrock token use and on quota refusals (emailed to the `ALARM_EMAIL`
  repository variable, if set); a monthly budget alert on real spend.

## Web app (`frontend/`)

A static single-page app with four screens: the 48 h fog timeline, a trip check that needs no
sign-in, the trip assistant (open to guests; sign in with Google or email for more questions) and a replay of past nights with the model's track
record. The backdrop is a WebGL runway scene whose fog thickens with the forecast risk; it falls
back to a CSS sky without WebGL and holds still under `prefers-reduced-motion`.

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
npm run lint && npm run typecheck && npm test
npm run build      # static bundle in frontend/dist
```

Without configuration the app runs in **demo mode** on built-in sample data, shown by a "Demo
data" badge. To use the deployed service, copy `frontend/.env.example` to `frontend/.env.local`
and fill in the stack outputs:

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | `ApiUrl` output (leave empty for demo mode) |
| `VITE_USER_POOL_ID` | `UserPoolId` output |
| `VITE_USER_POOL_CLIENT_ID` | `UserPoolClientId` output |
| `VITE_AWS_REGION` | `ap-south-1` |

The trip check uses the same rules as the trip agent (`frontend/src/lib/trip.ts` is a port of
`backend/agent/logic.py`, with the same test cases). Replay nights are static files in
`frontend/public/data/replay/`, listed in `index.json`; the track record is copied from
`ml/reports/model_eval.json` at build time.

## Privacy

| What | Where it is kept | For how long |
| --- | --- | --- |
| Assistant conversations | Only in the browser tab (`sessionStorage`); the last 10 turns go with each question | Until the tab is closed or you sign out |
| Question and answer text | Not stored or logged on the server: Bedrock invocation logging is off and traces do not capture responses | Not kept |
| Account (Google) | Amazon Cognito: email, user id and the link to the Google account; no password | Until the account is deleted |
| Daily question counters | DynamoDB, keyed by user id, or for guests by a keyed hash of the address whose key is deleted after 2 days | 2 days |
| Agent logs | CloudWatch: question length, token count, tools used; no message text | 14 days |
| API access logs | CloudWatch: source IP, route, status, latency | 14 days |

## Data sources

- METAR/SPECI reports for VIDP: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml?network=IN__ASOS)
- Hourly ERA5 reanalysis: [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) (CC BY 4.0)

Raw and processed data are not committed; the scripts in `ml/scripts/` recreate them.
