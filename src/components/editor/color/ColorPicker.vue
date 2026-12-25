<!--
  ColorPicker - 颜色选择器组件
  @description 用于文本编辑器中选择文字颜色或背景颜色的组件
  @features
    - 支持文字颜色和背景颜色两种模式
    - 使用 Popover 弹出层展示颜色选择面板
    - office 色板 50 色（10 列 × 5 行），notion 色板文字/背景各 10 色
    - 支持清空颜色功能
    - 预览区域根据类型显示文字颜色或背景颜色效果
-->
<template>
  <YePopover
    v-model:open="showPicker"
    placement="bottomLeft"
    content-class="ye-color-picker-popover"
    :content-style="{ padding: '0' }"
    :trap-open-focus="false"
    :tooltip="buttonTitle"
    tooltip-placement="top"
  >
    <!-- Popover 内容：颜色选择面板 -->
    <template #content>
      <div class="ye-color-picker-content">
        <!-- 头部区域：颜色预览、标题、清空按钮 -->
        <div class="ye-color-picker-header">
          <!-- 当前颜色预览方块（可点击打开高级颜色选择器） -->
          <button
            class="ye-color-picker-preview-btn"
            type="button"
            :title="t('editor.showAdvanced')"
            @mousedown.prevent
            @click.stop="showAdvancedPicker = true"
          >
            <div class="ye-color-picker-preview">
              <div
                class="ye-color-picker-preview-color"
                :style="{ backgroundColor: normalizedColor }"
              />
            </div>
          </button>
          <!-- 分隔线 -->
          <div class="ye-color-picker-separator" />
          <!-- 标题 -->
          <div class="ye-color-picker-title">{{ buttonTitle }}</div>
          <!-- 预览文字：根据类型显示文字颜色或背景颜色效果 -->
          <div
            class="ye-color-picker-preview-text"
            :class="{ 'is-background': type === 'background' }"
            :style="previewTextStyle"
          >
            A
          </div>
          <!-- 清空颜色按钮 -->
          <button
            class="ye-color-clear-btn"
            type="button"
            :title="t('editor.clearColor')"
            @mousedown.prevent
            @click.stop="clearColor"
          >
            <StopOutlined class="ye-color-clear-icon" />
          </button>
        </div>

        <!-- 默认颜色网格 -->
        <div class="ye-color-picker-section">
          <div class="ye-color-picker-section-title">{{ t("editor.defaultColors") }}</div>
          <div class="ye-color-picker-grid" :style="gridStyle">
            <button
              v-for="color in activeColors"
              :key="color"
              :class="[
                'ye-color-picker__item',
                { 'is-selected': normalizedColor === normalizeColor(color) },
              ]"
              :style="{
                width: `${props.itemSize}px`,
                height: `${props.itemSize}px`,
                backgroundColor: color === 'transparent' ? '#fff' : color,
              }"
              type="button"
              :title="color"
              @mousedown.prevent
              @click="handleSelectColor(color)"
            />
          </div>
        </div>

        <!-- 标准色 -->
        <div v-if="showStandardColors" class="ye-color-picker-section">
          <div class="ye-color-picker-section-title">{{ t("editor.standardColors") }}</div>
          <div class="ye-color-picker-grid" :style="standardGridStyle">
            <button
              v-for="color in STANDARD_COLORS"
              :key="color"
              :class="[
                'ye-color-picker__item',
                { 'is-selected': normalizedColor === normalizeColor(color) },
              ]"
              :style="{
                width: `${props.itemSize}px`,
                height: `${props.itemSize}px`,
                backgroundColor: color,
              }"
              type="button"
              :title="color"
              @mousedown.prevent
              @click="handleSelectColor(color)"
            />
          </div>
        </div>

        <!-- 高级颜色选择器 -->
        <div v-if="showAdvancedPicker" class="ye-color-picker-advanced">
          <div class="ye-color-picker-advanced-header">
            <span class="ye-color-picker-advanced-title">{{ t("editor.showAdvanced") }}</span>
            <button
              class="ye-color-picker-advanced-close"
              type="button"
              :title="t('editor.hideAdvanced')"
              @mousedown.prevent
              @click.stop="showAdvancedPicker = false"
            >
              ×
            </button>
          </div>
          <div class="ye-color-picker-advanced-content">
            <input
              v-model="advancedColor"
              type="color"
              class="ye-color-picker-color-input"
              :aria-label="t('editor.colorPickCustom')"
              @change="handleAdvancedColorChange"
            />
            <input
              ref="hexTextInputRef"
              v-model="advancedColor"
              type="text"
              class="ye-color-picker-color-text"
              placeholder="#000000"
              :aria-label="t('editor.colorHexInput')"
              @input="handleAdvancedColorInput"
              @blur="handleAdvancedColorBlur"
              @keydown.enter.prevent="handleAdvancedColorBlur"
            />
          </div>
        </div>
      </div>
    </template>
    <!-- Popover 触发器：颜色选择按钮 -->
    <button
      type="button"
      class="ye-color-current-btn"
      :class="{
        'has-icon': icon,
        'is-text': icon && type === 'text',
        'is-background': icon && type === 'background',
      }"
      :aria-label="buttonTitle"
      @mousedown.prevent
    >
      <!-- 如果提供了图标，显示图标；否则显示颜色预览 -->
      <template v-if="icon">
        <span class="ye-color-icon-wrap">
          <component :is="icon" />
        </span>
        <span class="ye-color-indicator" :style="indicatorBarStyle" />
      </template>
      <div v-else class="ye-color-current-preview" />
    </button>
  </YePopover>
