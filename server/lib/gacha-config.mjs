import { defaultGachaConfig, parseGachaConfig } from './gacha-rules.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function createGachaConfig({ getDb, commit }) {
  if (getDb().gachaConfig === undefined) getDb().gachaConfig = defaultGachaConfig();
  // Invalid persisted rules must not silently replace administrator settings.
  try { parseGachaConfig(getDb().gachaConfig); }
  catch { throw new Error('抽卡配置数据库格式错误，请恢复备份'); }
  const state = () => parseGachaConfig(getDb().gachaConfig);
  function save(body) {
    let config;
    try { config = parseGachaConfig(body); }
    catch (error) { fail(400, error.message); }
    if (!Number.isSafeInteger(config.revision + 1)) fail(409, '抽卡配置版本已达上限');
    return commit(db => {
      if (config.revision !== db.gachaConfig.revision) fail(409, '抽卡配置已更新，请刷新后重新编辑');
      db.gachaConfig = { ...config, revision: config.revision + 1 };
      return structuredClone(db.gachaConfig);
    });
  }
  return { state, save };
}
