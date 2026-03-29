import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { detectBoundarySuggestions, LINE_MERGE_TOLERANCE } from "./questionDetection";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const EDITOR_RENDER_SCALE = 2.1;
const QUESTION_PREVIEW_GAP = 10;
const BOTTOM_BOUNDARY_PADDING = 18;

function normalizeText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function sortBoundaries(boundaries) {
  return [...boundaries].sort((left, right) => {
    if (left.pageIndex !== right.pageIndex) {
      return left.pageIndex - right.pageIndex;
    }

    if (left.y !== right.y) {
      return left.y - right.y;
    }

    if (left.type === right.type) {
      return 0;
    }

    return left.type === "page-bottom" ? 1 : -1;
  });
}

function buildTextLines(textItems, viewport) {
  const sortedItems = [...textItems].sort((left, right) => {
    const leftPoint = pdfjsLib.Util.transform(viewport.transform, left.transform);
    const rightPoint = pdfjsLib.Util.transform(viewport.transform, right.transform);
    const yDiff = leftPoint[5] - rightPoint[5];
    return Math.abs(yDiff) > LINE_MERGE_TOLERANCE ? yDiff : leftPoint[4] - rightPoint[4];
  });

  const lines = [];

  for (const item of sortedItems) {
    const text = normalizeText(item.str || "");

    if (!text) {
      continue;
    }

    const point = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const x = point[4];
    const y = point[5];
    const height = Math.max(12, Math.abs((item.height || 12) * viewport.scale));
    const width = Math.max(24, Math.abs((item.width || text.length * 6) * viewport.scale));
    const existingLine = lines.find((line) => Math.abs(line.y - y) <= LINE_MERGE_TOLERANCE);

    if (existingLine) {
      existingLine.items.push({ text, x, y, width, height });
      existingLine.minX = Math.min(existingLine.minX, x);
      existingLine.maxX = Math.max(existingLine.maxX, x + width);
      existingLine.maxHeight = Math.max(existingLine.maxHeight, height);
      continue;
    }

    lines.push({
      y,
      items: [{ text, x, y, width, height }],
      minX: x,
      maxX: x + width,
      maxHeight: height
    });
  }

  return lines
    .map((line) => {
      const items = line.items.sort((left, right) => left.x - right.x);
      return {
        text: normalizeText(items.map((item) => item.text).join(" ")),
        x: line.minX,
        y: line.y,
        width: line.maxX - line.minX,
        height: line.maxHeight
      };
    })
    .sort((left, right) => left.y - right.y);
}

function cropPageRegion(sourceCanvas, top, bottom) {
  const boundedTop = Math.max(0, Math.round(top));
  const boundedBottom = Math.min(sourceCanvas.height, Math.round(bottom));
  const cropHeight = Math.max(1, boundedBottom - boundedTop);
  const targetCanvas = document.createElement("canvas");
  targetCanvas.width = sourceCanvas.width;
  targetCanvas.height = cropHeight;
  const context = targetCanvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, targetCanvas.width, targetCanvas.height);
  context.drawImage(
    sourceCanvas,
    0,
    boundedTop,
    sourceCanvas.width,
    cropHeight,
    0,
    0,
    sourceCanvas.width,
    cropHeight
  );

  return targetCanvas;
}

function combineCanvases(canvases) {
  const width = Math.max(...canvases.map((canvas) => canvas.width));
  const height = canvases.reduce(
    (total, canvas, index) => total + canvas.height + (index > 0 ? QUESTION_PREVIEW_GAP : 0),
    0
  );
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = width;
  outputCanvas.height = height;
  const context = outputCanvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);

  let currentY = 0;

  canvases.forEach((canvas, index) => {
    if (index > 0) {
      currentY += QUESTION_PREVIEW_GAP;
    }

    context.drawImage(canvas, 0, currentY);
    currentY += canvas.height;
  });

  return outputCanvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }

      reject(new Error("Could not create image blob."));
    }, "image/png");
  });
}

async function canvasToObjectUrl(canvas) {
  const blob = await canvasToBlob(canvas);
  return URL.createObjectURL(blob);
}

