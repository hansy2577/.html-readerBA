(function () {
  const folderInput = document.querySelector("#folder-input");
  const importButton = document.querySelector("#import-button");
  const status = document.querySelector("#status");

  if (!folderInput || !importButton) return;

  // Keep the legacy webkitdirectory picker as a fallback for browsers that
  // don't implement showDirectoryPicker().
  const nativeInputClick = folderInput.click.bind(folderInput);
  let directoryHandle = null;

  if ("showDirectoryPicker" in window) {
    // main18.js calls readFolder() once at startup. Suppress that automatic
    // picker; choosing a directory must happen from an explicit user gesture.
    folderInput.click = () => {};

    importButton.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();

      try {
        directoryHandle = await window.showDirectoryPicker({ mode: "read" });
        await loadFromHandle();
      } catch (error) {
        if (error?.name !== "AbortError" && status) {
          status.textContent = `Could not open folder: ${error.message}`;
        }
      }
    }, true);
  }

  async function collectFiles(directory, relativeDirectory = directory.name) {
    const files = [];

    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === "directory") {
        files.push(...await collectFiles(handle, `${relativeDirectory}/${name}`));
        continue;
      }

      const file = await handle.getFile();
      Object.defineProperty(file, "webkitRelativePath", {
        configurable: true,
        value: `${relativeDirectory}/${name}`
      });
      files.push(file);
    }

    return files;
  }

  async function loadFromHandle() {
    if (!directoryHandle) return;

    let permission = await directoryHandle.queryPermission({ mode: "read" });
    if (permission !== "granted") {
      permission = await directoryHandle.requestPermission({ mode: "read" });
    }
    if (permission !== "granted") {
      throw new Error("Folder read permission was not granted.");
    }

    if (status) status.textContent = "Reading folder files…";
    const files = await collectFiles(directoryHandle);
    if (!files.length) throw new Error("The selected folder is empty.");

    // Reuse the app's existing path resolver and preview preparation pipeline.
    await loadSelectedFolder(files);
  }

  window.reloadSelectedFolderFromDisk = async function () {
    if (directoryHandle) {
      try {
        await loadFromHandle();
      } catch (error) {
        if (status) status.textContent = `Could not reload folder: ${error.message}`;
      }
      return;
    }

    // Fallback: user must select the directory again. Reset first so choosing
    // the same folder still dispatches a change event.
    folderInput.value = "";
    nativeInputClick();
  };
})();