</template>

<script setup lang="ts">
import { ref, computed, watch } from "vue";

import {
  NOTION_BACKGROUND_COLORS,
  NOTION_DEFAULT_HIGHLIGHT,
  NOTION_DEFAULT_TEXT,
  NOTION_TEXT_COLORS,
} from "@/appearance/notionColors";
import YePopover from "@/components/primitives/YePopover.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { StopOutlined } from "@/shared/icons/StopOutlined";
import { normalizeColor } from "@/utils/color";

import type { Component } from "vue";

const t = useEditorT();

/**
 * 组件 Props 接口定义
 */
interface Props {
  /** 颜色网格列数，默认 10 列；notion 色板固定 10 列，此项不生效 */
  columns?: number;
  /** 每个颜色块的大小（px），默认 20px */
  itemSize?: number;
  /** 当前选中的颜色值（v-model） */
  modelValue?: string;
  /** 按钮图标组件（可选） */
  icon?: Component;
  /** 颜色类型：'text' 文字颜色 | 'background' 背景颜色 */
  type?: "text" | "background";
  /** 按钮标题（tooltip 显示文本，可选，默认根据 type 自动生成） */
  title?: string;
  /** 色板方案：office（默认）| notion */
  palette?: "office" | "notion";
}

const props = withDefaults(defineProps<Props>(), {
  columns: 10, // 10 列，适应更多颜色（50个颜色 = 5行 × 10列）
  itemSize: 20,
  modelValue: undefined,
  icon: undefined,
  type: "text",
  title: undefined,
  palette: "office",
});

/**
 * 组件事件定义
 */
const emit = defineEmits<{
  /** 颜色值更新事件（v-model 支持） */
  (e: "update:modelValue", value: string | undefined): void;
  /** 颜色选择事件（点击清空按钮时附加 `{ cleared: true }`，供编辑器调用 unsetColor / unsetHighlight） */
  (e: "select", value: string, meta?: { cleared?: boolean }): void;
}>();

/**
 * 默认颜色列表（50个常用颜色，按色彩用途分组，无重复）
 * @description 参考 Office 颜色选择器，每个主色一列，每列有多个色阶（从浅到深）
 * 数组按行优先排列：第1行（各列的第1个颜色）→ 第2行（各列的第2个颜色）→ ...
 *
 * 颜色列结构（10列 × 5行 = 50个颜色，每个颜色唯一）：
 * 列1: 白色系（#ffffff → #f5f5f5 → #d9d9d9 → #a6a6a6 → #000000）
 * 列2: 浅灰系（#f2f2f2 → #e6e6e6 → #cccccc → #999999 → #666666）
 * 列3: 灰色系（#e0e0e0 → #c0c0c0 → #808080 → #595959 → #404040）
 * 列4: 红色系（#ffcccc → #ff9999 → #ff6666 → #ff0000 → #990000）
 * 列5: 橙色系（#ffcc99 → #ff9966 → #ff9900 → #ff7700 → #cc6600）
 * 列6: 黄色系（#ffffcc → #ffff99 → #ffff00 → #ffd700 → #cccc00）
 * 列7: 绿色系（#ccffcc → #99ff99 → #66ff66 → #00ff00 → #006600）
 * 列8: 蓝色系（#cce5ff → #99ccff → #6699ff → #0066ff → #003366）
 * 列9: 紫色系（#e4d9ff → #ccb3ff → #9966ff → #6600cc → #330066）
 * 列10: 粉色系（#ffd9e6 → #ffb3cc → #ff6699 → #ff0066 → #cc0033）
 */
