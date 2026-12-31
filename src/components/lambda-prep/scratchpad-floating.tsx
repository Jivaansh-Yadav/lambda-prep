import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignJustify,
  ChevronsRight,
  Eraser,
  Feather,
  Grid3X3,
  GripHorizontal,
  Palette,
  PenTool,
  Redo2,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { ColorWheelPicker } from '@/components/lambda-prep/color-wheel-picker';
import { INK_COLORS } from '@/lib/pdf-viewer';
import { clampOffsetToViewport } from '@/lib/resource-display';
import {
  clampFloatingPosition,
  clampFloatingResize,
  clampFloatingSize,
  fitFloatingRectToViewport,
} from '@/lib/floating-bounds';
import { playSweepSound } from '@/lib/ui-sounds';

type BoardBg = 'blank' | 'grid' | 'ruled';
type ScratchTool = 'pen' | 'eraser';
type WidthPreset = 'fine' | 'medium' | 'thick';

interface WorldPoint {
  x: number;
  y: number;
  w: number;
}

interface ScratchStroke {
  id: string;
  color: string;
  size: number;
  taper: boolean;
  points: WorldPoint[];
}

interface Camera {
  panX: number;
  panY: number;
  zoom: number;
}

const BG_CYCLE: readonly BoardBg[] = ['blank', 'grid', 'ruled'];
const QUICK_COLORS = INK_COLORS.slice(0, 3);
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

/** Communal width thresholds shared across Pen AND Eraser */
const WIDTH_PRESETS: ReadonlyArray<{
  id: WidthPreset;
  label: string;
  pen: number;
  eraser: number;
  dot: number;
}> = [
  { id: 'fine', label: 'Fine', pen: 2, eraser: 18, dot: 6 },
  { id: 'medium', label: 'Medium', pen: 4.5, eraser: 38, dot: 10 },
  { id: 'thick', label: 'Thick', pen: 9.5, eraser: 72, dot: 15 },
];

interface FloatingScratchpadProps {
  open: boolean;
  onClose: () => void;
  /** Maintained for prop compatibility with PdfReader. */
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function eraseStrokesAtWorldPoint(
  strokes: ScratchStroke[],
  wx: number,
  wy: number,
  radius: number,
): { changed: boolean; next: ScratchStroke[] } {
  let changed = false;
  const next: ScratchStroke[] = [];

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;
    const hitTol = radius + stroke.size * 0.5;

    // Fast bounding-box check
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (wx < minX - hitTol || wx > maxX + hitTol || wy < minY - hitTol || wy > maxY + hitTol) {
      next.push(stroke);
      continue;
    }

    if (pts.length === 1) {
      if (Math.hypot(wx - pts[0]!.x, wy - pts[0]!.y) <= hitTol) {
        changed = true;
        continue;
      }
      next.push(stroke);
      continue;
    }

    // Split stroke around erased points so partial erasing feels crisp
    let hitAny = false;
    let currentRun: WorldPoint[] = [];
    const fragments: WorldPoint[][] = [];

    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i]!;
      const prev = i > 0 ? pts[i - 1]! : null;
      const pointHit = Math.hypot(wx - p.x, wy - p.y) <= hitTol;
      const segHit = prev ? distToSegment(wx, wy, prev.x, prev.y, p.x, p.y) <= hitTol : false;
      if (pointHit || segHit) {
        hitAny = true;
        if (currentRun.length > 0) {
          fragments.push(currentRun);
          currentRun = [];
        }
      } else {
        currentRun.push(p);
      }
    }
    if (currentRun.length > 0) fragments.push(currentRun);

    if (!hitAny) {
      next.push(stroke);
      continue;
    }
    changed = true;
    for (let f = 0; f < fragments.length; f += 1) {
      const frag = fragments[f]!;
      if (frag.length === 0) continue;
      next.push({
        ...stroke,
        id: f === 0 ? stroke.id : `${stroke.id}-${Math.random().toString(36).slice(2, 7)}`,
        points: frag,
      });
    }
  }

  return { changed, next };
}

