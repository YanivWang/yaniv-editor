import {
  resolveFloatingMenuPosition,
  viewportToFixedStylePosition,
} from "@/utils/floatingMenuPosition";

export interface ToolbarOverflowControllerOptions {
  toolbarEl: HTMLElement;
  sectionsEl: HTMLElement;
  moreLabel: string;
}

export interface ToolbarOverflowController {
  trayEl: HTMLDivElement;
  triggerBtn: HTMLButtonElement;
  measure: () => void;
  restoreAll: () => void;
  setOpen: (next: boolean) => void;
  toggleOpen: () => void;
  destroy: () => void;
}

interface TrackedRow {
  row: HTMLElement;
  section: HTMLElement;
  placeholder: Comment;
  width: number;
}

const TRIGGER_RESERVE_PX = 46;
const ROW_GAP_PX = 14;

/**
 * 窄屏（<= 768px）顶栏单行溢出折叠控制器（纯异步加载，0 字节进入桌面首屏主包）。
 *
 * 自动以 `.toolbar-section > .tool-row` 为最小原子组：
 * - 放得下的组留在主栏单行直达；
 * - 超出单行宽度的末尾组通过 Comment 占位锚点无损迁移至 `.toolbar-overflow-tray`；
 * - 动态在 `toolbarEl` 右侧挂载「更多工具（···）」触发按钮；
 * - 支持 Escape、外点关闭（自动放行托盘内打开的二级下拉/弹窗）、config 变更前同步还原与销毁无损归位。
 */
