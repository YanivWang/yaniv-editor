<template>
  <div class="demo-page demo-page--split">
    <DemoSidebar storage-key="yaniv-demo:sidebar:full-editor">
      <DemoSubnav title="完整编辑器" :description="fullEntry?.description" />
      <div class="demo-sidebar__body">
        <DemoControlsBar
          v-model:mode="mode"
          v-model:preset="preset"
          v-model:appearance="appearance"
          v-model:color-mode="colorMode"
          v-model:shadcn-color-format="shadcnColorFormat"
        />
        <DemoFeatureOverrides v-model:state="featureOverrides" />
        <DemoIntegrationPanel
          v-model:flags="integration"
          :upload-status="uploadStatus"
          :active-props-snippet="activePropsSnippet"
        />
        <DemoFeatureHints :preset="preset" />
      </div>
    </DemoSidebar>
    <main
      class="demo-main yaniv-editor-host"
      :class="{ dark: appearance === 'shadcn' && colorMode === 'dark' }"
      :style="shadcnHostDemoVars"
    >
      <YanivEditor
        :mode="mode"
        :preset="preset"
        :appearance="appearance"
        :color-mode="colorMode"
        :shadcn-color-format="shadcnColorFormat"
        :features="featuresProp"
        :initial-content="initialContent"
        :upload-image="uploadImageHandler"
        :upload-video="uploadVideoHandler"
        :gallery-images="galleryImagesProp"
        :custom-templates="customTemplatesProp"
        :mention-items="DEMO_MENTION_ITEMS"
        :ai-config="aiConfigProp"
        :custom-appearance-vars="customAppearanceVarsProp"
      />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

import { YanivEditor } from "@yanivjs/yaniv-editor";
import "@yanivjs/yaniv-editor/style.css";
import "katex/dist/katex.min.css";

import DemoControlsBar from "../components/DemoControlsBar.vue";
import DemoFeatureHints from "../components/DemoFeatureHints.vue";
import DemoFeatureOverrides from "../components/DemoFeatureOverrides.vue";
import DemoIntegrationPanel from "../components/DemoIntegrationPanel.vue";
import DemoSidebar from "../components/DemoSidebar.vue";
import DemoSubnav from "../components/DemoSubnav.vue";
import {
  DEMO_CUSTOM_APPEARANCE_VARS,
  DEMO_CUSTOM_APPEARANCE_VARS_DARK,
} from "../config/demoAdvanced";
import { getDemoEntry } from "../config/demoCatalog";
import { buildFeatureConfig, createDefaultOverrideState } from "../config/demoFeatureOverrides";
import { getSampleContent } from "../config/demoFullEditor";
import {
  buildActivePropsSnippet,
  DEFAULT_INTEGRATION_FLAGS,
  DEMO_CUSTOM_TEMPLATES,
  DEMO_GALLERY_IMAGES,
  DEMO_HOST_AI_CONFIG,
  DEMO_MENTION_ITEMS,
  demoUploadImage,
  demoUploadVideo,
  type DemoIntegrationFlags,
} from "../config/demoIntegration";
import { useSyncDemoShellTheme } from "../config/demoShellTheme";

import type {
  EditorAppearance,
  EditorColorMode,
  EditorMode,
  EditorPreset,
  GalleryImage,
  MediaUploadHandler,
  ShadcnColorFormat,
  YanivEditorAiConfig,
  YanivEditorProps,
} from "@yanivjs/yaniv-editor";

type TemplateItem = NonNullable<YanivEditorProps["customTemplates"]>[number];

const fullEntry = getDemoEntry("full-editor");

const mode = ref<EditorMode>("edit");
const preset = ref<EditorPreset>("full");
const appearance = ref<EditorAppearance>("default");
const colorMode = ref<EditorColorMode>("light");
useSyncDemoShellTheme(colorMode);
const shadcnColorFormat = ref<ShadcnColorFormat>("css-color");
const integration = ref<DemoIntegrationFlags>({ ...DEFAULT_INTEGRATION_FLAGS });
const featureOverrides = ref(createDefaultOverrideState());
const uploadStatus = ref("");