const DEFAULT_COLORS = [
  // 第1行：各列的最浅色（主色）
  "#ffffff",
  "#f2f2f2",
  "#e0e0e0",
  "#ffcccc",
  "#ffcc99",
  "#ffffcc",
  "#ccffcc",
  "#cce5ff",
  "#e4d9ff",
  "#ffd9e6",
  // 第2行：各列的浅色（80% 主色）
  "#f5f5f5",
  "#e6e6e6",
  "#c0c0c0",
  "#ff9999",
  "#ff9966",
  "#ffff99",
  "#99ff99",
  "#99ccff",
  "#ccb3ff",
  "#ffb3cc",
  // 第3行：各列的中等色（60% 主色）
  "#d9d9d9",
  "#cccccc",
  "#808080",
  "#ff6666",
  "#ff9900",
  "#ffff00",
  "#66ff66",
  "#6699ff",
  "#9966ff",
  "#ff6699",
  // 第4行：各列的深色（40% 主色）
  "#a6a6a6",
  "#999999",
  "#595959",
  "#ff0000",
  "#ff7700",
  "#ffd700",
  "#00ff00",
  "#0066ff",
  "#6600cc",
  "#ff0066",
  // 第5行：各列的最深色（20% 主色）
  "#000000",
  "#666666",
  "#404040",
  "#990000",
  "#cc6600",
  "#cccc00",
  "#006600",
  "#003366",
  "#330066",
  "#cc0033",
] as const;

/**
 * Office 调色板（`DEFAULT_COLORS`）文字色与背景色共用同一份 50 色；
 * Notion 皮肤则分成文字 10 色 / 背景 10 色两套。
 */
const activeColors = computed<ReadonlyArray<string>>(() => {
  if (props.palette !== "notion") return DEFAULT_COLORS;
  return props.type === "text" ? NOTION_TEXT_COLORS : NOTION_BACKGROUND_COLORS;
});

const activeColumns = computed(() => (props.palette === "notion" ? 10 : props.columns));

const showStandardColors = computed(() => props.palette !== "notion");

/**
 * 标准颜色列表（10个标准色）
 * @description 参考 Office 颜色选择器，包含常用的标准颜色
 */
const STANDARD_COLORS = [
  "#c00000", // 深红
  "#ff6600", // 亮橙
  "#ffc000", // 亮黄
  "#92d050", // 浅绿
  "#00b050", // 标准绿
  "#00b0f0", // 浅蓝
  "#0070c0", // 青色
  "#0050d0", // 中蓝
  "#002060", // 深蓝
  "#7030a0", // 紫色
] as const;

const normalizedColor = computed(() => normalizeColor(props.modelValue));

/**
 * 按钮标题（tooltip 文本）
 * @description 如果提供了 title prop 则使用，否则根据 type 自动生成
 */
const buttonTitle = computed(() => {
  if (props.title) return props.title;
  return props.type === "text" ? t("editor.textColor") : t("editor.backgroundColor");
});

/**
 * 根据背景颜色计算合适的文字颜色
 * @description 使用感知亮度公式计算背景色亮度，自动返回黑色或白色文字以确保可读性
 * @param bgColor - 背景颜色值
 * @returns '#000' 或 '#fff' - 根据背景亮度返回合适的文字颜色
 *
 * @example
 * getTextColorForBackground('#ffffff') // 返回 '#000' (白色背景用黑字)
 * getTextColorForBackground('#000000') // 返回 '#fff' (黑色背景用白字)
 */
