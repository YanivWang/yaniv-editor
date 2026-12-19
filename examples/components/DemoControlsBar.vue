<template>
  <div class="demo-controls">
    <div class="demo-controls__row">
      <div class="demo-controls__field">
        <span class="demo-controls__label">模式</span>
        <YeSegmented v-model="mode" :options="modeSegmentOptions" aria-label="模式" />
      </div>
      <div class="demo-controls__field">
        <span class="demo-controls__label">方案</span>
        <YeSelect
          v-model="preset"
          :options="presetSelectOptions"
          size="small"
          aria-label="方案"
          style="min-width: 108px"
        />
      </div>
      <div class="demo-controls__field">
        <span class="demo-controls__label">外观</span>
        <YeSelect
          v-model="appearance"
          :options="appearanceSelectOptions"
          size="small"
          aria-label="外观"
          style="min-width: 108px"
        />
      </div>
      <div class="demo-controls__field">
        <span class="demo-controls__label">颜色</span>
        <YeSelect
          v-model="colorMode"
          :options="colorModeSelectOptions"
          size="small"
          aria-label="颜色"
          style="min-width: 108px"
        />
      </div>
      <div v-if="appearance === 'shadcn'" class="demo-controls__field">
        <span class="demo-controls__label">Shadcn 色值</span>
        <YeSelect
          v-model="shadcnColorFormat"
          :options="shadcnFormatOptions"
          size="small"
          aria-label="Shadcn 色值"
          style="min-width: 126px"
        />
      </div>
    </div>
    <p v-if="mode === 'preview'" class="demo-controls__hint">
      预览模式：无工具栏与底栏，内容只读；链接可点击，视频可播放。
    </p>
  </div>
</template>

<script setup lang="ts">
import YeSegmented from "@/components/primitives/YeSegmented.vue";
import YeSelect from "@/components/primitives/YeSelect.vue";

import {
  APPEARANCE_OPTIONS,
  COLOR_MODE_OPTIONS,
  MODE_OPTIONS,
  PRESET_OPTIONS,
} from "../config/demoFullEditor";

import type {
  EditorAppearance,
  EditorColorMode,
  EditorMode,
  EditorPreset,
  ShadcnColorFormat,
} from "@yanivjs/yaniv-editor";

const mode = defineModel<EditorMode>("mode", { required: true });
const preset = defineModel<EditorPreset>("preset", { required: true });
const appearance = defineModel<EditorAppearance>("appearance", { required: true });
const colorMode = defineModel<EditorColorMode>("colorMode", { required: true });
const shadcnColorFormat = defineModel<ShadcnColorFormat>("shadcnColorFormat", {
  default: "css-color",
});

const modeSegmentOptions = MODE_OPTIONS.map((o) => ({ label: o.label, value: o.value }));
const presetSelectOptions = PRESET_OPTIONS.map((o) => ({ label: o.label, value: o.value }));
const appearanceSelectOptions = APPEARANCE_OPTIONS.map((o) => ({ label: o.label, value: o.value }));
const colorModeSelectOptions = COLOR_MODE_OPTIONS.map((o) => ({ label: o.label, value: o.value }));
const shadcnFormatOptions = [
  { label: "css-color (v4)", value: "css-color" },
  { label: "hsl-channels (v3)", value: "hsl-channels" },
];
</script>
