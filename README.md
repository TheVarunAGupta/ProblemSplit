# ProblemSplit

ProblemSplit is a local web application for extracting individual maths questions from PDF worksheets and problem sheets.

Instead of reconstructing text or formulas, ProblemSplit renders each PDF page visually, detects likely question boundaries, lets you correct those boundaries in a simple editor, and exports each question as a PNG crop. This preserves the original notation, symbols, diagrams, layout, and formatting from the source PDF.

## Features

- Visual PDF workflow built for maths-heavy documents
- Drag-and-drop upload for one or more PDFs in a single session
- High-resolution page rendering with `pdf.js`
- Automatic detection of likely top-level question boundaries
- Manual boundary editor with:
  - draggable horizontal boundary lines
  - add-boundary controls
  - delete-boundary controls
  - visible per-page bottom boundary
- Live question preview regeneration after every boundary change
- Direct PNG export from rendered page images
- Per-PDF export workflow plus `Approve All / Export All`
- Local export into `~/Downloads/<pdf-name>/`


## How It Works

1. Upload one or more PDF files.
2. Each page is rendered as a high-resolution image in the browser.
3. The app extracts text positions only to estimate likely top-level question starts such as `Q.1`, `Q1`, `Question 1`, or `1.`.
4. Those estimated starts become boundary lines in the editor.
5. Each page also has a bottom boundary for the final crop on that page.
6. You adjust boundaries visually by dragging, adding, or deleting lines.
7. ProblemSplit regenerates question preview PNGs live from the current boundaries.
8. Approved question crops are sent to the local Express server and written to your Downloads folder.

## Tech Stack

- Frontend: React + Vite
- PDF rendering and text-position extraction: `pdfjs-dist`
- Local export API: Express + Multer

## Project Structure

```text
.
├── server/
│   └── index.js              # Local export API and static serving
├── src/
│   ├── App.jsx               # Main UI, editor workflow, boundary interactions
│   ├── main.jsx              # React entry point
│   ├── styles.css            # Application styling
│   └── lib/
│       ├── pdfUtils.js       # PDF rendering, crop generation, export-ready image building
│       └── questionDetection.js # Initial boundary detection heuristics
├── index.html
├── package.json
└── README.md
```

## Getting Started

### Prerequisites

- Node.js 18+
- npm

### Installation

```bash
npm install
```

### Run in Development

```bash
npm run dev
```

This starts:

- Frontend: [http://localhost:5173](http://localhost:5173)
- Backend: [http://localhost:3001](http://localhost:3001)

### Production Build

```bash
npm run build
npm start
```

After building, open [http://localhost:3001](http://localhost:3001).

## Usage

1. Open the app in your browser.
2. Drag and drop one or more PDFs into the upload area.
3. Review each PDF in the boundary editor.
4. Adjust the boundary lines until each preview represents exactly one question.
5. Export one PDF at a time or use `Approve All / Export All`.
6. Find the results in `~/Downloads/<pdf-name>/`.

## Boundary Model

ProblemSplit is built around editable horizontal boundaries.

- Top-level question starts are auto-detected as initial boundaries.
- Subparts such as `(i)`, `(ii)`, `(a)`, and `(b)` are not treated as separate questions.
- The final question on each page is bounded by that page’s bottom boundary.
- Boundary edits made in the UI override the automatic detection immediately.

## Output

- Export format: PNG
- Output location: `~/Downloads/<pdf-name>/`
- File naming: sequential question-based names such as `pdfname_q1.png`, `pdfname_q2.png`

## Current Limitations

- PDF-only workflow; image uploads are not supported
- Automatic boundary detection is heuristic-based and may require manual correction
- The app is optimized for visually structured worksheets and problem sheets with identifiable question starts
- Existing export files with the same names are overwritten

## Development Notes

- Exported PNGs are direct visual crops from rendered PDF pages, not reconstructed text
- Manual editing is a core part of the workflow, not a fallback
- The local server is intentionally minimal and only handles export/save operations