async function renderPage(page, pageIndex) {
  const viewport = page.getViewport({ scale: EDITOR_RENDER_SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);

  const context = canvas.getContext("2d", { alpha: false });
  await page.render({ canvasContext: context, viewport }).promise;

  const textContent = await page.getTextContent();
  const textLines = buildTextLines(textContent.items, viewport);
  const imageUrl = await canvasToObjectUrl(canvas);

  return {
    id: `page-${pageIndex}`,
    pageIndex,
    width: canvas.width,
    height: canvas.height,
    imageUrl,
    canvas,
    textLines
  };
}

function getBaseName(filename) {
  return filename.replace(/\.pdf$/i, "");
}

function isLikelyFooterLine(line, page) {
  const normalized = normalizeText(line.text).toLowerCase();

  if (!normalized) {
    return false;
  }

  const isPageMarker = /page\s+\d+\s+of\s+\d+/.test(normalized);
  const isBarePageNumber = /^\d+$/.test(normalized);
  const isNearBottom = line.y > page.height * 0.94;

  return isNearBottom && (isPageMarker || isBarePageNumber);
}

function estimateDefaultPageBottomY(page, boundaries) {
  const pageStarts = boundaries
    .filter((boundary) => boundary.pageIndex === page.pageIndex && boundary.type !== "page-bottom")
    .sort((left, right) => left.y - right.y);
  const lastQuestionStart = pageStarts[pageStarts.length - 1];

  if (!lastQuestionStart) {
    const lastContentLine = [...page.textLines]
      .filter((line) => !isLikelyFooterLine(line, page))
      .sort((left, right) => right.y - left.y)[0];

    if (!lastContentLine) {
      return Math.max(0, page.height - 2);
    }

    return clampBoundaryY(lastContentLine.y + lastContentLine.height + BOTTOM_BOUNDARY_PADDING, page.height);
  }

  const relevantLines = page.textLines
    .filter((line) => line.y + line.height >= lastQuestionStart.y)
    .filter((line) => !isLikelyFooterLine(line, page));
  const lastQuestionLine = [...relevantLines].sort((left, right) => right.y - left.y)[0];

  if (!lastQuestionLine) {
    return Math.max(0, page.height - 2);
  }

  return clampBoundaryY(lastQuestionLine.y + lastQuestionLine.height + BOTTOM_BOUNDARY_PADDING, page.height);
}

function buildPageBottomBoundary(page, boundaries) {
  return {
    id: `page-bottom-${page.pageIndex}`,
    pageIndex: page.pageIndex,
    y: estimateDefaultPageBottomY(page, boundaries),
    source: "manual",
    type: "page-bottom",
    label: "Page Bottom",
    fullLabel: "Page Bottom"
  };
}

export function ensurePageBottomBoundaries(pages, boundaries) {
  const withoutBottoms = boundaries.filter((boundary) => boundary.type !== "page-bottom");
  const pageBottoms = pages.map((page) => {
    const existing = boundaries.find(
      (boundary) => boundary.type === "page-bottom" && boundary.pageIndex === page.pageIndex
    );

    return existing
      ? {
          ...existing,
          y: clampBoundaryY(existing.y, page.height)
        }
      : buildPageBottomBoundary(page, withoutBottoms);
  });

  return sortBoundaries([...withoutBottoms, ...pageBottoms]);
}

function buildQuestionFilename(baseName, questionIndex) {
  return `${baseName}_q${questionIndex + 1}.png`;
}

function buildDisplayLabel(boundary, questionIndex) {
  if (boundary?.label) {
    return boundary.label;
  }

  return `Question ${questionIndex + 1}`;
}

function clampBoundaryY(y, pageHeight) {
  return Math.min(Math.max(0, y), Math.max(0, pageHeight - 2));
}

function buildQuestionSegments(pages, sortedBoundaries) {
  const questions = [];

  pages.forEach((page) => {
    const pageBoundaries = sortedBoundaries.filter((boundary) => boundary.pageIndex === page.pageIndex);
    const pageBottomBoundary = pageBoundaries.find((boundary) => boundary.type === "page-bottom");
    const questionStarts = pageBoundaries.filter((boundary) => boundary.type !== "page-bottom");

    if (!pageBottomBoundary) {
      return;
    }

    questionStarts.forEach((boundary, index) => {
      const nextBoundary = questionStarts[index + 1] || pageBottomBoundary;
      const top = clampBoundaryY(boundary.y, page.height);
      const bottom = clampBoundaryY(nextBoundary.y, page.height);

      if (bottom <= top + 1) {
        return;
      }

      questions.push({
        boundary,
        segments: [
          {
            pageIndex: page.pageIndex,
            top,
            bottom
          }
        ]
      });
    });
  });

  return questions;
}

export async function analysePdf(file) {
  const data = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];

  for (let pageIndex = 0; pageIndex < pdf.numPages; pageIndex += 1) {
    const page = await pdf.getPage(pageIndex + 1);
    pages.push(await renderPage(page, pageIndex));
  }

  const boundaries = ensurePageBottomBoundaries(pages, detectBoundarySuggestions(pages));
  const questions = await buildQuestionCrops(pages, boundaries, file.name);

  return {
    pageCount: pdf.numPages,
    pages,
    boundaries,
    questions
  };
}

export async function buildQuestionCrops(pages, boundaries, pdfName) {
  const sortedBoundaries = sortBoundaries(boundaries);

  if (!sortedBoundaries.length) {
    return [];
  }

  const questionSegments = buildQuestionSegments(pages, sortedBoundaries);
  const baseName = getBaseName(pdfName);
  const questions = [];

  for (const [index, question] of questionSegments.entries()) {
    const canvases = question.segments.map((segment) =>
      cropPageRegion(pages[segment.pageIndex].canvas, segment.top, segment.bottom)
    );
    const combinedCanvas = combineCanvases(canvases);
    const blob = await canvasToBlob(combinedCanvas);
    const previewUrl = URL.createObjectURL(blob);

    questions.push({
      id: `question-${question.boundary.id}-${index}`,
      displayLabel: buildDisplayLabel(question.boundary, index),
      label: question.boundary.fullLabel || question.boundary.label || buildDisplayLabel(question.boundary, index),
      filename: buildQuestionFilename(baseName, index),
      previewUrl,
      blob,
      segments: question.segments,
      boundaryId: question.boundary.id
    });
  }

  return questions;
}

export function revokeQuestionUrls(questions) {
  questions.forEach((question) => URL.revokeObjectURL(question.previewUrl));
}

export function revokePageUrls(pages) {
  pages.forEach((page) => URL.revokeObjectURL(page.imageUrl));
}
