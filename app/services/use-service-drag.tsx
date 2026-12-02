"use client";

import { useCallback, useEffect, useRef, type DragEvent, type PointerEvent as ReactPointerEvent } from "react";
import "./services-drag.css";

export type ServiceDragSource = { kind: "category" | "service"; key: string };
export type ServiceDragTarget = { categoryKey: string; serviceId?: string };

type Options = {
  enabled: boolean;
  onDrop: (source: ServiceDragSource, target: ServiceDragTarget) => void;
};

type DragSession = {
  source: ServiceDragSource;
  pointerId: number;
  handle: HTMLButtonElement;
  element: HTMLElement;
  root: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  ghost: HTMLElement | null;
  indicator: HTMLElement | null;
  scrollParent: HTMLElement;
  frame: number;
  target: ServiceDragTarget | null;
};

function nearestScrollParent(element: HTMLElement) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}

function copyAppearance(source: HTMLElement, clone: HTMLElement) {
  // The ghost is outside the Settings scroll container. Preserve inherited type
  // and color without copying any live controls, IDs or event handlers.
  const style = getComputedStyle(source);
  clone.style.font = style.font;
  clone.style.color = style.color;
  clone.style.direction = style.direction;
  for (const variable of ["--surface", "--text-primary", "--text-secondary", "--service-line", "--service-accent"]) {
    const value = style.getPropertyValue(variable);
    if (value) clone.style.setProperty(variable, value);
  }
}

function createGhost(session: DragSession) {
  const bounds = session.element.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.className = "services-page services-compact services-drag-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.width = `${bounds.width}px`;
  const cloned = session.element.cloneNode(true) as HTMLElement;
  if (session.source.kind === "service") {
    // Only the summary travels; an expanded editor never becomes a giant ghost.
    for (const child of Array.from(cloned.children)) {
      if (!child.classList.contains("service-row__summary")) child.remove();
    }
  }
  cloned.removeAttribute("id");
  cloned.removeAttribute("data-order-service");
  cloned.removeAttribute("data-order-category");
  cloned.removeAttribute("data-expanded");
  for (const element of cloned.querySelectorAll<HTMLElement>("*")) {
    element.removeAttribute("id");
    element.removeAttribute("name");
    element.removeAttribute("for");
    element.removeAttribute("aria-controls");
    element.removeAttribute("data-order-service");
    element.removeAttribute("data-order-category");
    element.tabIndex = -1;
  }
  copyAppearance(session.element, ghost);
  ghost.append(cloned);
  document.body.append(ghost);
  session.ghost = ghost;
  session.element.classList.add("services-drag-source");
  session.handle.setAttribute("aria-grabbed", "true");

  const indicator = document.createElement("div");
  indicator.className = "services-drag-insertion";
  indicator.setAttribute("aria-hidden", "true");
  indicator.hidden = true;
  document.body.append(indicator);
  session.indicator = indicator;
  document.documentElement.classList.add("services-is-dragging");
}

