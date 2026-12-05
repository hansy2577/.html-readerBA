const folderInput = document.querySelector("#folder-input");
const status = document.querySelector("#status");
const output = document.querySelector("#output");
const importButton = document.querySelector("#import-button");

let selectedFiles = [];
let fileByPath = new Map();
let objectUrlByPath = new Map();
let previewFrame = null;
let currentPreviewPath = "";
let currentSession = {};
let originalFrameSize = null;

function readFolder() {
  folderInput.click();
}

importButton.addEventListener("click", readFolder);

function clearObjectUrls() {
  for (const url of objectUrlByPath.values()) URL.revokeObjectURL(url);
  objectUrlByPath.clear();
}

function getObjectUrl(path) {
  const normalized = normalizePath(path);
  const file = fileByPath.get(normalized);
  if (!file) return null;
  if (!objectUrlByPath.has(normalized)) {
    objectUrlByPath.set(normalized, URL.createObjectURL(file));
  }
  return objectUrlByPath.get(normalized);
}

// srcdoc inherits the reader's URL. This resolver maps local project paths to
// lazily-created blob URLs without reading every project file into memory.
window.__localPreviewResolveUrl = (pagePath, value) => {
  const raw = String(value || "").trim();
  if (!raw || raw.startsWith("#")) return null;

  let path;
  let requestedUrl;
  try {
    requestedUrl = new URL(raw, `https://preview.invalid/${pagePath}`);
    if (requestedUrl.origin !== "https://preview.invalid") return null;
    path = resolvePath(
      requestedUrl.pathname,
      directoryOf(pagePath),
      rootOf(pagePath)
    );
  } catch {
    return null;
  }

  const objectUrl = getObjectUrl(path);
  if (!objectUrl) return null;
  const result = new URL(objectUrl);
  result.search = requestedUrl.search;
  result.hash = requestedUrl.hash;
  return result.href;
};

async function loadSelectedFolder(files) {
  if (!files.length) return;

  clearObjectUrls();
  selectedFiles = Array.from(files);
  fileByPath = new Map();
  for (const file of selectedFiles) {
    fileByPath.set(normalizePath(file.webkitRelativePath), file);
  }

  status.textContent = "Preparing preview...";
  output.replaceChildren();

  try {
    const entry = selectedFiles.find((file) =>
      /(^|\/)index\.html?$/i.test(file.webkitRelativePath)
    );
    if (!entry) throw new Error("No index.html was found in the selected folder.");

    const previewEntry = await findInitialPreviewFile(entry);
    currentPreviewPath = normalizePath(previewEntry.webkitRelativePath);
    currentSession = {};

    const html = await prepareHtml(await previewEntry.text(), currentPreviewPath, currentSession);
    previewFrame = document.createElement("iframe");
    previewFrame.title = `Preview of ${previewEntry.webkitRelativePath}`;
    previewFrame.srcdoc = html;
    previewFrame.setAttribute(
      "sandbox",
      "allow-scripts allow-modals allow-forms allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-downloads"
    );
    previewFrame.setAttribute("allow", "autoplay");
    output.append(previewFrame);
    document.body.classList.add("preview-mode");
  } catch (error) {
    status.textContent = `Could not prepare preview: ${error.message}`;
  }
}

folderInput.addEventListener("change", () => loadSelectedFolder(folderInput.files));
window.addEventListener("beforeunload", clearObjectUrls);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") document.body.classList.remove("preview-mode");
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
    event.preventDefault();
    readFolder();
  }
});

window.addEventListener("message", async (event) => {
  const message = event.data;
  if (
    event.source === previewFrame?.contentWindow &&
    message?.type === "local-preview:console"
  ) {
    (console[message.level] || console.log).call(console, `[Preview] ${message.text}`);
    return;
  }

  if (
    !message ||
    (message.type !== "local-preview:navigate" && message.type !== "local-preview:reload") ||
    !previewFrame
  ) return;

  const targetPath = normalizePath(message.path);
  const target = findFile(targetPath);
  if (!target || !/\.html?$/i.test(target.name)) {
    status.textContent = `Preview page not found: ${targetPath}`;
    return;
  }

  try {
    currentPreviewPath = targetPath;
    currentSession = message.session || currentSession;
    previewFrame.srcdoc = await prepareHtml(await target.text(), targetPath, currentSession);
  } catch (error) {
    status.textContent = `Could not load ${targetPath}: ${error.message}`;
  }
});