function drawStrokeOnCtx(ctx: CanvasRenderingContext2D, stroke: ScratchStroke) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;

  if (pts.length === 1) {
    const p = pts[0]!;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.8, (stroke.size * (stroke.taper ? p.w : 1)) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (!stroke.taper) {
    ctx.lineWidth = stroke.size;
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length - 1; i += 1) {
      const midX = (pts[i]!.x + pts[i + 1]!.x) / 2;
      const midY = (pts[i]!.y + pts[i + 1]!.y) / 2;
      ctx.quadraticCurveTo(pts[i]!.x, pts[i]!.y, midX, midY);
    }
    const last = pts[pts.length - 1]!;
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    ctx.lineWidth = Math.max(1, stroke.size * cur.w);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(cur.x, cur.y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draggable & resizable infinite-canvas floating scratchpad.
 * - True world-space vector strokes: resizing grows ONLY the viewport, never scaling ink.
 * - Infinite pan & zoom: two-finger touch pan/pinch zoom, middle-click drag pan, Ctrl/Meta+Wheel zoom.
 * - Strict single-row toolbar: progressively collapses Colors/Color wheel (and secondary tools)
 *   into the `»` overflow menu whenever space gets tight.
 */
export function FloatingScratchpad({ open, onClose, canvasRef }: FloatingScratchpadProps) {
  const [pos, setPos] = useState({ x: 24, y: 120 });
  const [size, setSize] = useState({ w: 460, h: 370 });
  const [panelWidth, setPanelWidth] = useState(460);
  const [tool, setTool] = useState<ScratchTool>('pen');
  const [color, setColor] = useState<string>(QUICK_COLORS[0]!.value);
  const [widthId, setWidthId] = useState<WidthPreset>('medium');
  const [taper, setTaper] = useState(true);
  const [bg, setBg] = useState<BoardBg>('grid');
  const [wheelOpen, setWheelOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);
  const [camera, setCamera] = useState<Camera>({ panX: 0, panY: 0, zoom: 1 });
  const [isPanning, setIsPanning] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const strokesRef = useRef<ScratchStroke[]>([]);
  const liveStrokeRef = useRef<ScratchStroke | null>(null);
  const undoStackRef = useRef<ScratchStroke[][]>([]);
  const redoStackRef = useRef<ScratchStroke[][]>([]);
  const cameraRef = useRef<Camera>({ panX: 0, panY: 0, zoom: 1 });
  const rafRef = useRef<number | null>(null);

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);
  const hasOpenedRef = useRef(false);
  const posRef = useRef(pos);
  const sizeRef = useRef(size);
  posRef.current = pos;
  sizeRef.current = size;
  const lastSampleTimeRef = useRef(0);
  const wheelWrapRef = useRef<HTMLDivElement | null>(null);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const wheelPopoverRef = useRef<HTMLDivElement | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);

  // Active pointers for two-finger touch pan & pinch zoom
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const middlePanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const drawPointerIdRef = useRef<number | null>(null);
  const eraserCursorRef = useRef<HTMLDivElement | null>(null);
  const eraseDirtyRef = useRef(false);
  const eraseBeforeSnapRef = useRef<ScratchStroke[] | null>(null);

  const activePreset = WIDTH_PRESETS.find((p) => p.id === widthId) ?? WIDTH_PRESETS[1]!;
  const eraserDiameterPx = Math.max(16, Math.round(activePreset.eraser * 2));

  function moveEraserCursor(clientX: number, clientY: number) {
    const el = eraserCursorRef.current;
    const surface = surfaceRef.current;
    if (!el || !surface) return;
    const rect = surface.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-50%, -50%)`;
    el.style.opacity = '1';
  }

  function hideEraserCursor() {
    const el = eraserCursorRef.current;
    if (el) el.style.opacity = '0';
  }

  useEffect(() => {
    if (!open) return;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const boundsOpts = { minW: 260, minH: 210, maxW: 480, maxH: 520 };
    if (!hasOpenedRef.current) {
      hasOpenedRef.current = true;
      const nextSize = clampFloatingSize({ w: 480, h: 380 }, viewport, boundsOpts);
      const nextPos = clampFloatingPosition(
        { x: viewport.width - nextSize.w - (viewport.width <= 640 ? 12 : 76), y: viewport.height - nextSize.h - (viewport.width <= 640 ? 76 : 96) },
        nextSize,
        viewport,
        boundsOpts,
      );
      setSize(nextSize);
      setPanelWidth(nextSize.w);
      setPos(nextPos);
    } else {
      const fitted = fitFloatingRectToViewport(posRef.current, sizeRef.current, viewport, boundsOpts);
      setSize(fitted.size);
      setPanelWidth(fitted.size.w);
      setPos(fitted.pos);
    }

    const onViewportResize = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      const fitted = fitFloatingRectToViewport(posRef.current, sizeRef.current, vp, boundsOpts);
      setSize(fitted.size);
      setPanelWidth(fitted.size.w);
      setPos(fitted.pos);
    };
    window.addEventListener('resize', onViewportResize);
    return () => window.removeEventListener('resize', onViewportResize);
  }, [open]);

  // Track actual panel width so toolbar smoothly moves items into overflow menu before wrapping
  useEffect(() => {
    const el = panelRef.current;
    if (!el || !open) return;
    const sync = () => setPanelWidth(el.getBoundingClientRect().width);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  // Clamp color wheel & overflow popovers inside viewport
  useLayoutEffect(() => {
    if (wheelOpen && wheelPopoverRef.current) {
      const el = wheelPopoverRef.current;
      el.style.marginLeft = '0px';
      const shift = clampOffsetToViewport(
        el.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        10,
      );
      if (shift.dx !== 0) el.style.marginLeft = `${shift.dx}px`;
    }
    if (overflowOpen && overflowMenuRef.current) {
      const el = overflowMenuRef.current;
      el.style.marginRight = '0px';
      const shift = clampOffsetToViewport(
        el.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        10,
      );
      if (shift.dx !== 0) el.style.marginRight = `${-shift.dx}px`;
    }
  }, [wheelOpen, overflowOpen]);

  useEffect(() => {
    if (!wheelOpen && !overflowOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (wheelOpen && target && !wheelWrapRef.current?.contains(target)) setWheelOpen(false);
      if (overflowOpen && target && !overflowWrapRef.current?.contains(target)) setOverflowOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWheelOpen(false);
        setOverflowOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [wheelOpen, overflowOpen]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const surface = surfaceRef.current;
    if (!canvas || !surface) return;
    const w = Math.max(1, Math.round(surface.clientWidth));
    const h = Math.max(1, Math.round(surface.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cam = cameraRef.current;
    ctx.save();
    ctx.translate(cam.panX, cam.panY);
    ctx.scale(cam.zoom, cam.zoom);

    for (const s of strokesRef.current) {
      drawStrokeOnCtx(ctx, s);
    }
    if (liveStrokeRef.current) {
      drawStrokeOnCtx(ctx, liveStrokeRef.current);
    }
    ctx.restore();
  }, [canvasRef]);

  const scheduleRedraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      redraw();
    });
  }, [redraw]);

  // Redraw at crisp 1:1 viewport resolution whenever scratchpad resizes or opens
  useEffect(() => {
    if (!open) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    redraw();
    const ro = new ResizeObserver(() => redraw());
    ro.observe(surface);
    return () => ro.disconnect();
  }, [open, redraw]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const updateCamera = useCallback(
    (next: Camera) => {
      const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next.zoom));
      const cam = { panX: next.panX, panY: next.panY, zoom: clampedZoom };
      cameraRef.current = cam;
      setCamera(cam);
      scheduleRedraw();
    },
    [scheduleRedraw],
  );

  // Wheel pan + Ctrl/Meta+Wheel cursor-anchored zoom
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!open || !surface) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const cam = cameraRef.current;
      if (e.ctrlKey || e.metaKey) {
        const rect = surface.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const factor = Math.exp(-e.deltaY * 0.0022);
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
        const wx = (cx - cam.panX) / cam.zoom;
        const wy = (cy - cam.panY) / cam.zoom;
        updateCamera({
          zoom: nextZoom,
          panX: cx - wx * nextZoom,
          panY: cy - wy * nextZoom,
        });
      } else {
        updateCamera({
          zoom: cam.zoom,
          panX: cam.panX - e.deltaX,
          panY: cam.panY - e.deltaY,
        });
      }
    };

    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, [open, updateCamera]);

  function pushUndo(snapshot: ScratchStroke[]) {
    undoStackRef.current = [...undoStackRef.current.slice(-29), snapshot];
    redoStackRef.current = [];
    setCanUndo(true);
    setCanRedo(false);
  }

  function handleUndo() {
    if (undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current.push(strokesRef.current);
    strokesRef.current = prev;
    setStrokeCount(prev.length);
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(true);
    redraw();
  }

  function handleRedo() {
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(strokesRef.current);
    strokesRef.current = next;
    setStrokeCount(next.length);
    setCanUndo(true);
    setCanRedo(redoStackRef.current.length > 0);
    redraw();
  }

  function handleClear() {
    if (strokesRef.current.length === 0) return;
    playSweepSound();
    pushUndo(strokesRef.current);
    strokesRef.current = [];
    liveStrokeRef.current = null;
    setStrokeCount(0);
    redraw();
  }

  function screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const surface = surfaceRef.current;
    if (!surface) return { x: 0, y: 0 };
    const rect = surface.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - cam.panX) / cam.zoom,
      y: (clientY - rect.top - cam.panY) / cam.zoom,
    };
  }

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.stopPropagation();
    const canvas = e.currentTarget;

    // Middle mouse button pans infinite canvas until released
    if (e.button === 1) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      middlePanRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origPanX: cameraRef.current.panX,
        origPanY: cameraRef.current.panY,
      };
      setIsPanning(true);
      return;
    }

    if (e.pointerType === 'touch') {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size >= 2) {
        // Cancel any in-progress stroke and enter two-finger pan + pinch zoom
        liveStrokeRef.current = null;
        drawPointerIdRef.current = null;
        eraseBeforeSnapRef.current = null;
        eraseDirtyRef.current = false;
        const pts = [...touchPointersRef.current.values()];
        const rect = surfaceRef.current?.getBoundingClientRect();
        const midX = (pts[0]!.x + pts[1]!.x) / 2 - (rect?.left ?? 0);
        const midY = (pts[0]!.y + pts[1]!.y) / 2 - (rect?.top ?? 0);
        const dist = Math.max(12, Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y));
        pinchStateRef.current = {
          dist,
          midX,
          midY,
          startZoom: cameraRef.current.zoom,
          startPanX: cameraRef.current.panX,
          startPanY: cameraRef.current.panY,
        };
        setIsPanning(true);
        scheduleRedraw();
        return;
      }
    }

    if (e.button !== 0) return;

    canvas.setPointerCapture(e.pointerId);
    drawPointerIdRef.current = e.pointerId;
    const wp = screenToWorld(e.clientX, e.clientY);

    if (tool === 'eraser') {
      eraseBeforeSnapRef.current = strokesRef.current;
      eraseDirtyRef.current = false;
      const radiusWorld = activePreset.eraser / cameraRef.current.zoom;
      const res = eraseStrokesAtWorldPoint(strokesRef.current, wp.x, wp.y, radiusWorld);
      if (res.changed) {
        strokesRef.current = res.next;
        eraseDirtyRef.current = true;
        setStrokeCount(res.next.length);
        scheduleRedraw();
      }
      return;
    }

    lastSampleTimeRef.current = performance.now();
    liveStrokeRef.current = {
      id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      color,
      size: activePreset.pen,
      taper,
      points: [{ x: wp.x, y: wp.y, w: taper ? 0.65 : 1 }],
    };
    scheduleRedraw();
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    e.stopPropagation();

    if (middlePanRef.current && middlePanRef.current.pointerId === e.pointerId) {
      e.preventDefault();
      hideEraserCursor();
      updateCamera({
        zoom: cameraRef.current.zoom,
        panX: middlePanRef.current.origPanX + (e.clientX - middlePanRef.current.startX),
        panY: middlePanRef.current.origPanY + (e.clientY - middlePanRef.current.startY),
      });
      return;
    }

    if (tool === 'eraser' && !isPanning) {
      moveEraserCursor(e.clientX, e.clientY);
    }

    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size >= 2 && pinchStateRef.current) {
        e.preventDefault();
        const pts = [...touchPointersRef.current.values()];
        const rect = surfaceRef.current?.getBoundingClientRect();
        const midX = (pts[0]!.x + pts[1]!.x) / 2 - (rect?.left ?? 0);
        const midY = (pts[0]!.y + pts[1]!.y) / 2 - (rect?.top ?? 0);
        const dist = Math.max(12, Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y));
        const p = pinchStateRef.current;
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p.startZoom * (dist / p.dist)));
        const anchorWx = (p.midX - p.startPanX) / p.startZoom;
        const anchorWy = (p.midY - p.startPanY) / p.startZoom;
        updateCamera({
          zoom: nextZoom,
          panX: midX - anchorWx * nextZoom,
          panY: midY - anchorWy * nextZoom,
        });
        return;
      }
    }

    if (drawPointerIdRef.current !== e.pointerId) return;
    const wp = screenToWorld(e.clientX, e.clientY);

    if (tool === 'eraser') {
      moveEraserCursor(e.clientX, e.clientY);
      const radiusWorld = activePreset.eraser / cameraRef.current.zoom;
      const res = eraseStrokesAtWorldPoint(strokesRef.current, wp.x, wp.y, radiusWorld);
      if (res.changed) {
        strokesRef.current = res.next;
        eraseDirtyRef.current = true;
        setStrokeCount(res.next.length);
        scheduleRedraw();
      }
      return;
    }

    const stroke = liveStrokeRef.current;
    if (!stroke) return;
    const prev = stroke.points[stroke.points.length - 1]!;
    const dist = Math.hypot(wp.x - prev.x, wp.y - prev.y);
    if (dist < 0.8 / cameraRef.current.zoom) return;

    const now = performance.now();
    const dt = Math.max(4, now - lastSampleTimeRef.current);
    lastSampleTimeRef.current = now;
    const speed = (dist * cameraRef.current.zoom) / dt;
    const targetW = taper ? Math.max(0.32, Math.min(1.42, 1.32 - speed * 0.42)) : 1;
    const smoothW = prev.w * 0.55 + targetW * 0.45;
    stroke.points.push({ x: wp.x, y: wp.y, w: smoothW });
    scheduleRedraw();
  }

  function handleCanvasPointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    e.stopPropagation();

    if (middlePanRef.current && middlePanRef.current.pointerId === e.pointerId) {
      middlePanRef.current = null;
      setIsPanning(false);
      return;
    }

    if (e.pointerType === 'touch') {
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2 && pinchStateRef.current) {
        pinchStateRef.current = null;
        setIsPanning(false);
      }
    }

    if (drawPointerIdRef.current !== e.pointerId) return;
    drawPointerIdRef.current = null;

    if (tool === 'eraser') {
      if (eraseDirtyRef.current && eraseBeforeSnapRef.current) {
        pushUndo(eraseBeforeSnapRef.current);
      }
      eraseBeforeSnapRef.current = null;
      eraseDirtyRef.current = false;
      return;
    }

    const stroke = liveStrokeRef.current;
    liveStrokeRef.current = null;
    if (stroke && stroke.points.length > 0) {
      pushUndo(strokesRef.current);
      strokesRef.current = [...strokesRef.current, stroke];
      setStrokeCount(strokesRef.current.length);
      redraw();
    }
  }

  function cycleBg() {
    const idx = BG_CYCLE.indexOf(bg);
    setBg(BG_CYCLE[(idx + 1) % BG_CYCLE.length]!);
  }

  const BgIcon = bg === 'blank' ? Square : bg === 'grid' ? Grid3X3 : AlignJustify;
  const bgLabel = bg === 'blank' ? 'Blank' : bg === 'grid' ? 'Grid' : 'Ruled';

  // Progressive single-row collapse breakpoints (never wraps or clips!)
  const collapseExtras = panelWidth < 590;
  const collapseColors = panelWidth < 455;
  const hasOverflowItems = collapseColors || collapseExtras;

  const isCustomColor = !QUICK_COLORS.some((c) => c.value.toLowerCase() === color.toLowerCase());

  // Sync grid / ruled paper background directly to infinite canvas pan & zoom
  const gridStep = Math.max(8, 22 * camera.zoom);
  const bgStyle: React.CSSProperties =
    bg === 'grid'
      ? {
          backgroundSize: `${gridStep}px ${gridStep}px`,
          backgroundPosition: `${camera.panX}px ${camera.panY}px`,
        }
      : bg === 'ruled'
        ? {
            backgroundSize: `100% ${Math.max(10, 26 * camera.zoom)}px`,
            backgroundPosition: `0px ${camera.panY}px`,
          }
        : {};

  const isCameraMoved =
    Math.abs(camera.panX) > 2 || Math.abs(camera.panY) > 2 || Math.abs(camera.zoom - 1) > 0.02;

  if (typeof document === 'undefined') return null;

  const colorControls = (
    <div className="lp-scratchpad-colors-group">
      {QUICK_COLORS.map((c) => {
        const active = color.toLowerCase() === c.value.toLowerCase() && tool === 'pen';
        return (
          <button
            key={c.id}
            type="button"
            className={`lp-scratchpad-color${active ? ' is-active' : ''}`}
            style={{ background: c.value }}
            onClick={() => {
              setColor(c.value);
              setTool('pen');
            }}
            data-tooltip={`${c.label} ink color`}
            aria-label={c.label}
          />
        );
      })}
      <div className="relative inline-flex" ref={wheelWrapRef}>
        <button
          type="button"
          className={`lp-scratchpad-wheel-btn${wheelOpen || isCustomColor ? ' is-active' : ''}`}
          onClick={() => setWheelOpen((o) => !o)}
          data-tooltip="Custom color wheel"
          aria-label="Open color wheel"
          aria-expanded={wheelOpen}
        >
          <span
            className="lp-scratchpad-wheel"
            style={isCustomColor ? { background: color } : undefined}
            aria-hidden="true"
          />
          <Palette size={13} />
        </button>
        {wheelOpen && (
          <div ref={wheelPopoverRef} className="lp-scratchpad-wheel-popover" role="dialog" aria-label="Scratchpad color wheel">
            <ColorWheelPicker
              value={color}
              onChange={(hex) => {
                setColor(hex);
                setTool('pen');
              }}
              size={146}
            />
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(
    <div
      ref={panelRef}
      className={`lp-scratchpad${open ? ' is-open' : ''}`}
      style={{ left: pos.x, top: pos.y, width: size.w, height: size.h }}
      role="dialog"
      aria-label="Floating scratchpad"
    >
      <div
        className="lp-scratchpad-head"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          setPos(
            clampFloatingPosition(
              {
                x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
                y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
              },
              size,
              { width: window.innerWidth, height: window.innerHeight },
            ),
          );
        }}
        onPointerUp={() => { dragRef.current = null; }}
      >
        <div className="flex items-center gap-2 text-[13.5px] font-bold text-foreground">
          <GripHorizontal size={15} className="text-muted-foreground" />
          <span>Scratchpad</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="lp-scratchpad-bg-cycle"
            onClick={cycleBg}
            data-tooltip={`Paper style: ${bgLabel} — click to cycle Blank, Grid, and Ruled`}
            aria-label={`Background ${bgLabel}. Click to switch.`}
          >
            <BgIcon size={14} />
            <span>{bgLabel}</span>
          </button>
          <button
            type="button"
            className="lp-island-close"
            onClick={onClose}
            data-tooltip="Close scratchpad (keeps your drawing)"
            aria-label="Close scratchpad"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Strict single-row toolbar: collapses Colors/Wheel & extras into `»` when narrow */}
      <div className="lp-scratchpad-tools is-single-row" role="toolbar" aria-label="Scratchpad tools">
        <button
          type="button"
          className={`lp-scratchpad-tool${tool === 'pen' ? ' is-active' : ''}`}
          onClick={() => setTool('pen')}
          data-tooltip="Pen tool — draw on the infinite canvas"
          aria-label="Pen"
          aria-pressed={tool === 'pen'}
        >
          <PenTool size={15} />
        </button>
        <button
          type="button"
          className={`lp-scratchpad-tool${tool === 'eraser' ? ' is-active' : ''}`}
          onClick={() => setTool('eraser')}
          data-tooltip="Eraser — drag over strokes using the selected size"
          aria-label="Eraser"
          aria-pressed={tool === 'eraser'}
        >
          <Eraser size={15} />
        </button>

        <span className="lp-scratchpad-divider" aria-hidden="true" />

        {/* Communal sizes shared between Pen & Eraser */}
        <div className="lp-scratchpad-widths" role="group" aria-label="Pen and eraser size">
          {WIDTH_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`lp-scratchpad-tool${widthId === p.id ? ' is-active' : ''}`}
              onClick={() => setWidthId(p.id)}
              data-tooltip={`${p.label} size (Pen ${p.pen}px · Eraser ${p.eraser}px)`}
              aria-label={`${p.label} size`}
              aria-pressed={widthId === p.id}
            >
              <span
                style={{
                  width: p.dot,
                  height: p.dot,
                  borderRadius: 999,
                  background: 'currentColor',
                  display: 'block',
                }}
              />
            </button>
          ))}
        </div>

        {!collapseColors && (
          <>
            <span className="lp-scratchpad-divider" aria-hidden="true" />
            {colorControls}
          </>
        )}

        {!collapseExtras && (
          <>
            <span className="lp-scratchpad-divider" aria-hidden="true" />
            <button
              type="button"
              className={`lp-scratchpad-tool${taper ? ' is-active' : ''}`}
              onClick={() => setTaper((v) => !v)}
              data-tooltip={taper ? 'Tapered pen ON — speed-sensitive strokes' : 'Tapered pen OFF — uniform stroke width'}
              aria-label="Toggle stroke taper"
              aria-pressed={taper}
            >
              <Feather size={15} />
            </button>
            <button
              type="button"
              className="lp-scratchpad-tool"
              onClick={handleUndo}
              disabled={!canUndo}
              data-tooltip="Undo last stroke or erase"
              aria-label="Undo"
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              className="lp-scratchpad-tool"
              onClick={handleRedo}
              disabled={!canRedo}
              data-tooltip="Redo undone action"
              aria-label="Redo"
            >
              <Redo2 size={15} />
            </button>
          </>
        )}

        <span className="lp-scratchpad-divider" aria-hidden="true" />

        <button
          type="button"
          className="lp-scratchpad-tool is-danger"
          onClick={handleClear}
          disabled={strokeCount === 0}
          data-tooltip="Delete all strokes on scratchpad (undoable)"
          aria-label="Clear scratchpad"
        >
          <Trash2 size={15} />
        </button>

        {hasOverflowItems && (
          <div className="relative ml-auto inline-flex" ref={overflowWrapRef}>
            <button
              type="button"
              className={`lp-scratchpad-tool${overflowOpen ? ' is-active' : ''}`}
              onClick={() => setOverflowOpen((o) => !o)}
              data-tooltip="More colors and drawing tools"
              aria-label="More scratchpad tools"
              aria-expanded={overflowOpen}
            >
              <ChevronsRight size={15} />
            </button>
            {overflowOpen && (
              <div ref={overflowMenuRef} className="lp-scratchpad-overflow-menu" role="menu">
                {collapseColors && (
                  <div className="lp-scratchpad-overflow-row">
                    {colorControls}
                  </div>
                )}
                {collapseExtras && (
                  <div className="lp-scratchpad-overflow-row">
                    <button
                      type="button"
                      className={`lp-scratchpad-tool is-pill${taper ? ' is-active' : ''}`}
                      onClick={() => setTaper((v) => !v)}
                      data-tooltip="Toggle speed-sensitive tapered ink"
                    >
                      <Feather size={14} /> Taper
                    </button>
                    <button
                      type="button"
                      className="lp-scratchpad-tool"
                      onClick={handleUndo}
                      disabled={!canUndo}
                      data-tooltip="Undo"
                      aria-label="Undo"
                    >
                      <Undo2 size={15} />
                    </button>
                    <button
                      type="button"
                      className="lp-scratchpad-tool"
                      onClick={handleRedo}
                      disabled={!canRedo}
                      data-tooltip="Redo"
                      aria-label="Redo"
                    >
                      <Redo2 size={15} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Infinite world-space canvas viewport */}
      <div
        ref={surfaceRef}
        className={`lp-scratchpad-surface is-${bg}${isPanning ? ' is-panning' : ''}`}
        style={bgStyle}
      >
        <canvas
          ref={canvasRef}
          className={`lp-scratchpad-canvas${tool === 'eraser' ? ' is-eraser' : ''}${isPanning ? ' is-panning' : ''}`}
          onPointerEnter={(e) => {
            if (tool === 'eraser' && !isPanning) moveEraserCursor(e.clientX, e.clientY);
          }}
          onPointerLeave={hideEraserCursor}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={(e) => {
            hideEraserCursor();
            handleCanvasPointerUp(e);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          aria-label="Infinite scratchpad drawing canvas. Two-finger drag or middle-click drag to pan, Ctrl+scroll or pinch to zoom."
        />

        {tool === 'eraser' && !isPanning && (
          <div
            ref={eraserCursorRef}
            className="lp-eraser-cursor"
            aria-hidden="true"
            style={{
              width: `${eraserDiameterPx}px`,
              height: `${eraserDiameterPx}px`,
            }}
          />
        )}

        {isCameraMoved && (
          <button
            type="button"
            className="lp-scratchpad-zoom-pill"
            onClick={() => updateCamera({ panX: 0, panY: 0, zoom: 1 })}
            data-tooltip="Reset infinite canvas view back to 100% center"
          >
            <RotateCcw size={11} className="shrink-0" aria-hidden="true" />
            <span className="leading-none">{Math.round(camera.zoom * 100)}%</span>
          </button>
        )}

        <button
          type="button"
          className="lp-scratchpad-resize"
          data-tooltip="Drag to resize scratchpad viewport (does not scale ink)"
          aria-label="Resize scratchpad"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            resizeRef.current = { startX: e.clientX, startY: e.clientY, origW: size.w, origH: size.h };
          }}
          onPointerMove={(e) => {
            if (!resizeRef.current) return;
            setSize(
              clampFloatingResize(
                pos,
                {
                  w: resizeRef.current.origW + (e.clientX - resizeRef.current.startX),
                  h: resizeRef.current.origH + (e.clientY - resizeRef.current.startY),
                },
                { width: window.innerWidth, height: window.innerHeight },
                { minW: 260, minH: 210 },
              ),
            );
          }}
          onPointerUp={() => { resizeRef.current = null; }}
        />
      </div>
    </div>,
    document.body,
  );
}
