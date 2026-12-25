import * as THREE from "three";

interface ArtworkImage {
  src: string;
  fit?: "cover" | "contain";
  scale?: number;
  x?: number;
  y?: number;
  flipX?: boolean;
  flipY?: boolean;
}

interface TextLayer {
  id: string;
  text: string;
  x: number;
  y: number;
  font: string;
  size: number;
  color: string;
  align: CanvasTextAlign;
  rotation: number;
}

interface CardProject {
  count: number;
  orientation: "vertical" | "horizontal";
  folded?: boolean;
  foldStyle?: "accordion" | "roll" | "half";
  directions?: string[];
  back?: boolean;
  images: Array<ArtworkImage | null>;
  backImages: Array<ArtworkImage | null>;
  frontTexts: TextLayer[][];
  backTexts: TextLayer[][];
  frontColors: string[];
  backColors: string[];
  cardColor: string;
  backCardColor: string;
  width: number;
  height: number;
  unit: "cm" | "mm" | "in" | "px";
  rotationX?: number;
  rotationY?: number;
  selected: number;
  selectedTextId?: string | null;
}

interface TextHitArea {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
}

interface PanelView {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.Material[]>;
  selectionOutline: THREE.LineLoop;
  side: CardSide;
  edgeMaterials: THREE.MeshPhysicalMaterial[];
  frontCanvas: HTMLCanvasElement;
  backCanvas: HTMLCanvasElement;
  frontTexture: THREE.CanvasTexture;
  backTexture: THREE.CanvasTexture;
  frontTextAreas: Map<string, TextHitArea>;
  backTextAreas: Map<string, TextHitArea>;
  panelWidth: number;
  panelHeight: number;
}

type DragState =
  | { mode: "image"; side: CardSide; index: number; uvX: number; uvY: number; x: number; y: number }
  | { mode: "text"; side: CardSide; index: number; uvX: number; uvY: number; x: number; y: number; layer: TextLayer };

type CardSide = "front" | "back";

interface RendererOptions {
  container: HTMLElement;
  getImages(project: CardProject): Array<ArtworkImage | null>;
  getTexts(project: CardProject): TextLayer[][];
  clamp(value: number, min: number, max: number): number;
  onTextPositionChange(layer: TextLayer): void;
  onTextSelection(project: CardProject, layer: TextLayer): void;
  onImagePositionChange(project: CardProject, index: number): void;
  onPanelSelection(project: CardProject, index: number, side: CardSide): void;
  onImageDrop(files: FileList, index: number): void;
  save(): void;
}

const centimetersPerUnit = { cm: 1, mm: 0.1, in: 2.54, px: 2.54 / 96 };
const metersPerInch = 0.0254;
const paperThickness = 0.00075;
const textureLongEdge = 1536;
const textTextureFontScale = 96;

function toMeters(value: number, unit: CardProject["unit"]): number {
  return value * centimetersPerUnit[unit] * 0.01;
}

function textureSize(width: number, height: number): [number, number] {
  const scale = textureLongEdge / Math.max(width, height);
  return [
    Math.max(256, Math.round(width * scale)),
    Math.max(256, Math.round(height * scale)),
  ];
}

function darken(color: string): THREE.Color {
  return new THREE.Color(color).multiplyScalar(0.78);
}

