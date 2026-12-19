<template>
  <ToolbarGroup>
    <YePopover
      ref="popoverRef"
      v-model:open="tableDropdownOpen"
      placement="bottomLeft"
      :trap-open-focus="false"
    >
      <template #content>
        <div class="table-insert-panel">
          <!--
            尺寸选择器容器：语义是一组按钮（每格都是可聚焦 button，名称为「行 × 列」）。
            这里的 mouseleave / focusout 只用于复位预览高亮，不产生任何激活行为。
          -->
          <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
          <div
            class="grid"
            role="group"
            :aria-label="t('editor.tableSizePick')"
            @mouseleave="resetGridHover"
            @focusout="resetGridHover"
          >
            <div v-for="r in gridRows" :key="'r-' + r" class="grid-row">
              <button
                v-for="c in gridCols"
                :key="'c-' + r + '-' + c"
                type="button"
                :class="['grid-cell', r <= hoverRows && c <= hoverCols ? 'active' : '']"
                :aria-label="`${r} × ${c}`"
                @mouseenter="setHover(r, c)"
                @focus="setHover(r, c)"
                @click="applyCreateTable(r, c)"
              ></button>
            </div>
          </div>
          <div class="attrs">
            <div class="attr-row">
              <YeCheckbox v-model="tableWithHeader">{{ t("editor.includeHeader") }}</YeCheckbox>
            </div>

            <!-- 表格操作工具栏 -->
            <div class="table-toolbar-section">
              <!-- 第一行 -->
              <div class="table-menu-row">
                <!-- 行操作 -->
                <div class="table-menu-group">
                  <button
                    v-for="item in rowTools"
                    :key="item.name"
                    class="table-menu-btn"
                    :disabled="!canExecute(item.command)"
                    :title="item.title"
                    @click="item.action"
                  >
                    <component :is="item.icon" />
                  </button>
                </div>

                <!-- 列操作 -->
                <div class="table-menu-group">
                  <button
                    v-for="item in columnTools"
                    :key="item.name"
                    class="table-menu-btn"
                    :disabled="!canExecute(item.command)"
                    :title="item.title"
                    @click="item.action"
                  >
                    <component :is="item.icon" />
                  </button>
                </div>
              </div>

              <!-- 第二行 -->
              <div class="table-menu-row">
                <!-- 单元格操作 -->
                <div class="table-menu-group">
                  <button
                    v-for="item in cellTools"
                    :key="item.name"
                    class="table-menu-btn"
                    :disabled="!canExecute(item.command)"
                    :title="item.title"
                    @click="item.action"
                  >
                    <component :is="item.icon" />
                  </button>
                </div>
              </div>
            </div>

            <YeButton
              variant="primary"
              danger
              block
              :disabled="!editor?.isActive('table')"
              @click="onDeleteTableClick"
              >{{ t("editor.deleteTable") }}</YeButton
            >
          </div>
        </div>
      </template>

      <ToolbarButton :icon="TableOutlined" :title="t('editor.insertTable')" />
    </YePopover>
  </ToolbarGroup>
</template>

<script setup lang="ts">
/**
 * TableButton - 表格按钮组件
 * @description 提供表格插入面板，支持自定义行列与表头，以及删除表格功能
 */
import { computed, ref } from "vue";

