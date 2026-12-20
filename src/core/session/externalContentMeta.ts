/**
 * 外部受控内容同步事务元数据（闭环 B5）。
 *
 * 注意：与 `BYPASS_GUARD_META` 相同，ProseMirror `tr.setMeta` 键必须使用带命名空间的字符串，
 * 严禁使用裸 `Symbol()`（详见 `transactionGuard.ts` 关于 `meta["undefined"]` 槽位碰撞说明）。
 */
export const EXTERNAL_CONTENT_META = "yaniv:externalContent";

export interface ExternalContentMetaPayload {
  source: "external";
  revision: number;
  generation: number;
}
