(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const state = {
    files: [],
    rows: [],
    isDemo: false,
    isLoading: false,
    summaries: [],
    uniqueCompounds: 0,
    minRuns: 1,
    exactRuns: 1,
    atLeastRuns: 1,
    maxCompounds: 0,
    eulerPlot: null,
    plotHeight: 520
  };

  const plotDescriptions = {
    mean_area: "Top compounds meeting the run threshold, ordered by mean area. Statistics use individual non-missing rows.",
    mean_sd: "Mean area with sample standard deviation; compounds with fewer than two area observations have no measurable error bar.",
    detection_histogram: "Distribution of how many uploaded runs contain each compound. This view includes all compounds.",
    boxplot: "Individual component-area observations for qualifying compounds, grouped by GC run.",
    heatmap: "Log10 of mean positive component area per run for the top qualifying compounds. Missing detections remain blank.",
    paired: "Mean positive area by run for qualifying compounds with a valid positive mean in every uploaded run.",
    correlation: "Pairwise run comparisons use compounds with positive mean area in both runs; axes are logarithmic.",
    retention: "Retention time against positive component area, colored by run. This view includes all uploaded rows.",
    detection_frequency: "Number of compounds found in one, two, or more distinct runs. This view includes all compounds.",
    euler: "All uploaded files together. Each nonblank compound counts once per file, regardless of area. Circle areas and overlaps are approximate; labels and the table give exact counts. Each overlap row includes only the listed files, excluding all others. Search, run thresholds, compound limits, and area units do not affect this view."
  };

  function setNotice(message, isError = false) {
    $("notice").textContent = isError ? "" : message;
    $("error").textContent = isError ? message : "";
  }

  function normalizeHeader(value) {
    return String(value).replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function parseNumber(value) {
    if (value === null || value === undefined || String(value).trim() === "") {
      return { value: null, invalid: false };
    }
    const parsed = Number(String(value).trim().replace(/,/g, ""));
    return Number.isFinite(parsed)
      ? { value: parsed, invalid: false }
      : { value: null, invalid: true };
  }

  function parseCsvFile(file) {
    return new Promise((resolve, reject) => {
      if (!window.Papa) {
        reject(new Error("CSV parsing could not start. Check your internet connection and reload the page."));
        return;
      }

      window.Papa.parse(file, {
        header: true,
        skipEmptyLines: "greedy",
        complete(results) {
          if (results.errors.length > 0) {
            const first = results.errors[0];
            reject(new Error(`${file.name}: malformed CSV near row ${first.row + 1} (${first.message}).`));
            return;
          }
          if (!results.meta.fields || results.data.length === 0) {
            reject(new Error(`${file.name}: the CSV is empty or has no data rows.`));
            return;
          }

          const normalized = results.meta.fields.map(normalizeHeader);
          const required = ["componentrt", "compoundname", "componentarea"];
          const indexes = required.map((name) => normalized.indexOf(name));
          if (indexes.some((index) => index < 0)) {
            const missing = required
              .filter((name, index) => indexes[index] < 0)
              .map((name) => ({
                componentrt: "Component RT",
                compoundname: "Compound Name",
                componentarea: "Component Area"
              })[name]);
            reject(new Error(`${file.name}: missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`));
            return;
          }

          let invalidNumbers = 0;
          const rows = results.data.map((record) => {
            const values = results.meta.fields.map((field) => record[field]);
            const rt = parseNumber(values[indexes[0]]);
            const area = parseNumber(values[indexes[2]]);
            invalidNumbers += Number(rt.invalid) + Number(area.invalid);
            return {
              "Component.RT": rt.value,
              "Compound.Name": String(values[indexes[1]] ?? "").trim(),
              "Component.Area": area.value
            };
          });

          resolve({
            name: file.name,
            rows,
            invalidNumbers
          });
        },
        error(error) {
          reject(new Error(`${file.name}: ${error.message}`));
        }
      });
    });
  }

  function assignRunNames(parsedFiles) {
    const seen = new Map();
    const used = new Set();
    return parsedFiles.map((file) => {
      const base = file.name.replace(/\.[^.]+$/, "") || file.name;
      let count = (seen.get(base) || 0) + 1;
      let runName = count === 1 ? base : `${base} #${count}`;
      while (used.has(runName)) {
        count += 1;
        runName = `${base} #${count}`;
      }
      seen.set(base, count);
      used.add(runName);
      return {
        ...file,
        runName
      };
    });
  }

  function summarize(rows) {
    const byCompound = new Map();
    for (const row of rows) {
      const name = row["Compound.Name"];
      if (!name) continue;
      if (!byCompound.has(name)) {
        byCompound.set(name, { areas: [], runs: new Set() });
      }
      const entry = byCompound.get(name);
      entry.runs.add(row.GC_run);
      if (row["Component.Area"] !== null && Number.isFinite(row["Component.Area"])) {
        entry.areas.push(row["Component.Area"]);
      }
    }

    return Array.from(byCompound, ([name, entry]) => {
      const count = entry.areas.length;
      const mean = count
        ? entry.areas.reduce((sum, area) => sum + area, 0) / count
        : null;
      const variance = count > 1
        ? entry.areas.reduce((sum, area) => sum + (area - mean) ** 2, 0) / (count - 1)
        : null;
      return {
        "Compound.Name": name,
        mean_value: mean,
        sd_value: variance === null ? null : Math.sqrt(variance),
        n_samples: entry.runs.size
      };
    });
  }

  function matchingSummaries() {
    const search = $("search").value.trim().toLocaleLowerCase();
    return state.summaries.filter((summary) =>
      !search || summary["Compound.Name"].toLocaleLowerCase().includes(search)
    ).map((summary) => ({
      ...summary,
      mean_value: scaleArea(summary.mean_value),
      sd_value: scaleArea(summary.sd_value)
    }));
  }

  function scaleArea(value) {
    return value === null ? null : value / ($("area-millions").checked ? 1000000 : 1);
  }

  function areaLabel(label) {
    return $("area-millions").checked ? `${label} (millions)` : label;
  }

  function areaRows() {
    return state.rows.map((row) => ({
      ...row,
      "Component.Area": scaleArea(row["Component.Area"])
    }));
  }

  function areaFilename(filename) {
    return $("area-millions").checked ? filename.replace(/(\.[^.]+)$/, "_millions$1") : filename;
  }

  function detectionCountCompounds(count, atLeast = false) {
    return new Set(state.summaries
      .filter((summary) => atLeast ? summary.n_samples >= count : summary.n_samples === count)
      .map((summary) => summary["Compound.Name"]));
  }

  function updateDetectionDownloads() {
    for (const { id, count, atLeast } of [
      { id: "exact", count: state.exactRuns, atLeast: false },
      { id: "at-least", count: state.atLeastRuns, atLeast: true }
    ]) {
      const compounds = detectionCountCompounds(count, atLeast);
      $(`${id}-runs-value`).textContent = String(count);
      $(`${id}-runs-hint`).textContent = state.files.length
        ? `${compounds.size.toLocaleString()} compound${compounds.size === 1 ? "" : "s"} detected in ${atLeast ? "at least" : "exactly"} ${count} of ${state.files.length} input files.`
        : "Upload files to choose a detection count.";
      $(`download-${id}`).disabled = compounds.size === 0;
    }
  }

  function qualifyingSummaries() {
    return matchingSummaries()
      .filter((summary) => summary.n_samples >= state.minRuns)
      .sort((a, b) => (b.mean_value ?? -Infinity) - (a.mean_value ?? -Infinity));
  }

  function visibleCompounds(summaries = qualifyingSummaries()) {
    return summaries.slice(0, state.maxCompounds);
  }

  function addTableRow(body, cells, numericIndexes = []) {
    const tr = document.createElement("tr");
    cells.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (numericIndexes.includes(index)) td.className = "numeric";
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }

  function setEmptyTable(body, columnCount, message) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.className = "empty-cell";
    td.colSpan = columnCount;
    td.textContent = message;
    tr.appendChild(td);
    body.replaceChildren(tr);
  }

  function formatNumber(value) {
    return value === null || !Number.isFinite(value)
      ? "—"
      : new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 }).format(value);
  }

  function updateTables() {
    $("mean-area-heading").textContent = areaLabel("Mean area");
    $("sd-area-heading").textContent = areaLabel("Standard deviation");
    $("data-area-heading").textContent = areaLabel("Component area");
    const qualifying = qualifyingSummaries();
    const below = matchingSummaries().filter((summary) => summary.n_samples < state.minRuns);
    const summaryShown = qualifying.slice(0, 500);
    const summaryBody = $("summary-body");
    summaryBody.replaceChildren();
    for (const row of summaryShown) {
      addTableRow(summaryBody, [
        row["Compound.Name"],
        formatNumber(row.mean_value),
        formatNumber(row.sd_value),
        String(row.n_samples)
      ], [1, 2, 3]);
    }
    if (!summaryShown.length) {
      setEmptyTable(summaryBody, 4, "No compounds match the current search and run threshold.");
    }
    $("summary-count").textContent =
      `${summaryShown.length.toLocaleString()} of ${qualifying.length.toLocaleString()} qualifying compounds shown. ` +
      `${below.length.toLocaleString()} compounds are below the threshold.`;

    const search = $("search").value.trim().toLocaleLowerCase();
    const matchingRows = state.rows.filter((row) =>
      !search || row["Compound.Name"].toLocaleLowerCase().includes(search)
    );
    const visibleRows = matchingRows.slice(0, 500);
    const dataBody = $("data-body");
    dataBody.replaceChildren();
    for (const row of visibleRows) {
      addTableRow(dataBody, [
        formatNumber(row["Component.RT"]),
        row["Compound.Name"] || "—",
        formatNumber(scaleArea(row["Component.Area"])),
        row.GC_run
      ], [0, 2]);
    }
    if (!visibleRows.length) {
      setEmptyTable(dataBody, 4, "No rows match the current search.");
    }
    $("data-count").textContent =
      `${visibleRows.length.toLocaleString()} of ${matchingRows.length.toLocaleString()} matching rows shown.`;

    $("metric-qualifying").textContent = qualifying.length.toLocaleString();
    $("download-qualifying").disabled = false;
    $("download-below").disabled = false;
    $("download-combined").disabled = false;
    updateDetectionDownloads();
  }

  function setControlValues() {
    const runs = state.files.length;
    const compounds = state.uniqueCompounds;
    const minRuns = $("min-runs");
    const maxCompounds = $("max-compounds");
    for (const [id, count] of [["exact-runs", state.exactRuns], ["at-least-runs", state.atLeastRuns]]) {
      const slider = $(id);
      slider.disabled = runs === 0;
      slider.max = String(Math.max(1, runs));
      slider.value = String(count);
    }
    updateDetectionDownloads();
    minRuns.disabled = runs === 0;
    minRuns.max = String(Math.max(1, runs));
    minRuns.value = String(state.minRuns);
    $("min-runs-value").textContent = String(state.minRuns);
    maxCompounds.max = String(compounds);
    maxCompounds.value = String(state.maxCompounds);
    $("max-compounds-value").textContent = String(state.maxCompounds);
    maxCompounds.disabled = compounds === 0;
    $("max-compounds-hint").textContent = compounds
      ? `Choose 1 to ${compounds.toLocaleString()} unique compounds in the uploaded files.`
      : "No nonblank compound names were found.";
  }

  function updateMetricsAndFiles() {
    $("metric-runs").textContent = state.files.length.toLocaleString();
    $("metric-rows").textContent = state.rows.length.toLocaleString();
    $("metric-compounds").textContent = state.uniqueCompounds.toLocaleString();

    const fileList = $("file-list");
    fileList.replaceChildren();
    for (const file of state.files) {
      const chip = document.createElement("span");
      chip.className = "file-chip";
      const name = document.createElement("span");
      name.className = "file-chip-name";
      name.textContent = file.runName;
      const count = document.createElement("span");
      count.className = "file-chip-count";
      count.textContent = `${file.rows.length.toLocaleString()} rows`;
      chip.append(name, count);
      fileList.appendChild(chip);
    }
    $("clear-files").disabled = state.files.length === 0 || state.isLoading;
    $("workspace").hidden = state.files.length === 0;
    $("empty-state").hidden = state.files.length > 0;
    $("download-plot").disabled = state.files.length === 0;
    setControlValues();
  }

  function runMeans(rows) {
    const grouped = new Map();
    for (const row of rows) {
      const area = row["Component.Area"];
      if (!row["Compound.Name"] || area === null || !Number.isFinite(area)) continue;
      const key = `${row["Compound.Name"]}\u0000${row.GC_run}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          compound: row["Compound.Name"],
          run: row.GC_run,
          sum: 0,
          count: 0
        });
      }
      const item = grouped.get(key);
      item.sum += area;
      item.count += 1;
    }
    return Array.from(grouped.values(), (item) => ({
      compound: item.compound,
      run: item.run,
      mean: item.sum / item.count
    })).filter((item) => Number.isFinite(item.mean) && item.mean > 0);
  }

  function emptyChart(message) {
    const chart = $("chart");
    if (window.Plotly && chart.data) window.Plotly.purge(chart);
    chart.replaceChildren();
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    empty.textContent = message;
    chart.appendChild(empty);
    state.plotHeight = 420;
  }

  function makeEulerPlot(layout) {
    if (!window.venn) {
      return { empty: "Euler diagrams could not load. Check your internet connection and reload the page." };
    }
    if (!state.summaries.length) {
      return { empty: "No nonblank compound names are available for an Euler diagram." };
    }
    if (state.eulerPlot) return state.eulerPlot;

    const memberships = new Map();
    state.files.forEach((file, index) => {
      for (const row of file.rows) {
        const name = row["Compound.Name"];
        if (!name) continue;
        if (!memberships.has(name)) memberships.set(name, new Set());
        memberships.get(name).add(index);
      }
    });
    const grouped = new Map();
    for (const files of memberships.values()) {
      const ids = Array.from(files);
      const key = ids.join(",");
      if (!grouped.has(key)) grouped.set(key, { ids, size: 0 });
      grouped.get(key).size += 1;
    }
    const regions = Array.from(grouped.values())
      .sort((a, b) => b.ids.length - a.ids.length || b.size - a.size || a.ids.join(",").localeCompare(b.ids.join(",")));
    const totals = state.files.map((_, index) =>
      regions.reduce((sum, region) => sum + (region.ids.includes(index) ? region.size : 0), 0)
    );
    const active = totals.map((size, index) => index).filter((index) => totals[index] > 0);
    const areas = new Map();
    const addArea = (ids) => {
      areas.set(ids.join(","), {
        sets: ids.map(String),
        size: regions.reduce((sum, region) =>
          sum + (ids.every((id) => region.ids.includes(id)) ? region.size : 0), 0)
      });
    };
    for (let first = 0; first < active.length; first += 1) {
      addArea([active[first]]);
      for (let second = first + 1; second < active.length; second += 1) {
        addArea([active[first], active[second]]);
      }
    }
    // Include observed higher-order overlaps without enumerating every possible subset.
    for (const region of regions) {
      if (region.ids.length > 2) addArea(region.ids);
    }
    addArea(active);
    const circles = window.venn.normalizeSolution(window.venn.venn(Array.from(areas.values())));
    for (const id of active) {
      const circle = circles[id];
      if (!circle || ![circle.x, circle.y, circle.radius].every(Number.isFinite) || circle.radius <= 0) {
        throw new Error("The Euler layout could not be calculated for these files.");
      }
    }
    const colors = ["#2874a6", "#dd8f32", "#3b936f", "#906fbd", "#bf5a55", "#4c9da0", "#b36b99"];
    const traces = active.map((id) => {
      const circle = circles[id];
      const angles = Array.from({ length: 129 }, (_, index) => index * 2 * Math.PI / 128);
      return {
        type: "scatter",
        mode: "lines",
        name: `F${id + 1} (${totals[id]} compounds)`,
        x: angles.map((angle) => circle.x + circle.radius * Math.cos(angle)),
        y: angles.map((angle) => circle.y + circle.radius * Math.sin(angle)),
        fill: "toself",
        fillcolor: colors[id % colors.length] + "33",
        line: { color: colors[id % colors.length], width: 2 },
        hoveron: "fills",
        hovertemplate: `F${id + 1}: ${totals[id]} distinct compounds<extra></extra>`
      };
    });
    const points = [];
    for (const region of regions) {
      const inside = region.ids.map((id) => circles[id]);
      const outside = active.filter((id) => !region.ids.includes(id)).map((id) => circles[id]);
      const point = window.venn.computeTextCentre(inside, outside);
      const distance = (circle) => Math.hypot(point.x - circle.x, point.y - circle.y);
      if (Number.isFinite(point.x) && Number.isFinite(point.y) &&
          inside.every((circle) => distance(circle) < circle.radius) &&
          outside.every((circle) => distance(circle) > circle.radius)) {
        points.push({ ...point, region });
      }
    }
    traces.push({
      type: "scatter",
      mode: "text",
      x: points.map((point) => point.x),
      y: points.map((point) => point.y),
      text: points.map((point) => String(point.region.size)),
      customdata: points.map((point) => point.region.ids.map((id) => `F${id + 1}`).join(" + ")),
      textfont: { size: 16, color: "#1c2c3c" },
      hovertemplate: "%{customdata} only<br>%{text} distinct compounds<extra></extra>",
      showlegend: false
    });
    const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const labels = [
      ...state.files.map((file, id) => `F${id + 1}: ${escapeText(file.runName)}`),
      "<b>Exact file combinations (excluding all other files)</b>",
      ...regions.map((region) => region.ids.map((id) => `F${id + 1}`).join(" + ") + " only")
    ];
    const counts = [...totals, "", ...regions.map((region) => region.size)];
    const tableHeight = 34 + labels.reduce((sum, label) => sum + Math.max(28, Math.ceil(label.length / 45) * 20 + 8), 0);
    const plotHeight = 650 + tableHeight;
    const contentHeight = plotHeight - 110;
    const tableTop = tableHeight / contentHeight;
    traces.push({
      type: "table",
      domain: { x: [0, 1], y: [0, tableTop] },
      columnwidth: [4, 1],
      header: {
        values: ["<b>File totals / exact overlap regions</b>", "<b>Distinct compounds</b>"],
        fill: { color: "#eaf4fb" },
        align: ["left", "right"],
        height: 34
      },
      cells: {
        values: [labels, counts],
        fill: { color: "#f8fbfd" },
        align: ["left", "right"],
        height: 28,
        font: { size: 12, color: "#435568" }
      }
    });
    const bounds = {
      left: Math.min(...active.map((id) => circles[id].x - circles[id].radius)),
      right: Math.max(...active.map((id) => circles[id].x + circles[id].radius)),
      bottom: Math.min(...active.map((id) => circles[id].y - circles[id].radius)),
      top: Math.max(...active.map((id) => circles[id].y + circles[id].radius))
    };
    const padding = Math.max(bounds.right - bounds.left, bounds.top - bounds.bottom) * 0.08;
    state.eulerPlot = {
      data: traces,
      layout: layout("Compound Overlap Across All Files (Euler Diagram)", {
        height: plotHeight,
        margin: { l: 20, r: 20, t: 70, b: 40 },
        xaxis: { visible: false, range: [bounds.left - padding, bounds.right + padding], constrain: "domain" },
        yaxis: {
          visible: false,
          range: [bounds.bottom - padding, bounds.top + padding],
          domain: [tableTop + 40 / contentHeight, 1],
          scaleanchor: "x",
          scaleratio: 1,
          constrain: "domain"
        },
        legend: { orientation: "h", y: 1.08, x: 0, itemclick: false, itemdoubleclick: false },
        annotations: [{
          xref: "paper", yref: "paper", x: 0, y: tableTop + 12 / contentHeight,
          xanchor: "left", yanchor: "bottom", showarrow: false,
          text: `Unique compounds: ${memberships.size} | Shared by all ${state.files.length} files: ${regions.find((region) => region.ids.length === state.files.length)?.size ?? 0}<br>Approximate circles; exact counts below. Empty regions are not labeled.`,
          font: { size: 11 }
        }]
      })
    };
    return state.eulerPlot;
  }

  function makePlot() {
    const type = $("plot-type").value;
    const allSummaries = matchingSummaries();
    const qualifying = qualifyingSummaries();
    const selected = visibleCompounds();
    const names = selected.map((item) => item["Compound.Name"]);
    const runs = state.files.map((file) => file.runName);
    const selectedSet = new Set(names);
    const rows = areaRows();
    const baseLayout = {
      autosize: true,
      height: 520,
      margin: { l: 65, r: 28, t: 58, b: 80 },
      paper_bgcolor: "#ffffff",
      plot_bgcolor: "#ffffff",
      font: { family: "Inter, system-ui, sans-serif", color: "#526579", size: 12 },
      hoverlabel: { bgcolor: "#20374c", font: { color: "#ffffff" } }
    };
    const xAxis = { gridcolor: "#edf1f5", zerolinecolor: "#d8e1e9" };
    const yAxis = { gridcolor: "#edf1f5", zerolinecolor: "#d8e1e9" };
    const layout = (title, overrides = {}) => ({
      ...baseLayout,
      title: { text: title, x: 0.02, xanchor: "left", font: { size: 17, color: "#243c51" } },
      xaxis: { ...xAxis },
      yaxis: { ...yAxis },
      ...overrides
    });

    if (type === "euler") return makeEulerPlot(layout);

    if (type === "mean_area") {
      const data = selected.filter((item) => item.mean_value !== null && Number.isFinite(item.mean_value));
      if (!data.length) return { empty: "No compounds with valid area values meet the current search and run threshold." };
      state.plotHeight = Math.max(460, 190 + data.length * 28);
      return {
        data: [{
          type: "bar",
          orientation: "h",
          x: data.map((item) => item.mean_value),
          y: data.map((item) => item["Compound.Name"]),
          marker: { color: "#438cb4", line: { color: "#36799d", width: 0.5 } },
          hovertemplate: "%{y}<br>Mean area: %{x:,.6g}<extra></extra>"
        }],
        layout: layout("Mean Component Area", {
          height: state.plotHeight,
          margin: { l: 240, r: 32, t: 62, b: 50 },
          xaxis: { ...xAxis, title: areaLabel("Mean component area") },
          yaxis: { ...yAxis, title: "", automargin: true, categoryorder: "array", categoryarray: data.map((item) => item["Compound.Name"]).reverse() }
        })
      };
    }

    if (type === "mean_sd") {
      const data = selected.filter((item) => item.mean_value !== null && Number.isFinite(item.mean_value));
      if (!data.length) return { empty: "No compounds with valid area values meet the current search and run threshold." };
      state.plotHeight = Math.max(460, 190 + data.length * 28);
      return {
        data: [{
          type: "scatter",
          mode: "markers",
          x: data.map((item) => item.mean_value),
          y: data.map((item) => item["Compound.Name"]),
          marker: { color: "#438cb4", size: 9 },
          error_x: {
            type: "data",
            symmetric: true,
            array: data.map((item) => item.sd_value ?? 0),
            visible: true,
            color: "#748fa3",
            thickness: 1.4,
            width: 4
          },
          customdata: data.map((item) => [item.sd_value, item.n_samples]),
          hovertemplate: "%{y}<br>Mean: %{x:,.6g}<br>SD: %{customdata[0]:,.6g}<br>Runs: %{customdata[1]}<extra></extra>"
        }],
        layout: layout("Mean and Standard Deviation", {
          height: state.plotHeight,
          margin: { l: 240, r: 32, t: 62, b: 50 },
          xaxis: { ...xAxis, title: areaLabel("Component area") },
          yaxis: { ...yAxis, title: "", automargin: true, categoryorder: "array", categoryarray: data.map((item) => item["Compound.Name"]).reverse() }
        })
      };
    }

    if (type === "detection_histogram") {
      const counts = new Array(runs.length).fill(0);
      for (const item of state.summaries) {
        if (item.n_samples >= 1 && item.n_samples <= runs.length) counts[item.n_samples - 1] += 1;
      }
      return {
        data: [{
          type: "bar",
          x: runs.map((_, index) => index + 1),
          y: counts,
          marker: { color: "#438cb4" },
          hovertemplate: "%{x} runs<br>%{y} compounds<extra></extra>"
        }],
        layout: layout("Compound Detection Count", {
          xaxis: { ...xAxis, title: "Number of runs detected", tickmode: "linear", dtick: 1, range: [0.5, runs.length + 0.5] },
          yaxis: { ...yAxis, title: "Number of compounds", rangemode: "tozero" }
        })
      };
    }

    if (type === "boxplot") {
      const traces = runs.map((run, index) => {
        const points = rows.filter((row) =>
          selectedSet.has(row["Compound.Name"]) &&
          row.GC_run === run &&
          row["Component.Area"] !== null
        );
        return {
          type: "box",
          name: run,
          x: points.map((row) => row["Compound.Name"]),
          y: points.map((row) => row["Component.Area"]),
          marker: { color: ["#438cb4", "#e0a04b", "#58a27e", "#8e79b4"][index % 4] },
          line: { color: ["#438cb4", "#e0a04b", "#58a27e", "#8e79b4"][index % 4] },
          boxpoints: "outliers",
          hovertemplate: "%{x}<br>%{fullData.name}<br>Area: %{y:,.6g}<extra></extra>"
        };
      }).filter((trace) => trace.y.length > 0);
      if (!traces.length) return { empty: "No numeric area observations are available for the selected compounds." };
      state.plotHeight = Math.max(500, 220 + names.length * 30);
      return {
        data: traces,
        layout: layout("Component Area by Compound and GC Run", {
          height: state.plotHeight,
          boxmode: "group",
          margin: { l: 68, r: 25, t: 62, b: 170 },
          xaxis: { ...xAxis, title: "Compound", tickangle: -55, automargin: true, categoryorder: "array", categoryarray: names },
          yaxis: { ...yAxis, title: areaLabel("Component area"), rangemode: "tozero" },
          legend: { orientation: "h", y: 1.12, x: 1, xanchor: "right" }
        })
      };
    }

    const means = runMeans(rows);

    if (type === "heatmap") {
      const overallMeans = new Map();
      for (const item of means) {
        if (!selectedSet.has(item.compound)) continue;
        if (!overallMeans.has(item.compound)) overallMeans.set(item.compound, []);
        overallMeans.get(item.compound).push(item.mean);
      }
      const heatNames = Array.from(overallMeans, ([name, values]) => ({
        name,
        mean: values.reduce((sum, value) => sum + value, 0) / values.length
      })).sort((a, b) => b.mean - a.mean).map((item) => item.name);
      if (!heatNames.length) return { empty: "No positive run means are available for compounds meeting the current threshold." };
      const values = new Map(means.map((item) => [`${item.compound}\u0000${item.run}`, Math.log10(item.mean)]));
      const yNames = heatNames.slice().reverse();
      state.plotHeight = Math.max(470, 190 + heatNames.length * 27);
      return {
        data: [{
          type: "heatmap",
          x: runs,
          y: yNames,
          z: yNames.map((name) => runs.map((run) => values.get(`${name}\u0000${run}`) ?? null)),
          colorscale: [[0, "#f5fbff"], [0.5, "#a7cfe5"], [1, "#286d98"]],
          colorbar: { title: areaLabel("Log10 mean area"), thickness: 12 },
          hovertemplate: "%{y}<br>%{x}<br>Log10 mean area: %{z:.3f}<extra></extra>"
        }],
        layout: layout("Top-Compound Abundance Across Runs", {
          height: state.plotHeight,
          margin: { l: 245, r: 80, t: 62, b: 55 },
          xaxis: { ...xAxis, title: "GC run" },
          yaxis: { ...yAxis, title: "", automargin: true, type: "category" }
        })
      };
    }

    if (type === "paired") {
      const byCompound = new Map();
      for (const item of means) {
        if (!selectedSet.has(item.compound)) continue;
        if (!byCompound.has(item.compound)) byCompound.set(item.compound, new Map());
        byCompound.get(item.compound).set(item.run, item.mean);
      }
      const complete = Array.from(byCompound, ([name, values]) => ({
        name,
        values,
        mean: Array.from(values.values()).reduce((sum, value) => sum + value, 0) / values.size
      }))
        .filter((item) => runs.every((run) => item.values.has(run)))
        .sort((a, b) => b.mean - a.mean);
      if (!complete.length) return { empty: "No selected compounds have valid positive mean areas in every run." };
      state.plotHeight = Math.max(480, 260 + Math.ceil(complete.length / 2) * 145);
      const colors = ["#2874a6", "#dd8f32", "#3b936f", "#906fbd", "#bf5a55", "#4c9da0", "#b36b99"];
      return {
        data: complete.map((item, index) => ({
          type: "scatter",
          mode: "lines+markers",
          name: item.name,
          x: runs,
          y: runs.map((run) => item.values.get(run)),
          line: { color: colors[index % colors.length], width: 2 },
          marker: { color: colors[index % colors.length], size: 6 },
          hovertemplate: `${item.name}<br>%{x}<br>Mean area: %{y:,.6g}<extra></extra>`
        })),
        layout: layout("Run-to-Run Area for Complete Compounds", {
          height: state.plotHeight,
          margin: { l: 72, r: 25, t: 62, b: 60 },
          xaxis: { ...xAxis, title: "GC run" },
          yaxis: { ...yAxis, title: areaLabel("Mean component area") },
          legend: { orientation: "h", y: -0.22, x: 0, yanchor: "top" }
        })
      };
    }

    if (type === "correlation") {
      if (runs.length < 2) return { empty: "At least two uploaded runs are required for correlations." };
      const runMaps = new Map(runs.map((run) => [run, new Map()]));
      for (const item of means) runMaps.get(item.run).set(item.compound, item.mean);
      const pairs = [];
      for (let first = 0; first < runs.length; first += 1) {
        for (let second = first + 1; second < runs.length; second += 1) {
          const points = [];
          for (const [compound, area1] of runMaps.get(runs[first])) {
            const area2 = runMaps.get(runs[second]).get(compound);
            if (area2 !== undefined && area1 > 0 && area2 > 0) points.push({ compound, area1, area2 });
          }
          if (points.length) pairs.push({ run1: runs[first], run2: runs[second], points });
        }
      }
      if (!pairs.length) return { empty: "No compounds with positive mean area overlap between runs." };
      const columns = Math.min(2, pairs.length);
      const rows = Math.ceil(pairs.length / columns);
      const gapX = 0.12;
      const gapY = 0.19;
      const cellWidth = (1 - gapX * (columns - 1)) / columns;
      const cellHeight = (1 - gapY * (rows - 1)) / rows;
      const traces = [];
      const axes = {};
      const annotations = [];
      pairs.forEach((pair, index) => {
        const axisIndex = index + 1;
        const xKey = axisIndex === 1 ? "xaxis" : `xaxis${axisIndex}`;
        const yKey = axisIndex === 1 ? "yaxis" : `yaxis${axisIndex}`;
        const xRef = axisIndex === 1 ? "x" : `x${axisIndex}`;
        const yRef = axisIndex === 1 ? "y" : `y${axisIndex}`;
        const column = index % columns;
        const row = Math.floor(index / columns);
        const xDomain = [column * (cellWidth + gapX), column * (cellWidth + gapX) + cellWidth];
        const yTop = 1 - row * (cellHeight + gapY);
        const yDomain = [yTop - cellHeight, yTop];
        const xValues = pair.points.map((point) => point.area1);
        const yValues = pair.points.map((point) => point.area2);
        const low = Math.min(...xValues, ...yValues);
        const high = Math.max(...xValues, ...yValues);
        const logX = xValues.map(Math.log10);
        const logY = yValues.map(Math.log10);
        const meanX = logX.reduce((sum, value) => sum + value, 0) / logX.length;
        const meanY = logY.reduce((sum, value) => sum + value, 0) / logY.length;
        const numerator = logX.reduce((sum, value, pointIndex) =>
          sum + (value - meanX) * (logY[pointIndex] - meanY), 0);
        const denominatorX = Math.sqrt(logX.reduce((sum, value) => sum + (value - meanX) ** 2, 0));
        const denominatorY = Math.sqrt(logY.reduce((sum, value) => sum + (value - meanY) ** 2, 0));
        const correlation = denominatorX && denominatorY ? numerator / denominatorX / denominatorY : null;

        axes[xKey] = {
          ...xAxis,
          domain: xDomain,
          anchor: yRef,
          type: "log",
          range: [Math.log10(low), Math.log10(high)],
          title: { text: `${pair.run1}<br>${areaLabel("Mean area")}`, font: { size: 10 } },
          tickfont: { size: 9 },
          showgrid: true
        };
        axes[yKey] = {
          ...yAxis,
          domain: yDomain,
          anchor: xRef,
          type: "log",
          range: [Math.log10(low), Math.log10(high)],
          title: { text: `${pair.run2}<br>${areaLabel("Mean area")}`, font: { size: 10 } },
          tickfont: { size: 9 },
          showgrid: true
        };
        traces.push({
          type: "scatter",
          mode: "lines",
          x: [low, high],
          y: [low, high],
          xaxis: xRef,
          yaxis: yRef,
          line: { color: "#91a0ad", dash: "dash", width: 1 },
          hoverinfo: "skip",
          showlegend: false
        });
        traces.push({
          type: "scatter",
          mode: "markers",
          x: xValues,
          y: yValues,
          text: pair.points.map((point) => point.compound),
          xaxis: xRef,
          yaxis: yRef,
          marker: { color: "#438cb4", opacity: 0.72, size: 7 },
          hovertemplate: "%{text}<br>%{x:,.6g}<br>%{y:,.6g}<extra></extra>",
          showlegend: false
        });
        annotations.push({
          x: xDomain[0] + 0.01,
          y: yDomain[1] - 0.015,
          xref: "paper",
          yref: "paper",
          xanchor: "left",
          yanchor: "top",
          text: `${pair.run1} vs ${pair.run2} · r = ${correlation === null ? "N/A" : correlation.toFixed(2)}`,
          showarrow: false,
          font: { size: 11, color: "#40586d" }
        });
      });
      state.plotHeight = Math.max(510, rows * 390);
      return {
        data: traces,
        layout: layout("Pairwise GC Run Area Correlations", {
          ...axes,
          height: state.plotHeight,
          margin: { l: 72, r: 28, t: 70, b: 58 },
          annotations
        })
      };
    }

    if (type === "retention") {
      const traces = runs.map((run, index) => {
        const points = rows.filter((row) =>
          row.GC_run === run &&
          row["Component.RT"] !== null &&
          row["Component.Area"] !== null &&
          row["Component.Area"] > 0
        );
        return {
          type: "scattergl",
          mode: "markers",
          name: run,
          x: points.map((row) => row["Component.RT"]),
          y: points.map((row) => row["Component.Area"]),
          marker: {
            color: ["#2874a6", "#dd8f32", "#3b936f", "#906fbd"][index % 4],
            opacity: 0.65,
            size: 7
          },
          customdata: points.map((row) => row["Compound.Name"]),
          hovertemplate: "%{customdata}<br>Retention time: %{x}<br>Area: %{y:,.6g}<extra>%{fullData.name}</extra>"
        };
      }).filter((trace) => trace.x.length > 0);
      if (!traces.length) return { empty: "No rows have valid retention times and positive area values." };
      return {
        data: traces,
        layout: layout("Retention Time Versus Component Area", {
          xaxis: { ...xAxis, title: "Component retention time" },
          yaxis: { ...yAxis, title: areaLabel("Component area"), type: "log" },
          legend: { orientation: "h", y: 1.12, x: 1, xanchor: "right" }
        })
      };
    }

    if (type === "detection_frequency") {
      const counts = new Array(runs.length).fill(0);
      for (const item of state.summaries) {
        if (item.n_samples >= 1 && item.n_samples <= runs.length) counts[item.n_samples - 1] += 1;
      }
      return {
        data: [{
          type: "bar",
          x: runs.map((_, index) => String(index + 1)),
          y: counts,
          marker: { color: "#438cb4" },
          hovertemplate: "%{x} runs<br>%{y} compounds<extra></extra>"
        }],
        layout: layout("Compound Detection Frequency Across GC Runs", {
          xaxis: { ...xAxis, title: "Number of runs detected", type: "category", categoryorder: "array", categoryarray: runs.map((_, index) => String(index + 1)) },
          yaxis: { ...yAxis, title: "Number of compounds", rangemode: "tozero" }
        })
      };
    }

    return { empty: "Choose an analysis to display." };
  }

  async function renderPlot() {
    const chart = $("chart");
    $("plot-caption").textContent = plotDescriptions[$("plot-type").value] || "";
    if ($("plot-type").value !== "euler") {
      $("plot-caption").textContent += $("area-millions").checked
        ? " Area values are divided by 1,000,000."
        : " Area values use original units.";
    }
    if (!state.files.length) {
      emptyChart("Upload one or more CSV files to display an analysis.");
      return;
    }
    if (!window.Plotly) {
      emptyChart("Charts could not load. Check your internet connection and reload the page.");
      return;
    }

    try {
      const plot = makePlot();
      if (plot.empty) {
        emptyChart(plot.empty);
        return;
      }
      state.plotHeight = plot.layout.height || 520;
      if (chart.querySelector(".chart-empty")) {
        if (chart.data) window.Plotly.purge(chart);
        chart.replaceChildren();
      }
      await window.Plotly.react(chart, plot.data, plot.layout, {
        responsive: true,
        displaylogo: false,
        modeBarButtonsToRemove: ["toImage"]
      });
    } catch (error) {
      emptyChart(`Could not draw this plot: ${error.message}`);
    }
  }

  function csvCell(value) {
    if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "";
    let text = String(value);
    if (typeof value === "string" && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsv(filename, rows, columns) {
    const contents = [
      columns.map(csvCell).join(","),
      ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))
    ].join("\r\n");
    const blob = new Blob(["\uFEFF", contents], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function downloadSummary(qualifying) {
    const rows = matchingSummaries().filter((row) =>
      qualifying ? row.n_samples >= state.minRuns : row.n_samples < state.minRuns
    );
    downloadCsv(
      areaFilename(qualifying ? "compounds_at_or_above_minimum_runs.csv" : "compounds_below_minimum_runs.csv"),
      rows,
      ["Compound.Name", "mean_value", "sd_value", "n_samples"]
    );
  }

  function downloadDetectionCsv(count, atLeast = false) {
    const compounds = detectionCountCompounds(count, atLeast);
    downloadCsv(
      areaFilename(`combined_gc_data_${atLeast ? "at_least" : "exactly"}_${count}_files.csv`),
      areaRows().filter((row) => compounds.has(row["Compound.Name"])),
      ["Component.RT", "Compound.Name", "Component.Area", "GC_run"]
    );
  }

  async function downloadPlotPdf() {
    if (!window.Plotly || !window.jspdf || !window.jspdf.jsPDF || !$("chart").data) {
      setNotice("PDF export could not start. Check your internet connection and reload the page.", true);
      return;
    }
    const button = $("download-plot");
    button.disabled = true;
    setNotice("Preparing the plot PDF…");
    try {
      const imageUrl = await window.Plotly.toImage($("chart"), {
        format: "png",
        width: 1800,
        height: Math.max(800, state.plotHeight * 1.6),
        scale: 1
      });
      const image = new Image();
      image.src = imageUrl;
      await image.decode();

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
      const pageWidth = 287;
      const pageHeight = 190;
      const sliceHeight = image.width * pageHeight / pageWidth;
      const pageCount = Math.ceil(image.height / sliceHeight);

      for (let page = 0; page < pageCount; page += 1) {
        if (page > 0) pdf.addPage("a4", "landscape");
        const sourceY = page * sliceHeight;
        const sourceHeight = Math.min(sliceHeight, image.height - sourceY);
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = Math.ceil(sourceHeight);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, sourceY, image.width, sourceHeight, 0, 0, image.width, sourceHeight);
        const displayHeight = sourceHeight * pageWidth / image.width;
        pdf.addImage(canvas.toDataURL("image/png"), "PNG", 5, 5, pageWidth, displayHeight, undefined, "FAST");
      }

      pdf.save(areaFilename(`${$("plot-type").value}.pdf`));
      setNotice("Plot PDF downloaded.");
    } catch (error) {
      setNotice(`Could not export the plot PDF: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  function loadDemo() {
    if (state.files.length && !state.isDemo && !window.confirm(
      "Replace the currently loaded data with a synthetic demo? Your original files will not be changed."
    )) return;

    const compounds = [
      ["Alpha-pinene", 5.12, [8400000, 9100000, 8700000]],
      ["Camphene", 5.87, [2300000, 2500000, 2100000]],
      ["Beta-pinene", 6.43, [4600000, 5100000, 4800000]],
      ["Myrcene", 7.18, [6800000, 6300000, 7200000]],
      ["Limonene", 8.64, [15200000, 16800000, 15900000]],
      ["Eucalyptol", 9.12, [3200000, null, 3600000]],
      ["Linalool", 10.47, [11700000, 12400000, 10900000]],
      ["Camphor", 11.83, [null, 1800000, 2200000]],
      ["Geraniol", 14.26, [5700000, 6200000, 5900000]],
      ["Caryophyllene", 17.54, [4200000, 4500000, null]],
      ["Humulene", 18.19, [1600000, null, null]],
      ["Nerol", 13.72, [null, 1400000, null]]
    ];
    const files = Array.from({ length: 3 }, (_, runIndex) => {
      const rows = compounds
        .filter(([, , areas]) => areas[runIndex] !== null)
        .map(([name, rt, areas]) => [
          (rt + runIndex * 0.02).toFixed(2), name, areas[runIndex]
        ].join(","));
      return new File(
        ["Component RT,Compound Name,Component Area\n", rows.join("\n")],
        `Demo run ${runIndex + 1}.csv`,
        { type: "text/csv" }
      );
    });
    loadFiles(files, { demo: true });
  }

  async function loadFiles(fileList, { demo = false } = {}) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (state.isLoading) {
      setNotice("Files are still loading. Please wait before choosing another dataset.", true);
      return;
    }
    if (files.some((file) => !/\.csv$/i.test(file.name))) {
      setNotice("Only CSV files can be uploaded.", true);
      return;
    }
    state.isLoading = true;
    $("load-demo").disabled = true;
    $("csv-files").disabled = true;
    $("clear-files").disabled = true;
    setNotice(`Reading ${files.length} CSV file${files.length === 1 ? "" : "s"} in your browser…`);
    try {
      const parsed = assignRunNames(await Promise.all(files.map(parseCsvFile)));
      const rows = parsed.flatMap((file) =>
        file.rows.map((row) => ({ ...row, GC_run: file.runName }))
      );
      const uniqueCompounds = new Set(
        rows.map((row) => row["Compound.Name"]).filter((name) => name.length > 0)
      ).size;

      state.files = parsed;
      state.rows = rows;
      state.isDemo = demo;
      state.summaries = summarize(rows);
      state.uniqueCompounds = uniqueCompounds;
      state.eulerPlot = null;
      state.minRuns = Math.min(3, parsed.length);
      state.exactRuns = 1;
      state.atLeastRuns = 1;
      state.maxCompounds = uniqueCompounds ? Math.min(20, uniqueCompounds) : 0;

      if (demo) {
        $("search").value = "";
        $("plot-type").value = "mean_area";
        $("area-millions").checked = true;
      }
      updateMetricsAndFiles();
      updateTables();
      if (demo) activateTab($("tab-plots"));
      await renderPlot();
      const invalid = parsed.reduce((sum, file) => sum + file.invalidNumbers, 0);
      setNotice(
        (demo ? "Demo loaded (synthetic data). " : "") +
        `${parsed.length} run${parsed.length === 1 ? "" : "s"} loaded. ` +
        `${uniqueCompounds.toLocaleString()} unique compounds found.` +
        (demo ? " Switch analyses, adjust the run threshold, or explore the summary and combined data tabs. Upload your own CSVs to replace the demo." : "") +
        (invalid ? ` ${invalid.toLocaleString()} non-numeric retention-time or area values were treated as missing.` : "")
      );
      if (demo) {
        $("tab-plots").focus({ preventScroll: true });
        $("workspace").scrollIntoView({ block: "start" });
      }
    } catch (error) {
      setNotice(error.message, true);
    } finally {
      state.isLoading = false;
      $("load-demo").disabled = false;
      $("csv-files").disabled = false;
      $("clear-files").disabled = state.files.length === 0;
      $("csv-files").value = "";
    }
  }

  function clearFiles() {
    state.files = [];
    state.rows = [];
    state.isDemo = false;
    state.summaries = [];
    state.uniqueCompounds = 0;
    state.eulerPlot = null;
    state.minRuns = 1;
    state.exactRuns = 1;
    state.atLeastRuns = 1;
    state.maxCompounds = 0;
    updateMetricsAndFiles();
    updateTables();
    emptyChart("Upload one or more CSV files to display an analysis.");
    $("plot-caption").textContent = "";
    setNotice("Files cleared. Uploaded data is removed from this page.");
  }

  function activateTab(button) {
    const tabs = [
      { button: $("tab-plots"), panel: $("panel-plots") },
      { button: $("tab-summary"), panel: $("panel-summary") },
      { button: $("tab-data"), panel: $("panel-data") }
    ];
    for (const tab of tabs) {
      const active = tab.button === button;
      tab.button.classList.toggle("active", active);
      tab.button.setAttribute("aria-selected", String(active));
      tab.panel.hidden = !active;
    }
    if (button === $("tab-plots") && state.files.length && window.Plotly) {
      window.Plotly.Plots.resize($("chart"));
    }
  }

  $("csv-files").addEventListener("change", (event) => loadFiles(event.target.files));
  $("load-demo").addEventListener("click", loadDemo);
  $("clear-files").addEventListener("click", clearFiles);
  $("min-runs").addEventListener("input", (event) => {
    state.minRuns = Number(event.target.value);
    $("min-runs-value").textContent = String(state.minRuns);
    updateTables();
    renderPlot();
  });
  $("max-compounds").addEventListener("input", (event) => {
    state.maxCompounds = Number(event.target.value);
    $("max-compounds-value").textContent = String(state.maxCompounds);
    renderPlot();
  });
  $("exact-runs").addEventListener("input", (event) => {
    state.exactRuns = Number(event.target.value);
    updateDetectionDownloads();
  });
  $("at-least-runs").addEventListener("input", (event) => {
    state.atLeastRuns = Number(event.target.value);
    updateDetectionDownloads();
  });
  $("search").addEventListener("input", () => {
    updateTables();
    renderPlot();
  });
  $("plot-type").addEventListener("change", renderPlot);
  $("area-millions").addEventListener("change", () => {
    updateTables();
    renderPlot();
  });
  $("download-plot").addEventListener("click", downloadPlotPdf);
  $("download-qualifying").addEventListener("click", () => downloadSummary(true));
  $("download-below").addEventListener("click", () => downloadSummary(false));
  $("download-combined").addEventListener("click", () =>
    downloadCsv(areaFilename("combined_gc_data.csv"), areaRows(), ["Component.RT", "Compound.Name", "Component.Area", "GC_run"])
  );
  $("download-exact").addEventListener("click", () => downloadDetectionCsv(state.exactRuns));
  $("download-at-least").addEventListener("click", () => downloadDetectionCsv(state.atLeastRuns, true));
  $("tab-plots").addEventListener("click", (event) => activateTab(event.currentTarget));
  $("tab-summary").addEventListener("click", (event) => activateTab(event.currentTarget));
  $("tab-data").addEventListener("click", (event) => activateTab(event.currentTarget));

  const dropZone = $("drop-zone");
  for (const eventName of ["dragenter", "dragover"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.add("drag-over");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropZone.classList.remove("drag-over");
    });
  }
  dropZone.addEventListener("drop", (event) => loadFiles(event.dataTransfer.files));

  updateMetricsAndFiles();
  emptyChart("Upload one or more CSV files to display an analysis.");
})();