function drawArtworkImage(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  image: ArtworkImage,
  source: HTMLImageElement,
): void {
  const sourceWidth = source.naturalWidth;
  const sourceHeight = source.naturalHeight;
  if (!sourceWidth || !sourceHeight) return;

  let drawWidth: number;
  let drawHeight: number;
  let drawX: number;
  let drawY: number;
  const scale = Math.max(1, image.scale || 100) / 100;

  if (image.fit === "contain") {
    const fit = Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight);
    drawWidth = sourceWidth * fit * scale;
    drawHeight = sourceHeight * fit * scale;
    drawX = (canvas.width - drawWidth) * ((image.x ?? 50) / 100);
    drawY = (canvas.height - drawHeight) * ((image.y ?? 50) / 100);
  } else {
    const cropAspect = canvas.width / canvas.height;
    let cropWidth = sourceWidth;
    let cropHeight = sourceHeight;
    if (sourceWidth / sourceHeight > cropAspect) cropWidth = sourceHeight * cropAspect;
    else cropHeight = sourceWidth / cropAspect;
    cropWidth /= scale;
    cropHeight /= scale;
    const sourceX = (sourceWidth - cropWidth) * ((image.x ?? 50) / 100);
    const sourceY = (sourceHeight - cropHeight) * ((image.y ?? 50) / 100);
    context.save();
    context.translate(canvas.width / 2, canvas.height / 2);
    context.scale(image.flipX ? -1 : 1, image.flipY ? -1 : 1);
    context.drawImage(
      source,
      sourceX,
      sourceY,
      cropWidth,
      cropHeight,
      -canvas.width / 2,
      -canvas.height / 2,
      canvas.width,
      canvas.height,
    );
    context.restore();
    return;
  }

  context.save();
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale(image.flipX ? -1 : 1, image.flipY ? -1 : 1);
  context.drawImage(
    source,
    drawX - canvas.width / 2,
    drawY - canvas.height / 2,
    drawWidth,
    drawHeight,
  );
  context.restore();
}