async function findInitialPreviewFile(entry) {
  const parsed = new DOMParser().parseFromString(await entry.text(), "text/html");
  const wrapperFrame = parsed.querySelector("iframe[src]");
  if (!wrapperFrame) {
    originalFrameSize = null;
    return entry;
  }

  const width = wrapperFrame.style.width || wrapperFrame.getAttribute("width");
  const height = wrapperFrame.style.height || wrapperFrame.getAttribute("height");
  originalFrameSize = {
    width: wrapperFrame.style.width || (width ? `${width}px` : ""),
    height: wrapperFrame.style.height || (height ? `${height}px` : "")
  };
  const path = resolvePath(
    wrapperFrame.getAttribute("src"),
    directoryOf(normalizePath(entry.webkitRelativePath)),
    rootOf(normalizePath(entry.webkitRelativePath))
  );
  const file = findFile(path);
  return file && /\.html?$/i.test(file.name) ? file : entry;
}

async function prepareHtml(html, pagePath, session = {}, depth = 0) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const pageDirectory = directoryOf(pagePath);
  const folderRoot = rootOf(pagePath);
  parsed.querySelectorAll("base").forEach((base) => base.remove());

  // Inline local stylesheets so relative url(...) references (images, fonts,
  // audio/video posters, etc.) resolve from the stylesheet's own directory.
  for (const link of Array.from(parsed.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const href = link.getAttribute("href");
    if (isExternalUrl(href)) continue;
    const cssPath = resolvePath(href, pageDirectory, folderRoot);
    const cssFile = findFile(cssPath);
    if (!cssFile) continue;

    const style = parsed.createElement("style");
    for (const attribute of Array.from(link.attributes)) {
      if (attribute.name !== "href" && attribute.name !== "rel") {
        style.setAttribute(attribute.name, attribute.value);
      }
    }
    style.textContent = rewriteCss(
      await cssFile.text(),
      directoryOf(cssPath),
      folderRoot
    );
    link.replaceWith(style);
  }

  for (const script of Array.from(parsed.querySelectorAll("script[src]"))) {
    const src = script.getAttribute("src");
    if (/eruda/i.test(src)) {
      script.remove();
      continue;
    }
    if (isExternalUrl(src)) continue;

    const file = findFile(resolvePath(src, pageDirectory, folderRoot));
    if (!file) {
      script.remove();
      continue;
    }

    const replacement = parsed.createElement("script");
    for (const attribute of Array.from(script.attributes)) {
      if (!["src", "async", "defer"].includes(attribute.name)) {
        replacement.setAttribute(attribute.name, attribute.value);
      }
    }
    replacement.textContent = rewritePreviewScript(await file.text());
    script.replaceWith(replacement);
  }

  for (const script of parsed.querySelectorAll("script:not([src])")) {
    if (script.textContent) script.textContent = rewritePreviewScript(script.textContent);
  }

  for (const element of parsed.querySelectorAll("[src], [href], [poster], [srcset], [style]")) {
    if (element.matches("iframe[src]") && depth < 5) {
      const src = element.getAttribute("src");
      if (!isExternalUrl(src)) {
        const childFile = findFile(resolvePath(src, pageDirectory, folderRoot));
        if (childFile && /\.html?$/i.test(childFile.name)) {
          element.removeAttribute("src");
          element.setAttribute("srcdoc", await prepareHtml(
            await childFile.text(),
            normalizePath(childFile.webkitRelativePath),
            session,
            depth + 1
          ));
          continue;
        }
      }
    }

    for (const attribute of ["src", "href", "poster"]) {
      if (!element.hasAttribute(attribute)) continue;
      const value = element.getAttribute(attribute);
      if (element.matches("a[href]") && !isExternalUrl(value)) {
        element.dataset.localTarget = resolvePath(value, pageDirectory, folderRoot);
        element.setAttribute("href", "#");
      } else {
        element.setAttribute(attribute, resolveAssetUrl(value, pageDirectory, folderRoot));
      }
    }
    if (element.hasAttribute("srcset")) {
      element.setAttribute("srcset", rewriteSrcset(element.getAttribute("srcset"), pageDirectory, folderRoot));
    }
    if (element.hasAttribute("style")) {
      element.setAttribute("style", rewriteCss(element.getAttribute("style"), pageDirectory, folderRoot));
    }
  }

  for (const style of parsed.querySelectorAll("style")) {
    style.textContent = rewriteCss(style.textContent, pageDirectory, folderRoot);
  }
  for (const element of parsed.querySelectorAll("*")) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.toLowerCase().startsWith("on")) {
        element.setAttribute(attribute.name, rewritePreviewScript(attribute.value));
      }
    }
  }

  // Let runtime fetch/XHR requests resolve relative to the previewed HTML page.
  const base = parsed.createElement("base");
  base.href = `https://preview.invalid/${normalizePath(pagePath)}`;
  parsed.head.prepend(base);

  const fullscreenStyle = parsed.createElement("style");
  fullscreenStyle.textContent = `html, body { width:100% !important; height:100% !important; min-width:0 !important; min-height:0 !important; margin:0 !important; padding:0 !important; background:#000 !important; overflow:hidden !important; }`;
  parsed.head.append(fullscreenStyle);

  const runtime = parsed.createElement("script");
  runtime.textContent = `(${installPreviewRuntime.toString()})(${safeJson(Object.fromEntries(selectedFiles.map((file) => [normalizePath(file.webkitRelativePath), file.name])))},${JSON.stringify(normalizePath(pagePath))},${safeJson(session)});`;
  parsed.head.prepend(runtime);
  return `<!doctype html>\n${parsed.documentElement.outerHTML}`;
}

