import type { MessageKey } from "./i18n";

export const MAX_PORTS = 1024;

/**
 * 解析端口输入，返回去重排序后的端口数组。
 * 支持格式：
 *   - 单个端口：80
 *   - 逗号/空格分隔：80,443,8080
 *   - 范围：1-1024 或 8000~8100
 *   - 混合：22,80,443,8000-8100
 */
export function parsePorts(input: string): number[] {
  const text = input.trim();
  if (!text) throw new Error("请输入端口");

  const parts = text.split(/[,，;\s]+/).filter(Boolean);
  if (parts.length === 0) throw new Error("请输入端口");

  const set = new Set<number>();

  for (const part of parts) {
    const range = part.match(/^(\d{1,5})\s*[-~]\s*(\d{1,5})$/);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from < 1 || from > 65535) throw new Error(`端口 ${from} 超出 1-65535`);
      if (to < 1 || to > 65535) throw new Error(`端口 ${to} 超出 1-65535`);
      if (from > to) throw new Error(`端口范围 ${part} 起始大于结束`);
      if (to - from + 1 > MAX_PORTS) {
        throw new Error(`端口范围 ${part} 含 ${to - from + 1} 个端口，超过上限 ${MAX_PORTS}`);
      }
      for (let p = from; p <= to; p++) set.add(p);
    } else {
      const n = Number(part);
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        throw new Error(`无效端口: ${part}`);
      }
      set.add(n);
    }
  }

  if (set.size > MAX_PORTS) {
    throw new Error(`端口数量 ${set.size} 超过上限 ${MAX_PORTS}`);
  }

  return Array.from(set).sort((a, b) => a - b);
}

/** 常用端口预设（标签走 i18n） */
export const PORT_PRESETS: { key: MessageKey; value: string }[] = [
  { key: "ports.presetCommon", value: "22,80,443,3389,8080" },
  { key: "ports.presetWeb", value: "80,443,8000,8080,8443" },
  { key: "ports.presetRemote", value: "22,23,3389,5900" },
  { key: "ports.presetDb", value: "1433,1521,3306,5432,6379,27017" },
];