const getTextColorForBackground = (bgColor: string) => {
  // 处理透明或空值
  if (!bgColor || bgColor === "transparent") return "#000";

  // 移除 # 号
  let hex = bgColor.replace("#", "");

  // 支持 3 位十六进制格式（如 #fff）转换为 6 位（如 #ffffff）
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }

  // 验证格式
  if (hex.length !== 6) return "#000";

  // 提取 RGB 分量
  const r = parseInt(hex.substr(0, 2), 16); // 红色分量 (0-255)
  const g = parseInt(hex.substr(2, 2), 16); // 绿色分量 (0-255)
  const b = parseInt(hex.substr(4, 2), 16); // 蓝色分量 (0-255)

  // 计算感知亮度（使用人眼对不同颜色的敏感度权重）
  // 公式：亮度 = (R × 299 + G × 587 + B × 114) / 1000
  // 绿色权重最高(587)，红色次之(299)，蓝色最低(114)
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;

  // 使用更严格的阈值（120 而不是 128），确保更好的对比度
  // 亮度 > 120（浅色背景）返回黑色文字，否则返回白色文字
  return brightness > 120 ? "#000" : "#fff";
};

/**
 * 预览文字样式（计算属性）
 * @description 根据类型返回不同的样式：
 *   - text: 显示文字颜色
 *   - background: 显示背景颜色，并自动计算合适的文字颜色
 */
const previewTextStyle = computed(() => {
  if (props.type === "text") {
    // 文字颜色模式：直接应用颜色到文字
    return { color: normalizedColor.value };
  } else {
    // 背景颜色模式：应用背景色，并自动计算文字颜色
    return {
      backgroundColor: normalizedColor.value,
      color: getTextColorForBackground(normalizedColor.value),
    };
  }
});

/**
 * 工具栏图标下方的当前颜色横条（与文字颜色图标底部色条一致）。
 *
 * 这里原先还有一段 `if (!color || color === "transparent") return { backgroundColor: "transparent" }`：
 * 两个条件都改变不了结果——`normalizeColor` 空值回退 `#000000`，`!color` 永远为假；
 * 而 `"transparent"` 分支交出的对象与下面这行逐字相同。变异验证（去掉整段守卫）
 * 24 条用例全绿，正是「这段分支不可达且无差别」的证据，故收敛成一行。
 */
const indicatorBarStyle = computed(() => ({ backgroundColor: normalizedColor.value }));

/**
 * 颜色网格样式（计算属性）
 * @description 按 activeColumns（notion 固定 10 列，否则取 columns prop）与 itemSize
 * 生成 CSS Grid 布局。
 * @note 块间距由 CSS 固定为 6px —— `.ye-color-picker-content` 的 min-width 是按
 * 「10 × itemSize + 9 × 6px + padding」算出来的，间距可配会让弹层宽度算错，故不开放。
 * @example
 * columns=10, itemSize=20
 * 生成: { gridTemplateColumns: 'repeat(10, 20px)' }
 */
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${activeColumns.value}, ${props.itemSize}px)`,
}));

/**
 * 标准色网格样式（计算属性）
 * @description 标准色固定为10列，使用固定的 itemSize 确保对齐
 */
const standardGridStyle = computed(() => ({
  gridTemplateColumns: `repeat(10, ${props.itemSize}px)`,
}));

/**
 * Popover 显示/隐藏状态
 */
const showPicker = ref(false);

/**
 * 高级颜色选择器显示/隐藏状态
 */
const showAdvancedPicker = ref(false);
const hexTextInputRef = ref<HTMLInputElement | null>(null);

/**
 * 高级颜色选择器的颜色值
 */
const advancedColor = ref(normalizedColor.value || "#000000");

// 监听 showAdvancedPicker，当打开时同步当前颜色
watch(showAdvancedPicker, (isOpen) => {
  if (isOpen) {
    advancedColor.value = normalizedColor.value || "#000000";
  }
});

/**
 * 统一触发颜色变化事件
 * @param color - 颜色值
 */
const updateColor = (color: string, meta?: { cleared?: boolean }) => {
  emit("update:modelValue", color);
  emit("select", color, meta);
};

/**
 * 处理颜色选择（点选色块后自动收起弹层，与主流文档编辑器保持一致）
 * @param color - 选中的颜色值
 */
const handleSelectColor = (color: string) => {
  const normalized = normalizeColor(color);
  const isNotionDefault =
    props.palette === "notion" &&
    ((props.type === "text" && normalized === normalizeColor(NOTION_DEFAULT_TEXT)) ||
      (props.type === "background" && normalized === normalizeColor(NOTION_DEFAULT_HIGHLIGHT)));
  updateColor(normalized, isNotionDefault ? { cleared: true } : undefined);
  showPicker.value = false;
};

/**
 * 清空颜色
 * @description 附加 `{ cleared: true }` 元信息通知编辑器调用真正的 `unsetColor()` / `unsetHighlight()`
 * （避免暗色下写死 `#000000` 变黑字或残留 `<mark data-color="transparent">`），
 * 同时保留默认色值作为首参兼容外部消费者；完成后自动收起弹层。
 */
