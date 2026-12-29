(() => {
  "use strict";

  const GIST_ID = "5e0130a19db7749029ab19585d4684cd";
  const GIST_OWNER = "rowb1";
  const FEED_FILE = "crossing_feed.json";
  const API_URL = `https://api.github.com/gists/${GIST_ID}`;
  const RAW_URL = `https://gist.githubusercontent.com/${GIST_OWNER}/${GIST_ID}/raw/${FEED_FILE}`;
  const TZ = "Australia/Melbourne";
  const REFRESH_MS = 30_000;
  const STALE_S = 900;
  const GRAPH_SPAN_S = 3600; // Default 60-minute window

  const fmtTime = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const fmtHm = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const fmtDateTime = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const fmtDayDateHm = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const fmtAxisDayHm = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const fmtFullDateTime = new Intl.DateTimeFormat("en-AU", {
    timeZone: TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const state = {
    data: null,
    etag: null,
    useRawFallback: false,
    rateLimitRemaining: 60,
    rateLimitResetMs: 0,
    selectedWeekKey: null,
    lastFetchMs: 0,
    charts: {},
    inFlight: false,
    arrivals: [],
    allArrivals: [],
    selectedArrivalIdx: -1,
    graphLive: true,
    graphEndS: null,
    histStartS: 0,
    nowS: 0,
    dragSuppressClickUntil: 0,
  };

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = String(v);
      else node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function fmtDurShort(totalS) {
    const s = Math.max(0, Math.floor(totalS));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return `${m}m ${String(rem).padStart(2, "0")}s`;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return `${h}h ${mm}m`;
  }

  function fmtMmSs(totalS) {
    const s = Math.max(0, Math.floor(totalS));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  }

  function fmtMinText(val) {
    const n = Number(val || 0);
    if (n >= 60) {
      const h = Math.floor(n / 60);
      const m = Math.round(n % 60);
      return { main: `${n.toFixed(1)} min`, sub: `(${h}h ${m}m)` };
    }
    return { main: `${n.toFixed(1)} min`, sub: "" };
  }

  function isLightScheme() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  }

  function chartThemeColors() {
    const light = isLightScheme();
    return {
      text: light ? "#334155" : "#aeb9c7",
      grid: light ? "rgba(24,32,44,0.10)" : "rgba(237,242,247,0.10)",
      mode: light ? "light" : "dark",
    };
  }

  async function fetchFeed(force = false) {
    if (state.inFlight) return false;
    state.inFlight = true;
    const errBanner = document.getElementById("error-banner");

    try {
      // Auto-recover from raw fallback once GitHub's rate-limit window resets.
      if (state.useRawFallback && state.rateLimitResetMs > 0 && Date.now() >= state.rateLimitResetMs) {
        state.useRawFallback = false;
        state.rateLimitRemaining = 60;
      }

      const canTryApi = !state.useRawFallback || (force && (state.rateLimitRemaining > 1 || Date.now() >= state.rateLimitResetMs));
      let json = null;
      if (canTryApi) {
        const headers = { Accept: "application/vnd.github+json" };
        if (state.etag && !force) headers["If-None-Match"] = state.etag;
        const resp = await fetch(API_URL, { headers, cache: "no-store" });
        const remHeader = resp.headers.get("X-RateLimit-Remaining");
        if (remHeader !== null) {
          const rem = Number(remHeader);
          if (Number.isFinite(rem)) {
            state.rateLimitRemaining = rem;
            if (rem <= 8) state.useRawFallback = true;
          }
        }
        const resetHeader = resp.headers.get("X-RateLimit-Reset");
        if (resetHeader !== null) {
          const resetSec = Number(resetHeader);
          if (Number.isFinite(resetSec) && resetSec > 0) {
            state.rateLimitResetMs = resetSec * 1000;
          }
        }
        if (resp.status === 304 && state.data) {
          state.lastFetchMs = Date.now();
          errBanner.hidden = true;
          updateHeaderClock();
          return true;
        }
        if (resp.status === 403 || resp.status === 429) {
          state.useRawFallback = true;
        } else if (resp.ok) {
          const etag = resp.headers.get("ETag");
          if (etag) state.etag = etag;
          const gist = await resp.json();
          const fileObj = gist && gist.files && gist.files[FEED_FILE];
          if (!fileObj) {
            throw new Error("Feed file missing in Gist");
          }
          if (!fileObj.truncated && fileObj.content) {
            json = JSON.parse(fileObj.content);
          } else {
            const rawResp = await fetch(fileObj.raw_url || `${RAW_URL}?t=${Date.now()}`, { cache: "no-store" });
            if (!rawResp.ok) throw new Error(`Raw feed HTTP ${rawResp.status}`);
            json = await rawResp.json();
          }
        } else {
          throw new Error(`GitHub API HTTP ${resp.status}`);
        }
      }

      if (!json) {
        const sep = RAW_URL.includes("?") ? "&" : "?";
        const resp = await fetch(`${RAW_URL}${sep}t=${Date.now()}`, { cache: "no-store" });
        if (!resp.ok) throw new Error(`Raw feed HTTP ${resp.status}`);
        json = await resp.json();
      }

      if (!json || json.schema_version !== 1) {
        throw new Error("Feed is still initializing — please try again shortly.");
      }

      state.data = json;
      state.lastFetchMs = Date.now();
      if (!state.selectedWeekKey || !json.weeks.some((w) => w.week_key === state.selectedWeekKey)) {
        state.selectedWeekKey = json.current_week_key || (json.weeks[0] && json.weeks[0].week_key);
      }

      errBanner.hidden = true;
      renderAll();
      return true;
    } catch (err) {
      errBanner.textContent = `Could not refresh crossing feed: ${err.message || err}`;
      errBanner.hidden = false;
      const pill = document.getElementById("status-pill");
      if (!state.data) {
        pill.className = "pill pill-stale";
        pill.textContent = "Offline";
      }
      return false;
    } finally {
      state.inFlight = false;
    }
  }

  let pollCooldownTimer = null;
  async function manualPoll() {
    const bannerBtn = document.getElementById("banner-refresh-btn");
    const headerBtn = document.getElementById("refresh-btn");
    if (pollCooldownTimer) {
      clearTimeout(pollCooldownTimer);
      pollCooldownTimer = null;
    }
    const restore = () => {
      if (bannerBtn) {
        bannerBtn.textContent = "Poll latest data now";
        bannerBtn.disabled = false;
      }
      if (headerBtn) {
        headerBtn.textContent = "Refresh";
        headerBtn.disabled = false;
      }
    };
    if (bannerBtn) {
      bannerBtn.disabled = true;
      bannerBtn.textContent = "Polling…";
    }
    if (headerBtn) {
      headerBtn.disabled = true;
      headerBtn.textContent = "Polling…";
    }
    const ok = await fetchFeed(true);
    if (bannerBtn) bannerBtn.textContent = ok ? "Up to date ✓" : "Retry poll";
    if (headerBtn) headerBtn.textContent = ok ? "Up to date ✓" : "Retry";
    pollCooldownTimer = setTimeout(restore, 2000);
  }

  function updateHeaderClock() {
    const d = state.data;
    if (!d) return;
    const nowS = Math.floor(Date.now() / 1000);
    const ageS = Math.max(0, nowS - Number(d.generated_ts || nowS));
    const updatedLabel = document.getElementById("updated-label");
    const genStr = fmtTime.format(new Date(d.generated_ts * 1000));
    updatedLabel.textContent = `Updated ${genStr} (${fmtDurShort(ageS)} ago)`;

    const staleBanner = document.getElementById("stale-banner");
    const isStale = ageS > STALE_S || Boolean(d.gate && d.gate.stale);
    staleBanner.hidden = !isStale;

    const pill = document.getElementById("status-pill");
    if (isStale) {
      pill.className = "pill pill-stale";
      pill.textContent = "Stale feed";
    } else if (d.gate && d.gate.state === "closed") {
      pill.className = "pill pill-closed";
      pill.textContent = "Gate closed";
    } else {
      pill.className = "pill pill-live";
      pill.textContent = "Live";
    }

    // Live ticking gate duration counter
    const durLabel = document.getElementById("gate-duration-label");
    const durVal = document.getElementById("gate-duration-value");
    if (d.gate && d.gate.since_ts) {
      const elapsed = Math.max(0, nowS - Number(d.gate.since_ts));
      if (d.gate.state === "closed") {
        durLabel.textContent = "Down for (m:ss)";
        durVal.textContent = fmtMmSs(elapsed);
      } else {
        durLabel.textContent = "Open for";
        durVal.textContent = fmtDurShort(elapsed);
      }
    } else {
      durVal.textContent = "—";
    }
  }

  function renderGateHero(d) {
    const g = d.gate || {};
    const isOpen = g.state !== "closed";
    const color = isOpen ? "#4caf50" : "#e53935";
    const arm = document.getElementById("gate-arm");
    const lamp = document.getElementById("gate-lamp");
    const label = document.getElementById("gate-label");
    const sublabel = document.getElementById("gate-sublabel");

    arm.classList.toggle("is-closed", !isOpen);
    lamp.setAttribute("fill", color);
    label.setAttribute("fill", color);
    label.textContent = g.state === "unknown" ? "UNKNOWN" : (isOpen ? "OPEN" : "CLOSED");
    sublabel.textContent = isOpen ? "ARM RAISED 90°" : "ARM ACROSS ROAD";

    const downToday = fmtMinText(d.today && d.today.daily_24h);
    document.getElementById("gate-down-today").textContent = downToday.main;
    document.getElementById("gate-last-packet").textContent = g.last_packet_ts
      ? fmtTime.format(new Date(g.last_packet_ts * 1000))
      : "—";
  }

  function renderKpis(d) {
    const e = d.efficiency_today || {};
    const td = d.today || {};
    document.getElementById("today-date-label").textContent = `${td.day || ""} ${td.label || ""}`.trim();
    document.getElementById("kpi-closures").textContent = String(td.closures ?? e.closures_today ?? 0);

    const bt = e.by_type || {};
    const btParts = [];
    if (bt.inbound) btParts.push(`${bt.inbound} in`);
    if (bt.outbound) btParts.push(`${bt.outbound} out`);
    if (bt.multi_train) btParts.push(`${bt.multi_train} multi`);
    const matchedN = Number(e.closures_today || 0);
    document.getElementById("kpi-by-type").textContent = btParts.length
      ? `${matchedN} matched: ${btParts.join(" · ")}`
      : (matchedN ? `${matchedN} matched cycles` : "No matched cycles yet");

    document.getElementById("kpi-down-total").textContent = fmtMinText(td.daily_24h).main;

    if (td.max_s > 0) {
      document.getElementById("kpi-longest").textContent = td.max_mmss || fmtMmSs(td.max_s);
      document.getElementById("kpi-longest-sub").textContent = [td.max_down ? `down ${td.max_down}` : "", td.max_trains || ""]
        .filter(Boolean)
        .join(" · ");
    } else {
      document.getElementById("kpi-longest").textContent = "0.0 min";
      document.getElementById("kpi-longest-sub").textContent = "No closures today";
    }

    document.getElementById("kpi-avg-closure").textContent = `${Number(e.avg_closure_s || 0).toFixed(1)} s`;
    document.getElementById("kpi-avg-dwell").textContent = `avg dwell overlap ${Number(e.avg_dwell_overlap_s || 0).toFixed(1)} s`;
    document.getElementById("kpi-efficiency").textContent = `${Number(e.efficiency_pct || 0).toFixed(1)}%`;
    document.getElementById("kpi-excess").textContent = `${Number(e.avg_excess_down_s || 0).toFixed(1)} s`;

    const pre = Number(e.nominal_pre_warn_s ?? 25);
    const post = Number(e.nominal_post_clear_s ?? 5);
    document.getElementById("benchmark-note").textContent =
      `Nominal safe minimum = road-crossing occupancy + ${pre} s pre-warning + ${post} s post-clearance lift.`;
  }

  function renderWeekSelector(d) {
    const sel = document.getElementById("week-select");
    clear(sel);
    for (const w of d.weeks || []) {
      const opt = el("option", {
        value: w.week_key,
        text: w.is_current_week ? `Current Week — ${w.week_label}` : w.week_label,
      });
      if (w.week_key === state.selectedWeekKey) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function renderTotalsTable(d, week) {
    const td = d.today || {};
    const wt = (week && week.week_totals) || {};
    const wkKey = (week && week.week_key) || "";
    const genStr = fmtTime.format(new Date(d.generated_ts * 1000));

    document.getElementById("totals-meta").textContent = `${week.week_label} · updated ${genStr}`;
    document.getElementById("week-col-header").textContent = `Week Total (${wkKey})`;

    const table = document.querySelector(".totals-table");
    table.style.setProperty("--label-3", `"Week Total (${wkKey})"`);

    const rows = [
      ["Morning Peak", "7am–9am", "#ffb300", td.am_peak_7_9, wt.am_peak_7_9],
      ["Evening Peak", "5pm–7pm", "#00897b", td.pm_peak_17_19, wt.pm_peak_17_19],
      ["Daily (24h)", "12am–12am", "#e53935", td.daily_24h, wt.daily_24h],
      ["Daytime", "6am–6pm", "#fb8c00", td.day_6_18, wt.day_6_18],
      ["Nightly", "6pm–6am", "#5c6bc0", td.night_18_6, wt.night_18_6],
    ];

    const tbody = document.getElementById("totals-tbody");
    clear(tbody);

    for (const [label, rng, col, tVal, wVal] of rows) {
      const tFmt = fmtMinText(tVal);
      const wFmt = fmtMinText(wVal);
      tbody.appendChild(el("tr", {}, [
        el("th", { scope: "row" }, [
          el("span", { class: "swatch", style: `background:${col}` }),
          label,
          el("span", { class: "range-hint", text: `(${rng})` }),
        ]),
        el("td", { class: "num" }, [
          tFmt.main,
          tFmt.sub ? el("span", { class: "sub-val", text: tFmt.sub }) : null,
        ]),
        el("td", { class: "num" }, [
          wFmt.main,
          wFmt.sub ? el("span", { class: "sub-val", text: wFmt.sub }) : null,
        ]),
      ]));
    }

    // Longest Closure row
    const wkL = wt.longest || {};
    tbody.appendChild(el("tr", {}, [
      el("th", { scope: "row" }, [
        el("span", { class: "swatch", style: "background:#8e24aa" }),
        "Longest Closure",
      ]),
      el("td", { class: "num" }, td.max_s > 0
        ? [
            `${Number(td.max_min).toFixed(2)} min`,
            el("span", { class: "sub-val", text: `(${td.max_mmss} · down ${td.max_down})` }),
          ]
        : ["0.0 min"]),
      el("td", { class: "num" }, wkL.max_s > 0
        ? [
            `${Number(wkL.max_min).toFixed(2)} min`,
            el("span", { class: "sub-val", text: `(${wkL.day} ${wkL.max_down})` }),
          ]
        : ["0.0 min"]),
    ]));

    // Closures Count row
    tbody.appendChild(el("tr", {}, [
      el("th", { scope: "row", text: "Closures Count" }),
      el("td", { class: "num", text: String(td.closures ?? 0) }),
      el("td", { class: "num", text: String(wt.closures ?? 0) }),
    ]));
  }

  function renderLegend(containerId, series) {
    const host = document.getElementById(containerId);
    clear(host);
    for (const s of series) {
      host.appendChild(el("span", { class: "legend-item" }, [
        el("span", { class: "swatch", style: `background:${s.color};margin-right:0` }),
        s.label,
      ]));
    }
  }

  function renderGroupedBarChart(containerId, days, series, opts) {
    const host = document.getElementById(containerId);
    clear(host);
    const H = opts.height || 170;
    let maxVal = 0;
    for (const day of days) {
      for (const s of series) {
        const v = Number(day[s.key] || 0);
        if (v > maxVal) maxVal = v;
      }
    }
    const yMax = opts.niceMax(maxVal);

    const plot = el("div", { class: "bar-plot", style: `height:${H}px` });
    for (const i of [4, 3, 2, 1, 0]) {
      const val = (yMax * i) / 4;
      const lbl = opts.roundAxis ? String(Math.round(val)) : (Number.isInteger(val) ? String(val) : val.toFixed(1));
      const pct = ((4 - i) / 4) * 100;
      plot.appendChild(el("div", {
        class: `bar-gridline${i === 0 ? " is-zero" : ""}`,
        style: `top:${pct}%`,
      }, [el("span", { class: "bar-gridlabel", text: lbl })]));
    }

    const cols = el("div", { class: "bar-cols", style: `height:${H + 34}px` });
    days.forEach((day, idx) => {
      const posClass = idx <= 1 ? "pos-left" : (idx >= 5 ? "pos-right" : "pos-mid");
      const tip = el("div", { class: `bgw-tip ${posClass}` });
      tip.appendChild(el("div", {
        class: "bgw-tip-title",
        text: opts.tipTitle ? opts.tipTitle(day) : `${day.day} ${day.label}`,
      }));
      if (opts.tipBody) {
        for (const node of opts.tipBody(day)) tip.appendChild(node);
      } else {
        for (const s of series) {
          tip.appendChild(el("div", { class: "bgw-tip-row" }, [
            el("span", {}, [
              el("span", { class: "swatch", style: `background:${s.color};width:7px;height:7px;margin-right:5px` }),
              s.label,
            ]),
            el("b", { text: `${Number(day[s.key] || 0).toFixed(opts.decimals ?? 1)} m` }),
          ]));
        }
      }

      const group = el("div", {
        class: "bgw-group",
        style: `height:${H}px;max-width:${opts.groupMaxW || 74}px`,
      });
      for (const s of series) {
        const v = Number(day[s.key] || 0);
        const hPx = v > 0 ? Math.max(opts.minBarPx || 3, Math.round((v / yMax) * H)) : 0;
        const valText = opts.barValText ? opts.barValText(v) : (v >= 10 ? String(Math.round(v)) : v.toFixed(1));
        group.appendChild(el("div", {
          class: "bgw-bar-wrap",
          style: `height:${H}px;width:${opts.barWidth || "28%"}`,
        }, [
          v > 0 ? el("div", { class: "bgw-bar-val", text: valText }) : null,
          el("div", {
            class: "bgw-bar",
            style: `height:${hPx}px;background:${s.color}`,
          }),
        ]));
      }

      cols.appendChild(el("div", { class: "bgw-col", tabindex: "0" }, [
        tip,
        group,
        el("div", { class: "bgw-day" }, [
          el("div", { class: `bgw-day-name${day.is_today ? " is-today" : ""}`, text: `${day.day}${day.is_today ? " •" : ""}` }),
          el("div", { class: "bgw-day-date", text: day.label }),
        ]),
      ]));
    });

    plot.appendChild(cols);
    host.appendChild(plot);
  }

  function renderWeeklyCharts(week) {
    const days = (week && week.days) || [];
    const label = (week && week.week_label) || "";
    document.getElementById("bar-daily-meta").textContent = `${label} (min)`;
    document.getElementById("bar-peak-meta").textContent = `${label} (min)`;
    document.getElementById("bar-longest-meta").textContent = `${label} (min · hover or tap bar for details)`;

    const dailySeries = [
      { key: "daily_24h", label: "Daily 24h (12am–12am)", color: "#e53935" },
      { key: "day_6_18", label: "Daytime (6am–6pm)", color: "#fb8c00" },
      { key: "night_18_6", label: "Nightly (6pm–6am)", color: "#5c6bc0" },
    ];
    renderLegend("legend-daily", dailySeries);
    renderGroupedBarChart("chart-weekly-daily", days, dailySeries, {
      height: 170,
      roundAxis: true,
      barWidth: "28%",
      groupMaxW: 74,
      niceMax: (v) => (v <= 0 ? 20 : Math.max(20, Math.ceil((v * 1.15) / 4 / 5) * 5 * 4)),
      tipTitle: (d) => `${d.day} ${d.label} (${d.closures} closures)`,
    });

    const peakSeries = [
      { key: "am_peak_7_9", label: "Morning Peak (7am–9am)", color: "#ffb300" },
      { key: "pm_peak_17_19", label: "Evening Peak (5pm–7pm)", color: "#00897b" },
    ];
    renderLegend("legend-peak", peakSeries);
    renderGroupedBarChart("chart-weekly-peak", days, peakSeries, {
      height: 160,
      roundAxis: true,
      barWidth: "40%",
      groupMaxW: 64,
      niceMax: (v) => (v <= 0 ? 20 : Math.max(20, Math.ceil((v * 1.18) / 4 / 5) * 5 * 4)),
      barValText: (v) => v.toFixed(1),
    });

    renderGroupedBarChart("chart-weekly-longest", days, [
      { key: "max_min", label: "Longest closure", color: "#8e24aa" },
    ], {
      height: 155,
      roundAxis: false,
      barWidth: "100%",
      groupMaxW: 44,
      minBarPx: 4,
      niceMax: (v) => (v <= 0 ? 4 : Math.max(4, Math.ceil((v * 1.25) / 4) * 4)),
      barValText: (v) => v.toFixed(2),
      tipBody: (d) => {
        if (!d.max_s) return [el("div", { text: "No closures recorded" })];
        const items = [
          el("div", {}, ["Duration: ", el("b", { text: `${Number(d.max_min).toFixed(2)} min (${d.max_mmss})` })]),
          el("div", {}, ["Down at: ", el("b", { text: d.max_down })]),
          el("div", { text: `Lifted at: ${d.max_up}` }),
        ];
        if (d.max_trains) items.push(el("div", { style: "opacity:0.85;margin-top:2px", text: d.max_trains }));
        return items;
      },
    });
  }

  function intervalsToSteps(intervals, wStartS, wEndS) {
    const pts = [];
    const clipped = (intervals || [])
      .map(([a, b]) => [Math.max(wStartS, Number(a)), Math.min(wEndS, Number(b))])
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0]);

    let startVal = 0;
    let idx = 0;
    if (clipped.length && clipped[0][0] <= wStartS) {
      startVal = 1;
      pts.push([wStartS * 1000, 1]);
      pts.push([clipped[0][1] * 1000, 0]);
      idx = 1;
    } else {
      pts.push([wStartS * 1000, startVal]);
    }

    for (; idx < clipped.length; idx++) {
      const [a, b] = clipped[idx];
      pts.push([a * 1000, 1]);
      if (b < wEndS) {
        pts.push([b * 1000, 0]);
      }
    }
    const lastVal = pts.length ? pts[pts.length - 1][1] : 0;
    if (!pts.length || pts[pts.length - 1][0] < wEndS * 1000) {
      pts.push([wEndS * 1000, lastVal]);
    }
    return pts;
  }

  function stepsToMs(steps, sign = 1) {
    return (steps || []).map(([tsS, val]) => [Number(tsS) * 1000, Number(val) * sign]);
  }

  function clipStepsWindow(steps, wStartS, wEndS, sign = 1) {
    const arr = steps || [];
    if (!arr.length) return [[wStartS * 1000, 0], [wEndS * 1000, 0]];
    let seedVal = 0;
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const ts = Number(arr[i][0]);
      const val = Number(arr[i][1]) * sign;
      if (ts <= wStartS) {
        seedVal = val;
      } else if (ts <= wEndS) {
        if (!out.length) out.push([wStartS * 1000, seedVal]);
        out.push([ts * 1000, val]);
      } else {
        break;
      }
    }
    if (!out.length) {
      return [[wStartS * 1000, seedVal], [wEndS * 1000, seedVal]];
    }
    if (out[out.length - 1][0] < wEndS * 1000) {
      out.push([wEndS * 1000, out[out.length - 1][1]]);
    }
    return out;
  }

  function unpackAllArrivals(tl) {
    if (Array.isArray(tl.station_arrivals_rows) && tl.station_arrivals_rows.length) {
      return tl.station_arrivals_rows.map((r) => {
        const ts = Number(r[0]);
        const trainId = r[1] || "Train";
        const consist = r[2] || null;
        const lineCode = r[3] || "";
        const dirCode = r[4] || "U";
        const stopped = Boolean(r[5]);
        const approachSpd = r[6] != null ? Number(r[6]) : null;
        const minSpd = r[7] != null ? Number(r[7]) : null;
        const minDist = r[8] != null ? Number(r[8]) : null;
        const bearing = r[9] != null ? Number(r[9]) : null;
        const zoneEnterTs = r[10] != null ? Number(r[10]) : null;
        const zoneSec = r[11] != null ? Number(r[11]) : 0;
        const tripId = r[12] || null;
        const line = lineCode === "WER" ? "Werribee" : (lineCode === "WIL" ? "Williamstown" : (lineCode || "Metro"));
        const direction = dirCode === "C" ? "citybound" : (dirCode === "O" ? "outbound" : "unknown");
        const destination = direction === "citybound"
          ? "Flinders St (City Loop)"
          : (line === "Werribee" || line === "Williamstown" ? line : "Outbound");
        return {
          ts,
          time: fmtFullDateTime.format(new Date(ts * 1000)),
          shortTime: fmtTime.format(new Date(ts * 1000)),
          train_id: String(trainId),
          consist,
          line,
          direction,
          destination,
          stopped,
          approach_speed_kmh: approachSpd,
          min_speed_kmh: minSpd,
          min_dist_m: minDist,
          bearing_deg: bearing,
          zone_enter_ts: zoneEnterTs,
          zone_enter_time: zoneEnterTs ? fmtFullDateTime.format(new Date(zoneEnterTs * 1000)) : null,
          zone_seconds: zoneSec,
          trip_id: tripId,
        };
      });
    }
    return (tl.station_arrivals_2h || []).map((a) => {
      const ts = Number(a.ts);
      return {
        ...a,
        ts,
        time: Number.isFinite(ts) ? fmtFullDateTime.format(new Date(ts * 1000)) : (a.time || "—"),
        zone_enter_time: a.zone_enter_ts
          ? fmtFullDateTime.format(new Date(Number(a.zone_enter_ts) * 1000))
          : (a.zone_enter_time || null),
      };
    });
  }

  function syncSliderCssVars(slider) {
    if (!slider) return;
    slider.style.setProperty("--attr-min", slider.min || 0);
    slider.style.setProperty("--attr-max", slider.max || 100);
    slider.style.setProperty("--control-value", slider.value || 0);
  }

  function baseApexOptions(yMin, yMax, tickAmount, height, wStartMs, wEndMs) {
    const c = chartThemeColors();
    return {
      chart: {
        type: "line",
        height,
        animations: { enabled: false },
        toolbar: { show: false },
        zoom: { enabled: false },
        background: "transparent",
        foreColor: c.text,
      },
      theme: { mode: c.mode },
      grid: { borderColor: c.grid },
      stroke: { curve: "stepline", width: 2 },
      dataLabels: { enabled: false },
      legend: { position: "top", horizontalAlign: "left" },
      xaxis: {
        type: "datetime",
        min: wStartMs,
        max: wEndMs,
        labels: {
          datetimeUTC: false,
          formatter: (_val, ts) => (ts ? fmtHm.format(new Date(ts)) : ""),
        },
        tooltip: { enabled: false },
      },
      yaxis: {
        min: yMin,
        max: yMax,
        tickAmount,
        decimalsInFloat: 0,
        labels: { formatter: (v) => String(Math.round(v)) },
      },
      tooltip: {
        x: {
          formatter: (ts) => fmtDateTime.format(new Date(ts)),
        },
      },
    };
  }

  function upsertChart(key, elId, options, series) {
    if (typeof ApexCharts === "undefined") return;
    if (!state.charts[key]) {
      const host = document.getElementById(elId);
      clear(host);
      state.charts[key] = new ApexCharts(host, { ...options, series });
      state.charts[key].render();
    } else {
      state.charts[key].updateOptions({
        xaxis: options.xaxis,
        theme: options.theme,
        chart: { foreColor: options.chart.foreColor },
        grid: options.grid,
      }, false, false);
      state.charts[key].updateSeries(series, false);
    }
  }

  function escapeHtml(v) {
    return String(v ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    }[ch]));
  }

  function findNearestArrival(arrivals, tsMs, maxDiffMs = 45_000) {
    if (!arrivals || !arrivals.length || !Number.isFinite(tsMs)) return { idx: -1, item: null };
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < arrivals.length; i++) {
      const diff = Math.abs(Number(arrivals[i].ts) * 1000 - tsMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestDiff <= maxDiffMs ? { idx: bestIdx, item: arrivals[bestIdx] } : { idx: -1, item: null };
  }

  function openTrainDialog(idx) {
    const dlg = document.getElementById("train-dialog");
    const arr = state.arrivals || [];
    if (!dlg || idx < 0 || idx >= arr.length) return;
    state.selectedArrivalIdx = idx;
    const a = arr[idx];

    document.getElementById("train-dialog-title").textContent = `Train ${a.train_id}`;
    const badge = document.getElementById("train-dialog-badge");
    badge.className = `pill ${a.direction === "citybound" ? "pill-live" : "pill-loading"}`;
    badge.textContent = `${a.line} · ${a.direction}`;

    const body = document.getElementById("train-dialog-body");
    clear(body);
    const rows = [
      ["Train ID (lead car)", a.train_id],
      ["Destination", a.destination],
      ["Yarraville arrival", a.time],
      ["Stopping pattern", a.stopped ? "Stopped at Yarraville" : "Non-stop in feed"],
      ["Approach / min speed", (a.approach_speed_kmh != null || a.min_speed_kmh != null)
        ? `${a.approach_speed_kmh ?? "—"} / ${a.min_speed_kmh ?? "—"} km/h`
        : "—"],
      ["Closest GPS distance", a.min_dist_m != null ? `${a.min_dist_m} m` : "—"],
      ["Car consist", a.consist || "—"],
      ["500 m zone entry", a.zone_enter_time ? `${a.zone_enter_time} (${a.zone_seconds ?? 0} s)` : "—"],
      ["Bearing", a.bearing_deg != null ? `${a.bearing_deg}°` : "—"],
      ["GTFS-R Trip ID", a.trip_id || "—"],
    ];
    for (const [k, v] of rows) {
      body.appendChild(el("dt", { text: k }));
      body.appendChild(el("dd", { text: String(v) }));
    }

    document.getElementById("train-dialog-pos").textContent = `${idx + 1} / ${arr.length}`;
    document.getElementById("train-prev-btn").disabled = idx <= 0;
    document.getElementById("train-next-btn").disabled = idx >= arr.length - 1;
    if (!dlg.open) dlg.showModal();
  }

  function renderTimelines(d) {
    const tl = d.timelines || {};
    const nowS = Number(tl.now_ts || d.generated_ts);
    const dataStartS = d.gate && d.gate.data_start_ts ? Number(d.gate.data_start_ts) : nowS - 86400;

    const w30Start = nowS - 1800;
    const w24Start = Math.max(Number(tl.window_24h_start_ts || nowS - 86400), dataStartS);

    const gate30 = intervalsToSteps(tl.gate_intervals_24h, w30Start, nowS);
    const gate24 = intervalsToSteps(tl.gate_intervals_24h, w24Start, nowS);

    upsertChart(
      "gate30",
      "chart-gate-30m",
      {
        ...baseApexOptions(0, 1, 1, 220, w30Start * 1000, nowS * 1000),
        colors: ["#e53935"],
      },
      [{ name: "Closed (1) / Open (0)", type: "line", data: gate30 }]
    );

    upsertChart(
      "gate24",
      "chart-gate-24h",
      {
        ...baseApexOptions(0, 1, 1, 220, w24Start * 1000, nowS * 1000),
        colors: ["#e53935"],
      },
      [{ name: "Closed (1) / Open (0)", type: "line", data: gate24 }]
    );

    state.allArrivals = unpackAllArrivals(tl);
    state.nowS = nowS;
    state.histStartS = Number(tl.history_start_ts || dataStartS);
    renderGraphB();
  }

  function getGraphBBounds(d) {
    const tl = (d && d.timelines) || {};
    const nowS = Number(tl.now_ts || (d && d.generated_ts) || Math.floor(Date.now() / 1000));
    const dataStartS = Number(
      tl.history_start_ts ||
      (d && d.gate && d.gate.data_start_ts) ||
      (nowS - 86400)
    );
    const spanS = Math.min(GRAPH_SPAN_S, Math.max(300, nowS - dataStartS));
    const minEndS = dataStartS + spanS;
    let viewEndS = nowS;
    if (!state.graphLive && state.graphEndS !== null) {
      if (state.graphEndS >= nowS - 15) {
        state.graphLive = true;
        viewEndS = nowS;
      } else {
        viewEndS = Math.max(minEndS, Math.min(nowS, Math.round(state.graphEndS)));
      }
    }
    state.graphEndS = viewEndS;
    const viewStartS = Math.max(dataStartS, viewEndS - GRAPH_SPAN_S);
    return { nowS, dataStartS, minEndS, viewStartS, viewEndS, spanS };
  }

  function updateGraphBChrome(d, bounds) {
    const { nowS, dataStartS, minEndS, viewStartS, viewEndS } = bounds;
    const tl = (d && d.timelines) || {};
    const tlogStart = tl.train_log_start_ts ? Number(tl.train_log_start_ts) : 0;

    const rangeLabel = document.getElementById("timeline-range-label");
    if (rangeLabel) {
      const startTxt = fmtDayDateHm.format(new Date(viewStartS * 1000));
      const endTxt = fmtDayDateHm.format(new Date(viewEndS * 1000));
      const tag = state.graphLive
        ? "Live · last 60 min"
        : `${fmtDurShort(Math.max(0, nowS - viewEndS))} ago`;
      rangeLabel.textContent = `${startTxt} – ${endTxt} (${tag})`;
    }

    const covNote = document.getElementById("timeline-coverage-note");
    if (covNote) {
      const baseText = "Amber dots (−2.5) = GTFS-R Yarraville arrivals (click dot or ID for details) · Drag chart or slider below to scroll through history";
      if (tlogStart > 0 && viewStartS < tlogStart) {
        covNote.textContent = `${baseText} · Boom gate & GTFS-R history from ${fmtDayDateHm.format(new Date(dataStartS * 1000))}; camera train tracking begins ${fmtDayDateHm.format(new Date(tlogStart * 1000))}.`;
      } else {
        covNote.textContent = baseText;
      }
    }

    const slider = document.getElementById("timeline-slider");
    if (slider) {
      slider.min = String(minEndS);
      slider.max = String(nowS);
      slider.value = String(viewEndS);
      slider.disabled = nowS <= minEndS;
      slider.setAttribute(
        "aria-valuetext",
        `${fmtDayDateHm.format(new Date(viewStartS * 1000))} to ${fmtDayDateHm.format(new Date(viewEndS * 1000))}`
      );
      syncSliderCssVars(slider);
    }

    const minLbl = document.getElementById("scrubber-min-label");
    if (minLbl) minLbl.textContent = `Earliest: ${fmtDayDateHm.format(new Date(dataStartS * 1000))}`;
    const maxLbl = document.getElementById("scrubber-max-label");
    if (maxLbl) maxLbl.textContent = `Now: ${fmtDayDateHm.format(new Date(nowS * 1000))}`;
    const scStatus = document.getElementById("scrubber-status");
    if (scStatus) {
      scStatus.textContent = state.graphLive
        ? "Showing latest 60 min"
        : `Ending ${fmtDurShort(Math.max(0, nowS - viewEndS))} ago`;
    }

    const atStart = viewStartS <= dataStartS + 1;
    const atLive = state.graphLive || viewEndS >= nowS - 1;
    const b1w = document.getElementById("jump-back-1w");
    const b24 = document.getElementById("jump-back-24h");
    const b1h = document.getElementById("jump-back-1h");
    const f1h = document.getElementById("jump-fwd-1h");
    const f24 = document.getElementById("jump-fwd-24h");
    const liveBtn = document.getElementById("jump-live");
    if (b1w) b1w.disabled = atStart;
    if (b24) b24.disabled = atStart;
    if (b1h) b1h.disabled = atStart;
    if (f1h) f1h.disabled = atLive;
    if (f24) f24.disabled = atLive;
    if (liveBtn) {
      liveBtn.textContent = atLive ? "● Live (last 60m)" : "↩ Back to Live";
      liveBtn.classList.toggle("btn-live-active", atLive);
      liveBtn.classList.toggle("btn-primary", !atLive);
    }
  }

  let graphBRaf = 0;
  function scheduleRenderGraphB() {
    if (graphBRaf) return;
    graphBRaf = requestAnimationFrame(() => {
      graphBRaf = 0;
      renderGraphB();
    });
  }

  function setGraphEnd(newEndS) {
    if (!state.data) return;
    const bounds = getGraphBBounds(state.data);
    if (newEndS >= bounds.nowS - 15) {
      state.graphLive = true;
      state.graphEndS = bounds.nowS;
    } else {
      state.graphLive = false;
      state.graphEndS = Math.max(bounds.minEndS, Math.min(bounds.nowS, Math.round(newEndS)));
    }
    scheduleRenderGraphB();
  }

  function renderGraphB() {
    const d = state.data;
    if (!d) return;
    const tl = d.timelines || {};
    const bounds = getGraphBBounds(d);
    const { viewStartS, viewEndS } = bounds;
    updateGraphBChrome(d, bounds);

    const gateIntervals = tl.gate_intervals_history || tl.gate_intervals_24h || [];
    const gateWin = intervalsToSteps(gateIntervals, viewStartS, viewEndS);
    const inbB = clipStepsWindow(tl.inbound_steps_history || tl.inbound_steps_2h || [], viewStartS, viewEndS, +1);
    const outB = clipStepsWindow(tl.outbound_steps_history || tl.outbound_steps_2h || [], viewStartS, viewEndS, -1);
    const arrivals = state.allArrivals.filter((a) => Number(a.ts) >= viewStartS && Number(a.ts) <= viewEndS);
    state.arrivals = arrivals;
    const arrivalPts = arrivals.map((a) => [Number(a.ts) * 1000, -2.5]);

    const c = chartThemeColors();
    const baseB = baseApexOptions(-3, 2, 5, 360, viewStartS * 1000, viewEndS * 1000);
    baseB.xaxis = {
      ...baseB.xaxis,
      tickAmount: 8,
      labels: {
        datetimeUTC: false,
        formatter: (_val, ts) => (ts ? fmtAxisDayHm.format(new Date(ts)) : ""),
      },
    };
    const graphBOptions = {
      ...baseB,
      chart: {
        ...baseB.chart,
        events: {
          markerClick: (_ev, _ctx, cfg) => {
            if (performance.now() < state.dragSuppressClickUntil) return;
            if (!cfg || cfg.seriesIndex !== 3) return;
            const xMs = cfg.w?.globals?.seriesX?.[3]?.[cfg.dataPointIndex];
            const hit = findNearestArrival(state.arrivals, xMs, 90_000);
            if (hit.idx >= 0) openTrainDialog(hit.idx);
          },
          click: (ev, ctx, cfg) => {
            if (performance.now() < state.dragSuppressClickUntil) return;
            if (cfg && cfg.seriesIndex === 3 && cfg.dataPointIndex >= 0) {
              const xMs = ctx?.w?.globals?.seriesX?.[3]?.[cfg.dataPointIndex];
              const hit = findNearestArrival(state.arrivals, xMs, 90_000);
              if (hit.idx >= 0) {
                openTrainDialog(hit.idx);
                return;
              }
            }
            // Also support clicking the train ID label slightly above the dot.
            if (!ev || !ctx || !ctx.w || !ctx.w.globals) return;
            const g = ctx.w.globals;
            const hostEl = document.getElementById("chart-graph-b");
            if (!hostEl) return;
            const inner = hostEl.querySelector(".apexcharts-grid");
            if (!inner) return;
            const rect = inner.getBoundingClientRect();
            const relX = ev.clientX - rect.left;
            if (relX < -10 || relX > rect.width + 10) return;
            const xFrac = Math.min(1, Math.max(0, relX / Math.max(1, rect.width)));
            const clickedMs = g.minX + xFrac * (g.maxX - g.minX);
            const yRel = (ev.clientY - rect.top) / Math.max(1, rect.height);
            if (yRel < 0.72) return; // only bottom lane near -2.5
            const hit = findNearestArrival(state.arrivals, clickedMs, 150_000);
            if (hit.idx >= 0) openTrainDialog(hit.idx);
          },
        },
      },
      colors: ["#e53935", "#2ecc71", "#2196f3", "#ffb300"],
      stroke: {
        curve: ["stepline", "stepline", "stepline", "straight"],
        width: [2, 2, 2, 0],
      },
      fill: {
        type: ["solid", "solid", "solid", "solid"],
        opacity: [0.25, 1, 1, 1],
      },
      markers: {
        size: [0, 0, 0, 7],
        strokeWidth: 1.5,
        strokeColors: c.mode === "light" ? "#ffffff" : "#181f29",
        hover: { size: 10 },
      },
      annotations: {
        yaxis: [
          {
            y: -2.5,
            borderColor: "rgba(255, 179, 0, 0.35)",
            strokeDashArray: 4,
          },
        ],
      },
      dataLabels: {
        enabled: true,
        enabledOnSeries: [3],
        offsetY: -9,
        style: {
          fontSize: "10px",
          fontWeight: 700,
          colors: ["#ffb300"],
        },
        background: {
          enabled: true,
          foreColor: "#11161d",
          padding: 2,
          borderRadius: 3,
          borderWidth: 0,
          opacity: 0.9,
        },
        formatter: (_val, opts) => {
          const xMs = opts.w?.globals?.seriesX?.[opts.seriesIndex]?.[opts.dataPointIndex];
          const hit = findNearestArrival(state.arrivals, xMs, 90_000);
          return hit.item ? hit.item.train_id : "";
        },
      },
      tooltip: {
        ...baseB.tooltip,
        custom: ({ series, seriesIndex, dataPointIndex, w }) => {
          const xMs = w.globals.seriesX[seriesIndex][dataPointIndex];
          const hdr = escapeHtml(fmtFullDateTime.format(new Date(xMs)));
          const gVal = series[0] && series[0][dataPointIndex];
          const iVal = series[1] && series[1][dataPointIndex];
          const oVal = series[2] && series[2][dataPointIndex];

          const hit = findNearestArrival(
            state.arrivals,
            xMs,
            seriesIndex === 3 ? 90_000 : 30_000
          );
          let html = `<div style="padding:8px 10px;background:rgba(16,21,29,0.96);color:#f5f7fa;border:1px solid rgba(255,255,255,0.18);border-radius:8px;font-size:12px;max-width:290px;">`;
          html += `<div style="font-weight:700;margin-bottom:4px;opacity:0.9;">${hdr}</div>`;
          if (seriesIndex !== 3) {
            if (gVal != null) html += `<div><span style="color:#e53935;">●</span> Gate closed: <b>${Math.round(gVal)}</b></div>`;
            if (iVal != null) html += `<div><span style="color:#2ecc71;">●</span> Inbound: <b>${Math.round(iVal)}</b></div>`;
            if (oVal != null) html += `<div><span style="color:#2196f3;">●</span> Outbound: <b>${Math.round(oVal)}</b></div>`;
          }
          if (hit.item) {
            const a = hit.item;
            html += `<div class="apex-train-tip">`;
            html += `<div class="apex-train-tip-title">● Train ${escapeHtml(a.train_id)} (${escapeHtml(a.line)})</div>`;
            html += `<div>${escapeHtml(a.direction)} → ${escapeHtml(a.destination)}</div>`;
            html += `<div>Arrived: <b>${escapeHtml(a.time)}</b> · ${a.stopped ? "Stopped at Yarraville" : "Non-stop in feed"}</div>`;
            if (a.approach_speed_kmh != null || a.min_speed_kmh != null) {
              html += `<div>Speed: ${escapeHtml(a.approach_speed_kmh ?? "—")} / ${escapeHtml(a.min_speed_kmh ?? "—")} km/h</div>`;
            }
            if (a.min_dist_m != null) html += `<div>Closest GPS fix: ${escapeHtml(a.min_dist_m)} m</div>`;
            if (a.consist) html += `<div>Consist: ${escapeHtml(a.consist)}</div>`;
            if (a.trip_id) html += `<div style="opacity:0.75;">Trip: ${escapeHtml(a.trip_id)}</div>`;
            html += `<div class="apex-train-tip-hint">Click dot to open pop-up</div>`;
            html += `</div>`;
          }
          html += `</div>`;
          return html;
        },
      },
    };

    upsertChart("graphB", "chart-graph-b", graphBOptions, [
      { name: "Gate closed (0/1)", type: "area", data: gateWin },
      { name: "Inbound (+1/+2)", type: "line", data: inbB },
      { name: "Outbound (−1/−2)", type: "line", data: outB },
      { name: "Yarraville arrival (feed)", type: "line", data: arrivalPts },
    ]);
  }

  function renderAll() {
    const d = state.data;
    if (!d) return;
    renderGateHero(d);
    renderKpis(d);
    renderWeekSelector(d);
    const week = (d.weeks || []).find((w) => w.week_key === state.selectedWeekKey) || (d.weeks || [])[0] || { week_key: "", week_label: "", days: [], week_totals: {} };
    renderTotalsTable(d, week);
    renderWeeklyCharts(week);
    renderTimelines(d);
    updateHeaderClock();
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("refresh-btn").addEventListener("click", manualPoll);
    const bannerBtn = document.getElementById("banner-refresh-btn");
    if (bannerBtn) bannerBtn.addEventListener("click", manualPoll);
    document.getElementById("week-select").addEventListener("change", (ev) => {
      state.selectedWeekKey = ev.target.value;
      if (state.data) {
        const week = (state.data.weeks || []).find((w) => w.week_key === state.selectedWeekKey);
        if (week) {
          renderTotalsTable(state.data, week);
          renderWeeklyCharts(week);
        }
      }
    });

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        if (state.data) renderTimelines(state.data);
      });
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - state.lastFetchMs > 25_000) {
        fetchFeed(false);
      }
    });

    // Train feed dialog navigation + light-dismiss fallback for browsers without closedby
    const dlg = document.getElementById("train-dialog");
    if (dlg) {
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        const outside = (e) => {
          const r = dlg.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dlg.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
        dlg.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dlg.close(); });
      }
      document.getElementById("train-prev-btn").addEventListener("click", () => {
        if (state.selectedArrivalIdx > 0) openTrainDialog(state.selectedArrivalIdx - 1);
      });
      document.getElementById("train-next-btn").addEventListener("click", () => {
        if (state.selectedArrivalIdx < state.arrivals.length - 1) openTrainDialog(state.selectedArrivalIdx + 1);
      });
    }

    // Timeline navigation buttons + range slider + drag/wheel panning
    const bindJump = (id, deltaS) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener("click", () => {
        if (!state.data) return;
        const b = getGraphBBounds(state.data);
        setGraphEnd(b.viewEndS + deltaS);
      });
    };
    bindJump("jump-back-1w", -7 * 86400);
    bindJump("jump-back-24h", -86400);
    bindJump("jump-back-1h", -3600);
    bindJump("jump-fwd-1h", +3600);
    bindJump("jump-fwd-24h", +86400);

    const liveBtn = document.getElementById("jump-live");
    if (liveBtn) liveBtn.addEventListener("click", () => {
      state.graphLive = true;
      if (state.data) state.graphEndS = getGraphBBounds(state.data).nowS;
      scheduleRenderGraphB();
    });

    const slider = document.getElementById("timeline-slider");
    if (slider) {
      syncSliderCssVars(slider);
      slider.addEventListener("input", () => {
        syncSliderCssVars(slider);
        setGraphEnd(Number(slider.value));
      });
    }

    const graphHost = document.getElementById("chart-graph-b");
    if (graphHost) {
      let dragActive = false;
      let dragging = false;
      let dragStartX = 0;
      let dragStartEndS = 0;
      let dragPlotW = 1;

      graphHost.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0 || !state.data) return;
        const grid = graphHost.querySelector(".apexcharts-grid");
        dragPlotW = grid ? Math.max(120, grid.getBoundingClientRect().width) : Math.max(120, graphHost.clientWidth);
        dragActive = true;
        dragging = false;
        dragStartX = ev.clientX;
        dragStartEndS = getGraphBBounds(state.data).viewEndS;
      });
      window.addEventListener("pointermove", (ev) => {
        if (!dragActive || !state.data) return;
        const dx = ev.clientX - dragStartX;
        if (!dragging && Math.abs(dx) < 6) return;
        dragging = true;
        graphHost.classList.add("is-dragging");
        state.dragSuppressClickUntil = performance.now() + 250;
        const shiftS = (dx / dragPlotW) * GRAPH_SPAN_S;
        setGraphEnd(dragStartEndS - shiftS);
      });
      const endDrag = () => {
        if (!dragActive) return;
        dragActive = false;
        if (dragging) {
          dragging = false;
          graphHost.classList.remove("is-dragging");
          state.dragSuppressClickUntil = performance.now() + 250;
        }
      };
      window.addEventListener("pointerup", endDrag);
      window.addEventListener("pointercancel", endDrag);

      graphHost.addEventListener("wheel", (ev) => {
        if (!state.data) return;
        const horiz = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) || ev.shiftKey;
        if (!horiz) return;
        ev.preventDefault();
        const deltaPx = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
        const grid = graphHost.querySelector(".apexcharts-grid");
        const plotW = grid ? Math.max(120, grid.getBoundingClientRect().width) : Math.max(120, graphHost.clientWidth);
        const shiftS = (deltaPx / plotW) * GRAPH_SPAN_S * 0.8;
        setGraphEnd(getGraphBBounds(state.data).viewEndS + shiftS);
      }, { passive: false });
    }

    fetchFeed(false);
    setInterval(() => {
      if (document.visibilityState !== "hidden") fetchFeed(false);
    }, REFRESH_MS);
    setInterval(updateHeaderClock, 1000);
  });
})();
