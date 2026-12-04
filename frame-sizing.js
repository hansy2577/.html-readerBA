(function () {
  const folderInput = document.querySelector("#folder-input");
  const output = document.querySelector("#output");
  const reloadButton = document.querySelector("#reload-preview");
  const scrollButton = document.querySelector("#toggle-preview-scroll");
  const backgroundInput = document.querySelector("#preview-background");
  const sizeSelect = document.querySelector("#preview-size");
  const dimensionsLabel = document.querySelector("#viewport-dimensions");
  const pageLabel = document.querySelector("#preview-page");
  const zoomOutButton = document.querySelector("#zoom-out");
  const zoomInButton = document.querySelector("#zoom-in");
  const zoomResetButton = document.querySelector("#zoom-reset");
  const zoomInput = document.querySelector("#zoom-level");
  const BACKGROUND_KEY = "html-reader-preview-background";
  const VIEWPORTS = {
    responsive: null,
    desktop: [1280, 800],
    tablet: [768, 1024],
    mobile: [390, 844]
  };
  const ZOOM_FACTOR = 1.1;

  if (!output) return;

  let scrollingEnabled = true;
  let originalFrameSize = null;
  let zoomLevel = 100;

  function currentFrame() {
    return output.querySelector("iframe");
  }

  function currentShell() {
    return currentFrame()?.closest(".preview-shell");
  }

  function getBackground() {
    try {
      const color = localStorage.getItem(BACKGROUND_KEY) || "#ffffff";
      return /^#[\da-f]{6}$/i.test(color) ? color : "#ffffff";
    } catch {
      return "#ffffff";
    }
  }

  function applyFrameSettings(frame) {
    if (!frame) return;
    frame.setAttribute("scrolling", scrollingEnabled ? "yes" : "no");

    try {
      const doc = frame.contentDocument;
      if (!doc) return;

      const color = getBackground();
      for (const element of [doc.documentElement, doc.body]) {
        if (!element) continue;
        element.style.setProperty("background-color", color, "important");
        element.style.overflow = scrollingEnabled ? "" : "hidden";
        element.style.overscrollBehavior = scrollingEnabled ? "" : "none";
      }
      if (doc.documentElement) {
        doc.documentElement.style.setProperty("zoom", `${zoomLevel}%`, "important");
      }
    } catch {
      // Same-origin srcdoc; wait for its load event before retrying.
    }
  }

  function updatePageLabel(frame) {
    if (!pageLabel) return;
    pageLabel.textContent = frame?.title || "No page loaded";
  }

  function applyViewport() {
    const shell = currentShell();
    if (!shell) return;

    const preset = sizeSelect?.value || "responsive";
    const dimensions = VIEWPORTS[preset];

    if (!dimensions) {
      shell.style.width = "min(100%, 1280px)";
      shell.style.height = "min(100%, 800px)";
      if (dimensionsLabel) dimensionsLabel.textContent = "Responsive";
      return;
    }

    shell.style.width = `${dimensions[0]}px`;
    shell.style.height = `${dimensions[1]}px`;
    if (dimensionsLabel) {
      dimensionsLabel.textContent = `${dimensions[0]} × ${dimensions[1]}`;
    }
  }

  function displayZoom(value) {
    return Number(value.toPrecision(6)).toString();
  }

  function updateZoom() {
    if (zoomInput && document.activeElement !== zoomInput) {
      zoomInput.value = displayZoom(zoomLevel);
    }
    applyFrameSettings(currentFrame());
  }

  function setZoom(value) {
    const nextZoom = Number(value);
    // Zoom must be a positive, finite percentage; there is no preset min/max.
    if (!Number.isFinite(nextZoom) || nextZoom <= 0) return false;
    zoomLevel = nextZoom;
    updateZoom();
    return true;
  }

  function nudgeZoom(direction) {
    const next = direction > 0
      ? zoomLevel * ZOOM_FACTOR
      : zoomLevel / ZOOM_FACTOR;
    setZoom(next);
  }

  function prepareFrame(frame) {
    if (!frame) return;

    let shell = frame.closest(".preview-shell");
    if (!shell) {
      shell = document.createElement("div");
      shell.className = "preview-shell";
      shell.style.width = "800px";
      shell.style.height = "600px";
      frame.before(shell);
      shell.append(frame);
    }

    frame.style.width = "100%";
    frame.style.height = "100%";
    frame.style.minHeight = "0";

    if (!frame.dataset.previewSettingsBound) {
      frame.dataset.previewSettingsBound = "true";
      frame.addEventListener("load", () => applyFrameSettings(frame));
    }
    applyViewport();
    applyFrameSettings(frame);
    updatePageLabel(frame);
  }

  const previewObserver = new MutationObserver(() => {
    const frame = currentFrame();
    if (frame) prepareFrame(frame);
    else updatePageLabel(null);
  });
  previewObserver.observe(output, { childList: true, subtree: true });

  if (reloadButton) {
    reloadButton.addEventListener("click", () => {
      if (typeof window.reloadSelectedFolderFromDisk === "function") {
        window.reloadSelectedFolderFromDisk();
      } else if (folderInput) {
        folderInput.value = "";
        folderInput.click();
      }
    });
  }

  sizeSelect?.addEventListener("change", applyViewport);
  zoomOutButton?.addEventListener("click", () => nudgeZoom(-1));
  zoomInButton?.addEventListener("click", () => nudgeZoom(1));
  zoomResetButton?.addEventListener("click", () => setZoom(100));

  if (zoomInput) {
    zoomInput.addEventListener("input", () => {
      const value = Number(zoomInput.value);
      if (zoomInput.value !== "" && Number.isFinite(value) && value > 0) {
        setZoom(value);
      }
    });
    zoomInput.addEventListener("change", () => {
      if (!setZoom(zoomInput.value)) {
        zoomInput.value = displayZoom(zoomLevel);
      }
    });
    zoomInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") zoomInput.blur();
    });
  }
  updateZoom();

  if (scrollButton) {
    scrollButton.addEventListener("click", () => {
      scrollingEnabled = !scrollingEnabled;
      scrollButton.textContent = scrollingEnabled
        ? "Disable scrolling"
        : "Enable scrolling";
      scrollButton.setAttribute("aria-pressed", String(!scrollingEnabled));
      applyFrameSettings(currentFrame());
    });
  }

  if (backgroundInput) {
    backgroundInput.value = getBackground();
    backgroundInput.addEventListener("input", () => {
      try {
        localStorage.setItem(BACKGROUND_KEY, backgroundInput.value);
      } catch {
        // Still apply the color for this session if storage is unavailable.
      }
      applyFrameSettings(currentFrame());
    });
  }

  // Keep the imported wrapper's iframe dimensions as the initial custom viewport.
  if (folderInput) {
    folderInput.addEventListener("change", async () => {
      const entry = Array.from(folderInput.files || []).find((file) =>
        /(^|\/)index\.html?$/i.test(file.webkitRelativePath)
      );
      if (!entry) return;

      try {
        const parsed = new DOMParser().parseFromString(await entry.text(), "text/html");
        const source = parsed.querySelector("iframe[src]");
        const frame = currentFrame();
        const shell = frame?.closest(".preview-shell");
        if (!source || !shell) return;

        const width = source.style.width || source.getAttribute("width");
        const height = source.style.height || source.getAttribute("height");
        if (width) shell.style.width = /^\d+(?:\.\d+)?$/.test(width) ? `${width}px` : width;
        if (height) shell.style.height = /^\d+(?:\.\d+)?$/.test(height) ? `${height}px` : height;
        originalFrameSize = { width, height };
      } catch (error) {
        console.warn("Could not read the imported iframe dimensions:", error);
      }
    });
  }

  void originalFrameSize;
})();