export function createToolbarOverflowController(
  options: ToolbarOverflowControllerOptions,
): ToolbarOverflowController {
  const root = options.toolbarEl.closest<HTMLElement>(".yaniv-editor");
  const portal = root?.querySelector<HTMLElement>(".yaniv-editor__overlay-portal") ?? document.body;

  const anchorEl = document.createElement("div");
  anchorEl.className = "toolbar-overflow-anchor";
  anchorEl.hidden = true;

  const triggerBtn = document.createElement("button");
  triggerBtn.type = "button";
  triggerBtn.className = "ye-toolbar-button ye-toolbar-button--medium";
  triggerBtn.setAttribute("aria-haspopup", "true");
  triggerBtn.setAttribute("aria-expanded", "false");
  triggerBtn.setAttribute("aria-label", options.moreLabel);
  triggerBtn.title = options.moreLabel;
  triggerBtn.innerHTML = '<span class="ye-toolbar-button__content" aria-hidden="true">···</span>';
  anchorEl.appendChild(triggerBtn);
  options.toolbarEl.appendChild(anchorEl);

  const trayEl = document.createElement("div");
  trayEl.className = "ye-popover-content toolbar-overflow-tray";
  trayEl.setAttribute("role", "toolbar");
  trayEl.setAttribute("aria-label", options.moreLabel);
  trayEl.hidden = true;
  portal.appendChild(trayEl);

  const tracked = new Map<HTMLElement, TrackedRow>();
  let open = false;
  let destroyed = false;

  function syncRows(): TrackedRow[] {
    const ordered: TrackedRow[] = [];
    const seen = new Set<HTMLElement>();
    const sections = options.sectionsEl.querySelectorAll<HTMLElement>(".toolbar-section");

    for (const section of sections) {
      // 按 DOM 顺序遍历子节点（兼顾仍在原地与已被占位符取代迁入托盘的 .tool-row）
      for (const node of Array.from(section.childNodes)) {
        if (node instanceof HTMLElement && node.classList.contains("tool-row")) {
          let entry = tracked.get(node);
          const w = node.getBoundingClientRect().width;
          if (!entry) {
            entry = {
              row: node,
              section,
              placeholder: document.createComment("toolbar-row-slot"),
              width: w > 0 ? Math.ceil(w) : 96,
            };
            tracked.set(node, entry);
          } else if (w > 0) {
            entry.width = Math.ceil(w);
          }
          ordered.push(entry);
          seen.add(node);
        } else if (node.nodeType === Node.COMMENT_NODE) {
          for (const entry of tracked.values()) {
            if (entry.placeholder === node && entry.section === section) {
              if (!trayEl.hidden) {
                const w = entry.row.getBoundingClientRect().width;
                if (w > 0 && entry.width === 96) entry.width = Math.ceil(w);
              }
              ordered.push(entry);
              seen.add(entry.row);
              break;
            }
          }
        }
      }
    }

    for (const [row, entry] of tracked.entries()) {
      if (!seen.has(row)) {
        if (trayEl.contains(row)) row.remove();
        entry.placeholder.remove();
        tracked.delete(row);
      }
    }

    return ordered;
  }

  function restoreRow(entry: TrackedRow): void {
    if (entry.placeholder.parentNode === entry.section) {
      entry.section.replaceChild(entry.row, entry.placeholder);
    }
    entry.section.hidden = false;
  }

  function restoreAll(): void {
    for (const entry of tracked.values()) {
      restoreRow(entry);
    }
    anchorEl.hidden = true;
    if (open) setOpen(false);
  }

  function moveRowToTray(entry: TrackedRow): void {
    if (entry.row.parentElement === entry.section) {
      entry.section.replaceChild(entry.placeholder, entry.row);
    }
    if (entry.row.parentElement !== trayEl) {
      trayEl.appendChild(entry.row);
    }
  }

  function measure(): void {
    if (destroyed) return;
    const style = window.getComputedStyle(options.toolbarEl);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const available = options.toolbarEl.clientWidth - padX;
    if (available <= 0) return;

    const rows = syncRows();
    if (rows.length === 0) {
      anchorEl.hidden = true;
      if (open) setOpen(false);
      return;
    }

    const fitCount = (budget: number) => {
      let used = 0;
      let kept = 0;
      for (const entry of rows) {
        const next = used + entry.width + (kept > 0 ? ROW_GAP_PX : 0);
        if (kept > 0 && next > budget) break;
        used = next;
        kept += 1;
      }
      return kept;
    };

    const allFit = fitCount(available);
    const keepCount =
      allFit < rows.length ? fitCount(Math.max(64, available - TRIGGER_RESERVE_PX)) : allFit;

    const overflowRows = new Set(rows.slice(keepCount));

    for (const entry of rows) {
      if (overflowRows.has(entry)) {
        moveRowToTray(entry);
      } else {
        restoreRow(entry);
      }
    }

    // 所有 .tool-row 都移进托盘的空 <section> 自动隐藏，保持分隔线清爽
    const sections = options.sectionsEl.querySelectorAll<HTMLElement>(".toolbar-section");
    for (const section of sections) {
      const hasVisibleRow = section.querySelector(":scope > .tool-row") !== null;
      section.hidden = !hasVisibleRow;
    }

    const hasOverflow = overflowRows.size > 0;
    anchorEl.hidden = !hasOverflow;

    if (!hasOverflow && open) {
      setOpen(false);
    } else if (open) {
      reposition();
    }
  }

  function reposition(): void {
    if (!open || destroyed) return;
    const triggerRect = triggerBtn.getBoundingClientRect();
    const init = viewportToFixedStylePosition(portal, triggerRect.left, triggerRect.bottom + 6);
    trayEl.style.position = "fixed";
    trayEl.style.left = `${init.x}px`;
    trayEl.style.top = `${init.y}px`;

    const trayRect = trayEl.getBoundingClientRect();
    const width = trayRect.width || 280;
    const height = trayRect.height || 48;
    const preferredX = Math.max(8, triggerRect.right - width);
    const resolved = resolveFloatingMenuPosition({
      x: preferredX,
      y: triggerRect.bottom + 6,
      menuWidth: width,
      menuHeight: height,
      floatingEl: trayEl,
      clipRoot: root,
    });
    trayEl.style.left = `${resolved.x}px`;
    trayEl.style.top = `${resolved.y}px`;
  }

  function isInsideSecondaryOverlay(target: Node): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        '[role="menu"], [role="listbox"], [role="dialog"], .ye-popover-content, .ye-dropdown-menu, .ye-dialog-content',
      ),
    );
  }

  const onDocumentPointerDown = (event: MouseEvent) => {
    if (!open) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (trayEl.contains(target) || anchorEl.contains(target) || isInsideSecondaryOverlay(target)) {
      return;
    }
    setOpen(false);
  };

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (!open || event.key !== "Escape") return;
    const hasSecondary = portal.querySelector(
      '[role="menu"], [role="listbox"], [role="dialog"], .ye-popover-content:not(.toolbar-overflow-tray)',
    );
    if (hasSecondary) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    triggerBtn.focus({ preventScroll: true });
  };

  function setOpen(next: boolean): void {
    if (destroyed || open === next) return;
    open = next;
    trayEl.hidden = !open;
    triggerBtn.classList.toggle("is-active", open);
    triggerBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      document.addEventListener("mousedown", onDocumentPointerDown, true);
      document.addEventListener("keydown", onDocumentKeyDown, true);
      reposition();
      requestAnimationFrame(() => reposition());
    } else {
      document.removeEventListener("mousedown", onDocumentPointerDown, true);
      document.removeEventListener("keydown", onDocumentKeyDown, true);
    }
  }

  function toggleOpen(): void {
    setOpen(!open);
  }

  const onTriggerMouseDown = (event: MouseEvent) => {
    event.preventDefault();
  };
  const onTriggerClick = () => {
    toggleOpen();
  };
  triggerBtn.addEventListener("mousedown", onTriggerMouseDown);
  triggerBtn.addEventListener("click", onTriggerClick);

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => measure());
    resizeObserver.observe(options.toolbarEl);
  }

  const onWindowResize = () => {
    measure();
    if (open) reposition();
  };
  window.addEventListener("resize", onWindowResize);

  measure();

  return {
    trayEl,
    triggerBtn,
    measure,
    restoreAll,
    setOpen,
    toggleOpen,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      setOpen(false);
      resizeObserver?.disconnect();
      resizeObserver = null;
      window.removeEventListener("resize", onWindowResize);
      triggerBtn.removeEventListener("mousedown", onTriggerMouseDown);
      triggerBtn.removeEventListener("click", onTriggerClick);
      restoreAll();
      tracked.clear();
      anchorEl.remove();
      trayEl.remove();
    },
  };
}