function wrapText(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/);
    let line = "";
    for (const word of words) {
      const next = line ? line + " " + word : word;
      if (line && context.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawTextLayers(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  panelWidth: number,
  layers: TextLayer[],
  areas: Map<string, TextHitArea>,
): void {
  areas.clear();
  for (const layer of layers) {
    const fontSize = Math.max(
      8,
      layer.size * canvas.width / (panelWidth / metersPerInch) / textTextureFontScale,
    );
    context.font = fontSize + "px " + JSON.stringify(layer.font || "Manrope");
    context.textAlign = layer.align || "center";
    context.textBaseline = "middle";
    context.fillStyle = layer.color || "#29372d";

    const maxWidth = canvas.width * 0.9;
    const lines = wrapText(context, layer.text || "Text", maxWidth);
    const lineHeight = fontSize * 1.15;
    const centerX = canvas.width * ((layer.x ?? 50) / 100);
    const centerY = canvas.height * ((layer.y ?? 50) / 100);
    const top = centerY - (lines.length * lineHeight) / 2;
    const width = Math.min(maxWidth, Math.max(...lines.map((line) => context.measureText(line).width), 1));

    const alignOffset = layer.align === "left" ? -width / 2 : layer.align === "right" ? width / 2 : 0;
    context.save();
    context.translate(centerX, centerY);
    context.rotate(((layer.rotation || 0) * Math.PI) / 180);
    lines.forEach((line, index) => {
      context.fillText(line, alignOffset, top + index * lineHeight - centerY, maxWidth);
    });
    context.restore();

    areas.set(layer.id, {
      centerX,
      centerY,
      width,
      height: lines.length * lineHeight,
      rotation: ((layer.rotation || 0) * Math.PI) / 180,
    });
  }
}

function containsText(area: TextHitArea, x: number, y: number): boolean {
  const dx = x - area.centerX;
  const dy = y - area.centerY;
  const cos = Math.cos(-area.rotation);
  const sin = Math.sin(-area.rotation);
  const localX = dx * cos - dy * sin;
  const localY = dx * sin + dy * cos;
  return Math.abs(localX) <= area.width / 2 + 8 && Math.abs(localY) <= area.height / 2 + 8;
}

export function createThreeCardRenderer(options: RendererOptions) {
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.domElement.className = "three-card-canvas";
  renderer.domElement.setAttribute("aria-label", "Interactive 3D card preview");
  renderer.domElement.setAttribute("role", "img");
  options.container.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.001, 50);
  const cardRoot = new THREE.Group();
  const frontRoot = new THREE.Group();
  const backRoot = new THREE.Group();
  cardRoot.add(frontRoot, backRoot);
  scene.add(cardRoot);

  scene.add(new THREE.HemisphereLight(0xfff9ec, 0x777c76, 1.35));
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));

  const keyLight = new THREE.DirectionalLight(0xfff3de, 3.2);
  keyLight.position.set(-2.2, 3.8, 4.2);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.left = -3;
  keyLight.shadow.camera.right = 3;
  keyLight.shadow.camera.top = 3;
  keyLight.shadow.camera.bottom = -3;
  keyLight.shadow.bias = -0.0003;
  keyLight.shadow.radius = 4;
  keyLight.shadow.blurSamples = 8;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xe6efff, 1.0);
  fillLight.position.set(3, 1.5, 2.5);
  scene.add(fillLight);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const panelViews: Record<CardSide, PanelView[]> = { front: [], back: [] };
  const imageCache = new Map<string, HTMLImageElement>();
  let currentProject: CardProject | null = null;
  let structureKey = "";
  let drag: DragState | null = null;
  let zoom = 1;
  let panelWidth = 0;
  let panelHeight = 0;
  let foldAmount = 0;
  let targetFoldAmount = 0;
  let foldAnimationFrame = 0;
  let highlightAnimationFrame = 0;
  let highlightedPanel: { side: CardSide; index: number; startedAt: number } | null = null;
  const foldHinges: Array<{ group: THREE.Group; axis: "x" | "y"; direction: number; angle: number }> = [];

  function setView(project: CardProject, nextZoom = zoom): void {
    zoom = nextZoom;
    cardRoot.rotation.set(0, 0, 0);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }

  function drawPanel(project: CardProject, index: number, side: CardSide): void {
    const panel = panelViews[side][index];
    if (!panel) return;
    const frontIsBack = side === "back";
    const frontImages = frontIsBack ? project.backImages : project.images;
    const backImages = frontIsBack ? project.images : project.backImages;
    const frontTexts = frontIsBack ? project.backTexts : project.frontTexts;
    const backTexts = frontIsBack ? project.frontTexts : project.backTexts;
    const frontColors = frontIsBack ? project.backColors : project.frontColors;
    const backColors = frontIsBack ? project.frontColors : project.backColors;
    const frontColor = frontColors[index] || (frontIsBack ? project.backCardColor : project.cardColor) || "#ebe8de";
    const backColor = backColors[index] || (frontIsBack ? project.cardColor : project.backCardColor) || "#ebe8de";
    const frontContext = panel.frontCanvas.getContext("2d");
    const backContext = panel.backCanvas.getContext("2d");
    if (!frontContext || !backContext) return;

    const drawSide = (
      context: CanvasRenderingContext2D,
      canvas: HTMLCanvasElement,
      image: ArtworkImage | null,
      color: string,
      texts: TextLayer[],
      textAreas: Map<string, TextHitArea>,
    ) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      if (image?.src) {
        let source = imageCache.get(image.src);
        if (!source) {
          source = new Image();
          imageCache.set(image.src, source);
          source.onload = () => {
            const loadedProject = currentProject;
            if (loadedProject) {
              for (const previewSide of ["front", "back"] as const) {
                panelViews[previewSide].forEach((_, panelIndex) => {
                  drawPanel(loadedProject, panelIndex, previewSide);
                });
              }
              renderFrame();
            }
          };
          source.src = image.src;
        }
        if (source.complete && source.naturalWidth) {
          drawArtworkImage(context, canvas, image, source);
        }
      }
      drawTextLayers(context, canvas, panel.panelWidth, texts, textAreas);
    };

    drawSide(
      frontContext,
      panel.frontCanvas,
      frontImages[index],
      frontColor,
      frontTexts[index] || [],
      panel.frontTextAreas,
    );
    drawSide(
      backContext,
      panel.backCanvas,
      backImages[index],
      backColor,
      backTexts[index] || [],
      panel.backTextAreas,
    );
    panel.frontTexture.needsUpdate = true;
    panel.backTexture.needsUpdate = true;
    for (const material of panel.edgeMaterials) {
      material.color.copy(darken(frontColor));
    }
  }

  function clearPanels(): void {
    for (const side of ["front", "back"] as const) {
      for (const panel of panelViews[side]) {
        panel.mesh.geometry.dispose();
        panel.mesh.material.forEach((material) => material.dispose());
        panel.frontTexture.dispose();
        panel.backTexture.dispose();
        panel.selectionOutline.geometry.dispose();
        (panel.selectionOutline.material as THREE.Material).dispose();
      }
      panelViews[side].length = 0;
    }
    frontRoot.clear();
    backRoot.clear();
    foldHinges.length = 0;
  }

  function makePanel(project: CardProject, index: number, side: CardSide): PanelView {
    const width = project.orientation === "vertical" ? panelWidth : toMeters(project.width, project.unit);
    const height = project.orientation === "vertical" ? toMeters(project.height, project.unit) : panelHeight;
    const [canvasWidth, canvasHeight] = textureSize(width, height);
    const frontCanvas = document.createElement("canvas");
    const backCanvas = document.createElement("canvas");
    frontCanvas.width = backCanvas.width = canvasWidth;
    frontCanvas.height = backCanvas.height = canvasHeight;
    const frontTexture = new THREE.CanvasTexture(frontCanvas);
    const backTexture = new THREE.CanvasTexture(backCanvas);
    frontTexture.colorSpace = backTexture.colorSpace = THREE.SRGBColorSpace;
    frontTexture.anisotropy = backTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const edgeColor = darken(side === "front" ? project.cardColor : project.backCardColor);
    const edges = () => new THREE.MeshPhysicalMaterial({
      color: edgeColor,
      roughness: 0.86,
      metalness: 0,
      clearcoat: 0.04,
      clearcoatRoughness: 0.9,
    });
    const face = (map: THREE.CanvasTexture) => new THREE.MeshBasicMaterial({
      map,
      toneMapped: false,
    });
    const edgeMaterials = [edges(), edges(), edges(), edges()];
    const materials: THREE.Material[] = [
      ...edgeMaterials,
      face(frontTexture),
      face(backTexture),
    ];
    const geometry = new THREE.BoxGeometry(width, height, paperThickness);
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.panelIndex = index;
    mesh.userData.side = side;
    const outlineGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-width / 2, -height / 2, paperThickness / 2 + 0.0001),
      new THREE.Vector3(width / 2, -height / 2, paperThickness / 2 + 0.0001),
      new THREE.Vector3(width / 2, height / 2, paperThickness / 2 + 0.0001),
      new THREE.Vector3(-width / 2, height / 2, paperThickness / 2 + 0.0001),
    ]);
    const selectionOutline = new THREE.LineLoop(
      outlineGeometry,
      new THREE.LineBasicMaterial({
        color: 0x277349,
        transparent: true,
        opacity: 0.12,
        depthTest: true,
      }),
    );
    selectionOutline.renderOrder = 5;
    mesh.add(selectionOutline);
    const frontTextAreas = new Map<string, TextHitArea>();
    const backTextAreas = new Map<string, TextHitArea>();
    const view = {
      mesh,
      selectionOutline,
      side,
      edgeMaterials,
      frontCanvas,
      backCanvas,
      frontTexture,
      backTexture,
      frontTextAreas,
      backTextAreas,
      panelWidth: width,
      panelHeight: height,
    };
    return view;
  }

  function rebuildPanels(project: CardProject): void {
    clearPanels();
    const width = toMeters(project.width, project.unit);
    const height = toMeters(project.height, project.unit);
    panelWidth = project.orientation === "vertical" ? width / project.count : width;
    panelHeight = project.orientation === "vertical" ? height : height / project.count;
    const axisX = project.orientation === "vertical" ? 1 : 0;
    const axisY = project.orientation === "horizontal" ? -1 : 0;
    const sideGap = width * 0.24;
    const sideCenterOffset = width / 2 + sideGap / 2;

    for (const [side, root] of [["front", frontRoot], ["back", backRoot]] as const) {
      const centerX = side === "front" ? -sideCenterOffset : sideCenterOffset;
      root.position.set(
        project.orientation === "vertical" ? centerX - width / 2 : centerX,
        project.orientation === "horizontal" ? height / 2 : 0,
        0,
      );
      let hinge: THREE.Group = root;

      for (let index = 0; index < project.count; index++) {
        if (index > 0) {
          const nextHinge = new THREE.Group();
          nextHinge.position.set(axisX * panelWidth, axisY * panelHeight, 0);
          const direction = project.directions?.[index - 1] === "left" ? -1 : 1;
          const foldAngle = project.foldStyle === "half" ? Math.PI : project.foldStyle === "roll" ? 2.35 : 2.12;
          foldHinges.push({
            group: nextHinge,
            axis: project.orientation === "vertical" ? "y" : "x",
            direction,
            angle: foldAngle,
          });
          hinge.add(nextHinge);
          hinge = nextHinge;
        }

        const panel = makePanel(project, index, side);
        panel.mesh.position.set(axisX * panelWidth / 2, axisY * panelHeight / 2, 0);
        hinge.add(panel.mesh);
        panelViews[side].push(panel);
        drawPanel(project, index, side);
      }
    }

    updateFoldHinges();
    updatePanelSelection(project);
  }

  function fitCamera(project: CardProject): void {
    const width = toMeters(project.width, project.unit);
    const height = toMeters(project.height, project.unit);
    const sideGap = width * 0.24;
    const aspect = Math.max(1, renderer.domElement.clientWidth) / Math.max(1, renderer.domElement.clientHeight);
    const viewHeight = Math.max(height * 1.3, ((width * 2 + sideGap) / aspect) * 1.18);
    camera.left = (-viewHeight * aspect) / 2;
    camera.right = (viewHeight * aspect) / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.near = 0.001;
    camera.far = 50;
    camera.updateProjectionMatrix();
  }

  function updatePanelSelection(project: CardProject): void {
    const side: CardSide = project.back ? "back" : "front";
    for (const panelSide of ["front", "back"] as const) {
      for (const [index, panel] of panelViews[panelSide].entries()) {
        const material = panel.selectionOutline.material as THREE.LineBasicMaterial;
        const selected = panelSide === side && index === project.selected;
        material.color.set(selected ? 0x277349 : 0x7e8d82);
        material.opacity = selected ? 0.95 : 0.42;
      }
    }
  }

  function pulsePanel(side: CardSide, index: number): void {
    highlightedPanel = { side, index, startedAt: performance.now() };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      highlightedPanel = null;
      if (currentProject) updatePanelSelection(currentProject);
      renderFrame();
      return;
    }
    if (highlightAnimationFrame) return;
    const animateHighlight = (now: number) => {
      if (!highlightedPanel) {
        highlightAnimationFrame = 0;
        renderFrame();
        return;
      }
      const elapsed = now - highlightedPanel.startedAt;
      const panel = panelViews[highlightedPanel.side][highlightedPanel.index];
      if (panel) {
        const material = panel.selectionOutline.material as THREE.LineBasicMaterial;
        material.opacity = 0.38 + Math.sin(Math.min(elapsed / 650, 1) * Math.PI) * 0.58;
      }
      renderFrame();
      if (elapsed >= 650) {
        highlightedPanel = null;
        if (currentProject) updatePanelSelection(currentProject);
        highlightAnimationFrame = 0;
        renderFrame();
      } else {
        highlightAnimationFrame = requestAnimationFrame(animateHighlight);
      }
    };
    highlightAnimationFrame = requestAnimationFrame(animateHighlight);
  }

  function updateFoldHinges(): void {
    for (const hinge of foldHinges) {
      const angle = hinge.direction * hinge.angle * foldAmount;
      hinge.group.rotation[hinge.axis] = angle;
    }
  }

  function animateFold(): void {
    const difference = targetFoldAmount - foldAmount;
    if (Math.abs(difference) < 0.008) {
      foldAmount = targetFoldAmount;
      foldAnimationFrame = 0;
      updateFoldHinges();
      renderFrame();
      return;
    }
    foldAmount += difference * 0.16;
    updateFoldHinges();
    renderFrame();
    foldAnimationFrame = requestAnimationFrame(animateFold);
  }

  function setFoldState(folded: boolean): void {
    targetFoldAmount = folded ? 1 : 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      foldAmount = targetFoldAmount;
      if (foldAnimationFrame) cancelAnimationFrame(foldAnimationFrame);
      foldAnimationFrame = 0;
      updateFoldHinges();
      renderFrame();
      return;
    }
    if (!foldAnimationFrame) foldAnimationFrame = requestAnimationFrame(animateFold);
  }

  function renderFrame(): void {
    renderer.render(scene, camera);
  }

  function render(project: CardProject, nextZoom = zoom): void {
    currentProject = project;
    setFoldState(Boolean(project.folded));
    const nextStructureKey = [
      project.orientation,
      project.count,
      project.width,
      project.height,
      project.unit,
      project.foldStyle || "",
      (project.directions || []).join(","),
    ].join(":");
    if (nextStructureKey !== structureKey) {
      structureKey = nextStructureKey;
      rebuildPanels(project);
    } else {
      project.images.forEach((_, index) => {
        drawPanel(project, index, "front");
        drawPanel(project, index, "back");
      });
    }
    fitCamera(project);
    setView(project, nextZoom);
    updatePanelSelection(project);
    renderFrame();
  }

  function resize(): void {
    const width = Math.max(1, options.container.clientWidth);
    const height = Math.max(1, options.container.clientHeight);
    renderer.setSize(width, height, false);
    if (currentProject) render(currentProject);
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(options.container);
  resize();

  function hitCard(event: PointerEvent | DragEvent): THREE.Intersection<THREE.Object3D> | null {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height || !panelViews.front.length) return null;
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const meshes = [...panelViews.front, ...panelViews.back].map((panel) => panel.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    return hits.find((hit) => hit.face?.materialIndex === 4 || hit.face?.materialIndex === 5) || null;
  }

  function sideAtHit(hit: THREE.Intersection<THREE.Object3D>): CardSide {
    const meshSide = hit.object.userData.side as CardSide;
    return hit.face?.materialIndex === 5
      ? meshSide === "front" ? "back" : "front"
      : meshSide;
  }

  function canvasPoint(hit: THREE.Intersection<THREE.Object3D>, index: number): [number, number] {
    const meshSide = hit.object.userData.side as CardSide;
    const panel = panelViews[meshSide][index];
    if (!panel || !hit.uv) return [0, 0];
    const canvas = hit.face?.materialIndex === 5 ? panel.backCanvas : panel.frontCanvas;
    return [hit.uv.x * canvas.width, (1 - hit.uv.y) * canvas.height];
  }

  function selectedTextAt(hit: THREE.Intersection<THREE.Object3D>, index: number, x: number, y: number): TextLayer | null {
    if (!currentProject) return null;
    const meshSide = hit.object.userData.side as CardSide;
    const panel = panelViews[meshSide][index];
    const areas = hit.face?.materialIndex === 5 ? panel?.backTextAreas : panel?.frontTextAreas;
    const side = sideAtHit(hit);
    const textPanels = side === "back" ? currentProject.backTexts : currentProject.frontTexts;
    const layers = textPanels[index] || [];
    if (!areas) return null;
    for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex--) {
      const layer = layers[layerIndex];
      const area = areas.get(layer.id);
      if (area && containsText(area, x, y)) return layer;
    }
    return null;
  }

  function pointerDown(event: PointerEvent): void {
    if (!currentProject || event.button !== 0) return;
    renderer.domElement.setPointerCapture(event.pointerId);
    const project = currentProject;
    const hit = hitCard(event);
    if (!hit) return;

    const index = hit.object.userData.panelIndex as number;
    const side = sideAtHit(hit);
    if (project.selected !== index || (project.back ? "back" : "front") !== side) {
      options.onPanelSelection(project, index, side);
    }
    pulsePanel(side, index);
    const [canvasX, canvasY] = canvasPoint(hit, index);
    const text = event.shiftKey ? null : selectedTextAt(hit, index, canvasX, canvasY);
    if (text) {
      if (project.selectedTextId !== text.id) options.onTextSelection(project, text);
      drag = {
        mode: "text",
        side,
        index,
        uvX: hit.uv?.x ?? 0,
        uvY: hit.uv?.y ?? 0,
        x: text.x,
        y: text.y,
        layer: text,
      };
      renderer.domElement.style.cursor = "grabbing";
      return;
    }

    const image = options.getImages(project)[index];
    if (image && !event.shiftKey) {
      drag = {
        mode: "image",
        side,
        index,
        uvX: hit.uv?.x ?? 0,
        uvY: hit.uv?.y ?? 0,
        x: image.x ?? 50,
        y: image.y ?? 50,
      };
      renderer.domElement.style.cursor = "grabbing";
      return;
    }
    renderer.domElement.style.cursor = "pointer";
  }

  function pointerMove(event: PointerEvent): void {
    if (!currentProject || !drag) return;
    const project = currentProject;
    const hit = hitCard(event);
    if (!hit || hit.object.userData.panelIndex !== drag.index || sideAtHit(hit) !== drag.side || !hit.uv) return;
    const meshSide = hit.object.userData.side as CardSide;
    const panel = panelViews[meshSide][drag.index];
    if (!panel) return;
    const canvas = hit.face?.materialIndex === 5 ? panel.backCanvas : panel.frontCanvas;
    const [canvasX, canvasY] = canvasPoint(hit, drag.index);
    if (drag.mode === "image") {
      const images = drag.side === "back" ? project.backImages : project.images;
      const image = images[drag.index];
      if (!image) return;
      image.x = options.clamp(drag.x - ((canvasX - drag.uvX * canvas.width) / canvas.width) * 100, 0, 100);
      image.y = options.clamp(drag.y - ((canvasY - (1 - drag.uvY) * canvas.height) / canvas.height) * 100, 0, 100);
      drawPanel(project, drag.index, drag.side);
      options.onImagePositionChange(project, drag.index);
    } else {
      drag.layer.x = options.clamp((canvasX / canvas.width) * 100, 0, 100);
      drag.layer.y = options.clamp((canvasY / canvas.height) * 100, 0, 100);
      drawPanel(project, drag.index, drag.side);
      options.onTextPositionChange(drag.layer);
    }
    renderFrame();
  }

  function pointerUp(): void {
    if (!drag || !currentProject) return;
    options.save();
    drag = null;
    renderer.domElement.style.cursor = "pointer";
  }

  function dragOver(event: DragEvent): void {
    if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  }

  function dropFiles(event: DragEvent): void {
    if (!event.dataTransfer?.files.length || !currentProject) return;
    event.preventDefault();
    const hit = hitCard(event);
    const index = hit ? hit.object.userData.panelIndex as number : currentProject.selected;
    if (hit) options.onPanelSelection(currentProject, index, sideAtHit(hit));
    options.onImageDrop(event.dataTransfer.files, index);
  }

  renderer.domElement.style.cursor = "pointer";
  renderer.domElement.addEventListener("pointerdown", pointerDown);
  renderer.domElement.addEventListener("pointermove", pointerMove);
  renderer.domElement.addEventListener("pointerup", pointerUp);
  renderer.domElement.addEventListener("pointercancel", pointerUp);
  renderer.domElement.addEventListener("dragover", dragOver);
  renderer.domElement.addEventListener("drop", dropFiles);

  return {
    render,
    pulsePanel,
    dispose() {
      resizeObserver.disconnect();
      if (foldAnimationFrame) cancelAnimationFrame(foldAnimationFrame);
      if (highlightAnimationFrame) cancelAnimationFrame(highlightAnimationFrame);
      renderer.domElement.removeEventListener("pointerdown", pointerDown);
      renderer.domElement.removeEventListener("pointermove", pointerMove);
      renderer.domElement.removeEventListener("pointerup", pointerUp);
      renderer.domElement.removeEventListener("pointercancel", pointerUp);
      renderer.domElement.removeEventListener("dragover", dragOver);
      renderer.domElement.removeEventListener("drop", dropFiles);
      clearPanels();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
