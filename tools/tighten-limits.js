/**
 * 兼容旧入口：逐题限制、分档与权重已迁移到 tools/calibrate-limits.js。
 * 直接转发参数即可，用法不变（例如 node tools/tighten-limits.js --write）。
 */
await import('./calibrate-limits.js');
