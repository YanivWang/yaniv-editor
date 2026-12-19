import { afterEach, describe, expect, it, vi } from "vitest";

describe("optionalPeer 运行时导出符号守卫（防御 Vite 生产空 shim）", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("katex");
    vi.doUnmock("mammoth");
    vi.doUnmock("docx");
    vi.doUnmock("file-saver");
  });

  it("Vite 生产空 shim {} 不会绕过守卫：mammoth / docx / file-saver 均抛出明确的 OptionalPeerMissingError", async () => {
    vi.doMock("mammoth", () => ({}));
    vi.doMock("docx", () => ({}));
    vi.doMock("file-saver", () => ({}));

    const {
      OptionalPeerMissingError,
      isOptionalPeerMissingError,
      loadDocxPeer,
      loadFileSaverPeer,
      loadMammothPeer,
    } = await import("./optionalPeer");

    await expect(loadMammothPeer()).rejects.toThrow(OptionalPeerMissingError);
    await expect(loadDocxPeer()).rejects.toThrow(OptionalPeerMissingError);
    await expect(loadFileSaverPeer()).rejects.toThrow(OptionalPeerMissingError);

    try {
      await loadMammothPeer();
    } catch (err) {
      expect(isOptionalPeerMissingError(err)).toBe(true);
      if (isOptionalPeerMissingError(err)) {
        expect(err.peerName).toBe("mammoth");
      }
    }
  });

  it("katex 返回空 shim {} 时 ensureKatexPeerLoaded 返回 null 而非崩溃", async () => {
    vi.doMock("katex", () => ({}));
    const { ensureKatexPeerLoaded, getLoadedKatexPeer } = await import("./optionalPeer");

    const api = await ensureKatexPeerLoaded();
    expect(api).toBeNull();
    expect(getLoadedKatexPeer()).toBeNull();
  });
});
