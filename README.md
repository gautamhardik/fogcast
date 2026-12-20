<div align="center">

<a href="https://main.d255qpvhff3obw.amplifyapp.com"><img src=".github/readme/banner.jpg" alt="Fogcast: fog grounds flights, know 48 hours ahead" width="100%"></a>

# Fogcast

**Dense-fog forecasts for north India's airports: hour by hour, 48 hours ahead.**

[![CI](https://github.com/gautamhardik/fogcast/actions/workflows/ci.yml/badge.svg)](https://github.com/gautamhardik/fogcast/actions/workflows/ci.yml)
[![Live](https://img.shields.io/badge/live-amplifyapp.com-7fe3d0?labelColor=0e132b)](https://main.d255qpvhff3obw.amplifyapp.com)
[![AWS](https://img.shields.io/badge/AWS-ap--south--1-f3b27c?labelColor=0e132b&logo=amazonwebservices&logoColor=white)](#how-it-runs-on-aws)
[![Python](https://img.shields.io/badge/Python-3.13-cfd0da?labelColor=0e132b&logo=python&logoColor=white)](backend)
[![React](https://img.shields.io/badge/React-three.js-cfd0da?labelColor=0e132b&logo=react&logoColor=white)](frontend)

**[Watch the 3-minute demo](https://www.youtube.com/watch?v=kiQp0WnE4rQ)** · **[Open the live app](https://main.d255qpvhff3obw.amplifyapp.com)** (no account needed) ·
[How it runs on AWS](#how-it-runs-on-aws) · [The model](#the-model) · [Deploy it yourself](#deployment-aws-ap-south-1)

</div>

<table>
<tr>
<td align="center"><b>8</b><br><sub>airports, Punjab to Assam</sub></td>
<td align="center"><b>48 h</b><br><sub>hourly forecast horizon</sub></td>
<td align="center"><b>30 min</b><br><sub>between forecast runs</sub></td>
<td align="center"><b>10 of 11</b><br><sub>fog hours flagged a day before<br>the 30 Dec 2025 cancellations</sub></td>
<td align="center"><b>2 winters</b><br><sub>held out for testing</sub></td>
<td align="center"><b>EN · हिंदी</b><br><sub>whole site and assistant</sub></td>
</tr>
</table>

Every winter, dense fog over the north Indian plain delays, diverts and cancels flights, and
travellers usually find out at the airport. Fogcast forecasts, hour by hour for the next 48
hours, the chance that visibility at an airport falls below 550 m (the level at which
low-visibility procedures begin), and turns that into a decision for one trip: how risky your
flight time is, when to leave, and which hours are clearer.

Fog information already exists, but not in a traveller's terms: airport weather reports and
forecasts (METAR, TAF) are written in code for pilots and airlines, and public fog warnings
cover a region for a day. Fogcast answers the traveller's question: my airport, my flight's
hour, up to two days ahead.

The scale of the problem: on 30 December 2025, fog at Delhi airport alone cancelled at least 118
flights, diverted 16 and delayed 130
([Business Today](https://www.businesstoday.in/india/story/fog-disruptions-118-flights-cancelled-many-redirected-at-delhi-airport-508619-2025-12-30)).

It covers eight airports from Punjab to Assam: Delhi, Amritsar, Lucknow, Jaipur, Varanasi,
Patna, Kolkata and Guwahati.

- **Forecast**: 48-hour risk timeline per airport, and a map of the whole fog belt.
- **Trip check**: enter a flight time, get the risk around it and a leave-by time, and what
  dense fog means for landings at that airport (five of the eight have a Category III landing
  system, per the Ministry of Civil Aviation's Lok Sabha reply of February 2024).
- **Watch a flight**: the app remembers the flight and shows how its risk and leave-by time
  have moved since you last looked. If you allow notifications it also sends an alert (Web
  Push) when the risk moves to another band or by 15 points, even with the page closed.
- **Assistant**: ask in plain words; it answers from the live forecast and drafts a message or
  a calendar reminder for you to send or save. It never sends anything itself. It answers in
  Hindi when asked in Hindi, and questions can be spoken (English or Hindi) instead of typed.
- **Checked against reality**: the forecast from a day ago drawn over the fog the airport then
  reported, on the forecast page, every day.
- **Replay and track record**: past foggy nights played back hour by hour, and each airport's
  results on two winters the model never saw. One Delhi night is the eve of 30 December 2025,
  when fog cancelled at least 118 flights: the forecast issued the evening of the 28th already
  had 10 of that morning's 11 dense-fog hours at 30% or more, and none of the 22 clear hours in its 48-hour window (`frontend/public/data/replay/2025-12-29.json`). Where the model rarely caught fog in testing
  (Patna, Kolkata, Guwahati), the forecast says so next to the number.


<table>
<tr>
<td width="50%"><img src=".github/readme/forecast.jpg" alt="Forecast for Varanasi: dense fog is likely, 71% peak"><br><sub><b>Forecast.</b> The whole scene follows the risk at the airport you pick.</sub></td>
<td width="50%"><img src=".github/readme/trip-check.jpg" alt="Trip check for flight 6E 5375 Delhi to Lucknow: 5% fog risk, leave by 03:15"><br><sub><b>Trip check.</b> Type a flight number; get the risk and a leave-by time.</sub></td>
</tr>
<tr>
<td><img src=".github/readme/hour-by-hour.jpg" alt="Hour-by-hour chart and the fog belt map"><br><sub><b>Hour by hour.</b> 48 hours of risk, and the whole fog belt at a glance.</sub></td>
<td><img src=".github/readme/assistant-hindi.jpg" alt="The assistant answering a Hindi question with its steps and a message draft"><br><sub><b>Assistant (Amazon Bedrock).</b> Answers in Hindi, shows its steps, drafts a message.</sub></td>
</tr>
<tr>
<td><img src=".github/readme/replay.jpg" alt="Replay of a foggy night in Delhi, forecasts against observed fog"><br><sub><b>Replay.</b> Past foggy nights, forecast against what the airport reported.</sub></td>
<td><img src=".github/readme/track-record.jpg" alt="Track record: Fogcast against the two simple baselines at every lead time"><br><sub><b>Track record.</b> Scored on two winters the model never saw.</sub></td>
</tr>
</table>

## How it runs on AWS

<img src=".github/readme/architecture.jpg" alt="Architecture: EventBridge Scheduler runs a Lambda forecast job that reads airport reports, weather forecasts and the LightGBM model from S3, writes to DynamoDB; API Gateway serves the Amplify site; Bedrock powers the assistant; Cognito handles sign-in; CloudWatch alarms watch it all" width="100%">

<details>
<summary>The same diagram as code (Mermaid)</summary>


```mermaid
flowchart LR
  SCH["EventBridge Scheduler<br/>every 30 min"] --> FJ["Lambda: forecast job<br/>(container, LightGBM)"]
  METAR["Airport reports (METAR)"] --> FJ
  WX["Weather forecasts<br/>(Open-Meteo)"] --> FJ
  REG["S3 model registry<br/>+ SSM live version"] --> FJ
  FJ --> DB[("DynamoDB")]
  WEB["Amplify Hosting<br/>React + three.js"] --> API["API Gateway<br/>HTTP API"]
  API --> RD["Lambda: read API"] --> DB
  API --> AG["Lambda: trip agent<br/>(container, Strands Agents)"]
  AG --> BR["Amazon Bedrock<br/>Nova Lite"]
  AG --> DB
  COG["Cognito<br/>Google sign-in"] -.-> API
  CW["CloudWatch alarms"] --> SNS["SNS email"]
```

</details>

| Service | What it does here |
| --- | --- |
| EventBridge Scheduler | Runs the forecast job every 30 minutes and the flight-watch check every 15 |
| Lambda (2 container images, 3 zip functions) | Forecast job, read API, trip agent, flight-watch alerts, sign-up gate |
| S3 + Systems Manager Parameter Store | Versioned model registry; the live model version is one parameter, so rollback is one write |
| DynamoDB | Forecasts, observations, the airport directory and daily question quotas (single table, TTL) |
| API Gateway (HTTP API) | Public read routes, the guest and signed-in assistant routes, per-route throttles |
| Amazon Bedrock (Nova Lite) via Strands Agents | The trip assistant, which calls the forecast and trip tools instead of guessing |
| Cognito | Google sign-in for more assistant questions |
| Amplify Hosting | The web app, with security headers |
| CloudWatch + SNS | Eight alarms: errors, failed or unpublished forecasts, failed airports, Bedrock token use, quota refusals |
| CloudFormation (SAM) + GitHub OIDC | Everything above is code, deployed on every push to `main` without stored AWS keys |

## The model

One gradient-boosted model (LightGBM) is trained on all eight airports together and calibrated
per airport with isotonic regression. Its inputs at forecast time are the airport's own recent
reports (METAR), the three nearest airports' reports, the weather forecast for the target hour,
the time of day and season, and the airport's position and elevation. Training on the airports
together gives the model several times more fog events to learn from than any one airport has.

**How it is tested.** The 2024-25 and 2025-26 winters are held out entirely. Weather inputs for
those winters are the forecasts that were issued 1-2 days earlier (archived), not what
actually happened, so the scores reflect what the live service sees. Calibration is fitted on
one test winter and scored on the other.

**Release gate.** An airport is served only if the model beats both simple alternatives there,
"what is usual for this date and hour" (climatology) and "it stays as it is now"
(persistence), on PR-AUC and Brier score at 7-12 h and 13-24 h ahead. All eight pass.

PR-AUC measures how well a method picks out the foggy hours: 1.0 is perfect, and random
guessing scores about the share of hours with dense fog.

| Airport | Fog hours | 1-6 h | 7-12 h | 13-24 h | 25-48 h | All | Climatology 13-24 h | Persistence 13-24 h | Brier skill |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Delhi (VIDP) | 8.3% | 0.79 | 0.60 | 0.56 | 0.47 | 0.56 | 0.32 | 0.14 | 0.35 |
| Amritsar (VIAR) | 22.5% | 0.90 | 0.83 | 0.78 | 0.73 | 0.79 | 0.49 | 0.40 | 0.50 |
| Lucknow (VILK) | 7.9% | 0.77 | 0.56 | 0.51 | 0.46 | 0.54 | 0.36 | 0.11 | 0.33 |
| Jaipur (VIJP) | 2.3% | 0.68 | 0.54 | 0.46 | 0.30 | 0.43 | 0.15 | 0.07 | 0.27 |
| Varanasi (VEBN) | 11.0% | 0.73 | 0.57 | 0.52 | 0.46 | 0.53 | 0.38 | 0.15 | 0.31 |
| Patna (VEPT) | 3.2% | 0.56 | 0.38 | 0.32 | 0.21 | 0.31 | 0.17 | 0.07 | 0.18 |
| Kolkata (VECC) | 1.8% | 0.52 | 0.33 | 0.25 | 0.19 | 0.26 | 0.08 | 0.03 | 0.15 |
| Guwahati (VEGT) | 1.6% | 0.38 | 0.18 | 0.16 | 0.12 | 0.16 | 0.09 | 0.02 | 0.09 |

Model `r20261218-2345`; source `ml/reports/regional_eval.json`.

**What the numbers say.**

- Skill is highest where fog is common (Amritsar, Delhi, Lucknow, Varanasi) and at short
  range, and falls with distance ahead everywhere.
- Patna, Kolkata and Guwahati pass the gate but score low in absolute terms: dense fog is
  rare there, so treat a forecast for them as a weaker signal.
- For Delhi the shared model scores 0.56 over all leads against 0.55 for a model trained on
  Delhi alone (`ml/reports/model_eval.json`): higher at 1-6 h and 25-48 h, slightly lower at
  7-24 h. The Delhi-only model stays deployed as the automatic fallback.

**A limit of the evaluation.** Two choices were made by looking at scores on the test winters:
keeping all training rows instead of thinning them, and serving Delhi from the shared model
instead of its own. The differences were small (0.56 against 0.55 for Delhi), but it means the
test scores are slightly optimistic for those choices. The baselines, features and calibration
method were fixed beforehand, and the live "checked against reality" card is the check that
does not depend on any of this.

**Flight numbers (optional).** The trip check can fill itself from a flight number, using the
[aviationstack](https://aviationstack.com) flights feed. Its free plan lists flights only a few
hours before they leave (about 4–6 hours, as observed on 20 Dec) and allows about 100 requests a
month, so this covers a flight leaving soon, answers are kept
for three hours, and at most 4 new flight numbers are looked up a day; any other flight is
entered by day and time. The feed writes local times with a `+00:00` tag, so times are read in
the zone it names alongside. It is off by default. To switch it on, store the key as the SSM
SecureString `/fogcast/dev/flight-key` and set the repository variable `FLIGHT_LOOKUP` to `true`.

**What it does not do.** It forecasts fog, not airline decisions: it has no delay or
cancellation data, and a probability is not a guarantee.

To retrain: `fetch_metar.py` and `fetch_weather.py` per airport, then `build_regional.py` and
`train_regional.py` (see each script's docstring), then `publish_model.py`.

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

   The shared eight-airport model is published the same way to
   `/fogcast/dev/regional-model-version`. Setting that parameter to `none` returns the service
   to the Delhi-only model.

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /airports` | public | Airports with a forecast, each with its peak risk for the next 24 h |
| `GET /forecast?station=VIAR` | public | Latest 48 h fog-risk forecast with age and a stale flag (Delhi without `station`) |
| `GET /observations?station=VIAR` | public | Observed visibility, last 48 h |
| `GET /lookback?station=VIAR` | public | The forecast issued about a day ago, for checking against what was observed |
| `POST /watch`, `POST /unwatch` | public | Start or stop alerts for one flight on one browser (push-service addresses only, 500 watches at most, 1 request/s) |
| `GET /flight?number=6E2045` | public | Scheduled times for a flight today, to fill the trip check (optional; off unless a schedule key is configured; answers cached 3 h, 4 outside requests a day, 1 request/s) |
| `GET /health` | public | 200 when a forecast is fresher than 90 min, else 503 |
| `POST /agent` | Cognito JWT | Trip agent (40 questions per user per day) |
| `POST /agent/guest` | public | Trip agent for visitors without an account (see limits below) |

The read routes need no key and send permissive caching headers, so anything can build on them:

```bash
curl "https://p3itvh3hn5.execute-api.ap-south-1.amazonaws.com/forecast?station=VEBN"
# { "station": "VEBN", "issue_time": "...", "model_version": "r20261218-2345",
#   "hours": [ { "target_time": "...", "lead_h": 1, "p_low_vis": 0.12 }, ... ] }
```

Guarding the Bedrock spend, since the guest route is open to anyone:

- Daily quotas, counted atomically in DynamoDB: 15 questions per guest visitor (keyed by an HMAC of
  the network address under a random key replaced every day, never the address itself), 400
  for all guests together, 40 per signed-in user and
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

A static single-page app on one continuous page: the 48 h fog forecast, a trip check that needs
no sign-in, the trip assistant (open to guests; sign in with Google for more questions) and a
replay of past nights with the model's track record. Behind it is a WebGL scene of a runway on
final approach: the fog thickens with the forecast risk and the camera flies down the approach
as the page scrolls. It falls back to a CSS sky without WebGL and holds still under
`prefers-reduced-motion`.

![The opening: the Fogcast wordmark over a runway on final approach, its lights coming on as visibility counts down](.github/readme/opening.jpg)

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
`ml/reports/model_eval.json` (Delhi-only model) and `ml/reports/regional_eval.json` (each
airport on the shared model) at build time.

## Privacy

| What | Where it is kept | For how long |
| --- | --- | --- |
| Spoken questions (microphone) | Turned into text by the browser's own speech service (in Chrome, Google's); Fogcast receives only the text | Not kept by Fogcast |
| Assistant conversations | Only in the page's memory, never in storage; the last 10 turns go with each question | Until you press Clear chat, reload the page or sign out |
| Question and answer text | Not stored or logged on the server: Bedrock invocation logging is off and traces do not capture responses | Not kept |
| Account (Google) | Amazon Cognito: email, user id and the link to the Google account; no password | Until the account is deleted |
| Flight-watch alerts | DynamoDB: the browser's push subscription, the airport and the flight time; no name, account or address | Until you stop watching, or 2 hours after the flight |
| Daily question counters | DynamoDB, keyed by user id, or for guests by a keyed hash of the address whose key is deleted after 2 days | 2 days |
| Agent logs | CloudWatch: question length, token count, tools used; no message text | 14 days |
| API access logs | CloudWatch: source IP, route, status, latency | 14 days |

## Licence

The code is under the [MIT licence](LICENSE). The data it uses keeps its own terms, listed
below; the Open-Meteo APIs are free for non-commercial use.

## Data sources

- METAR/SPECI reports for the eight airports: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml?network=IN__ASOS)
- Hourly ERA5 reanalysis: [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) (CC BY 4.0)

Raw and processed data are not committed; the scripts in `ml/scripts/` recreate them.
