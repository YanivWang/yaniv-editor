<template>
  <div class="demo-hints">
    <details
      v-for="section in sections"
      :key="`${preset}:${section.group}`"
      class="demo-collapse"
      :open="defaultOpenSet.has(section.group)"
    >
      <summary class="demo-collapse__header">
        {{ section.group }}（{{ section.items.length }}）
      </summary>
      <div class="demo-collapse__body">
        <ul class="demo-hints__list">
          <li v-for="item in section.items" :key="item.id" class="demo-hints__item">
            <span class="demo-hints__label">{{ item.label }}</span>
            <span class="demo-hints__text">{{ item.hint }}</span>
          </li>
        </ul>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";

import { getHintGroupsForPreset, type FeatureHintGroup } from "../config/demoFullEditor";

import type { EditorPreset } from "@yanivjs/yaniv-editor";

const props = defineProps<{
  preset: EditorPreset;
}>();

const sections = computed(() => getHintGroupsForPreset(props.preset));

const defaultOpenSet = computed(() => {
  const groups: FeatureHintGroup[] = ["块编辑", "智能", "集成"];
  if (props.preset === "full") groups.unshift("文档");
  return new Set(groups);
});
</script>
