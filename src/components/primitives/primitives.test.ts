import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";

import { provideOverlayPortal } from "@/core/editorContext";

import { useResolvedPortalTarget } from "./useResolvedPortalTarget";
import YeDialog from "./YeDialog.vue";
import YePopover from "./YePopover.vue";
import YeSegmented from "./YeSegmented.vue";
import YeSelect from "./YeSelect.vue";

describe("useResolvedPortalTarget & 无头浮层原语双模 Portal 契约", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("EditorShell 内首帧 portalRef 为 null 时绝不逃逸到 document.body，挂载连接后精确渲染进实例 portal", async () => {
    const portalElRef = ref<HTMLElement | null>(null);

    const Host = defineComponent({
      setup() {
        provideOverlayPortal(portalElRef);
        return () =>
          h(
            YeDialog,
            {
              open: true,
              title: "安全对话框",
              closeLabel: "关闭对话框",
            },
            { default: () => h("p", "弹窗内容") },
          );
      },
    });

    const hostMountNode = document.createElement("div");
    document.body.appendChild(hostMountNode);

    const wrapper = mount(Host, { attachTo: hostMountNode });
    await nextTick();

    // 首帧 portalElRef 为 null：严禁将对话框逃逸挂到 document.body
    expect(document.body.querySelector(".ye-dialog-content")).toBeNull();

    // 传入一个未连接到 DOM 的离线 div：isConnected === false，依然拒绝挂载
    const detachedPortal = document.createElement("div");
    detachedPortal.className = "yaniv-editor__overlay-portal";
    portalElRef.value = detachedPortal;
    await nextTick();
    expect(document.body.querySelector(".ye-dialog-content")).toBeNull();
    expect(detachedPortal.querySelector(".ye-dialog-content")).toBeNull();

    // 将 portal 真正挂载入 DOM（isConnected === true）并通知连接
    hostMountNode.appendChild(detachedPortal);
    portalElRef.value = null;
    await nextTick();
    portalElRef.value = detachedPortal;
    await nextTick();
    await flushPromises();

    const dialogContent = detachedPortal.querySelector(".ye-dialog-content");
    expect(dialogContent).not.toBeNull();
    expect(dialogContent?.getAttribute("aria-modal")).toBe("true");
    expect(detachedPortal.querySelector(".ye-dialog-close")?.getAttribute("aria-label")).toBe(
      "关闭对话框",
    );
    // 确保不是直接挂在 document.body 根下
    expect([...document.body.children]).toEqual([hostMountNode]);

    wrapper.unmount();
  });

  it("脱离 EditorShell 独立使用时自动挂载至本地作用域宿主，既不抛错也不逃逸到 document.body", async () => {
    const standaloneContainer = document.createElement("div");
    standaloneContainer.setAttribute("data-color-mode", "dark");
    document.body.appendChild(standaloneContainer);

    const wrapper = mount(YePopover, {
      attachTo: standaloneContainer,
      props: {
        open: true,
        trapOpenFocus: false,
      },
      slots: {
        default: () => h("button", { type: "button" }, "独立触发器"),
        content: () => h("div", { class: "standalone-pop-body" }, "独立浮层内容"),
      },
    });

    await nextTick();
    await flushPromises();

    // 浮层内容必须 100% 挂载在 standaloneContainer 内部（继承 data-color-mode="dark"），绝不逃逸到外部 body
    const popEl = document.querySelector(".ye-popover-content");
    expect(popEl).not.toBeNull();
    expect(standaloneContainer.contains(popEl)).toBe(true);
    expect(standaloneContainer.querySelector(".standalone-pop-body")).not.toBeNull();

    wrapper.unmount();
    await nextTick();
    // 卸载后连 reka-ui FocusScope 临时哨兵也全部清理，body 下仅剩宿主容器自身
    expect([...document.body.children]).toEqual([standaloneContainer]);
  });

  it("显式传入 portalTarget（如独立 createApp 的 AI 浮层）时精确挂载至指定容器", async () => {
    const explicitPortal = document.createElement("div");
    explicitPortal.className = "yaniv-editor__overlay-portal";
    document.body.appendChild(explicitPortal);

    const appHost = document.createElement("div");
    document.body.appendChild(appHost);

    const Probe = defineComponent({
      setup() {
        const { portalTarget } = useResolvedPortalTarget(() => explicitPortal);
        return () =>
          h("div", {
            "data-resolved": portalTarget.value === explicitPortal ? "matched" : "miss",
          });
      },
    });

    const wrapper = mount(Probe, { attachTo: appHost });
    await nextTick();
    expect(wrapper.attributes("data-resolved")).toBe("matched");
    wrapper.unmount();
  });

  it("YeSelect 支持含空字符串 value 的选项，YeSegmented 支持键盘左右方向键单选漫游", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const selected = ref("");
    const segVal = ref("edit");

    const selectWrapper = mount(YeSelect, {
      attachTo: host,
      props: {
        modelValue: selected.value,
        options: [
          { label: "跟随预设", value: "" },
          { label: "强制开启", value: "on" },
        ],
        "onUpdate:modelValue": (v: string) => {
          selected.value = v;
        },
      },
    });
    expect(selectWrapper.find(".ye-select-trigger__value").text()).toContain("跟随预设");

    const segWrapper = mount(YeSegmented, {
      attachTo: host,
      props: {
        modelValue: segVal.value,
        options: [
          { label: "编辑", value: "edit" },
          { label: "预览", value: "preview" },
        ],
        "onUpdate:modelValue": (v: string | number) => {
          segVal.value = String(v);
        },
      },
    });

    const radios = segWrapper.findAll('[role="radio"]');
    expect(radios).toHaveLength(2);
    await radios[0].trigger("keydown", { key: "ArrowRight" });
    expect(segVal.value).toBe("preview");

    selectWrapper.unmount();
    segWrapper.unmount();
  });

  it("点击 YeDialog 右上角关闭按钮时 update:open 与 cancel 精确仅触发一次（无双重派发）", async () => {
    const host = document.createElement("div");
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    host.appendChild(portal);
    document.body.appendChild(host);

    let cancelCount = 0;
    const openUpdates: boolean[] = [];

    const wrapper = mount(YeDialog, {
      attachTo: host,
      props: {
        open: true,
        title: "测试弹窗",
        closeLabel: "关闭",
        portalTarget: portal,
        onCancel: () => {
          cancelCount += 1;
        },
        "onUpdate:open": (v: boolean) => {
          openUpdates.push(v);
        },
      },
    });

    await nextTick();
    await flushPromises();

    const closeBtn = portal.querySelector<HTMLButtonElement>(".ye-dialog-close");
    expect(closeBtn).not.toBeNull();
    closeBtn!.click();
    await nextTick();
    await flushPromises();

    expect(cancelCount).toBe(1);
    expect(openUpdates).toEqual([false]);
    wrapper.unmount();
  });

  it("YeDialog 打开时默认将初始焦点落到对话容器自身，而非右上角关闭按钮", async () => {
    const host = document.createElement("div");
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    host.appendChild(portal);
    document.body.appendChild(host);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "触发器";
    host.appendChild(trigger);
    trigger.focus();

    const wrapper = mount(YeDialog, {
      attachTo: host,
      props: {
        open: true,
        title: "本地上传图片",
        closeLabel: "关闭",
        showFooter: false,
        portalTarget: portal,
      },
      slots: {
        default: () => h("button", { type: "button", class: "upload-trigger" }, "点击上传"),
      },
    });

    await nextTick();
    await flushPromises();

    const dialogContent = portal.querySelector<HTMLElement>(".ye-dialog-content");
    const closeBtn = portal.querySelector<HTMLButtonElement>(".ye-dialog-close");
    const uploadBtn = portal.querySelector<HTMLButtonElement>(".upload-trigger");

    expect(dialogContent).not.toBeNull();
    expect(closeBtn).not.toBeNull();
    expect(uploadBtn).not.toBeNull();
    expect(document.activeElement).toBe(dialogContent);
    expect(document.activeElement).not.toBe(closeBtn);
    expect(document.activeElement).not.toBe(uploadBtn);

    wrapper.unmount();
  });

  it("YeDialog 允许调用方通过 openAutoFocus 接管首焦到指定输入框", async () => {
    const host = document.createElement("div");
    const portal = document.createElement("div");
    portal.className = "yaniv-editor__overlay-portal";
    host.appendChild(portal);
    document.body.appendChild(host);

    const wrapper = mount(YeDialog, {
      attachTo: host,
      props: {
        open: true,
        title: "插入图片",
        closeLabel: "关闭",
        portalTarget: portal,
        onOpenAutoFocus: (event: Event) => {
          const input = portal.querySelector<HTMLInputElement>("input.target-url");
          if (!input) return;
          event.preventDefault();
          input.focus();
        },
      },
      slots: {
        default: () => h("input", { type: "text", class: "target-url" }),
      },
    });

    await nextTick();
    await flushPromises();

    const input = portal.querySelector<HTMLInputElement>("input.target-url");
    const closeBtn = portal.querySelector<HTMLButtonElement>(".ye-dialog-close");
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(closeBtn);

    wrapper.unmount();
  });
});