/** 演示宿主侧 Shadcn v4 (css-color) 与 v3 (hsl-channels) 变量桥接 */
const shadcnHostDemoVars = computed<Record<string, string> | undefined>(() => {
  if (appearance.value !== "shadcn") return undefined;
  const isDark = colorMode.value === "dark";
  if (shadcnColorFormat.value === "hsl-channels") {
    return isDark
      ? {
          "--primary": "263 70% 76%",
          "--primary-foreground": "240 10% 4%",
          "--background": "240 10% 4%",
          "--foreground": "0 0% 98%",
          "--muted": "240 4% 16%",
          "--muted-foreground": "240 5% 65%",
          "--border": "240 4% 16%",
          "--input": "240 4% 22%",
          "--popover": "240 10% 6%",
          "--ring": "263 70% 76%",
        }
      : {
          "--primary": "262 83% 58%",
          "--primary-foreground": "0 0% 100%",
          "--background": "0 0% 100%",
          "--foreground": "240 10% 4%",
          "--muted": "240 5% 96%",
          "--muted-foreground": "240 4% 46%",
          "--border": "240 6% 90%",
          "--input": "240 6% 90%",
          "--popover": "0 0% 100%",
          "--ring": "262 83% 58%",
        };
  }
  return isDark
    ? {
        "--primary": "#a78bfa",
        "--primary-foreground": "#09090b",
        "--background": "#09090b",
        "--foreground": "#fafafa",
        "--muted": "#18181b",
        "--muted-foreground": "#a1a1aa",
        "--border": "#27272a",
        "--input": "#3f3f46",
        "--popover": "#121215",
        "--ring": "#a78bfa",
      }
    : {
        "--primary": "#7c3aed",
        "--primary-foreground": "#ffffff",
        "--background": "#ffffff",
        "--foreground": "#09090b",
        "--muted": "#f4f4f5",
        "--muted-foreground": "#71717a",
        "--border": "#e4e4e7",
        "--input": "#e4e4e7",
        "--popover": "#ffffff",
        "--ring": "#7c3aed",
      };
});

const initialContent = computed(() => getSampleContent(preset.value));
const featuresProp = computed(() => buildFeatureConfig(featureOverrides.value));
const customAppearanceVarsProp = computed(() => {
  if (appearance.value !== "custom") return undefined;
  const isDark =
    colorMode.value === "dark" ||
    (colorMode.value === "auto" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  return isDark ? DEMO_CUSTOM_APPEARANCE_VARS_DARK : DEMO_CUSTOM_APPEARANCE_VARS;
});
const activePropsSnippet = computed(() => buildActivePropsSnippet(integration.value));

const uploadImageHandler = computed<MediaUploadHandler | undefined>(() =>
  integration.value.customUpload ? handleUploadImage : undefined,
);
const uploadVideoHandler = computed<MediaUploadHandler | undefined>(() =>
  integration.value.customUpload ? handleUploadVideo : undefined,
);
const galleryImagesProp = computed<GalleryImage[] | undefined>(() =>
  integration.value.galleryImages ? DEMO_GALLERY_IMAGES : undefined,
);
const customTemplatesProp = computed<TemplateItem[] | undefined>(() =>
  integration.value.customTemplates ? DEMO_CUSTOM_TEMPLATES : undefined,
);
const aiConfigProp = computed<YanivEditorAiConfig | undefined>(() =>
  integration.value.aiConfig ? DEMO_HOST_AI_CONFIG : undefined,
);

async function handleUploadImage(file: File): Promise<string> {
  uploadStatus.value = `上传中：${file.name}…`;
  try {
    const url = await demoUploadImage(file);
    uploadStatus.value = `已完成：${file.name}`;
    return url;
  } catch {
    uploadStatus.value = `失败：${file.name}`;
    throw new Error("demo upload failed");
  }
}

async function handleUploadVideo(file: File): Promise<string> {
  uploadStatus.value = `上传中：${file.name}…`;
  try {
    const url = await demoUploadVideo(file);
    uploadStatus.value = `已完成：${file.name}`;
    return url;
  } catch {
    uploadStatus.value = `失败：${file.name}`;
    throw new Error("demo upload failed");
  }
}
</script>