function installPreviewRuntime(files, pagePath, initialSession) {
  const storageState = {
    local: { ...(initialSession?.local || {}) },
    session: { ...(initialSession?.session || {}) }
  };

  function makeStorage(values) {
    return {
      get length() { return Object.keys(values).length; },
      key(index) { return Object.keys(values)[index] ?? null; },
      getItem(key) { const k = String(key); return Object.hasOwn(values, k) ? values[k] : null; },
      setItem(key, value) { values[String(key)] = String(value); },
      removeItem(key) { delete values[String(key)]; },
      clear() { for (const key of Object.keys(values)) delete values[key]; }
    };
  }
  window.__localStorage = makeStorage(storageState.local);
  window.__localSessionStorage = makeStorage(storageState.session);

  function resolveLocalUrl(value) {
    const raw = String(value || "").trim();
    if (!raw || raw.startsWith("#")) return null;
    try {
      const url = new URL(raw, `https://preview.invalid/${pagePath}`);
      if (url.origin !== "https://preview.invalid") return null;
      return parent.__localPreviewResolveUrl(pagePath, url.href);
    } catch {
      return null;
    }
  }

  // Route project-local fetch and XHR requests to the matching selected File.
  if (typeof window.fetch === "function") {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const requestUrl = input instanceof Request ? input.url : String(input);
      const localUrl = resolveLocalUrl(requestUrl);
      if (!localUrl) return nativeFetch(input, init);
      if (input instanceof Request) {
        try { return nativeFetch(new Request(localUrl, input), init); }
        catch { return nativeFetch(localUrl, init); }
      }
      return nativeFetch(localUrl, init);
    };
  }
  const nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    return nativeXhrOpen.call(this, method, resolveLocalUrl(url) || url, ...args);
  };

  // Also resolve URLs assigned at runtime, e.g. new Audio("sounds/click.mp3").
  for (const prototype of [
    window.HTMLImageElement?.prototype,
    window.HTMLMediaElement?.prototype,
    window.HTMLSourceElement?.prototype,
    window.HTMLScriptElement?.prototype
  ].filter(Boolean)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "src");
    if (!descriptor?.get || !descriptor?.set) continue;
    Object.defineProperty(prototype, "src", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get: descriptor.get,
      set(value) {
        descriptor.set.call(this, resolveLocalUrl(value) || value);
      }
    });
  }

  const NativeAudio = window.Audio;
  window.Audio = function Audio(src) {
    const audio = new NativeAudio();
    if (src != null && src !== "") audio.src = src;
    return audio;
  };
  window.Audio.prototype = NativeAudio.prototype;

  function describe(value) {
    if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
    if (typeof value === "string") return value;
    try { return JSON.stringify(value) ?? String(value); }
    catch { return String(value); }
  }
  function sendConsole(level, values) {
    parent.postMessage({ type: "local-preview:console", level, text: values.map(describe).join(" ") }, "*");
  }
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = console[level]?.bind(console);
    if (original) console[level] = (...values) => { original(...values); sendConsole(level, values); };
  }
  window.addEventListener("error", (event) => sendConsole("error", [event.message || "Preview error", event.filename, event.error?.stack || ""].filter(Boolean)));
  window.addEventListener("unhandledrejection", (event) => sendConsole("error", ["Unhandled promise rejection:", event.reason]));

  function normalize(path) {
    const parts = [];
    for (const part of String(path).replaceAll("\\", "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return parts.join("/");
  }
  function root() {
    const slash = pagePath.indexOf("/");
    return slash < 0 ? "" : pagePath.slice(0, slash + 1);
  }
  function localPath(value) {
    const raw = String(value || "").trim();
    if (!raw || raw.startsWith("#")) return null;
    try {
      const url = new URL(raw, `https://preview.invalid/${pagePath}`);
      if (url.origin !== "https://preview.invalid") return null;
      const path = normalize(decodeURIComponent(url.pathname).replace(/^\/+/, ""));
      const pageDirectory = pagePath.includes("/") ? pagePath.slice(0, pagePath.lastIndexOf("/") + 1) : "";
      const candidates = [path];
      if (raw.startsWith("/")) candidates.push(normalize(`${pageDirectory}${path}`));
      candidates.push(normalize(`${root()}${path}`));
      const resolvedPath = candidates.find((candidate) => Object.hasOwn(files, candidate));
      return resolvedPath ? { path: resolvedPath, query: url.search, hash: url.hash } : null;
    } catch { return null; }
  }
  function navigate(path) {
    const target = localPath(path);
    if (!target || !/\.html?$/i.test(target.path)) return;
    parent.postMessage({ type: "local-preview:navigate", path: target.path, session: storageState }, "*");
  }
  window.__localNavigate = navigate;
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-local-target]");
    if (!link) return;
    event.preventDefault();
    navigate(link.dataset.localTarget);
  }, true);

  let reloadSequence = "";
  let reloadTimer;
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;
    if (event.key.toLowerCase() === "a") {
      reloadSequence = "a";
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { reloadSequence = ""; }, 1500);
    } else if (event.key === "1" && reloadSequence === "a") {
      reloadSequence = "";
      clearTimeout(reloadTimer);
      parent.postMessage({ type: "local-preview:reload", path: pagePath, session: storageState }, "*");
    }
  });
}

