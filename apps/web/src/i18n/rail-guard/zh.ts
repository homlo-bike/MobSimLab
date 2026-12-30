import type { RailGuardMessages } from "./en";

/** Rail guard messages (zh). */
export const railGuardZh = {
  "railGuard.title": "智能体保存铁路",
  "railGuard.help":
    "每个直接保存铁路的智能体都必须遵守的规则。人员自己的保存从不受限，提交更改供审核的智能体也不受限。",
  "railGuard.tracks": "受保护的轨道",
  "railGuard.tracksHelp":
    "智能体不得更改或删除、也不得在其上添加、更改或删除道岔的轨道编号。用逗号分隔；留空：无。",
  "railGuard.move": "单次保存中道岔的最大移动距离，米",
  "railGuard.moveHelp": "留空：不限。",
  "railGuard.cooldown": "人员保存铁路后的暂停时间，分钟",
  "railGuard.cooldownHelp": "人员保存后的这段时间内，智能体不得保存铁路。留空：不暂停。",
  "railGuard.saved": "规则已保存。",
  "railGuard.owners": "只有项目所有者可以更改这些规则。",
  "railGuard.badTracks": "轨道编号是用逗号分隔的整数。",
} satisfies RailGuardMessages;
