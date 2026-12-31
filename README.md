# Anderson St Level Crossing — Public Dashboard

- **Version:** 1.11
- **Last Updated:** 2026-12-31

## Version History

| Version | Date | Changes |
| :--- | :--- | :--- |
| 1.11 | 2026-12-31 | Added live **GTFS-R feed status pill & conditional outage banner** next to `Boom gate state vs trains as detected by camera` (backed by `gtfs_realtime` in `public_publisher.py` / `collector.py`), plus an inline SVG **How to interpret the graph shapes** guide showing `0` baseline, `±1` train in camera view, and `±2` train stopped at platform. |
| 1.10 | 2026-12-31 | Pinned the hero **Down-Time Histogram by Closure Duration** card to always show data from the **whole of `epoch1`**, with explicit start/end Melbourne date & time in both the header metadata and bottom caption. |
| 1.9 | 2026-12-31 | Added dataset epoch & interregnum support (`epoch1` / `interregnum1`): dynamic `Epoch 1` selector option in `Period`, `SENSOR OFFLINE` hero/pill status during interregnums (camera & GTFS-R feed stay live), interregnum notice banner, shaded `interregnum1` band + `null` gaps in the red gate-closed timeline trace so unmonitored periods never render as fake `0 = open`. |
| 1.8 | 2026-12-30 | Added full-width 12-bar **Down-Time Histogram by Closure Duration** card (`<30s`, `30-60s`, `1-2m`…`9-10m`, `>10m`) right below the boom gate mimic & Gate Data hero row, following the top `Period` selector with `% of Down-Time` on the vertical axis and WCAG 1.4.13 hoverable/Escape-dismissible tooltips. |
| 1.7 | 2026-12-29 | Renamed `Today's Gate Efficiency` to `Today's Gate Data`, added auto-hiding partial-day cutoff notice (visible only when `data_start_ts > today 00:00 Melbourne`), added **Shortest closure** and **Median closure** tiles & table rows, added interactive **Period selector** (`Today`, `Last 24h`, `Last 7d`, `Last 30d`, `All available`, `Custom period…` with Melbourne `datetime-local` inputs) backed by 95-day compact `closures_rows` in `public_publisher.py`, and added Home-LAN `Live camera view` link (`http://homeassistant.local:8123/lovelace-trains/trains`). |
| 1.6 | 2026-12-29 | Made `Boom gate state vs trains as detected by camera` full-bleed across the viewport, defaulted to a 60-minute (`now() - 60m`) window, added horizontal scrolling (accessible range slider, chart drag-to-pan, horizontal/`Shift+wheel`), quick-jump buttons (`−1 week`, `−24 hrs`, `−1 hr`, `+1 hr`, `+24 hrs`, `Live`), day/date/time formatting across range label/axis/tooltips/dialog, and compact 7-day + 1 h history backed by `public_publisher.py` back to `boom1` field start (`2026-12-28 12:00 AEDT`). |
| 1.5 | 2026-12-29 | Removed Graph A, renamed Graph B to `Boom gate state vs trains as detected by camera`, and added `-2.5` amber GTFS-R Yarraville Station arrival dots with Train ID labels, hover tooltips, and a light-dismiss click pop-up dialog (`<dialog closedby="any">`). |
| 1.4 | 2026-12-29 | Added `train_log_start_ts` Graph A/B window clamping after Option A scrub of `05:38–12:07:40 AEDT` corrupt camera/efficiency rows, and unified `Closures today` KPI with physical `boom1` closures. |
| 1.3 | 2026-12-29 | Added Station-vs-Crossing geometry explanation above Graph A/B (Outbound visible before/during closure; Inbound visible at Platform 1 after gates lift), paired with `orinbot1` `< 1.5 s` live-edge RTSP drain and cross-track direction gating. |
| 1.2 | 2026-12-29 | Backed 2 h Graph A/B timelines by persistent `train_state_log` in `trains.db` (survives restarts, matches HA-NUC), and tightened Graph A/B Y-axes (`0..2`, `-2..2`) so step lines align cleanly with gridlines. |
| 1.1 | 2026-12-29 | Added top ~30 s data-freshness banner with "Poll latest data now" button, tightened auto-refresh to 30 s, and added rate-limit reset auto-recovery in `app.js`. |
| 1.0 | 2026-12-29 | Initial static dashboard for GitHub Pages reading sanitized JSON from an unlisted GitHub Gist. |

## Overview

Read-only public status and analytics webpage for the **Anderson St Level Crossing (Yarraville)**, hosted on GitHub Pages at:

- **Live page:** https://rowb1.github.io/anderson-crossing/
- **Repository:** https://github.com/rowb1/anderson-crossing

## Architecture

1. `train-collector` on `HA-NUC` runs `public_publisher.py`, which builds a strictly allowlisted JSON snapshot (`crossing_feed.json`) from `/config/trains/trains.db` (opened read-only) and pushes it outbound over HTTPS to an unlisted GitHub Gist (`5e0130a19db7749029ab19585d4684cd`).
2. Zero inbound ports or tunnels are opened on the home network.
3. No battery telemetry, LoRa RSSI/SNR, camera streams, internal IP addresses, hostnames, trip/set IDs, or discrepancy debug logs are published.
4. This static site fetches the Gist JSON using GitHub's ETag (`If-None-Match`) caching (falling back to the raw Gist URL if rate-limited) and renders:
   - Live animated 90° boom-gate SVG and ticking state duration counter
   - Full-width 12-bar Down-Time Histogram by Closure Duration (`<30s` to `>600s` / `10 min`, `% of Down-Time`, synced with the top `Period` selector)
   - Today's closure and gate-efficiency KPIs
   - ISO week selector with Down-Time Totals table and three weekly bar charts
   - Stepped ApexCharts timelines (30 min & 24 h gate state, plus a full-width 60-minute scrollable `Boom gate state vs trains as detected by camera` timeline with `−1 week` / `−24 hrs` / `−1 hr` / `Live` jumps, day/date/time labels, and historical `boom1` + GTFS-R feed data back to `2026-12-28 12:00 AEDT`)

All times are displayed in `Australia/Melbourne`.
