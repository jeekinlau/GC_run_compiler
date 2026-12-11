# GC Compound Explorer

A browser-only static version of the GC analysis app. No data is loaded automatically. Uploaded files are processed in the browser and are not sent to a server.

## Run locally

Open `index.html` in a browser, or serve this folder with any static file server. For example, from this folder:

```powershell
py -m http.server 8000
```

Then open `http://localhost:8000`.

The page uses Papa Parse, Plotly.js, @upsetjs/venn.js, and jsPDF from their public CDNs, so an internet connection is needed to load CSV parsing, interactive charts, Euler layouts, and PDF export.

## Try the demo

Select **Try demo** at the top right, beside the browser-privacy note, to load three synthetic GC runs with 12 compounds. The demo uses the same CSV parsing and analysis workflow as uploaded files, including interactive plots, compound search, run thresholds, tables, and downloads. Compounds shared by all runs, shared by two runs, and unique to one run illustrate the detection and overlap views. The sample data is built into the app; no sample files are fetched.

Starting the demo resets the search, plot selection, and area units and opens the plots tab. If your own data is already loaded, the app asks before replacing it; your original files are never changed. Upload your own CSVs to replace the demo, or select **Clear files** to return to the empty workspace.

## Upload format

Upload one or more CSV files. Each file becomes a GC run. The CSVs must have columns named `Component RT`, `Compound Name`, and `Component Area` (punctuation and capitalization do not matter).

The maximum-compounds slider is set to the number of unique nonblank compound names found in the uploaded files. It has no fixed compound-count cap. Summary tables show at most 500 rows at a time; the CSV downloads include all matching rows.

## Compound overlap Euler diagram

In **Plots**, choose **Compound overlap Euler diagram (all files)**. One plot compares all uploaded files together, including uploads with more than three files. The annotation reports the total distinct compounds and the count shared by every file (including zero). File IDs (F1, F2, etc.) identify the circles; the table below the diagram maps each ID to its filename and distinct-compound total, followed by exact overlap counts.

Each nonblank compound name counts once per file, even with repeated rows or missing/nonpositive areas. Matching uses the same trimmed, case-sensitive names as the compound summaries. Each overlap row counts compounds found in **only** the listed files, excluding every other file. These overlap rows sum to the total number of distinct compounds. Files with no named compounds have a zero total and no circle.

Circle areas and overlaps are approximate: arbitrary multi-file intersections cannot always be represented exactly with circles. Nonempty regions are labeled where the layout has room; the table retains every observed combination, including ones the circle layout cannot show. Search, run thresholds, compound limits, and area units do not change this analysis. **Download plot PDF** exports the diagram and count table.

## Download by detection count

In the **Combined data** tab, use **Detected in exactly this many files** to select a count from 1 to the number of uploaded files, then click **Download exact-count combined CSV**. The download includes every observation for nonblank compounds found in exactly that many distinct files, not compounds found in at least that many files. Multiple observations in one file count as one detection. The button is disabled when no compounds match.

Use the second slider, **Detected in at least this many files**, and **Download at-least-count combined CSV** to include compounds found in the selected number of files or more. Its range is also 1 to the number of uploaded files, and it operates independently of the exact-count slider. Repeated observations within one file still count as one detection. Its button is disabled when no compounds match.

Both exports include all observations for matching nonblank compounds and are independent of compound search, minimum-run threshold, and maximum-compounds settings. They respect the area-units toggle and include the matching rule and selected file count in their filenames (for example, `combined_gc_data_at_least_2_files_millions.csv`). Both sliders reset to 1 when files are replaced or cleared. The existing **Download combined CSV** still exports all uploaded rows.

## Area units

**Area in millions** is enabled by default. Component areas, means, and standard deviations in plots, tables, and downloads are divided by 1,000,000. Turn the toggle off to restore original values. Uploaded data remains unchanged; retention times and detection counts are never scaled. Logarithmic plots use the selected area units before taking logarithms.

Downloads in millions have `_millions` appended to their filenames; CSV column names remain unchanged.
