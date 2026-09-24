/**
 * 窮盡式分派的守門員。
 *
 * 在 switch 的 default 分支呼叫它：所有 case 都涵蓋時參數型別會收斂為 never，
 * 編譯通過；一旦聯集型別新增成員而某個 switch 漏了分支，該處就會在
 * `npm run typecheck` 失敗，而不是在執行期走進錯誤的分支。
 *
 * 執行期仍會拋錯，用於防範未經型別檢查的資料（例如資料庫中的舊值）。
 */
export function assertNever(value: never, context = 'value'): never {
  throw new Error(`未處理的 ${context}：${JSON.stringify(value)}`);
}
