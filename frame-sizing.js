(function () {
  const folderInput = document.querySelector("#folder-input");
  const output = document.querySelector("#output");
  const reloadButton = document.querySelector("#reload-preview");
  const scrollButton = document.querySelector("#toggle-preview-scroll");
  const backgroundInput = document.querySelector("#preview-background");
  const BACKGROUND_KEY = "html-reader-preview-background";

  if (!folderInput || !output) return;

  let importSequence = 0;
  let scrollingEnabled = true;

  function currentFrame() {
    return output.querySelector("iframe");
  }

  function readBackground() {
    try {
      return localStorage.getItem(BACKGROUND_KEY) || "#ffffff";
    } catch {
      return "#ffffff";
    }
  }

  function applyBackground(frame) {
    if (!frame) return;
    try {
      const color = readBackground();
      const doc = frame.contentDocument;
      if (!doc) return;

      for (const element of [doc.documentElement, doc.body]) {
        if (element) element.style.setProperty("background-color", color, "important");
      }
    } catch {
      // Retry when iframe content is available after its load event.
    }
  }

  function setScrolling(frame, enabled) {
    if (!frame) return;
    frame.setAttribute("scrolling", enabled ? "yes" : "no");

    try {
      const doc = frame.contentDocument;
      if (!doc) return;
      for (const element of [doc.documentElement, doc.body]) {
        if (!element) continue;
        element.style.overflow = enabled ? "" : "hidden";
        element.style.overscrollBehavior = enabled ? "" : "none";
      }
    } catch {
      // The iframe may be navigating; its load handler will retry.
    }
  }

  function updateScrollButton() {
    if (!scrollButton) return;
    scrollButton.textContent = scrollingEnabled
      ? "Disable scrolling"
      : "Enable scrolling";
    scrollButton.setAttribute("aria-pressed", String(!scrollingEnabled));
  }

  if (reloadButton) {
    reloadButton.addEventListener("click", () => {
      const frame = currentFrame();
      if (!frame) return;

      // The preview runtime listens for this existing key sequence and
      // asks main18.js to rebuild the current page from the selected folder.
      try {
        const doc = frame.contentDocument;
        if (!doc) return;
        doc.dispatchEvent(new KeyboardEvent("keydown", {
          key: "a", bubbles: true
        }));
        doc.dispatchEvent(new KeyboardEvent("keydown", {
          key: "1", bubbles: true
        }));
      } catch (error) {
        console.warn("Could not reload the preview page:", error);
      }
    });
  }

  if (scrollButton) {
    scrollButton.addEventListener("click", () => {
      scrollingEnabled = !scrollingEnabled;
      updateScrollButton();
      setScrolling(currentFrame(), scrollingEnabled);
    });
  }

  if (backgroundInput) {
    backgroundInput.value = readBackground();
    backgroundInput.addEventListener("input", () => {
      const color = backgroundInput.value;
      try {
        localStorage.setItem(BACKGROUND_KEY, color);
      } catch {
        // Color still applies for this session when storage is unavailable.
      }
      applyBackground(currentFrame());
    });
  }

  folderInput.addEventListener("change", async () => {
    const sequence = ++importSequence;
    const files = Array.from(folderInput.files || []);
    const entry = files.find((file) =>
      /(^|\/)index\.html?$/i.test(file.webkitRelativePath)
    );
    if (!entry) return;

    let width = "800px";
    let height = "600px";

    try {
      const parsed = new DOMParser().parseFromString(
        await entry.text(),
        "text/html"
      );
      const sourceFrame = parsed.querySelector("iframe[src]");
      if (sourceFrame) {
        width = getFrameDimension(
          sourceFrame.style.width || sourceFrame.getAttribute("width"),
          width
        );
        height = getFrameDimension(
          sourceFrame.style.height || sourceFrame.getAttribute("height"),
          height
        );
      }
    } catch (error) {
      console.warn("Could not read the imported iframe dimensions:", error);
    }

    const decorateFrame = (frame) => {
      if (!frame || sequence !== importSequence) return false;

      let shell = frame.closest(".preview-shell");
      if (!shell) {
        shell = document.createElement("div");
        shell.className = "preview-shell";
        frame.before(shell);
        shell.append(frame);
      }

      shell.style.width = width;
      shell.style.height = height;
      frame.style.width = "100%";
      frame.style.height = "100%";
      frame.style.minHeight = "0";
      frame.style.background = "transparent";

      const refreshFrameSettings = () => {
        try {
          const styles = frame.contentDocument?.querySelectorAll("style") || [];
          for (const style of styles) {
            const css = style.textContent || "";
            if (
              css.includes("min-width: 0 !important") &&
              css.includes("background: #000 !important") &&
              css.includes("overflow: hidden !important")
            ) {
              style.remove();
            }
          }
        } catch {
          // The frame may not be ready yet.
        }
        applyBackground(frame);
        setScrolling(frame, scrollingEnabled);
      };

      if (!frame.dataset.mockFrameSettings) {
        frame.dataset.mockFrameSettings = "true";
        frame.addEventListener("load", refreshFrameSettings);
      }
      refreshFrameSettings();
      return true;
    };

    const applyToCurrentFrame = () => decorateFrame(output.querySelector("iframe"));
    if (applyToCurrentFrame()) return;

    const observer = new MutationObserver(() => {
      if (applyToCurrentFrame()) observer.disconnect();
    });
    observer.observe(output, { childList: true, subtree: true });
  });

  function getFrameDimension(value, fallback) {
    const dimension = String(value || "").trim();
    if (!dimension) return fallback;
    return /^\d+(?:\.\d+)?$/.test(dimension)
      ? `${dimension}px`
      : dimension;
  }

  updateScrollButton();
})();
