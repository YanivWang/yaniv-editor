<template>
  <YeDialog
    v-model:open="visible"
    :title="t('aiSettings.title')"
    :close-label="t('editor.close')"
    :width="520"
    :show-footer="false"
    content-class="ai-settings-modal"
    wrap-class-name="yaniv-editor-modal"
    @cancel="handleClose"
  >
    <div class="ai-settings">
      <!-- 提供商选择 -->
      <div class="ai-settings__section">
        <label class="ai-settings__label" :for="`${uid}-provider`">
          {{ t("aiSettings.provider") }}
        </label>
        <YeSelect
          :id="`${uid}-provider`"
          v-model="formData.provider"
          :options="providerOptions"
          :aria-label="t('aiSettings.provider')"
          trigger-class="ai-settings__select"
          @change="onProviderChange"
        />
        <p v-if="currentProviderInfo?.docsUrl" class="ai-settings__hint">
          <a :href="currentProviderInfo.docsUrl" target="_blank" rel="noopener">
            {{ t("aiSettings.viewDocs") }} →
          </a>
        </p>
      </div>

      <div class="ai-settings__section">
        <label class="ai-settings__label" :for="`${uid}-storage`">
          {{ t("aiSettings.storageMode") }}
        </label>
        <YeSelect
          :id="`${uid}-storage`"
          v-model="formData.storageMode"
          :options="storageModeOptions"
          :aria-label="t('aiSettings.storageMode')"
          trigger-class="ai-settings__select"
        />
        <p class="ai-settings__hint">{{ t("aiSettings.storageModeHint") }}</p>
      </div>

      <!-- API Key -->
      <div
        v-if="currentProviderInfo?.requiresApiKey && formData.storageMode !== 'proxy'"
        class="ai-settings__section"
      >
        <label class="ai-settings__label" :for="`${uid}-apikey`">API Key</label>
        <YeInput
          :id="`${uid}-apikey`"
          v-model="formData.apiKey"
          type="password"
          :placeholder="t('aiSettings.apiKeyPlaceholder')"
          class="ai-settings__input"
        />
        <p class="ai-settings__hint">{{ t("aiSettings.apiKeyHint") }}</p>
      </div>

      <!-- 自定义端点 -->
      <div
        v-if="formData.provider === 'custom' || formData.provider === 'ollama'"
        class="ai-settings__section"
      >
        <label class="ai-settings__label" :for="`${uid}-endpoint`">
          {{ t("aiSettings.endpoint") }}
        </label>
        <YeInput
          :id="`${uid}-endpoint`"
          v-model="formData.endpoint"
          :placeholder="currentProviderInfo?.defaultEndpoint || 'https://api.example.com/v1'"
          class="ai-settings__input"
        />
      </div>

      <!-- 模型选择 -->
      <div class="ai-settings__section">
        <label class="ai-settings__label" :for="`${uid}-model`">
          {{ t("aiSettings.model") }}
        </label>
        <YeInput
          :id="`${uid}-model`"
          v-model="formData.model"
          :placeholder="currentProviderInfo?.defaultModel || 'gpt-4o-mini'"
          class="ai-settings__input"
        />
        <p class="ai-settings__hint">{{ currentProviderDescription }}</p>
      </div>

      <!-- 连接测试 -->
      <div class="ai-settings__section">
        <div>
          <YeButton
            :loading="testStatus === 'testing'"
            :variant="testStatus === 'success' ? 'default' : 'primary'"
            @click="handleTest"
          >
            <template #icon>
              <CheckCircleOutlined v-if="testStatus === 'success'" style="color: #52c41a" />
              <CloseCircleOutlined v-else-if="testStatus === 'error'" style="color: #ff4d4f" />
              <ApiOutlined v-else />
            </template>
            {{ testButtonText }}
          </YeButton>
          <span v-if="testLatency" class="ai-settings__latency"> {{ testLatency }}ms </span>
        </div>
        <p v-if="testErrorText" class="ai-settings__error">{{ testErrorText }}</p>
      </div>

      <!-- 启用开关 -->
      <div class="ai-settings__section ai-settings__section--inline">
        <label class="ai-settings__label" :for="`${uid}-enable`">
          {{ t("aiSettings.enableAi") }}
        </label>
        <YeSwitch
          :id="`${uid}-enable`"
          v-model="formData.enabled"
          :aria-label="t('aiSettings.enableAi')"
        />
      </div>

      <!-- 操作按钮 -->
      <div class="ai-settings__actions">
        <YeButton danger @click="handleClear">{{ t("aiSettings.clearConfig") }}</YeButton>
        <div class="ai-settings__actions-right">
          <YeButton @click="handleClose">{{ t("aiSettings.cancel") }}</YeButton>
          <YeButton variant="primary" :disabled="!canSave" @click="handleSave">
            {{ t("aiSettings.save") }}
          </YeButton>
        </div>
      </div>
    </div>
  </YeDialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from "vue";

import YeButton from "@/components/primitives/YeButton.vue";
import YeDialog from "@/components/primitives/YeDialog.vue";
import YeInput from "@/components/primitives/YeInput.vue";
import YeSelect from "@/components/primitives/YeSelect.vue";
import YeSwitch from "@/components/primitives/YeSwitch.vue";
import { useEditorT } from "@/core/infra/useEditorLocale";
import { ApiOutlined } from "@/shared/icons/ApiOutlined";
import { CheckCircleOutlined } from "@/shared/icons/CheckCircleOutlined";
import { CloseCircleOutlined } from "@/shared/icons/CloseCircleOutlined";

