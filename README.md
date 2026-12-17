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

## Data sources

- METAR/SPECI reports for VIDP: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/request/download.phtml?network=IN__ASOS)
- Hourly ERA5 reanalysis: [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) (CC BY 4.0)

Raw and processed data are not committed; the scripts in `ml/scripts/` recreate them.