function updateTarget(session: DragSession) {
  const hit = document.elementFromPoint(session.x, session.y);
  if (!(hit instanceof HTMLElement) || !session.root.contains(hit)) {
    session.target = null;
    if (session.indicator) session.indicator.hidden = true;
    return;
  }
  const category = hit.closest<HTMLElement>("[data-order-category]");
  if (!category) {
    session.target = null;
    if (session.indicator) session.indicator.hidden = true;
    return;
  }
  const service = session.source.kind === "service" ? hit.closest<HTMLElement>("[data-order-service]") : null;
  const categoryKey = category.dataset.orderCategory ?? "";
  const serviceId = service?.dataset.orderService;
  const sameItem = session.source.kind === "category"
    ? categoryKey === session.source.key
    : serviceId === session.source.key;
  if (sameItem) {
    session.target = null;
    if (session.indicator) session.indicator.hidden = true;
    return;
  }
  session.target = { categoryKey, ...(serviceId ? { serviceId } : {}) };
  // A category moves with every service it contains. Place its guide at the
  // group boundary, rather than below the header inside the destination group.
  const target = session.source.kind === "category" ? category : service ?? category;
  const rect = target.getBoundingClientRect();
  const sourceBeforeTarget = Boolean(session.element.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
  // Existing moveInList semantics insert after a later target and before an
  // earlier target. The guide mirrors that destination, without changing it.
  const after = !service && session.source.kind === "service" ? true : sourceBeforeTarget;
  if (session.indicator) {
    session.indicator.hidden = false;
    session.indicator.style.left = `${rect.left}px`;
    session.indicator.style.top = `${after ? rect.bottom : rect.top}px`;
    session.indicator.style.width = `${rect.width}px`;
  }
}

function paint(session: DragSession) {
  if (!session.ghost) return;
  session.ghost.style.transform = `translate3d(${session.x - session.offsetX}px, ${session.y - session.offsetY}px, 0)`;
  updateTarget(session);
}

function scrollStep(session: DragSession) {
  const parent = session.scrollParent;
  const documentScroll = parent === document.scrollingElement || parent === document.documentElement;
  const rect = documentScroll ? { top: 0, bottom: window.innerHeight } : parent.getBoundingClientRect();
  const edge = Math.min(72, (rect.bottom - rect.top) / 4);
  const above = session.y - rect.top;
  const below = rect.bottom - session.y;
  const delta = above < edge ? -Math.min(16, (edge - above) / 4) : below < edge ? Math.min(16, (edge - below) / 4) : 0;
  if (delta) parent.scrollTop += delta;
  paint(session);
}

/** UI feedback only: persistence and reordering remain with the caller. */
export function useServiceDrag({ enabled, onDrop }: Options) {
  const current = useRef<DragSession | null>(null);
  const options = useRef({ enabled, onDrop });
  useEffect(() => { options.current = { enabled, onDrop }; }, [enabled, onDrop]);

  const cancelDrag = useCallback(() => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    cancelAnimationFrame(session.frame);
    session.ghost?.remove();
    session.indicator?.remove();
    session.element.classList.remove("services-drag-source");
    session.handle.removeAttribute("aria-grabbed");
    document.documentElement.classList.remove("services-is-dragging");
    if (session.handle.hasPointerCapture(session.pointerId)) session.handle.releasePointerCapture(session.pointerId);
  }, []);

  useEffect(() => {
    if (!enabled) cancelDrag();
    return cancelDrag;
  }, [enabled, cancelDrag]);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && current.current) {
        event.preventDefault();
        cancelDrag();
      }
    };
    window.addEventListener("keydown", onEscape);
    window.addEventListener("blur", cancelDrag);
    return () => {
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("blur", cancelDrag);
      cancelDrag();
    };
  }, [cancelDrag]);

  function start(event: ReactPointerEvent<HTMLButtonElement>, source: ServiceDragSource) {
    if (!options.current.enabled || !event.isPrimary || event.button !== 0) return;
    cancelDrag();
    const element = source.kind === "service"
      ? event.currentTarget.closest<HTMLElement>("[data-order-service]")
      : event.currentTarget.closest<HTMLElement>(".services-category__header");
    const root = event.currentTarget.closest<HTMLElement>(".services-list");
    if (!element || !root) return;
    event.preventDefault();
    const bounds = element.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    current.current = {
      source, pointerId: event.pointerId, handle: event.currentTarget, element, root,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      offsetX: event.clientX - bounds.left, offsetY: event.clientY - bounds.top,
      ghost: null, indicator: null, scrollParent: nearestScrollParent(element), frame: 0, target: null,
    };
  }

  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const session = current.current;
    if (!session || session.pointerId !== event.pointerId) return;
    session.x = event.clientX;
    session.y = event.clientY;
    if (!session.ghost && Math.hypot(session.x - session.startX, session.y - session.startY) >= 8) {
      createGhost(session);
      const frame = () => {
        if (current.current !== session) return;
        scrollStep(session);
        session.frame = requestAnimationFrame(frame);
      };
      session.frame = requestAnimationFrame(frame);
    }
    paint(session);
  }

  function finish(event: ReactPointerEvent<HTMLButtonElement>) {
    const session = current.current;
    if (!session || session.pointerId !== event.pointerId) return;
    session.x = event.clientX;
    session.y = event.clientY;
    if (session.ghost) updateTarget(session);
    const target = session.ghost ? session.target : null;
    cancelDrag();
    if (options.current.enabled && target) options.current.onDrop(session.source, target);
  }

  return {
    cancelDrag,
    handleProps: (kind: ServiceDragSource["kind"], key: string) => ({
      onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => start(event, { kind, key }),
      onPointerMove: move,
      onPointerUp: finish,
      onPointerCancel: cancelDrag,
      onLostPointerCapture: cancelDrag,
      onDragStart: (event: DragEvent<HTMLButtonElement>) => event.preventDefault(),
    }),
  };
}
