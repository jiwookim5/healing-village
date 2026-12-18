import { useEffect, useId, useRef, useState } from "react";
import { Canvas, Puzzle, painters } from "headbreaker";
import Konva from "konva";

// Crops the left or right half of a loaded image onto an offscreen canvas and resolves with the
// resulting HTMLCanvasElement (headbreaker's `image` option accepts anything Konva can draw from,
// a canvas works directly — no need to round-trip through a data URL).
export function cropHalf(image, half) {
  const halfWidth = Math.floor(image.width / 2);
  const canvas = document.createElement("canvas");
  canvas.width = halfWidth;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  const sx = half === "right" ? halfWidth : 0;
  ctx.drawImage(image, sx, 0, halfWidth, image.height, 0, 0, halfWidth, image.height);
  return canvas;
}

// A self-contained half-image jigsaw. Two sizes matter here and they're deliberately kept
// independent:
//  - the *viewport* (viewportWidth/viewportHeight): the fixed on-screen size of this component.
//    It never grows with piece count — this is what stops the page itself from needing to
//    side-scroll once there are dozens of pieces.
//  - the *world* (solve area + scattered pieces, both in Konva coordinates): can be much bigger
//    than the viewport. The stage is draggable (pan) and wheel-zoomable by default, and on load
//    this zooms out just enough that the whole world fits in the viewport right away.
export default function PuzzleBoard({
  imageSrc,
  half,
  // TEMP (testing only — revert to 7/7 once done): 2 pieces total for a fast end-to-end test.
  horizontalPieces = 2,
  verticalPieces = 1,
  // Fills the actual window instead of a fixed size — this is always shown in its own
  // page/iframe, never squeezed next to other content, so "the window" is the right fit target.
  targetHeight = Math.round((window.innerHeight - 90) * 0.9), // solve area's on-canvas height; its width is derived from the real cropped image's own aspect ratio, not guessed
  viewportWidth = window.innerWidth - 24,
  viewportHeight = window.innerHeight - 90,
  minScatterWidth = 260,
  initialDump = null,
  locked = false,
  onSolved,
  onChange,
}) {
  const pieceCount = horizontalPieces * verticalPieces;
  const containerId = useId().replace(/:/g, "-");
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const zoomRef = useRef(1);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = imageSrc;
    img.onload = () => {
      if (cancelled) return;
      const cropped = cropHalf(img, half);

      // the real half-image's aspect ratio drives the solve area's dimensions — a mismatched
      // guess here is what made the assembled picture (and its frame) look squashed/stretched
      const solveHeight = targetHeight;
      const solveWidth = solveHeight * (cropped.width / cropped.height);

      const pieceSize = Math.min(solveWidth / horizontalPieces, solveHeight / verticalPieces) * 0.9;
      const cellSize = pieceSize * 1.4;
      const rows = Math.max(1, Math.floor((solveHeight - 40) / cellSize));
      const cols = Math.max(1, Math.ceil(pieceCount / rows));
      const scatterWidth = Math.max(minScatterWidth, cols * cellSize + 40);
      const worldWidth = solveWidth + scatterWidth;

      const canvas = new Canvas(containerId, {
        width: viewportWidth,
        height: viewportHeight,
        pieceSize,
        proximity: 20,
        borderFill: 10,
        strokeWidth: 2,
        lineSoftness: 0.18,
        image: cropped,
        painter: new painters.Konva(),
        fixed: true, // otherwise clicking/dragging empty background pans the whole stage
      });
      canvasRef.current = canvas;

      if (initialDump) {
        // canvas.puzzle has no setter (only a getter) — assigning to it silently throws (this is a
        // strict-mode ES module) and aborts the rest of this callback, which is why the board came
        // up blank. renderPuzzle() is headbreaker's actual API for loading an imported puzzle.
        canvas.renderPuzzle(Puzzle.import(initialDump));
      } else {
        canvas.autogenerate({ horizontalPiecesCount: horizontalPieces, verticalPiecesCount: verticalPieces });

        // One cell per piece in a shuffled order (not a true random scatter — with 25+ pieces,
        // uniform-random placement overlaps constantly), plus a little jitter so it doesn't look
        // like a spreadsheet. Replicates the pieceRadius re-centering canvas.shuffle() does
        // internally (see its source), since shuffleWith() alone doesn't apply it.
        const offset = canvas.pieceRadius;
        const marginX = solveWidth + 20;
        const cellOrder = Array.from({ length: pieceCount }, (_, i) => i);
        for (let i = cellOrder.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [cellOrder[i], cellOrder[j]] = [cellOrder[j], cellOrder[i]];
        }
        canvas.puzzle.shuffleWith((pieces) =>
          pieces.map((_piece, i) => {
            const cell = cellOrder[i];
            const col = cell % cols;
            const row = Math.floor(cell / cols);
            const jitter = cellSize * 0.15;
            return {
              x: marginX + col * cellSize + (Math.random() - 0.5) * jitter,
              y: 20 + row * cellSize + (Math.random() - 0.5) * jitter,
            };
          })
        );
        canvas.puzzle.translate(offset.x, offset.y);
      }

      canvas.attachSolvedValidator();
      canvas.onValid(() => onSolved?.());
      canvas.onConnect(() => onChange?.(canvas.puzzle.export()));
      canvas.onTranslate(() => onChange?.(canvas.puzzle.export()));

      canvas.draw();

      // marks where the assembled picture belongs — otherwise the solve area is just empty dark
      // space with no visual cue of where to drag pieces to.
      const layer = canvas["__konvaLayer__"];
      const frame = new Konva.Rect({
        x: 0,
        y: 0,
        width: solveWidth,
        height: solveHeight,
        stroke: "#5b7aa6",
        strokeWidth: 2,
        dash: [10, 6],
        listening: false,
      });
      layer.add(frame);
      frame.moveToBottom();

      // fit the whole world (solve area + scattered pieces) inside the fixed viewport right away,
      // instead of spawning zoomed-in on a sliver of it with the rest only reachable by guessing
      // which way to scroll/pan.
      const fitZoom = Math.min(1, viewportWidth / worldWidth, viewportHeight / solveHeight);
      zoomRef.current = fitZoom;
      canvas.scale(fitZoom);
      layer.batchDraw();

      setReady(true);

      const stage = layer?.getStage();
      const onWheel = (e) => {
        e.evt.preventDefault();
        zoomRef.current = Math.max(0.2, Math.min(3, zoomRef.current * (e.evt.deltaY < 0 ? 1.1 : 1 / 1.1)));
        canvas.scale(zoomRef.current);
      };
      stage?.on("wheel", onWheel);

      return () => {
        stage?.off("wheel", onWheel);
      };
    };

    return () => {
      cancelled = true;
      canvasRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageSrc, half, horizontalPieces, verticalPieces, targetHeight, viewportWidth, viewportHeight, minScatterWidth]);

  return (
    <div
      ref={containerRef}
      id={containerId}
      style={{
        width: viewportWidth,
        height: viewportHeight,
        pointerEvents: locked ? "none" : "auto",
        opacity: locked || !ready ? 0.5 : 1,
        border: "1px solid #3a4a5c",
        borderRadius: 8,
        overflow: "hidden",
      }}
    />
  );
}
