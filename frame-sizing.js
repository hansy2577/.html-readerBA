const folderInput = document.querySelector("#folder-input");
const output = document.querySelector("#output");

let importSequence = 0;

folderInput.addEventListener("change", async () => {
  const sequence = ++importSequence;
  const files = Array.from(folderInput.files || []);
  const entry = files.find((file) =>
    /(^|\/)index\.html?$/i.test(file.webkitRelativePath)
  );

  if (!entry) return;

  let width = "300px";
  let height = "150px";

  try {
    const parsed = new DOMParser().parseFromString(
      await entry.text(),
      "text/html"
    );
    const sourceFrame = parsed.querySelector("iframe[src]");

    if (!sourceFrame) return;

    width = getFrameDimension(
      sourceFrame.style.width || sourceFrame.getAttribute("width"),
      "300px"
    );
    height = getFrameDimension(
      sourceFrame.style.height || sourceFrame.getAttribute("height"),
      "150px"
    );
  } catch (error) {
    console.warn("Could not read the imported iframe dimensions:", error);
    return;
  }

  const applySize = () => {
    if (sequence !== importSequence) return false;

    const previewFrame = output.querySelector("iframe");
    if (!previewFrame) return false;

    previewFrame.style.setProperty("width", width, "important");
    previewFrame.style.setProperty("height", height, "important");
    previewFrame.style.setProperty("min-height", "0", "important");
    previewFrame.style.setProperty("flex", "0 0 auto", "important");
    return true;
  };

  if (applySize()) return;

  const observer = new MutationObserver(() => {
    if (applySize()) observer.disconnect();
  });

  observer.observe(output, { childList: true, subtree: true });
});

function getFrameDimension(value, fallback) {
  const dimension = String(value || "").trim();
  if (!dimension) return fallback;

  // HTML width/height attributes are pixel values when unitless.
  return /^\d+(?:\.\d+)?$/.test(dimension)
    ? `${dimension}px`
    : dimension;
}
