import { useEffect, useMemo, useRef, useState } from "react";
import {
  analysePdf,
  buildQuestionCrops,
  ensurePageBottomBoundaries,
  revokePageUrls,
  revokeQuestionUrls
} from "./lib/pdfUtils";

const initialHint = "Drop one or more PDFs here. ProblemSplit renders each page visually, guesses question boundaries, and lets you adjust them before export.";

function isPdfFile(file) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function eventHasFiles(event) {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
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

async function exportQuestions(job) {
  const formData = new FormData();
  formData.append("pdfName", job.file.name);

  job.questions.forEach((question, index) => {
    formData.append("images", question.blob, question.filename);
    formData.append(`label_${index}`, question.filename.replace(/\.png$/i, ""));
  });

  const response = await fetch("/api/export", {
    method: "POST",
    body: formData
  });

  const payload = await response.json();

  if (!response.ok || !payload.ok) {
    throw new Error(payload.message || "Export failed.");
  }

  return payload.folder;
}

function StatusPill({ status }) {
  const labelMap = {
    processing: "Analysing",
    ready: "Ready",
    exporting: "Exporting",
    exported: "Saved",
    error: "Error"
  };

  return <span className={`status-pill status-${status}`}>{labelMap[status] || status}</span>;
}

function PageEditor({
  job,
  page,
  boundaries,
  isAddingBoundary,
  onStartAddBoundary,
  onPageClick,
  onPageDoubleClick,
  onBoundaryMouseDown,
  onDeleteBoundary,
  pageRef
}) {
  return (
    <section className="page-editor-card">
      <div className="page-editor-toolbar">
        <div>
          <p className="eyebrow">Page {page.pageIndex + 1}</p>
          <p className="page-editor-meta">{boundaries.length} boundaries on this page</p>
        </div>
        <button
          className={`ghost-button ${isAddingBoundary ? "is-active" : ""}`}
          type="button"
          onClick={() => onStartAddBoundary(job.id, page.pageIndex)}
        >
          {isAddingBoundary ? "Click page to place" : "Add Boundary"}
        </button>
      </div>

      <div
        ref={pageRef}
        className={`page-canvas-shell ${isAddingBoundary ? "is-adding" : ""}`}
        onClick={(event) => onPageClick(job.id, page.pageIndex, event)}
        onDoubleClick={(event) => onPageDoubleClick(job.id, page.pageIndex, event)}
        role="presentation"
      >
        <img src={page.imageUrl} alt={`PDF page ${page.pageIndex + 1}`} />

        <div className="boundary-layer">
          {boundaries.map((boundary) => (
            <div
              key={boundary.id}
              className={`boundary-line boundary-${boundary.source} ${boundary.type === "page-bottom" ? "boundary-page-bottom" : ""}`}
              style={{ top: `${(boundary.y / page.height) * 100}%` }}
            >
              <button
                className="boundary-handle"
                type="button"
                onMouseDown={(event) => onBoundaryMouseDown(job.id, boundary.id, page.pageIndex, event)}
              >
                <span>{boundary.label || "Boundary"}</span>
              </button>
              <button
                className="boundary-delete"
                type="button"
                onClick={() => onDeleteBoundary(job.id, boundary.id)}
                disabled={boundary.type === "page-bottom"}
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function PdfWorkspace({
  job,
  pendingAddPage,
  onStartAddBoundary,
  onPageClick,
  onPageDoubleClick,
  onBoundaryMouseDown,
  onDeleteBoundary,
  onApprove,
  pageRefs
}) {
  const pageBoundaryMap = useMemo(() => {
    const grouped = new Map();

    job.pages.forEach((page) => grouped.set(page.pageIndex, []));
    job.boundaries.forEach((boundary) => {
      const current = grouped.get(boundary.pageIndex) || [];
      current.push(boundary);
      grouped.set(boundary.pageIndex, sortBoundaries(current));
    });

    return grouped;
  }, [job.pages, job.boundaries]);

  return (
    <article className="pdf-card workspace-card">
      <div className="pdf-card-header">
        <div>
          <p className="eyebrow">PDF Workspace</p>
          <h2>{job.file.name}</h2>
          <p className="meta">
            {job.pageCount ? `${job.pageCount} pages` : "Preparing pages"}
            {` • ${job.boundaries.length} boundaries • ${job.questions.length} question crops`}
          </p>
        </div>
        <StatusPill status={job.status} />
      </div>

      {job.error ? <p className="error-text">{job.error}</p> : null}

      {job.status === "processing" ? (
        <div className="placeholder-panel">
          <p>Rendering pages and preparing the visual boundary editor...</p>
        </div>
      ) : (
        <>
          <div className="workspace-body">
            <div className="editor-column">
              {job.pages.map((page) => (
                <PageEditor
                  key={page.id}
                  job={job}
                  page={page}
                  boundaries={pageBoundaryMap.get(page.pageIndex) || []}
                  isAddingBoundary={pendingAddPage === page.pageIndex}
                  onStartAddBoundary={onStartAddBoundary}
                  onPageClick={onPageClick}
                  onPageDoubleClick={onPageDoubleClick}
                  onBoundaryMouseDown={onBoundaryMouseDown}
                  onDeleteBoundary={onDeleteBoundary}
                  pageRef={(node) => {
                    if (node) {
                      pageRefs.current.set(`${job.id}-${page.pageIndex}`, node);
                    } else {
                      pageRefs.current.delete(`${job.id}-${page.pageIndex}`);
                    }
                  }}
                />
              ))}
            </div>

            <aside className="preview-column">
              <div className="preview-panel">
                <div className="preview-panel-header">
                  <div>
                    <p className="eyebrow">Question Previews</p>
                    <h3>Live PNG crops</h3>
                  </div>
                </div>

                {job.questions.length ? (
                  <div className="question-grid">
                    {job.questions.map((question) => (
                      <section key={question.id} className="question-card">
                        <div className="question-image-frame">
                          <img src={question.previewUrl} alt={`${question.displayLabel} preview`} />
                        </div>
                        <div className="question-card-copy">
                          <h3>{question.displayLabel}</h3>
                          <p>{question.label}</p>
                          <p className="output-name">{question.filename}</p>
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className="placeholder-panel compact-panel">
                    <p>No question crops yet. Add or adjust boundaries to define question regions.</p>
                  </div>
                )}
              </div>
            </aside>
          </div>

          <div className="card-actions">
            <button
              className="primary-button"
              type="button"
              onClick={() => onApprove(job.id)}
              disabled={job.status === "exporting" || !job.questions.length}
            >
              {job.status === "exported" ? "Export complete" : job.status === "exporting" ? "Saving..." : "Approve and Export"}
            </button>
            {job.savedFolder ? <p className="success-text">Saved to {job.savedFolder}</p> : null}
          </div>
        </>
      )}
    </article>
  );
}

export default function App() {
  const inputRef = useRef(null);
  const jobsRef = useRef([]);
  const dragDepthRef = useRef(0);
  const pageRefs = useRef(new Map());
  const rebuildTimersRef = useRef(new Map());
  const rebuildVersionRef = useRef(new Map());
  const dragStateRef = useRef(null);

  const [jobs, setJobs] = useState([]);
  const [isPageDragging, setIsPageDragging] = useState(false);
  const [pendingAdd, setPendingAdd] = useState({});
  const [, forceDragRender] = useState(0);

  const orderedJobs = useMemo(
    () => [...jobs].sort((left, right) => right.createdAt - left.createdAt),
    [jobs]
  );
  const readyJobs = useMemo(() => orderedJobs.filter((job) => job.status === "ready"), [orderedJobs]);
  const isExportingAny = useMemo(() => orderedJobs.some((job) => job.status === "exporting"), [orderedJobs]);

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  useEffect(() => () => {
    jobsRef.current.forEach((job) => {
      revokeQuestionUrls(job.questions);
      revokePageUrls(job.pages);
    });
  }, []);

  useEffect(() => {
    function handleWindowDragEnter(event) {
      if (!eventHasFiles(event)) {
        return;
      }

      dragDepthRef.current += 1;
      setIsPageDragging(true);
    }

    function handleWindowDragOver(event) {
      if (!eventHasFiles(event)) {
        return;
      }

      event.preventDefault();
      setIsPageDragging(true);
    }

    function handleWindowDragLeave(event) {
      if (!eventHasFiles(event)) {
        return;
      }

      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);

      if (dragDepthRef.current === 0) {
        setIsPageDragging(false);
      }
    }

    function handleWindowDrop(event) {
      if (!eventHasFiles(event)) {
        return;
      }

      event.preventDefault();
      dragDepthRef.current = 0;
      setIsPageDragging(false);
    }

    window.addEventListener("dragenter", handleWindowDragEnter);
    window.addEventListener("dragover", handleWindowDragOver);
    window.addEventListener("dragleave", handleWindowDragLeave);
    window.addEventListener("drop", handleWindowDrop);

    return () => {
      window.removeEventListener("dragenter", handleWindowDragEnter);
      window.removeEventListener("dragover", handleWindowDragOver);
      window.removeEventListener("dragleave", handleWindowDragLeave);
      window.removeEventListener("drop", handleWindowDrop);
    };
  }, []);

  useEffect(() => {
    function handleMouseMove(event) {
      const dragState = dragStateRef.current;

      if (!dragState) {
        return;
      }

      const job = jobsRef.current.find((currentJob) => currentJob.id === dragState.jobId);
      const page = job?.pages.find((currentPage) => currentPage.pageIndex === dragState.pageIndex);
      const pageElement = pageRefs.current.get(`${dragState.jobId}-${dragState.pageIndex}`);

      if (!job || !page || !pageElement) {
        return;
      }

      const rect = pageElement.getBoundingClientRect();
      const relativeY = clamp(((event.clientY - rect.top) / rect.height) * page.height, 0, page.height);
      updateBoundaryPosition(dragState.jobId, dragState.boundaryId, dragState.pageIndex, relativeY);
    }

    function handleMouseUp() {
      if (!dragStateRef.current) {
        return;
      }

      dragStateRef.current = null;
      forceDragRender((value) => value + 1);
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  async function processFiles(fileList) {
    const files = Array.from(fileList || []);

    for (const file of files) {
      if (!isPdfFile(file)) {
        const rejectedId = `${file.name}-${file.lastModified}-invalid`;
        setJobs((current) => [
          {
            id: rejectedId,
            file,
            createdAt: Date.now(),
            status: "error",
            pageCount: 0,
            pages: [],
            boundaries: [],
            questions: [],
            savedFolder: "",
            error: "Only PDF uploads are supported."
          },
          ...current
        ]);
        continue;
      }

      const jobId = `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`;
      setJobs((current) => [
        {
          id: jobId,
          file,
          createdAt: Date.now(),
          status: "processing",
          pageCount: 0,
          pages: [],
          boundaries: [],
          questions: [],
          savedFolder: "",
          error: ""
        },
        ...current
      ]);

      try {
        const analysis = await analysePdf(file);
        setJobs((current) =>
          current.map((job) =>
            job.id === jobId
              ? {
                  ...job,
                  status: "ready",
                  pageCount: analysis.pageCount,
                  pages: analysis.pages,
                  boundaries: analysis.boundaries,
                  questions: analysis.questions
                }
              : job
          )
        );
      } catch (error) {
        setJobs((current) =>
          current.map((job) =>
            job.id === jobId
              ? {
                  ...job,
                  status: "error",
                  error: error instanceof Error ? error.message : "Failed to analyse this PDF."
                }
              : job
          )
        );
      }
    }

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function queueQuestionRebuild(jobId, nextBoundaries) {
    const currentVersion = (rebuildVersionRef.current.get(jobId) || 0) + 1;
    rebuildVersionRef.current.set(jobId, currentVersion);

    const existingTimer = rebuildTimersRef.current.get(jobId);

    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = window.setTimeout(async () => {
      const job = jobsRef.current.find((currentJob) => currentJob.id === jobId);

      if (!job) {
        return;
      }

      const questions = await buildQuestionCrops(job.pages, nextBoundaries, job.file.name);

      if (rebuildVersionRef.current.get(jobId) !== currentVersion) {
        revokeQuestionUrls(questions);
        return;
      }

      const latestJob = jobsRef.current.find((currentJob) => currentJob.id === jobId);

      if (latestJob) {
        revokeQuestionUrls(latestJob.questions);
      }

      setJobs((current) =>
        current.map((item) =>
          item.id === jobId
            ? {
                ...item,
                boundaries: nextBoundaries,
                questions
              }
            : item
        )
      );
    }, 60);

    rebuildTimersRef.current.set(jobId, timer);
  }

  function applyBoundaryUpdate(jobId, updater) {
    const job = jobsRef.current.find((currentJob) => currentJob.id === jobId);

    if (!job) {
      return;
    }

    const nextBoundaries = ensurePageBottomBoundaries(job.pages, sortBoundaries(updater(job.boundaries)));
    setJobs((current) =>
      current.map((item) =>
        item.id === jobId
          ? {
              ...item,
              boundaries: nextBoundaries
            }
          : item
      )
    );
    queueQuestionRebuild(jobId, nextBoundaries);
  }

  function updateBoundaryPosition(jobId, boundaryId, pageIndex, nextY) {
    applyBoundaryUpdate(jobId, (boundaries) =>
      boundaries.map((boundary) =>
        boundary.id === boundaryId
          ? {
              ...boundary,
              pageIndex,
              y: nextY,
              source: "manual"
            }
          : boundary
      )
    );
  }

  function createManualBoundary(jobId, pageIndex, y) {
    applyBoundaryUpdate(jobId, (boundaries) => [
      ...boundaries,
      {
        id: `manual-boundary-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        pageIndex,
        y,
        source: "manual",
        type: "start",
        label: "",
        fullLabel: ""
      }
    ]);
  }

  function deleteBoundary(jobId, boundaryId) {
    applyBoundaryUpdate(jobId, (boundaries) =>
      boundaries.filter((boundary) => boundary.id !== boundaryId || boundary.type === "page-bottom")
    );
  }

  function getPageYFromEvent(jobId, pageIndex, event) {
    const job = jobsRef.current.find((currentJob) => currentJob.id === jobId);
    const page = job?.pages.find((currentPage) => currentPage.pageIndex === pageIndex);
    const pageElement = pageRefs.current.get(`${jobId}-${pageIndex}`);

    if (!page || !pageElement) {
      return 0;
    }

    const rect = pageElement.getBoundingClientRect();
    return clamp(((event.clientY - rect.top) / rect.height) * page.height, 0, Math.max(0, page.height - 2));
  }

  function handleStartAddBoundary(jobId, pageIndex) {
    setPendingAdd((current) => ({
      ...current,
      [jobId]: current[jobId] === pageIndex ? null : pageIndex
    }));
  }

  function handlePageClick(jobId, pageIndex, event) {
    if (pendingAdd[jobId] !== pageIndex) {
      return;
    }

    const y = getPageYFromEvent(jobId, pageIndex, event);
    createManualBoundary(jobId, pageIndex, y);
    setPendingAdd((current) => ({
      ...current,
      [jobId]: null
    }));
  }

  function handlePageDoubleClick(jobId, pageIndex, event) {
    const y = getPageYFromEvent(jobId, pageIndex, event);
    createManualBoundary(jobId, pageIndex, y);
    setPendingAdd((current) => ({
      ...current,
      [jobId]: null
    }));
  }

  function handleBoundaryMouseDown(jobId, boundaryId, pageIndex, event) {
    event.preventDefault();
    dragStateRef.current = {
      jobId,
      boundaryId,
      pageIndex
    };
    forceDragRender((value) => value + 1);
  }

  async function handleApprove(jobId) {
    const selectedJob = jobsRef.current.find((job) => job.id === jobId);

    if (!selectedJob || selectedJob.status !== "ready" || !selectedJob.questions.length) {
      return;
    }

    setJobs((current) =>
      current.map((job) => (job.id === jobId ? { ...job, status: "exporting", error: "" } : job))
    );

    try {
      const savedFolder = await exportQuestions(selectedJob);
      setJobs((current) =>
        current.map((job) =>
          job.id === jobId
            ? {
                ...job,
                status: "exported",
                savedFolder
              }
            : job
        )
      );
    } catch (error) {
      setJobs((current) =>
        current.map((job) =>
          job.id === jobId
            ? {
                ...job,
                status: "ready",
                error: error instanceof Error ? error.message : "Export failed."
              }
            : job
        )
      );
    }
  }

  async function handleApproveAll() {
    for (const job of jobsRef.current.filter((currentJob) => currentJob.status === "ready" && currentJob.questions.length)) {
      await handleApprove(job.id);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsPageDragging(false);
    processFiles(event.dataTransfer.files);
  }

  function handleDragOver(event) {
    event.preventDefault();
  }

  function handleDragEnter(event) {
    if (eventHasFiles(event)) {
      setIsPageDragging(true);
    }
  }

  function handleDragLeave(event) {
    if (event.currentTarget.contains(event.relatedTarget)) {
      return;
    }

    if (dragDepthRef.current === 0) {
      setIsPageDragging(false);
    }
  }

  function handleClearAll() {
    jobs.forEach((job) => {
      revokeQuestionUrls(job.questions);
      revokePageUrls(job.pages);
    });

    rebuildTimersRef.current.forEach((timer) => clearTimeout(timer));
    rebuildTimersRef.current.clear();
    rebuildVersionRef.current.clear();
    setPendingAdd({});
    setJobs([]);
  }

  return (
    <main className="app-shell">
      <div className={`page-drag-overlay ${isPageDragging ? "is-visible" : ""}`} aria-hidden="true" />

      <section className="hero-panel">
        <div className="hero-copy">
          <p className="eyebrow">ProblemSplit</p>
          <h1>Questions to Question. A maths-based cropping tool for extracting individual questions.</h1>
          <p className="hero-text">
            Each PDF page is rendered as an image, cropped directly into question PNGs, and editable through simple draggable boundary lines before export.
          </p>
        </div>

        <div
          className={`dropzone ${isPageDragging ? "is-dragging" : ""}`}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          role="presentation"
        >
          <input
            ref={inputRef}
            className="file-input"
            type="file"
            accept="application/pdf"
            multiple
            onChange={(event) => processFiles(event.target.files)}
          />
          <p className="dropzone-title">Drag and drop PDF files</p>
          <p className="dropzone-subtitle">{initialHint}</p>
          <button className="secondary-button" type="button" onClick={() => inputRef.current?.click()}>
            Choose PDFs
          </button>
        </div>
      </section>

      <section className="toolbar">
        <div>
          <p className="eyebrow">Session</p>
          <h2>{orderedJobs.length ? `${orderedJobs.length} PDF${orderedJobs.length > 1 ? "s" : ""} in this session` : "No PDFs uploaded yet"}</h2>
        </div>
        <div className="toolbar-actions">
          {readyJobs.length ? (
            <button className="primary-button" type="button" onClick={handleApproveAll} disabled={isExportingAny}>
              {isExportingAny ? "Saving..." : `Approve All / Export All (${readyJobs.length})`}
            </button>
          ) : null}
          {orderedJobs.length ? (
            <button className="ghost-button" type="button" onClick={handleClearAll} disabled={isExportingAny}>
              Clear Session
            </button>
          ) : null}
        </div>
      </section>

      <section className="pdf-list">
        {orderedJobs.length ? (
          orderedJobs.map((job) => (
            <PdfWorkspace
              key={job.id}
              job={job}
              pendingAddPage={pendingAdd[job.id] ?? null}
              onStartAddBoundary={handleStartAddBoundary}
              onPageClick={handlePageClick}
              onPageDoubleClick={handlePageDoubleClick}
              onBoundaryMouseDown={handleBoundaryMouseDown}
              onDeleteBoundary={deleteBoundary}
              onApprove={handleApprove}
              pageRefs={pageRefs}
            />
          ))
        ) : (
          <div className="empty-state">
            <p>Drop PDFs above to open a visual boundary editor and generate question screenshot previews.</p>
          </div>
        )}
      </section>
    </main>
  );
}
