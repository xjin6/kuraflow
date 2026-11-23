// Durable request identity is independent from the editable shopping-cart draft.
// No credentials are stored here; the server still validates scope and payload.
export function createOrderSubmissionStore(storage, principal) {
  const scope = [principal.role, principal.tenantId, principal.storeId || '', principal.userId];
  const key = 'kuraflow-order-submit:' + JSON.stringify(scope);
  const unavailable = () => new Error('无法保存提交状态，请允许本站存储后重试。');
  function read() {
    if (!storage) throw unavailable();
    let raw;
    try { raw = storage.getItem(key); } catch { throw unavailable(); }
    if (!raw) return null;
    let record;
    try { record = JSON.parse(raw); } catch { throw unavailable(); }
    if (record?.version !== 1 || JSON.stringify(record.scope) !== JSON.stringify(scope)
      || typeof record.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(record.requestId)
      || !Array.isArray(record.args) || record.args.length !== 5
      || typeof record.args[0] !== 'string' || typeof record.args[2] !== 'string'
      || !record.args[1] || !record.args[4] || !record.expectedQuotes
      || (principal.role === 'store' && record.args[0] !== principal.storeId)) throw unavailable();
    return record;
  }
  function write(value) {
    const record = {...value, version: 1, scope};
    const encoded = JSON.stringify(record);
    try { storage.setItem(key, encoded); if (storage.getItem(key) !== encoded) throw unavailable(); }
    catch { throw unavailable(); }
    return record;
  }
  function clear(requestId) {
    if (read()?.requestId !== requestId) return;
    try { storage.removeItem(key); if (storage.getItem(key)) throw unavailable(); }
    catch { throw unavailable(); }
  }
  return {key, read, write, clear};
}
