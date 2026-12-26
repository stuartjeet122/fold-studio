"use strict";

export function initializeEditor() {
      const icons = {
        card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>',
        image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/></svg>'
      };
      const $ = (selector) => document.querySelector(selector);
      const els = {
        projectName: $("#projectName"), projectList: $("#projectList"), crumbName: $("#crumbName"),
        width: $("#cardWidth"), height: $("#cardHeight"), unit: $("#unit"), preset: $("#preset"),
        panels: $("#cardPanels"), panelCount: $("#panelCount"),
        directionList: $("#directionList"), panelSelector: $("#panelSelector"), panelCountLabel: $("#panelCountLabel"),
        imageInput: $("#imageInput"), uploadBtn: $("#uploadBtn"), uploadTitle: $("#uploadTitle"), imageOptions: $("#imageOptions"),
        imageScale: $("#imageScale"), imageX: $("#imageX"), imageY: $("#imageY"),
        scaleOutput: $("#scaleOutput"), xOutput: $("#xOutput"), yOutput: $("#yOutput"),
        stageSpec: $("#stageSpec"), previewHint: $("#previewHint"), zoomLabel: $("#zoomLabel"), toast: $("#toast"), printRoot: $("#printRoot"),
        assetLibrary: $("#assetLibrary"), textEditor: $("#textEditor"), projectInput: $("#projectInput")
      };
      let projects = loadProjects();
      let activeId = projects[0].id;
      let zoom = 1;
      let toastTimer;
      let foldHintTimer;
      let remoteStorage = false;
      let remoteSaveTimer;
      let remoteSavePending = false;
      let serverSyncTimer;
      let lastServerSnapshot = "";
      let cardRenderer;
      let rendererLoad;
      let disposed = false;
      const imageDimensions = new WeakMap();
      const autoPanScales = new WeakMap();
      const historyByProject = new Map();
      const textFonts = ["Manrope", "DM Sans", "Georgia", "Arial", "Times New Roman", "Courier New"];
      const unitFactors = { cm: 1, mm: 0.1, in: 2.54, px: 2.54 / 96 };
      function imageFlipTransform(image) {
        return "scale(" + (image.flipX ? -1 : 1) + ", " + (image.flipY ? -1 : 1) + ")";
      }

      function newProject(name) {
        return {
          id: "card-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          name: name || "Untitled card", width: 14.8, height: 10.5, unit: "cm",
          orientation: "vertical", count: 3, foldStyle: "accordion",
          directions: ["right", "left"], selected: 0, back: false,
          cardColor: "#ebe8de", backCardColor: "#ebe8de",
          images: [null, null, null], backImages: [null, null, null],
          frontTexts: [[], [], []], backTexts: [[], [], []],
          frontColors: [], backColors: [], rotationX: 7, rotationY: -12,
          favorite: false, updatedAt: Date.now()
        };
      }
      function startServerSync() {
        clearInterval(serverSyncTimer);
        serverSyncTimer = setInterval(syncServerProjects, 5000);
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) syncServerProjects();
        });
      }
      async function syncServerProjects() {
        if (!remoteStorage || remoteSavePending || remoteSaveTimer) return;
        try {
          const response = await fetch("/api/cards", { cache: "no-store" });
          if (!response.ok) throw new Error("Server returned " + response.status);
          const data = await response.json();
          const snapshot = JSON.stringify(data);
          if (!Array.isArray(data.projects) || snapshot === lastServerSnapshot) return;
          lastServerSnapshot = snapshot;
          if (!data.projects.length) return;
          const retainedId = activeId;
          projects = data.projects.map(normalizeProject);
          activeId = projects.some((project) => project.id === retainedId) ? retainedId : projects[0].id;
          try {
            localStorage.setItem("fold-studio-projects", JSON.stringify({ projects }));
          } catch (error) {
            console.warn("Could not refresh local card projects.", error);
          }
          setSaveStatus("Synced from server", "saved");
          render();
          renderProjectHome();
        } catch (error) {
          setSaveStatus("Server connection interrupted", "error");
          console.warn("Could not synchronize card projects.", error);
        }
      }
      function loadProjects() {
        return [newProject("Sunday in the garden")];
      }
      function normalizeProject(project) {
        const card = Object.assign(newProject(), project);
        card.count = clamp(parseInt(card.count, 10) || 3, 2, 6);
        card.images = Array.isArray(card.images) ? card.images : [];
        card.backImages = Array.isArray(card.backImages) ? card.backImages : [];
        card.directions = Array.isArray(card.directions) ? card.directions : [];
        while (card.directions.length < card.count - 1) card.directions.push(card.directions.length % 2 ? "left" : "right");
        card.directions = card.directions.slice(0, card.count - 1);
        card.selected = clamp(parseInt(card.selected, 10) || 0, 0, card.count - 1);
        while (card.images.length < card.count) card.images.push(null);
        card.images = card.images.slice(0, card.count);
        while (card.backImages.length < card.count) card.backImages.push(null);
        card.backImages = card.backImages.slice(0, card.count);
        card.frontTexts = normalizeTextPanels(card.frontTexts, card.count);
        card.backTexts = normalizeTextPanels(card.backTexts, card.count);
        card.frontColors = Array.isArray(card.frontColors) ? card.frontColors : [];
        card.backColors = Array.isArray(card.backColors) ? card.backColors : [];
        card.cardColor = /^#[0-9a-f]{6}$/i.test(card.cardColor) ? card.cardColor : "#ebe8de";
        card.backCardColor = /^#[0-9a-f]{6}$/i.test(card.backCardColor) ? card.backCardColor : "#ebe8de";
        card.favorite = Boolean(card.favorite);
        card.updatedAt = Number(card.updatedAt) || 0;
        return card;
      }
      function current() { return projects.find((project) => project.id === activeId) || projects[0]; }
      function activeImages(p) { return p.back ? p.backImages : p.images; }
      function activeTexts(p) { return p.back ? p.backTexts : p.frontTexts; }
      function setSaveStatus(message, status) {
        document.querySelectorAll(".saved-status, #homeSaveStatus").forEach((element) => {
          element.textContent = message;
          element.dataset.status = status;
        });
      }
      function setCardSide(back) {
        const p = current();
        if (p.back === back) return;
        p.back = back;
        render();
        cardRenderer?.pulsePanel(back ? "back" : "front", p.selected);
        save(false);
      }
      function ensureCardRenderer() {
        if (cardRenderer || rendererLoad) return;
        rendererLoad = import("./three-renderer").then(({ createThreeCardRenderer }) => {
          if (disposed) return;
          cardRenderer = createThreeCardRenderer({
            container: els.panels,
            getImages: activeImages,
            getTexts: activeTexts,
            clamp,
            onTextPositionChange: updateTextPositionControls,
            onTextSelection: (project, layer) => {
              project.selectedTextId = layer.id;
              render();
            },
            onImagePositionChange: (project, index) => {
              if (index === project.selected) syncImageControls(project);
            },
            onPanelSelection: (project, index, side) => {
              project.selected = index;
              project.back = side === "back";
              changed();
            },
            onImageDrop: loadImageFiles,
            save
          });
          renderPanels(current());
        }).catch((error) => {
          console.error("Could not load the 3D card preview.", error);
          showToast("The 3D preview could not be loaded.");
        });
      }
      function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
      function normalizeTextPanels(panels, count) {
        const source = Array.isArray(panels) ? panels : [];
        return Array.from({ length: count }, (_, index) => {
          const items = Array.isArray(source[index]) ? source[index] : [];
          return items.filter((item) => item && typeof item === "object").map((item) => {
            const text = Object.assign({
            id: "text-" + Math.random().toString(36).slice(2, 9),
            text: "Your message", x: 50, y: 50, font: "Manrope", size: 22,
            color: "#29372d", align: "center", rotation: 0
            }, item, { text: String(item.text == null ? "" : item.text) });
            if (typeof text.id !== "string" || !text.id) text.id = "text-" + Math.random().toString(36).slice(2, 9);
            text.x = clamp(Number(text.x) || 0, 0, 100);
            text.y = clamp(Number(text.y) || 0, 0, 100);
            text.size = clamp(Number(text.size) || 22, 8, 96);
            text.rotation = clamp(Number(text.rotation) || 0, -180, 180);
            return text;
          });
        });
      }
      function historyFor(project) {
        let history = historyByProject.get(project.id);
        if (!history) {
          history = { undo: [], redo: [], snapshot: JSON.stringify(project), changedAt: 0, lastWasGroup: false };
          historyByProject.set(project.id, history);
        }
        return history;
      }
      function trackHistory(groupedEdit) {
        const project = current();
        if (!project) return;
        const history = historyFor(project);
        const snapshot = JSON.stringify(project);
        if (snapshot === history.snapshot) return;
        const now = Date.now();
        const coalesce = groupedEdit && history.lastWasGroup && now - history.changedAt < 700;
        if (!coalesce) {
          history.undo.push(history.snapshot);
          if (history.undo.length > 50) history.undo.shift();
        }
        history.redo.length = 0;
        history.snapshot = snapshot;
        history.changedAt = now;
        history.lastWasGroup = groupedEdit;
      }
      function updateHistoryButtons() {
        const history = historyFor(current());
        $("#undoBtn").disabled = history.undo.length === 0;
        $("#redoBtn").disabled = history.redo.length === 0;
      }
      function save(recordHistory) {
        if (recordHistory !== false) trackHistory(recordHistory === "group");
        if (current()) current().updatedAt = Date.now();
        updateHistoryButtons();
        try {
          localStorage.setItem("fold-studio-projects", JSON.stringify({ projects }));
        } catch (error) {
          console.warn("Could not save cards in local browser storage.", error);
        }
        if (!remoteStorage) {
          setSaveStatus("Server unavailable · local only", "error");
          return;
        }
        setSaveStatus("Saving to server…", "saving");
        remoteSavePending = true;
        clearTimeout(remoteSaveTimer);
        remoteSaveTimer = setTimeout(async () => {
          try {
            const response = await fetch("/api/cards", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ projects })
            });
            if (!response.ok) throw new Error("Server returned " + response.status);
            lastServerSnapshot = JSON.stringify({ projects });
            setSaveStatus("Saved on server", "saved");
          } catch (error) {
            setSaveStatus("Server save failed · local only", "error");
            showToast("Server save failed.");
            console.error("Could not save card projects to the server.", error);
          } finally {
            remoteSavePending = false;
            remoteSaveTimer = null;
          }
        }, 350);
      }
      function applyHistory(direction) {
        const project = current();
        const history = historyFor(project);
        const source = direction === "undo" ? history.undo : history.redo;
        const destination = direction === "undo" ? history.redo : history.undo;
        if (!source.length) return;
        destination.push(history.snapshot);
        const next = source.pop();
        const restored = normalizeProject(JSON.parse(next));
        const index = projects.findIndex((item) => item.id === activeId);
        projects[index] = restored;
        history.snapshot = JSON.stringify(restored);
        history.changedAt = 0;
        history.lastWasGroup = false;
        render();
        save(false);
      }
      function changed() { save(); render(); }
      function showToast(message) {
        els.toast.textContent = message;
        els.toast.classList.add("visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => els.toast.classList.remove("visible"), 2300);
      }
      function render() {
        const p = current();
        if (!p) return;
        els.projectName.value = p.name;
        els.crumbName.textContent = p.name;
        els.width.value = p.width;
        els.height.value = p.height;
        els.unit.value = p.unit;
        $("#cardColor").value = p.back ? p.backCardColor : p.cardColor;
        els.preset.value = "custom";
        els.panelCount.textContent = p.count;
        els.panelCountLabel.textContent = p.count + (p.count === 1 ? " panel" : " panels");
        els.stageSpec.textContent = (p.width + " × " + p.height + " " + p.unit) + " · " + p.count + " panels";
        const flipLabel = p.back ? "Edit front artwork" : "Edit back artwork";
        $("#flipBtn").title = flipLabel;
        $("#flipBtn").setAttribute("aria-label", flipLabel);
        document.querySelectorAll(".preview-side-labels span").forEach((label, index) => {
          label.classList.toggle("active", (index === 1) === p.back);
        });
        $("#foldBtn span").textContent = p.folded ? "Unfold card" : "Fold card";
        $("#foldBtn").setAttribute("aria-pressed", String(Boolean(p.folded)));
        $("#foldStyle").value = p.foldStyle;
        document.querySelectorAll(".layout-choice").forEach((button) => button.classList.toggle("active", button.dataset.orientation === p.orientation));
        els.zoomLabel.textContent = Math.round(zoom * 100) + "%";
        renderLibrary();
        renderPanels(p);
        renderPanelSettings(p);
        renderAssetLibrary(p);
        renderTextEditor(p);
        renderFoldDirections(p);
        updateHistoryButtons();
        updateExportEstimate();
      }
      function renderLibrary() {
        els.projectList.innerHTML = "";
        projects.forEach((p) => {
          const button = document.createElement("button");
          button.className = "project-item" + (p.id === activeId ? " active" : "");
          button.innerHTML = '<span class="project-thumb">' + (p.images.concat(p.backImages).find(Boolean) ? icons.image : icons.card) + '</span><span class="project-meta"><b></b><span></span></span>';
          button.querySelector("b").textContent = p.name;
          button.querySelector(".project-meta span").textContent = p.width + " × " + p.height + " " + p.unit + " · " + p.count + " panels";
          button.addEventListener("click", () => { activeId = p.id; zoom = 1; render(); });
          els.projectList.appendChild(button);
        });
      }
      function renderPanels(p) {
        cardRenderer?.render(p, zoom);
      }
      function renderPanelSettings(p) {
        els.panelSelector.innerHTML = "";
        document.querySelectorAll(".side-tab").forEach((button) => {
          const back = button.dataset.side === "back";
          const images = back ? p.backImages : p.images;
          button.classList.toggle("active", back === p.back);
          button.setAttribute("aria-pressed", String(back === p.back));
          button.querySelector("small").textContent = images.filter((image) => image && image.src).length + " of " + p.count + " panels";
        });
        for (let i = 0; i < p.count; i++) {
          const button = document.createElement("button");
          button.className = "panel-chip" + (i === p.selected ? " active" : "");
          button.textContent = (p.back ? "Back" : "Front") + " · " + (i + 1);
          button.addEventListener("click", () => {
            p.selected = i;
            render();
            cardRenderer?.pulsePanel(p.back ? "back" : "front", i);
          });
          els.panelSelector.appendChild(button);
        }
        const image = activeImages(p)[p.selected];
        els.imageOptions.classList.toggle("hidden", !image);
        els.uploadTitle.textContent = image ? "Replace this panel image" : "Choose an image from your device";
        els.previewHint.textContent = (p.back ? "Back" : "Front") + " · panel " + (p.selected + 1) +
          (image ? " selected. Replace or adjust its image." : " selected. Add an image or text.");
        if (image) syncImageControls(p);
      }
      function renderAssetLibrary(p) {
        els.assetLibrary.innerHTML = "";
        const assets = [];
        const seen = new Set();
        projects.forEach((project) => {
          project.images.concat(project.backImages).forEach((image) => {
            if (!image || !image.src || seen.has(image.src)) return;
            seen.add(image.src);
            assets.push({ src: image.src, title: project.name });
          });
        });
        if (!assets.length) return;
        const label = document.createElement("label");
        label.className = "form-label";
        label.style.marginTop = "12px";
        label.textContent = "Saved image library · click to reuse";
        const list = document.createElement("div");
        list.className = "asset-library";
        assets.slice(0, 24).forEach((asset) => {
          const button = document.createElement("button");
          button.className = "asset-thumb";
          button.type = "button";
          button.title = "Use saved image from " + asset.title;
          const image = document.createElement("img");
          image.src = asset.src;
          image.alt = "Saved design image";
          image.loading = "lazy";
          image.decoding = "async";
          button.appendChild(image);
          button.addEventListener("click", () => {
            const target = activeImages(current());
            const existing = target[current().selected];
            target[current().selected] = Object.assign({ fit: "cover", scale: 100, x: 50, y: 50 }, existing || {}, { src: asset.src });
            changed();
          });
          list.appendChild(button);
        });
        els.assetLibrary.append(label, list);
      }
      function selectedText(p) {
        const layers = activeTexts(p)[p.selected] || [];
        return layers.find((layer) => layer.id === p.selectedTextId) || layers[0] || null;
      }
      function renderTextEditor(p) {
        const layers = activeTexts(p)[p.selected] || [];
        const selected = selectedText(p);
        els.textEditor.innerHTML = "";
        const list = document.createElement("div");
        list.className = "text-layer-list";
        layers.forEach((layer) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "text-chip" + (selected && layer.id === selected.id ? " active" : "");
          chip.textContent = layer.text || "Untitled text";
          chip.title = layer.text || "Untitled text";
          chip.addEventListener("click", () => { p.selectedTextId = layer.id; render(); });
          list.appendChild(chip);
        });
        els.textEditor.appendChild(list);
        if (!selected) {
          const hint = document.createElement("p");
          hint.className = "hint";
          hint.textContent = "Add a text layer, then drag it on the card to position it.";
          els.textEditor.appendChild(hint);
          return;
        }
        p.selectedTextId = selected.id;
        els.textEditor.insertAdjacentHTML("beforeend",
          '<div><label class="form-label" for="textContent">Text</label><textarea id="textContent" class="field text-content"></textarea></div>' +
          '<div class="text-controls-grid" style="margin-top:9px"><div><label class="form-label" for="textFont">Font</label><select id="textFont" class="field"></select></div><div><label class="form-label" for="textSize">Size</label><input id="textSize" class="field" type="number" min="8" max="96" value="22"></div>' +
          '<div><label class="form-label" for="textColor">Color</label><input id="textColor" class="field color-field" type="color" value="#29372d"></div><div><label class="form-label" for="textAlign">Alignment</label><select id="textAlign" class="field"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></div></div>' +
          '<div class="range-row"><label for="textX">Horizontal</label><div class="range-control"><input id="textX" type="range" min="0" max="100"></div><output id="textXOutput">50%</output></div>' +
          '<div class="range-row"><label for="textY">Vertical</label><div class="range-control"><input id="textY" type="range" min="0" max="100"></div><output id="textYOutput">50%</output></div>' +
          '<div class="range-row"><label for="textRotation">Rotation</label><div class="range-control"><input id="textRotation" type="range" min="-180" max="180"></div><output id="textRotationOutput">0°</output></div>' +
          '<div class="secondary-actions"><button id="deleteTextBtn" class="button danger">Remove text</button></div>');
        const textContent = $("#textContent");
        const fontSelect = $("#textFont");
        textContent.value = selected.text;
        textFonts.forEach((font) => {
          const option = document.createElement("option");
          option.value = font;
          option.textContent = font;
          fontSelect.appendChild(option);
        });
        fontSelect.value = selected.font;
        $("#textSize").value = selected.size;
        $("#textColor").value = selected.color;
        $("#textAlign").value = selected.align;
        $("#textX").value = selected.x;
        $("#textY").value = selected.y;
        $("#textRotation").value = selected.rotation;
        updateTextPositionControls(selected);
        textContent.addEventListener("input", () => updateTextLayer(selected, "text", textContent.value));
        fontSelect.addEventListener("change", () => updateTextLayer(selected, "font", fontSelect.value));
        $("#textSize").addEventListener("change", () => updateTextLayer(selected, "size", clamp(Number($("#textSize").value) || 22, 8, 96)));
        $("#textColor").addEventListener("input", () => updateTextLayer(selected, "color", $("#textColor").value));
        $("#textAlign").addEventListener("change", () => updateTextLayer(selected, "align", $("#textAlign").value));
        $("#textRotation").addEventListener("input", () => updateTextLayer(selected, "rotation", Number($("#textRotation").value)));
        $("#textX").addEventListener("input", () => updateTextLayer(selected, "x", Number($("#textX").value)));
        $("#textY").addEventListener("input", () => updateTextLayer(selected, "y", Number($("#textY").value)));
        $("#deleteTextBtn").addEventListener("click", () => {
          const currentLayers = activeTexts(current())[current().selected];
          currentLayers.splice(currentLayers.findIndex((layer) => layer.id === selected.id), 1);
          current().selectedTextId = currentLayers.length ? currentLayers[0].id : null;
          changed();
        });
      }
      function updateTextPositionControls(layer) {
        const x = $("#textX");
        const y = $("#textY");
        if (x && y) {
          x.value = layer.x;
          y.value = layer.y;
          $("#textXOutput").value = layer.x + "%";
          $("#textYOutput").value = layer.y + "%";
        }
      }
      function updateTextLayer(layer, key, value) {
        layer[key] = value;
        renderPanels(current());
        updateTextPositionControls(layer);
        const output = $("#textRotationOutput");
        if (output) output.value = layer.rotation + "°";
        save(["text", "color", "x", "y", "rotation"].includes(key) ? "group" : undefined);
        if (key === "text") {
          els.textEditor.querySelectorAll(".text-chip").forEach((chip) => {
            chip.textContent = layer.text || "Untitled text";
            chip.title = layer.text || "Untitled text";
          });
        }
      }
      function syncImageControls(p) {
        const image = activeImages(p)[p.selected];
        if (!image) return;
        els.imageScale.value = image.scale || 100;
        els.imageX.value = image.x == null ? 50 : image.x;
        els.imageY.value = image.y == null ? 50 : image.y;
        els.scaleOutput.value = (image.scale || 100) + "%";
        els.xOutput.value = (image.x == null ? 50 : image.x) + "%";
        els.yOutput.value = (image.y == null ? 50 : image.y) + "%";
        document.querySelectorAll("#fitControl button").forEach((button) => button.classList.toggle("active", button.dataset.fit === (image.fit || "cover")));
        $("#flipImageHorizontal").classList.toggle("active", !!image.flipX);
        $("#flipImageVertical").classList.toggle("active", !!image.flipY);
      }
      function getImageDimensions(image) {
        let dimensions = imageDimensions.get(image);
        if (dimensions) return dimensions;
        dimensions = new Promise((resolve, reject) => {
          const source = new Image();
          source.onload = () => resolve({ width: source.naturalWidth, height: source.naturalHeight });
          source.onerror = () => reject(new Error("Could not read image dimensions."));
          source.src = image.src;
          if (source.complete && source.naturalWidth) {
            resolve({ width: source.naturalWidth, height: source.naturalHeight });
          }
        });
        imageDimensions.set(image, dimensions);
        return dimensions;
      }
      function requiredPanScale(position) {
        const distanceFromCenter = Math.abs(position - 50) / 50;
        return Math.ceil(100 / (1 - distanceFromCenter * 0.2));
      }
      async function updateImagePosition(axis) {
        const p = current();
        const images = activeImages(p);
        const index = p.selected;
        const image = images[index];
        if (!image) return;
        const currentScale = Number(image.scale) || 100;
        const positionControl = axis === "x" ? els.imageX : els.imageY;
        let canAutoPan = false;
        if (
          image.fit !== "contain" &&
          Number(positionControl.value) !== 50 &&
          (currentScale <= 100 || autoPanScales.has(image))
        ) {
          try {
            const dimensions = await getImageDimensions(image);
            if (current() !== p || activeImages(p) !== images || images[index] !== image) return;
            const panelWidth = p.orientation === "vertical" ? p.width / p.count : p.width;
            const panelHeight = p.orientation === "vertical" ? p.height : p.height / p.count;
            const panelAspect = panelWidth / panelHeight;
            const imageAspect = dimensions.width / dimensions.height;
            canAutoPan = Number(positionControl.value) !== 50 &&
              (axis === "y" ? imageAspect >= panelAspect : imageAspect <= panelAspect);
          } catch (error) {
            console.error("Could not determine image dimensions for crop adjustment.", error);
            showToast("Could not adjust the image crop.");
            return;
          }
        }
        const position = Number(positionControl.value);
        const autoPan = autoPanScales.get(image);
        if (autoPan && image.scale === autoPan.scale) {
          if (position === 50) delete autoPan.axes[axis];
          else if (canAutoPan || autoPan.axes[axis] != null) autoPan.axes[axis] = requiredPanScale(position);
          const requiredScales = Object.values(autoPan.axes);
          if (requiredScales.length) {
            image.scale = Math.max(autoPan.baseScale, ...requiredScales);
            autoPan.scale = image.scale;
          } else {
            image.scale = autoPan.baseScale;
            autoPanScales.delete(image);
          }
        } else if (canAutoPan && currentScale <= 100) {
          const baseScale = currentScale;
          image.scale = requiredPanScale(position);
          autoPanScales.set(image, {
            baseScale,
            scale: image.scale,
            axes: { [axis]: image.scale },
          });
        }
        image.x = Number(els.imageX.value);
        image.y = Number(els.imageY.value);
        save("group");
        renderPanels(p);
        syncImageControls(p);
      }
      function renderFoldDirections(p) {
        els.directionList.innerHTML = "";
        for (let i = 0; i < p.count - 1; i++) {
          const row = document.createElement("div");
          row.className = "direction-item";
          const firstDirection = p.orientation === "vertical" ? "Fold right →" : "Fold down ↓";
          const secondDirection = p.orientation === "vertical" ? "Fold left ←" : "Fold up ↑";
          row.innerHTML = "<span>Fold " + (i + 1) + " <span style='color:#a1a39b'>· panel " + (i + 1) + " to " + (i + 2) + "</span></span><select aria-label='Direction for fold " + (i + 1) + "'><option value='right'>" + firstDirection + "</option><option value='left'>" + secondDirection + "</option></select>";
          const select = row.querySelector("select");
          select.value = p.directions[i] || (i % 2 ? "left" : "right");
          select.addEventListener("change", () => { p.directions[i] = select.value; changed(); });
          els.directionList.appendChild(row);
        }
      }
      function setPanelCount(amount) {
        const p = current();
        p.count = clamp(p.count + amount, 2, 6);
        [p.images, p.backImages].forEach((images) => {
          const previousLength = images.length;
          images.length = p.count;
          for (let i = previousLength; i < p.count; i++) images[i] = null;
        });
        [p.frontTexts, p.backTexts].forEach((panels) => {
          panels.length = p.count;
          for (let i = 0; i < p.count; i++) {
            if (!Array.isArray(panels[i])) panels[i] = [];
          }
        });
        [p.frontColors, p.backColors].forEach((colors) => {
          const previousLength = colors.length;
          colors.length = p.count;
          for (let i = previousLength; i < p.count; i++) colors[i] = null;
          for (let i = 0; i < p.count; i++) {
            if (colors[i] === undefined) colors[i] = null;
          }
        });
        p.directions.length = p.count - 1;
        for (let i = 0; i < p.count - 1; i++) {
          if (p.directions[i] !== "left" && p.directions[i] !== "right") p.directions[i] = i % 2 ? "left" : "right";
        }
        p.selected = clamp(p.selected, 0, p.count - 1);
        changed();
      }
      function adjustNumber(input, key) {
        const p = current();
        const value = Number(input.value);
        if (!Number.isFinite(value) || value <= 0) { input.value = p[key]; return; }
        p[key] = Math.round(value * 100) / 100;
        changed();
      }
      function addProject() {
        const p = newProject("Untitled card");
        projects.unshift(p);
        activeId = p.id;
        zoom = 1;
        save(); render(); openProject(p.id); els.projectName.focus(); els.projectName.select();
      }
      function renderProjectHome() {
        const grid = $("#projectGrid");
        if (!grid) return;
        grid.innerHTML = "";
        const query = ($("#projectSearch")?.value || "").trim().toLowerCase();
        const sort = $("#projectSort")?.value || "recent";
        let visible = projects.filter((project) => project.name.toLowerCase().includes(query));
        if (sort === "name") visible.sort((a, b) => a.name.localeCompare(b.name));
        else if (sort === "favorite") visible.sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt);
        else visible.sort((a, b) => b.updatedAt - a.updatedAt);
        $("#projectCount").textContent = visible.length + (visible.length === 1 ? " card" : " cards");
        if (!visible.length) {
          grid.innerHTML = '<div class="project-empty"><b>No cards yet.</b><br><br>Create your first card to begin.</div>';
          return;
        }
        visible.forEach((project) => {
          const card = document.createElement("div");
          card.type = "button";
          card.className = "project-card";
          const open = document.createElement("button");
          open.type = "button";
          open.className = "project-card-open";
          const hasImages = project.images.concat(project.backImages).filter(Boolean).length;
          open.innerHTML = '<div class="project-card-preview"><div class="project-card-preview-inner">' +
            Array.from({ length: Math.min(project.count || 3, 6) }, (_, index) =>
              '<i class="' + (hasImages && index < hasImages ? "has-image" : "") + '"></i>').join("") +
            '</div></div><div class="project-card-info"><div><b></b><span></span></div><span class="project-card-arrow">→</span></div>';
          open.querySelector(".project-card-info b").textContent = project.name;
          open.querySelector(".project-card-info div span").textContent = (project.width + " × " + project.height + " " + project.unit + " · " + (project.count || 3) + " panels");
          open.addEventListener("click", () => openProject(project.id));
          const favorite = document.createElement("button");
          favorite.type = "button";
          favorite.className = "project-favorite";
          favorite.title = project.favorite ? "Remove from favorites" : "Add to favorites";
          favorite.textContent = project.favorite ? "★" : "☆";
          favorite.addEventListener("click", () => {
            project.favorite = !project.favorite;
            project.updatedAt = Date.now();
            save(false);
            renderProjectHome();
          });
          card.append(open, favorite);
          grid.appendChild(card);
        });
      }
      function openProject(id) {
        if (id) activeId = id;
        $("#projectHome").hidden = true;
        document.body.classList.add("in-project");
        zoom = 1;
        render();
        ensureCardRenderer();
      }
      function showProjectHome() {
        $("#projectHome").hidden = false;
        document.body.classList.remove("in-project");
        renderProjectHome();
      }
      function templateText(text, options) {
        return Object.assign({
          id: "text-" + Math.random().toString(36).slice(2, 9),
          text, x: 50, y: 50, font: "Georgia", size: 25,
          color: "#354b3a", align: "center", rotation: 0
        }, options || {});
      }
      function useTemplate() {
        const presets = {
          birthday: {
            name: "Birthday wishes", count: 3, orientation: "vertical",
            frontColors: ["#f3dfe2", "#fff4df", "#e7ead7"],
            frontTexts: [[templateText("Happy Birthday", { size: 27, y: 44 }), templateText("Make a wish", { size: 13, y: 63 })], [], [templateText("A day all about you", { size: 17 })]],
            backTexts: [[], [templateText("Wishing you a year full of little joys and big adventures.", { size: 15 })], []]
          },
          thankyou: {
            name: "A little thank you", count: 2, orientation: "vertical",
            frontColors: ["#e6eee4", "#f7f3e8"],
            frontTexts: [[templateText("Thank you", { size: 29 })], []],
            backTexts: [[], [templateText("Your kindness means so much.", { size: 17 })]]
          },
          wedding: {
            name: "Wedding day", count: 3, orientation: "vertical",
            frontColors: ["#f3eee6", "#fffdf8", "#e8eee8"],
            frontTexts: [[templateText("Together", { size: 27 })], [], [templateText("with love", { size: 18 })]],
            backTexts: [[], [templateText("A beautiful beginning", { size: 20 })], []]
          },
          travel: {
            name: "Postcard from away", count: 4, orientation: "horizontal",
            frontColors: ["#dce8e7", "#f2eadc", "#e5e9d8", "#f4e2d6"],
            frontTexts: [[templateText("Wish you were here", { size: 22 })], [], [], [templateText("Greetings!", { size: 20 })]],
            backTexts: [[], [templateText("The days are sunny and the views are even better.", { size: 15 })], [], []]
          },
          minimal: {
            name: "Simply hello", count: 2, orientation: "horizontal",
            frontColors: ["#f2f0e9", "#e8eee7"],
            frontTexts: [[templateText("Hello", { size: 34, color: "#34473a" })], []],
            backTexts: [[], [templateText("Thinking of you.", { size: 17 })]]
          }
        };
        const preset = presets[$("#templateSelect").value];
        const project = normalizeProject(Object.assign(newProject(preset.name), {
          count: preset.count, orientation: preset.orientation,
          frontColors: preset.frontColors, backColors: [],
          frontTexts: preset.frontTexts, backTexts: preset.backTexts
        }));
        projects.unshift(project);
        activeId = project.id;
        zoom = 1;
        save(); render(); showToast("Template added as a new card.");
      }
      function addTextLayer() {
        const p = current();
        const layers = activeTexts(p)[p.selected];
        const layer = templateText("Your message", { font: "Manrope", size: 22 });
        layers.push(layer);
        p.selectedTextId = layer.id;
        changed();
        const input = $("#textContent");
        if (input) { input.focus(); input.select(); }
      }
      function downloadProject() {
        const blob = new Blob([JSON.stringify({ version: 1, project: current() }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = (current().name.replace(/[^\w-]+/g, "-") || "fold-studio-card") + ".json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("Card project downloaded.");
      }
      function importProjectFile(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onerror = () => showToast("This project file could not be opened.");
        reader.onload = () => {
          try {
            const data = JSON.parse(reader.result);
            const source = data && (data.project || data);
            if (!source || typeof source.name !== "string" || !Number.isFinite(Number(source.width)) || !Number.isFinite(Number(source.height))) {
              throw new Error("The file does not contain a valid Fold Studio card.");
            }
            const project = normalizeProject(source);
            project.id = newProject().id;
            project.name = source.name + " (imported)";
            projects.unshift(project);
            activeId = project.id;
            zoom = 1;
            save(); render(); showToast("Project imported.");
          } catch (error) {
            showToast(error.message || "This project file is invalid.");
            console.error("Could not import card project.", error);
          }
        };
        reader.readAsText(file);
      }
      async function shareProject() {
        if (!remoteStorage) {
          showToast("Run Fold Studio with its Node server to create a share link.");
          return;
        }
        try {
          const response = await fetch("/api/shares", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project: current() })
          });
          if (!response.ok) throw new Error("Server returned " + response.status);
          const data = await response.json();
          const link = new URL(location.href);
          link.search = "";
          link.searchParams.set("share", data.id);
          try {
            await navigator.clipboard.writeText(link.toString());
            showToast("Share link copied to clipboard.");
          } catch {
            window.prompt("Copy this share link:", link.toString());
          }
        } catch (error) {
          showToast("Could not create a share link. Check that the server is running.");
          console.error("Could not create card share link.", error);
        }
      }
      function uploadImage() { els.imageInput.value = ""; els.imageInput.click(); }
      function loadImageFiles(fileList, panelIndex) {
        const files = Array.from(fileList || []).filter((file) => file.type.startsWith("image/"));
        if (!files.length) { showToast("Choose image files such as JPG, PNG or WebP."); return; }
        const p = current();
        const targetIndex = panelIndex == null ? p.selected : panelIndex;
        const available = p.count - targetIndex;
        if (available < 1) { showToast("Select a panel with room for an image."); return; }
        const selectedFiles = files.slice(0, available);
        p.selected = targetIndex;
        const targetImages = activeImages(p);
        els.uploadBtn.classList.add("is-uploading");
        els.previewHint.textContent = "Adding artwork to " + (p.back ? "back" : "front") + " · panel " + (targetIndex + 1) + "…";
        let completed = 0;
        let failed = 0;
        selectedFiles.forEach((file, offset) => {
          const reader = new FileReader();
          const finish = () => {
            completed++;
            if (completed !== selectedFiles.length) return;
            els.uploadBtn.classList.remove("is-uploading");
            changed();
            if (failed < selectedFiles.length) {
              cardRenderer?.pulsePanel(p.back ? "back" : "front", targetIndex);
              els.previewHint.textContent = "Artwork added to " + (p.back ? "back" : "front") + " · panel " + (targetIndex + 1) + ".";
            } else {
              els.previewHint.textContent = "The image could not be added. Try another file.";
            }
            if (failed) showToast(failed + " image" + (failed === 1 ? "" : "s") + " could not be opened.");
            else if (files.length > selectedFiles.length) showToast("Added " + selectedFiles.length + " image(s); there are no more panels in this row.");
            else showToast("Added " + selectedFiles.length + " image" + (selectedFiles.length === 1 ? "" : "s") + " to the card.");
          };
          reader.onerror = () => { failed++; finish(); };
          reader.onload = () => {
            targetImages[targetIndex + offset] = { src: reader.result, fit: "cover", scale: 100, x: 50, y: 50 };
            finish();
          };
          reader.readAsDataURL(file);
        });
      }
      ["dragenter", "dragover"].forEach((eventName) => els.uploadBtn.addEventListener(eventName, (event) => {
        if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        els.uploadBtn.classList.add("drag-over");
      }));
      ["dragleave", "drop"].forEach((eventName) => els.uploadBtn.addEventListener(eventName, (event) => {
        if (eventName === "drop") {
          event.preventDefault();
          if (event.dataTransfer && event.dataTransfer.files.length) loadImageFiles(event.dataTransfer.files);
        }
        els.uploadBtn.classList.remove("drag-over");
      }));
      function exportLayoutPlan() {
        const p = current();
        const paper = { a4: [21, 29.7], letter: [21.59, 27.94], a3: [29.7, 42] };
        const paperSize = paper[$("#paperSize").value] || paper.a4;
        const bleedCm = clamp(Number($("#bleedAmount").value) || 0, 0, 10) / 10;
        const cardWidthCm = p.width * unitFactors[p.unit];
        const cardHeightCm = p.height * unitFactors[p.unit];
        const tileWidthCm = cardWidthCm + bleedCm * 2;
        const tileHeightCm = cardHeightCm + bleedCm * 2;
        const marginCm = 0.5;
        const requestedColumns = parseInt($("#layoutColumns").value, 10) || 0;
        const requestedRows = parseInt($("#layoutRows").value, 10) || 0;
        const usableWidth = paperSize[0] - marginCm * 2;
        const usableHeight = paperSize[1] - marginCm * 2;
        const maxColumns = Math.max(0, Math.floor((usableWidth + 0.001) / tileWidthCm));
        const maxRows = Math.max(0, Math.floor((usableHeight + 0.001) / tileHeightCm));
        const columns = requestedColumns ? Math.min(requestedColumns, maxColumns) : maxColumns;
        const rows = requestedRows ? Math.min(requestedRows, maxRows) : maxRows;
        return {
          size: paperSize, marginCm, bleedCm, tileWidthCm, tileHeightCm, cardWidthCm, cardHeightCm,
          columns, rows, capacity: columns * rows, usableWidthCm: usableWidth, usableHeightCm: usableHeight
        };
      }
      function updateExportEstimate() {
        if (!$("#paperSize") || !$("#copyCount")) return;
        const plan = exportLayoutPlan();
        $("#copiesPerSheet").textContent = plan.capacity ? String(plan.capacity) : "0";
        const copies = clamp(parseInt($("#copyCount").value, 10) || 1, 1, 999);
        const sides = plan.capacity ? Math.ceil(copies / plan.capacity) : 0;
        $("#exportPageEstimate").textContent = plan.capacity
          ? copies + (copies === 1 ? " copy" : " copies") + " → " + (sides * 2) + " PDF pages (" + plan.columns + " × " + plan.rows + " per side, portrait). Auto-fit maximizes cards per page; every page is centered with 5 mm margins. Front and back keep the same card orientation and positions; back image crops are mirrored horizontally."
          : "The card is too large for this paper and bleed setting.";
      }
      ["paperSize", "bleedAmount", "copyCount", "layoutColumns", "layoutRows"].forEach((id) => {
        const input = document.getElementById(id);
        if (input) {
          input.addEventListener("input", updateExportEstimate);
          input.addEventListener("change", updateExportEstimate);
        }
      });
      updateExportEstimate();
      async function exportPdf() {
        const p = current();
        let plan = exportLayoutPlan();
        if (!plan.capacity) { showToast("This card does not fit the selected paper."); return; }
        const imageDimensionsForPrint = new Map();
        let artworkImageBounds;
        try {
          const renderer = await import("./three-renderer");
          artworkImageBounds = renderer.artworkImageBounds;
          const artworks = p.images.concat(p.backImages).filter((image) => image && image.src);
          await Promise.all(artworks.map(async (image) => {
            imageDimensionsForPrint.set(image, await getImageDimensions(image));
          }));
        } catch (error) {
          console.error("Could not prepare card artwork for printing.", error);
          showToast("An image could not be prepared for printing.");
          return;
        }
        if (current() !== p) return;
        plan = exportLayoutPlan();
        if (!plan.capacity) { showToast("This card does not fit the selected paper."); return; }
        const copies = clamp(parseInt($("#copyCount").value, 10) || 1, 1, 999);
        const panelWidthCm = p.orientation === "vertical" ? plan.cardWidthCm / p.count : plan.cardWidthCm;
        const panelHeightCm = p.orientation === "vertical" ? plan.cardHeightCm : plan.cardHeightCm / p.count;
        let pageStyle = $("#printPageStyle");
        if (!pageStyle) { pageStyle = document.createElement("style"); pageStyle.id = "printPageStyle"; document.head.appendChild(pageStyle); }
        pageStyle.textContent = "@page { size: " + plan.size[0] + "cm " + plan.size[1] + "cm; margin: 0; }";
        els.printRoot.innerHTML = "";
        const batches = Math.ceil(copies / plan.capacity);
        const includeMarks = $("#cropMarks").checked;
        const addTile = (layout, sideIsBack, copyIndex, batchCount, layoutRows) => {
          const tile = document.createElement("div");
          tile.className = "print-tile";
          tile.style.width = plan.tileWidthCm + "cm";
          tile.style.height = plan.tileHeightCm + "cm";
          const row = Math.floor(copyIndex / plan.columns);
          const rowCount = Math.min(plan.columns, batchCount - row * plan.columns);
          const column = (plan.columns - rowCount) / 2 + copyIndex % plan.columns;
          const centeredRow = (plan.rows - layoutRows) / 2 + row;
          const columnStep = plan.columns > 1 ? (plan.usableWidthCm - plan.tileWidthCm) / (plan.columns - 1) : 0;
          const rowStep = plan.rows > 1 ? (plan.usableHeightCm - plan.tileHeightCm) / (plan.rows - 1) : 0;
          const left = plan.columns > 1 ? column * columnStep : (plan.usableWidthCm - plan.tileWidthCm) / 2;
          const top = plan.rows > 1 ? centeredRow * rowStep : (plan.usableHeightCm - plan.tileHeightCm) / 2;
          tile.style.left = Math.max(0, left) + "cm";
          tile.style.top = Math.max(0, top) + "cm";
          tile.style.setProperty("--trim-left", plan.bleedCm + "cm");
          tile.style.setProperty("--trim-top", plan.bleedCm + "cm");
          tile.style.setProperty("--trim-width", plan.cardWidthCm + "cm");
          tile.style.setProperty("--trim-height", plan.cardHeightCm + "cm");
          const grid = document.createElement("div");
          grid.className = "print-grid " + p.orientation;
          grid.style.left = plan.bleedCm + "cm";
          grid.style.top = plan.bleedCm + "cm";
          grid.style.width = plan.cardWidthCm + "cm";
          grid.style.height = plan.cardHeightCm + "cm";
          if (p.orientation === "vertical") grid.style.gridTemplateColumns = "repeat(" + p.count + ", minmax(0, 1fr))";
          else grid.style.gridTemplateRows = "repeat(" + p.count + ", minmax(0, 1fr))";
          const images = sideIsBack ? p.backImages : p.images;
          const texts = sideIsBack ? p.backTexts : p.frontTexts;
          const colors = sideIsBack ? p.backColors : p.frontColors;
          const sideCardColor = sideIsBack ? p.backCardColor : p.cardColor;
          for (let i = 0; i < p.count; i++) {
            const panel = document.createElement("div");
            panel.className = "print-panel";
            panel.style.backgroundColor = colors[i] || sideCardColor || "#ebe8de";
            const artwork = images[i];
            if (artwork && artwork.src) {
              const image = document.createElement("img");
              image.src = artwork.src;
              const dimensions = imageDimensionsForPrint.get(artwork);
              const imageX = artwork.x == null ? 50 : artwork.x;
              const printImageX = sideIsBack ? 100 - imageX : imageX;
              const bounds = artworkImageBounds(
                dimensions.width,
                dimensions.height,
                panelWidthCm,
                panelHeightCm,
                artwork.fit,
                artwork.scale,
                printImageX,
                artwork.y,
              );
              const left = artwork.flipX ? panelWidthCm - bounds.left - bounds.width : bounds.left;
              const top = artwork.flipY ? panelHeightCm - bounds.top - bounds.height : bounds.top;
              image.style.left = left + "cm";
              image.style.top = top + "cm";
              image.style.width = bounds.width + "cm";
              image.style.height = bounds.height + "cm";
              image.style.transform = imageFlipTransform(artwork);
              panel.appendChild(image);
            }
            (texts[i] || []).forEach((layer) => {
              const text = document.createElement("div");
              text.className = "print-text";
              text.textContent = layer.text;
              text.style.left = layer.x + "%";
              text.style.top = layer.y + "%";
              text.style.fontFamily = layer.font;
              text.style.fontSize = layer.size + "px";
              text.style.color = layer.color;
              text.style.textAlign = layer.align;
              text.style.transform = "translate(-50%, -50%) rotate(" + layer.rotation + "deg)";
              panel.appendChild(text);
            });
            grid.appendChild(panel);
          }
          tile.appendChild(grid);
          if (includeMarks) {
            const marks = document.createElement("div");
            marks.className = "crop-marks";
            const guide = document.createElement("span");
            guide.className = "trim-guide";
            marks.appendChild(guide);
            ["tl", "tr", "bl", "br"].forEach((corner) => {
              const mark = document.createElement("span");
              mark.className = "crop-corner " + corner;
              mark.innerHTML = "<i></i><b></b>";
              marks.appendChild(mark);
            });
            tile.appendChild(marks);
          }
          layout.appendChild(tile);
        };
        for (let batch = 0; batch < batches; batch++) {
          [false, true].forEach((sideIsBack) => {
            const sheet = document.createElement("section");
            sheet.className = "print-sheet" + (sideIsBack ? " print-back" : "");
            sheet.style.width = plan.size[0] + "cm";
            sheet.style.height = plan.size[1] + "cm";
            const layout = document.createElement("div");
            layout.className = "print-layout";
            const count = Math.min(plan.capacity, copies - batch * plan.capacity);
            const layoutRows = Math.ceil(count / plan.columns);
            layout.style.width = plan.usableWidthCm + "cm";
            layout.style.height = plan.usableHeightCm + "cm";
            for (let i = 0; i < count; i++) addTile(layout, sideIsBack, i, count, layoutRows);
            sheet.appendChild(layout);
            els.printRoot.appendChild(sheet);
          });
        }
        showToast(copies + " copies: " + batches * 2 + " print pages.");
        setTimeout(() => window.print(), 180);
      }
      async function initializeStorage() {
        setSaveStatus("Checking server…", "checking");
        if (location.protocol !== "http:" && location.protocol !== "https:") {
          setSaveStatus("Server required · local only", "error");
          render();
          renderProjectHome();
          return;
        }
        try {
          const response = await fetch("/api/cards", { cache: "no-store" });
          if (!response.ok) throw new Error("Server returned " + response.status);
          const data = await response.json();
          remoteStorage = true;
          lastServerSnapshot = JSON.stringify(data);
          if (Array.isArray(data.projects) && data.projects.length) {
            projects = data.projects.map(normalizeProject);
            activeId = projects[0].id;
          }
          document.querySelector(".library-note").textContent = "Your cards and artwork are saved on this server for easy retrieval.";
          const shareId = new URLSearchParams(location.search).get("share");
          if (shareId) {
            try {
              const shareResponse = await fetch("/api/shares/" + encodeURIComponent(shareId), { cache: "no-store" });
              if (!shareResponse.ok) throw new Error("Shared card was not found.");
              const shared = await shareResponse.json();
              if (!shared.project) throw new Error("Shared card data is invalid.");
              const copy = normalizeProject(shared.project);
              copy.id = newProject().id;
              copy.name = shared.project.name + " (shared copy)";
              projects.unshift(copy);
              activeId = copy.id;
              const cleanUrl = new URL(location.href);
              cleanUrl.searchParams.delete("share");
              window.history.replaceState(null, "", cleanUrl.toString());
            } catch (error) {
              showToast("Could not load this shared card.");
              console.error("Could not load shared card.", error);
            }
          }
          render();
          renderProjectHome();
          save();
          startServerSync();
        } catch (error) {
          setSaveStatus("Server unavailable · local only", "error");
          try {
            const local = JSON.parse(localStorage.getItem("fold-studio-projects") || "null");
            if (local && Array.isArray(local.projects) && local.projects.length) {
              projects = local.projects.map(normalizeProject);
              activeId = projects[0].id;
            }
          } catch (localError) {
            console.warn("Could not restore local card projects.", localError);
          }
          console.warn("Server storage is unavailable.", error);
          render();
          renderProjectHome();
        }
      }

      $("#homeCreateBtn").addEventListener("click", addProject);
      $("#homeCreateBtnSecondary").addEventListener("click", addProject);
      $("#projectSearch").addEventListener("input", renderProjectHome);
      $("#projectSort").addEventListener("change", renderProjectHome);
      $("#homeBtn").addEventListener("click", showProjectHome);
      $("#newCardBtn").addEventListener("click", addProject);
      $("#templateBtn").addEventListener("click", useTemplate);
      $("#addTextBtn").addEventListener("click", addTextLayer);
      $("#undoBtn").addEventListener("click", () => applyHistory("undo"));
      $("#redoBtn").addEventListener("click", () => applyHistory("redo"));
      $("#shareBtn").addEventListener("click", shareProject);
      $("#downloadProjectBtn").addEventListener("click", downloadProject);
      $("#importProjectBtn").addEventListener("click", () => { els.projectInput.value = ""; els.projectInput.click(); });
      els.projectInput.addEventListener("change", () => importProjectFile(els.projectInput.files[0]));
      $("#duplicateBtn").addEventListener("click", () => {
        const copy = JSON.parse(JSON.stringify(current()));
        copy.id = "card-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
        copy.name = current().name + " copy";
        projects.unshift(copy); activeId = copy.id; save(); render(); showToast("Card duplicated.");
      });
      $("#deleteBtn").addEventListener("click", () => {
        if (projects.length === 1) { showToast("Keep at least one card in your projects."); return; }
        projects = projects.filter((p) => p.id !== activeId);
        activeId = projects[0].id; save(); render(); showToast("Card deleted.");
      });
      els.projectName.addEventListener("input", () => {
        current().name = els.projectName.value.trim() || "Untitled card";
        els.crumbName.textContent = current().name;
        renderLibrary(); save("group");
      });
      $("#cardColor").addEventListener("input", () => {
        const p = current();
        if (p.back) p.backCardColor = $("#cardColor").value;
        else p.cardColor = $("#cardColor").value;
        save("group");
        renderPanels(p);
      });
      els.width.addEventListener("change", () => adjustNumber(els.width, "width"));
      els.height.addEventListener("change", () => adjustNumber(els.height, "height"));
      els.unit.addEventListener("change", () => {
        const p = current();
        const ratio = unitFactors[p.unit] / unitFactors[els.unit.value];
        p.width = Math.round(p.width * ratio * 100) / 100;
        p.height = Math.round(p.height * ratio * 100) / 100;
        p.unit = els.unit.value;
        changed();
      });
      els.preset.addEventListener("change", () => {
        const p = current();
        const sizes = {
          a6: [14.8, 10.5, "cm"], a5: [21, 14.8, "cm"], square: [15, 15, "cm"], letter: [11, 8.5, "in"]
        };
        if (sizes[els.preset.value]) {
          [p.width, p.height, p.unit] = sizes[els.preset.value];
          els.width.value = p.width; els.height.value = p.height; els.unit.value = p.unit; changed();
        }
      });
      document.querySelectorAll(".layout-choice").forEach((button) => button.addEventListener("click", () => {
        current().orientation = button.dataset.orientation;
        document.querySelectorAll(".layout-choice").forEach((item) => item.classList.toggle("active", item === button));
        changed();
      }));
      document.querySelectorAll(".side-tab").forEach((button) => button.addEventListener("click", () => setCardSide(button.dataset.side === "back")));
      $("#panelMinus").addEventListener("click", () => setPanelCount(-1));
      $("#panelPlus").addEventListener("click", () => setPanelCount(1));
      $("#foldStyle").addEventListener("change", () => { current().foldStyle = $("#foldStyle").value; changed(); });
      $("#foldBtn").addEventListener("click", () => {
        const p = current();
        p.folded = !p.folded;
        const foldButton = $("#foldBtn");
        $("#foldBtn span").textContent = p.folded ? "Unfold card" : "Fold card";
        foldButton.classList.add("is-animating");
        foldButton.setAttribute("aria-pressed", String(p.folded));
        els.previewHint.textContent = p.folded ? "Folding the panels…" : "Opening the card…";
        clearTimeout(foldHintTimer);
        foldHintTimer = setTimeout(() => {
          foldButton.classList.remove("is-animating");
          els.previewHint.textContent = p.folded
            ? "Folded view. Both sides remain available to select."
            : "Open view. Click a panel to add or change artwork.";
        }, 850);
        renderPanels(p);
        save();
      });
      $("#flipBtn").addEventListener("click", () => setCardSide(!current().back));
      $("#zoomIn").addEventListener("click", () => { zoom = clamp(zoom + .1, .7, 1.5); render(); });
      $("#zoomOut").addEventListener("click", () => { zoom = clamp(zoom - .1, .7, 1.5); render(); });
      $("#resetView").addEventListener("click", () => {
        zoom = 1;
        current().back = false;
        current().folded = false;
        $("#foldBtn").classList.remove("is-animating");
        $("#foldBtn").setAttribute("aria-pressed", "false");
        els.previewHint.textContent = "Open view. Click a panel to add or change artwork.";
        clearTimeout(foldHintTimer);
        render();
        save(false);
      });
      $("#uploadBtn").addEventListener("click", uploadImage);
      $("#replaceBtn").addEventListener("click", uploadImage);
      els.imageInput.addEventListener("change", () => {
        loadImageFiles(els.imageInput.files);
        els.imageInput.value = "";
      });
      $("#removeImageBtn").addEventListener("click", () => { activeImages(current())[current().selected] = null; changed(); });
      els.imageScale.addEventListener("input", () => {
        const p = current(); const image = activeImages(p)[p.selected]; if (!image) return;
        image.scale = Number(els.imageScale.value);
        autoPanScales.delete(image);
        image.x = Number(els.imageX.value); image.y = Number(els.imageY.value);
        save("group"); renderPanels(p); syncImageControls(p);
      });
      els.imageX.addEventListener("input", () => updateImagePosition("x"));
      els.imageY.addEventListener("input", () => updateImagePosition("y"));
      document.querySelectorAll("#fitControl button").forEach((button) => button.addEventListener("click", () => {
        const image = activeImages(current())[current().selected]; if (!image) return;
        image.fit = button.dataset.fit; save(); render();
      }));
      $("#flipImageHorizontal").addEventListener("click", () => {
        const image = activeImages(current())[current().selected]; if (!image) return;
        image.flipX = !image.flipX; save(); renderPanels(current());
      });
      $("#flipImageVertical").addEventListener("click", () => {
        const image = activeImages(current())[current().selected]; if (!image) return;
        image.flipY = !image.flipY; save(); renderPanels(current());
      });
      document.querySelectorAll("[data-mobile-view]").forEach((button) => button.addEventListener("click", () => {
        const view = button.dataset.mobileView;
        document.body.classList.remove("mobile-cards", "mobile-preview", "mobile-edit");
        document.body.classList.add("mobile-" + view);
        document.querySelectorAll("[data-mobile-view]").forEach((item) => item.classList.toggle("active", item === button));
      }));
      $("#exportBtn").addEventListener("click", exportPdf);
      window.addEventListener("afterprint", () => { els.printRoot.innerHTML = ""; });
      document.addEventListener("keydown", (event) => {
        if (!(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key === "s") { event.preventDefault(); save(); showToast("Your card is saved."); return; }
        const editing = event.target.matches("input, textarea, select") || event.target.isContentEditable;
        if (editing) return;
        if (key === "z" && event.shiftKey) { event.preventDefault(); applyHistory("redo"); }
        else if (key === "z") { event.preventDefault(); applyHistory("undo"); }
        else if (key === "y") { event.preventDefault(); applyHistory("redo"); }
      });
      if ("serviceWorker" in navigator && (location.protocol === "http:" || location.protocol === "https:")) {
        navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("Could not register service worker.", error));
      }
      initializeStorage();
      return () => {
        disposed = true;
        clearInterval(serverSyncTimer);
        clearTimeout(remoteSaveTimer);
        clearTimeout(foldHintTimer);
        cardRenderer?.dispose();
      };
}