const clearColor = () => {
  const fallback =
    props.type === "text"
      ? props.palette === "notion"
        ? NOTION_DEFAULT_TEXT
        : "#000000"
      : props.palette === "notion"
        ? NOTION_DEFAULT_HIGHLIGHT
        : "transparent";
  updateColor(fallback, { cleared: true });
  showPicker.value = false;
};

/**
 * 处理高级颜色选择器的颜色变化（color input）
 */
const handleAdvancedColorChange = (e: Event) => {
  const target = e.target as HTMLInputElement;
  const color = normalizeColor(target.value);
  advancedColor.value = color;
  updateColor(color);
};

/**
 * 处理高级颜色选择器的文本输入：
 * 用户聚焦正在逐字输入期间不反向覆写 `advancedColor`（例如输入 `#ff0` 准备继续敲 `066` 时，
 * 不篡改输入框文本也不移动光标），待失焦或按回车时再统一规范化展示。
 */
const handleAdvancedColorInput = (e: Event) => {
  const target = e.target as HTMLInputElement;
  let color = target.value.trim();

  if (color && !color.startsWith("#")) {
    color = "#" + color;
  }

  if (/^#[0-9A-Fa-f]{6}$/.test(color) || /^#[0-9A-Fa-f]{3}$/.test(color)) {
    const normalized = normalizeColor(color);
    const isActivelyEditingHex =
      typeof document !== "undefined" && document.activeElement === target;
    if (!isActivelyEditingHex) {
      advancedColor.value = normalized;
    }
    updateColor(normalized);
  }
};

const handleAdvancedColorBlur = () => {
  let color = advancedColor.value.trim();
  if (color && !color.startsWith("#")) {
    color = "#" + color;
  }
  if (/^#[0-9A-Fa-f]{6}$/.test(color) || /^#[0-9A-Fa-f]{3}$/.test(color)) {
    advancedColor.value = normalizeColor(color);
  }
};

// 监听 normalizedColor 变化，同步到 advancedColor（当用户正在 Hex 文本框键入时不打断其输入）
watch(normalizedColor, (newColor) => {
  if (!showAdvancedPicker.value) return;
  if (
    typeof document !== "undefined" &&
    hexTextInputRef.value &&
    document.activeElement === hexTextInputRef.value
  ) {
    return;
  }
  advancedColor.value = newColor;
});
</script>

<style lang="scss">
/* ===== 颜色选择按钮 ===== */
.ye-color-current-btn {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  overflow: visible;
  color: var(--ye-toolbar-btn-text);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);
  transition: all var(--ye-transition-normal);

  &.has-icon {
    gap: 2px;
    padding: 6px 0 5px;
  }

  &:hover {
    color: var(--ye-text);
    background: var(--ye-toolbar-btn-hover);
  }
}

.ye-color-current-preview {
  width: 100%;
  height: 100%;
  border-radius: 2px;
}

.ye-color-icon-wrap {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 16px;
  line-height: 0;
  color: inherit;

  .color-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 16px;
    line-height: 0;
  }

  .color-icon--text {
    font-family: var(--ye-font-family);
    font-size: 16px;
    font-weight: 600;
    line-height: 1;
  }

  .color-icon--background .ye-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    line-height: 0;
  }

  .color-icon--background .ye-icon svg {
    display: block;
  }
}

