export const LINE_MERGE_TOLERANCE = 4;
export const AUTO_BOUNDARY_OFFSET = 10;

const TOP_LEVEL_QUESTION_PATTERNS = [
  {
    kind: "qdot",
    regex: /^q\s*[\.\)]?\s*(\d{1,3})\b[:.)-]?\s*/i
  },
  {
    kind: "question",
    regex: /^question\s+(\d{1,3})\b[:.)-]?\s*/i
  },
  {
    kind: "plain",
    regex: /^(\d{1,3})[\.\)]\s+/i
  }
];

export const SUBPART_PATTERN = /^\(([a-z]|[ivxlcdm]+)\)\s+/i;

function normalizeText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function matchQuestionPattern(text) {
  for (const pattern of TOP_LEVEL_QUESTION_PATTERNS) {
    const match = text.match(pattern.regex);

    if (match) {
      return {
        kind: pattern.kind,
        questionNumber: Number(match[1])
      };
    }
  }

  return null;
}

function buildBoundaryLabel(lineText, questionNumber) {
  const explicitLabel = lineText.match(/^(q\s*[\.\)]?\s*\d+|question\s+\d+|\d+[\.\)])\b/i);
  return explicitLabel ? explicitLabel[1].replace(/\s+/g, " ").trim() : `Q.${questionNumber}`;
}

function isLikelyTopLevelCandidate(line, pageStats) {
  const text = normalizeText(line.text);

  if (!text || SUBPART_PATTERN.test(text)) {
    return null;
  }

  const match = matchQuestionPattern(text);

  if (!match) {
    return null;
  }

  const indent = line.x - pageStats.minX;
  const maxIndent = match.kind === "plain" ? 42 : 68;

  if (indent > maxIndent || text.length > 220) {
    return null;
  }

  return {
    pageIndex: line.pageIndex,
    y: Math.max(0, line.y - line.height - AUTO_BOUNDARY_OFFSET),
    questionNumber: match.questionNumber,
    label: buildBoundaryLabel(text, match.questionNumber),
    fullLabel: text,
    kind: match.kind
  };
}

function choosePreferredKinds(candidates) {
  const hasExplicit = candidates.some((candidate) => candidate.kind === "qdot" || candidate.kind === "question");

  if (hasExplicit) {
    return candidates.filter((candidate) => candidate.kind === "qdot" || candidate.kind === "question");
  }

  return candidates;
}

export function detectBoundarySuggestions(pages) {
  const candidates = [];

  pages.forEach((page, pageIndex) => {
    if (!page.textLines.length) {
      return;
    }

    const pageStats = {
      minX: Math.min(...page.textLines.map((line) => line.x))
    };

    page.textLines.forEach((line) => {
      const candidate = isLikelyTopLevelCandidate({ ...line, pageIndex }, pageStats);

      if (candidate) {
        candidates.push(candidate);
      }
    });
  });

  const filteredCandidates = choosePreferredKinds(candidates).sort((left, right) => {
    if (left.pageIndex !== right.pageIndex) {
      return left.pageIndex - right.pageIndex;
    }

    return left.y - right.y;
  });

  const boundaries = [];
  let autoBoundaryIndex = 0;

  for (const candidate of filteredCandidates) {
    const previous = boundaries[boundaries.length - 1];

    if (
      previous &&
      previous.pageIndex === candidate.pageIndex &&
      Math.abs(previous.y - candidate.y) < 12
    ) {
      continue;
    }

    autoBoundaryIndex += 1;
    boundaries.push({
      id: `auto-boundary-${autoBoundaryIndex}`,
      pageIndex: candidate.pageIndex,
      y: candidate.y,
      source: "auto",
      type: "start",
      questionNumber: candidate.questionNumber,
      label: candidate.label,
      fullLabel: candidate.fullLabel
    });
  }

  return boundaries;
}
