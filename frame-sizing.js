(function () {
  const folderInput = document.querySelector("#folder-input");
  const output = document.querySelector("#output");
  const reloadButton = document.querySelector("#reload-preview");
  const scrollButton = document.querySelector("#toggle-preview-scroll");
  const backgroundInput = document.querySelector("#preview-background");
  const BACKGROUND_KEY = "html-reader-preview-background";

  if (!output) return;

  let scrollingEnabled = true;
  let resizeObserver = null;

  function currentFrame() {
    return output.querySelector("iframe");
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
    } catch {
      // Same-origin srcdoc; wait for its load event before retrying.
    }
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
    applyFrameSettings(frame);
  }

  const previewObserver = new MutationObserver(() => {
    const frame = currentFrame();
    if (frame) prepareFrame(frame);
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

  // With the legacy directory input, use its original iframe dimensions when
  // available. The File System Access path defaults to a comfortable preview.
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
      } catch (error) {
        console.warn("Could not read the imported iframe dimensions:", error);
      }
    });
  }
})();