.ye-color-indicator {
  display: block;
  flex-shrink: 0;
  width: 16px;
  height: 3px;
  border-radius: 1px;
  box-shadow: inset 0 0 0 1px var(--ye-border-hover);
}

/* ===== Popover 内容区域（100% 消费 --ye-* 设计 token，自动适配亮暗与全外观皮肤） ===== */
.ye-color-picker-content {
  min-width: 280px;
  max-width: 320px;
  padding: 10px 12px;
  background: var(--ye-bubble-bg);
  border-radius: var(--ye-radius-md);
}

.ye-color-picker-header {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}

.ye-color-picker-preview {
  flex-shrink: 0;
  width: 40px;
  min-width: 40px;
  height: 24px;
  overflow: hidden;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: var(--ye-radius-sm);
}

.ye-color-picker-preview-color {
  width: 100%;
  height: 100%;
}

.ye-color-picker-separator {
  width: 1px;
  height: 20px;
  background: var(--ye-border);
}

.ye-color-picker-title {
  flex: 1;
  font-size: 14px;
  font-weight: 500;
  color: var(--ye-text);
}

.ye-color-picker-preview-text {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  font-family: var(--ye-font-family);
  font-size: 18px;
  font-weight: 700;
  background: var(--ye-bg);
  border: 1.5px solid var(--ye-border-hover);
  border-radius: var(--ye-radius-sm);
  transition: all var(--ye-transition-normal);

  &.is-background {
    border-width: 2px;
  }
}

.ye-color-clear-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  margin: 0 0 0 4px;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);
  transition: background-color var(--ye-transition-fast);

  &:hover {
    background: var(--ye-bg-hover);

    .ye-color-clear-icon {
      color: var(--ye-primary);
    }
  }
}

.ye-color-clear-icon {
  font-size: 18px;
  line-height: 1;
  color: var(--ye-text);
  opacity: 0.78;
  transition:
    color var(--ye-transition-fast),
    opacity var(--ye-transition-fast);
}

.ye-color-picker-section {
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
}

.ye-color-picker-section-title {
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--ye-text-secondary);
}

.ye-color-picker-grid {
  display: grid;
  gap: 6px;
  justify-content: start;
  width: 100%;
  margin-bottom: 0;
}

.ye-color-picker__item {
  position: relative;
  padding: 0;
  cursor: pointer;
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: 50%;
  transition: transform var(--ye-transition-normal);

  &.is-selected {
    border-color: var(--ye-primary);
    box-shadow: 0 0 0 2px var(--ye-primary-light);
    transform: scale(1.1);
  }

  &:hover:not(.is-selected) {
    box-shadow: var(--ye-shadow-md);
    transform: scale(1.2);
  }
}

.ye-color-picker-preview-btn {
  padding: 0;
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);
  transition: background-color var(--ye-transition-fast);

  &:hover {
    background: var(--ye-bg-hover);
  }
}

.ye-color-picker-advanced {
  padding-top: 12px;
  margin-top: 12px;
  border-top: var(--ye-border-width) solid var(--ye-border);
}

.ye-color-picker-advanced-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.ye-color-picker-advanced-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--ye-text-secondary);
}

.ye-color-picker-advanced-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  font: inherit;
  font-size: 18px;
  line-height: 1;
  color: var(--ye-text-secondary);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: var(--ye-radius-sm);

  &:hover {
    color: var(--ye-text);
    background: var(--ye-bg-hover);
  }
}

.ye-color-picker-advanced-content {
  display: flex;
  gap: 8px;
  align-items: center;
}

.ye-color-picker-color-input,
.ye-color-picker-color-text {
  height: 32px;
  background: var(--ye-bg);
  border: var(--ye-border-width) solid var(--ye-border);
  border-radius: var(--ye-radius-sm);

  &:hover,
  &:focus {
    outline: none;
    border-color: var(--ye-primary);
  }
}

.ye-color-picker-color-input {
  width: 60px;
  padding: 0;
  cursor: pointer;
}

.ye-color-picker-color-text {
  flex: 1;
  padding: 4px 10px;
  font: inherit;
  font-size: 14px;
  color: var(--ye-text);

  &::placeholder {
    color: var(--ye-placeholder-color);
  }
}
</style>