import { ToolbarGroup, ToolbarButton } from "@/components/base";
import type { YeOverlayExpose } from "@/components/primitives/exposeTypes";
import YeButton from "@/components/primitives/YeButton.vue";
import YeCheckbox from "@/components/primitives/YeCheckbox.vue";
import YePopover from "@/components/primitives/YePopover.vue";
import { useYanivEditor } from "@/core/editorContext";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { DeleteColumnOutlined } from "@/shared/icons/DeleteColumnOutlined";
import { DeleteRowOutlined } from "@/shared/icons/DeleteRowOutlined";
import { InsertRowAboveOutlined } from "@/shared/icons/InsertRowAboveOutlined";
import { InsertRowBelowOutlined } from "@/shared/icons/InsertRowBelowOutlined";
import { InsertRowLeftOutlined } from "@/shared/icons/InsertRowLeftOutlined";
import { InsertRowRightOutlined } from "@/shared/icons/InsertRowRightOutlined";
import { MergeCellsOutlined } from "@/shared/icons/MergeCellsOutlined";
import { SplitCellsOutlined } from "@/shared/icons/SplitCellsOutlined";
import { TableOutlined } from "@/shared/icons/TableOutlined";
import { createCommandRunner } from "@/utils/editorCommands";
import { createStateCheckers } from "@/utils/editorState";

import type { Editor } from "@tiptap/vue-3";

const t = useEditorT();

// ===== Props =====
interface Props {
  editor?: Editor | null;
}

const props = defineProps<Props>();
const editor = useYanivEditor(() => props.editor);

// ===== 工具函数 =====
const runCommand = createCommandRunner(editor);
const { canExecute } = createStateCheckers(editor);

// ===== 表格操作工具 =====
/**
 * 必须是 computed：`t()` 读的是异步加载的语言包（见 `provideEditorLocale` 的 shallowRef
 * 注释）。setup 执行时 `messages` 还是 null，此时求值会把原始 key（`table.addRowBefore`）
 * 冻进普通数组，语言包加载完也不再更新——按钮 tooltip 会永久显示 key。切换 locale 同理。
 */
const rowTools = computed(() => [
  {
    name: "addRowBefore",
    icon: InsertRowAboveOutlined,
    title: t("table.addRowBefore"),
    command: "addRowBefore",
    action: runCommand((chain) => chain.addRowBefore()),
  },
  {
    name: "addRowAfter",
    icon: InsertRowBelowOutlined,
    title: t("table.addRowAfter"),
    command: "addRowAfter",
    action: runCommand((chain) => chain.addRowAfter()),
  },
  {
    name: "deleteRow",
    icon: DeleteRowOutlined,
    title: t("table.deleteRow"),
    command: "deleteRow",
    action: runCommand((chain) => chain.deleteRow()),
  },
]);

const columnTools = computed(() => [
  {
    name: "addColumnBefore",
    icon: InsertRowLeftOutlined,
    title: t("table.addColumnBefore"),
    command: "addColumnBefore",
    action: runCommand((chain) => chain.addColumnBefore()),
  },
  {
    name: "addColumnAfter",
    icon: InsertRowRightOutlined,
    title: t("table.addColumnAfter"),
    command: "addColumnAfter",
    action: runCommand((chain) => chain.addColumnAfter()),
  },
  {
    name: "deleteColumn",
    icon: DeleteColumnOutlined,
    title: t("table.deleteColumn"),
    command: "deleteColumn",
    action: runCommand((chain) => chain.deleteColumn()),
  },
]);

const cellTools = computed(() => [
  {
    name: "mergeCells",
    icon: MergeCellsOutlined,
    title: t("table.mergeCells"),
    command: "mergeCells",
    action: runCommand((chain) => chain.mergeCells()),
  },
  {
    name: "splitCell",
    icon: SplitCellsOutlined,
    title: t("table.splitCell"),
    command: "splitCell",
    action: runCommand((chain) => chain.splitCell()),
  },
  {
    name: "toggleHeaderRow",
    icon: TableOutlined,
    title: t("table.toggleHeaderRow"),
    command: "toggleHeaderRow",
    action: runCommand((chain) => chain.toggleHeaderRow()),
  },
  {
    name: "toggleHeaderColumn",
    icon: TableOutlined,
    title: t("table.toggleHeaderColumn"),
    command: "toggleHeaderColumn",
    action: runCommand((chain) => chain.toggleHeaderColumn()),
  },
]);