function rewritePreviewScript(source) {
  return rewriteNavigation(source)
    .replace(/\b(?:window|globalThis)\s*\.\s*localStorage\b/g, "window.__localStorage")
    .replace(/\blocalStorage\b/g, "window.__localStorage")
    .replace(/\b(?:window|globalThis)\s*\.\s*sessionStorage\b/g, "window.__localSessionStorage")
    .replace(/\bsessionStorage\b/g, "window.__localSessionStorage")
    .replace(/\b(?:window\s*\.?\s*)?eruda\s*\.\s*init\s*\(\s*\)\s*;?/gi, "void 0;");
}
function rewriteNavigation(source) {
  return source
    .replace(/\b(?:window\.)?location(?:\.href)?\s*=\s*(["'`])([^"'`]+)\1/g,
      (match, quote, path) => `window.__localNavigate(${JSON.stringify(path)})`)
    .replace(/\b(?:window\.)?location\.(?:assign|replace)\(\s*(["'`])([^"'`]+)\1\s*\)/g,
      (match, quote, path) => `window.__localNavigate(${JSON.stringify(path)})`);
}
function rewriteCss(css, baseDirectory, folderRoot) {
  return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote, value) =>
    `url(${quote}${resolveAssetUrl(value, baseDirectory, folderRoot)}${quote})`);
}
function rewriteSrcset(value, baseDirectory, folderRoot) {
  return value.split(",").map((candidate) => {
    const parts = candidate.trim().split(/\s+/);
    if (parts[0]) parts[0] = resolveAssetUrl(parts[0], baseDirectory, folderRoot);
    return parts.join(" ");
  }).join(", ");
}
function resolveAssetUrl(value, baseDirectory, folderRoot) {
  return getObjectUrl(resolvePath(value, baseDirectory, folderRoot)) || value;
}
function resolvePath(value, baseDirectory, folderRoot) {
  const raw = String(value || "").trim();
  if (!raw || isExternalUrl(raw) || raw.startsWith("#")) return "";
  try {
    const url = new URL(raw, `https://preview.invalid/${baseDirectory}`);
    if (url.origin !== "https://preview.invalid") return "";
    const path = normalizePath(decodeURIComponent(url.pathname).replace(/^\/+/, ""));
    const candidates = [path];
    if (raw.startsWith("/")) candidates.push(normalizePath(`${baseDirectory}${path}`));
    candidates.push(normalizePath(`${folderRoot}${path}`));
    return candidates.find((candidate) => fileByPath.has(candidate)) || candidates[0];
  } catch { return ""; }
}
function isExternalUrl(value) {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(String(value).trim());
}
function findFile(path) { return fileByPath.get(normalizePath(path)) || null; }
function directoryOf(path) {
  const normalized = normalizePath(path);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : `${normalized.slice(0, slash)}/`;
}
function rootOf(path) {
  const normalized = normalizePath(path);
  const slash = normalized.indexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash + 1);
}
function normalizePath(path) {
  const parts = [];
  for (const part of String(path).replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
function safeJson(value) { return JSON.stringify(value).replace(/</g, "\\u003c"); }

readFolder();
