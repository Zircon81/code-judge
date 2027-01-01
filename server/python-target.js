import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TARGET_FILE = fileURLToPath(new URL('../.python-version', import.meta.url));

/** 归一化 Python 主次版本：`3.13` / `3.13.15` → `3.13`；非法返回空串。 */
export function normalizePythonTarget(value) {
  const m = /^\s*(\d+)\.(\d+)(?:\.\d+)?\s*$/.exec(String(value || ''));
  return m ? `${m[1]}.${m[2]}` : '';
}

/**
 * 统一目标版本来源：环境变量 PYEXAM_PYTHON_VERSION 优先，其次仓库根 .python-version。
 * 两处都缺失或非法时抛出明确错误，避免静默回退到写死的版本。
 */
export function resolvePythonTarget(env = process.env) {
  const raw = String(env.PYEXAM_PYTHON_VERSION || '').trim();
  if (raw) {
    const normalized = normalizePythonTarget(raw);
    if (!normalized) {
      throw new Error(`环境变量 PYEXAM_PYTHON_VERSION 格式无效：${raw}（应形如 主版本.次版本）`);
    }
    return normalized;
  }

  let fileValue = '';
  try {
    fileValue = readFileSync(TARGET_FILE, 'utf8').split(/\r?\n/)[0];
  } catch {
    throw new Error(`未找到 Python 版本配置：请设置环境变量 PYEXAM_PYTHON_VERSION 或在 ${TARGET_FILE} 写入版本号`);
  }
  const normalized = normalizePythonTarget(fileValue);
  if (!normalized) {
    throw new Error(`.python-version 格式无效：${JSON.stringify(fileValue)}（应形如 主版本.次版本）`);
  }
  return normalized;
}

export const PYTHON_TARGET = resolvePythonTarget();