// ===== 响应式状态 =====
const tableDropdownOpen = ref(false);
const popoverRef = ref<YeOverlayExpose | null>(null);
const tableWithHeader = ref(true);
const gridRows = 10;
const gridCols = 10;
const hoverRows = ref(0);
const hoverCols = ref(0);

// ===== 表格插入：网格悬停与创建 =====
/**
 * 设置网格悬停状态
 */
function setHover(r: number, c: number) {
  hoverRows.value = r;
  hoverCols.value = c;
}

/**
 * 重置网格悬停状态
 */
function resetGridHover() {
  hoverRows.value = 0;
  hoverCols.value = 0;
}

/**
 * 应用创建表格
 * @param rows 行数
 * @param cols 列数
 */
function applyCreateTable(rows: number, cols: number) {
  const r = Math.max(1, Number(rows));
  const c = Math.max(1, Number(cols));
  if (popoverRef.value) {
    popoverRef.value.runCommandAndClose(() => {
      runCommand((chain) =>
        chain.insertTable({ rows: r, cols: c, withHeaderRow: tableWithHeader.value }),
      )();
    });
  } else {
    runCommand((chain) =>
      chain.insertTable({ rows: r, cols: c, withHeaderRow: tableWithHeader.value }),
    )();
    tableDropdownOpen.value = false;
  }
}

function onDeleteTableClick() {
  if (popoverRef.value) {
    popoverRef.value.runCommandAndClose(() => {
      deleteTable();
    });
  } else {
    deleteTable();
    tableDropdownOpen.value = false;
  }
}

/**
 * 删除表格
 */
function deleteTable() {
  runCommand((chain) => chain.deleteTable())();
}
</script>

<style scoped>
/* ===== 插入表格面板 ===== */
.table-insert-panel {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

.grid {
  display: grid;
  grid-template-rows: repeat(10, 1fr);
  gap: 4px;
  padding: 8px;
  background: #fafafa;
  border: var(--ye-border-width) dashed var(--ye-border);
  border-radius: 6px;
}

[data-color-mode="dark"] .grid {
  background: #262626;
}

.grid-row {
  display: grid;
  grid-template-columns: repeat(10, 1fr);
  gap: 4px;
}

.grid-cell {
  width: 18px;
  height: 18px;

  /* 由 div 改为 button 以获得原生键盘可达性，需重置浏览器默认按钮样式 */
  padding: 0;
  appearance: none;
  cursor: pointer;
  background: #fff;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: 2px;
  transition: all 0.15s;
}

[data-color-mode="dark"] .grid-cell {
  background: #1f1f1f;
}

.grid-cell:hover {
  border-color: #40a9ff;
}

[data-color-mode="dark"] .grid-cell:hover {
  border-color: #4fc3f7;
}

.grid-cell.active {
  background: #e6f4ff;
  border-color: #91caff;
}

[data-color-mode="dark"] .grid-cell.active {
  background: #1a4d6e;
  border-color: #4fc3f7;
}

.attrs {
  display: grid;
  gap: 8px;
}

.attr-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

/* ===== 表格工具栏样式 ===== */
.table-toolbar-section {
  padding: 8px;
  margin-bottom: 8px;
  background: #fafafa;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: 6px;

  [data-color-mode="dark"] & {
    background: #262626;
  }
}

.table-menu-row {
  display: flex;
  gap: 4px;
  align-items: center;
  margin-bottom: 4px;
}

.table-menu-row:last-child {
  margin-bottom: 0;
}

.table-menu-group {
  display: flex;
  gap: 2px;
  align-items: center;
  padding: 0 4px;
  border-right: var(--ye-border-width) solid var(--ye-border);
}

.table-menu-group:last-child {
  border-right: none;
}

.table-menu-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: #333;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 4px;
  transition: all 0.2s;

  [data-color-mode="dark"] & {
    color: #f0f0f0;
  }
}

.table-menu-btn:hover:not(:disabled) {
  background: #f5f5f5;

  [data-color-mode="dark"] & {
    background: #303030;
  }
}

.table-menu-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