import {
  type AiProvider,
  type AiUserConfig,
  type AiStorageMode,
  type ConnectionTestResult,
  AI_PROVIDERS,
  getProviderInfo,
  DEFAULT_CONFIG,
} from "../config/types";
import { useAiConfig } from "../config/useAiConfig";

const uid = useId();
const t = useEditorT();

interface Props {
  open?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  open: false,
});

const emit = defineEmits<{
  "update:open": [value: boolean];
  saved: [];
}>();

const visible = computed({
  get: () => props.open,
  set: (val) => emit("update:open", val),
});

const { config, testConnection, saveConfig, clearConfig } = useAiConfig();

const formData = reactive<Omit<AiUserConfig, "updatedAt">>({
  provider: "openai",
  apiKey: "",
  endpoint: "",
  model: "",
  timeout: DEFAULT_CONFIG.timeout,
  enabled: true,
  storageMode: DEFAULT_CONFIG.storageMode,
});

const testStatus = ref<"idle" | "testing" | "success" | "error">("idle");
const testError = ref<ConnectionTestResult | null>(null);
const testLatency = ref<number | null>(null);

const testErrorText = computed(() => {
  const result = testError.value;
  if (!result) return "";
  return result.detail || t(result.messageKey);
});

const providerOptions = computed(() =>
  AI_PROVIDERS.map((p) => ({
    value: p.id,
    label: t(`aiSettings.providerName.${p.id}`),
  })),
);

const storageModeOptions = computed<{ value: AiStorageMode; label: string }[]>(() => [
  { value: "memory", label: t("aiSettings.storageModeMemory") },
  { value: "proxy", label: t("aiSettings.storageModeProxy") },
  { value: "local", label: t("aiSettings.storageModeLocal") },
]);

const currentProviderInfo = computed(() => getProviderInfo(formData.provider));
const currentProviderDescription = computed(() =>
  currentProviderInfo.value ? t(`aiSettings.providerDesc.${currentProviderInfo.value.id}`) : "",
);

const canSave = computed(() => {
  const info = currentProviderInfo.value;
  if (!info) return false;
  if (info.requiresApiKey && formData.storageMode !== "proxy" && !formData.apiKey) return false;
  if (formData.provider === "custom" && !formData.endpoint) return false;
  return true;
});

const testButtonText = computed(() => {
  switch (testStatus.value) {
    case "testing":
      return t("aiSettings.testing");
    case "success":
      return t("aiSettings.testSuccess");
    case "error":
      return t("aiSettings.testFailed");
    default:
      return t("aiSettings.testConnection");
  }
});

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen && config.value) {
      Object.assign(formData, {
        provider: config.value.provider,
        apiKey: config.value.apiKey,
        endpoint: config.value.endpoint || "",
        model: config.value.model,
        timeout: config.value.timeout,
        enabled: config.value.enabled,
        storageMode: config.value.storageMode,
      });
      testStatus.value = "idle";
      testError.value = null;
      testLatency.value = null;
    }
  },
);

function onProviderChange(value: string) {
  const provider = value as AiProvider;
  const info = getProviderInfo(provider);
  if (info) {
    formData.endpoint = info.defaultEndpoint;
    formData.model = info.defaultModel;
  }
  testStatus.value = "idle";
  testError.value = null;
}

async function handleTest() {
  testStatus.value = "testing";
  testError.value = null;
  testLatency.value = null;

  const tempConfig: AiUserConfig = {
    ...formData,
    updatedAt: Date.now(),
  };

  const result = await testConnection(tempConfig);
  testStatus.value = result.success ? "success" : "error";
  testError.value = result.success ? null : result;
  testLatency.value = result.latency ?? null;
}

function handleSave() {
  const configToSave: AiUserConfig = {
    ...formData,
    updatedAt: Date.now(),
  };
  saveConfig(configToSave);
  emit("saved");
  handleClose();
}

function handleClear() {
  clearConfig();
  Object.assign(formData, {
    provider: "openai",
    apiKey: "",
    endpoint: "",
    model: "",
    timeout: DEFAULT_CONFIG.timeout,
    enabled: true,
    storageMode: DEFAULT_CONFIG.storageMode,
  });
  testStatus.value = "idle";
  testError.value = null;
  testLatency.value = null;
}

function handleClose() {
  visible.value = false;
}
</script>

<style>
.ai-settings-modal.ye-dialog-content {
  padding: 24px;
}

.ai-settings {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.ai-settings__section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-settings__section--inline {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.ai-settings__label {
  font-weight: 500;
  color: var(--ye-text);
}

.ai-settings__select,
.ai-settings__input {
  width: 100%;
}

.ai-settings__hint {
  margin: 0;
  font-size: 12px;
  color: var(--ye-text-secondary);
}

.ai-settings__hint a {
  color: var(--ye-primary);
}

.ai-settings__error {
  margin: 0;
  font-size: 12px;
  color: var(--ye-danger);
}

.ai-settings__latency {
  margin-left: 12px;
  font-size: 12px;
  color: var(--ye-text-secondary);
}

.ai-settings__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 16px;
  border-top: 1px solid var(--ye-border);
}

.ai-settings__actions-right {
  display: flex;
  gap: 8px;
}
</style>
